import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
}

async function spawnScript(page: Page, name = "Script_New") {
  await page.getByTestId("mss-new-file-btn").click();
  const input = page.getByTestId("mss-new-file-input");
  await input.fill(name);
  await input.press("Enter");
  await expect(page.getByTestId("mss-new-file-input")).toHaveCount(0);
}

async function viewportZoom(page: Page): Promise<number> {
  const transform = await page
    .locator(".react-flow__viewport")
    .getAttribute("style");
  const match = /scale\(([\d.]+)\)/.exec(transform ?? "");
  return Number(match?.[1] ?? "1");
}

async function viewportOffset(page: Page): Promise<{ x: number; y: number }> {
  const transform = await page
    .locator(".react-flow__viewport")
    .getAttribute("style");
  const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(transform ?? "");
  return { x: Number(match?.[1] ?? "0"), y: Number(match?.[2] ?? "0") };
}

/**
 * A point inside the canvas that has bare pane under it: with the tree centred by
 * the auto-fit, a fixed coordinate would land on a card (or its text field), and
 * a drag started there belongs to the card, not to the camera.
 */
async function panePoint(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const pane = document.querySelector(".react-flow__pane")?.getBoundingClientRect();
    if (!pane) {
      return { x: 700, y: 420 };
    }
    for (let y = pane.height - 40; y > 40; y -= 40) {
      for (let x = pane.width - 40; x > 40; x -= 40) {
        const cx = pane.left + x;
        const cy = pane.top + y;
        const top = document.elementFromPoint(cx, cy);
        if (top?.classList.contains("react-flow__pane")) {
          return { x: cx, y: cy };
        }
      }
    }
    return { x: pane.left + 60, y: pane.top + 60 };
  });
}

test.describe("Canvas navigation: drag-pan + magnifier zoom widget", () => {
  test("ZOOM-01: floating 🔍 widget exposes −, live %, + and Fit View with >=40px targets", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const widget = page.getByTestId("mss-zoom-widget");
    await expect(widget).toBeVisible();

    const box = await widget.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      // Bottom-anchored and never hidden behind the centered bottom dock.
      expect(box.y + box.height).toBeLessThanOrEqual(900 + 1);
      expect(box.x).toBeLessThan(400);
    }

    const sizes = await widget
      .locator("button")
      .evaluateAll((btns) =>
        btns.map((el) => {
          const r = el.getBoundingClientRect();
          return { label: el.getAttribute("aria-label") ?? "", w: r.width, h: r.height };
        })
      );
    expect(sizes.length).toBeGreaterThanOrEqual(4);
    expect(sizes.filter((entry) => entry.h < 40 || entry.w < 40)).toEqual([]);

    const startPercent = await page.getByTestId("mss-zoom-readout").innerText();
    await page.getByRole("button", { name: "Zoom in canvas" }).click();
    await expect(page.getByTestId("mss-zoom-readout")).not.toHaveText(startPercent, {
      timeout: 3000,
    });
    const zoomed = await viewportZoom(page);
    expect(zoomed).toBeGreaterThan(Number(startPercent.replace("%", "")) / 100 - 0.05);

    await page.getByRole("button", { name: "Zoom out canvas" }).click();
    await page.getByTestId("mss-zoom-readout").click();
    await expect.poll(() => viewportZoom(page), { timeout: 3000 }).toBeCloseTo(1, 2);

    await page.getByTestId("mss-zoom-fit").click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();

    // React Flow branding must not sit on the writer's canvas.
    await expect(page.locator(".react-flow__attribution")).toHaveCount(0);
  });

  test("ZOOM-02: Pan (H) mode and Space/middle-mouse dragging move the viewport in Select mode", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const canvas = page.locator(".react-flow__pane").first();
    const cursor = await canvas.evaluate((el) => getComputedStyle(el).cursor);
    expect(cursor).toBe("default");

    await page.getByRole("button", { name: "Pan tool" }).click();
    await expect
      .poll(() => canvas.evaluate((el) => getComputedStyle(el).cursor))
      .toBe("grab");

    const beforePan = await viewportOffset(page);
    const pan1 = await panePoint(page);
    await page.mouse.move(pan1.x, pan1.y);
    await page.mouse.down();
    await page.mouse.move(pan1.x + 180, pan1.y + 120, { steps: 10 });
    await page.mouse.up();
    const afterPan = await viewportOffset(page);
    expect(
      Math.abs(afterPan.x - beforePan.x) + Math.abs(afterPan.y - beforePan.y)
    ).toBeGreaterThan(20);

    // Back to Select: left-drag must not pan, middle-drag must.
    await page.getByRole("button", { name: "Select tool" }).click();
    const beforeMiddle = await viewportOffset(page);
    const pan2 = await panePoint(page);
    await page.mouse.move(pan2.x, pan2.y);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(pan2.x + 180, pan2.y + 100, { steps: 8 });
    await page.mouse.up({ button: "middle" });
    const afterMiddle = await viewportOffset(page);
    expect(
      Math.abs(afterMiddle.x - beforeMiddle.x) + Math.abs(afterMiddle.y - beforeMiddle.y)
    ).toBeGreaterThan(20);

    // Space + left-drag pans too.
    const beforeSpace = await viewportOffset(page);
    const pan3 = await panePoint(page);
    await page.keyboard.down("Space");
    await page.mouse.move(pan3.x, pan3.y);
    await page.mouse.down();
    await page.mouse.move(pan3.x - 140, pan3.y - 120, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    const afterSpace = await viewportOffset(page);
    expect(
      Math.abs(afterSpace.x - beforeSpace.x) + Math.abs(afterSpace.y - beforeSpace.y)
    ).toBeGreaterThan(20);
  });
});

