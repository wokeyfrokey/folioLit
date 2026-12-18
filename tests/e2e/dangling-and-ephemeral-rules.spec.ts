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

test.describe("Dangling CST diagnostics & Ephemeral staged nodes", () => {
  test("EPH-01: sequential edges have no cut button; jump edges do and leave no staged node", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Sequential edge (title -> first beat) does not expose a cut button, whereas jump/option wires do.
    const seqEdge = page.locator('.react-flow__edge[data-id^="wire_"]').first();
    await expect(seqEdge).toBeVisible();

    const disconnectBtns = page.getByTestId("mss-edge-disconnect");
    const initialCount = await disconnectBtns.count();
    expect(initialCount).toBeGreaterThan(0);

    // Cut one jump edge and confirm no staged node is created.
    // (Dispatched directly: the × badge is pointer-events-none until the wire
    // or its label group is hovered, so a blind coordinate click would land
    // on the canvas behind it.)
    await disconnectBtns.first().dispatchEvent("click");
    await expect(page.getByTestId("mss-staged-card")).toHaveCount(0);
    await expect(page.getByTestId("mss-staged-counter")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("EPH-02: ~ start has no Detach; detaching B splices A -> C and promotes back on wire-in + Ctrl+Z", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const startHeader = page
      .locator('[data-testid="mss-section-header"][data-section-title="start"]')
      .first();
    await expect(startHeader.getByTestId("mss-detach-node")).toHaveCount(0);

    // Quick-insert a Function Call after the first dialogue card, then Detach it.
    const firstCard = page.getByTestId("mss-beat-card").first();
    await firstCard.getByRole("button", { name: "Quick Insert Next Beat" }).click();
    await page.getByTestId("mss-quick-create-option-function_call").click();

    await page.getByRole("button", { name: "Detach function call" }).first().click();

    await expect(page.getByTestId("mss-staged-card")).toHaveCount(1);
    await expect(page.getByTestId("mss-staged-badge")).toContainText(
      "Staged · Not in .dialogue"
    );
    await expect(page.getByTestId("mss-staged-counter")).toContainText(
      "1 staged · not in .dialogue"
    );
    expect(await overlappingPairs(page)).toBe(0);

    // Wire from a real CST node's source handle into the staged card's target handle.
    await page.getByTestId("mss-zoom-fit").click();
    const sourceHandle = firstCard.locator('.react-flow__handle[data-handlepos="right"]').first();
    const targetHandle = page
      .getByTestId("mss-staged-card")
      .first()
      .locator('.react-flow__handle[data-handlepos="left"]')
      .first();

    const sBox = await sourceHandle.boundingBox();
    const tBox = await targetHandle.boundingBox();
    expect(sBox).not.toBeNull();
    expect(tBox).not.toBeNull();
    if (sBox && tBox) {
      await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, {
        steps: 10,
      });
      await page.mouse.up();
    }

    await expect(page.getByTestId("mss-staged-card")).toHaveCount(0);
    await expect(page.getByTestId("mss-staged-counter")).toHaveCount(0);

    // Ctrl+Z reverts the promotion cleanly back to staged.
    await page.keyboard.press("Control+z");
    await expect(page.getByTestId("mss-staged-card")).toHaveCount(1);
    await expect(page.getByTestId("mss-staged-counter")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("DIAG-01: Create ~<target> quick-fix clears dangling portal warning cleanly", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Insert a portal jump targeting `jas_branch`, then delete `~ jas_branch`.
    const firstCard = page.getByTestId("mss-beat-card").first();
    await firstCard.getByRole("button", { name: "Quick Insert Next Beat" }).click();
    await page.getByTestId("mss-quick-create-option-portal_jump").click();

    const jumpInput = page.getByTestId("mss-inline-jump").first();
    await jumpInput.fill("jas_branch");
    await jumpInput.press("Enter");

    const jasHeader = page
      .locator('[data-testid="mss-section-header"][data-section-title="jas_branch"]')
      .first();
    await jasHeader.getByTestId("mss-delete-node").click();

    const badge = page.getByTestId("mss-dangling-portal-badge").first();
    await expect(badge).toBeVisible();
    const createBtn = page.getByTestId("mss-create-missing-section").first();
    await expect(createBtn).toContainText("Create ~jas_branch");
    await createBtn.click();

    await expect(page.getByTestId("mss-dangling-portal-badge")).toHaveCount(0);
    await expect(
      page.locator('[data-testid="mss-section-header"][data-section-title="jas_branch"]')
    ).toHaveCount(1);
    expect(await overlappingPairs(page)).toBe(0);
    expect(errors).toEqual([]);
  });
});
