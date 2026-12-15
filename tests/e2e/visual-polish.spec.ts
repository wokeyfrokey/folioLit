/**
 * Visual polish regression suite (branch fix-2-pipeline-visuals-and-ui).
 *
 * Proves the bundled node/layout refinement pass:
 *  - perimeter controls (right quick-insert `+`, bottom `+ next line` pill)
 *    protrude past the card border unclipped and never crowd the row `−`;
 *  - dialogue prose auto-grows instead of scrolling (scrollHeight never
 *    exceeds the visible box), even after typing a wrapped multi-line paragraph;
 *  - the layout engine's estimates keep every beat card disjoint.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
  await page.getByTestId("mss-zoom-fit").click();
}

/** Any ancestor between a control and its card shell that would slice it off. */
const CLIP_SCAN = `(el) => {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (
      ["hidden", "clip"].includes(s.overflowX) ||
      ["hidden", "clip"].includes(s.overflowY)
    ) {
      return p.className?.toString?.().slice(0, 60) ?? "clipping-ancestor";
    }
    if (p.getAttribute?.("data-testid") === "mss-beat-card") break;
  }
  return null;
}`;

test.describe("Whiteboard visual polish", () => {
  test("VP-01: perimeter controls protrude unclipped and + is clear of row −", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    const card = page.getByTestId("mss-beat-card").first();
    await expect(card).toBeVisible();

    const report = await card.evaluate((cardEl, scanSrc) => {
      const scan = eval(scanSrc) as (el: HTMLElement) => string | null;
      const pill = cardEl.querySelector(
        '[data-testid="mss-dialogue-extend"]'
      ) as HTMLElement;
      const plus = cardEl.querySelector(
        'button[aria-label="Quick Insert Next Beat"]'
      ) as HTMLElement;
      const minus = cardEl.querySelector(
        '[data-testid="mss-dialogue-row-remove"]'
      ) as HTMLElement | null;
      // Layout units (offsetTop/offsetHeight vs clientHeight) are immune to the
      // canvas zoom transform — bounding rects at fit-zoom 0.15 are meaningless.
      return {
        pillProtrudes: pill.offsetTop + pill.offsetHeight > cardEl.clientHeight + 4,
        plusProtrudes: plus.offsetLeft + plus.offsetWidth > cardEl.clientWidth + 4,
        pillClipped: scan(pill),
        plusClipped: scan(plus),
        plusMinusGap: minus
          ? Math.abs(
              plus.offsetTop + plus.offsetHeight / 2 -
                (minus.offsetTop + minus.offsetHeight / 2)
            )
          : 999,
        plusInsideVertically:
          plus.offsetTop >= 0 &&
          plus.offsetTop + plus.offsetHeight <= cardEl.clientHeight + 8,
      };
    }, CLIP_SCAN);

    expect(report.pillProtrudes).toBe(true);
    expect(report.plusProtrudes).toBe(true);
    expect(report.pillClipped).toBeNull();
    expect(report.plusClipped).toBeNull();
    expect(report.plusInsideVertically).toBe(true);
    // Add vs delete are now separated by a comfortable margin, not millimeters.
    expect(report.plusMinusGap).toBeGreaterThan(48);
  });

  test("VP-02: prose areas auto-grow — no inner scrollbars at any length", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    const prose = page.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill(
      "The kettle ticks on its own twice, and neither of them looks up from the map spread across the table between the salt cellar and the lamp. Somewhere belowstairs a door answers another door."
    );
    await prose.press("Enter");

    // Every prose area on the canvas: fully grown, zero vertical overflow.
    const overflowCount = await page
      .getByTestId("mss-inline-prose")
      .evaluateAll((els) => {
        return els.filter(
          (el) => el.scrollHeight > el.clientHeight + 2
        ).length;
      });
    expect(overflowCount).toBe(0);

    // The typed paragraph must also survive the AST round-trip visibly.
    await expect(prose).toHaveValue(/^The kettle ticks/);
  });

  test("VP-03: layout estimates keep every beat card disjoint", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    const overlaps = await page.evaluate(() => {
      const found = [
        ...document.querySelectorAll(
          '[data-testid="mss-beat-card"], [data-beat-uid]'
        ),
      ];
      // Collapse rows/sub-elements onto their owning card element first, then
      // dedupe by element IDENTITY — coordinate keys cannot dedupe the two
      // rect objects that describe the same card.
      const cards = [...new Set(
        found.map((el) => (el.closest('[data-testid="mss-beat-card"]') ?? el) as HTMLElement)
      )];
      const rects = cards
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      let hits = 0;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]!;
          const b = rects[j]!;
          const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          // Perimeter controls may touch a neighbour's reserved gutter by a few
          // zoom-rounded pixels; real card-on-card stacking is what matters.
          if (x > 4 && y > 4) hits += 1;
        }
      }
      return hits;
    });
    expect(overlaps).toBe(0);
  });
});
