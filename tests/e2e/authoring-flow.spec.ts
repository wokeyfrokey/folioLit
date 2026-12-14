import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rendered geometry of every node card, in viewport pixels. */
async function nodeRects(page: Page): Promise<Rect[]> {
  return page
    .locator(".react-flow__node")
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })
    );
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    b.x < a.x + a.width - 1 &&
    a.y < b.y + b.height - 1 &&
    b.y < a.y + a.height - 1
  );
}

async function viewportTransform(page: Page): Promise<string> {
  return (await page.locator(".react-flow__viewport").getAttribute("style")) ?? "";
}

test.describe("Studio authoring flow: spawn, inline edit, layout, contents", () => {
  test("SPAWN-01: + Script spawns a visible, connected start -> beat -> END chain", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByRole("button", { name: /^\+ Script$/ }).click();

    await expect(page.getByTestId("mss-section-header")).toBeVisible();
    const beat = page.getByTestId("mss-beat-card");
    const end = page.getByTestId("mss-end-terminal");
    await expect(beat).toHaveCount(1);
    await expect(end).toHaveCount(1);

    // The START badge marks the entry lane so the writer sees where play begins.
    await expect(page.getByTestId("mss-start-badge")).toBeVisible();

    // Every spawned card is on screen once the auto-fit settles, not parked
    // off-canvas while the camera is still moving.
    const window = { x: 0, y: 0, width: 1440, height: 900 };
    let rects: Rect[] = [];
    await expect
      .poll(
        async () => {
          rects = await nodeRects(page);
          return rects.length === 3 && rects.every((r) => intersects(r, window));
        },
        { timeout: 4000 }
      )
      .toBe(true);
    expect(rects).toHaveLength(3);

    // Three cards, two wires, zero overlap.
    await expect(page.locator(".react-flow__edge")).toHaveCount(2);
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        expect(intersects(rects[i]!, rects[j]!)).toBe(false);
      }
    }

    // Auto-fit lands readable: zoom inside the 0.65–1.0 contract band.
    const transform = await viewportTransform(page);
    const scale = Number(/scale\(([\d.]+)\)/.exec(transform)?.[1] ?? "0");
    expect(scale).toBeGreaterThanOrEqual(0.65 - 0.01);
    expect(scale).toBeLessThanOrEqual(1.02);
  });

  test("INLINE-01: typing prose in a block updates the live local draft", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByRole("button", { name: /^\+ Script$/ }).click();

    const prose = page.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill("The kettle ticks on its own.");
    await prose.press("Enter");

    await expect(prose).toHaveValue("The kettle ticks on its own.");

    // Split view: the compiled draft (right pane) re-emits without any push.
    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(
      page.getByText("Narrator: The kettle ticks on its own.", { exact: false }).first()
    ).toBeVisible();
    // Nothing was published: the workspace is still local-only.
    await expect(page.getByText("Sandbox Mode (Local Only)")).toBeVisible();
  });

  test("INLINE-02: speaker + expression edits round-trip into the draft", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByRole("button", { name: /^\+ Script$/ }).click();

    const speaker = page.getByTestId("mss-inline-speaker").first();
    await speaker.click();
    await speaker.fill("Mirae");
    await speaker.blur();
    await expect(speaker).toHaveValue("Mirae");

    const expression = page.getByTestId("mss-inline-expression").first();
    await expression.click();
    await expression.fill("Quiet");
    await expression.press("Enter");
    await expect(expression).toHaveText("#Quiet");

    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(
      page.getByText("Mirae: New scene. [#Quiet]", { exact: false }).first()
    ).toBeVisible();
  });

  test("INLINE-03: keys typed inside a block never reach canvas hotkeys", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByRole("button", { name: /^\+ Script$/ }).click();

    const before = await page.locator(".react-flow__node").count();
    const prose = page.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill("Hello");

    // Backspace/Delete are React Flow's node-removal keys; V and H are the tool
    // switches. Inside a card they must behave like plain text editing.
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.keyboard.press("v");
    await page.keyboard.press("h");

    await expect(prose).toHaveValue("Hellvh");
    expect(await page.locator(".react-flow__node").count()).toBe(before);

    // Escape abandons the draft instead of writing it to the AST.
    await prose.press("Escape");
    await expect(prose).toHaveValue("New scene.");
  });

  test("EXTEND-01: bottom + stacks real rows, diff shows them, side − removes one", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByRole("button", { name: /^\+ Script$/ }).click();

    const card = page.getByTestId("mss-beat-card").first();
    await expect(card.getByTestId("mss-dialogue-row")).toHaveCount(1);

    // Bottom `+` twice: one grouped card, three stacked rows, two dividers.
    await card.getByTestId("mss-dialogue-extend").click();
    await card.getByTestId("mss-dialogue-extend").click();
    await expect(card.getByTestId("mss-dialogue-row")).toHaveCount(3);
    await expect(card.getByTestId("mss-dialogue-divider")).toHaveCount(2);

    // Auto-focus landed in the newest row; type into the appended rows.
    const appended = card.getByTestId("mss-inline-prose");
    await appended.nth(1).fill("Second appended line.");
    await appended.nth(1).press("Enter");
    await appended.nth(2).fill("Third appended line.");
    await appended.nth(2).press("Enter");

    // Live local draft: both appended rows emit as their own `Speaker:` lines.
    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(page.getByText("Narrator: Second appended line.").first()).toBeVisible();
    await expect(page.getByText("Narrator: Third appended line.").first()).toBeVisible();
    // The baseline line is untouched.
    await expect(page.getByText("Narrator: New scene.").first()).toBeVisible();

    // Remove the middle row via its side −. Rows collapse to two, its text
    // leaves the draft, the survivor rows and the END wire stay intact.
    const removeButtons = card.getByTestId("mss-dialogue-row-remove");
    await expect(removeButtons).toHaveCount(3);
    await removeButtons.nth(1).click();
    await expect(card.getByTestId("mss-dialogue-row")).toHaveCount(2);
    await expect(page.getByText("Second appended line.")).toHaveCount(0);
    await expect(page.getByText("Third appended line.").first()).toBeVisible();
    await expect(page.getByTestId("mss-end-terminal")).toBeVisible();
  });

  test("LAYOUT-01: the sandbox tree renders with zero card overlap", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Expand everything so nested option/branch lanes are measured too.
    await page.getByRole("button", { name: /Expand All/i }).click();
    await page.getByTestId("mss-tidy-layout").click();

    const rects = await nodeRects(page);
    expect(rects.length).toBeGreaterThan(10);
    const collisions: Array<[number, number]> = [];
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        if (intersects(rects[i]!, rects[j]!)) {
          collisions.push([i, j]);
        }
      }
    }
    expect(collisions).toEqual([]);
  });

  test("TOC-01: the contents panel lists beats and teleports the camera", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const toc = page.getByTestId("mss-toc");
    await expect(toc).toBeVisible();
    await expect(toc.getByTestId("mss-toc-section").first()).toContainText("~ start");

    // Scrollable: the list body is capped and overflow-scrolls.
    const scroller = toc.locator("div").nth(1);
    const metrics = await scroller.evaluate((el) => ({
      maxHeight: Number.parseInt(getComputedStyle(el).maxHeight || "0", 10),
      scrollable: el.scrollHeight > el.clientHeight,
    }));
    expect(metrics.maxHeight).toBeGreaterThan(0);
    expect(metrics.scrollable).toBe(true);

    const before = await viewportTransform(page);
    const target = toc.getByTestId("mss-toc-entry").last();
    await target.click();

    await expect
      .poll(() => viewportTransform(page), { timeout: 3000 })
      .not.toBe(before);

    // The teleported card is briefly ringed so the eye catches it.
    await expect(
      page.locator(".react-flow__node").filter({ has: page.locator(".ring-indigo-500") }).first()
    ).toBeVisible();
  });

  test("TOC-02: a freshly spawned script is listed immediately", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByRole("button", { name: /^\+ Script$/ }).click();

    const toc = page.getByTestId("mss-toc");
    await expect(toc.getByTestId("mss-toc-section")).toHaveCount(1);
    const entries = toc.getByTestId("mss-toc-entry");
    await expect(entries).toHaveCount(2);
    await expect(entries.first()).toContainText("Narrator: New scene.");
    await expect(entries.nth(1)).toContainText("END");
  });
});
