import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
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

test.describe("Beat-Card Split & Merge Morphing (#5b)", () => {
  test("SPLIT-MERGE-01: Split Card Here splits a multi-row card, Merge Cards folds them back, and Ctrl+Z undoes cleanly", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // The sandbox intro has no pre-grouped multi-row card (every dialogue
    // block is single-row), so extend the first dialogue card once to get a
    // splittable 2-row card (same recipe as undo-redo.spec).
    const card = page.locator(".react-flow__node-dialogue_line").first();
    await card.getByTestId("mss-dialogue-extend").click();

    const initialCards = await page.getByTestId("mss-beat-card").count();
    const initialRows = await page.getByTestId("mss-dialogue-row").count();

    // A ✂ Split Card Here pill now sits on the divider between the two rows
    const splitBtn = card.getByTestId("mss-split-card-at-row").first();
    await expect(splitBtn).toBeVisible();
    await splitBtn.click();

    // Card count increases by 1 while total dialogue rows remain identical
    await expect(page.getByTestId("mss-beat-card")).toHaveCount(initialCards + 1);
    await expect(page.getByTestId("mss-dialogue-row")).toHaveCount(initialRows);
    expect(await overlappingPairs(page)).toBe(0);

    // Merge Cards pill appears on the sequential edge between the two cards
    const mergeBtn = page.getByTestId("mss-merge-cards").first();
    await expect(mergeBtn).toBeVisible();
    await mergeBtn.click();

    // Cards fold back into the original single multi-row card
    await expect(page.getByTestId("mss-beat-card")).toHaveCount(initialCards);
    await expect(page.getByTestId("mss-dialogue-row")).toHaveCount(initialRows);
    expect(await overlappingPairs(page)).toBe(0);

    // 1-step Undo (Ctrl+Z) reverses the merge cleanly back to 2 cards
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("mss-beat-card")).toHaveCount(initialCards + 1);
    await expect(page.getByTestId("mss-dialogue-row")).toHaveCount(initialRows);
  });
});
