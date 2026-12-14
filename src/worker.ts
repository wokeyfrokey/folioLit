export interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

const STATE_COOKIE = "gh_oauth_state";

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/github/config" && request.method === "GET") {
      const oauthEnabled = Boolean(
        env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      );
      return new Response(JSON.stringify({ oauthEnabled }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "cache-control": "no-store",
        },
      });
    }

    if (url.pathname === "/api/github/login" && request.method === "GET") {
      if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
        return new Response("GitHub OAuth is not configured.", { status: 501 });
      }
      const state = crypto.randomUUID();
      const redirectUri = `${url.origin}/api/github/callback`;
      const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
      authorizeUrl.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
      authorizeUrl.searchParams.set("redirect_uri", redirectUri);
      authorizeUrl.searchParams.set("scope", "repo");
      authorizeUrl.searchParams.set("state", state);

      const headers = new Headers();
      headers.set("Location", authorizeUrl.toString());
      headers.set(
        "Set-Cookie",
        `${STATE_COOKIE}=${encodeURIComponent(state)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`
      );
      return new Response(null, { status: 302, headers });
    }

    if (url.pathname === "/api/github/callback" && request.method === "GET") {
      if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
        return new Response("GitHub OAuth is not configured.", { status: 501 });
      }

      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const oauthError = url.searchParams.get("error");

      if (oauthError) {
        return Response.redirect(
          `${url.origin}/#github_oauth_error=${encodeURIComponent(oauthError)}`,
          302
        );
      }

      const cookies = parseCookies(request.headers.get("Cookie"));
      if (!code || !state || cookies[STATE_COOKIE] !== state) {
        return new Response("Invalid OAuth state.", { status: 400 });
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
            client_id: env.GITHUB_CLIENT_ID,
            client_secret: env.GITHUB_CLIENT_SECRET,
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
      headers.set(
        "Set-Cookie",
        `${STATE_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
      );

      if (!tokenRes.ok || !tokenJson.access_token) {
        const msg = tokenJson.error_description || tokenJson.error || "oauth_failed";
        headers.set(
          "Location",
          `${url.origin}/#github_oauth_error=${encodeURIComponent(msg)}`
        );
        return new Response(null, { status: 302, headers });
      }

      headers.set(
        "Location",
        `${url.origin}/#github_token=${encodeURIComponent(tokenJson.access_token)}`
      );
      return new Response(null, { status: 302, headers });
    }

    return env.ASSETS.fetch(request);
  },
};
