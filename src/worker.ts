export interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /**
   * Base64 of 32 random bytes. Derives the AES-GCM key that seals the session
   * cookie; when unset the Worker derives a stable machine key from
   * GITHUB_CLIENT_SECRET so seals still validate across same-instance requests.
   */
  SESSION_SECRET?: string;
}

const STATE_COOKIE = "gh_oauth_state";
/** HttpOnly session cookie holding the sealed GitHub OAuth token envelope. */
const SESSION_COOKIE = "mss_gh_session";
/** 30 days, matching the GitHub OAuth access-token lifetime this app targets. */
const SESSION_MAX_AGE = 2_592_000;

/** Hard cap for proxied GitHub write payloads (Rounds 1-8 audit item 37). */
const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024;

/**
 * App-shell security headers (audit item 36). Hashed assets are same-origin,
 * avatars come from GitHub's CDN, and every API call goes through this Worker,
 * so the document itself needs no wider sources than 'self'.
 */
const APP_SHELL_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://avatars.githubusercontent.com",
    "connect-src 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** Copies a response and layers the app-shell security headers onto HTML docs. */
async function withAppShellHeaders(response: Response): Promise<Response> {
  const isHtml = response.headers
    .get("content-type")
    ?.includes("text/html");
  if (!isHtml) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(APP_SHELL_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** True when a proxied call mutates state and could be CSRF'd cross-site. */
function isMutatingMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper !== "GET" && upper !== "HEAD" && upper !== "OPTIONS";
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

/**
 * Cookie-session crypto helpers (zero-dependency Web Crypto).
 *
 * The GitHub OAuth access token never leaves the Worker: `/api/github/callback`
 * seals `{accessToken, expiresAt, login, avatarUrl}` into an AES-GCM envelope
 * (key derived via HKDF-SHA256 from SESSION_SECRET, falling back to
 * GITHUB_CLIENT_SECRET) and stores it in the HttpOnly `mss_gh_session` cookie.
 * Tampered, expired, or forged values simply fail to authenticate: AES-GCM
 * authentication makes every decrypt error indistinguishable, and the worker
 * answers `{ authenticated: false }` / 401 accordingly.
 */
interface SessionEnvelope {
  accessToken: string;
  /** Epoch ms the session was created (cookie hydration ordering). */
  createdAt: number;
  /** Epoch ms after which the envelope must be treated as unauthenticated. */
  expiresAt: number;
  login?: string;
  avatarUrl?: string;
}

const TEXT_ENCODER = new TextEncoder();

function bytesToB64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

let cachedKey: Promise<CryptoKey> | null = null;
let cachedKeySecret = "";

async function sessionKey(env: Env): Promise<CryptoKey | null> {
  const secret = env.SESSION_SECRET?.trim() || env.GITHUB_CLIENT_SECRET?.trim() || "";
  if (!secret) return null;
  if (cachedKey && cachedKeySecret === secret) return cachedKey;
  cachedKeySecret = secret;
  cachedKey = (async () => {
    const baseKey = await crypto.subtle.importKey(
      "raw",
      TEXT_ENCODER.encode(secret),
      "HKDF",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: TEXT_ENCODER.encode("foliolit-mss-session-v1"),
        info: TEXT_ENCODER.encode("aes-gcm"),
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  })();
  return cachedKey;
}

/** Resets the derived-key memo (tests swap env secrets between cases). */
export function resetSessionKeyCache(): void {
  cachedKey = null;
  cachedKeySecret = "";
}

async function sealSession(
  env: Env,
  payload: SessionEnvelope
): Promise<string | null> {
  const key = await sessionKey(env);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    TEXT_ENCODER.encode(JSON.stringify(payload))
  );
  const sealed = new Uint8Array(iv.length + ciphertext.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(ciphertext), iv.length);
  return bytesToB64url(sealed);
}

async function unsealSession(
  env: Env,
  value: string | undefined
): Promise<SessionEnvelope | null> {
  if (!value) return null;
  const key = await sessionKey(env);
  if (!key) return null;
  const bytes = b64urlToBytes(value);
  if (!bytes || bytes.length <= 12) return null;
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12) },
      key,
      bytes.subarray(12)
    );
    const payload = JSON.parse(
      new TextDecoder().decode(plaintext)
    ) as Partial<SessionEnvelope>;
    if (
      typeof payload.accessToken !== "string" ||
      typeof payload.expiresAt !== "number" ||
      payload.expiresAt <= Date.now()
    ) {
      return null;
    }
    return payload as SessionEnvelope;
  } catch {
    return null;
  }
}

