import { expect, test, type Page } from "@playwright/test";

/**
 * Narrative Architecture View (`.foliomap`, v3.0.0): map seeding from the
 * TopBar, quick-add notes, sidebar drag-drop portals, double-click teleport,
 * rename/delete ref-sync, and Changes-popover integration.
 */
async function openSandboxDiagram(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try Offline Sandbox" }).click();
  await page.getByRole("button", { name: "diagram" }).click();
  await expect(page.getByTestId("mss-dialogue-row").first()).toBeVisible();
}

async function enterMap(page: Page) {
  await page.getByRole("button", { name: "map", exact: true }).click();
  await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
}

/**
 * HTML5 drag needs a shared DataTransfer; Playwright mouse drags lose custom
 * payloads, so dispatch synthetic DragEvents (same approach as the function
 * dock drop specs).
 */
async function dragSidebarFileToMap(page: Page, fileLabel: RegExp) {
  await page.evaluate(
    (labelSrc: string) => {
      const label = new RegExp(labelSrc);
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>("[data-testid='mss-file-row'] button[draggable]")
      );
      const src = rows.find((el) => label.test(el.textContent ?? ""));
      const dst = document.querySelector<HTMLElement>(
        "[data-testid='mss-foliomap-canvas']"
      );
      if (!src || !dst) throw new Error("drag endpoints missing");
      const data = new DataTransfer();
      const init = (type: string) =>
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: data,
          clientX: 600,
          clientY: 400,
        });
      src.dispatchEvent(init("dragstart"));
      dst.dispatchEvent(init("dragover"));
      dst.dispatchEvent(init("drop"));
    },
    fileLabel.source
  );
}

