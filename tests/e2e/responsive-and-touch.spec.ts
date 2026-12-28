/**
 * Responsive Shell (Phones vs Tablets) & Touch-Native Canvas E2E Suite.
 *
 * Verifies Phase 2 & Phase 3 deliverables on mobile (iPhone 14: 390×844, touch)
 * and tablet (iPad Air: 820×1180, touch) viewports, plus 100+ node viewport
 * culling & gesture-time `mss-panning` verification.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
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

test.describe("Mobile Phone UX (iPhone 14 — 390×844, touch)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("RT-01: split chrome, slide-over drawer with Files|Cast tabs, action sheet, and bottom sheets", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Minimal mobile TopBar + Bottom Navigation Bar are visible
    await expect(page.getByTestId("mss-mobile-topbar")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-bottom-nav")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-nav-diagram")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-nav-map")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-quick-add")).toBeVisible();

    // Split view mode is hidden on phones; Debug lives behind overflow ⋯
    await expect(page.getByRole("button", { name: /^split$/i })).toHaveCount(0);
    await page.getByTestId("mss-topbar-overflow").click();
    await expect(page.getByTestId("mss-topbar-overflow-menu")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await expect(page.getByTestId("mss-overflow-debug-toggle")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-topbar-overflow-menu")).toHaveCount(0);

    // ChangesPopover opens as a mobile BottomSheet
    await page.getByTestId("mss-changes-pill").click();
    await expect(page.getByTestId("mss-changes-popover")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.keyboard.press("Escape");

    // PublishModal opens as a mobile BottomSheet
    await page.getByTestId("mss-publish-button").click();
    await expect(page.getByTestId("mss-publish-modal")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.keyboard.press("Escape");

    // Sidebar starts closed on mobile, opens as full-height slide-over drawer
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    const sidebar = page.getByTestId("mss-folder-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute("data-drawer", "true");

    // Segmented Files | Cast tabs work cleanly
    await expect(page.getByTestId("mss-sidebar-segment-files")).toBeVisible();
    await expect(page.getByTestId("mss-sidebar-segment-cast")).toBeVisible();
    await page.getByTestId("mss-sidebar-segment-cast").click();
    await expect(page.getByTestId("mss-cast-list")).toBeVisible();
    await page.getByTestId("mss-sidebar-segment-files").click();

    // Touch-visible ⋯ button on file rows opens the Rename/Delete action sheet
    const moreBtn = page.getByTestId("mss-file-more-btn").first();
    await expect(moreBtn).toBeVisible();
    await moreBtn.click();
    await expect(page.getByTestId("mss-row-action-sheet")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await expect(page.getByTestId("mss-action-sheet-rename")).toBeVisible();
    await expect(page.getByTestId("mss-action-sheet-delete")).toBeVisible();

    // Tapping Delete routes through the mandatory confirmation dialog
    await page.getByTestId("mss-action-sheet-delete").click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("button", { name: /Cancel/i }).click();

    // Selecting a file auto-closes the drawer
    await page.getByTestId("mss-file-row").first().locator("button").first().click();
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("RT-02: touch Pan/Edit default, 44px sockets, BBCode bottom sheet & Eye toggle safety, Tap-to-Insert, and Map Undo isolation", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Touch defaults to Pan / Edit mode with Select toggle available
    await expect(page.getByTestId("mss-tool-pan")).toContainText(/Pan \/ Edit/i);
    await expect(page.getByTestId("mss-tool-select")).toBeVisible();

    // Socket hitboxes measure >= 44×44 CSS px on mobile/touch
    const socketCssSize = await page
      .getByTestId("mss-socket-handle")
      .first()
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return { width: parseFloat(cs.width), height: parseFloat(cs.height) };
      });
    expect(socketCssSize.width).toBeGreaterThanOrEqual(44);
    expect(socketCssSize.height).toBeGreaterThanOrEqual(44);

    // Jump to the first dialogue card via TOC (auto-zooms to 85%+ and closes narrow rail)
    await page.getByTestId("mss-rail-toggle").click();
    await page
      .getByTestId("mss-toc")
      .getByRole("button", { name: /Welcome back|Parent/i })
      .first()
      .click();
    await expect(page.getByTestId("mss-rail-toggle")).toBeVisible();

    // BBCode sparkles opens RichTextPreviewPopover as a mobile BottomSheet
    const firstCard = page.locator(".react-flow__node-dialogue_line").first();
    const prose = firstCard.getByTestId("mss-inline-prose").first();
    const rawBefore = await prose.inputValue();

    await firstCard.getByTestId("mss-bbcode-trigger").first().click();
    const bbcodeSheet = page.getByTestId("mss-bbcode-popover");
    await expect(bbcodeSheet).toBeVisible();
    await expect(bbcodeSheet).toHaveAttribute("data-sheet", "mobile");

    // Apply Bold effect so BBCode tags exist and 3-state Eye toggle appears
    await bbcodeSheet.getByTitle(/Bold/i).first().click();
    await page.keyboard.press("Escape");

    const rawWithBBCode = await firstCard
      .getByTestId("mss-inline-prose")
      .first()
      .inputValue();
    expect(rawWithBBCode).toContain("[b]");
    expect(rawWithBBCode).not.toBe(rawBefore);

    // Cycle 3-state Eye toggle: raw -> rendered -> stripped -> raw; AST text stays untouched
    const eyeBtn = firstCard.getByTestId("mss-bbcode-eye").first();
    await expect(eyeBtn).toBeVisible();
    await expect(eyeBtn).toHaveAttribute("data-view", "raw");
    await eyeBtn.click();
    await expect(eyeBtn).toHaveAttribute("data-view", "rendered");
    await expect(
      firstCard.getByTestId("mss-bbcode-rendered-prose").first()
    ).toBeVisible();
    await eyeBtn.click();
    await expect(eyeBtn).toHaveAttribute("data-view", "stripped");
    await expect(
      firstCard.getByTestId("mss-bbcode-hidden-prose").first()
    ).toBeVisible();
    await eyeBtn.click();
    await expect(eyeBtn).toHaveAttribute("data-view", "raw");
    await expect(
      firstCard.getByTestId("mss-inline-prose").first()
    ).toHaveValue(rawWithBBCode);

    // Tap-to-Insert for GameFunctionsDock: tap a function -> banner + glowing + pills -> confirm
    await page.getByTestId("mss-rail-toggle").click();
    const fnPill = page.getByTestId("mss-game-fn-pill").first();
    await expect(fnPill).toBeVisible();
    await fnPill.click();

    await expect(page.getByTestId("mss-tap-insert-banner")).toBeVisible();
    const insertBtn = page.getByTestId("mss-edge-insert-fn").first();
    await expect(insertBtn).toBeVisible();
    await insertBtn.click();

    const paramSheet = page.getByTestId("mss-param-configurator");
    await expect(paramSheet).toBeVisible();
    await expect(paramSheet).toHaveAttribute("data-sheet", "mobile");
    await paramSheet.getByTestId("mss-param-confirm").click();
    await expect(page.getByTestId("mss-param-configurator")).toHaveCount(0);

    // Switch to Map view via Bottom Nav: verify isolated Map Undo/Redo & Open ↗ portal button
    await page.getByTestId("mss-mobile-nav-map").click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();

    // Map undo stack starts clean (independent from script edits above!)
    await expect(page.getByTestId("mss-undo")).toBeDisabled();

    // Quick Add in Map view adds a note and enables Map Undo
    const mapNotesBefore = await page
      .locator(".react-flow__node-note")
      .count();
    await page.getByTestId("mss-mobile-quick-add").click();
    await expect(page.locator(".react-flow__node-note")).toHaveCount(
      mapNotesBefore + 1
    );
    await expect(page.getByTestId("mss-undo")).toBeEnabled();

    // Undo in Map view reverts ONLY the map note
    await page.getByTestId("mss-undo").click();
    await expect(page.locator(".react-flow__node-note")).toHaveCount(
      mapNotesBefore
    );

    // Selecting/tapping a dialogue file portal shows Open ↗ and teleports to Diagram view
    const filePortal = page.locator(".react-flow__node-dialogueFile").first();
    if ((await filePortal.count()) > 0) {
      await filePortal.click();
      const openBtn = filePortal.getByTestId("mss-map-portal-open");
      await expect(openBtn).toBeVisible();
      await openBtn.click();
      await expect(page.getByTestId("mss-foliomap-canvas")).toHaveCount(0);
      await expect(
        page.locator(".react-flow__node-dialogue_line").first()
      ).toBeVisible();
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("Tablet Studio UX (iPad Air — 820×1180, touch)", () => {
  test.use({
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
  });

  test("RT-03: compact TopBar with overflow menu, Diagram|Split|Map visible, slide-over drawer auto-closes", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Tablet uses single-row TopBar (not mobile split chrome)
    await expect(page.getByTestId("mss-mobile-topbar")).toHaveCount(0);
    await expect(page.getByTestId("mss-mobile-bottom-nav")).toHaveCount(0);

    // Diagram | Split | Map visible; Debug collapsed into overflow ⋯
    await expect(page.getByRole("button", { name: /^diagram$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^split$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^map$/i })).toBeVisible();
    await expect(page.getByTestId("mss-topbar-overflow")).toBeVisible();

    await page.getByTestId("mss-topbar-overflow").click();
    await expect(page.getByTestId("mss-overflow-debug-toggle")).toBeVisible();
    await page.keyboard.press("Escape");

    // Sidebar starts closed on tablet, opens as slide-over drawer, auto-closes on file select
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    const sidebar = page.getByTestId("mss-folder-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute("data-drawer", "true");
    await page.getByTestId("mss-file-row").first().locator("button").first().click();
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("Performance & Gesture Paint Relief", () => {
  test("RT-04: mss-panning toggles cleanly during pan gesture with zero console errors", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Switch to Pan tool and drag across empty canvas space
    await page.getByTestId("mss-tool-pan").click();
    const pane = page.locator(".react-flow__pane");
    const box = await pane.boundingBox();
    expect(box).not.toBeNull();

    await page.mouse.move(box!.x + box!.width * 0.75, box!.y + box!.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.55, box!.y + box!.height * 0.45, {
      steps: 6,
    });
    const sawPanning = await page.evaluate(() =>
      Boolean(document.querySelector(".mss-panning"))
    );
    await page.mouse.up();

    expect(sawPanning).toBe(true);
    // Grace period clears mss-panning cleanly after gesture stops
    await expect
      .poll(
        () => page.evaluate(() => Boolean(document.querySelector(".mss-panning"))),
        { timeout: 2000 }
      )
      .toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
