/**
 * Cookie-session auth contract for the Cloudflare Worker (#2 Cookie
 * Integration). The GitHub access token must live ONLY inside the sealed
 * HttpOnly `mss_gh_session` cookie; URLs, JSON bodies, and client storage
 * never see it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker, {
  isAllowedGitHubProxyRequest,
  resetSessionKeyCache,
  type Env,
} from "../src/worker";

const SESSION_COOKIE = "mss_gh_session";
const STATE_COOKIE = "gh_oauth_state";
const FAKE_TOKEN = "gho_secretTokenShouldNeverEscapeWorker";
const ORIGIN = "https://studio.test";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ASSETS: {
      fetch: async () => new Response("<!doctype html>", { status: 200 }),
    },
    GITHUB_CLIENT_ID: "test_client_id",
    GITHUB_CLIENT_SECRET: "test_client_secret_1234",
    SESSION_SECRET: "unit_session_secret_abcdef",
    ...overrides,
  };
}

function setCookies(res: Response): string[] {
  const getter = (res.headers as Headers & {
    getSetCookie?: () => string[];
  }).getSetCookie;
  if (typeof getter === "function") return getter.call(res.headers);
  const raw = res.headers.get("set-cookie");
  return raw ? [raw] : [];
}

function cookieValue(rows: string[], name: string): string | null {
  for (const row of rows) {
    const pair = row.split(";")[0] ?? "";
    const idx = pair.indexOf("=");
    if (idx !== -1 && pair.slice(0, idx).trim() === name) {
      return pair.slice(idx + 1).trim();
    }
  }
  return null;
}

/** Mocks GitHub token/user/proxy upstreams; records every outbound call. */
function mockGitHubUpstream() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url === "https://github.com/login/oauth/access_token") {
        return new Response(
          JSON.stringify({ access_token: FAKE_TOKEN, token_type: "bearer" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url === "https://api.github.com/user") {
        return new Response(
          JSON.stringify({
            login: "octo-writer",
            avatar_url: "https://avatars.githubusercontent.test/u/1",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.startsWith("https://api.github.com/")) {
        return new Response(
          JSON.stringify({
            proxied: url.slice("https://api.github.com".length),
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    })
  );
  return calls;
}

/** Full login → callback handshake. Returns the 302 callback Response. */
async function runHandshake(
  env: Env,
  calls: ReturnType<typeof mockGitHubUpstream>
): Promise<Response> {
  const loginRes = await worker.fetch(
    new Request(`${ORIGIN}/api/github/login`),
    env
  );
  expect(loginRes.status).toBe(302);
  const state = decodeURIComponent(
    cookieValue(setCookies(loginRes), STATE_COOKIE) as string
  );
  const cbRes = await worker.fetch(
    new Request(`${ORIGIN}/api/github/callback?code=code123&state=${state}`, {
      headers: { Cookie: `${STATE_COOKIE}=${state}` },
    }),
    env
  );
  void calls;
  return cbRes;
}

function sessionCookieRow(res: Response): string {
  const rows = setCookies(res);
  const row = rows.find((r) => r.startsWith(`${SESSION_COOKIE}=`));
  expect(row, "mss_gh_session Set-Cookie row").toBeTruthy();
  return row as string;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  resetSessionKeyCache();
});

describe("Worker /api/github/callback — sealed HttpOnly cookie", () => {
  it("redirects to / with zero token bytes in Location and seals the session cookie", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);

    expect(cbRes.status).toBe(302);
    const location = cbRes.headers.get("Location");
    expect(location).toBe(`${ORIGIN}/`);
    expect(location).not.toContain("#");
    expect(location).not.toContain("token");
    expect(location).not.toContain(FAKE_TOKEN);

    const row = sessionCookieRow(cbRes);
    expect(row).toContain("HttpOnly");
    expect(row).toContain("Path=/");
    expect(row).toContain("SameSite=Lax");
    expect(row).toContain("Secure"); // https origin
    expect(row).toContain("Max-Age=2592000");
    expect(row).not.toContain(FAKE_TOKEN);

    // The temp state cookie is expired in the same response.
    const stateRow = cookieValue(setCookies(cbRes), STATE_COOKIE);
    expect(stateRow).toBe("");

    // The token never leaked into any response body either.
    expect(await cbRes.text()).toBe("");
  }, 20000);

  it("omits Secure on http origins so localhost dev and Playwright work", async () => {
    const env = makeEnv();
    mockGitHubUpstream();
    const loginRes = await worker.fetch(
      new Request("http://localhost:4173/api/github/login"),
      env
    );
    const state = decodeURIComponent(
      cookieValue(setCookies(loginRes), STATE_COOKIE) as string
    );
    expect(cookieValue(setCookies(loginRes), STATE_COOKIE)).toBeTruthy();
    const cbRes = await worker.fetch(
      new Request(
        `http://localhost:4173/api/github/callback?code=code123&state=${state}`,
        { headers: { Cookie: `${STATE_COOKIE}=${state}` } }
      ),
      env
    );
    const row = sessionCookieRow(cbRes);
    expect(row).not.toContain("Secure");
    expect(cbRes.headers.get("Location")).toBe("http://localhost:4173/");
  }, 20000);
});

describe("Worker GET /auth/session — hydration", () => {
  it("returns authenticated:true with identity (never the token) for a valid cookie", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealed = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;

    const res = await worker.fetch(
      new Request(`${ORIGIN}/auth/session`, {
        headers: { Cookie: `${SESSION_COOKIE}=${sealed}` },
      }),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      authenticated: true,
      login: "octo-writer",
      avatarUrl: "https://avatars.githubusercontent.test/u/1",
    });
    expect(JSON.stringify(body)).not.toContain(FAKE_TOKEN);
  }, 20000);

  it("returns authenticated:false for missing, tampered, and foreign-key cookies", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealed = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;

    const missing = await worker.fetch(
      new Request(`${ORIGIN}/auth/session`),
      env
    );
    expect(await missing.json()).toEqual({ authenticated: false });
    expect(missing.headers.get("cache-control")).toBe("no-store");

    // Flip a middle payload character: AES-GCM auth tag must reject it.
    const mid = Math.floor(sealed.length / 2);
    const tampered =
      sealed.slice(0, mid) + (sealed[mid] === "A" ? "B" : "A") + sealed.slice(mid + 1);
    const tamperedRes = await worker.fetch(
      new Request(`${ORIGIN}/auth/session`, {
        headers: { Cookie: `${SESSION_COOKIE}=${tampered}` },
      }),
      env
    );
    expect(await tamperedRes.json()).toEqual({ authenticated: false });

    // Same ciphertext sealed under a different SESSION_SECRET must not verify.
    const otherEnv = makeEnv({ SESSION_SECRET: "completely_other_secret" });
    const foreign = await worker.fetch(
      new Request(`${ORIGIN}/auth/session`, {
        headers: { Cookie: `${SESSION_COOKIE}=${sealed}` },
      }),
      otherEnv
    );
    expect(await foreign.json()).toEqual({ authenticated: false });

    // Garbage cookie values are treated as unauthenticated, never a 500.
    const garbage = await worker.fetch(
      new Request(`${ORIGIN}/auth/session`, {
        headers: { Cookie: `${SESSION_COOKIE}=not@@base64url` },
      }),
      env
    );
    expect(await garbage.json()).toEqual({ authenticated: false });
  }, 20000);
});

