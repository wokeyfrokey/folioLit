import { expect, test, type Page } from "@playwright/test";

/**
 * DR — Stability & reliability guards for the two pre-release features:
 * refresh-safe IndexedDB workspace drafts (DR-01/DR-02) and the Week Flow
 * canvas rendering fixes (DR-03). Runs against both `vite dev` and the
 * minified production bundle (`vite preview`).
 */

const DRAFT_KEY = "local-sandbox";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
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

/** Reads the persisted draft keys WITHOUT creating the DB/store (store-guarded). */
async function draftKeys(page: Page): Promise<string[] | null> {
  return page.evaluate(async (dbName) => {
    return new Promise<string[] | null>((resolve) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        // Never let the probe create an empty v1 schema ahead of the app.
        try {
          req.result.createObjectStore("drafts", { keyPath: "scopeKey" });
        } catch {
          /* store raced into existence */
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains("drafts")) {
            resolve(null);
            return;
          }
          const g = db
            .transaction("drafts", "readonly")
            .objectStore("drafts")
            .getAllKeys();
          g.onsuccess = () => resolve(g.result as string[]);
          g.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  }, "foliolit_workspace_drafts");
}

async function waitForDraftKey(page: Page, expectPresent: boolean) {
  await expect
    .poll(
      async () => {
        const keys = await draftKeys(page);
        return keys !== null && keys.includes(DRAFT_KEY) === expectPresent;
      },
      { timeout: 8_000, intervals: [100, 200, 300] }
    )
    .toBe(true);
}

async function overlappingPairs(page: Page): Promise<number> {
  const boxes = await page.locator(".react-flow__node").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })
  );
  let pairs = 0;
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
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

