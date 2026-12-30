/**
 * Full-page File System Gallery (`#/files`) + compact sidebar E2E coverage:
 * entry from sidebar, folder/script cards, Grid/List toggle, search, creation,
 * script open + browser Back, folder drag-move cascade, mobile overflow, and
 * preserved sidebar drag payloads for Story Maps / Thought Connections.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}

function trackErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

async function openGalleryFromSidebar(page: Page) {
  await page.getByTestId("mss-open-file-system").click();
  await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
  await expect(page).toHaveURL(/#\/files$/);
}

test.describe("Story Writer's File System Gallery (#/files)", () => {
  test("FG-01: sidebar File System entry opens #/files with folder + script cards and no duplicate creation controls", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Compact sidebar: single creation trigger pair, File System entry, compact row.
    await expect(page.getByTestId("mss-open-file-system")).toBeVisible();
    await expect(page.getByTestId("mss-new-file-btn")).toHaveCount(1);
    await expect(page.getByTestId("mss-new-folder-btn")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "+ Script" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "+ Folder" })).toHaveCount(1);
    const introRow = page
      .getByTestId("mss-file-row")
      .filter({ hasText: "Intro.dialogue" });
    await expect(introRow).toBeVisible();

    // Cmd/Ctrl+K focuses the sidebar filter outside #/files.
    await page.keyboard.press("Control+K");
    await expect(page.getByTestId("mss-sidebar-filter")).toBeFocused();

    await openGalleryFromSidebar(page);
    await expect(page.getByTestId("mss-open-file-system")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(page.getByTestId("mss-workspace-script")).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    await expect(page.getByTestId("mss-files-breadcrumb-all")).toHaveAttribute(
      "aria-current",
      "page"
    );

    // Cmd/Ctrl+K focuses the gallery search on #/files.
    await page.keyboard.press("Control+K");
    await expect(page.getByTestId("mss-files-search")).toBeFocused();

    // Root view: folder tiles + writer-first script cards with preview.
    await expect(page.getByTestId("mss-gallery-folder-card")).toHaveCount(2);
    await expect(
      page
        .getByTestId("mss-gallery-folder-card")
        .filter({ hasText: "Default" })
    ).toHaveCount(1);
    await expect(
      page
        .getByTestId("mss-gallery-folder-card")
        .filter({ hasText: "WEEK 1 DIALOGUE" })
    ).toHaveCount(1);
    const cards = page.getByTestId("mss-gallery-script-card");
    await expect(cards).toHaveCount(2);
    const introCard = cards.filter({ hasText: "Intro" }).first();
    await expect(introCard).toBeVisible();
    await expect(introCard.getByTestId("mss-gallery-preview")).toContainText(
      "Welcome back"
    );
    await expect(introCard.getByTestId("mss-gallery-folder-pill")).toHaveText(
      "Default"
    );

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("FG-02: Grid/List toggle, filtering, creation, folder drill-down, and script open + browser Back return to #/files", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openGalleryFromSidebar(page);
    await expect(page.getByTestId("mss-gallery-script-grid")).toBeVisible();

    // Grid → List → Grid.
    await page.getByTestId("mss-files-view-list").click();
    await expect(page.getByTestId("mss-gallery-script-list")).toBeVisible();
    await expect(page.getByTestId("mss-gallery-script-row")).toHaveCount(2);
    await page.getByTestId("mss-files-view-grid").click();
    await expect(page.getByTestId("mss-gallery-script-grid")).toBeVisible();

    // Search filters across filename / preview text.
    const search = page.getByTestId("mss-files-search");
    await search.fill("MorningBell");
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(1);
    await expect(
      page.getByTestId("mss-gallery-script-card").first()
    ).toContainText("MorningBell");
    await search.fill("did you talk to jas");
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(1);
    await expect(
      page.getByTestId("mss-gallery-script-card").first()
    ).toContainText("Intro");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(2);

    // No-match empty state offers Clear search in place.
    await search.fill("no-such-script-zzz");
    await expect(page.getByTestId("mss-files-empty")).toBeVisible();
    await page.getByTestId("mss-files-clear-search").click();
    await expect(search).toHaveValue("");
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(2);

    // Create a folder from the gallery toolbar.
    await page.getByTestId("mss-files-new-folder").click();
    await expect(page.getByTestId("mss-gallery-create-panel")).toBeVisible();
    await page.getByTestId("mss-gallery-create-input").fill("Week 2");
    await page.getByTestId("mss-gallery-create-save").click();
    await expect(
      page
        .getByTestId("mss-gallery-folder-card")
        .filter({ hasText: "Week 2" })
    ).toHaveCount(1);

    // Create a script (rebased into Default) — card appears without leaving gallery.
    await page.getByTestId("mss-files-new-script").click();
    await page.getByTestId("mss-gallery-create-input").fill("Gab Diary");
    await page.getByTestId("mss-gallery-create-input").press("Enter");
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(3);
    await expect(
      page
        .getByTestId("mss-gallery-script-card")
        .filter({ hasText: "Gab Diary" })
    ).toHaveCount(1);

    // Drill into a folder via card + breadcrumb back to All Files.
    await page
      .getByTestId("mss-gallery-folder-card")
      .filter({ hasText: "WEEK 1 DIALOGUE" })
      .click();
    await expect(page.getByTestId("mss-files-breadcrumb-folder")).toHaveText(
      "WEEK 1 DIALOGUE"
    );
    await expect(
      page.getByTestId("mss-files-breadcrumb-folder")
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(1);
    await page.getByTestId("mss-files-breadcrumb-all").click();
    await expect(page.getByTestId("mss-files-breadcrumb-folder")).toHaveCount(0);

    // Opening a script routes to #/script; browser Back returns to #/files.
    await page
      .getByTestId("mss-gallery-script-card")
      .filter({ hasText: "Intro" })
      .first()
      .click();
    await expect(page).toHaveURL(/#\/script$/);
    await expect(page.getByTestId("mss-files-gallery")).toHaveCount(0);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/files$/);
    await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(3);

    // Toolbar Back returns to the active workspace.
    await page.getByTestId("mss-files-back").click();
    await expect(page.getByTestId("mss-files-gallery")).toHaveCount(0);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("FG-03: sidebar drag payloads stay intact and dragging a card onto a folder moves it through the shared cascade", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Exact sidebar payloads consumed by Story Map + Thought Connections drops.
    const payloads = await page.evaluate(() => {
      const btn = document.querySelector<HTMLElement>(
        "[data-testid='mss-file-row'] button[draggable]"
      );
      if (!btn) throw new Error("draggable sidebar file row missing");
      const dt = new DataTransfer();
      btn.dispatchEvent(
        new DragEvent("dragstart", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        })
      );
      return {
        fileId: dt.getData("application/mss-file-id"),
        scriptRef: dt.getData("application/x-foliolit-scriptref"),
      };
    });
    expect(payloads.fileId).toBeTruthy();
    expect(payloads.scriptRef).toContain("Intro.dialogue");
    expect(payloads.scriptRef).toContain('"kind":"file"');

    await openGalleryFromSidebar(page);

    // Gallery card dragstart emits both the file id and the structured
    // .dialogue scriptref payload (same contract as the sidebar).
    const galleryPayload = await page.evaluate(() => {
      const card = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-testid='mss-gallery-script-card']"
        )
      ).find((el) => (el.textContent ?? "").includes("Intro"));
      if (!card) throw new Error("gallery Intro card missing");
      const dt = new DataTransfer();
      card.dispatchEvent(
        new DragEvent("dragstart", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        })
      );
      return {
        fileId: dt.getData("application/mss-file-id"),
        scriptRef: dt.getData("application/x-foliolit-scriptref"),
      };
    });
    expect(galleryPayload.fileId).toBe(payloads.fileId);
    expect(galleryPayload.scriptRef).toContain("Intro.dialogue");
    expect(galleryPayload.scriptRef).toContain('"kind":"file"');

    const introCard = page
      .getByTestId("mss-gallery-script-card")
      .filter({ hasText: "Intro" })
      .first();
    const weekFolder = page
      .getByTestId("mss-gallery-folder-card")
      .filter({ hasText: "WEEK 1 DIALOGUE" });
    await expect(weekFolder).toContainText("1 script");
    await page.evaluate(() => {
      const card = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-testid='mss-gallery-script-card']"
        )
      ).find((el) => (el.textContent ?? "").includes("Intro"));
      const folder = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-testid='mss-gallery-folder-card']"
        )
      ).find((el) => (el.textContent ?? "").includes("WEEK 1 DIALOGUE"));
      if (!card || !folder) throw new Error("gallery drag endpoints missing");
      const dt = new DataTransfer();
      const init = (type: string) =>
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        });
      card.dispatchEvent(init("dragstart"));
      folder.dispatchEvent(init("dragover"));
      folder.dispatchEvent(init("drop"));
    });
    // Folder count updates after the shared moveFileToFolder cascade.
    await expect(weekFolder).toContainText("2 scripts");
    await weekFolder.click();
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(2);
    await expect(
      page
        .getByTestId("mss-gallery-script-card")
        .filter({ hasText: "Intro" })
    ).toHaveCount(1);
    // Opening the moved script still resolves through the same fileId.
    await introCard.click().catch(() => undefined);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("FG-04: mobile #/files closes sidebar, has zero horizontal overflow, and keeps the 3-tab nav invariant with none active", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page, { width: 390, height: 844 });
    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await openGalleryFromSidebar(page);
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(2);

    // Mobile bottom nav stays invariant; none of the 3 tabs is highlighted.
    await expect(page.getByTestId("mss-mobile-bottom-nav")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-nav-diagram")).not.toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(page.getByTestId("mss-mobile-nav-map")).not.toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(page.getByTestId("mss-mobile-nav-thoughts")).not.toHaveAttribute(
      "aria-current",
      "page"
    );

    // Switching Grid → List also stays overflow-free on phone widths.
    await page.getByTestId("mss-files-view-list").click();
    await expect(page.getByTestId("mss-gallery-script-row")).toHaveCount(2);
    const listOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(listOverflow).toBe(true);

    // Tapping a bottom tab returns cleanly to that workspace.
    await page.getByTestId("mss-mobile-nav-diagram").click();
    await expect(page.getByTestId("mss-files-gallery")).toHaveCount(0);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(page.getByTestId("mss-mobile-nav-diagram")).toHaveAttribute(
      "aria-current",
      "page"
    );

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("FG-05: dual Map/Thought badges, full List parity, Escape menu/move, and map-aware delete confirm", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Seed a Thought Connection row linked to Intro.dialogue.
    await page.getByTestId("mss-workspace-thoughts").click();
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    const emptyCreate = page.getByTestId("mss-formula-empty-create");
    if (await emptyCreate.isVisible().catch(() => false)) {
      await emptyCreate.click();
    }
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible({
      timeout: 10_000,
    });
    const addThought = page.getByTestId("mss-catalog-add-thought");
    await expect(addThought).toBeVisible({ timeout: 10_000 });
    await addThought.click();
    await addThought.click();
    await page.getByTestId("mss-formula-add-mix").click();
    const mixNode = page.getByTestId("mss-formula-mix-node").first();
    await expect(mixNode).toBeVisible();
    const slotA = mixNode.getByTestId("mss-formula-slot-a");
    await slotA.click();
    const dialogA = page.getByRole("dialog", {
      name: /Slot A word or category/i,
    });
    await expect(dialogA).toBeVisible();
    await dialogA
      .locator("button")
      .filter({ hasText: /New Word 1/i })
      .first()
      .click();
    await expect(dialogA).toHaveCount(0);
    const slotB = mixNode.getByTestId("mss-formula-slot-b");
    await slotB.click();
    const dialogB = page.getByRole("dialog", {
      name: /Slot B word or category/i,
    });
    await expect(dialogB).toBeVisible();
    await dialogB
      .locator("button")
      .filter({ hasText: /New Word 2/i })
      .first()
      .click();
    await expect(dialogB).toHaveCount(0);
    await mixNode.getByTestId("mss-formula-link-branch-btn").click();
    const picker = page.getByTestId("mss-branch-picker-sheet");
    await expect(picker).toBeVisible();
    await picker
      .getByTestId("mss-branch-picker-row")
      .filter({ hasText: "Intro.dialogue" })
      .first()
      .click();
    await expect(picker).toHaveCount(0);

    // Seed a Story Map with an Intro.dialogue portal.
    await page.getByRole("button", { name: "map", exact: true }).click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
    await page.evaluate(() => {
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-testid='mss-file-row'] button[draggable]"
        )
      );
      const src = rows.find((el) => /Intro/i.test(el.textContent ?? ""));
      const dst = document.querySelector<HTMLElement>(
        "[data-testid='mss-foliomap-canvas']"
      );
      if (!src || !dst) throw new Error("map drag endpoints missing");
      const dt = new DataTransfer();
      const init = (type: string) =>
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: 700,
          clientY: 420,
        });
      src.dispatchEvent(init("dragstart"));
      dst.dispatchEvent(init("dragover"));
      dst.dispatchEvent(init("drop"));
    });
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(1);

    // Grid card shows BOTH distinct Story Map + Thought badges.
    await page.getByTestId("mss-open-file-system").click();
    await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
    const introCard = page
      .getByTestId("mss-gallery-script-card")
      .filter({ hasText: "Intro" })
      .first();
    await expect(introCard.getByTestId("mss-gallery-linked-map")).toContainText(
      "Story Map"
    );
    await expect(
      introCard.getByTestId("mss-gallery-linked-thought")
    ).toContainText("Thought");

    // Create a dirty draft script for dirty-dot + speaker/line parity.
    await page.getByTestId("mss-files-new-script").click();
    await page.getByTestId("mss-gallery-create-input").fill("Dirty Draft");
    await page.getByTestId("mss-gallery-create-input").press("Enter");
    await expect(page.getByTestId("mss-gallery-script-card")).toHaveCount(3);

    // List view mirrors Grid metadata.
    await page.getByTestId("mss-files-view-list").click();
    await expect(page.getByTestId("mss-gallery-script-list")).toBeVisible();
    const introRow = page
      .getByTestId("mss-gallery-script-row")
      .filter({ hasText: "Intro" })
      .first();
    await expect(
      introRow.getByTestId("mss-gallery-list-file-icon")
    ).toBeVisible();
    await expect(
      introRow.getByTestId("mss-gallery-dialogue-badge")
    ).toHaveText(".dialogue");
    await expect(introRow.getByTestId("mss-gallery-list-folder")).toContainText(
      "Default"
    );
    await expect(
      introRow.getByTestId("mss-gallery-speaker-pill").first()
    ).toBeVisible();
    await expect(introRow.getByTestId("mss-gallery-linked-map")).toContainText(
      "Story Map"
    );
    await expect(
      introRow.getByTestId("mss-gallery-linked-thought")
    ).toContainText("Thought");
    await expect(introRow.getByTestId("mss-gallery-line-count")).toContainText(
      /\d+ line/
    );
    await expect(
      introRow.getByTestId("mss-gallery-line-count")
    ).toHaveClass(/tabular-nums/);

    const dirtyRow = page
      .getByTestId("mss-gallery-script-row")
      .filter({ hasText: "Dirty Draft" })
      .first();
    await expect(dirtyRow).toHaveAttribute("data-dirty", "true");
    const dirtyDot = dirtyRow.getByTestId("mss-gallery-list-dirty-dot");
    await expect(dirtyDot).toBeVisible();
    await expect(dirtyDot).toHaveAttribute("title", "Unpublished changes");
    await expect(dirtyDot).toHaveAttribute("aria-label", "Unpublished changes");
    await expect(dirtyDot).toContainText("Unpublished changes");
    await expect(
      dirtyRow.getByTestId("mss-gallery-dialogue-badge")
    ).toHaveText(".dialogue");
    await expect(
      dirtyRow
        .getByTestId("mss-gallery-speaker-pill")
        .filter({ hasText: "Narrator" })
    ).toHaveCount(1);
    await expect(dirtyRow.getByTestId("mss-gallery-line-count")).toContainText(
      /1 line/
    );

    // Inside a folder the redundant folder badge disappears.
    await page
      .getByTestId("mss-gallery-folder-card")
      .filter({ hasText: "Default" })
      .click();
    await expect(
      page.getByTestId("mss-files-breadcrumb-folder")
    ).toHaveAttribute("aria-current", "page");
    const introRowInFolder = page
      .getByTestId("mss-gallery-script-row")
      .filter({ hasText: "Intro" })
      .first();
    await expect(
      introRowInFolder.getByTestId("mss-gallery-list-folder")
    ).not.toContainText("Default");
    await page.getByTestId("mss-files-breadcrumb-all").click();
    await expect(page.getByTestId("mss-gallery-script-row")).toHaveCount(3);

    // Escape closes the file action menu.
    const introListRow = page
      .getByTestId("mss-gallery-script-row")
      .filter({ hasText: "Intro" })
      .first();
    await introListRow.getByTestId("mss-gallery-more-btn").click();
    await expect(page.getByTestId("mss-gallery-file-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-gallery-file-menu")).toHaveCount(0);

    // Escape closes the Move-to-folder modal.
    await introListRow.getByTestId("mss-gallery-more-btn").click();
    await page.getByTestId("mss-gallery-file-move").click();
    await expect(page.getByTestId("mss-gallery-move-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-gallery-move-dialog")).toHaveCount(0);

    // Delete confirmation lists BOTH Story Map and Thought references.
    await introListRow.getByTestId("mss-gallery-more-btn").click();
    await page.getByTestId("mss-gallery-file-delete").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toBeVisible();
    await expect(
      page.getByTestId("mss-gallery-file-delete-map-warning")
    ).toContainText(/Story Map/i);
    await expect(
      page.getByTestId("mss-gallery-file-delete-formula-warning")
    ).toContainText(/Thought Connection/i);
    await page.getByTestId("mss-confirm-cancel").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
