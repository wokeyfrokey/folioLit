/**
 * Tactile Socket Hitboxes & Micro-Vibration E2E Suite (#9 & #14).
 *
 * Verifies:
 *  - Every node connector handle exposes a >= 30px × 30px interactive hitbox
 *    owned directly by React Flow's `<Handle>` (`data-testid="mss-socket-handle"`).
 *  - Off-center hover (10px away from the visual dot, inside the 32px zone)
 *    scales up the inner dot (> 1.2x rest size), and off-center drag connects
 *    to another node's off-center input hitbox with zero accidental card drag.
 *  - Active wire drags put compatible targets into their magnetic beacon state
 *    (`.mss-socket-hot`) while dimming incompatible sockets (`opacity < 0.5`).
 *  - Protruding perimeter controls (`+ next line`, `+`, `−`, `✂`, `×`) never
 *    overlap any `mss-socket-handle` bounding box.
 *  - Works identically under default motion and `reducedMotion: "reduce"`,
 *    with 0 overlapping node pairs and 0 console/page errors.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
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

function rectsOverlap(a: Rect, b: Rect, tolerance = 0.5): boolean {
  return (
    a.x < b.x + b.width - tolerance &&
    b.x < a.x + a.width - tolerance &&
    a.y < b.y + b.height - tolerance &&
    b.y < a.y + a.height - tolerance
  );
}

async function overlappingPairs(page: Page): Promise<number> {  const rects: Rect[] = await page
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
      if (rectsOverlap(rects[i]!, rects[j]!, 1)) {
        pairs += 1;
      }
    }
  }
  return pairs;
}

/** Wait until node geometry stops moving (pan/zoom/scroll glide finished). */
async function waitSettled(page: Page) {
  await expect
    .poll(
      async () => {
        const probe = page.locator(".react-flow__node").first();
        const a = await probe.boundingBox();
        await page.waitForTimeout(120);
        const b = await probe.boundingBox();
        return (
          !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
        );
      },
      { timeout: 5000 }
    )
    .toBe(true);
}

