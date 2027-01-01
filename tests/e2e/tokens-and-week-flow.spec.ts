/**
 * End-to-end smoke coverage for Relationship Tokens + Week Flow Map:
 * palette drop + Changes index (previously crashed), gate rollup + loop-back
 * math, token scoring + Compare + Copy snippet linter, and missing-Question
 * resilience.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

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
  for (let i = 0; i < count; i++) await addThought.click();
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
  await expect(slotA).toContainText(first);
  await expect(slotB).toContainText(second);
}

async function openWeekFlowMap(page: Page) {
  await page.getByRole("button", { name: "map", exact: true }).click();
  const canvas = page.getByTestId("mss-foliomap-canvas");
  await expect(canvas).toBeVisible();
  // First map entry seeds a Normal Story Map (agnostic); opt into the
  // planning-only Week Template explicitly before exercising Week Flow.
  if ((await canvas.getAttribute("data-map-mode")) !== "week_flow") {
    await page.getByTestId("mss-map-mode-toggle").click();
  }
  await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");
  await expect(page.getByTestId("mss-map-week-palette")).toBeVisible();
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

async function setCastChild(page: Page, name: string, child: "gab" | "jas") {
  await page.getByTestId("mss-open-cast-modal").click();
  await expect(page.getByTestId("mss-cast-modal")).toBeVisible();
  const entry = page
    .getByTestId("mss-cast-entry")
    .filter({ hasText: name })
    .first();
  await expect(entry).toBeVisible();
  await entry.getByTestId("mss-cast-child-select").selectOption(child);
  await page.getByTestId("mss-cast-modal-close").click();
  await expect(page.getByTestId("mss-cast-modal")).toHaveCount(0);
}

async function connectSockets(page: Page, src: Locator, dst: Locator) {
  const s = await src.boundingBox();
  const d = await dst.boundingBox();
  if (!s || !d) throw new Error("socket bounds missing");
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2, { steps: 8 });
  await page.mouse.up();
}

test.describe("Relationship Tokens & Week Flow Map E2E smoke", () => {
  test("TWF-01: Week Flow palette drop creates live beat + combos, collapse toggles visibility, Changes lists the map without crashing", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");

    await openWeekFlowMap(page);
    await expect(page.getByTestId("mss-map-palette-question")).toHaveCount(1);
    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-question']",
      700,
      360
    );

    const beat = page.getByTestId("mss-map-question-beat");
    const rows = beat.getByTestId("mss-map-question-row");
    await expect(beat).toHaveCount(1);
    // Unified single node: no separate comboOutcome fan-out cards.
    await expect(page.getByTestId("mss-map-combo-outcome")).toHaveCount(0);
    await expect(rows).toHaveCount(1);
    await expect(beat).toContainText(/New Question/);
    await expect(beat.getByTestId("mss-map-beat-summary")).toContainText(
      /1 combo ·/
    );
    await expect(rows.first()).toBeVisible();

    // Collapse hides the stacked rows; expand restores them live.
    const collapseBtn = beat.getByTestId("mss-map-beat-collapse");
    await collapseBtn.click();
    await expect(beat).toHaveAttribute("data-collapsed", "true");
    await expect(rows).toHaveCount(0);
    await collapseBtn.click();
    await expect(beat).toHaveAttribute("data-collapsed", "false");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toBeVisible();

    // Changes popover must render the map change rows (regression for the
    // Week Flow node changes-index crash).
    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    const mapGroup = popover
      .getByTestId("mss-changes-file-group")
      .filter({ hasText: "story.foliomap" });
    await expect(mapGroup).toHaveCount(1);
    await expect(mapGroup).toContainText(/question beat/i);
    await expect(mapGroup).not.toContainText(/combo outcome/i);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TWF-02: Gab Done gate rollup shows scored range + incomplete indicator and loop-back cycle does not inflate it", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await setCastChild(page, "Parent", "gab");
    await openThoughts(page);

    // Question spoken by mapped Parent, two complete rows: one scored -3,
    // one unscored → incomplete Question projection.
    await page.getByTestId("mss-formula-asked-by").selectOption("Parent");
    await addThoughts(page, 3);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");
    const scoredMix = page.getByTestId("mss-formula-mix-node").first();
    await scoredMix.getByTestId("mss-formula-token-input").fill("-3");
    await scoredMix.getByTestId("mss-formula-token-input").blur();
    await expect(scoredMix.getByTestId("mss-formula-token-child")).toHaveText(
      "Gab"
    );
    await page.getByTestId("mss-formula-add-mix").click();
    await page.getByTestId("mss-formula-arrange").click();
    await page.waitForTimeout(500);
    await assignPair(page, 1, "New Word 1", "New Word 3");

    await openWeekFlowMap(page);
    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-question']",
      650,
      340
    );
    const beat = page.getByTestId("mss-map-question-beat");
    await expect(beat).toHaveCount(1);
    await expect(beat).toContainText("Gab 1: New Question");
    await expect(beat.getByTestId("mss-map-beat-summary")).toHaveText(
      /2 combos · ~-3 to -3/
    );
    const beatRows = beat.getByTestId("mss-map-question-row");
    await expect(beatRows).toHaveCount(2);
    await expect(beatRows.first().locator("[data-handleid^='row:']")).toHaveCount(1);
    await expect(
      beatRows.first().getByTestId("mss-map-question-row-dialogue")
    ).toHaveAttribute("data-state", "unassigned");
    await expect(page.getByTestId("mss-map-combo-outcome")).toHaveCount(0);

    // Gab Done gate starts empty, then rolls up the scored beat.
    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-gate'][data-label='Gab Done']",
      1040,
      620
    );
    const gate = page.getByTestId("mss-map-milestone-node");
    await expect(gate).toHaveCount(1);
    await expect(gate.getByTestId("mss-map-gate-rollup")).toHaveText(
      "Gab 0 to 0"
    );
    await connectSockets(
      page,
      beat.locator("[data-handleid='out']"),
      gate.locator("[data-handleid='left']")
    );
    await expect(gate.getByTestId("mss-map-gate-rollup")).toHaveText(
      "Gab ~-3 to -3"
    );
    await expect(gate.getByTestId("mss-map-gate-rollup")).toHaveAttribute(
      "data-incomplete",
      "true"
    );
    await expect(gate.getByTestId("mss-map-gate-incomplete")).toBeVisible();

    // "Not done" hub → beat loop-back edge is excluded from the rollup.
    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-hub']",
      430,
      620
    );
    const hub = page.getByTestId("mss-map-hub-node");
    await expect(hub).toHaveCount(1);
    await connectSockets(
      page,
      hub.locator("[data-handleid='right']"),
      beat.locator("[data-handleid='in']")
    );
    await expect(
      page.locator("path.mss-map-edge-path[data-loop-back='true']")
    ).toHaveCount(1);
    await expect(gate.getByTestId("mss-map-gate-rollup")).toHaveText(
      "Gab ~-3 to -3"
    );

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TWF-03: token scoring shows Gab -3 in simulator + Compare table and linter Copy snippet feedback leaves .dialogue untouched", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await setCastChild(page, "Parent", "gab");
    await openThoughts(page);

    await page.getByTestId("mss-formula-asked-by").selectOption("Parent");
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");

    // Link a real branch and score -3 for mapped Gab speaker.
    const mixNode = page.getByTestId("mss-formula-mix-node").first();
    await mixNode.getByTestId("mss-formula-link-branch-btn").click();
    const picker = page.getByTestId("mss-branch-picker-sheet");
    await expect(picker).toBeVisible();
    await picker
      .getByTestId("mss-branch-picker-row")
      .filter({ hasText: "Intro.dialogue" })
      .first()
      .click();
    await expect(picker).toHaveCount(0);
    await mixNode.getByTestId("mss-formula-token-input").fill("-3");
    await mixNode.getByTestId("mss-formula-token-input").blur();
    await expect(mixNode.getByTestId("mss-formula-token-child")).toHaveText(
      "Gab"
    );

    // Add a second Question so the Compare-across-questions table appears.
    await page.getByTestId("mss-sidebar-pill-thoughts").click();
    await page.getByTestId("mss-formula-create").click();
    await page.getByTestId("mss-formula-name-input").fill("Second Question");
    await page.getByTestId("mss-formula-name-input").press("Enter");
    await expect(
      page.getByTestId("mss-formula-question-row").filter({
        hasText: "Second Question",
      })
    ).toHaveCount(1);
    await page
      .getByTestId("mss-formula-question-row")
      .filter({ hasText: "New Question" })
      .first()
      .getByTestId("mss-formula-question-open")
      .click();
    await expect(page.getByTestId("mss-formula-mix-node")).toHaveCount(1);

    // Simulator live pair → matched T1 row badge Gab -3.
    await page.getByTestId("mss-sim-slot-a").click();
    const simDialogA = page.getByRole("dialog", {
      name: /Simulator first thought/i,
    });
    await expect(simDialogA).toBeVisible();
    await simDialogA
      .locator("button")
      .filter({ hasText: /New Word 1/i })
      .first()
      .click();
    await page.getByTestId("mss-sim-slot-b").click();
    const simDialogB = page.getByRole("dialog", {
      name: /Simulator second thought/i,
    });
    await expect(simDialogB).toBeVisible();
    await simDialogB
      .locator("button")
      .filter({ hasText: /New Word 2/i })
      .first()
      .click();
    await expect(page.getByTestId("mss-sim-token-badge")).toHaveText("Gab -3");

    // Compare across 2 questions → active row's Token column shows Gab -3.
    await page.getByTestId("mss-sim-compare-toggle").click();
    const comparePanel = page.getByTestId("mss-sim-compare-panel");
    await expect(comparePanel).toBeVisible();
    await expect(page.getByTestId("mss-sim-compare-row")).toHaveCount(2);
    await expect(
      page
        .locator("[data-testid='mss-sim-compare-row'][data-active='true']")
        .getByTestId("mss-sim-compare-token")
    ).toHaveText("Gab -3");

    // Linter Copy snippet → clipboard-only feedback, no new dirty file.
    const simBar = page.getByTestId("mss-formula-simulator-bar");
    await simBar.getByRole("button", { name: /Linter/i }).click();
    const copyBtn = page.getByTestId("mss-lint-copy-snippet");
    await expect(copyBtn).toBeVisible();
    await expect(page.getByTestId("mss-lint-snippet")).toContainText(
      'do StoryState.add_tokens("gab", -3)'
    );
    const dirtyBefore = await page
      .getByTestId("mss-publish-button")
      .getAttribute("aria-label");
    expect(dirtyBefore).toMatch(/Push \d+ file\(s\)/);
    await copyBtn.click();
    await expect(copyBtn).toHaveText(/Copied/);
    const dirtyAfter = await page
      .getByTestId("mss-publish-button")
      .getAttribute("aria-label");
    expect(dirtyAfter).toBe(dirtyBefore);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TWF-04: deleting a referenced Question renders missing badges and double-click is inert without crashing", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");

    await openWeekFlowMap(page);
    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-question']",
      700,
      360
    );
    const beat = page.getByTestId("mss-map-question-beat");
    await expect(beat).toHaveCount(1);
    await expect(beat.getByTestId("mss-map-question-row")).toHaveCount(1);
    await expect(page.getByTestId("mss-map-combo-outcome")).toHaveCount(0);

    await page.getByTestId("mss-sidebar-pill-thoughts").click();
    const qRow = page
      .getByTestId("mss-formula-question-row")
      .filter({ hasText: "New Question" })
      .first();
    await expect(qRow).toBeVisible();
    await qRow.hover();
    await qRow.getByTestId("mss-formula-question-delete").click();
    const confirm = page.getByTestId("mss-sidebar-confirm");
    await expect(confirm).toBeVisible();
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(confirm).toHaveCount(0);

    // Unified beat degrades to a missing-question badge and drops live rows.
    await expect(beat.getByTestId("mss-map-missing-badge")).toHaveText(
      /missing question/i
    );
    await expect(beat).toContainText(/Missing Question/i);
    await expect(beat.getByTestId("mss-map-question-row")).toHaveCount(0);
    await expect(beat.getByTestId("mss-map-question-rows")).toHaveCount(0);

    // Double-clicking the missing beat is inert (no throw, no teleport).
    await beat.dblclick();
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
    await expect(page.getByTestId("mss-formula-workspace")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TWF-05: explicit map creation gate (Sidebar + #/files), .foliomap suffix/dup guard, and clean revert of blank + Week Template", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Sidebar + New Map: Enter opens menu instead of silently creating.
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("Week One");
    await page.getByTestId("mss-map-name-input").press("Enter");
    await expect(page.getByTestId("mss-map-create-menu")).toBeVisible();
    await page.getByTestId("mss-map-create-normal").click();

    const canvas = page.getByTestId("mss-foliomap-canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("data-map-mode", "agnostic");
    await expect(canvas.locator(".react-flow__node")).toHaveCount(0);
    await expect(page.getByTestId("mss-map-week-palette")).toHaveCount(0);

    // Blank Normal Story Map appears in Changes and can be reverted later.
    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    await expect(
      popover
        .getByTestId("mss-changes-file-group")
        .filter({ hasText: "week-one.foliomap" })
    ).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);

    // Suffix + duplicate guard blocks "week-one.foliomap".
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("week-one.foliomap");
    await expect(page.getByTestId("mss-map-create-error")).toContainText(
      /already exists/i
    );
    await expect(page.getByTestId("mss-map-create-confirm")).toBeDisabled();
    await page.keyboard.press("Escape");

    // #/files Maps tab strips trailing .foliomap when creating Week Template.
    await page.getByTestId("mss-open-file-system").click();
    await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
    await page.getByTestId("mss-gallery-domain-maps").click();
    await page.getByTestId("mss-files-new-map").click();
    await page
      .getByTestId("mss-gallery-create-input")
      .fill("Week Two.foliomap");
    await page.getByTestId("mss-gallery-create-save").click();
    await page.getByTestId("mss-gallery-map-create-week").click();

    await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Week Two");
    await expect(page.getByTestId("mss-map-milestone-node")).toHaveCount(4);
    await expect(page.getByTestId("mss-map-hub-node")).toHaveCount(1);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(4);
    await expect(page.getByTestId("mss-map-week-palette")).toHaveCSS(
      "border-radius",
      "14px"
    );

    // Revert both maps cleanly without crashing or stranding on a blank Map view.
    await page.getByTestId("mss-changes-pill").click();
    await expect(popover).toBeVisible();
    for (const mapFile of ["week-two.foliomap", "week-one.foliomap"]) {
      const group = popover
        .getByTestId("mss-changes-file-group")
        .filter({ hasText: mapFile });
      await expect(group).toHaveCount(1);
      const revertBtn = group.getByTestId("mss-changes-revert-file");
      await revertBtn.click();
      await expect(revertBtn).toHaveText("Confirm?");
      await revertBtn.click();
      await expect(group).toHaveCount(0);
    }
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TWF-06: unified QuestionBeatNode pills, zero-scrollbar, row wire, collapse preservation, teleports, active map persistence & undo/redo", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await setCastChild(page, "Parent", "gab");
    await openThoughts(page);

    await page.getByTestId("mss-formula-asked-by").selectOption("Parent");
    await addThoughts(page, 3);
    // Add category #Mood onto New Word 1 so we test solid Thought + dashed #Category pills.
    await page.getByRole("button", { name: "Add category to New Word 1" }).click();
    const categoryInput = page.locator("input[placeholder='Category']");
    await categoryInput.fill("Mood");
    await categoryInput.press("Enter");
    await expect(
      page.getByTestId("mss-catalog-thought-row").first()
    ).toContainText("#Mood");

    // Mix 0: New Word 1 + New Word 2, linked to Intro.dialogue, scored -2.
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");
    const mix0 = page.getByTestId("mss-formula-mix-node").nth(0);
    await mix0.getByTestId("mss-formula-link-branch-btn").click();
    const picker = page.getByTestId("mss-branch-picker-sheet");
    await expect(picker).toBeVisible();
    await picker
      .getByTestId("mss-branch-picker-row")
      .filter({ hasText: "Intro.dialogue" })
      .first()
      .click();
    await expect(picker).toHaveCount(0);
    await mix0.getByTestId("mss-formula-token-input").fill("-2");
    await mix0.getByTestId("mss-formula-token-input").blur();

    // Mix 1: New Word 1 + #Mood (category), scored +3.
    await page.getByTestId("mss-formula-add-mix").click();
    await page.getByTestId("mss-formula-arrange").click();
    await page.waitForTimeout(400);
    const mix1 = page.getByTestId("mss-formula-mix-node").nth(1);
    await mix1.getByTestId("mss-formula-slot-a").click();
    const dialogA = page.getByRole("dialog", {
      name: /Slot A word or category/i,
    });
    await dialogA.locator("button").filter({ hasText: /New Word 1/i }).first().click();
    await expect(dialogA).toHaveCount(0);
    await mix1.getByTestId("mss-formula-slot-b").click();
    const dialogB = page.getByRole("dialog", {
      name: /Slot B word or category/i,
    });
    await dialogB.locator("button").filter({ hasText: /#Mood/i }).first().click();
    await expect(dialogB).toHaveCount(0);
    await mix1.getByTestId("mss-formula-token-input").fill("3");
    await mix1.getByTestId("mss-formula-token-input").blur();

    // Create "Alpha Map" (Normal) first so "Week Plan" (Week Template) is NOT alphabetically first.
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("Alpha Map");
    await page.getByTestId("mss-map-create-confirm").click();
    await page.getByTestId("mss-map-create-normal").click();
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Alpha Map");

    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("Week Plan");
    await page.getByTestId("mss-map-create-confirm").click();
    await page.getByTestId("mss-map-create-week").click();
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Week Plan");

    // Pre-drop palette Question already resolves Gab badge from cast.
    const paletteQ = page.getByTestId("mss-map-palette-question").first();
    await expect(paletteQ).toHaveAttribute("data-child", "gab");
    await expect(paletteQ).toContainText("Gab");

    await dropPaletteItemOnCanvas(
      page,
      "[data-testid='mss-map-palette-question']",
      460,
      360
    );
    const beat = page.getByTestId("mss-map-question-beat");
    await expect(beat).toHaveCount(1);
    await expect(page.getByTestId("mss-map-combo-outcome")).toHaveCount(0);
    const rowsWrap = beat.getByTestId("mss-map-question-rows");
    await expect(rowsWrap).toBeVisible();
    const hasNoScrollbar = await rowsWrap.evaluate(
      (el) => el.scrollHeight <= el.clientHeight + 1
    );
    expect(hasNoScrollbar).toBe(true);

    // Solid Thought pills and dashed #Category pill render inside the rows.
    await expect(
      beat.locator("[data-testid='mss-map-question-row-combo'] [data-slot-kind='thought']").first()
    ).toBeVisible();
    const catPill = beat
      .locator("[data-testid='mss-map-question-row-combo'] [data-slot-kind='category']")
      .first();
    await expect(catPill).toHaveText("#Mood");
    await expect(catPill).toHaveCSS("border-top-style", "dashed");

    // Wire a row handle directly into Gab Done (4 starter edges → 5 edges).
    const gabGate = page.locator(
      "[data-testid='mss-map-milestone-node'][data-gate='gab']"
    );
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(4);
    await connectSockets(
      page,
      beat.locator("[data-handleid^='row:']").first(),
      gabGate.locator("[data-handleid='left']")
    );
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(5);
    await expect(gabGate.getByTestId("mss-map-gate-rollup")).toHaveText(
      "Gab -2 to +3"
    );

    // Collapse preserves the saved row wire (5 edges stay visible via out).
    await beat.getByTestId("mss-map-beat-collapse").click();
    await expect(beat).toHaveAttribute("data-collapsed", "true");
    await expect(beat.getByTestId("mss-map-question-row")).toHaveCount(0);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(5);
    await beat.getByTestId("mss-map-beat-collapse").click();
    await expect(beat).toHaveAttribute("data-collapsed", "false");
    await expect(beat.getByTestId("mss-map-question-row")).toHaveCount(2);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(5);

    // Header ↗ teleports to Thoughts; returning to Map keeps "Week Plan" active.
    await beat.getByTestId("mss-map-beat-open").click();
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    await page.getByRole("button", { name: "map", exact: true }).click();
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Week Plan");

    // Row .dialogue chip teleports to Script view.
    await beat
      .locator("[data-testid='mss-map-question-row-dialogue'][data-state='linked']")
      .first()
      .click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveCount(0);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    // Map Undo/Redo stays functional and isolated on return.
    await page.getByRole("button", { name: "map", exact: true }).click();
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Week Plan");
    await page.getByTestId("mss-map-add-note").click();
    await expect(page.getByTestId("mss-map-note")).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(page.getByTestId("mss-map-note")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(page.getByTestId("mss-map-note")).toHaveCount(1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TWF-07: mobile 390×844 MapCreateControl clamping, drawer auto-close, collapsed palette default & zero overflow", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
    await expect(page.getByTestId("mss-publish-button")).toBeVisible();

    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("Mobile Week");
    await page.getByTestId("mss-map-create-confirm").click();

    const menu = page.getByTestId("mss-map-create-menu");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);

    await page.getByTestId("mss-map-create-week").click();
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveAttribute(
      "data-map-mode",
      "week_flow"
    );
    await expect(page.getByTestId("mss-map-week-palette")).toHaveCount(0);
    const paletteToggle = page.getByTestId("mss-map-week-palette-toggle");
    await expect(paletteToggle).toBeVisible();
    await paletteToggle.click();
    const palette = page.getByTestId("mss-map-week-palette");
    await expect(palette).toBeVisible();
    await expect(palette).toHaveCSS("border-radius", "14px");

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(noOverflow).toBe(true);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
