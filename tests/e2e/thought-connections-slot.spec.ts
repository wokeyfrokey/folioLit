/**
 * Regression: assigning a word to Slot A of a Thought Connections mix card
 * used to crash the whole app with React error #185 ("Maximum update depth
 * exceeded") inside React Flow's StoreUpdater — an endless `setNodes`
 * oscillation between RF's SelectionListener and the derived graph selection.
 *
 * This spec exercises BOTH input paths (SlotPillPicker dropdown click and a
 * drag-and-drop from the Words panel payload) on the desktop graph workspace
 * and asserts the card, closed word pill and tier badge stay alive with zero
 * console/page errors.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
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

test.describe("Thought Connections slot assignment (React #185 regression)", () => {
  test("TC-01: picking words into Slot A then Slot B and dropping one updates the card with zero errors", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Desktop workspace switcher -> Thoughts.
    await page.getByTestId("mss-workspace-thoughts").click();
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();

    // Create the first Question if the empty state is showing.
    const emptyCreate = page.getByTestId("mss-formula-empty-create");
    if (await emptyCreate.isVisible().catch(() => false)) {
      await emptyCreate.click();
    }
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible({
      timeout: 10_000,
    });

    // Seed 3 words in the Words & Categories panel.
    const addThought = page.getByTestId("mss-catalog-add-thought");
    await expect(addThought).toBeVisible({ timeout: 10_000 });
    await addThought.click();
    await addThought.click();
    await addThought.click();

    // Create a mix recipe card (starts as Draft).
    await page.getByTestId("mss-formula-add-mix").click();
    const mixNode = page.getByTestId("mss-formula-mix-node").first();
    await expect(mixNode).toBeVisible();
    await expect(mixNode).toContainText(/Draft/i);

    // ── Slot A via dropdown picker ──────────────────────────────────────────
    const slotA = mixNode.getByTestId("mss-formula-slot-a");
    await slotA.click();
    const dialogA = page.getByRole("dialog", { name: /Slot A word or category/i });
    await expect(dialogA).toBeVisible();
    await dialogA
      .locator("button")
      .filter({ hasText: /New Word 1/i })
      .first()
      .click();

    // Closed pill shows the chosen word; the card and canvas are still alive.
    await expect(dialogA).toHaveCount(0);
    await expect(slotA).toContainText("New Word 1");
    await expect(mixNode).toBeVisible();
    // Only one slot filled → still a Draft, not a crash.
    await expect(mixNode).toContainText(/Draft/i);
    expect(pageErrors).toEqual([]);

    // ── Slot B via dropdown picker → tier badge flips to T1 ─────────────────
    const slotB = mixNode.getByTestId("mss-formula-slot-b");
    await slotB.click();
    const dialogB = page.getByRole("dialog", { name: /Slot B word or category/i });
    await expect(dialogB).toBeVisible();
    await dialogB
      .locator("button")
      .filter({ hasText: /New Word 2/i })
      .first()
      .click();
    await expect(slotB).toContainText("New Word 2");
    await expect(mixNode).toContainText(/T1\s*·\s*Exact/i);

    // ── Drag-and-drop a word onto Slot A (Words panel payload) ──────────────
    await page.evaluate(() => {
      const trigger = document.querySelector<HTMLElement>(
        '[data-testid="mss-formula-slot-a"]'
      );
      const dropZone = trigger?.parentElement;
      if (!dropZone) throw new Error("slot A drop zone not found");
      const dt = new DataTransfer();
      dt.setData(
        "application/x-foliolit-thoughtslot",
        JSON.stringify({ kind: "thought", value: "word_3" })
      );
      dropZone.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        })
      );
      dropZone.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        })
      );
    });
    await expect(slotA).toContainText("New Word 3");
    // Both slots are thoughts again → still T1, card alive.
    await expect(mixNode).toContainText(/T1\s*·\s*Exact/i);

    // Give any runaway update loop a beat to surface.
    await page.waitForTimeout(600);
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    await expect(mixNode).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TC-02: Slot B FIRST on an empty card stays Draft, then Slot A completes T1; drop onto Slot B works", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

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
    await addThought.click();

    await page.getByTestId("mss-formula-add-mix").click();
    const mixNode = page.getByTestId("mss-formula-mix-node").first();
    await expect(mixNode).toBeVisible();
    await expect(mixNode).toContainText(/Draft/i);

    // ── Slot B is filled FIRST while Slot A is still null ───────────────────
    const slotA = mixNode.getByTestId("mss-formula-slot-a");
    const slotB = mixNode.getByTestId("mss-formula-slot-b");
    await slotB.click();
    const dialogB = page.getByRole("dialog", { name: /Slot B word or category/i });
    await expect(dialogB).toBeVisible();
    await dialogB
      .locator("button")
      .filter({ hasText: /New Word 2/i })
      .first()
      .click();
    await expect(dialogB).toHaveCount(0);
    await expect(slotB).toContainText("New Word 2");
    // Half-filled (slotA null) → canonicalizeSlots must NOT flip the slot and
    // the card must remain a Draft; the canvas stays alive.
    await expect(slotA).toContainText(/Slot A/i);
    await expect(mixNode).toContainText(/Draft/i);
    await expect(mixNode).toBeVisible();
    expect(pageErrors).toEqual([]);

    // ── Slot A completes the pair → T1 ──────────────────────────────────────
    await slotA.click();
    const dialogA = page.getByRole("dialog", { name: /Slot A word or category/i });
    await expect(dialogA).toBeVisible();
    await dialogA
      .locator("button")
      .filter({ hasText: /New Word 1/i })
      .first()
      .click();
    await expect(slotA).toContainText("New Word 1");
    await expect(slotB).toContainText("New Word 2");
    await expect(mixNode).toContainText(/T1\s*·\s*Exact/i);

    // ── Drag-and-drop a word onto Slot B (Words panel payload) ──────────────
    await page.evaluate(() => {
      const trigger = document.querySelector<HTMLElement>(
        '[data-testid="mss-formula-slot-b"]'
      );
      const dropZone = trigger?.parentElement;
      if (!dropZone) throw new Error("slot B drop zone not found");
      const dt = new DataTransfer();
      dt.setData(
        "application/x-foliolit-thoughtslot",
        JSON.stringify({ kind: "thought", value: "word_3" })
      );
      dropZone.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        })
      );
      dropZone.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        })
      );
    });
    await expect(slotB).toContainText("New Word 3");
    // Slot A is untouched; the pair is still T1 and the card is alive.
    await expect(slotA).toContainText("New Word 1");
    await expect(mixNode).toContainText(/T1\s*·\s*Exact/i);

    await page.waitForTimeout(600);
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    await expect(mixNode).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TC-03: Tier 2 canonical swap (#Category into Slot A then Thought into Slot B) and clear back to Draft", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByTestId("mss-workspace-thoughts").click();
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();

    const emptyCreate = page.getByTestId("mss-formula-empty-create");
    if (await emptyCreate.isVisible().catch(() => false)) {
      await emptyCreate.click();
    }
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible({
      timeout: 10_000,
    });

    // Seed a word and a canonical #Category in the Words & Categories panel.
    const addThought = page.getByTestId("mss-catalog-add-thought");
    await expect(addThought).toBeVisible({ timeout: 10_000 });
    await addThought.click();
    const categoryInput = page.getByLabel("Add canonical category");
    await expect(categoryInput).toBeVisible();
    await categoryInput.fill("Emotion");
    await categoryInput.press("Enter");

    // Create a mix card (Draft).
    await page.getByTestId("mss-formula-add-mix").click();
    const mixNode = page.getByTestId("mss-formula-mix-node").first();
    await expect(mixNode).toBeVisible();
    await expect(mixNode).toContainText(/Draft/i);

    const slotA = mixNode.getByTestId("mss-formula-slot-a");
    const slotB = mixNode.getByTestId("mss-formula-slot-b");

    // ── Slot A gets a #Category → half-filled, still Draft ──────────────────
    await slotA.click();
    const dialogA = page.getByRole("dialog", { name: /Slot A word or category/i });
    await expect(dialogA).toBeVisible();
    await dialogA
      .locator("button")
      .filter({ hasText: /#Emotion/ })
      .first()
      .click();
    await expect(slotA).toContainText("Emotion");
    await expect(slotB).toContainText(/Slot B/i);
    await expect(mixNode).toContainText(/Draft/i);
    expect(pageErrors).toEqual([]);

    // ── Slot B gets a Thought → canonicalizeSlots SWAPS in the live DOM ─────
    await slotB.click();
    const dialogB = page.getByRole("dialog", { name: /Slot B word or category/i });
    await expect(dialogB).toBeVisible();
    await dialogB
      .locator("button")
      .filter({ hasText: /New Word 1/i })
      .first()
      .click();
    // The thought lands in Slot A; the #Category lands in Slot B; badge = T2.
    await expect(slotA).toContainText("New Word 1");
    await expect(slotB).toContainText("Emotion");
    await expect(mixNode).toContainText(/T2\s*·\s*Hybrid/i);
    await expect(mixNode).toBeVisible();
    expect(pageErrors).toEqual([]);

    // ── Clear Slot A via the pill's × clear action → back to Draft ──────────
    await slotA.click();
    const dialogClear = page.getByRole("dialog", { name: /Slot A word or category/i });
    await expect(dialogClear).toBeVisible();
    await dialogClear.getByLabel("Clear slot").click();
    await expect(dialogClear).toHaveCount(0);
    await expect(slotA).toContainText(/Slot A/i);
    await expect(slotB).toContainText("Emotion");
    await expect(mixNode).toContainText(/Draft/i);
    expect(pageErrors).toEqual([]);

    // ── Still editable after clearing: re-pick a thought into Slot A → T2 ────
    await slotA.click();
    const dialogAgain = page.getByRole("dialog", { name: /Slot A word or category/i });
    await expect(dialogAgain).toBeVisible();
    await dialogAgain
      .locator("button")
      .filter({ hasText: /New Word 1/i })
      .first()
      .click();
    await expect(slotA).toContainText("New Word 1");
    await expect(slotB).toContainText("Emotion");
    await expect(mixNode).toContainText(/T2\s*·\s*Hybrid/i);

    await page.waitForTimeout(600);
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    await expect(mixNode).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
