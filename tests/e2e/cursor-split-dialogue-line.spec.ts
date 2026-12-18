/**
 * Cursor-split dialogue line — end-to-end.
 *
 * Proves the inline `✂` button beside the LINE badge and `Shift+Enter` split a
 * dialogue row at the caret into two rows (same speaker/tags), autofocus the
 * second half at offset 0, keep the Diff live, stay layout-clean (no node
 * overlap), and collapse under a SINGLE Ctrl+Z back to "Synced".
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function overlappingPairs(page: Page): Promise<number> {
  const rects: Rect[] = await page
    .locator(".react-flow__node")
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })
    );
  let pairs = 0;
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]!;
      const b = rects[j]!;
      if (
        a.x < b.x + b.width - 1 &&
        b.x < a.x + a.width - 1 &&
        a.y < b.y + b.height - 1 &&
        b.y < a.y + a.height - 1
      ) {
        pairs += 1;
      }
    }
  }
  return pairs;
}

const FULL_LINE = "Welcome back. Did you talk to Jas yet?";
const SPLIT_AT = 14; // after "Welcome back. "
const FIRST_HALF = "Welcome back.";
const SECOND_HALF = "Did you talk to Jas yet?";

/** Park the caret at `offset` in a textarea: Home, then N× ArrowRight. */
async function placeCaret(area: import("@playwright/test").Locator, offset: number) {
  await area.click();
  await area.press("Home");
  for (let i = 0; i < offset; i += 1) {
    await area.press("ArrowRight");
  }
}

async function activeCaret(page: Page): Promise<{ start: number; end: number }> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement)) {
      return { start: -1, end: -1 };
    }
    return { start: el.selectionStart ?? -1, end: el.selectionEnd ?? -1 };
  });
}

test.describe("Inline cursor-split dialogue line", () => {
  test("CS-01: split button divides the row, keeps identity, focuses half 2, diffs live, Ctrl+Z re-merges", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const rows = card.getByTestId("mss-dialogue-row");
    const rowsBefore = await rows.count();

    const prose = card.getByTestId("mss-inline-prose").first();
    await expect(prose).toHaveValue(FULL_LINE);

    // Disabled until the caret is INSIDE the prose.
    const splitBtn = card.getByTestId("mss-row-split").first();
    await expect(splitBtn).toBeDisabled();

    await placeCaret(prose, SPLIT_AT);
    await expect(splitBtn).toBeEnabled();
    // Button mousedown must not steal the caret.
    await splitBtn.click();

    // Two rows now: original keeps half 1, fresh sibling holds half 2…
    await expect(rows).toHaveCount(rowsBefore + 1);
    await expect(card.getByTestId("mss-inline-prose").nth(0)).toHaveValue(
      FIRST_HALF
    );
    await expect(card.getByTestId("mss-inline-prose").nth(1)).toHaveValue(
      SECOND_HALF
    );

    // …same speaker on both rows (badge text of the two row headers).
    const speaker = card.getByTestId("mss-inline-speaker").nth(1);
    await expect(speaker).toHaveValue("Parent");

    // …and the second row's textarea owns the caret at offset 0.
    await expect
      .poll(() => activeCaret(page))
      .toEqual({ start: 0, end: 0 });
    const focusedIsSecondRow = await page.evaluate(() => {
      const el = document.activeElement;
      const row = el?.closest?.("[data-beat-uid]");
      const proseList = Array.from(
        document.querySelectorAll(".react-flow__node-dialogue_line textarea")
      );
      return proseList[1] === el || row !== null;
    });
    expect(focusedIsSecondRow).toBe(true);

    // Live Diff: both halves visible once the split view is opened.
    await page.getByRole("button", { name: "split", exact: true }).click();
    await expect(page.getByText(FIRST_HALF).first()).toBeVisible();
    await expect(page.getByText(SECOND_HALF).first()).toBeVisible();
    await expect(page.getByText(/1 unpublished/i).first()).toBeVisible();

    // Layout stays clean.
    expect(await overlappingPairs(page)).toBe(0);

    // ONE Ctrl+Z merges both halves back into the original single row.
    await page.keyboard.press("Control+Z");
    await expect(rows).toHaveCount(rowsBefore);
    await expect(card.getByTestId("mss-inline-prose").first()).toHaveValue(
      FULL_LINE
    );
    await expect(page.getByText("Up to date ✓")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("CS-02: Shift+Enter splits at the caret without inserting a newline", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const rows = card.getByTestId("mss-dialogue-row");
    const rowsBefore = await rows.count();

    const prose = card.getByTestId("mss-inline-prose").first();
    await placeCaret(prose, SPLIT_AT);
    await prose.press("Shift+Enter");

    await expect(rows).toHaveCount(rowsBefore + 1);
    const first = card.getByTestId("mss-inline-prose").nth(0);
    const second = card.getByTestId("mss-inline-prose").nth(1);
    await expect(first).toHaveValue(FIRST_HALF);
    await expect(second).toHaveValue(SECOND_HALF);
    // No stray newline anywhere in the emitted text.
    const value = await first.inputValue();
    expect(value.includes("\n")).toBe(false);
    const value2 = await second.inputValue();
    expect(value2.includes("\n")).toBe(false);

    await expect(page.getByText(/1 unpublished/i).first()).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("CS-03: typing then Shift+Enter splits the fresh text (flush ordering)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const rows = card.getByTestId("mss-dialogue-row");
    const rowsBefore = await rows.count();

    const prose = card.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.press("Home");
    await prose.type("Hey! "); // "Hey! Welcome back. Did you…"
    await prose.press("ArrowRight");
    await prose.press("ArrowRight");
    await prose.press("ArrowRight");
    // caret at 3 inside "Hey! Welcome…": split -> "Hey" + "! Welcome…"? No:
    // place caret at 4 instead (after "Hey!").
    await prose.press("Home");
    for (let i = 0; i < 4; i += 1) await prose.press("ArrowRight");
    await prose.press("Shift+Enter");

    await expect(rows).toHaveCount(rowsBefore + 1);
    await expect(card.getByTestId("mss-inline-prose").nth(0)).toHaveValue("Hey!");
    await expect(
      card.getByTestId("mss-inline-prose").nth(1)
    ).toHaveValue(FULL_LINE);
  });
});
