/**
 * BBCode popover interaction guards (portal positioning + selection/undo +
 * tag-visibility).
 *
 * These cover exactly what unit tests cannot: the popover lives in a body-level
 * portal outside the React Flow tree, so we assert (a) the live textarea
 * selection survives clicking through to the popover and wraps a single WORD
 * (not the whole line), flowing into the AST + undo, (b) dragging a parameter
 * slider neither closes the popover nor pans the canvas, (c) a highlight made
 * INSIDE the preview box drives the wrap, (d) re-clicking a pill toggles off
 * instead of stacking, and (e) the Eye button cycles raw → rendered live
 * preview → stripped clean text on the card, all read-only, without ever
 * mutating the raw script.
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

  test("BB-03: highlighting a word INSIDE the preview box wraps only that word", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const prose = card.getByTestId("mss-inline-prose").first();
    const before = await prose.inputValue();
    const word = /^[^\s]+/.exec(before.trim())?.[0] ?? "";
    expect(word.length).toBeGreaterThan(2);
    // No textarea selection on purpose: a whole-line wrap would put [/b] at the
    // very end, so this proves the PREVIEW highlight is what drove the range.

    await card.getByTestId("mss-bbcode-trigger").first().click();
    await expect(popover(page)).toBeVisible();
    const preview = popover(page).getByTestId("mss-bbcode-preview");
    await expect(preview).toBeVisible();

    // Place a real DOM range over the first word inside the rendered preview and
    // fire the mouseup the popover listens to; its onMouseUp handler maps the
    // selection's data-rs stamp back to raw offsets.
    await preview.evaluate((box, w) => {
      const span = box.querySelector("span[data-rs]");
      const node = span?.firstChild;
      if (!node || node.nodeType !== 3 || !span) {
        throw new Error("preview text span not found");
      }
      const text = node.textContent ?? "";
      const idx = text.indexOf(w);
      if (idx < 0) {
        throw new Error(`word "${w}" not in preview text "${text}"`);
      }
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, idx + w.length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      box.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }, word);

    // Style tab is default; click Bold.
    await popover(page).getByRole("button", { name: "B", exact: true }).click();

    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await expect(prose).toHaveValue(
      new RegExp(`^\\[b\\]${esc}\\[/b\\]\\s`)
    );
    // Sanity: it did NOT wrap the entire line.
    expect(await prose.inputValue()).not.toBe(`[b]${before}[/b]`);
  });

  test("BB-04: clicking Bold twice toggles off instead of stacking [b][b]", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const prose = card.getByTestId("mss-inline-prose").first();
    const before = await prose.inputValue();

    await card.getByTestId("mss-bbcode-trigger").first().click();
    await expect(popover(page)).toBeVisible();
    const boldBtn = popover(page).getByRole("button", { name: "B", exact: true });

    // First click wraps (empty caret → whole line).
    await boldBtn.click();
    await expect(prose).toHaveValue(`[b]${before}[/b]`);
    // Second click unwraps (selection now sits inside the pair) → back to start.
    await boldBtn.click();
    await expect(prose).toHaveValue(before);
    expect(await prose.inputValue()).not.toContain("[b][b]");
  });

  test("BB-05: the Eye button cycles raw → rendered → stripped and back without touching the script", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    const prose = card.getByTestId("mss-inline-prose").first();
    const before = await prose.inputValue();
    // Gutter stays clean: no Eye button while the line has no BBCode.
    await expect(card.getByTestId("mss-bbcode-eye")).toHaveCount(0);

    // Give the line real BBCode first (whole-line bold via the popover).
    await card.getByTestId("mss-bbcode-trigger").first().click();
    await expect(popover(page)).toBeVisible();
    await popover(page).getByRole("button", { name: "B", exact: true }).click();
    await expect(prose).toHaveValue(`[b]${before}[/b]`);
    await page.keyboard.press("Escape");
    await expect(popover(page)).toHaveCount(0);

    // No Eye button existed before BBCode was applied; now it must.
    const eye = card.getByTestId("mss-bbcode-eye").first();
    await expect(eye).toBeVisible();
    await expect(eye).toHaveAttribute("data-view", "raw");

    // 1st click: raw -> RENDERED live preview. Read-only styled segments: the
    // [b] is actually applied (bold), brackets are visually gone, and the raw
    // textarea is unmounted so nothing can commit stripped text by accident.
    await eye.click();
    const previewView = card.getByTestId("mss-bbcode-rendered-prose").first();
    await expect(previewView).toBeVisible();
    await expect(previewView).toHaveText(before);
    expect((await previewView.textContent()) ?? "").not.toContain("[b]");
    await expect(previewView.locator("span").first()).toHaveCSS(
      "font-weight",
      "700"
    );
    await expect(prose).toHaveCount(0);
    // The sparkles indicator dot keeps signaling BBCode while previewing.
    await expect(card.getByTestId("mss-bbcode-active-dot").first()).toBeVisible();

    // 2nd click: rendered -> STRIPPED naked text.
    await eye.click();
    await expect(previewView).toHaveCount(0);
    const hiddenView = card.getByTestId("mss-bbcode-hidden-prose").first();
    await expect(hiddenView).toBeVisible();
    await expect(hiddenView).toHaveText(before);
    expect((await hiddenView.textContent()) ?? "").not.toContain("[b]");
    // 3rd click cycles back: stripped -> raw with the tags fully intact.
    await eye.click();
    await expect(prose).toHaveValue(`[b]${before}[/b]`);
    // Views created no document edit: undo still sits at the single bold wrap.
    await expect(page.getByTestId("mss-undo")).toBeEnabled();

    // Guardrail: clicking a preview (not the Eye) drops straight back to the
    // raw textarea, auto-focused, so writers never edit a projection.
    await eye.click();
    await previewView.click();
    await expect(prose).toHaveValue(`[b]${before}[/b]`);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid")))
      .toBe("mss-inline-prose");

    // The revealed textarea is live & raw: typing edits the RAW string (tags
    // stay in the text). Escape cancels the draft (useCommitOnLeave) without
    // touching the AST, proving the hidden view never corrupted the script.
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" !");
    await expect(prose).toHaveValue(`[b]${before}[/b] !`);
    await page.keyboard.press("Escape");
    await expect(prose).toHaveValue(`[b]${before}[/b]`);

    // Re-hide then reveal with the keyboard (Enter) — same raw text back.
    await eye.click(); // raw -> rendered
    await eye.click(); // rendered -> stripped
    await expect(hiddenView).toBeVisible();
    await hiddenView.press("Enter");
    await expect(prose).toHaveValue(`[b]${before}[/b]`);
  });
});
