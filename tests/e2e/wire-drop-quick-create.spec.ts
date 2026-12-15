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

async function findEmptyPanePoint(page: Page, x: number, y: number) {
  return page.evaluate(
    ({ sx, sy }) => {
      for (let r = 140; r < 900; r += 40) {
        for (let a = 0; a < 360; a += 30) {
          const px = Math.round(sx + Math.cos((a * Math.PI) / 180) * r);
          const py = Math.round(sy + Math.sin((a * Math.PI) / 180) * r);
          if (px < 20 || py < 80 || px > innerWidth - 20 || py > innerHeight - 80) {
            continue;
          }
          if (document.elementFromPoint(px, py)?.classList.contains("react-flow__pane")) {
            return { px, py };
          }
        }
      }
      return { px: Math.min(innerWidth - 60, sx + 180), py: Math.min(innerHeight - 60, sy + 160) };
    },
    { sx: x, sy: y }
  );
}

async function dragSocketToEmptySpace(
  page: Page,
  socket: ReturnType<Page["locator"]>
) {
  await socket.scrollIntoViewIfNeeded();
  const box = (await socket.boundingBox())!;
  const grabX = box.x + box.width / 2;
  const grabY = box.y + box.height / 2;
  const drop = await findEmptyPanePoint(page, grabX, grabY);

  await page.mouse.move(grabX, grabY);
  await page.mouse.down();
  await page.mouse.move(drop.px, drop.py, { steps: 12 });
  await expect(page.locator(".react-flow__connection")).toBeVisible();
  await page.mouse.up();
  return drop;
}

test.describe("Unified Node Quick-Create & Empty-Space Wire Drop", () => {
  test("QD-01: ChoiceHub wire drop opens NodeQuickCreateMenu and Escape cancels with 0 edits", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const hub = page
      .locator(".react-flow__node")
      .filter({ has: page.locator('input[value="Offer the token."]') });
    await expect(hub).toHaveCount(1);

    const option0 = hub.locator('[data-handleid="option-0"]');
    await dragSocketToEmptySpace(page, option0);

    const menu = page.getByTestId("mss-quick-create-menu");
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute("data-origin", "wire_drop");
    await expect(page.getByTestId("mss-quick-create-context")).toContainText(
      "Offer the token."
    );

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.getByText(/1 edited/i)).toHaveCount(0);
  });

  test("QD-02: ChoiceHub wire drop inserts Dialogue Line into that option and updates live .dialogue Split/Diff", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const hub = page
      .locator(".react-flow__node")
      .filter({ has: page.locator('input[value="Offer the token."]') });
    const option0 = hub.locator('[data-handleid="option-0"]');
    await dragSocketToEmptySpace(page, option0);

    await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
    await page.getByTestId("mss-quick-create-option-dialogue_line").click();
    await expect(page.getByTestId("mss-quick-create-menu")).toHaveCount(0);

    // Open Split view and verify the indented dialogue line inside the option
    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(page.getByText(/New line\.\.\./).first()).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
  });

  test("QD-03: Condition if/else wire drop inserts End/Dialogue into that branch with clean indentation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // First spawn a Condition Gate via + on a DialogueLine so we have if + else sockets
    const plusBtn = page.getByRole("button", { name: "Quick Insert Next Beat" }).first();
    await plusBtn.click();
    await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
    await page.getByTestId("mss-quick-create-option-condition").click();

    const gate = page.getByTestId("mss-condition-gate").first();
    await expect(gate).toBeVisible();

    // Drag wire from branch-0 (if) onto empty space and create End (=> END)
    const branch0 = gate.locator('[data-handleid="branch-0"]');
    await dragSocketToEmptySpace(page, branch0);
    await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
    await expect(page.getByTestId("mss-quick-create-context")).toContainText("if");
    await page.getByTestId("mss-quick-create-option-end_terminal").click();

    // Drag wire from branch-1 (else) onto empty space and create Dialogue Line
    const branch1 = gate.locator('[data-handleid="branch-1"]');
    await dragSocketToEmptySpace(page, branch1);
    await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
    await expect(page.getByTestId("mss-quick-create-context")).toContainText("else");
    await page.getByTestId("mss-quick-create-option-dialogue_line").click();

    // Verify in Split view
    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(page.getByText(/New line\.\.\./).first()).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
  });

  test("QD-04: + Quick-Insert button opens the same unified NodeQuickCreateMenu and keeps 0 overlaps", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const plusBtn = page.getByRole("button", { name: "Quick Insert Next Beat" }).first();
    await plusBtn.click();

    const menu = page.getByTestId("mss-quick-create-menu");
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute("data-origin", "plus_button");

    // Filter via search input and press Enter to insert Comment
    const search = page.getByTestId("mss-quick-create-search");
    await expect(search).toBeFocused();
    await search.fill("Comment");
    await page.keyboard.press("Enter");

    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId("mss-inline-comment").first()).toBeVisible();
    expect(await overlappingPairs(page)).toBe(0);
  });
});
