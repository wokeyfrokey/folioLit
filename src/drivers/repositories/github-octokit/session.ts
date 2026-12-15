/**
 * Cookie-backed GitHub session client.
 *
 * The OAuth access token lives ONLY inside the HttpOnly `mss_gh_session`
 * cookie sealed by the Cloudflare Worker (see src/worker.ts). The browser
 * never sees it: hydration hits `GET /auth/session`, GitHub REST traffic is
 * proxied through `/api/github/*` (where the Worker attaches
 * `Authorization: Bearer …`), and sign-out calls `POST /auth/logout`.
 *
 * Because the proxy mirrors api.github.com paths one-to-one, the existing
 * Octokit driver works unchanged against it by pointing `baseUrl` at
 * `/api/github` — no token plumbing needed.
 */
import { Octokit } from "@octokit/rest";
import type { OctokitLike } from "./auth";

export interface CookieSessionStatus {
  authenticated: boolean;
  login?: string | null;
  avatarUrl?: string | null;
}

/**
 * Module-level mode flag: set once when `GET /auth/session` reports an
 * authenticated HttpOnly cookie. The Octokit client factory reads it to
 * switch tokenless clients onto the Worker proxy instead of api.github.com.
 * Nothing here persists the token anywhere — the credential stays in the
 * browser's cookie jar, unreachable from JS.
 */
let cookieSessionActive = false;

export function setCookieSessionActive(active: boolean): void {
  cookieSessionActive = active;
}

export function isCookieSessionActive(): boolean {
  return cookieSessionActive;
}

/**
 * Hydrate the Worker-managed session. Returns `null` when the endpoint is
 * unreachable (plain `vite dev` without the Worker, offline sandbox boots,
 * or network errors) so callers can fall back to the manual PAT flow.
 */
export async function fetchCookieSession(): Promise<CookieSessionStatus | null> {
  try {
    const res = await fetch("/auth/session", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as CookieSessionStatus;
    return typeof data?.authenticated === "boolean" ? data : null;
  } catch {
    // Unreachable Worker (plain vite dev returns SPA HTML here) or malformed
    // JSON: treat as "no cookie session", never surface a console error.
    return null;
  }
}

/** Ask the Worker to expire `mss_gh_session`. Best-effort; never throws. */
export async function requestCookieLogout(): Promise<void> {
  cookieSessionActive = false;
  try {
    await fetch("/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    /* already cleared in-memory mode flag; the cookie is gone with the server. */
  }
}

/**
 * Octokit client whose requests resolve against the Worker proxy
 * (`/api/github/repos/…` → `https://api.github.com/repos/…`). The Worker
 * injects the Authorization header from the sealed cookie, so this client
 * carries no credentials client-side.
 */
export function createOctokitSessionClient(): OctokitLike {
  return new Octokit({
    baseUrl: "/api/github",
    request: {
      fetch: (request: RequestInfo | URL, options?: RequestInit) =>
        globalThis.fetch(request, { ...options, credentials: "same-origin" }),
    },
  }) as unknown as OctokitLike;
}