function readSession(
  request: Request,
  env: Env
): Promise<SessionEnvelope | null> {
  const cookies = parseCookies(request.headers.get("Cookie"));
  return unsealSession(env, cookies[SESSION_COOKIE]);
}

/**
 * `Secure` is emitted only on https so local dev (`wrangler dev` / vite
 * preview over http) and Playwright receive an identical, usable cookie.
 */
function sessionCookie(url: URL, value: string, maxAge: number): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax${secure}; Max-Age=${maxAge}`;
}

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

/** Best-effort GitHub `/user` lookup so hydration knows who is connected. */
async function fetchGitHubIdentity(
  accessToken: string
): Promise<{ login?: string; avatarUrl?: string }> {
  try {
    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": "folioLit-Studio",
        Accept: "application/vnd.github+json",
      },
    });
    if (!res.ok) return {};
    const user = (await res.json()) as { login?: string; avatar_url?: string };
    return { login: user.login, avatarUrl: user.avatar_url };
  } catch {
    return {};
  }
}

const SEG = "[A-Za-z0-9._-]+";
const GITHUB_PROXY_ALLOWLIST: ReadonlyArray<{
  method: string;
  pattern: RegExp;
}> = [
  { method: "GET", pattern: /^\/user$/ },
  { method: "GET", pattern: /^\/user\/repos$/ },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/branches$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/branches/.+$`) },
  { method: "POST", pattern: new RegExp(`^/repos/${SEG}/${SEG}/merge-upstream$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/blobs/${SEG}$`) },
  { method: "POST", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/blobs$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/trees/${SEG}$`) },
  { method: "POST", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/trees$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/commits/${SEG}$`) },
  { method: "POST", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/commits$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/ref/.+$`) },
  { method: "POST", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/refs$`) },
  { method: "PATCH", pattern: new RegExp(`^/repos/${SEG}/${SEG}/git/refs/.+$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/pulls$`) },
  { method: "POST", pattern: new RegExp(`^/repos/${SEG}/${SEG}/pulls$`) },
  { method: "GET", pattern: new RegExp(`^/repos/${SEG}/${SEG}/pulls/\\d+$`) },
  { method: "PUT", pattern: new RegExp(`^/repos/${SEG}/${SEG}/pulls/\\d+/merge$`) },
];