test.describe("Narrative Architecture View (.foliomap)", () => {
  test("FMV-01: first Map-view entry seeds story.foliomap", async ({ page }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Story Map");
    // Empty-map helper copy appears until content exists.
    await expect(page.getByText(/drag a script \/ folder/i)).toBeVisible();
    // The sidebar Maps slide lists the seeded map.
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await expect(
      page.getByTestId("mss-map-row").filter({ hasText: "Story Map" })
    ).toHaveCount(1);
    // The map file never joins the script list.
    await expect(page.getByText("story.foliomap", { exact: true })).toHaveCount(0);
  });

  test("FMV-02: quick-add note is editable and tracked as an unpublished change", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await page.getByTestId("mss-map-add-note").click();
    const note = page.getByTestId("mss-map-note");
    await expect(note).toHaveCount(1);
    // Note cards expose visible left/right connection sockets (wire affordance).
    await expect(note.getByTestId("mss-map-socket")).toHaveCount(2);
    await note.dblclick();
    await note.locator("textarea").fill("Midnight betrayal, then chase");
    await note.locator("textarea").blur();
    await expect(note).toContainText("Midnight betrayal, then chase");
    // The sandbox baseline has no map file: one dirty map = 1 unpublished file.
    await expect(page.getByText(/1 unpublished/).first()).toBeVisible();
  });

  test("FMV-03: sidebar file drop creates a portal; double-click teleports to it", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    // Drag-over feedback: hint shows for our payload, hides on dragleave.
    await page.evaluate(() => {
      const dst = document.querySelector<HTMLElement>(
        "[data-testid='mss-foliomap-canvas']"
      );
      if (!dst) throw new Error("canvas missing");
      const data = new DataTransfer();
      data.setData(
        "application/x-foliolit-scriptref",
        JSON.stringify({ path: "x.dialogue", kind: "file", label: "x.dialogue" })
      );
      dst.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: data,
          clientX: 700,
          clientY: 450,
        })
      );
    });
    await expect(page.getByTestId("mss-map-drop-hint")).toBeVisible();
    await page.evaluate(() => {
      document
        .querySelector("[data-testid='mss-foliomap-canvas']")
        ?.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
    });
    await expect(page.getByTestId("mss-map-drop-hint")).toHaveCount(0);

    await dragSidebarFileToMap(page, /Intro/i);
    const portal = page.getByTestId("mss-map-file-node");
    await expect(portal).toHaveCount(1);
    await expect(portal).toContainText("Intro");
    // Portal cards expose visible left/right connection sockets too, and the
    // extension renders only as its own badge (no name/suffix collision).
    await expect(portal.getByTestId("mss-map-socket")).toHaveCount(2);
    // Name span carries the bare name; ".dialogue" exists ONLY as the badge.
    await expect(
      portal.getByTitle("Intro.dialogue", { exact: true })
    ).toHaveText("Intro");
    await portal.dblclick();
    // Back in the diagram view on the referenced script.
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveCount(0);
    await expect(page.getByTestId("mss-dialogue-row").first()).toBeVisible();
  });

  test("FMV-04: deleting a script prunes its portal (and edges) from every map", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await dragSidebarFileToMap(page, /Intro/i);
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(1);
    // Delete Intro.dialogue through the sidebar with its mandatory confirm.
    const row = page
      .locator("[data-testid='mss-file-row']")
      .filter({ hasText: "Intro" })
      .first();
    await row.hover();
    await row.getByTestId("mss-file-delete-btn").click();
    await page.getByTestId("mss-confirm-destructive").click();
    await enterMapBackIfNeeded(page);
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(0);
  });

  test("FMV-05: sidebar creates extra maps; deleting the open map falls back safely", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("act-2");
    await page.getByTestId("mss-map-name-input").press("Enter");
    await expect(page.getByTestId("mss-map-create-menu")).toBeVisible();
    await page.getByTestId("mss-map-create-normal").click();
    await expect(page.getByTestId("mss-map-title")).toHaveValue("act-2");
    await expect(page.getByTestId("mss-map-row")).toHaveCount(2);
    // Delete the OPEN map: falls back to story.foliomap, canvas stays alive.
    await page
      .getByTestId("mss-map-row")
      .filter({ hasText: "act-2" })
      .getByTestId("mss-map-delete")
      .click();
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(page.getByTestId("mss-map-row")).toHaveCount(1);
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
    await expect(page.getByTestId("mss-map-title")).toHaveValue("Story Map");
    // Delete the LAST map: view exits to the diagram instead of going blank.
    await page.getByTestId("mss-map-delete").click();
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveCount(0);
    await expect(page.getByTestId("mss-dialogue-row").first()).toBeVisible();
  });

  test("FMV-06: multi-edges from a single handle stay separate and Cut tool severs without deleting nodes", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await page.getByTestId("mss-map-add-note").click();
    await dragSidebarFileToMap(page, /Intro/i);

    const note = page.getByTestId("mss-map-note").first();
    const portal = page.getByTestId("mss-map-file-node").first();
    await expect(note).toBeVisible();
    await expect(portal).toBeVisible();

    // Arrange first so cards do not overlap during socket wiring.
    await page.getByTestId("mss-map-auto-arrange").click();
    await page.waitForTimeout(250);

    // Wire note[right] -> portal[left]
    const connectSockets = async (
      srcBox: { x: number; y: number; width: number; height: number },
      dstBox: { x: number; y: number; width: number; height: number }
    ) => {
      await page.mouse.move(
        srcBox.x + srcBox.width / 2,
        srcBox.y + srcBox.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(
        dstBox.x + dstBox.width / 2,
        dstBox.y + dstBox.height / 2,
        { steps: 8 }
      );
      await page.mouse.up();
    };

    const noteRight = (await note
      .locator("[data-handleid='right']")
      .boundingBox())!;
    const portalLeft = (await portal
      .locator("[data-handleid='left']")
      .boundingBox())!;
    await connectSockets(noteRight, portalLeft);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(1);

    // Add a second wire from the SAME note[right] handle to a second note[left]
    await page.getByTestId("mss-map-add-note").click();
    await page.getByTestId("mss-map-auto-arrange").click();
    await page.waitForTimeout(250);
    const secondNote = page.getByTestId("mss-map-note").nth(1);
    const noteRight2 = (await note
      .locator("[data-handleid='right']")
      .boundingBox())!;
    const secondLeft = (await secondNote
      .locator("[data-handleid='left']")
      .boundingBox())!;
    await connectSockets(noteRight2, secondLeft);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(2);

    // Enter Cut mode and cut one wire via the quick edge-cut button
    await page.getByTestId("mss-map-tool-cut").click();
    await expect(page.getByTestId("mss-map-cut-banner")).toBeVisible();
    await page.getByTestId("mss-map-edge-cut").first().click();
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(1);
    // All nodes and real sidebar files stay intact!
    await expect(page.getByTestId("mss-map-note")).toHaveCount(2);
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(1);
    await expect(
      page.locator("[data-testid='mss-file-row']").filter({ hasText: /Intro/i })
    ).toHaveCount(1);

    // Undo restores the severed connection
    await page.getByTestId("mss-map-undo").click();
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(2);
  });

  test("FMV-07: copy & paste duplicates selected nodes + internal edges and undo reverts it", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await page.getByTestId("mss-map-add-note").click();
    await page.getByTestId("mss-map-add-note").click();
    await page.getByTestId("mss-map-auto-arrange").click();
    await page.waitForTimeout(250);

    const n1 = page.getByTestId("mss-map-note").nth(0);
    const n2 = page.getByTestId("mss-map-note").nth(1);
    const sBox = (await n1.locator("[data-handleid='right']").boundingBox())!;
    const tBox = (await n2.locator("[data-handleid='left']").boundingBox())!;
    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(1);

    // Select both notes using React Flow's multi-select modifier (Ctrl/Cmd+click)
    await n1.click();
    await n2.click({ modifiers: ["ControlOrMeta"] });

    // Copy and paste via toolbar buttons
    await page.getByTestId("mss-map-copy").click();
    await page.getByTestId("mss-map-paste").click();

    await expect(page.getByTestId("mss-map-note")).toHaveCount(4);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(2);

    // Undo reverts the entire paste in one atomic step
    await page.getByTestId("mss-map-undo").click();
    await expect(page.getByTestId("mss-map-note")).toHaveCount(2);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(1);
  });

  test("FMV-08: typing Backspace/Ctrl+Z in a note textarea does not delete the node or undo map edits", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    await page.getByTestId("mss-map-add-note").click();
    const note = page.getByTestId("mss-map-note");
    await expect(note).toHaveCount(1);

    await note.dblclick();
    const editor = note.locator("textarea");
    await editor.fill("Keep me");
    await editor.press("Backspace");
    await editor.press("Control+z");
    // Node survives while editing
    await expect(note).toHaveCount(1);
    await editor.blur();

    // Now delete selected node via Delete button and restore with Undo
    await note.click();
    await page.getByTestId("mss-map-delete-selected").click();
    await expect(note).toHaveCount(0);
    await page.getByTestId("mss-map-undo").click();
    await expect(note).toHaveCount(1);
  });

  test("FMV-09: consolidated map toolbar switches Select, Pan, Box, Lasso, and Cut modes cleanly", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);
    const canvas = page.getByTestId("mss-foliomap-canvas");

    await page.getByTestId("mss-map-tool-pan").click();
    await expect(canvas).toHaveAttribute("data-tool-mode", "pan");
    await page.getByTestId("mss-map-tool-box").click();
    await expect(canvas).toHaveAttribute("data-tool-mode", "box");
    await page.getByTestId("mss-map-tool-lasso").click();
    await expect(canvas).toHaveAttribute("data-tool-mode", "lasso");
    await expect(page.getByTestId("mss-map-lasso-surface")).toBeVisible();
    await page.getByTestId("mss-map-tool-cut").click();
    await expect(canvas).toHaveAttribute("data-tool-mode", "cut");
    await page.getByTestId("mss-map-tool-select").click();
    await expect(canvas).toHaveAttribute("data-tool-mode", "select");
  });

  test("FMV-10: drag-slice cuts multiple wires in one undo step, title Escape blurs safely, and mobile chrome stays clear", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await enterMap(page);

    // Title Escape blurs cleanly without wiping edits or changing tool mode.
    const title = page.getByTestId("mss-map-title");
    await title.click();
    await title.fill("Episode One");
    await title.press("Escape");
    await expect(title).toHaveValue("Episode One");
    await expect(title).not.toBeFocused();
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveAttribute(
      "data-tool-mode",
      "select"
    );

    // Build a 1 -> 2 fan-out graph: note_1 wired to file portal and note_2.
    await page.getByTestId("mss-map-add-note").click();
    await dragSidebarFileToMap(page, /Intro/i);
    await page.getByTestId("mss-map-add-note").click();
    await page.getByTestId("mss-map-auto-arrange").click();
    await page.waitForTimeout(300);

    const n1 = page.getByTestId("mss-map-note").nth(0);
    const n2 = page.getByTestId("mss-map-note").nth(1);
    const portal = page.getByTestId("mss-map-file-node").first();

    const connectSockets = async (
      srcBox: { x: number; y: number; width: number; height: number },
      dstBox: { x: number; y: number; width: number; height: number }
    ) => {
      await page.mouse.move(
        srcBox.x + srcBox.width / 2,
        srcBox.y + srcBox.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(
        dstBox.x + dstBox.width / 2,
        dstBox.y + dstBox.height / 2,
        { steps: 8 }
      );
      await page.mouse.up();
    };

    const s1 = (await n1.locator("[data-handleid='right']").boundingBox())!;
    const pLeft = (await portal.locator("[data-handleid='left']").boundingBox())!;
    await connectSockets(s1, pLeft);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(1);

    const s2 = (await n1.locator("[data-handleid='right']").boundingBox())!;
    const n2Left = (await n2.locator("[data-handleid='left']").boundingBox())!;
    await connectSockets(s2, n2Left);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(2);

    // Re-arrange so both wires fan cleanly between columns, then slice BOTH in one drag.
    await page.getByTestId("mss-map-auto-arrange").click();
    await page.waitForTimeout(300);
    const edgeBoxes = await page
      .locator("path.mss-map-edge-path")
      .evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        })
      );
    expect(edgeBoxes).toHaveLength(2);
    const midX =
      edgeBoxes.reduce((sum, b) => sum + b.x + b.w / 2, 0) / edgeBoxes.length;
    const minY = Math.min(...edgeBoxes.map((b) => b.y)) - 40;
    const maxY = Math.max(...edgeBoxes.map((b) => b.y + b.h)) + 40;

    await page.getByTestId("mss-map-tool-cut").click();
    await expect(page.getByTestId("mss-map-cut-banner")).toBeVisible();
    await page.mouse.move(midX, minY);
    await page.mouse.down();
    await page.mouse.move(midX, maxY, { steps: 12 });
    await page.mouse.up();

    // Both edges severed in ONE atomic step; all cards remain intact.
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(0);
    await expect(page.getByTestId("mss-map-note")).toHaveCount(2);
    await expect(page.getByTestId("mss-map-file-node")).toHaveCount(1);

    // A SINGLE Undo restores BOTH edges at once.
    await page.getByTestId("mss-map-undo").click();
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(2);

    // Narrow mobile viewport: toolbar & cut banner stay inside bounds without overlapping top bar.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    const topBarBox = (await page.getByTestId("mss-map-top-bar").boundingBox())!;
    const bannerBox = (await page.getByTestId("mss-map-cut-banner").boundingBox())!;
    const toolbarBox = (await page.getByTestId("mss-map-toolbar").boundingBox())!;

    expect(bannerBox.x).toBeGreaterThanOrEqual(0);
    expect(bannerBox.x + bannerBox.width).toBeLessThanOrEqual(390);
    expect(bannerBox.y).toBeGreaterThanOrEqual(topBarBox.y + topBarBox.height - 1);
    expect(toolbarBox.x).toBeGreaterThanOrEqual(0);
    expect(toolbarBox.x + toolbarBox.width).toBeLessThanOrEqual(390);
  });
});

/** The delete in FMV-04 happens from the sidebar while Map view is up; the
 *  view stays on `map` — re-entering only matters if a teleport switched it. */
async function enterMapBackIfNeeded(page: Page) {
  if (await page.getByTestId("mss-foliomap-canvas").isVisible().catch(() => false)) {
    return;
  }
  await enterMap(page);
}
