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
    // The sidebar Story Maps section lists the seeded map.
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
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("act-2");
    await page.getByTestId("mss-map-name-input").press("Enter");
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
});

/** The delete in FMV-04 happens from the sidebar while Map view is up; the
 *  view stays on `map` — re-entering only matters if a teleport switched it. */
async function enterMapBackIfNeeded(page: Page) {
  if (await page.getByTestId("mss-foliomap-canvas").isVisible().catch(() => false)) {
    return;
  }
  await enterMap(page);
}
