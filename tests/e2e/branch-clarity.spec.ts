import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * GitHub UX clarity: branch pill + switch/create menu with dirty-state guard,
 * plain-language status badge, explicit Pull/Push controls, publish target
 * context, main-branch hint, and post-action toasts with GitHub links.
 */

function b64(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64");
}

const BLOBS: Record<string, string> = {
  blob_godot: ['[application]', 'config/name="Across-The-Table"', ""].join("\n"),
  blob_diary: [
    "~ start",
    "\tGabriel [#Base]: Opening my old diary.",
    "\tdo StoryState.add_tokens(1)",
    "\t=> END",
  ].join("\n"),
  blob_diary_v2: [
    "~ start",
    "\tGabriel [#Base]: Opening my old diary.",
    "\tdo StoryState.add_tokens(1)",
    "\t=> END",
    "",
    "~ week2",
    "\tGabriel [#Base]: A new page.",
    "\t=> END",
  ].join("\n"),
};

interface RemoteState {
  head: string;
  emptyTree?: boolean;
}

async function mockGitHub(page: Page, remote: RemoteState = { head: "commit_base_1" }) {
  await page.route("**/auth/session", async (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      // Unauthenticated: forces the PAT path (token-based calls hit
      // api.github.com directly, which this handler also mocks).
      body: JSON.stringify({ authenticated: false }),
    })
  );
  const handler = async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes("/user/repos")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            full_name: "AlaineMagz/Across-The-Table",
            default_branch: "main",
            updated_at: "2026-12-14T00:00:00Z",
            owner: { avatar_url: "https://avatars.test/u/1" },
          },
        ]),
      });
    }
    if (url.endsWith("/repos/AlaineMagz/Across-The-Table")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          default_branch: "main",
          permissions: { pull: true, push: true, admin: false },
        }),
      });
    }
    if (/\/repos\/[^/]+\/[^/]+\/branches\/main/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ protected: false }),
      });
    }
    if (/\/repos\/[^/]+\/[^/]+\/branches(\?|$)/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { name: "main", commit: { sha: "commit_base_1" } },
          { name: "feat/dialogue-polish", commit: { sha: "commit_feat_1" } },
        ]),
      });
    }
    // Create branch (POST /git/refs)
    if (method === "POST" && url.endsWith("/git/refs")) {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ ref: "refs/heads/new", object: { sha: "commit_base_1" } }),
      });
    }
    // Push pipeline: blob → tree → commit → ref update (never wired in tests,
    // but every call must return a well-formed payload).
    if (method === "POST" && url.endsWith("/git/blobs")) {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ sha: "blob_pushed_1" }),
      });
    }
    if (method === "POST" && url.endsWith("/git/trees")) {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ sha: "tree_pushed_1" }),
      });
    }
    if (method === "POST" && url.endsWith("/git/commits")) {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ sha: "abc123def456" }),
      });
    }
    if (method === "PATCH" && url.includes("/git/refs/")) {
      // The mock remote must honestly advance, like GitHub would.
      remote.head = "abc123def456";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ object: { sha: "abc123def456" } }),
      });
    }
    if (url.includes("/git/ref/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ object: { sha: remote.head } }),
      });
    }
    if (url.includes("/git/commits/commit_new_head")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ sha: "commit_new_head", tree: { sha: "tree_new_1" } }),
      });
    }
    if (url.includes("/git/trees/tree_new_1")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          sha: "tree_new_1",
          truncated: false,
          tree: [
            { path: "project.godot", mode: "100644", type: "blob", sha: "blob_godot" },
            {
              path: "Resources/Dialogue Scripts/Gab's Old Diary (Week1).dialogue",
              mode: "100644",
              type: "blob",
              sha: "blob_diary_v2",
            },
          ],
        }),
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
          tree: remote.emptyTree
            ? [
                {
                  path: "project.godot",
                  mode: "100644",
                  type: "blob",
                  sha: "blob_godot",
                },
              ]
            : [
                {
                  path: "project.godot",
                  mode: "100644",
                  type: "blob",
                  sha: "blob_godot",
                },
                {
                  path: "Resources/Dialogue Scripts/Gab's Old Diary (Week1).dialogue",
                  mode: "100644",
                  type: "blob",
                  sha: "blob_diary",
                },
              ],
        }),
      });
    }
    const blobMatch = /\/git\/blobs\/([^?]+)/.exec(url);
    if (blobMatch?.[1] && BLOBS[blobMatch[1]]) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          sha: blobMatch[1],
          encoding: "base64",
          content: b64(BLOBS[blobMatch[1]]!),
        }),
      });
    }
    return route.fulfill({
      status: 404,
      body: JSON.stringify({ message: `Not Found UNMOCKED: ${method} ${url}` }),
    });
  };
  await page.route("https://api.github.com/**", handler);
  await page.route(/\/api\/github\/(?!config)/, handler);
}

async function connectRepo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Using a personal access token instead\?/i }).click();
  await page.locator("#mss-pat-input").fill("ghp_mockClarity123");
  await page.getByRole("button", { name: "Continue →" }).click();
  await page.locator("#mss-repo-input").fill("AlaineMagz/Across-The-Table");
  await page.getByRole("button", { name: "Open Narrative Workspace" }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
}

