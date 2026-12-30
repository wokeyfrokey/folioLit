import { expect, test, type Page } from "@playwright/test";

/**
 * Sidebar file & folder management (rename file / delete file / delete folder).
 * Every deletion must pass through the warning confirm dialog, and the Default
 * folder invariant (never deletable) must hold.
 */
async function enterSandbox(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try Offline Sandbox" }).click();
  await expect(page.getByTestId("mss-section-header").first()).toBeVisible();
}

function fileRow(page: Page, name: string) {
  return page.locator('[data-testid="mss-file-row"]').filter({ hasText: name });
}

test.describe("Sidebar file & folder management", () => {
  test("FM-01: inline rename commits on Enter, enforces .dialogue, blocks duplicates & bad chars, Esc cancels", async ({
    page,
  }) => {
    await enterSandbox(page);
    const intro = fileRow(page, "Intro.dialogue");
    await expect(intro).toBeVisible();

    // Escape cancels with no change.
    await intro.hover();
    await intro.getByTestId("mss-file-rename-btn").click();
    const input = page.getByTestId("mss-file-rename-input");
    await expect(input).toHaveValue("Intro"); // base name, extension excluded
    await input.fill("Cancelled");
    await input.press("Escape");
    await expect(fileRow(page, "Intro.dialogue")).toBeVisible();
    await expect(page.getByTestId("mss-file-rename-input")).toHaveCount(0);

    // Commit a rename by Enter; the extension stays enforced.
    await intro.hover();
    await intro.getByTestId("mss-file-rename-btn").click();
    await page.getByTestId("mss-file-rename-input").fill("Prologue");
    await page.getByTestId("mss-file-rename-input").press("Enter");
    await expect(fileRow(page, "Prologue.dialogue")).toBeVisible();

    const defaultFolder = page
      .locator('[data-testid="mss-folder-row"]')
      .filter({ hasText: "Default" });

    // Add a sibling in Default so a same-folder clash is possible.
    await page.getByTestId("mss-new-file-btn").click();
    await page.getByTestId("mss-new-file-input").fill("Script_3");
    await page.getByTestId("mss-new-file-input").press("Enter");
    const scriptRow = defaultFolder
      .getByTestId("mss-file-row")
      .filter({ hasText: /Script_\d+\.dialogue/ });
    await expect(scriptRow).toBeVisible();

    // Duplicate in the SAME folder → inline error, row keeps its name.
    await scriptRow.hover();
    await scriptRow.getByTestId("mss-file-rename-btn").click();
    await page.getByTestId("mss-file-rename-input").fill("Prologue");
    await page.getByTestId("mss-file-rename-input").press("Enter");
    await expect(page.getByTestId("mss-rename-error")).toContainText(
      /already exists/i
    );
    await page.getByTestId("mss-file-rename-input").press("Escape");

    // Cross-folder duplicates are legal (different repo paths): rename the
    // Default sibling onto WEEK 1's MorningBell name.
    await scriptRow.hover();
    await scriptRow.getByTestId("mss-file-rename-btn").click();
    await page.getByTestId("mss-file-rename-input").fill("MorningBell");
    await page.getByTestId("mss-file-rename-input").press("Enter");
    const defaultBell = defaultFolder
      .getByTestId("mss-file-row")
      .filter({ hasText: "MorningBell.dialogue" });
    await expect(defaultBell).toBeVisible();
    await expect(
      page.locator('[data-testid="mss-file-row"]').filter({
        hasText: "MorningBell.dialogue",
      })
    ).toHaveCount(2);

    // Invalid path characters are rejected with a visible message.
    await defaultBell.hover();
    await defaultBell.getByTestId("mss-file-rename-btn").click();
    await page.getByTestId("mss-file-rename-input").fill("bad/name");
    await page.getByTestId("mss-file-rename-input").press("Enter");
    await expect(page.getByTestId("mss-rename-error")).toBeVisible();
    await expect(page.getByTestId("mss-rename-error")).toContainText(/cannot contain/i);
    await page.getByTestId("mss-file-rename-input").press("Escape");
    await expect(defaultBell).toBeVisible();
  });

  test("FM-02: delete file always warns; Cancel keeps it; confirm hides it and the canvas falls back", async ({
    page,
  }) => {
    await enterSandbox(page);
    // Intro is the active file (canvas shows its line).
    await expect(page.getByText("Welcome back. Did you talk to Jas yet?").first()).toBeVisible();

    const intro = fileRow(page, "Intro.dialogue");
    await intro.hover();
    await intro.getByTestId("mss-file-delete-btn").click();

    const dialog = page.getByTestId("mss-sidebar-confirm");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Delete "Intro.dialogue"?');
    // Cancel must be the focused default so accidental Enter is safe.
    await expect(page.getByTestId("mss-confirm-cancel")).toBeFocused();
    await page.getByTestId("mss-confirm-cancel").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toHaveCount(0);
    await expect(fileRow(page, "Intro.dialogue")).toBeVisible();

    // Confirm the destructive action.
    await intro.hover();
    await intro.getByTestId("mss-file-delete-btn").click();
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toHaveCount(0);
    await expect(fileRow(page, "Intro.dialogue")).toHaveCount(0);

    // Active-file fallback: the canvas switched to another script, not a blank.
    await expect(page.getByText("hallway bell rings").first()).toBeVisible();
  });

  test("FM-03: folder delete warns with exact impact count; move-to-default preserves files; Default can't be deleted", async ({
    page,
  }) => {
    await enterSandbox(page);
    const weekFolder = page.locator('[data-testid="mss-folder-row"]').filter({
      hasText: "WEEK 1 DIALOGUE",
    });
    await expect(weekFolder).toBeVisible();

    await weekFolder.hover();
    await weekFolder.getByTestId("mss-folder-delete-btn").click();
    const dialog = page.getByTestId("mss-sidebar-confirm");
    await expect(dialog).toContainText('Delete folder "WEEK 1 DIALOGUE"?');
    await expect(dialog).toContainText(/delete 1 \.dialogue file/i);
    await expect(dialog).toContainText(/GitHub branch on the next push/i);

    // Safer path: move contents to Default, remove the folder.
    await page.getByTestId("mss-confirm-secondary").click();
    await expect(weekFolder).toHaveCount(0);
    await expect(fileRow(page, "MorningBell.dialogue")).toBeVisible();

    // The singleton Default folder exposes no delete affordance at all.
    const defaultFolder = page.locator('[data-testid="mss-folder-row"]').filter({
      hasText: "Default",
    });
    await expect(defaultFolder.getByTestId("mss-folder-delete-btn")).toHaveCount(0);
  });

  test("FM-04: empty folder delete says it's empty and destructive delete drops its files", async ({
    page,
  }) => {
    await enterSandbox(page);

    // Create a folder, move the bell file into it, then delete with contents.
    await page.getByTestId("mss-new-folder-btn").click();
    await page.getByTestId("mss-new-folder-input").fill("WEEK 2 DIALOGUE");
    await page.getByTestId("mss-new-folder-input").press("Enter");
    const attic = page.locator('[data-testid="mss-folder-row"]').filter({
      hasText: "WEEK 2 DIALOGUE",
    });
    await expect(attic).toBeVisible();
    await attic.hover();
    await attic.getByTestId("mss-folder-delete-btn").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toContainText(/empty/i);
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(attic).toHaveCount(0);

    // WEEK 1 folder holds MorningBell; deleting it with contents removes the file.
    const weekFolder = page.locator('[data-testid="mss-folder-row"]').filter({
      hasText: "WEEK 1 DIALOGUE",
    });
    await weekFolder.hover();
    await weekFolder.getByTestId("mss-folder-delete-btn").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toContainText(/delete 1 \.dialogue file/i);
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(weekFolder).toHaveCount(0);
    await expect(fileRow(page, "MorningBell.dialogue")).toHaveCount(0);

    // Remaining file still opens; workspace is not blank.
    await expect(fileRow(page, "Intro.dialogue")).toBeVisible();
  });

  test("FM-05: header + New File / + New Folder create with validation; duplicates & Esc handled", async ({
    page,
  }) => {
    await enterSandbox(page);

    // New File: clashing name shows an inline error and keeps the input open.
    await page.getByTestId("mss-new-file-btn").click();
    const fileInput = page.getByTestId("mss-new-file-input");
    await expect(fileInput).toBeVisible();
    await fileInput.fill("Intro");
    await fileInput.press("Enter");
    await expect(page.getByTestId("mss-create-error")).toContainText(
      /already exists/i
    );
    await fileInput.press("Escape");
    await expect(page.getByTestId("mss-new-file-input")).toHaveCount(0);

    // Valid name: row appears in Default with the enforced extension.
    await page.getByTestId("mss-new-file-btn").click();
    await page.getByTestId("mss-new-file-input").fill("Chapter Nine");
    await page.getByTestId("mss-new-file-input").press("Enter");
    await expect(fileRow(page, "Chapter Nine.dialogue")).toBeVisible();

    // New Folder: duplicate rejected, valid name creates its tree group.
    await page.getByTestId("mss-new-folder-btn").click();
    await page.getByTestId("mss-new-folder-input").fill("WEEK 1 DIALOGUE");
    await page.getByTestId("mss-new-folder-input").press("Enter");
    await expect(page.getByTestId("mss-create-error")).toContainText(
      /already exists/i
    );
    await page.getByTestId("mss-new-folder-input").fill("SIDE QUESTS");
    await page.getByTestId("mss-new-folder-input").press("Enter");
    await expect(
      page
        .locator('[data-testid="mss-folder-row"]')
        .filter({ hasText: "SIDE QUESTS" })
    ).toBeVisible();
    await expect(
      page.getByTestId("mss-new-folder-input")
    ).toHaveCount(0);
  });
});
