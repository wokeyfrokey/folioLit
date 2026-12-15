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

test.describe("Scope-aware deletion rules (whiteboard)", () => {
  test("DEL-01: ~ start renders no delete button and middle beat deletion reconnects A -> C", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const startHeader = page
      .locator('[data-testid="mss-section-header"][data-section-title="start"]')
      .first();
    await expect(startHeader).toBeVisible();
    await expect(startHeader.getByTestId("mss-delete-node")).toHaveCount(0);

    const initialFnCount = await page
      .getByRole("button", { name: "Delete function call" })
      .count();

    // Quick-insert a Function Call after a dialogue card and then delete it to verify A -> C splice.
    const firstCard = page.getByTestId("mss-beat-card").first();
    await firstCard.getByRole("button", { name: "Quick Insert Next Beat" }).click();
    await page.getByRole("button", { name: /Game Function Call/i }).click();

    await expect(
      page.getByRole("button", { name: "Delete function call" })
    ).toHaveCount(initialFnCount + 1);

    await page.getByRole("button", { name: "Delete function call" }).first().click();

    await expect(
      page.getByRole("button", { name: "Delete function call" })
    ).toHaveCount(initialFnCount);
    expect(await overlappingPairs(page)).toBe(0);
  });

  test("DEL-02: Deleting Condition with nested beats shows Undo toast and Undo restores to Synced", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await expect(page.getByText(/main · Synced ✓/)).toBeVisible();
    const cond = page.getByTestId("mss-condition-gate").first();
    await expect(cond).toBeVisible();

    await cond.getByTestId("mss-delete-node").click();

    const toast = page.getByTestId("mss-delete-undo-toast");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/Deleted Condition \+ \d+ nested beat/);
    await expect(page.getByText(/main · 1 edited/)).toBeVisible();

    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(toast).toBeHidden();
    await expect(page.getByTestId("mss-condition-gate").first()).toBeVisible();
    await expect(page.getByText(/main · Synced ✓/)).toBeVisible();
  });

  test("DEL-03: Deleting non-start section flags referencing portal with Missing target warning", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Insert a portal jump targeting `jas_branch`, then delete `~ jas_branch`.
    const firstCard = page.getByTestId("mss-beat-card").first();
    await firstCard.getByRole("button", { name: "Quick Insert Next Beat" }).click();
    await page.getByRole("button", { name: /Jump to Section \/ File/i }).click();

    const jumpInput = page.getByTestId("mss-inline-jump").first();
    await expect(jumpInput).toBeVisible();
    await jumpInput.fill("jas_branch");
    await jumpInput.press("Enter");

    const jasHeader = page
      .locator('[data-testid="mss-section-header"][data-section-title="jas_branch"]')
      .first();
    await expect(jasHeader).toBeVisible();
    await jasHeader.getByTestId("mss-delete-node").click();

    await expect(
      page.locator('[data-testid="mss-section-header"][data-section-title="jas_branch"]')
    ).toHaveCount(0);

    const warning = page.getByTestId("mss-dangling-portal-warning").first();
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("Missing target: ~jas_branch");
    expect(await overlappingPairs(page)).toBe(0);
  });
});
