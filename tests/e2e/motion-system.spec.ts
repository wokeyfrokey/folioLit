/**
 * Motion system regression suite.
 *
 * Covers the GPU-accelerated UI motion layer:
 *  - the app boots under `<LazyMotion features={domAnimation} strict>` and
 *    `<MotionConfig reducedMotion="user">` with zero console / page errors;
 *  - Table-of-contents teleport drives the one-shot `mss-arrival-ring` cue
 *    while the canvas stays overlap-free;
 *  - core authoring interactions (quick-insert popover, bottom `+`, `−` remove,
 *    socket drag preview + hot socket beacon) work identically under default
 *    motion and `prefers-reduced-motion: reduce`.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
}

function trackErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function nodeRects(page: Page): Promise<Rect[]> {
  return page.locator(".react-flow__node").evaluateAll((nodes) =>
    nodes.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })
  );
}

function overlapCount(rects: Rect[]): number {
  let hits = 0;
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
        hits += 1;
      }
    }
  }
  return hits;
}

test.describe("UI motion system", () => {
  test("MOTION-01: boots under strict LazyMotion with zero console/page errors and ambient CSS cues", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByTestId("mss-zoom-fit").click();

    // Extending a line turns on the Publish dirty dot and its CSS pulse.
    const card = page.locator(".react-flow__node-dialogue_line").first();
    await card.getByTestId("mss-dialogue-extend").click();
    const dot = page.getByTestId("mss-dirty-dot");
    await expect(dot).toBeVisible();
    const dotAnimation = await dot.evaluate(
      (el) => getComputedStyle(el).animationName
    );
    expect(dotAnimation).toContain("mss-dirty-pulse");

    // Every ambient / tactile CSS keyframe lives in the stylesheet.
    const keyframes = await page.evaluate(() => {
      const names = new Set<string>();
      for (const sheet of Array.from(document.styleSheets)) {
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of Array.from(rules)) {
          if (rule instanceof CSSKeyframesRule) {
            names.add(rule.name);
          }
        }
      }
      return Array.from(names);
    });
    for (const name of [
      "mss-arrival-ring",
      "mss-socket-beacon",
      "mss-edge-flow",
      "mss-dirty-pulse",
    ]) {
      expect(keyframes).toContain(name);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("MOTION-02: TOC teleport applies the arrival ring with zero node overlaps", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Expand + rearrange so every nested lane is measured for overlaps too.
    await page.getByRole("button", { name: /Expand All/i }).click();
    await page.getByTestId("mss-rearranger").click();
    await expect
      .poll(
        async () => {
          const a = await page.locator(".react-flow__node").first().boundingBox();
          await page.waitForTimeout(120);
          const b = await page.locator(".react-flow__node").first().boundingBox();
          return !!a && !!b && a.x === b.x && a.y === b.y;
        },
        { timeout: 6000 }
      )
      .toBe(true);

    const toc = page.getByTestId("mss-toc");
    await expect(toc).toBeVisible();
    const target = toc.getByTestId("mss-toc-entry").last();
    await target.click();

    const ringed = page
      .locator(".react-flow__node")
      .filter({ has: page.locator(".mss-arrival-ring") })
      .first();
    await expect(ringed).toBeVisible();
    await expect(ringed.locator(".ring-indigo-500")).toBeVisible();

    const animationName = await ringed
      .locator(".mss-arrival-ring")
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(animationName).toContain("mss-arrival-ring");

    const rects = await nodeRects(page);
    expect(rects.length).toBeGreaterThan(10);
    expect(overlapCount(rects)).toBe(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("MOTION-04: Undo/Redo rings the affected beat card", async ({ page }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const card = page.locator(".react-flow__node-dialogue_line").first();
    await card.getByTestId("mss-dialogue-extend").click();
    await expect(page.getByTestId("mss-undo")).toBeEnabled();
    // Let the previous transient ring (if any) and mount settle.
    await page.waitForTimeout(120);

    await page.getByTestId("mss-undo").click();
    const ringed = page
      .locator(".react-flow__node")
      .filter({ has: page.locator(".mss-arrival-ring") })
      .first();
    await expect(ringed).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  for (const mode of [
    { label: "default motion", reducedMotion: "no-preference" as const },
    { label: "reduced motion", reducedMotion: "reduce" as const },
  ]) {
    test(`MOTION-03 (${mode.label}): core authoring interactions stay functional`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ reducedMotion: mode.reducedMotion });
      await enterSandbox(page);
      await page.getByTestId("mss-zoom-fit").click();

      const card = page.locator(".react-flow__node-dialogue_line").first();
      const rows = card.getByTestId("mss-dialogue-row");
      const rowsBefore = await rows.count();
      expect(rowsBefore).toBeGreaterThan(0);

      // ---- Unified NodeQuickCreateMenu popover opens and closes ----
      const plus = card.getByTitle("Quick Insert Next Beat");
      await plus.click();
      const menu = page.getByTestId("mss-quick-create-menu");
      await expect(menu).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);

      // ---- Bottom `+` appends a row via AnimatePresence ----
      await card.getByTestId("mss-dialogue-extend").click();
      await expect(rows).toHaveCount(rowsBefore + 1);
      const dot = page.getByTestId("mss-dirty-dot");
      await expect(dot).toBeVisible();
      const dotAnimation = await dot.evaluate(
        (el) => getComputedStyle(el).animationName
      );
      if (mode.reducedMotion === "reduce") {
        expect(dotAnimation).toBe("none");
      } else {
        expect(dotAnimation).toContain("mss-dirty-pulse");
      }

      // ---- Row `−` removes the last row ----
      await rows.last().getByTestId("mss-dialogue-row-remove").click();
      await expect(rows).toHaveCount(rowsBefore);

      // ---- Socket drag preview, hot socket beacon, clean cancel ----
      const edges = page.locator(".react-flow__edge");
      const edgeCount = await edges.count();
      const hub = page
        .locator(".react-flow__node")
        .filter({ has: page.locator('input[value="Offer the token."]') });
      await expect(hub).toHaveCount(1);
      const option0 = hub.locator('[data-handleid="option-0"]');
      const grab = (await option0.boundingBox())!;
      const grabX = grab.x + grab.width / 2;
      const grabY = grab.y + grab.height / 2;

      const drop = await page.evaluate(
        ({ x, y }) => {
          for (let r = 140; r < 900; r += 40) {
            for (let a = 0; a < 360; a += 30) {
              const px = Math.round(x + Math.cos((a * Math.PI) / 180) * r);
              const py = Math.round(y + Math.sin((a * Math.PI) / 180) * r);
              if (px < 8 || py < 8 || px > innerWidth - 8 || py > innerHeight - 8) {
                continue;
              }
              if (document.elementFromPoint(px, py)?.classList.contains("react-flow__pane")) {
                return { px, py };
              }
            }
          }
          return { px: x + 200, py: y + 200 };
        },
        { x: grabX, y: grabY }
      );

      await page.mouse.move(grabX, grabY);
      await page.mouse.down();
      await page.mouse.move(drop.px, drop.py, { steps: 12 });
      await expect(page.locator(".react-flow__connection")).toBeVisible();

      // Hover a compatible landing socket: beacon glows while the wire is live.
      const stayQuiet = page.locator(
        '.react-flow__node:has([data-section-title="stay_quiet"])'
      );
      const landing = (await stayQuiet.locator(".react-flow__handle").first().boundingBox())!;
      await page.mouse.move(
        landing.x + landing.width / 2,
        landing.y + landing.height / 2,
        { steps: 10 }
      );
      await expect(
        page.locator(".react-flow__handle.mss-socket-hot").first()
      ).toBeVisible();

      // Back to empty pane and release: clean cancel, nothing rewired.
      await page.mouse.move(drop.px, drop.py, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator(".react-flow__connection")).toHaveCount(0);
      await expect(
        page.locator(".react-flow__handle.mss-socket-hot")
      ).toHaveCount(0);
      await expect(edges).toHaveCount(edgeCount);
      await expect(hub.getByText("⇒ give_token")).toBeVisible();

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }
});
