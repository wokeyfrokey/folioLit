import { expect, test, type Page } from "@playwright/test";

/**
 * Edge visual clarity: arrowheads, traceable jump wires, opaque pills, and
 * labels that never sit on top of a beat card.
 */
async function openDiagram(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try Offline Sandbox" }).click();
  await page.getByRole("button", { name: "diagram" }).click();
  // fitView mounts below the 0.45 pill threshold; reset to 100% so edge
  // pills render. Geometry assertions below are zoom-independent.
  await page.getByTestId("mss-zoom-readout").click();
  await expect(page.getByTestId("mss-edge-pill").first()).toBeVisible();
}

test.describe("Edge visual clarity", () => {
  test("EDGE-01: every wire carries a direction arrowhead", async ({ page }) => {
    await openDiagram(page);
    const paths = page.locator(".react-flow__edge-path");
    await expect(paths.first()).toBeVisible();
    const count = await paths.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await expect(paths.nth(i)).toHaveAttribute(
        "marker-end",
        "url(#mss-edge-arrow)"
      );
    }
  });

  test("EDGE-02: jump wires read distinctly (portal tone + dashes) vs primary flow", async ({
    page,
  }) => {
    await openDiagram(page);
    const stats = await page.evaluate(() => {
      const out: Array<{ stroke: string; dash: string }> = [];
      for (const p of Array.from(
        document.querySelectorAll<SVGPathElement>(".react-flow__edge-path")
      )) {
        const cs = getComputedStyle(p);
        out.push({ stroke: cs.stroke, dash: cs.strokeDasharray });
      }
      return out;
    });
    const dashed = stats.filter((s) => s.dash && s.dash !== "none");
    const solid = stats.filter((s) => !s.dash || s.dash === "none");
    expect(dashed.length).toBeGreaterThan(0); // the => jumps
    expect(solid.length).toBeGreaterThan(0); // primary flow
    // Jump tone must differ from the plain hairline tone (visible hierarchy).
    const jumpColors = new Set(dashed.map((s) => s.stroke));
    const flowColors = new Set(solid.map((s) => s.stroke));
    for (const c of jumpColors) expect(flowColors.has(c)).toBe(false);
  });

  test("EDGE-03: pill surfaces are opaque so the wire never bleeds through text", async ({
    page,
  }) => {
    await openDiagram(page);
    const pills = page.getByTestId("mss-edge-pill");
    await expect(pills.first()).toBeVisible();
    const n = await pills.count();
    expect(n).toBeGreaterThan(0);
    const bgs = await pills.evaluateAll((els) =>
      els.map(
        (el) =>
          `${el.getAttribute("data-pill-kind")}:${getComputedStyle(el).backgroundColor}`
      )
    );
    for (const bg of bgs) {
      // rgb(...) or rgba(..., 1) → opaque.
      expect(bg).not.toMatch(/rgba\(.*,\s*0?\.\d+\)/);
    }
  });

  test("EDGE-04: jump labels float in clear gutter, never on top of a card", async ({
    page,
  }) => {
    await openDiagram(page);
    const overlaps = await page.evaluate(() => {
      const boxes = Array.from(
        document.querySelectorAll<HTMLElement>(".react-flow__node")
      ).map((el) => el.getBoundingClientRect());
      let hits = 0;
      for (const pill of Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-testid="mss-edge-pill"][data-pill-kind="JUMP"]'
        )
      )) {
        const r = pill.getBoundingClientRect();
        if (
          boxes.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
        ) {
          hits += 1;
        }
      }
      return { hits, total: document.querySelectorAll('[data-pill-kind="JUMP"]').length };
    });
    expect(overlaps.total).toBeGreaterThan(0);
    expect(overlaps.hits).toBe(0);
  });
});
