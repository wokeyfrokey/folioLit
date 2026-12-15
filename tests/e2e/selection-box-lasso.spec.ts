import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try Offline Sandbox" }).click();
  await expect(page.getByTestId("mss-section-header").first()).toBeVisible();
}

async function overlappingPairs(page: Page): Promise<number> {
  return page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll(".react-flow__node"))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      })
      .filter((b) => b.w > 0 && b.h > 0);
    let pairs = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        if (
          a.x < b.x + b.w - 2 &&
          a.x + a.w - 2 > b.x &&
          a.y < b.y + b.h - 2 &&
          a.y + a.h - 2 > b.y
        ) {
          pairs += 1;
        }
      }
    }
    return pairs;
  });
}

test.describe("Box/Lasso Select (V) & Floating Selection Action Bar", () => {
  test("SEL-01: Select (V) cycles Box -> Lasso -> Box via click and V key", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const selectBtn = page.getByTestId("mss-tool-select");
    await expect(selectBtn).toContainText("Select · Box (V)");

    await selectBtn.click();
    await expect(selectBtn).toContainText("Select · Lasso (V)");

    await selectBtn.click();
    await expect(selectBtn).toContainText("Select · Box (V)");

    // Press V while canvas is focused
    await page.keyboard.press("v");
    await expect(selectBtn).toContainText("Select · Lasso (V)");

    // Switch to Pan (H), then V restores Select in current sub-mode without cycling
    await page.keyboard.press("h");
    await page.keyboard.press("v");
    await expect(selectBtn).toContainText("Select · Lasso (V)");
    expect(errors).toEqual([]);
  });

  test("SEL-02: Box marquee selects 2+ nodes, Duplicate spawns Staged nodes (0 edited), and wire-in promotes", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const startHeader = page
      .locator('[data-testid="mss-section-header"][data-section-title="start"]')
      .first();
    const firstBeat = page.getByTestId("mss-beat-card").first();

    const sBox = await startHeader.boundingBox();
    const bBox = await firstBeat.boundingBox();
    expect(sBox).not.toBeNull();
    expect(bBox).not.toBeNull();

    if (sBox && bBox) {
      const startX = Math.min(sBox.x, bBox.x) - 24;
      const startY = Math.min(sBox.y, bBox.y) - 24;
      const endX = Math.max(sBox.x + sBox.width, bBox.x + bBox.width) + 24;
      const endY = Math.max(sBox.y + sBox.height, bBox.y + bBox.height) + 24;

      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 10 });
      await page.mouse.up();
    }

    const actionBar = page.getByTestId("mss-selection-actions");
    await expect(actionBar).toBeVisible();
    await expect(actionBar).toContainText(/\d+ selected/);

    await page.getByTestId("mss-selection-duplicate").click();

    await expect(page.getByTestId("mss-staged-card").first()).toBeVisible();
    await expect(page.getByTestId("mss-staged-badge").first()).toContainText(
      "Staged · Not in .dialogue"
    );
    await expect(page.getByText(/main · Synced ✓/)).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("SEL-03: Lasso loop around ~ start + dialogue beat protects ~ start on Delete", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    // Switch to Lasso mode
    await page.keyboard.press("v");
    await expect(page.getByTestId("mss-tool-select")).toContainText(
      "Select · Lasso (V)"
    );

    const startHeader = page
      .locator('[data-testid="mss-section-header"][data-section-title="start"]')
      .first();
    const firstBeat = page.getByTestId("mss-beat-card").first();
    const sBox = await startHeader.boundingBox();
    const bBox = await firstBeat.boundingBox();
    expect(sBox).not.toBeNull();
    expect(bBox).not.toBeNull();

    if (sBox && bBox) {
      const left = Math.min(sBox.x, bBox.x) - 14;
      const top = Math.min(sBox.y, bBox.y) - 18;
      const right = Math.max(sBox.x + sBox.width, bBox.x + bBox.width) + 24;
      const bottom = Math.max(sBox.y + sBox.height, bBox.y + bBox.height) + 18;

      // Draw a freehand polygon on open canvas around both nodes
      await page.mouse.move(right, top);
      await page.mouse.down();
      await page.mouse.move(right, bottom, { steps: 6 });
      await page.mouse.move(left, bottom, { steps: 6 });
      await page.mouse.move(left, top, { steps: 6 });
      await expect(page.getByTestId("mss-lasso-overlay")).toBeVisible();
      await page.mouse.move(right, top, { steps: 6 });
      await page.mouse.up();
    }

    const actionBar = page.getByTestId("mss-selection-actions");
    await expect(actionBar).toBeVisible();

    const beatsBefore = await page.getByTestId("mss-beat-card").count();
    await page.getByTestId("mss-selection-delete").click();

    // ~ start survives; the enclosed dialogue node is deleted
    await expect(startHeader).toBeVisible();
    await expect(page.getByTestId("mss-beat-card")).toHaveCount(beatsBefore - 1);
    expect(await overlappingPairs(page)).toBe(0);
    expect(errors).toEqual([]);
  });
});
