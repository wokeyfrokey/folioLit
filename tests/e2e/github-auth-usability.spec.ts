import { expect, test, type Page, type Route } from "@playwright/test";

function b64(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64");
}

async function openPatFallback(page: Page) {
  await page.getByRole("button", { name: /Using a personal access token instead\?/i }).click();
}

/**
 * Emulates an authenticated `mss_gh_session` HttpOnly cookie: `GET /auth/session`
 * hydrates and `/api/github/*` proxy calls succeed. The raw token is faked
 * server-side (Worker realm), so nothing here can leak into the page.
 */
async function mockCookieSession(page: Page) {
  await page.route("**/auth/session", async (route) => {
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        login: "octo-writer",
        avatarUrl: "https://avatars.githubusercontent.test/u/7",
      }),
    });
  });
  await page.route("**/auth/logout", async (route) => {
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
}

async function mockGitHubSuccess(page: Page) {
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
      "func set_flag(flag_name: String) -> void:",
      "\tpass",
      "func record_mistake(key: String, weight: int = 1) -> void:",
      "\tpass",
    ].join("\n"),
    blob_diary: [
      "~ start",
      "\tGabriel [#Base]: Opening my old diary.",
      "\tdo StoryState.add_tokens(1)",
      "\t=> END",
    ].join("\n"),
    blob_psp: [
      "~ start",
      "\tJasmine [#Smirk]: Ready to play?",
      "\t=> END",
    ].join("\n"),
  };

  const handler = async (route: Route) => {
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
            owner: { avatar_url: "https://avatars.githubusercontent.com/u/1?v=4" },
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
            { path: "Resources/Dialogue Scripts/Jas's PSP (Week1).dialogue", mode: "100644", type: "blob", sha: "blob_psp" },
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
  };

  await page.route("https://api.github.com/**", handler);
  // Worker cookie-session proxy: same GitHub payloads under /api/github/*.
  await page.route(/\/api\/github\/(?!config)/, handler);
}

