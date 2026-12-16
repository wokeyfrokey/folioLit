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

test.describe("Change Notification Toast Stack & Cross-File Teleport (#11)", () => {
  test("TOAST-01: Creating a node shows mss-change-toast with Line badge and clicking teleports back across files", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Create a new beat via + Quick Insert
    await page.getByRole("button", { name: "Quick Insert Next Beat" }).first().click();
    await page.getByTestId("mss-quick-create-option-dialogue_line").click();

    const toast = page.getByTestId("mss-change-toast").first();
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/Added Dialogue Line/i);
    await expect(toast.getByTestId("mss-toast-goto-line")).toBeVisible();

    // Switch to another script in the sidebar (if available) or create a new script
    await page.getByRole("button", { name: "+ Script" }).click();
    // The root "+ Script" button names files `Script_N.dialogue`
    // (FolderSidebar line ~188); only folder-scoped "+" uses `NewScript_`.
    await expect(page.getByText(/Script_\d+\.dialogue|NewScript_/i).first()).toBeVisible();

    // Click the toast body to teleport back to Intro.dialogue and spotlight the node
    await toast.click();
    await expect(page.locator(".mss-arrival-ring").first()).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("TOAST-02: Clicking Line L<N> · Debug opens Split/Debug view and highlights the target line", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByRole("button", { name: "Quick Insert Next Beat" }).first().click();
    await page.getByTestId("mss-quick-create-option-dialogue_line").click();

    const gotoBtn = page.getByTestId("mss-toast-goto-line").first();
    await expect(gotoBtn).toBeVisible();
    await gotoBtn.click();

    // Debug/Split pane should open and highlight the target line
    await expect(page.locator('[data-highlighted="true"]').first()).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
  });

  test("TOAST-03: Deleting a node shows Undo toast and clicking mss-toast-undo restores Synced state", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await expect(page.getByText(/main · Synced ✓/)).toBeVisible();
    const cond = page.getByTestId("mss-condition-gate").first();
    await cond.getByTestId("mss-delete-node").click();

    const undoBtn = page.getByTestId("mss-toast-undo").first();
    await expect(undoBtn).toBeVisible();
    await expect(page.getByText(/main · 1 edited/)).toBeVisible();

    await undoBtn.click();
    await expect(page.getByTestId("mss-condition-gate").first()).toBeVisible();
    await expect(page.getByText(/main · Synced ✓/)).toBeVisible();
  });
});