async function dirtyOneFile(page: Page) {
  await page.getByTestId("mss-zoom-fit").click();
  const prose = page
    .locator(".react-flow__node-dialogue_line")
    .first()
    .getByTestId("mss-inline-prose")
    .first();
  await prose.click();
  await prose.fill("Rewritten line from the clarity E2E.");
  await prose.blur();
  await expect(page.getByTestId("mss-changes-pill")).toContainText("1 unpublished");
}

test.describe("GitHub branch & sync clarity", () => {
  test("CLARITY-01: branch pill lists branches, marks current, creates + switches with drafts carried", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockGitHub(page);
    await connectRepo(page);

    // Baseline labels.
    await expect(page.getByTestId("mss-branch-pill")).toContainText("main");
    await expect(page.getByTestId("mss-changes-pill")).toContainText("Up to date ✓");

    await page.getByTestId("mss-branch-pill").click();
    const menu = page.getByTestId("mss-branch-menu");
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("Switch to an existing branch");
    await expect(menu.getByTestId("mss-branch-row").filter({ hasText: "feat/dialogue-polish" }))
      .toBeVisible();
    await expect(menu.getByText("current")).toBeVisible();

    // Create form: live sanitize preview + explanation that drafts come along.
    await page.getByTestId("mss-branch-create-open").click();
    await page.getByTestId("mss-branch-new-name").fill("Week 2 polish");
    await expect(page.getByText("Will be created as")).toBeVisible();
    await expect(menu.getByText("Week-2-polish", { exact: true })).toBeVisible();
    await expect(menu).toContainText("Your current changes will come with you.");

    await page.getByTestId("mss-branch-create-confirm").click();
    await expect(page.getByText(/Created & switched to Week-2-polish/)).toBeVisible();
    await expect(page.getByTestId("mss-branch-pill")).toContainText("Week-2-polish");
    await expect(page).toHaveURL(/branch=Week-2-polish/);
  });

  test("CLARITY-02: switching with unpublished changes requires an explicit Discard & Switch", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockGitHub(page);
    await connectRepo(page);
    await dirtyOneFile(page);

    await page.getByTestId("mss-branch-pill").click();
    await page
      .getByTestId("mss-branch-row")
      .filter({ hasText: "feat/dialogue-polish" })
      .click();

    // Guard appears — no silent switch.
    const confirm = page.getByTestId("mss-branch-switch-confirm");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("will be LOST");
    await page.getByTestId("mss-branch-switch-cancel").click();
    await expect(confirm).not.toBeVisible();
    await expect(page.getByTestId("mss-branch-pill")).toContainText("main");
    await expect(page.getByTestId("mss-changes-pill")).toContainText("1 unpublished");

    // Confirmed discard switches, re-pulls, and clears the dirty badge.
    // (Menu is still open — click the row again and accept.)
    await page
      .getByTestId("mss-branch-row")
      .filter({ hasText: "feat/dialogue-polish" })
      .click();
    await page.getByTestId("mss-branch-discard-switch").click();
    await expect(page.getByText(/Switched to branch feat\/dialogue-polish/)).toBeVisible();
    await expect(page.getByTestId("mss-branch-pill")).toContainText("feat/dialogue-polish");
    await expect(page.getByTestId("mss-changes-pill")).toContainText("Up to date ✓");
  });

  test("CLARITY-03: Pull control is explicit and guarded when drafts exist", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockGitHub(page);
    await connectRepo(page);

    await expect(page.getByTestId("mss-pull-latest")).toContainText("Pull from main");
    await page.getByTestId("mss-pull-latest").click();
    await expect(page.getByText(/Already up to date with main/)).toBeVisible();

    await dirtyOneFile(page);
    await page.getByTestId("mss-pull-latest").click();
    const confirm = page.getByTestId("mss-pull-confirm");
    await expect(confirm).toContainText("1 unpublished change");
    await page.getByTestId("mss-pull-confirm-cancel").click();
    await expect(page.getByTestId("mss-changes-pill")).toContainText("1 unpublished");
  });

  test("CLARITY-04: Push button names target, modal shows target + main hint, success links", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockGitHub(page);
    await connectRepo(page);
    await dirtyOneFile(page);

    await expect(page.getByTestId("mss-publish-button")).toContainText(
      "Push 1 file to main"
    );
    await page.getByTestId("mss-publish-button").click();
    await expect(page.getByTestId("mss-publish-target")).toContainText(
      "AlaineMagz/Across-The-Table · branch main"
    );
    await expect(page.getByTestId("mss-publish-main-hint")).toBeVisible();
    await page.getByTestId("mss-publish-create-branch-shortcut").click();
    await expect(page.getByTestId("mss-publish-main-hint")).not.toBeVisible();
    await expect(page.getByPlaceholder("new-branch-name")).toBeVisible();

    // Go back to direct push and complete it against the mock.
    await page.getByLabel("+ Create New Branch").uncheck();
    await page.getByTestId("mss-publish-confirm").click();
    // Push Activity console mirrors the real write milestones (scope → ref),
    // same drawer the pull flow uses.
    const pushConsole = page.getByTestId("mss-push-console");
    await expect(pushConsole).toBeVisible();
    await expect(pushConsole.locator('[data-step="blob"]').first()).toBeVisible();
    await expect(pushConsole.locator('[data-step="commit"]')).toBeVisible();
    await expect(pushConsole.locator('[data-step="ref"]')).toBeVisible();
    await expect(pushConsole).toContainText(/Pushed \d+ file\(s\), removed \d+/);
    await expect(page.getByTestId("mss-publish-status")).toContainText(
      /Pushed \d+ file\(s\) to main/
    );
    // Links: commit + branch. No PR-shortcut link because we pushed to the
    // default branch itself.
    await expect(page.getByTestId("mss-publish-result-links")).toContainText(
      "View commit abc123d on GitHub"
    );
    await expect(page.getByTestId("mss-publish-result-links")).toContainText(
      "Browse branch main"
    );
    await expect(
      page.getByTestId("mss-publish-result-links").getByText(/Pull Request/)
    ).toHaveCount(0);
    // App toast after the commit lands.
    await expect(page.getByText(/Pushed to main · commit abc123d/)).toBeVisible();
    await expect(page.getByTestId("mss-changes-pill")).toContainText("Up to date ✓");
  });

  test("CLARITY-05: sandbox mode hides all branch/sync network controls", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
    await expect(page.getByTestId("mss-publish-button")).toBeVisible();

    await expect(page.getByTestId("mss-branch-pill")).toHaveCount(0);
    await expect(page.getByTestId("mss-pull-latest")).toHaveCount(0);
    await expect(page.getByText("Sandbox Mode (Local Only)")).toBeVisible();
    await expect(page.getByTestId("mss-changes-pill")).toContainText("Up to date ✓");
  });

  test("CLARITY-06: remote moved + local edits offers Merge & Pull that keeps drafts", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const remote = { head: "commit_base_1" };
    await mockGitHub(page, remote);
    await connectRepo(page);
    await dirtyOneFile(page);

    // GitHub gains a new section while the writer edits locally.
    remote.head = "commit_new_head";
    await page.getByTestId("mss-branch-pill").click(); // drift probe fires on open
    await page.keyboard.press("Escape");

    await page.getByTestId("mss-pull-latest").click();
    const confirm = page.getByTestId("mss-pull-confirm");
    await expect(confirm).toContainText("GitHub also has new commits on main.");
    await expect(page.getByTestId("mss-pull-confirm-merge")).toBeVisible();
    await page.getByTestId("mss-pull-confirm-merge").click();

    await expect(page.getByText(/Merged main — your 1 local edit kept/)).toBeVisible();
    // Local rewrite survived AND the upstream section arrived.
    await expect(
      page.getByText("Rewritten line from the clarity E2E.", { exact: false }).first()
    ).toBeVisible();
    await expect(page.getByText("A new page.", { exact: false }).first()).toBeVisible();
    // The still-unpushed local edit keeps the badge dirty.
    await expect(page.getByTestId("mss-changes-pill")).toContainText("1 unpublished");
  });

  test("PULL-CON-01: live console logs every real milestone, guards the error path, auto-advances", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const remote: RemoteState = { head: "commit_base_1", emptyTree: true };
    await mockGitHub(page, remote);
    await page.goto("/");
    await page
      .getByRole("button", { name: /Using a personal access token instead\?/i })
      .click();
    await page.locator("#mss-pat-input").fill("ghp_mockConsole123");
    await page.getByRole("button", { name: "Continue →" }).click();
    await page.locator("#mss-repo-input").fill("AlaineMagz/Across-The-Table");

    // Zero .dialogue files anywhere on branch → console stays open on the error line with actions.
    await page.locator("#mss-dir-input").fill("Nowhere/Scripts");
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();
    const log = page.getByTestId("mss-pull-console-log");
    await expect(log).toBeVisible();
    await expect(log).toContainText(/No .dialogue scripts found/);
    await expect(page.getByTestId("mss-pull-retry")).toBeVisible();
    await page.getByTestId("mss-pull-change-target").click();
    await expect(page.getByTestId("mss-pull-console")).toHaveCount(0);

    // Populated tree → full honest milestone stream, then auto-advance.
    remote.emptyTree = false;
    await page.locator("#mss-dir-input").fill("Resources/Dialogue Scripts");
    await page.getByRole("button", { name: "Open Narrative Workspace" }).click();
    await expect(log).toBeVisible();
    await expect(log).toContainText(/Verifying access to AlaineMagz\/Across-The-Table/);
    await expect(log).toContainText(/Resolved main @/);
    await expect(log).toContainText(/Found \d+ files \(\d+ \.dialogue, \d+ \.gd\)/);
    await expect(log).toContainText(/\[\d+\/\d+\]/);
    await expect(log).toContainText(/Pulled \d+ dialogue file/);
    await expect(log).toContainText(/Graph ready — \d+ script\(s\) loaded/);
    await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  });
});