test.describe("Full dialogue-tree rendering", () => {
  test("TREE-01: sections expand into speaker lines, tags, options and branch beats", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    await page.getByTestId("mss-zoom-fit").click();

    const body = await page.locator("body").innerText();
    // Every section expands: no collapsed placeholder pills.
    expect(body).not.toMatch(/Double-click to open/i);

    // Nested choice-option prose and every branch body is on the canvas.
    await expect(page.getByText("That was reckless.", { exact: false }).first())
      .toBeVisible();
    await expect(page.getByText("You still vouch for me?", { exact: false }).first())
      .toBeVisible();
    await expect(page.getByText("You're empty-handed?", { exact: false }).first())
      .toBeVisible();

    // Expression / tag pills render.
    expect(body).toMatch(/#Smirk|#Base|#Surprised/);

    // Edge pills only render above 45% zoom, so reset to 100% first.
    await page.getByTestId("mss-zoom-readout").click();
    await expect(page.getByTestId("mss-zoom-readout")).toHaveText("100%", {
      timeout: 3000,
    });
    // `=> target_section` wires carry jump pills (the pill chrome itself —
    // label wrappers are zero-sized anchor points).
    await expect(
      page
        .locator(".react-flow__edgelabel-renderer div.mss-pill")
        .filter({ hasText: /=>/ })
        .first()
    ).toBeVisible({ timeout: 5000 });
  });

  test("TREE-02: `+` per option/branch keeps wires isolated (option-0..n, branch-0..n)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByTestId("mss-zoom-fit").click();

    const hub = page.locator(".react-flow__node-choice_hub").first();
    await expect(hub).toBeVisible();

    const readEdgeIds = () =>
      page
        .locator(".react-flow__edge")
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute("data-testid") ?? "").filter(Boolean)
        );

    const idsBefore = await hub
      .locator('.react-flow__handle[data-handleid^="option-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-handleid") ?? ""));
    const edgesBefore = await readEdgeIds();
    expect(idsBefore.length).toBeGreaterThan(0);

    await hub.getByRole("button", { name: "Add choice option" }).click();
    await hub.getByRole("button", { name: "Add choice option" }).click();
    await expect
      .poll(async () =>
        (await readEdgeIds()).length
      )
      .toBeGreaterThanOrEqual(edgesBefore.length);

    const handlesAfter = await hub
      .locator('.react-flow__handle[data-handleid^="option-"]')
      .count();
    expect(handlesAfter).toBe(idsBefore.length + 2);

    // Handle ids are unique and index-stable.
    const ids = await hub
      .locator('.react-flow__handle[data-handleid^="option-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-handleid") ?? ""));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("option-3");
    expect(ids.slice(0, idsBefore.length)).toEqual(idsBefore);

    // Every pre-existing wire survived the inserts untouched.
    const edgesAfter = await readEdgeIds();
    for (const wire of edgesBefore) {
      expect(edgesAfter).toContain(wire);
    }

    // Condition gate gets its own per-branch handles too.
    const gate = page.locator(".react-flow__node-condition").first();
    await expect(gate).toBeVisible();
    const branchIds = await gate
      .locator('.react-flow__handle[data-handleid^="branch-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-handleid") ?? ""));
    expect(branchIds).toEqual(["branch-0", "branch-1", "branch-2"]);
    await gate.getByRole("button", { name: "Add condition branch" }).click();
    await expect(
      gate.locator('.react-flow__handle[data-handleid="branch-3"]')
    ).toHaveCount(1);
  });
});

