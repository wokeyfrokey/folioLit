/**
 * End-to-end coverage for the `branch_links` (Branch ⇄ Question continuation
 * graph) authoring UI + Story Map read-only projection:
 * Next Question picker, Entry Branches panel, undo coalescing, and the
 * Week Flow row badge with teleport back into Thought Connections.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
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

async function addThoughts(page: Page, count: number) {
  const addThought = page.getByTestId("mss-catalog-add-thought");
  await expect(addThought).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < count; i += 1) await addThought.click();
}

async function assignPair(
  page: Page,
  mixIndex: number,
  first: string,
  second: string
) {
  const mixNode = page.getByTestId("mss-formula-mix-node").nth(mixIndex);
  await expect(mixNode).toBeVisible();
  const slotA = mixNode.getByTestId("mss-formula-slot-a");
  await slotA.click();
  const dialogA = page.getByRole("dialog", {
    name: /Slot A word or category/i,
  });
  await expect(dialogA).toBeVisible();
  await dialogA
    .locator("button")
    .filter({ hasText: new RegExp(first, "i") })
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
    .filter({ hasText: new RegExp(second, "i") })
    .first()
    .click();
  await expect(dialogB).toHaveCount(0);
}

async function linkIntroBranch(page: Page, mixIndex = 0) {
  const mixNode = page.getByTestId("mss-formula-mix-node").nth(mixIndex);
  await mixNode.getByTestId("mss-formula-link-branch-btn").click();
  const picker = page.getByTestId("mss-branch-picker-sheet");
  await expect(picker).toBeVisible();
  await picker
    .getByTestId("mss-branch-picker-row")
    .filter({ hasText: "Intro.dialogue" })
    .first()
    .click();
  await expect(picker).toHaveCount(0);
}

async function createQuestion(page: Page, name: string) {
  await page.getByTestId("mss-sidebar-pill-thoughts").click();
  await page.getByTestId("mss-formula-create").click();
  await page.getByTestId("mss-formula-name-input").fill(name);
  await page.getByTestId("mss-formula-name-input").press("Enter");
  await expect(page.getByTestId("mss-formula-workspace")).toContainText(name);
}

async function switchQuestion(page: Page, name: string) {
  const row = page
    .getByTestId("mss-formula-question-row")
    .filter({ hasText: name })
    .first();
  if (!(await row.isVisible().catch(() => false))) {
    await page.getByTestId("mss-sidebar-pill-thoughts").click();
  }
  await expect(row).toBeVisible();
  const openBtn = row.getByTestId("mss-formula-question-open");
  if (await openBtn.count()) {
    await openBtn.click();
  } else {
    await row.click();
  }
  await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
}

async function dropPaletteItemOnCanvas(
  page: Page,
  selector: string,
  x: number,
  y: number
) {
  await page.evaluate(
    ({ selector, x, y }) => {
      const src = document.querySelector<HTMLElement>(selector);
      const dst = document.querySelector<HTMLElement>(
        "[data-testid='mss-foliomap-canvas']"
      );
      if (!src || !dst) throw new Error("palette drag endpoints missing");
      const data = new DataTransfer();
      const init = (type: string) =>
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: data,
          clientX: x,
          clientY: y,
        });
      src.dispatchEvent(init("dragstart"));
      dst.dispatchEvent(init("dragover"));
      dst.dispatchEvent(init("drop"));
    },
    { selector, x, y }
  );
}

test.describe("Branch ⇄ Question continuation graph E2E", () => {
  test("BL-E2E-03: Entry-branch portal pill teleports with NO combo owner (entry fallback)", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);

    // Register MorningBell as an Entry / Standalone branch -> New Question.
    // (It intentionally has ZERO incoming rows in `combinations[]`.)
    const entryPanel = page.getByTestId("mss-formula-entry-panel");
    await expect(entryPanel).toBeVisible();
    await page.getByTestId("mss-formula-entry-toggle").click();
    const addFile = page.getByTestId("mss-formula-entry-add-file");
    const morningBellValue = await addFile
      .locator("option", { hasText: "MorningBell.dialogue" })
      .getAttribute("value");
    expect(morningBellValue).not.toBeNull();
    await addFile.selectOption(morningBellValue);
    await page
      .getByTestId("mss-formula-entry-add-question")
      .selectOption({ index: 0 });
    await page.getByTestId("mss-formula-entry-add-btn").click();
    await expect(
      page.getByTestId("mss-formula-entry-row").filter({ hasText: "MorningBell" })
    ).toHaveCount(1);

    // Week Flow map: drop MorningBell as a dialogue portal + a question beat.
    await page.getByRole("button", { name: "map", exact: true }).click();
    const canvas = page.getByTestId("mss-foliomap-canvas");
    await expect(canvas).toBeVisible();
    if ((await canvas.getAttribute("data-map-mode")) !== "week_flow") {
      await page.getByTestId("mss-map-mode-toggle").click();
    }
    await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");
    await page.evaluate(
      ({ path }) => {
        const dst = document.querySelector<HTMLElement>(
          "[data-testid='mss-foliomap-canvas']"
        );
        if (!dst) throw new Error("canvas missing");
        const data = new DataTransfer();
        data.setData(
          "application/x-foliolit-scriptref",
          JSON.stringify({
            path,
            kind: "file",
            label: "MorningBell.dialogue",
          })
        );
        const init = (type: string) =>
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: data,
            clientX: 820,
            clientY: 380,
          });
        dst.dispatchEvent(init("dragover"));
        dst.dispatchEvent(init("drop"));
      },
      { path: morningBellValue! }
    );
    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-question']",
      1120,
      460
    );
    await expect(page.getByTestId("mss-map-question-beat")).toHaveCount(1);

    // Read-only projection: portal pill + dashed, render-only edge appear.
    const pill = page.getByTestId("mss-map-portal-next");
    await expect(pill).toHaveCount(1, { timeout: 10_000 });
    await expect(pill).toHaveAttribute("data-next-state", "linked");
    await expect(pill).toContainText("New Question");
    const projectedEdge = page.locator(
      "path.mss-map-edge-path[data-projected-edge='true']"
    );
    await expect(projectedEdge).toHaveCount(1, { timeout: 10_000 });

    // Teleport fallback: no combo owner exists, so the Entry panel must
    // auto-expand and ring the matching entry row instead of bailing out.
    // (dispatchEvent bypasses viewport hit-testing; the React handler path
    // is identical.)
    await pill.dispatchEvent("click");
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    const entryRow = page
      .getByTestId("mss-formula-entry-row")
      .filter({ hasText: "MorningBell" });
    await expect(entryRow).toHaveCount(1);
    const boxShadow = await entryRow.evaluate((el) =>
      getComputedStyle(el).boxShadow
    );
    expect(boxShadow).toContain("150, 105, 0.3");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("BL-E2E-01: branch Next Question picker, Entry panel, undo", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");
    await linkIntroBranch(page);

    // A linked branch row exposes the Next Question picker (defaults to END).
    const nextRow = page.getByTestId("mss-formula-branch-next-row");
    await expect(nextRow).toHaveCount(1);
    const nextSelect = nextRow.getByTestId("mss-formula-branch-next-select");
    await expect(nextSelect).toHaveValue("");

    // A second Question gives the picker a real continuation target.
    await createQuestion(page, "Second Question");
    await switchQuestion(page, "New Question");

    await expect(nextRow).toHaveCount(1);
    const secondQValue = await nextSelect
      .locator("option", { hasText: "Second Question" })
      .getAttribute("value");
    await nextSelect.selectOption(secondQValue);
    await expect(nextSelect).not.toHaveValue("");
    await expect(
      nextRow.getByTestId("mss-formula-branch-jump-next")
    ).toHaveCount(1);

    // Ctrl+Z coalesces back to END (sidecar edit is undoable).
    await page.keyboard.press("Control+z");
    await expect(nextSelect).toHaveValue("");

    // Entry Branches panel: register an unreferenced opening file.
    const entryPanel = page.getByTestId("mss-formula-entry-panel");
    await expect(entryPanel).toBeVisible();
    await page.getByTestId("mss-formula-entry-toggle").click();
    const morningBellValue = await page
      .getByTestId("mss-formula-entry-add-file")
      .locator("option", { hasText: "MorningBell.dialogue" })
      .getAttribute("value");
    expect(morningBellValue).not.toBeNull();
    await page.getByTestId("mss-formula-entry-add-file").selectOption(morningBellValue);
    await page
      .getByTestId("mss-formula-entry-add-question")
      .selectOption({ index: 0 });
    await page.getByTestId("mss-formula-entry-add-btn").click();

    const entryRow = page
      .getByTestId("mss-formula-entry-row")
      .filter({ hasText: "MorningBell" });
    await expect(entryRow).toHaveCount(1);
    await expect(
      entryRow.getByTestId("mss-formula-entry-next-select")
    ).not.toHaveValue("");

    // Remove the entry link through the select (back to END).
    await entryRow
      .getByTestId("mss-formula-entry-next-select")
      .selectOption("");
    await expect(entryRow).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("BL-E2E-02: Week Flow read-only badge projects branch_links + teleports", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");
    await linkIntroBranch(page);
    await createQuestion(page, "Second Question");
    await switchQuestion(page, "New Question");
    const nextSelect = page.getByTestId("mss-formula-branch-next-select");
    const secondQValue = await nextSelect
      .locator("option", { hasText: "Second Question" })
      .getAttribute("value");
    await nextSelect.selectOption(secondQValue);

    // Story Map → Week Flow → drop the owning Question beat.
    await page.getByRole("button", { name: "map", exact: true }).click();
    const canvas = page.getByTestId("mss-foliomap-canvas");
    await expect(canvas).toBeVisible();
    if ((await canvas.getAttribute("data-map-mode")) !== "week_flow") {
      await page.getByTestId("mss-map-mode-toggle").click();
    }
    await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");
    await page.evaluate(
      () => {
        const src = document.querySelector<HTMLElement>(
          "[data-testid='mss-map-palette-question']"
        );
        const dst = document.querySelector<HTMLElement>(
          "[data-testid='mss-foliomap-canvas']"
        );
        if (!src || !dst) throw new Error("palette endpoints missing");
        const data = new DataTransfer();
        const init = (type: string) =>
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: data,
            clientX: 700,
            clientY: 360,
          });
        src.dispatchEvent(init("dragstart"));
        dst.dispatchEvent(init("dragover"));
        dst.dispatchEvent(init("drop"));
      }
    );
    const beat = page.getByTestId("mss-map-question-beat");
    await expect(beat).toHaveCount(1);

    // Row badge projects `→ Second Question` (linked, read-only).
    const badge = beat.getByTestId("mss-map-question-row-next");
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveAttribute("data-next-state", "linked");
    await expect(badge).toContainText("Second Question");

    // Click teleports into Thought Connections on the owning Question.
    await badge.click();
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    await expect(
      page.getByTestId("mss-formula-branch-next-row")
    ).toHaveCount(1);
    await expect(
      page.getByTestId("mss-formula-branch-next-select")
    ).not.toHaveValue("");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