export function isAllowedGitHubProxyRequest(
  method: string,
  upstreamPath: string
): boolean {
  let decoded = upstreamPath;
  try {
    decoded = decodeURIComponent(upstreamPath);
  } catch {
    return false;
  }
  if (
    !upstreamPath.startsWith("/") ||
    upstreamPath.includes("..") ||
    decoded.includes("..") ||
    decoded.includes("\\") ||
    upstreamPath.includes("//")
  ) {
    return false;
  }
  const upperMethod = method.toUpperCase();
  return GITHUB_PROXY_ALLOWLIST.some(
    (rule) => rule.method === upperMethod && rule.pattern.test(upstreamPath)
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/assets/")) {
      const assetRes = await env.ASSETS.fetch(request);
      if (
        (assetRes.status !== 200 && assetRes.status !== 304) ||
        assetRes.headers.get("content-type")?.includes("text/html")
      ) {
        return new Response("Asset not found", {
          status: 404,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
      // 200 hits on hashed assets: cache forever (audit item 36), keeping the
      // ETag/content headers Cloudflare Assets already produced.
      const assetHeaders = new Headers(assetRes.headers);
      assetHeaders.set(
        "Cache-Control",
        "public, max-age=31536000, immutable"
      );
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers: assetHeaders,
      });
    }

    const clientId = env.GITHUB_CLIENT_ID?.trim() ?? "";
    const clientSecret = env.GITHUB_CLIENT_SECRET?.trim() ?? "";
    const hasClientId = Boolean(clientId);
    const hasClientSecret = Boolean(clientSecret);
    const oauthEnabled = hasClientId && hasClientSecret;

    if (url.pathname === "/api/github/config" && request.method === "GET") {
      return new Response(
        JSON.stringify({
          oauthEnabled,
          hasClientId,
          hasClientSecret,
          expectedCallbackUrl: `${url.origin}/api/github/callback`,
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
          },
        }
      );
    }

    if (
      (url.pathname === "/api/github/login" || url.pathname === "/auth/login") &&
      request.method === "GET"
    ) {
      if (!oauthEnabled) {
        return Response.redirect(
          `${url.origin}/#github_oauth_error=oauth_not_configured`,
          302
        );
      }
      const state = crypto.randomUUID();
      const redirectUri = `${url.origin}/api/github/callback`;
      const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
      authorizeUrl.searchParams.set("client_id", clientId);
      authorizeUrl.searchParams.set("redirect_uri", redirectUri);
      authorizeUrl.searchParams.set("scope", "repo");
      authorizeUrl.searchParams.set("state", state);

      const headers = new Headers();
      headers.set("Location", authorizeUrl.toString());
      headers.set(
        "Set-Cookie",
        // Same protocol-conditional Secure policy as the session cookie so
        // the OAuth handshake works on http://localhost dev too.
        `${STATE_COOKIE}=${encodeURIComponent(state)}; HttpOnly; Path=/; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}; Max-Age=600`
      );
      return new Response(null, { status: 302, headers });
    }

    if (
      (url.pathname === "/api/github/callback" ||
        url.pathname === "/auth/callback") &&
      request.method === "GET"
    ) {
      if (!oauthEnabled) {
        return Response.redirect(
          `${url.origin}/#github_oauth_error=oauth_not_configured`,
          302
        );
      }
      if (!env.SESSION_SECRET?.trim() && !clientSecret) {
        return Response.redirect(
          `${url.origin}/#github_oauth_error=oauth_not_configured`,
          302
        );
      }

      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const oauthError = url.searchParams.get("error");

      const clearCookie = `${STATE_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}; Max-Age=0`;

      if (oauthError) {
        const headers = new Headers();
        headers.set("Set-Cookie", clearCookie);
        headers.set(
          "Location",
          `${url.origin}/#github_oauth_error=${encodeURIComponent(oauthError)}`
        );
        return new Response(null, { status: 302, headers });
      }

      const cookies = parseCookies(request.headers.get("Cookie"));
      if (!code || !state || cookies[STATE_COOKIE] !== state) {
        const headers = new Headers();
        headers.set("Set-Cookie", clearCookie);
        headers.set(
          "Location",
          `${url.origin}/#github_oauth_error=invalid_oauth_state`
        );
        return new Response(null, { status: 302, headers });
      }

      const tokenRes = await fetch(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: `${url.origin}/api/github/callback`,
          }),
        }
      );

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };

      const headers = new Headers();
      headers.set("Set-Cookie", clearCookie);

      if (!tokenRes.ok || !tokenJson.access_token) {
        const msg =
          tokenJson.error_description || tokenJson.error || "oauth_failed";
        headers.set(
          "Location",
          `${url.origin}/#github_oauth_error=${encodeURIComponent(msg)}`
        );
        return new Response(null, { status: 302, headers });
      }

      // Seal the token server-side; the browser only ever sees the opaque
      // ciphertext cookie, so the redirect URL carries zero credentials.
      const identity = await fetchGitHubIdentity(tokenJson.access_token);
      const now = Date.now();
      const sealed = await sealSession(env, {
        accessToken: tokenJson.access_token,
        createdAt: now,
        expiresAt: now + SESSION_MAX_AGE * 1000,
        login: identity.login,
        avatarUrl: identity.avatarUrl,
      });
      if (!sealed) {
        headers.set(
          "Location",
          `${url.origin}/#github_oauth_error=session_seal_failed`
        );
        return new Response(null, { status: 302, headers });
      }

      headers.append(
        "Set-Cookie",
        sessionCookie(url, sealed, SESSION_MAX_AGE)
      );
      headers.set("Location", `${url.origin}/`);
      return new Response(null, { status: 302, headers });
    }

    if (url.pathname === "/auth/session" && request.method === "GET") {
      const session = await readSession(request, env);
      if (!session) {
        return jsonResponse({ authenticated: false });
      }
      return jsonResponse({
        authenticated: true,
        login: session.login ?? null,
        avatarUrl: session.avatarUrl ?? null,
      });
    }

    if (url.pathname === "/auth/logout" && request.method === "POST") {
      return jsonResponse(
        { ok: true },
        200,
        { "Set-Cookie": sessionCookie(url, "", 0) }
      );
    }

    if (url.pathname.startsWith("/api/github/") && request.method !== "OPTIONS") {
      // config/login/callback are handled above; anything else under this
      // namespace is a GitHub REST proxy that requires the sealed cookie
      // and must match the strict studio endpoint allowlist.
      const session = await readSession(request, env);
      if (!session) {
        return jsonResponse({ error: "unauthenticated" }, 401);
      }
      // CSRF hygiene (audit item 2): SameSite=Lax already blocks cross-site
      // cookie delivery on unsafe methods, but reject explicit cross-site
      // markers too so a misconfigured browser can't smuggle the session.
      if (isMutatingMethod(request.method)) {
        const secFetchSite = request.headers.get("Sec-Fetch-Site");
        const origin = request.headers.get("Origin");
        const crossSite =
          (secFetchSite !== null &&
            secFetchSite !== "same-origin" &&
            secFetchSite !== "none") ||
          (origin !== null && origin !== url.origin);
        if (crossSite) {
          return jsonResponse({ error: "cross_origin_forbidden" }, 403);
        }
      }
      const upstreamPath = url.pathname.slice("/api/github".length);
      if (
        /(\.\.|%2e%2e)/i.test(request.url) ||
        !isAllowedGitHubProxyRequest(request.method, upstreamPath)
      ) {
        return jsonResponse({ error: "forbidden_github_endpoint" }, 403);
      }
      // Payload bound (audit item 37): reject oversized writes before the
      // body ever reaches GitHub or the Worker's memory a second time.
      let body: ArrayBuffer | undefined;
      if (request.method !== "GET" && request.method !== "HEAD") {
        const declared = Number(request.headers.get("content-length") ?? "0");
        if (declared > MAX_PROXY_BODY_BYTES) {
          return jsonResponse({ error: "payload_too_large" }, 413);
        }
        body = await request.arrayBuffer();
        if (body.byteLength > MAX_PROXY_BODY_BYTES) {
          return jsonResponse({ error: "payload_too_large" }, 413);
        }
      }
      const upstream = await fetch(
        `https://api.github.com${upstreamPath}${url.search}`,
        {
          method: request.method,
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            "User-Agent": "folioLit-Studio",
            Accept: "application/vnd.github+json",
          },
          body:
            request.method === "GET" || request.method === "HEAD"
              ? undefined
              : body,
        }
      );
      const responseHeaders = new Headers();
      responseHeaders.set(
        "content-type",
        upstream.headers.get("content-type") ?? "application/json"
      );
      responseHeaders.set("cache-control", "no-store");
      // A revoked/expired grant surfaces as upstream 401: drop the ghost
      // session cookie right away so every later call re-authenticates
      // cleanly (audit item 18).
      if (upstream.status === 401) {
        responseHeaders.set("Set-Cookie", sessionCookie(url, "", 0));
      }
      const link = upstream.headers.get("link");
      if (link) responseHeaders.set("link", link);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    return withAppShellHeaders(await env.ASSETS.fetch(request));
  },
};