describe("Worker /api/github/* proxy", () => {
  it("forwards the Bearer token from the sealed cookie and pipes the response", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealed = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;

    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/github/user/repos?sort=updated&per_page=50`, {
        headers: { Cookie: `${SESSION_COOKIE}=${sealed}` },
      }),
      env
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.proxied).toBe("/user/repos?sort=updated&per_page=50");

    const upstream = calls.find((c) =>
      c.url === "https://api.github.com/user/repos?sort=updated&per_page=50"
    );
    expect(upstream).toBeTruthy();
    const headers = upstream?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(headers["User-Agent"]).toBe("folioLit-Studio");
  }, 20000);

  it("rejects proxied calls without a valid session cookie with 401", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/github/user`),
      env
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    // Zero upstream traffic for unauthenticated callers.
    expect(
      calls.filter((c) => c.url.startsWith("https://api.github.com/"))
    ).toHaveLength(0);
  }, 20000);

  it("keeps /api/github/config public and unchanged", async () => {
    const env = makeEnv();
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/github/config`),
      env
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.oauthEnabled).toBe(true);
  }, 20000);

  it("blocks disallowed GitHub API methods, endpoints, and path traversal with 403", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealedCookie = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;

    const blockedRequests = [
      new Request(`${ORIGIN}/api/github/repos/octo/story`, {
        method: "DELETE",
        headers: { Cookie: `${SESSION_COOKIE}=${sealedCookie}` },
      }),
      new Request(`${ORIGIN}/api/github/user/emails`, {
        method: "GET",
        headers: { Cookie: `${SESSION_COOKIE}=${sealedCookie}` },
      }),
      new Request(`${ORIGIN}/api/github/repos/octo/story/hooks`, {
        method: "POST",
        headers: { Cookie: `${SESSION_COOKIE}=${sealedCookie}` },
      }),
      new Request(`${ORIGIN}/api/github/orgs/acme/repos`, {
        method: "GET",
        headers: { Cookie: `${SESSION_COOKIE}=${sealedCookie}` },
      }),
    ];

    for (const req of blockedRequests) {
      const res = await worker.fetch(req, env);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden_github_endpoint" });
    }
    expect(
      isAllowedGitHubProxyRequest(
        "GET",
        "/repos/octo/story/%2e%2e/%2e%2e/user/emails"
      )
    ).toBe(false);
    expect(isAllowedGitHubProxyRequest("GET", "/repos/octo/story")).toBe(true);
    expect(
      isAllowedGitHubProxyRequest("PATCH", "/repos/octo/story/git/refs/heads/main")
    ).toBe(true);
  }, 20000);
});

describe("Worker POST /auth/logout", () => {
  it("expires mss_gh_session and subsequent session reads are unauthenticated", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    // Establish a session first (sealing is asserted above). The seal itself
    // is stateless — logout relies on the browser dropping the cookie via
    // Max-Age=0, which is exactly the behavior the client experiences.
    await runHandshake(env, calls);

    const logout = await worker.fetch(
      new Request(`${ORIGIN}/auth/logout`, { method: "POST" }),
      env
    );
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    const clearRow = cookieValue(setCookies(logout), SESSION_COOKIE);
    expect(clearRow).toBe("");
    const row = setCookies(logout).find((r) => r.startsWith(`${SESSION_COOKIE}=`));
    expect(row).toContain("HttpOnly");
    expect(row).toContain("Max-Age=0");

    // After the browser drops the cookie, hydration is unauthenticated.
    const after = await worker.fetch(
      new Request(`${ORIGIN}/auth/session`),
      env
    );
    expect(await after.json()).toEqual({ authenticated: false });
  }, 20000);
});

describe("Worker /auth/login alias", () => {
  it("redirects to GitHub authorize with state cookie and no credentials in the URL", async () => {
    const env = makeEnv();
    const res = await worker.fetch(new Request(`${ORIGIN}/auth/login`), env);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location") as string);
    expect(location.origin).toBe("https://github.com");
    expect(location.pathname).toBe("/login/oauth/authorize");
    expect(location.searchParams.get("redirect_uri")).toBe(
      `${ORIGIN}/api/github/callback`
    );
    expect(cookieValue(setCookies(res), STATE_COOKIE)).toBeTruthy();
  }, 20000);
});

// Sanity check that the module-level test helpers agree with Node crypto
// (guards against accidental drift in b64url parsing under vitest).


describe("Worker P1 security guards (audit items 2/18/36/37)", () => {
  it("rejects cross-site mutating proxy calls via Sec-Fetch-Site or Origin (item 2)", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealed = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;
    const patchUrl = `${ORIGIN}/api/github/repos/octo/story/git/refs/heads/main`;

    const crossSite = await worker.fetch(
      new Request(patchUrl, {
        method: "PATCH",
        headers: {
          Cookie: `${SESSION_COOKIE}=${sealed}`,
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({ sha: "deadbeef" }),
      }),
      env
    );
    expect(crossSite.status).toBe(403);
    expect(await crossSite.json()).toEqual({ error: "cross_origin_forbidden" });

    const evilOrigin = await worker.fetch(
      new Request(patchUrl, {
        method: "PATCH",
        headers: { Cookie: `${SESSION_COOKIE}=${sealed}`, Origin: "https://evil.test" },
        body: JSON.stringify({ sha: "deadbeef" }),
      }),
      env
    );
    expect(evilOrigin.status).toBe(403);
    expect(await evilOrigin.json()).toEqual({ error: "cross_origin_forbidden" });

    // Same-origin unsafe call still proxies.
    const sameSite = await worker.fetch(
      new Request(patchUrl, {
        method: "PATCH",
        headers: {
          Cookie: `${SESSION_COOKIE}=${sealed}`,
          "Sec-Fetch-Site": "same-origin",
          Origin: ORIGIN,
        },
        body: JSON.stringify({ sha: "deadbeef" }),
      }),
      env
    );
    expect(sameSite.status).toBe(200);
  }, 20000);

  it("clears the session cookie when upstream answers 401 (item 18)", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealed = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "https://api.github.com/user") {
          return new Response(JSON.stringify({ message: "Bad credentials" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      })
    );

    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/github/user`, {
        headers: { Cookie: `${SESSION_COOKIE}=${sealed}` },
      }),
      env
    );
    expect(res.status).toBe(401);
    const row = setCookies(res).find((r) => r.startsWith(`${SESSION_COOKIE}=`));
    expect(row).toBeTruthy();
    expect(row).toContain("Max-Age=0");
    expect(cookieValue([row as string], SESSION_COOKIE)).toBe("");
  }, 20000);

  it("rejects oversized proxy write payloads with 413 (item 37)", async () => {
    const env = makeEnv();
    const calls = mockGitHubUpstream();
    const cbRes = await runHandshake(env, calls);
    const sealed = cookieValue(setCookies(cbRes), SESSION_COOKIE) as string;

    const huge = "x".repeat(2 * 1024 * 1024 + 16);
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/github/repos/octo/story/git/blobs`, {
        method: "POST",
        headers: {
          Cookie: `${SESSION_COOKIE}=${sealed}`,
          "Sec-Fetch-Site": "same-origin",
        },
        body: huge,
      }),
      env
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    // The oversized body never reached GitHub.
    const blobCalls = calls.filter((c) =>
      c.url.endsWith("/repos/octo/story/git/blobs")
    );
    expect(blobCalls).toHaveLength(0);
  }, 20000);

  it("layers security headers on the app shell but not on JSON APIs (item 36)", async () => {
    const env = makeEnv({
      ASSETS: {
        fetch: async () =>
          new Response("<!doctype html><html></html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      },
    });
    const res = await worker.fetch(new Request(`${ORIGIN}/`), env);
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");

    const env2 = makeEnv();
    const apiRes = await worker.fetch(
      new Request(`${ORIGIN}/api/github/config`),
      env2
    );
    expect(apiRes.headers.get("Content-Security-Policy")).toBeNull();
  }, 20000);

  it("marks hashed /assets 200s immutable and keeps their ETag (item 36)", async () => {
    const env = makeEnv({
      ASSETS: {
        fetch: async () =>
          new Response("console.log(1)", {
            status: 200,
            headers: {
              "content-type": "application/javascript",
              etag: 'W/"hashed-abc"',
            },
          }),
      },
    });
    const res = await worker.fetch(
      new Request(`${ORIGIN}/assets/index-abc123.js`),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable"
    );
    expect(res.headers.get("ETag")).toBe('W/"hashed-abc"');
  }, 20000);

  it("passes 304 asset revalidations through as 304, not 404 (item 36)", async () => {
    const env = makeEnv({
      ASSETS: {
        fetch: async () => new Response(null, { status: 304 }),
      },
    });
    const res = await worker.fetch(
      new Request(`${ORIGIN}/assets/index-abc123.js`),
      env
    );
    expect(res.status).toBe(304);
  }, 20000);
});
