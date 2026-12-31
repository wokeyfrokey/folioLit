/**
 * E2E coverage for the inline-dialogue Thought canvas (no floating
 * `DialogueBranchNode` portals) and the two-way Story Map ⇄ `branch_links`
 * wire sync (row handle → beat writes the sidecar, cutting the projected
 * wire clears NEXT back to END, map Ctrl+Z reverts BOTH stores).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const INTRO_PATH = "Resources/Dialogue Scripts/Intro.dialogue";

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

async function openWeekFlowMap(page: Page) {
  await page.getByRole("button", { name: "map", exact: true }).click();
  const canvas = page.getByTestId("mss-foliomap-canvas");
  await expect(canvas).toBeVisible();
  if ((await canvas.getAttribute("data-map-mode")) !== "week_flow") {
    await page.getByTestId("mss-map-mode-toggle").click();
  }
  await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");
}

/** Synthetic palette drag of the beat for `questionId` onto the map canvas. */
async function dropQuestionBeat(
  page: Page,
  questionId: string,
  x: number,
  y: number
) {
  await page.evaluate(
    ({ questionId, x, y }) => {
      const src = document.querySelector<HTMLElement>(
        `[data-testid='mss-map-palette-question'][data-question-id='${questionId}']`
      );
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
    { questionId, x, y }
  );
}

async function connectSockets(page: Page, src: Locator, dst: Locator) {
  const s = await src.boundingBox();
  const d = await dst.boundingBox();
  if (!s || !d) throw new Error("socket bounds missing");
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2, { steps: 12 });
  await page.mouse.up();
}

test.describe("Inline dialogue + Story Map branch_links sync E2E", () => {
  test("DI-01: no floating portal nodes; empty-canvas .dialogue drop makes a pre-bound draft mix", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");
    await linkIntroBranch(page);

    // Col 2 portals are gone for good — the binding lives inline on the card.
    await expect(page.getByTestId("mss-formula-branch-node")).toHaveCount(0);
    const mix = page.getByTestId("mss-formula-mix-node").first();
    await expect(mix).toContainText("Intro");

    // Empty-canvas drop: pre-bound draft mix card (never a floating portal).
    const before = await page
      .getByTestId("mss-formula-mix-node")
      .count();
    await page.evaluate(
      ({ path }) => {
        const dst = document.querySelector<HTMLElement>(".react-flow");
        if (!dst) throw new Error("formula canvas missing");
        const data = new DataTransfer();
        data.setData(
          "application/x-foliolit-scriptref",
          JSON.stringify({ path, kind: "file", label: "Intro.dialogue" })
        );
        const rect = dst.getBoundingClientRect();
        const init = (type: string) =>
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: data,
            clientX: rect.left + rect.width - 140,
            clientY: rect.top + rect.height - 120,
          });
        dst.dispatchEvent(init("dragover"));
        dst.dispatchEvent(init("drop"));
      },
      { path: INTRO_PATH }
    );
    await expect
      .poll(async () => page.getByTestId("mss-formula-mix-node").count(), {
        timeout: 5_000,
      })
      .toBe(before + 1);
    await expect(page.getByTestId("mss-formula-branch-node")).toHaveCount(0);
    const draft = page.getByTestId("mss-formula-mix-node").last();
    await expect(draft).toContainText("Intro");

    // Folder drops are rejected with guidance, not a portal spawn.
    await page.evaluate(
      () => {
        const dst = document.querySelector<HTMLElement>(".react-flow");
        if (!dst) throw new Error("formula canvas missing");
        const data = new DataTransfer();
        data.setData(
          "application/x-foliolit-scriptref",
          JSON.stringify({
            path: "Resources/Dialogue Scripts",
            kind: "folder",
            label: "Dialogue Scripts",
          })
        );
        const rect = dst.getBoundingClientRect();
        const init = (type: string) =>
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: data,
            clientX: rect.left + 300,
            clientY: rect.top + rect.height - 120,
          });
        dst.dispatchEvent(init("dragover"));
        dst.dispatchEvent(init("drop"));
      }
    );
    await expect(page.getByText("Drop a .dialogue file, not a folder.")).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("MS-01: map row-wire ⇄ NEXT two-way sync, cut→END, paired Ctrl+Z", async ({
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
    await expect(nextSelect).toHaveValue("");

    await openWeekFlowMap(page);
    const palette = page.getByTestId("mss-map-palette-question");
    await expect(palette).toHaveCount(2);
    const firstQid = await palette
      .filter({ hasText: "New Question" })
      .first()
      .getAttribute("data-question-id");
    const secondQid = await palette
      .filter({ hasText: "Second Question" })
      .getAttribute("data-question-id");
    expect(firstQid).not.toBeNull();
    expect(secondQid).not.toBeNull();
    await dropQuestionBeat(page, firstQid!, 620, 320);
    await dropQuestionBeat(page, secondQid!, 1080, 480);
    const beats = page.getByTestId("mss-map-question-beat");
    await expect(beats).toHaveCount(2);

    const wire = page.locator("path.mss-map-edge-path[data-branch-wire='true']");
    await expect(wire).toHaveCount(0);

    // Drag the owning combo row's socket onto the continuation beat. Only the
    // New Question beat has combo rows, so the first `row:` handle is ours.
    const rowHandle = page.locator("[data-handleid^='row:']").first();
    await expect(rowHandle).toHaveCount(1);
    await connectSockets(
      page,
      rowHandle,
      beats.nth(1).locator("[data-handleid='in']")
    );

    // Sidecar becomes the source of truth: hint + live dashed wire appear.
    await expect(page.getByTestId("mss-map-wire-hint")).toContainText(
      "NEXT linked"
    );
    await expect(wire).toHaveCount(1, { timeout: 5_000 });

    // Two-way: Thought Connections NEXT select now shows the target question.
    await page.getByTestId("mss-workspace-thoughts").click();
    await switchQuestion(page, "New Question");
    await expect(nextSelect).toHaveValue(secondQid!);

    // Cut the projected wire on the map → NEXT back to END.
    await openWeekFlowMap(page);
    await expect(wire).toHaveCount(1);
    const edgeBox = await wire.boundingBox();
    expect(edgeBox).not.toBeNull();
    await page.mouse.move(edgeBox!.x + edgeBox!.width / 2, edgeBox!.y + edgeBox!.height / 2);
    const cutBtn = page.getByTestId("mss-map-edge-cut");
    await expect(cutBtn).toBeVisible({ timeout: 5_000 });
    await cutBtn.click();
    await expect(wire).toHaveCount(0);
    await expect(page.getByTestId("mss-map-wire-hint")).toContainText(
      "NEXT cleared"
    );
    await page.getByTestId("mss-workspace-thoughts").click();
    await switchQuestion(page, "New Question");
    await expect(nextSelect).toHaveValue("");

    // Map Ctrl+Z re-applies the link (paired stores restore together).
    await openWeekFlowMap(page);
    await page.keyboard.press("Control+z");
    await expect(wire).toHaveCount(1, { timeout: 5_000 });
    await page.getByTestId("mss-workspace-thoughts").click();
    await switchQuestion(page, "New Question");
    await expect(nextSelect).not.toHaveValue("");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
