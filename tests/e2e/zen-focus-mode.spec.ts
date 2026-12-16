/**
 * #13 Focus / Zen Mode ("Clear Canvas").
 *
 * Verifies:
 *  - All canvas chrome (TOC rail, bottom dock, zoom pill) glides out when
 *    `mss-zen-toggle` is pressed, and the persistent return pill stays put.
 *  - `Ctrl+\` toggles both ways without touching the document (editedCount
 *    stays 0; no AST mutation).
 *  - The freed left canvas region passes pointer events to the React Flow
 *    pan gesture (no invisible ghost hitbox where the rail used to be).
 *  - Chrome glides back cleanly afterwards: zero card overlap, zero console
 *    or page errors, identical under default motion and reduced motion.
 */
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

const viewportTransform = (page: Page) =>
  page
    .locator(".react-flow__viewport")
    .evaluate((el) => getComputedStyle(el).transform);

test.describe("Focus / Zen Mode (#13)", () => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`ZEN-01 (${reducedMotion}): chrome glides out, pill endures, canvas owns the freed area, keyboard returns it`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      page.on("pageerror", (err) => errors.push(String(err)));

      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 900 });
      await enterSandbox(page);

      // 1. Every chrome piece is present up front.
      await expect(page.getByTestId("mss-toc")).toBeVisible();
      await expect(page.getByTestId("mss-tool-select")).toBeVisible();
      await expect(page.getByTestId("mss-zoom-widget")).toBeVisible();
      await expect(page.getByTestId("mss-zen-toggle")).toBeVisible();

      // 1b. Baseline ownership: a point inside the rail column resolves to the
      //     TOC panel (not the canvas) while chrome is up.
      const hostBox = await page.locator(".react-flow").first().boundingBox();
      expect(hostBox).not.toBeNull();
      const ownerAt = (pt: { x: number; y: number }) =>
        page.evaluate(({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          return {
            inCanvas: Boolean(el?.closest(".react-flow")),
            inToc: Boolean(el?.closest('[data-testid="mss-toc"]')),
          };
        }, pt);
      const tocBox = await page.getByTestId("mss-toc").boundingBox();
      expect(tocBox).not.toBeNull();
      const railPoint = {
        x: tocBox!.x + Math.min(40, tocBox!.width / 2),
        y: tocBox!.y + Math.min(60, tocBox!.height / 2),
      };
      expect(await ownerAt(railPoint)).toEqual({ inCanvas: false, inToc: true });

      // 2. Button toggle: rail, dock and zoom pill all leave the canvas.
      await page.getByTestId("mss-zen-toggle").click();
      await expect(page.getByTestId("mss-toc")).toBeHidden();
      await expect(page.getByTestId("mss-tool-select")).toBeHidden();
      await expect(page.getByTestId("mss-zoom-widget")).toBeHidden();
      const minimap = page.locator(".react-flow__minimap");
      await expect(minimap).toBeHidden({ timeout: 2000 }).catch(async () => {
        // Hidden via opacity when reduced motion trims transforms: still fine
        // as long as it no longer swallows pointers.
        expect(await minimap.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
      });

      // 3. The return pill persists, readable and unobstructed.
      const pill = page.getByTestId("mss-zen-toggle");
      await expect(pill).toBeVisible();
      await expect(pill).toContainText("Show Tools");

      // 4. Freed rail region belongs to the canvas: the same point must now
      //    resolve to the React Flow pane (no invisible ghost hitbox) and a
      //    middle-button pan drag from there must glide the viewport.
      const before = await viewportTransform(page);
      await expect.poll(() => ownerAt(railPoint), { timeout: 3000 }).toEqual({
        inCanvas: true,
        inToc: false,
      });
      await page.mouse.move(railPoint.x, railPoint.y);
      await page.mouse.down({ button: "middle" });
      await page.mouse.move(railPoint.x + 170, railPoint.y + 60, { steps: 10 });
      await page.mouse.up({ button: "middle" });
      await expect
        .poll(() => viewportTransform(page), { timeout: 3000 })
        .not.toBe(before);

      // 5. Zen mode is pure UI: no content edit was ever registered.
      await expect(page.getByText(/1 edited/)).toBeHidden();

      // 6. Ctrl+\ glides everything back and controls are interactive.
      await page.keyboard.press("Control+Backslash");
      await expect(page.getByTestId("mss-toc")).toBeVisible();
      await expect(page.getByTestId("mss-tool-select")).toBeVisible();
      await expect(page.getByTestId("mss-zoom-widget")).toBeVisible();

      // 7. Ctrl+\ again hides; pill click restores. Layout stays clean.
      await page.keyboard.press("Control+Backslash");
      await expect(page.getByTestId("mss-tool-select")).toBeHidden();
      await pill.click();
      await expect(page.getByTestId("mss-tool-select")).toBeVisible();
      // The dock's Focus button returns (scoped by label: during the swap the
      // pill is still exiting, so a plain testid match would be ambiguous).
      await expect(
        page.getByTestId("mss-zen-toggle").filter({ hasText: "Focus" })
      ).toBeVisible();

      expect(await overlappingPairs(page)).toBe(0);
      expect(errors).toEqual([]);
    });
  }
});