test.describe("GitHub Authentication & Repository Sync Usability", () => {
  for (const vp of [
    { name: "desktop-1440", width: 1440, height: 900, hasTouch: false },
    { name: "mobile-393", width: 393, height: 852, hasTouch: true },
  ] as const) {
    test(`AUTH-01 (${vp.name}): OAuth-first CTA, collapsible PAT masking, and empty-token validation`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        hasTouch: vp.hasTouch,
        isMobile: vp.hasTouch,
      });
      const page = await context.newPage();
      await page.goto("/");

      await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
      await openPatFallback(page);

      const patInput = page.locator("#mss-pat-input");
      await expect(patInput).toHaveAttribute("type", "password");
      await expect(patInput).toHaveAttribute("autocomplete", "off");
      await expect(patInput).toHaveAttribute("spellcheck", "false");

      await expect(page.getByText(/Contents: Read & Write/i)).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow).toBe(false);

      await page.getByRole("button", { name: "Show PAT" }).click();
      await expect(patInput).toHaveAttribute("type", "text");
      await page.getByRole("button", { name: "Hide PAT" }).click();
      await expect(patInput).toHaveAttribute("type", "password");

      await page.getByRole("button", { name: "Continue →" }).click();
      await expect(page.getByRole("alert")).toContainText(/valid GitHub Fine-Grained PAT/i);

      await context.close();
    });
  }

  test("AUTH-02: Token memory-only hygiene (0 PAT bytes in localStorage/sessionStorage/cookie) & reload reset", async ({
    page,
  }) => {
    await mockGitHubSuccess(page);
    await page.goto("/");
    await openPatFallback(page);

    const secretPat = "ghp_mockValidToken123";
    await page.locator("#mss-pat-input").fill(secretPat);
    await page.getByRole("button", { name: "Continue →" }).click();
    await page.locator("#mss-repo-input").fill("AlaineMagz/Across-The-Table");
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();

    await expect(page.getByText("AlaineMagz/Across-The-Table")).toBeVisible();

    const leaked = await page.evaluate(async (pat) => {
      const ls = JSON.stringify(window.localStorage);
      const ss = JSON.stringify(window.sessionStorage);
      const ck = document.cookie;
      return ls.includes(pat) || ss.includes(pat) || ck.includes(pat);
    }, secretPat);
    expect(leaked).toBe(false);

    await page.reload();
    await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  });

  test("AUTH-03: Human-readable error UX for 401, 403, and 404 without raw stack dumps", async ({
    page,
  }) => {
    let mode: "401" | "403" | "404" = "401";
    await page.route("https://api.github.com/**", async (route) => {
      if (route.request().url().includes("/user/repos")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
      if (mode === "401") {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ message: "Bad credentials" }),
        });
      }
      if (mode === "403") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ message: "API rate limit exceeded" }),
        });
      }
      return route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ message: "Not Found" }),
      });
    });

    await page.goto("/");
    await openPatFallback(page);
    await page.locator("#mss-pat-input").fill("ghp_mockToken999");
    await page.getByRole("button", { name: "Continue →" }).click();
    await page.locator("#mss-repo-input").fill("AlaineMagz/Across-The-Table");

    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();
    await expect(page.getByRole("alert")).toContainText(/expired or is invalid/i);
    await expect(page.getByRole("button", { name: "Re-enter PAT" })).toBeVisible();

    mode = "403";
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();
    await expect(page.getByRole("alert")).toContainText(/403/i);
    await expect(page.getByRole("button", { name: "Switch to Offline Sandbox" })).toBeVisible();

    mode = "404";
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();
    await expect(page.getByRole("alert")).toContainText(/404/i);
    await expect(page.locator("#mss-repo-input")).toHaveValue("AlaineMagz/Across-The-Table");
  });

  test("AUTH-04 & AUTH-05: Live hydration, StoryState API reflection, Refresh API, Invite Link, and Disconnect", async ({
    page,
  }) => {
    await mockGitHubSuccess(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await openPatFallback(page);

    await page.locator("#mss-pat-input").fill("ghp_mockValidToken123");
    await page.getByRole("button", { name: "Continue →" }).click();
    // Paste full GitHub URL and verify automatic normalization
    await page.locator("#mss-repo-input").fill("https://github.com/AlaineMagz/Across-The-Table");
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();

    await expect(page.getByText("AlaineMagz/Across-The-Table")).toBeVisible();
    await expect(page.getByText("Gab's Old Diary (Week1).dialogue")).toBeVisible();
    await expect(page.getByText("ƒ add_tokens")).toBeVisible();
    await expect(page.getByText("ƒ set_flag")).toBeVisible();
    await page.getByTestId("mss-topbar-overflow").click();
    await expect(page.getByRole("button", { name: /Copy Writer Invite Link/i })).toBeVisible();

    await page.getByRole("button", { name: /Refresh API/i }).click();
    await expect(page.getByText("Gab's Old Diary (Week1).dialogue")).toBeVisible();

    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByTestId("mss-sign-out").click();
    await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  });

  test("AUTH-06: Continue with GitHub button renders when /api/github/config returns oauthEnabled: true", async ({
    page,
  }) => {
    await page.route("**/api/github/config", async (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ oauthEnabled: true }),
      });
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  });

  test("AUTH-07: Worker cookie session hydrates the repo picker; legacy #github_token is scrubbed and never used", async ({
    page,
  }) => {
    await mockGitHubSuccess(page);
    await mockCookieSession(page);
    const legacyToken = "gho_legacyShouldBeDiscarded";
    await page.goto(`/#github_token=${legacyToken}`);

    // Repo picker appears from the HttpOnly cookie hydration (no token given).
    await expect(page.getByRole("button", { name: /AlaineMagz\/Across-The-Table/i })).toBeVisible();
    await expect(page.getByTestId("mss-session-status")).toContainText("octo-writer");
    expect(await page.evaluate(() => window.location.hash)).toBe("");

    const leaked = await page.evaluate((tok) => {
      return (
        JSON.stringify(window.localStorage).includes(tok) ||
        JSON.stringify(window.sessionStorage).includes(tok) ||
        document.cookie.includes(tok)
      );
    }, legacyToken);
    expect(leaked).toBe(false);
  });

  test("AUTH-08: Unconfigured OAuth shows inline setup guidance and #github_oauth_error= is surfaced cleanly", async ({
    page,
  }) => {
    await page.route("**/api/github/config", async (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          oauthEnabled: false,
          hasClientId: false,
          hasClientSecret: false,
        }),
      });
    });

    await page.goto("/");
    const oauthBtn = page.getByRole("button", { name: "Continue with GitHub" });
    await expect(oauthBtn).toBeVisible();
    await oauthBtn.click();
    await expect(page.getByRole("status")).toContainText("GITHUB_CLIENT_ID");

    await page.goto("about:blank");
    await page.goto("/#github_oauth_error=access_denied");
    await expect(page.getByRole("alert")).toContainText("access_denied");
    expect(await page.evaluate(() => window.location.hash)).toBe("");
  });

  test("AUTH-09: Shareable invite link (?repo=...&branch=main) auto-connects via Worker cookie session", async ({
    page,
  }) => {
    await mockGitHubSuccess(page);
    await mockCookieSession(page);
    await page.goto(
      "/?repo=AlaineMagz/Across-The-Table&branch=main&dir=Resources/Dialogue+Scripts"
    );
    // Scoped: the Pull Activity Console + branch pill can echo these strings, so
    // assert on the first match rather than a strict single match.
    await expect(page.getByText("AlaineMagz/Across-The-Table").first()).toBeVisible();
    await expect(page.getByText("Gab's Old Diary (Week1).dialogue").first()).toBeVisible();
  });

  test("AUTH-10: Tab-indented ~ start, same-indent beats, CRLF, and StoryState autoload hydrate with 0 false edits", async ({
    page,
  }) => {
    const blobs: Record<string, string> = {
      blob_att_godot: [
        "[application]",
        'config/name="Across-The-Table"',
        'dialogue_manager/runtime/state_autoload_shortcuts=PackedStringArray("StoryState")',
        "",
        "[autoload]",
        'StoryState="*res://Scripts/Autoloads/story_state.gd"',
        'DialogueManager="*res://addons/dialogue_manager/dialogue_manager.gd"',
        'AudioManager="*res://Scripts/Autoloads/audio_manager.gd"',
      ].join("\n"),
      blob_att_story: [
        "extends Node",
        "var week_day: int = 1",
        "func add_tokens(amount: int = 1) -> void:",
        "\tpass",
        "func set_flag(flag_name: String) -> void:",
        "\tpass",
      ].join("\n"),
      blob_att_dm: [
        "extends Node",
        "func get_next_dialogue_line(resource, title := ''):",
        "\tpass",
      ].join("\n"),
      blob_att_audio: [
        "extends Node",
        "func set_volume(bus: String, value: float) -> void:",
        "\tpass",
      ].join("\n"),
      blob_att_week2_dvd: [
        "\t~ start",
        "\tParent: Good morning.",
        "\tGabriel [#Smirk]: Ready.",
        "\t- Clarify",
        "\t\t# [mistake]",
        "\t\tParent: Try again.",
        "\t\t=> after_section_1",
        "\t~ after_section_1",
        "\tParent: Back inside.",
        "\t=> END",
        "",
      ].join("\r\n"),
    };

    await page.route("https://api.github.com/**", async (route) => {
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
              owner: { avatar_url: "https://avatars.githubusercontent.com/u/1?v=4" },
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
          body: JSON.stringify({ object: { sha: "commit_att_1" } }),
        });
      }
      if (url.includes("/git/commits/commit_att_1")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ sha: "commit_att_1", tree: { sha: "tree_att_1" } }),
        });
      }
      if (url.includes("/git/trees/tree_att_1")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            sha: "tree_att_1",
            truncated: false,
            tree: [
              { path: "project.godot", mode: "100644", type: "blob", sha: "blob_att_godot" },
              { path: "Scripts/Autoloads/story_state.gd", mode: "100644", type: "blob", sha: "blob_att_story" },
              { path: "addons/dialogue_manager/dialogue_manager.gd", mode: "100644", type: "blob", sha: "blob_att_dm" },
              { path: "Scripts/Autoloads/audio_manager.gd", mode: "100644", type: "blob", sha: "blob_att_audio" },
              {
                path: "Resources/Dialogue Scripts/WEEK 2 DIALOGUE/Gab's DVD (Week2).dialogue",
                mode: "100644",
                type: "blob",
                sha: "blob_att_week2_dvd",
              },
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

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await openPatFallback(page);
    await page.locator("#mss-pat-input").fill("ghp_mockAttToken123");
    await page.getByRole("button", { name: "Continue →" }).click();
    await page.locator("#mss-repo-input").fill("AlaineMagz/Across-The-Table");
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();

    await expect(page.getByText("Gab's DVD (Week2).dialogue")).toBeVisible();
    await expect(page.getByText(/Up to date ✓/)).toBeVisible();

    // All beats inside `\t~ start` and `\t~ after_section_1` must expand onto canvas.
    await expect(page.getByText("Good morning.", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Ready.", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("#Smirk", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("[mistake]", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Try again.", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Back inside.", { exact: false }).first()).toBeVisible();

    // Game Functions dock exposes StoryState only (zero DialogueManager / AudioManager leakage).
    const dock = page.getByTestId("mss-game-functions");
    await expect(dock).toContainText("add_tokens");
    await expect(dock).toContainText("set_flag");
    const dockText = await dock.innerText();
    expect(dockText).not.toContain("get_next_dialogue_line");
    expect(dockText).not.toContain("set_volume");
  });
});
