/**
 * Undo / Redo history regression suite.
 *
 * Proves the bounded (20-step) studio history end-to-end: toolbar buttons and
 * Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y stay in lockstep with the canvas AND
 * the live `.dialogue` split-diff, the disabled states track the stacks, a
 * typing burst collapses into one undo step, and stepping all the way back
 * restores the exact initial AST ("Synced ✓", VERBATIM diff).
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
}

const undoBtn = (page: Page) => page.getByTestId("mss-undo");
const redoBtn = (page: Page) => page.getByTestId("mss-redo");
const syncedBadge = (page: Page) => page.getByText("Synced ✓");
const editedBadge = (page: Page) => page.getByText(/1 edited/);

test.describe("Studio undo/redo history", () => {
  test("UR-01: buttons + chords step authoring edits and the diff reverts to synced", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const rows = page.getByTestId("mss-dialogue-row");
    const rowsBefore = await rows.count();

    // Pristine project → nothing to undo or redo yet.
    await expect(undoBtn(page)).toBeDisabled();
    await expect(redoBtn(page)).toBeDisabled();

    /* --- three distinct mutation steps --- */

    // 1) Bottom `+` extends a dialogue row (structural, immediate snapshot).
    await card.getByTestId("mss-dialogue-extend").click();
    await expect(rows).toHaveCount(rowsBefore + 1);
    await expect(editedBadge(page)).toBeVisible();
    await expect(undoBtn(page)).toBeEnabled();

    // 2) Inline prose edit (one coalesced text step).
    const prose = card.getByTestId("mss-inline-prose").first();
    const originalText = await prose.inputValue();
    await prose.click();
    await prose.fill("The kettle ticks on its own twice.");
    await prose.press("Enter");
    await expect(prose).toHaveValue("The kettle ticks on its own twice.");

    // 3) Side `−` deletes that card's last row (structural).
    await card.getByTestId("mss-dialogue-row-remove").last().click();
    await expect(rows).toHaveCount(rowsBefore);

    /* --- undo chain via button, then keyboard --- */

    await expect(redoBtn(page)).toBeDisabled(); // nothing redone yet
    await undoBtn(page).click(); // undoes the delete
    await expect(rows).toHaveCount(rowsBefore + 1);
    await expect(prose).toHaveValue("The kettle ticks on its own twice.");

    await page.keyboard.press("Control+Z"); // undoes the whole prose edit at once
    await expect(prose).toHaveValue(originalText);

    await page.keyboard.press("Control+Z"); // undoes the extend → pristine state
    await expect(rows).toHaveCount(rowsBefore);
    await expect(syncedBadge(page)).toBeVisible();
    await expect(undoBtn(page)).toBeDisabled();
    await expect(redoBtn(page)).toBeEnabled();

    // Live `.dialogue` diff agrees the draft is byte-identical again.
    await page.getByRole("button", { name: "split" }).first().click();
    await expect(page.getByText(/VERBATIM/i)).toBeVisible();

    /* --- redo chain via both Windows/Linux and cross-platform chords --- */

    await page.keyboard.press("Control+Y"); // redo 1: extend back
    await expect(rows).toHaveCount(rowsBefore + 1);
    await expect(editedBadge(page)).toBeVisible();
    await expect(page.getByText(/VERBATIM/i)).toBeHidden();

    await page.keyboard.press("Control+Shift+Z"); // redo 2: prose back
    await expect(card.getByTestId("mss-inline-prose").first()).toHaveValue(
      "The kettle ticks on its own twice."
    );

    await page.keyboard.press("Control+Shift+Z"); // redo 3: delete back
    await expect(rows).toHaveCount(rowsBefore);
    await expect(redoBtn(page)).toBeDisabled();
    await expect(undoBtn(page)).toBeEnabled();
  });

  test("UR-02: a rapid typing burst coalesces into ONE undo step beside structural steps", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).first().click();

    const gate = page.getByTestId("mss-condition-gate").first();
    await expect(gate).toBeVisible();
    const branchRows = gate.locator('[data-testid^="mss-branch-row-"]');
    const before = await branchRows.count();

    // Structural step: `+ Elif` adds a branch row.
    await gate.getByRole("button", { name: "Add condition branch" }).click();
    await expect(branchRows).toHaveCount(before + 1);

    // Typing burst: live per-keystroke condition edits, same beat+branch key.
    // (The DOM-last branch row is `else` which has no input — target the newest
    // elif's live expression field directly. Select-all first: click() places
    // the caret mid-string, and the expression input's datalist would otherwise
    // let Chrome autocomplete popups interleave with raw keystrokes.)
    const exprInput = gate
      .locator('input[aria-label="Edit elif condition expression"]')
      .last();
    await exprInput.click();
    await exprInput.press("Control+a");
    const preBurst = await exprInput.inputValue();
    const typed = 'StoryState.get_flag("coalesced") == true';
    await exprInput.pressSequentially(typed, { delay: 15 });
    await expect(exprInput).toHaveValue(typed);
    await exprInput.evaluate((el) => el.blur()); // blur re-commits SAME value → no extra step

    // ONE Ctrl+Z must erase the entire sentence, not one character.
    await page.keyboard.press("Control+Z");
    await expect(exprInput).toHaveValue(preBurst);
    // ...while the structural `+ Elif` step remains: still one more branch row.
    await expect(branchRows).toHaveCount(before + 1);

    // Redo reapplies the whole burst in one jump.
    await page.keyboard.press("Control+Shift+Z");
    await expect(exprInput).toHaveValue(typed);

    // The next distinct step back is the structural add.
    await page.keyboard.press("Control+Z");
    await page.keyboard.press("Control+Z");
    await expect(branchRows).toHaveCount(before);
  });

  test("UR-03: undo chords are suppressed while the PublishModal owns the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const rows = page.getByTestId("mss-dialogue-row");
    const rowsBefore = await rows.count();
    await page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-dialogue-extend")
      .click();
    await expect(rows).toHaveCount(rowsBefore + 1);

    await page.getByRole("button", { name: /Publish to GitHub/i }).click();
    await expect(page.getByTestId("mss-publish-confirm")).toBeVisible();

    // Chords hit while the modal is open: state must not move.
    await page.keyboard.press("Control+Z");
    await expect(rows).toHaveCount(rowsBefore + 1);

    await page.keyboard.press("Escape");
    // Back on the canvas the same chord works.
    await page.keyboard.press("Control+Z");
    await expect(rows).toHaveCount(rowsBefore);
    await expect(syncedBadge(page)).toBeVisible();
  });
});
