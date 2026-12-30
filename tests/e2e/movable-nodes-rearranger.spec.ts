import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * #7 Movable Nodes + Sugiyama Rearranger.
 * Free-form drags live in ephemeral per-file state (never the CST), and the
 * Rearranger must restore a clean, zero-overlap layered reading order.
 */

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
}

/** Wait until the camera (viewport transform) stops animating. */
async function waitForCameraSettled(page: Page) {
  await expect
    .poll(
      async () => {
        const a = await page
          .locator(".react-flow__viewport")
          .getAttribute("style");
        await page.waitForTimeout(140);
        const b = await page
          .locator(".react-flow__viewport")
          .getAttribute("style");
        return a === b;
      },
      { timeout: 6000 }
    )
    .toBe(true);
}

const nodeOf = (inner: Locator) =>
  inner.locator(
    "xpath=ancestor-or-self::*[contains(@class,'react-flow__node')][1]"
  );

/** Node origin/size in FLOW coordinates (zoom-independent, exact). */
async function flowBox(inner: Locator) {
  return nodeOf(inner).evaluate((node) => {
    const m = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)/.exec(
      (node as HTMLElement).style.transform
    );
    if (!m) throw new Error(`no translate() on ${node.getAttribute("style")}`);
    return {
      id: node.getAttribute("data-id") ?? "",
      x: Number(m[1]),
      y: Number(m[2]),
      width: (node as HTMLElement).offsetWidth,
      height: (node as HTMLElement).offsetHeight,
    };
  });
}

interface FlowBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

async function allFlowBoxes(page: Page): Promise<FlowBox[]> {
  return page
    .locator(".react-flow__node")
    .evaluateAll((els) =>
      els.map((el) => {
        const node = el as HTMLElement;
        const m = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)/.exec(
          node.style.transform
        );
        return {
          id: node.getAttribute("data-id") ?? "",
          x: m ? Number(m[1]) : NaN,
          y: m ? Number(m[2]) : NaN,
          width: node.offsetWidth,
          height: node.offsetHeight,
        };
      })
    );
}

function overlaps(a: FlowBox, b: FlowBox): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    b.x < a.x + a.width - 1 &&
    a.y < b.y + b.height - 1 &&
    b.y < a.y + a.height - 1
  );
}

function overlappingPairs(boxes: FlowBox[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i]!, boxes[j]!)) {
        pairs.push([boxes[i]!.id, boxes[j]!.id]);
      }
    }
  }
  return pairs;
}

/**
 * Grab the card shell along its top edge (inside the outer padding, above the
 * rounded interior) — every interactive surface inside carries `nodrag`, so
 * this is the one grip guaranteed to start a React Flow drag, and it matches
 * how writers grab a card to shuffle it.
 */
async function dragCard(
  page: Page,
  inner: Locator,
  dx: number,
  dy: number
): Promise<void> {
  const box = await nodeOf(inner).boundingBox();
  expect(box).not.toBeNull();
  const startX = Math.round(box!.x + box!.width / 2);
  const startY = Math.round(box!.y + 3);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + Math.round(dx / 2), startY + Math.round(dy / 2), {
    steps: 10,
  });
  await page.mouse.move(startX + dx, startY + dy, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(120);
}

/** First pane pixel (in a ring around a grab point) that is empty canvas. */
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

async function dragSocketToEmptySpace(page: Page, socket: Locator) {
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
}

/** Wait until every card transform settles (no rAF frame moves them). */async function waitForLayoutSettled(page: Page) {
  await expect
    .poll(
      async () => {
        const before = await allFlowBoxes(page);
        await page.waitForTimeout(140);
        const after = await allFlowBoxes(page);
        return (
          before.length === after.length &&
          after.every(
            (b, i) =>
              Math.abs(b.x - before[i]!.x) < 0.5 &&
              Math.abs(b.y - before[i]!.y) < 0.5
          )
        );
      },
      { timeout: 8000 }
    )
    .toBe(true);
}