test.describe("Tactile Socket Hitboxes & Micro-Vibration", () => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`TSH-01 (${reducedMotion}): 32px hitbox, off-center hover/grab connect, magnetic beacons, and zero control overlap`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 900 });
      await enterSandbox(page);

      // Reset zoom to 100% so CSS pixel dimensions match screen pixel dimensions.
      await page.getByTestId("mss-zoom-readout").click();
      await expect(page.getByTestId("mss-zoom-readout")).toHaveText("100%");

      // 1. Measure mss-socket-handle bounding boxes (>= 30px x 30px).
      const handles = page.getByTestId("mss-socket-handle");
      const handleCount = await handles.count();
      expect(handleCount).toBeGreaterThan(4);

      for (let i = 0; i < Math.min(handleCount, 12); i += 1) {
        const box = await handles.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(30);
        expect(box!.height).toBeGreaterThanOrEqual(30);
      }

      // 2. Audit protruding/perimeter controls vs socket hitboxes on visible nodes.
      const overlaps = await page.evaluate(() => {
        const hits: string[] = [];
        const nodes = document.querySelectorAll(".react-flow__node");
        for (const node of Array.from(nodes)) {
          const sockets = Array.from(
            node.querySelectorAll('[data-testid="mss-socket-handle"]')
          ).map((el) => el.getBoundingClientRect());
          const controls = Array.from(
            node.querySelectorAll(
              '[data-testid="mss-dialogue-extend"], [aria-label="Quick Insert Next Beat"], [data-testid="mss-dialogue-row-remove"], [data-testid="mss-row-split"], [data-testid="mss-delete-node"], [data-testid="mss-delete-option"]'
            )
          ).map((el) => ({
            label:
              el.getAttribute("data-testid") ||
              el.getAttribute("aria-label") ||
              "control",
            rect: el.getBoundingClientRect(),
          }));

          for (const s of sockets) {
            for (const c of controls) {
              if (
                s.x < c.rect.x + c.rect.width - 0.5 &&
                c.rect.x < s.x + s.width - 0.5 &&
                s.y < c.rect.y + c.rect.height - 0.5 &&
                c.rect.y < s.y + s.height - 0.5
              ) {
                hits.push(`${node.className.split(" ").find((k) => k.startsWith("react-flow__node-")) ?? "node"}:${c.label}`);
              }
            }
          }
        }
        return hits;
      });
      expect(overlaps).toEqual([]);

      // 3. Teleport to courtyard via TOC so hub & stay_quiet are centered in the viewport.
      await page
        .getByTestId("mss-toc-entry")
        .filter({ hasText: /courtyard/i })
        .click();
      await page.waitForTimeout(600);
      // Settle the pan/zoom animation: on loaded machines 600ms can end mid
      // glide, making every captured handle coordinate stale.
      await waitSettled(page);

      const hub = page
        .locator(".react-flow__node")
        .filter({ has: page.locator('input[value="Offer the token."]') });
      await expect(hub).toHaveCount(1);
      const hubTransformBefore = await hub.evaluate(
        (el) => (el as HTMLElement).style.transform
      );

      const option0 = hub.locator('[data-handleid="option-0"]');
      const option0Dot = option0.getByTestId("mss-socket-dot");
      const restDotBox = (await option0Dot.boundingBox())!;
      const option0Box = (await option0.boundingBox())!;

      // Hover 10px off-center (still inside the 32px hitbox, outside the 10px rest dot).
      const offCenterX = option0Box.x + option0Box.width / 2 - 10;
      const offCenterY = option0Box.y + option0Box.height / 2;
      await page.mouse.move(offCenterX, offCenterY);
      await expect(option0).toHaveAttribute("data-socket-state", "hover");

      // Inner dot scales up > 1.2x rest size.
      await expect
        .poll(async () => {
          const hoveredBox = await option0Dot.boundingBox();
          return hoveredBox ? hoveredBox.width / restDotBox.width : 0;
        })
        .toBeGreaterThan(1.2);

      // Target node for rewiring: stay_quiet section header's left input socket.
      const stayQuiet = page.locator(
        '.react-flow__node:has([data-section-title="stay_quiet"])'
      );
      await stayQuiet.scrollIntoViewIfNeeded();
      await waitSettled(page);
      const targetHandle = stayQuiet
        .locator('[data-testid="mss-socket-handle"][data-handlepos="left"]')
        .first();
      const targetBox = (await targetHandle.boundingBox())!;

      // Grab from off-center point and drag toward target.
      await page.mouse.down();
      await page.mouse.move(
        option0Box.x + option0Box.width / 2 + 40,
        option0Box.y + option0Box.height / 2 + 40,
        { steps: 8 }
      );
      await expect(page.locator(".react-flow__connection")).toBeVisible();

      // 4. Magnetic target feedback test: compatible target enters beacon state,
      // while incompatible sockets (e.g. another source socket on the hub) dim.
      await expect(targetHandle).toHaveAttribute(
        "data-socket-state",
        "target-beacon"
      );
      await expect(targetHandle).toHaveClass(/mss-socket-hot/);

      const option1 = hub.locator('[data-handleid="option-1"]');
      await expect(option1).toHaveAttribute("data-socket-state", "dimmed");
      await expect
        .poll(async () =>
          option1
            .getByTestId("mss-socket-dot")
            .evaluate((el) => parseFloat(getComputedStyle(el).opacity))
        )
        .toBeLessThan(0.5);

      // Drop onto off-center point of target input hitbox (10px off-center).
      const targetOffX = targetBox.x + targetBox.width / 2 - 10;
      const targetOffY = targetBox.y + targetBox.height / 2 - 10;
      await page.mouse.move(targetOffX, targetOffY, { steps: 10 });
      await page.mouse.up();

      // Connection created (option-0 now jumps to stay_quiet) and source card did NOT move.
      await expect(hub.getByText("⇒ stay_quiet")).toBeVisible();
      const hubTransformAfter = await hub.evaluate(
        (el) => (el as HTMLElement).style.transform
      );
      expect(hubTransformAfter).toBe(hubTransformBefore);

      expect(await overlappingPairs(page)).toBe(0);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }
});