test.describe("Live local .dialogue draft vs. explicit publish", () => {
  test("DRAFT-01: edits show up in the .dialogue view and Publish badge before any push", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    // Baseline: no local changes pending.
    const publishBtn = page.getByTestId("mss-publish-button");
    expect(await publishBtn.innerText()).toMatch(/Push 0 files to main/);

    // Visual edit on the canvas.
    const hub = page.locator(".react-flow__node-choice_hub").first();
    await hub.getByRole("button", { name: "Add choice option" }).click();

    await page.getByRole("button", { name: "split", exact: true }).click();
    await expect(
      page.getByText("Live local draft", { exact: false }).first()
    ).toBeVisible();
    await expect(page.getByText("- New Option", { exact: false }).first()).toBeVisible();

    // The Push CTA advertises pending local changes before any push.
    await expect(page.getByTestId("mss-publish-button")).toContainText(
      /Push 1 file to main/
    );

    // And the drawer's .dialogue view reflects the same uncommitted draft.
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();
    await page
      .getByRole("button", { name: /Open Script Sheet/i })
      .first()
      .click({ timeout: 10000 });
    await page.getByTestId("mss-show-dialogue").click();
    await expect(page.getByText("New Option", { exact: false }).first()).toBeVisible();
    await expect(page.getByText(/local draft/i).first()).toBeVisible();
  });

  test("DRAFT-02: GAME FUNCTIONS never lists addons/ or Dialogue Manager internals", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    const dock = page.getByTestId("mss-game-functions");
    await expect(dock).toBeVisible();
    const dockText = await dock.innerText();
    expect(dockText).toMatch(/Game Functions/i);

    for (const internal of [
      "reseed_randomizer",
      "get_next_dialogue_line",
      "show_dialogue_balloon",
      "callv_dotnet",
      "translate",
    ]) {
      expect(dockText).not.toContain(internal);
    }

    // Refreshing the reflected API from repository metadata must stay clean too.
    await page.getByTestId("mss-topbar-overflow").click();
    await page.getByRole("button", { name: /Refresh API/i }).click();
    await expect
      .poll(async () => await page.getByTestId("mss-game-functions").innerText(), {
        timeout: 8000,
      })
      .toMatch(/add_tokens|set_flag/);
    const refreshed = await page.getByTestId("mss-game-functions").innerText();
    expect(refreshed).not.toContain("get_next_dialogue_line");
    expect(refreshed).not.toContain("set_volume");
  });
});

test.describe("New script line-1 ~ start & zoom/dock layout", () => {
  test("NEW-SCRIPT-01: + Script keeps ~ start on line 1, sets baselineText='', and shows +3 -0 diff", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await expect(page.getByText(/Up to date ✓/)).toBeVisible();
    await spawnScript(page);

    await expect(page.getByText(/1 unpublished/)).toBeVisible();
    await expect(page.getByTestId("mss-publish-button")).toContainText(/Push 1 file/);

    // Open Script Sheet and verify Show .dialogue diff shows ~ start BEFORE body beats (+3 -0).
    await page.getByRole("button", { name: /Open Script Sheet/i }).first().click();
    await page.getByTestId("mss-show-dialogue").click();

    await expect(page.getByTestId("mss-diff-stat")).toContainText("+3");
    await expect(page.getByTestId("mss-diff-stat")).toContainText("-0");
    await expect(page.getByTestId("mss-diff-line-add")).toHaveCount(3);

    const addedLines = await page.getByTestId("mss-diff-line-add").allInnerTexts();
    const combined = addedLines.join("\n");
    const startIdx = combined.indexOf("~ start");
    const narrIdx = combined.indexOf("Narrator: New scene.");
    const endIdx = combined.indexOf("=> END");
    expect(startIdx).toBeGreaterThanOrEqual(0);
    expect(narrIdx).toBeGreaterThan(startIdx);
    expect(endIdx).toBeGreaterThan(narrIdx);

    // Switch to Debug view and verify the exact same +3 -0 and line order.
    await page.getByRole("button", { name: "debug" }).click();
    await expect(page.getByText("+3", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("-0", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("~ start", { exact: false }).first()).toBeVisible();
  });

  test("ZOOM-DOCK-01: bottom-left zoom widget never overlaps bottom dock at 1280px or 1440px", async ({
    page,
  }) => {
    const overlaps = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number }
    ) =>
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y;

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await enterSandbox(page);

      const zoomWidget = page.getByTestId("mss-zoom-widget");
      const dock = page.getByRole("button", { name: "Select tool" }).locator("..");
      const minimap = page.locator(".react-flow__minimap");

      await expect(zoomWidget).toBeVisible();
      await expect(dock).toBeVisible();

      const zoomBox = await zoomWidget.boundingBox();
      const dockBox = await dock.boundingBox();
      const minimapBox = await minimap.boundingBox();

      expect(zoomBox).not.toBeNull();
      expect(dockBox).not.toBeNull();
      if (!zoomBox || !dockBox) continue;

      expect(zoomBox.x).toBeGreaterThanOrEqual(0);
      expect(zoomBox.y).toBeGreaterThanOrEqual(0);
      expect(zoomBox.x + zoomBox.width).toBeLessThanOrEqual(vp.width);
      expect(zoomBox.y + zoomBox.height).toBeLessThanOrEqual(vp.height);

      expect(overlaps(zoomBox, dockBox)).toBe(false);
      if (minimapBox) {
        expect(overlaps(minimapBox, dockBox)).toBe(false);
      }
    }
  });
});