test.describe("Movable nodes & Sugiyama Rearranger (#7)", () => {
  test("MN-01: dragging a card persists its position across CST edits with a Git-pure diff", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await waitForCameraSettled(page);

    // Fresh sandbox boot is byte-identical to the seeded repo state.
    await expect(page.getByText(/Up to date/)).toBeVisible();

    const beat = page.getByTestId("mss-beat-card").first();
    const screenBefore = await nodeOf(beat).boundingBox();
    expect(screenBefore).not.toBeNull();

    await dragCard(page, beat, 150, 90);

    // Screen-space: the card followed the pointer by (roughly) the drag delta.
    const screenAfter = await nodeOf(beat).boundingBox();
    expect(screenAfter).not.toBeNull();
    expect(Math.abs(screenAfter!.x - screenBefore!.x - 150)).toBeLessThan(8);
    expect(Math.abs(screenAfter!.y - screenBefore!.y - 90)).toBeLessThan(8);

    // Moving cards is ephemeral canvas state: the git diff stays clean.
    await expect(page.getByText(/Up to date/)).toBeVisible();
    await expect(page.getByText(/edited/)).toHaveCount(0);

    // Editing prose rebuilds the CST projection; the manual override must win.
    const anchor = await flowBox(beat);
    const prose = beat.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill("The kettle ticks on its own.");
    await prose.press("Enter");
    await expect(prose).toHaveValue("The kettle ticks on its own.");

    const afterEdit = await flowBox(beat);
    expect(Math.abs(afterEdit.x - anchor.x)).toBeLessThan(1);
    expect(Math.abs(afterEdit.y - anchor.y)).toBeLessThan(1);
  });

  test("MN-02: Rearranger untangles a deliberately overlapped cluster into layers", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await page.getByTestId("mss-new-file-btn").click();
    await page.getByTestId("mss-new-file-input").fill("Script_New");
    await page.getByTestId("mss-new-file-input").press("Enter");
    await waitForCameraSettled(page);

    const beat = page.getByTestId("mss-beat-card").last();
    const title = page.getByTestId("mss-section-header").last();
    const beatAnchor = await nodeOf(beat).boundingBox();
    const titleAnchor = await nodeOf(title).boundingBox();
    expect(beatAnchor).not.toBeNull();
    expect(titleAnchor).not.toBeNull();

    // Slam the fresh beat card right on top of its section header card.
    await dragCard(
      page,
      beat,
      Math.round(titleAnchor!.x - beatAnchor!.x + 20),
      Math.round(titleAnchor!.y - beatAnchor!.y + 14)
    );
    await expect
      .poll(async () => overlappingPairs(await allFlowBoxes(page)).length)
      .toBeGreaterThan(0);

    await page.getByTestId("mss-rearranger").click();
    await waitForLayoutSettled(page);

    const boxes = await allFlowBoxes(page);
    expect(overlappingPairs(boxes)).toEqual([]);

    // Left-to-right narrative order survives the messy drag:
    // section header → beat → END terminal.
    const beatId = (await flowBox(beat)).id;
    const headerId = (await flowBox(title)).id;
    const beatAfter = boxes.find((b) => b.id === beatId)!;
    const headerAfter = boxes.find((b) => b.id === headerId)!;
    const end = boxes.find((b) => /end_terminal/.test(b.id))!;
    expect(headerAfter).toBeTruthy();
    expect(end).toBeTruthy();
    expect(headerAfter.x).toBeLessThan(beatAfter.x);
    expect(beatAfter.x).toBeLessThan(end.x);
  });

  test("MN-03: a node created after Rearranger lands near its parent with zero overlap", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await waitForCameraSettled(page);

    // Relocate the whole graph away from its deterministic coordinates.
    await page.getByTestId("mss-rearranger").click();
    await waitForLayoutSettled(page);
    const before = await allFlowBoxes(page);
    expect(overlappingPairs(before)).toEqual([]);

    // Quick-create a Condition card off the hub's option-0 socket: a fresh
    // node type that cannot merge into an existing card via run-grouping.
    const hub = page
      .locator(".react-flow__node")
      .filter({ has: page.locator('input[value="Offer the token."]') });
    await expect(hub).toHaveCount(1);
    await dragSocketToEmptySpace(page, hub.locator('[data-handleid="option-0"]'));
    await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
    await page.getByTestId("mss-quick-create-option-condition").click();
    await waitForLayoutSettled(page);

    const after = await allFlowBoxes(page);

    // The brand-new card has NO manual override: it must have inherited a
    // parent-anchored position instead of stale deterministic coordinates.
    expect(overlappingPairs(after)).toEqual([]);
    const beforeIds = new Set(before.map((b) => b.id));
    const fresh = after.find((b) => !beforeIds.has(b.id));
    expect(fresh).toBeTruthy();

    // It sits beside the cluster it belongs to (not parked hundreds of px
    // away at a raw tree-layout slot).
    const nearest = Math.min(
      ...before.map((b) => Math.hypot(fresh!.x - b.x, fresh!.y - b.y))
    );
    expect(nearest).toBeLessThan(520);
  });

  test("MN-04: fan-out choice wires and EdgePills stay disjoint from each other and from node cards after Rearranger", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await waitForCameraSettled(page);

    await page.getByTestId("mss-rearranger").click();
    await waitForLayoutSettled(page);

    await page.getByTestId("mss-zoom-readout").click();
    await waitForCameraSettled(page);

    const pills = page.locator(
      '[data-testid="mss-edge-pill"][data-pill-kind="CHOICE"], [data-testid="mss-edge-pill"][data-pill-kind="IF"], [data-testid="mss-edge-pill"][data-pill-kind="ELIF"], [data-testid="mss-edge-pill"][data-pill-kind="ELSE"], [data-testid="mss-edge-pill"][data-pill-kind="WEIGHT"]'
    );
    await expect(pills.first()).toBeVisible();
    const pillCount = await pills.count();
    expect(pillCount).toBeGreaterThanOrEqual(2);

    const pillBoxes = await pills.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })
    );
    const nodeBoxes = await page.locator(".react-flow__node").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })
    );

    const overlaps = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number }
    ) =>
      a.x < b.x + b.width - 1 &&
      b.x < a.x + a.width - 1 &&
      a.y < b.y + b.height - 1 &&
      b.y < a.y + a.height - 1;

    for (let i = 0; i < pillBoxes.length; i += 1) {
      for (let j = i + 1; j < pillBoxes.length; j += 1) {
        expect(overlaps(pillBoxes[i]!, pillBoxes[j]!)).toBe(false);
      }
      for (const nodeBox of nodeBoxes) {
        expect(overlaps(pillBoxes[i]!, nodeBox)).toBe(false);
      }
    }

    const edgePaths = await page
      .locator(".react-flow__edge-path")
      .evaluateAll((els) => els.map((el) => el.getAttribute("d") ?? ""));
    expect(new Set(edgePaths).size).toBe(edgePaths.length);
  });
});
