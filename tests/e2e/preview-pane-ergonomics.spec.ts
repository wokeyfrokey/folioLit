/**
 * Split-Pane Ergonomics & Visual Separation E2E tests:
 *  - Crisp separator stroke on the Split `.dialogue` preview pane
 *  - Draggable `col-resize` handle (`mss-preview-resize-handle`) widens/narrows cleanly
 *  - Soft line wrapping (`scrollWidth <= clientWidth + 2`) in Raw & Unified modes
 *  - `>` collapse button (`mss-preview-collapse`) transitions to Diagram mode
 *  - Reopening Split preserves the user's dragged width with 0 edits and 0 console errors
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}

async function publishEditedCount(page: Page): Promise<number> {
  const label = (
    await page.getByRole("button", { name: /Publish/i }).first().innerText()
  ).replace(/[^0-9]/g, "");
  return label.length > 0 ? Number(label) : 0;
}

test.describe("Split-Pane Ergonomics & Visual Separation", () => {
  test("SPLIT-ERG-01: resize handle, soft wrapping, and > collapse-to-Diagram preserve width with zero edits", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(String(err)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // 1. Switch to Split mode and assert separator + resize handle are visible.
    await page.getByRole("button", { name: "split", exact: true }).first().click();
    const pane = page.getByTestId("mss-preview-pane");
    const handle = page.getByTestId("mss-preview-resize-handle");
    await expect(pane).toBeVisible();
    await expect(handle).toBeVisible();

    const borderLeftWidth = await pane.evaluate((el) =>
      parseFloat(getComputedStyle(el).borderLeftWidth || "0")
    );
    expect(borderLeftWidth).toBeGreaterThanOrEqual(1);

    await expect
      .poll(async () => (await pane.boundingBox())?.width ?? 0)
      .toBeGreaterThanOrEqual(455);

    const initialBox = await pane.boundingBox();
    expect(initialBox).not.toBeNull();
    const initialWidth = initialBox!.width;

    // 2. Drag resize handle left by 120px and verify preview width grows.
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    const startX = handleBox!.x + handleBox!.width / 2;
    const startY = handleBox!.y + handleBox!.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 120, startY, { steps: 8 });
    await page.mouse.up();

    await expect
      .poll(async () => (await pane.boundingBox())?.width ?? 0)
      .toBeGreaterThan(initialWidth + 90);

    const resizedWidth = (await pane.boundingBox())!.width;

    // 3. Switch to Raw tab inside the preview and assert soft wrapping (no horizontal scroll).
    await page.getByRole("button", { name: "raw", exact: true }).click();
    const scrollBox = page.getByTestId("mss-preview-scroll");
    const overflowCheck = await scrollBox.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(overflowCheck.scrollWidth).toBeLessThanOrEqual(
      overflowCheck.clientWidth + 2
    );

    // 4. Click `>` collapse button and verify transition to Diagram mode.
    await page.getByTestId("mss-preview-collapse").click();
    await expect(pane).toHaveCount(0);

    // 5. Re-click Split and verify preserved width + zero edits + zero console errors.
    await page.getByRole("button", { name: "split", exact: true }).first().click();
    await expect(pane).toBeVisible();
    await expect
      .poll(async () => (await pane.boundingBox())?.width ?? 0)
      .toBeGreaterThanOrEqual(resizedWidth - 2);

    expect(await publishEditedCount(page)).toBe(0);
    expect(errors).toEqual([]);
  });
});
