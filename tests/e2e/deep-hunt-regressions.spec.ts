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

async function openThoughts(page: Page) {
  await page.getByTestId("mss-workspace-thoughts").click();
  await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
  const emptyCreate = page.getByTestId("mss-formula-empty-create");
  if (await emptyCreate.isVisible().catch(() => false)) {
    await emptyCreate.click();
  }
  await expect(page.getByTestId("mss-formula-question-node")).toBeVisible({
    timeout: 10_000,
  });
}

async function addMixLinkedTo(page: Page, mixIndex: number, label: string) {
  await page.getByTestId("mss-formula-add-mix").click();
  const mix = page.getByTestId("mss-formula-mix-node").nth(mixIndex);
  await expect(mix).toBeVisible();
  for (const [slot, word] of [
    ["a", "New Word 1"],
    ["b", "New Word 2"],
  ] as const) {
    await mix.getByTestId(`mss-formula-slot-${slot}`).click();
    const dialog = page.getByRole("dialog", {
      name: new RegExp(`Slot ${slot.toUpperCase()} word or category`, "i"),
    });
    await expect(dialog).toBeVisible();
    await dialog
      .locator("button")
      .filter({ hasText: new RegExp(word, "i") })
      .first()
      .click();
    await expect(dialog).toHaveCount(0);
  }
  await mix.getByTestId("mss-formula-link-branch-btn").click();
  const picker = page.getByTestId("mss-branch-picker-sheet");
  await expect(picker).toBeVisible();
  await picker
    .getByTestId("mss-branch-picker-row")
    .filter({ hasText: label })
    .first()
    .click();
  await expect(picker).toHaveCount(0);
}

