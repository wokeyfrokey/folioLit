/**
 * #2 Cookie Integration (Tier 1): the GitHub session lives ONLY in an
 * HttpOnly `mss_gh_session` cookie managed by the Cloudflare Worker.
 * These specs simulate the Worker endpoints (cookie-jar aware) and prove the
 * SPA hydrates across reloads, signs out cleanly, leaks zero credentials
 * into URL/Web Storage, and never breaks the Offline Sandbox.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

function b64(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64");
}

async function mockGitHubProxy(page: Page) {
  const blobs: Record<string, string> = {
    blob_godot: [
      "[application]",
      'config/name="Across-The-Table"',
      'dialogue_manager/runtime/state_autoload_shortcuts=PackedStringArray("StoryState")',
      "",
      "[autoload]",
      'StoryState="*res://Scripts/Autoloads/story_state.gd"',
    ].join("\n"),
    blob_story_state: [
      "extends Node",
      "var gab_tokens: int = 0",
      "func add_tokens(amount: int = 1) -> void:",
      "\tpass",
    ].join("\n"),
    blob_diary: [
      "~ start",
      "\tGabriel [#Base]: Opening my old diary.",
      "\t=> END",
    ].join("\n"),
  };

  await page.route(/\/api\/github\/(?!config)/, async (route) => {
    const url = route.request().url();
    if (url.includes("/user/repos")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            full_name: "AlaineMagz/Across-The-Table",
            default_branch: "main",
            updated_at: "2026-12-14T00:00:00Z",
            owner: { avatar_url: "https://avatars.githubusercontent.test/u/1?v=4" },
          },
        ]),
      });
    }
    if (url.endsWith("/repos/AlaineMagz/Across-The-Table")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ permissions: { pull: true, push: true, admin: false } }),
      });
    }
    if (url.includes("/branches/main")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ protected: false }),
      });
    }
    if (url.includes("/git/ref/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ object: { sha: "commit_base_1" } }),
      });
    }
    if (url.includes("/git/commits/commit_base_1")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ sha: "commit_base_1", tree: { sha: "tree_root_1" } }),
      });
    }
    if (url.includes("/git/trees/tree_root_1")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          sha: "tree_root_1",
          truncated: false,
          tree: [
            { path: "project.godot", mode: "100644", type: "blob", sha: "blob_godot" },
            { path: "Scripts/Autoloads/story_state.gd", mode: "100644", type: "blob", sha: "blob_story_state" },
            { path: "Resources/Dialogue Scripts/Gab's Old Diary (Week1).dialogue", mode: "100644", type: "blob", sha: "blob_diary" },
          ],
        }),
      });
    }
    const blobMatch = /\/git\/blobs\/([^?]+)/.exec(url);
    if (blobMatch?.[1] && blobs[blobMatch[1]]) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          sha: blobMatch[1],
          encoding: "base64",
          content: b64(blobs[blobMatch[1]]!),
        }),
      });
    }
    return route.fulfill({ status: 404, body: JSON.stringify({ message: "Not Found" }) });
  });
}

/**
 * Worker stand-in wired to the real browser cookie jar: `/auth/session` is
 * only authenticated while `mss_gh_session` exists, and `/auth/logout`
 * removes it (mirroring the Max-Age=0 Set-Cookie).
 */
