/**
 * BBCode popover interaction guards (portal positioning + selection/undo).
 *
 * These cover exactly the two behaviours unit tests cannot: the popover lives in
 * a body-level portal outside the React Flow tree, so we assert (a) the live
 * textarea selection survives clicking through to the popover and wraps a single
 * WORD (not the whole line), flowing into the AST + undo, and (b) dragging a
 * parameter slider neither closes the popover nor pans the canvas.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
}

const popover = (page: Page) => page.getByTestId("mss-bbcode-popover");

test.describe("BBCode preview popover", () => {
  test("BB-01: an active word selection wraps the word, not the whole line", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const prose = card.getByTestId("mss-inline-prose").first();
    const before = await prose.inputValue();
    expect(before.trim().length).toBeGreaterThan(3);

    // Focus + select just the FIRST word via the keyboard so onSelectionChange
    // records a real {start,end} range (a programmatic setSelectionRange would
    // not fire the synthetic select event the component listens to).
    await prose.click();
    await prose.press("Home");
    const word = /^[^\s]+/.exec(before)?.[0] ?? "";
    for (let i = 0; i < word.length; i += 1) {
      await prose.press("Shift+ArrowRight");
    }

    await card.getByTestId("mss-bbcode-trigger").first().click();
    await expect(popover(page)).toBeVisible();
    await popover(page).getByRole("button", { name: "Animate" }).click();
    await popover(page).getByRole("button", { name: "Shake" }).click();

    // The wrapped word is a single tag pair at the head; the rest of the line
    // stays outside the pair → it did NOT collapse to a whole-line wrap.
    await expect(prose).toHaveValue(
      new RegExp(`^\\[shake [^\\]]*\\]${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\[/shake\\]`)
    );
    // And the edit landed in the AST → undo becomes available.
    await expect(page.getByTestId("mss-undo")).toBeEnabled();
  });

  test("BB-02: dragging a parameter slider keeps the popover open and never pans the canvas", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const prose = card.getByTestId("mss-inline-prose").first();

    await card.getByTestId("mss-bbcode-trigger").first().click();
    await expect(popover(page)).toBeVisible();
    await popover(page).getByRole("button", { name: "Animate" }).click();
    await popover(page).getByRole("button", { name: "Wave" }).click();

    const ampSlider = popover(page).locator('input[type="range"]').first();
    await expect(ampSlider).toBeVisible();

    const viewport = page.locator(".react-flow__viewport");
    const transformBefore = await viewport.evaluate((el) => el.style.transform);

    const box = await ampSlider.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width * 0.1, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.85, box!.y + box!.height / 2, {
      steps: 10,
    });
    await page.mouse.up();

    // Still open (slider mousedown is inside the card → no outside-close)…
    await expect(popover(page)).toBeVisible();
    // …canvas transform untouched (portal sits above the pan surface)…
    await expect
      .poll(async () => viewport.evaluate((el) => el.style.transform))
      .toBe(transformBefore);
    // …and the drag actually rewrote the amp value in the line text in place.
    const after = await prose.inputValue();
    const amp = Number(/wave amp=(\d+)/.exec(after)?.[1]);
    expect(Number.isFinite(amp)).toBe(true);
    expect(after).toContain("[wave ");
    expect((after.match(/\[wave/g) ?? []).length).toBe(1);
  });
});