test.describe("post-v3.2.2 deep-hunt regressions", () => {
  test("DH-01: reverting a newly created script removes the ghost file, reselects a survivor, and clears the draft", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    await page.getByTestId("mss-new-file-btn").click();
    await page.getByTestId("mss-new-file-input").fill("GhostRevert");
    await page.getByTestId("mss-new-file-input").press("Enter");
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "1 unpublished"
    );
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(250);

    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    const group = popover
      .getByTestId("mss-changes-file-group")
      .filter({ hasText: "GhostRevert.dialogue" });
    await expect(group).toHaveCount(1);
    await group.getByTestId("mss-changes-revert-file").click();
    await group.getByTestId("mss-changes-revert-file").click();
    await expect(group).toHaveCount(0);
    await page.keyboard.press("Escape");

    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "Up to date"
    );
    await expect(
      page.locator('[data-testid="mss-file-row"]').filter({ hasText: "GhostRevert" })
    ).toHaveCount(0);
    // Active selection fell back to a surviving script with real nodes.
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(page.getByTestId("mss-section-header").first()).toBeVisible();

    await page.waitForTimeout(250);
    await page.reload();
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
    await expect(page.getByTestId("mss-publish-button")).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByText("Restored uncommitted local draft")).toHaveCount(0);
    await expect(
      page.locator('[data-testid="mss-file-row"]').filter({ hasText: "GhostRevert" })
    ).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("DH-02: Undo delete keeps the file's unsynced edits instead of reverting to baseline", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();
    const prose = page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-inline-prose")
      .first();
    await prose.click();
    await prose.fill("EDITED BEFORE DELETE");
    await prose.blur();

    const intro = page
      .locator('[data-testid="mss-file-row"]')
      .filter({ hasText: "Intro.dialogue" });
    await intro.hover();
    await intro.getByTestId("mss-file-delete-btn").click();
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(intro).toHaveCount(0);

    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    await popover.getByTestId("mss-changes-undo-delete").click();
    await page.keyboard.press("Escape");

    await page
      .locator('[data-testid="mss-file-row"]')
      .filter({ hasText: "Intro.dialogue" })
      .click();
    await page.getByTestId("mss-zoom-fit").click();
    await expect(
      page
        .locator(".react-flow__node-dialogue_line")
        .first()
        .getByTestId("mss-inline-prose")
        .first()
    ).toHaveValue("EDITED BEFORE DELETE");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("DH-03: reverting thought_formulas removes the active question and leaves Thoughts cleanly", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);

    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    const group = popover
      .getByTestId("mss-changes-file-group")
      .filter({ hasText: "thought_formulas.folioformula" });
    await expect(group).toHaveCount(1);
    const btn = group.getByTestId("mss-changes-revert-file");
    await btn.click();
    await btn.click();
    await page.keyboard.press("Escape");

    // No dangling question: restored baseline has none, so the app returns to
    // the script workspace rather than stranding on an empty Thoughts canvas.
    await expect(page).toHaveURL(/#\/script$/);
    await expect(page.getByTestId("mss-formula-workspace")).toHaveCount(0);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("DH-04: malformed drag payloads never crash folder moves", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    await page.evaluate(() => {
      const folder = document.querySelector<HTMLElement>(
        '[data-testid="mss-folder-row"]'
      );
      if (!folder) throw new Error("folder row missing");
      const dt = new DataTransfer();
      dt.setData("application/mss-file-id", "does_not_exist");
      const init = (type: string) =>
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        });
      folder.dispatchEvent(init("dragover"));
      folder.dispatchEvent(init("drop"));
    });
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(
      page.locator('[data-testid="mss-file-row"]').filter({ hasText: "Intro.dialogue" })
    ).toHaveCount(1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("DH-05: quick edit + reload under the debounce window still restores the draft", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();
    const prose = page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-inline-prose")
      .first();
    await prose.click();
    await prose.fill("Quick refresh edit without Ctrl+S");
    await prose.press("Enter");
    // The file is now unpublished; reload immediately — no Ctrl+S and no
    // 600ms debounce wait.
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "1 unpublished"
    );
    await page.reload();
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
    await expect(page.getByText("Restored uncommitted local draft")).toBeVisible({
      timeout: 8_000,
    });
    await page.getByTestId("mss-zoom-fit").click();
    await expect(
      page
        .locator(".react-flow__node-dialogue_line")
        .first()
        .getByTestId("mss-inline-prose")
        .first()
    ).toHaveValue("Quick refresh edit without Ctrl+S");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("DH-06: Ctrl+K yields to inline editors and BBCode popovers", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();
    const card = page.locator(".react-flow__node-dialogue_line").first();
    const prose = card.getByTestId("mss-inline-prose").first();
    await prose.click();
    await page.keyboard.press("Control+k");
    await expect(prose).toBeFocused();
    await expect(page.getByTestId("mss-sidebar-filter")).not.toBeFocused();

    await card.getByTestId("mss-bbcode-trigger").first().click();
    await expect(page.getByTestId("mss-bbcode-popover")).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("mss-bbcode-popover")).toBeVisible();
    await expect(page.getByTestId("mss-sidebar-filter")).not.toBeFocused();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("DH-07: Sidebar + gallery delete dialogs list notes, maps, Thought rows, and branch links", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // 1. Sticky note on the active Intro script (creates a `.folionote`).
    await page.getByRole("button", { name: "Add sticky note" }).click();
    await expect(page.getByTestId("mss-sticky-note")).toBeVisible();

    // 2. Story Map portal for Intro, plus another for MorningBell.
    await page.getByTestId("mss-workspace-map").click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
    const dragFileToMap = async (name: string, x: number) => {
      await page.evaluate(
        ({ name, x }) => {
          const rows = Array.from(
            document.querySelectorAll<HTMLElement>(
              "[data-testid='mss-file-row'] button[draggable]"
            )
          );
          const src = rows.find((el) =>
            new RegExp(name).test(el.textContent ?? "")
          );
          const dst = document.querySelector<HTMLElement>(
            "[data-testid='mss-foliomap-canvas']"
          );
          if (!src || !dst) throw new Error(`drag endpoints missing for ${name}`);
          const dt = new DataTransfer();
          const init = (type: string) =>
            new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
              clientX: x,
              clientY: 420,
            });
          src.dispatchEvent(init("dragstart"));
          dst.dispatchEvent(init("dragover"));
          dst.dispatchEvent(init("drop"));
        },
        { name, x }
      );
    };
    await dragFileToMap("Intro", 700);
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(1);
    await dragFileToMap("MorningBell", 920);
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(2);

    // 3. Thought Connections: one combo row for Intro + Entry branch_links key
    //    for MorningBell.
    await openThoughts(page);
    const addThought = page.getByTestId("mss-catalog-add-thought");
    await addThought.click();
    await addThought.click();
    await addMixLinkedTo(page, 0, "Intro.dialogue");
    await page.getByTestId("mss-formula-entry-toggle").click();
    const addFile = page.getByTestId("mss-formula-entry-add-file");
    const bellValue = await addFile
      .locator("option", { hasText: "MorningBell.dialogue" })
      .getAttribute("value");
    expect(bellValue).not.toBeNull();
    await addFile.selectOption(bellValue);
    await page
      .getByTestId("mss-formula-entry-add-question")
      .selectOption({ index: 0 });
    await page.getByTestId("mss-formula-entry-add-btn").click();
    await expect(
      page.getByTestId("mss-formula-entry-row").filter({ hasText: "MorningBell" })
    ).toHaveCount(1);

    // Sidebar file dialog: Intro lists notes + Story Map + Thought combo.
    await page.getByTestId("mss-workspace-script").click();
    await page.getByTestId("mss-zoom-fit").click();
    const intro = page
      .locator('[data-testid="mss-file-row"]')
      .filter({ hasText: "Intro.dialogue" });
    await intro.hover();
    await intro.getByTestId("mss-file-delete-btn").click();
    const dialog = page.getByTestId("mss-sidebar-confirm");
    await expect(dialog.getByTestId("mss-file-delete-notes-warning")).toContainText(
      ".folionote"
    );
    await expect(dialog.getByTestId("mss-file-delete-map-warning")).toContainText(
      "Story Map"
    );
    await expect(
      dialog.getByTestId("mss-file-delete-formula-warning")
    ).toContainText("Thought Connection");
    await page.getByTestId("mss-confirm-cancel").click();

    // Sidebar file dialog: MorningBell lists branch_links continuation.
    const bell = page
      .locator('[data-testid="mss-file-row"]')
      .filter({ hasText: "MorningBell.dialogue" });
    await bell.hover();
    await bell.getByTestId("mss-file-delete-btn").click();
    await expect(
      page
        .getByTestId("mss-sidebar-confirm")
        .getByTestId("mss-file-delete-branch-link-warning")
    ).toContainText("branch_links");
    await page.getByTestId("mss-confirm-cancel").click();

    // Add a sticky note to MorningBell so the Week 1 folder dialog reports it.
    await bell.click();
    await page.getByTestId("mss-zoom-fit").click();
    await page.getByRole("button", { name: "Add sticky note" }).click();
    await expect(page.getByTestId("mss-sticky-note")).toBeVisible();
    const week = page
      .locator('[data-testid="mss-folder-row"]')
      .filter({ hasText: "WEEK 1 DIALOGUE" });
    await week.hover();
    await week.getByTestId("mss-folder-delete-btn").click();
    const folderDialog = page.getByTestId("mss-sidebar-confirm");
    await expect(
      folderDialog.getByTestId("mss-folder-delete-notes-warning")
    ).toContainText(".folionote");
    await expect(
      folderDialog.getByTestId("mss-folder-delete-map-warning")
    ).toContainText("Story Map");
    await expect(
      folderDialog.getByTestId("mss-folder-delete-branch-link-warning")
    ).toContainText("branch_links");
    await page.getByTestId("mss-confirm-cancel").click();

    // Gallery file dialog mirrors the `.folionote` warning too.
    await page.getByTestId("mss-open-file-system").click();
    await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
    const introCard = page
      .getByTestId("mss-gallery-script-card")
      .filter({ hasText: "Intro" })
      .first();
    await introCard.getByTestId("mss-gallery-more-btn").click();
    await page.getByTestId("mss-gallery-file-delete").click();
    const galleryDialog = page.getByTestId("mss-sidebar-confirm");
    await expect(
      galleryDialog.getByTestId("mss-gallery-file-delete-notes-warning")
    ).toContainText(".folionote");
    await expect(
      galleryDialog.getByTestId("mss-gallery-file-delete-map-warning")
    ).toContainText("Story Map");
    await expect(
      galleryDialog.getByTestId("mss-gallery-file-delete-formula-warning")
    ).toContainText("Thought Connection");
    await page.getByTestId("mss-confirm-cancel").click();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