async function installCookieSessionWorker(
  page: Page,
  context: BrowserContext,
  counters: { sessionChecks: number; logouts: number }
) {
  const workerState = { authenticated: true };
  await context.addCookies([
    {
      name: "mss_gh_session",
      value: "iv0-sealed-ciphertext-forgery-resistant",
      url: "http://127.0.0.1:4173",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.route("**/auth/session", async (route) => {
    counters.sessionChecks += 1;
    const hasCookie = (route.request().headers()["cookie"] ?? "").includes(
      "mss_gh_session="
    );
    const authenticated = workerState.authenticated && hasCookie;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        authenticated
          ? { authenticated: true, login: "octo-writer", avatarUrl: null }
          : { authenticated: false }
      ),
    });
  });
  await page.route("**/auth/logout", async (route) => {
    counters.logouts += 1;
    // Mirrors the real Worker: expire the cookie (browser-side drop).
    workerState.authenticated = false;
    await context.clearCookies({ name: "mss_gh_session" });
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  await mockGitHubProxy(page);
}

test.describe("Cookie-backed GitHub session (#2 Cookie Integration)", () => {
  test("CSA-01: Reload preserves the authenticated session via HttpOnly cookie with zero token bytes in URL or Web Storage", async ({
    page,
    context,
  }) => {
    const counters = { sessionChecks: 0, logouts: 0 };
    await installCookieSessionWorker(page, context, counters);

    await page.goto("/");
    await expect(page.getByTestId("mss-session-status")).toContainText(
      "octo-writer"
    );
    await expect(
      page.getByRole("button", { name: /AlaineMagz\/Across-The-Table/i })
    ).toBeVisible();
    const checksAfterFirstLoad = counters.sessionChecks;
    expect(checksAfterFirstLoad).toBeGreaterThanOrEqual(1);

    await page.reload();
    await expect(page.getByTestId("mss-session-status")).toContainText(
      "octo-writer"
    );
    expect(counters.sessionChecks).toBeGreaterThan(checksAfterFirstLoad);

    const hygiene = await page.evaluate(() => ({
      hash: window.location.hash,
      search: window.location.search,
      local: JSON.stringify(window.localStorage),
      session: JSON.stringify(window.sessionStorage),
      visibleCookies: document.cookie,
    }));
    expect(hygiene.hash).toBe("");
    expect(hygiene.search).not.toMatch(/token/i);
    expect(hygiene.local).not.toMatch(/github_token|gho_|mss_gh_session/i);
    expect(hygiene.session).not.toMatch(/github_token|gho_|mss_gh_session/i);
    // HttpOnly means the sealed cookie is invisible to JS.
    expect(hygiene.visibleCookies).not.toContain("mss_gh_session");
  });

  test("CSA-02: TopBar Sign out POSTs /auth/logout and returns cleanly to the unauthenticated entry screen", async ({
    page,
    context,
  }) => {
    const counters = { sessionChecks: 0, logouts: 0 };
    await installCookieSessionWorker(page, context, counters);

    // Invite link auto-connects the repo through the cookie session.
    await page.goto(
      "/?repo=AlaineMagz/Across-The-Table&branch=main&dir=Resources/Dialogue+Scripts"
    );
    await expect(page.getByText("Gab's Old Diary (Week1).dialogue")).toBeVisible({
      timeout: 15_000,
    });

    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByTestId("mss-sign-out").click();
    await expect(
      page.getByRole("button", { name: "Continue with GitHub" })
    ).toBeVisible({ timeout: 10_000 });
    expect(counters.logouts).toBe(1);

    // Cookie really gone: a reload lands on the unauthenticated entry screen.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Continue with GitHub" })
    ).toBeVisible();
    await expect(page.getByTestId("mss-session-status")).toHaveCount(0);
  });

  test("CSA-03: Offline Sandbox still boots with 0 auth requirements and 0 page errors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    // No Worker available at all (plain vite dev): every auth probe must
    // degrade silently, never block the sandbox.
    await page.route("**/auth/session", async (route) => {
      return route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "no worker",
      });
    });
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Continue with GitHub" })
    ).toBeVisible();
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
    await expect(page.getByText("Sandbox Mode (Local Only)")).toBeVisible({
      timeout: 15_000,
    });
    expect(errors).toHaveLength(0);
  });

  test("CSA-04: Legacy #github_token= hash is scrubbed without authenticating (zero leak)", async ({
    page,
  }) => {
    const counters = { sessionChecks: 0, logouts: 0 };
    // Unauthenticated Worker: the stale URL token must NOT log anyone in.
    await page.route("**/auth/session", async (route) => {
      counters.sessionChecks += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: false }),
      });
    });
    await page.goto("/#github_token=gho_staleShouldBeIgnored");

    await expect(
      page.getByRole("button", { name: "Continue with GitHub" })
    ).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toBe("");
    const leaked = await page.evaluate(() =>
      [
        JSON.stringify(window.localStorage),
        JSON.stringify(window.sessionStorage),
        window.location.href,
      ].join("|")
    );
    expect(leaked).not.toContain("gho_staleShouldBeIgnored");
  });
});