test.describe("Workspace draft recovery & Week Flow reliability", () => {
  test("DR-01: refresh preserves uncommitted dialogue + Story Map draft verbatim", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // 1. Edit an existing .dialogue script line.
    await page.getByTestId("mss-zoom-fit").click();
    const prose = page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-inline-prose")
      .first();
    const editedLine = "Updated intro greeting, survives refresh (DR-01).";
    await prose.click();
    await prose.fill(editedLine);
    await prose.blur();

    // 2. Create a Story Map and add a note node to it.
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("dr-one-map");
    await page.getByTestId("mss-map-name-input").press("Enter");
    await expect(page.getByTestId("mss-map-create-menu")).toBeVisible();
    await page.getByTestId("mss-map-create-normal").click();
    const canvas = page.getByTestId("mss-foliomap-canvas");
    await expect(canvas).toBeVisible();
    await page.getByTestId("mss-map-add-note").click();
    await expect(canvas.locator(".react-flow__node").first()).toBeVisible();

    // 3. Explicit Ctrl+S flush, then assert the draft indicator reaches saved.
    await page.keyboard.press("Control+s");
    const pill = page.getByTestId("mss-changes-pill");
    await expect(pill).toContainText("2 unpublished");
    await pill.click();
    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    await expect(popover.getByTestId("mss-draft-save-status")).toContainText(
      "Draft saved locally"
    );
    await page.keyboard.press("Escape");
    await waitForDraftKey(page, true);

    // 4. Refresh — the sandbox has no other persistence layer, so the draft is
    //    the ONLY way both edits can come back.
    await page.reload();
    await expect(
      page.getByRole("button", { name: /Try Offline Sandbox/i })
    ).toBeVisible();
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();

    await expect(page.getByText("Restored uncommitted local draft")).toBeVisible({
      timeout: 8_000,
    });
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "2 unpublished"
    );

    // Both uncommitted changes are restored verbatim. (Reload kept the #/map
    // route; switch to the script view the way a user would.)
    await page.getByRole("button", { name: /^script$/i }).click();
    await page.getByText("Intro.dialogue").first().click();
    await page.getByTestId("mss-zoom-fit").click();
    await expect(
      page
        .locator(".react-flow__node-dialogue_line")
        .first()
        .getByTestId("mss-inline-prose")
        .first()
    ).toHaveValue(editedLine);

    await page.getByTestId("mss-open-file-system").click();
    await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
    await page.getByTestId("mss-gallery-domain-maps").click();
    await expect(page.getByTestId("mss-files-gallery")).toContainText(
      "dr-one-map"
    );

    // ChangesPopover reports the unpublished changes after reload.
    await page.getByTestId("mss-changes-pill").click();
    const restoredPopover = page.getByTestId("mss-changes-popover");
    await expect(restoredPopover).toBeVisible();
    await expect(
      restoredPopover
        .getByTestId("mss-changes-file-group")
        .filter({ hasText: "Intro.dialogue" })
    ).toHaveCount(1);
    await expect(
      restoredPopover
        .getByTestId("mss-changes-file-group")
        .filter({ hasText: "dr-one-map.foliomap" })
    ).toHaveCount(1);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("DR-02: Discard all / Revert to HEAD is atomic, kills the draft, and Redo cannot resurrect edits", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByTestId("mss-zoom-fit").click();
    const prose = page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-inline-prose")
      .first();
    const baseline = await prose.inputValue();

    await prose.click();
    await prose.fill("Discarded edit from DR-02.");
    await prose.blur();
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "1 unpublished"
    );

    // Persist a draft first, so the revert has something to wipe.
    await page.keyboard.press("Control+s");
    await waitForDraftKey(page, true);

    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    await popover.getByTestId("mss-revert-all-btn").click();

    // Two-step confirmation with exact count + irreversibility warning.
    await expect(popover).toContainText(
      /Discard 1 uncommitted file and revert to/i
    );
    await expect(popover).toContainText(
      "This clears your local saved draft and cannot be undone."
    );
    await expect(popover.getByTestId("mss-cancel-revert-all")).toBeVisible();
    await popover.getByTestId("mss-confirm-revert-all-btn").click();

    await expect(popover).not.toBeVisible();
    await expect(page.getByText(/Reverted all changes/i).first()).toBeVisible();

    // Content back at the clean baseline; unpublished count back to zero.
    await expect(prose).toHaveValue(baseline);
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "Up to date ✓"
    );

    // Redo after Discard All must NOT re-inject discarded edits.
    await page.locator(".react-flow__pane").first().click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("Control+Shift+Z");
    await page.waitForTimeout(300);
    await expect(prose).toHaveValue(baseline);
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "Up to date ✓"
    );

    // The IndexedDB draft is gone for good.
    await waitForDraftKey(page, false);

    await page.reload();
    await expect(
      page.getByRole("button", { name: /Try Offline Sandbox/i })
    ).toBeVisible();
    await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
    await expect(page.getByTestId("mss-publish-button")).toBeVisible();
    await expect(page.getByTestId("mss-changes-pill")).toContainText(
      "Up to date ✓"
    );
    await page.waitForTimeout(400);
    await expect(
      page.getByText("Restored uncommitted local draft")
    ).toHaveCount(0);
    await page.getByTestId("mss-zoom-fit").click();
    await expect(
      page
        .locator(".react-flow__node-dialogue_line")
        .first()
        .getByTestId("mss-inline-prose")
        .first()
    ).toHaveValue(baseline);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("DR-03: Week Template anchors render non-overlapping, palette rows are uniquely labeled, and no overflow at 1440/390", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Create a Week Template map.
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("dr-week");
    await page.getByTestId("mss-map-name-input").press("Enter");
    await expect(page.getByTestId("mss-map-create-menu")).toBeVisible();
    await page.getByTestId("mss-map-create-week").click();

    const canvas = page.getByTestId("mss-foliomap-canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");

    // All 5 anchors present, non-overlapping.
    await expect(page.getByTestId("mss-map-milestone-node")).toHaveCount(4);
    await expect(page.getByTestId("mss-map-hub-node")).toHaveCount(1);
    await page.waitForTimeout(400);
    expect(await overlappingPairs(page)).toBe(0);

    // Left palette rows: 5 distinct labels with distinct accessible button names.
    const paletteInfo = await page
      .locator(
        '[data-testid="mss-map-palette-gate"], [data-testid="mss-map-palette-hub"]'
      )
      .evaluateAll((rows) =>
        rows.map((row) => {
          const button = row.querySelector("button");
          return {
            label: row.getAttribute("data-label") ?? "",
            text: (row.textContent ?? "").replace(/\+/g, "").trim(),
            ariaLabel: button?.getAttribute("aria-label") ?? "",
          };
        })
      );
    expect(paletteInfo).toHaveLength(5);
    const labels = paletteInfo.map((p) => p.label);
    expect(new Set(labels).size).toBe(5);
    for (const item of paletteInfo) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.text).toContain(item.label);
      expect(item.ariaLabel).toMatch(/^Add .+ to map$/);
      expect(item.ariaLabel).not.toBe("Add");
    }
    expect(new Set(paletteInfo.map((p) => p.ariaLabel)).size).toBe(5);

    // Zero horizontal overflow on desktop + mobile.
    const overflowAt = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
    expect(await overflowAt()).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    expect(await overflowAt()).toBeLessThanOrEqual(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
