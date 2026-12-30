/**
 * Interactive Features & Guide page.
 *
 * Verifies the list-style overlay (NOT a scripted tour):
 *  - opens from the TopBar toggle and renders every category section;
 *  - search filters the list;
 *  - a row expands to reveal its detail + copyable `.dialogue` syntax;
 *  - ticking a checkbox increments the in-memory "explored" progress;
 *  - Copy Syntax confirms;
 *  - Escape returns to the canvas;
 *  - browsing never mutates the document (editedCount stays 0) and never breaks
 *    the canvas layout (overlappingPairs stays 0).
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

/** The edited-file count shown in the Push button label, e.g. "↑ Push 0 files to main". */
async function publishEditedCount(page: Page): Promise<number> {
  const label = (await page
    .getByTestId("mss-publish-button")
    .innerText())
    .replace(/[^0-9]/g, "");
  return label.length > 0 ? Number(label) : 0;
}

async function exploredCount(page: Page): Promise<number> {
  const text = await page.getByTestId("mss-features-progress").innerText();
  return Number(/^(\d+)/.exec(text.trim())?.[1] ?? 0);
}

const CATEGORY_IDS = [
  "canvas",
  "authoring",
  "interleaved",
  "safety",
  "inspection",
  "godot",
] as const;

test.describe("Interactive Features & Guide page", () => {
  test("FEAT-GUIDE-01: opens, lists every category, searches, expands, checks off, copies, and closes with zero edits", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(String(err)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const editedBefore = await publishEditedCount(page);
    expect(editedBefore).toBe(0);

    // 1. Open the overlay from the TopBar toggle.
    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByTestId("mss-features-page-toggle").click();
    await expect(page.getByTestId("mss-features-page")).toBeVisible();

    // 2. Every category section renders.
    for (const id of CATEGORY_IDS) {
      await expect(page.getByTestId(`mss-features-section-${id}`)).toBeVisible();
    }
    await expect(page.getByTestId("mss-features-list").first()).toBeVisible();

    // 3. Progress starts at 0 explored.
    expect(await exploredCount(page)).toBe(0);

    // 4. Search narrows the list to the interleaved-comments feature.
    await page.getByTestId("mss-features-search").fill("comment");
    await expect(
      page.getByTestId("mss-feature-row-interleaved-comments")
    ).toBeVisible();
    await expect(
      page.getByTestId("mss-feature-row-zen-focus")
    ).toHaveCount(0);

    // 5. Expand the row to reveal detail + syntax.
    await page.getByTestId("mss-feature-expand-interleaved-comments").click();
    await expect(
      page.getByTestId("mss-feature-detail-interleaved-comments")
    ).toBeVisible();
    await expect(
      page.getByTestId("mss-feature-syntax-interleaved-comments")
    ).toContainText("# remember");

    // 6. Tick the checkbox — explored counter increments by one.
    await page.getByTestId("mss-feature-check-interleaved-comments").check();
    await expect(page.getByTestId("mss-features-progress")).toHaveText(/1 \/ \d+ explored/);
    expect(await exploredCount(page)).toBe(1);

    // 7. Copy the `.dialogue` snippet and confirm the affordance feedback.
    await page.getByTestId("mss-feature-copy-interleaved-comments").click();
    await expect(
      page.getByTestId("mss-feature-copy-interleaved-comments")
    ).toContainText("Copied");

    // 8. Escape returns to the canvas.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-features-page")).toHaveCount(0);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    // 9. Browsing the guide never mutated the document or broke the layout.
    expect(await publishEditedCount(page)).toBe(0);
    expect(await page.getByTestId("mss-dirty-dot").count()).toBe(0);
    expect(await overlappingPairs(page)).toBe(0);

    expect(errors).toEqual([]);
  });

  test("FEAT-GUIDE-02: category chip filters the list and Back to Canvas closes the overlay", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByTestId("mss-features-page-toggle").click();
    await expect(page.getByTestId("mss-features-page")).toBeVisible();

    // Filter to the Godot syntax category only.
    await page.getByTestId("mss-features-chip-godot").click();
    await expect(
      page.getByTestId("mss-features-section-godot")
    ).toBeVisible();
    await expect(
      page.getByTestId("mss-features-section-canvas")
    ).toHaveCount(0);

    // Closing via the explicit button works too.
    await page.getByTestId("mss-features-close").click();
    await expect(page.getByTestId("mss-features-page")).toHaveCount(0);
    expect(await publishEditedCount(page)).toBe(0);
    expect(await overlappingPairs(page)).toBe(0);
  });

  test("FEAT-GUIDE-03: interactive mini-sandboxes work inside expanded rows with zero canvas edits", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByTestId("mss-features-page-toggle").click();
    await expect(page.getByTestId("mss-features-page")).toBeVisible();

    // 1. Select · Box / Lasso: toggle Box <-> Lasso
    await page.getByTestId("mss-feature-expand-select-lasso").click();
    const selToggle = page.getByTestId("mss-sandbox-selection-toggle");
    await expect(selToggle).toHaveText("Mode: Box");
    await selToggle.click();
    await expect(selToggle).toHaveText("Mode: Lasso");

    // 2. Zen Focus Mode: toggle hides mini chrome and shows return pill
    await page.getByTestId("mss-feature-expand-zen-focus").click();
    await expect(page.getByTestId("mss-sandbox-zen-return")).toHaveCount(0);
    await page.getByTestId("mss-sandbox-zen-toggle").click();
    await expect(page.getByTestId("mss-sandbox-zen-return")).toBeVisible();

    // 3. Cursor-Split: trigger split and verify two beats render, then reset
    await page.getByTestId("mss-feature-expand-cursor-split").click();
    await expect(page.getByTestId("mss-sandbox-beat-cursor-split-0")).toBeVisible();
    await expect(page.getByTestId("mss-sandbox-beat-cursor-split-1")).toHaveCount(0);
    await page.getByTestId("mss-sandbox-split-cursor-cursor-split").click();
    await expect(page.getByTestId("mss-sandbox-beat-cursor-split-1")).toBeVisible();

    await page.getByTestId("mss-sandbox-reset-cursor-split").click();
    await expect(page.getByTestId("mss-sandbox-beat-cursor-split-1")).toHaveCount(0);

    // 4. Close and verify zero edits and zero overlapping nodes
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-features-page")).toHaveCount(0);
    expect(await publishEditedCount(page)).toBe(0);
    expect(await overlappingPairs(page)).toBe(0);
  });

  test("FEAT-GUIDE-04: the BBCode sandbox wraps a selected word and clears, with zero canvas edits", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByTestId("mss-features-page-toggle").click();
    await page.getByTestId("mss-feature-expand-bbcode-preview").click();
    const input = page.getByTestId("mss-bbcode-sandbox-input");
    await expect(input).toBeVisible();

    // Select the first word ("The") so the pill wraps the selection, not the line.
    await input.click();
    await input.press("Home");
    for (let i = 0; i < 3; i += 1) await input.press("Shift+ArrowRight");

    await page.getByTestId("mss-bbcode-pill-wave").click();
    await expect(input).toHaveValue(
      /^\[wave amp=50 freq=5 connected=1\]The\[\/wave\] lantern is going out\.$/
    );

    await page.getByTestId("mss-bbcode-pill-clear").click();
    await expect(input).toHaveValue("The lantern is going out.");

    // The guide sandbox is pure local state: it never touches the document.
    await page.keyboard.press("Escape");
    expect(await publishEditedCount(page)).toBe(0);
  });
});
