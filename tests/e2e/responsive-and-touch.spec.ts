/**
 * Responsive Shell (Phones vs Tablets vs Desktop) & Touch-Native Canvas E2E Suite.
 *
 * Verifies the consolidated 2-tier workspace architecture (`Script | Map | Thoughts`
 * + contextual sub-modes), mutually-exclusive overlay coordinator, Bottom Sheets,
 * 4-tab mobile sidebar, Smartphone Vertical Recipe Stack, and 1-tap touch parity
 * across 390×844, 834×1194, and 1440×900 viewports.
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

  test("RT-01: split chrome, 5-slot bottom nav, 4-tab sidebar, mutual exclusion, action sheets", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Zero horizontal page overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);

    // Minimal mobile TopBar with unified sync split-pill + invariant 3-tab Bottom Nav
    await expect(page.getByTestId("mss-mobile-topbar")).toBeVisible();
    const syncSplit = page.getByTestId("mss-mobile-sync-split");
    await expect(syncSplit).toBeVisible();
    await expect(syncSplit.getByTestId("mss-changes-pill")).toBeVisible();
    await expect(syncSplit.getByTestId("mss-publish-button")).toBeVisible();

    const bottomNav = page.getByTestId("mss-mobile-bottom-nav");
    await expect(bottomNav).toBeVisible();
    await expect(bottomNav.locator("button")).toHaveCount(3);
    await expect(page.getByTestId("mss-mobile-nav-diagram")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-nav-map")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-nav-thoughts")).toBeVisible();

    // Uniform 44px WorkspaceSubHeader holds Script tools + inline Undo/Redo
    const subHeader = page.getByTestId("mss-workspace-subheader");
    await expect(subHeader).toBeVisible();
    const subHeaderBox = (await subHeader.boundingBox())!;
    expect(Math.round(subHeaderBox.height)).toBe(44);
    await expect(subHeader.getByTestId("mss-mobile-nav-functions")).toBeVisible();
    await expect(subHeader.getByTestId("mss-mobile-nav-sim")).toBeVisible();
    await expect(subHeader.getByTestId("mss-rail-toggle")).toBeVisible();
    await expect(subHeader.getByTestId("mss-subheader-history")).toBeVisible();

    // Compact Script canvas dock has zero horizontal overflow inside 390px
    const dockFit = await page.getByTestId("mss-canvas-dock").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    expect(dockFit.left).toBeGreaterThanOrEqual(0);
    expect(dockFit.right).toBeLessThanOrEqual(390);
    expect(dockFit.overflow).toBeLessThanOrEqual(1);

    // Hash route stamps #/script
    expect(await page.evaluate(() => window.location.hash)).toBe("#/script");

    // Split view mode is hidden on phones; Debug lives behind overflow ⋯
    await expect(page.getByRole("button", { name: /^split$/i })).toHaveCount(0);
    await page.getByTestId("mss-topbar-overflow").click();
    await expect(page.getByTestId("mss-topbar-overflow-menu")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await expect(page.getByTestId("mss-overflow-debug-toggle")).toBeVisible();

    // Mutual exclusion: opening Changes dismisses Overflow
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-topbar-overflow-menu")).toHaveCount(0);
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

    // Mutual exclusion between Functions sheet & Sidebar drawer
    await page.getByTestId("mss-mobile-nav-functions").click();
    await expect(page.getByTestId("mss-functions-sheet")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    await expect(page.getByTestId("mss-functions-sheet")).toHaveCount(0);

    // Sidebar opens as a full-height drawer with the 3-pill carousel + footer.
    const sidebar = page.getByTestId("mss-folder-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute("data-drawer", "true");
    await expect(page.getByTestId("mss-sidebar-pill-scripts")).toBeVisible();
    await expect(page.getByTestId("mss-sidebar-pill-maps")).toBeVisible();
    await expect(page.getByTestId("mss-sidebar-pill-thoughts")).toBeVisible();

    await page.getByTestId("mss-open-cast-modal").click();
    await expect(page.getByTestId("mss-cast-modal")).toBeVisible();
    await expect(page.getByTestId("mss-cast-list")).toBeVisible();
    await page.getByTestId("mss-cast-modal-close").click();
    await expect(page.getByTestId("mss-cast-modal")).toHaveCount(0);

    await page.getByTestId("mss-sidebar-pill-thoughts").click();
    await expect(page.getByTestId("mss-formula-create")).toBeVisible();
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await expect(page.getByTestId("mss-map-create")).toBeVisible();
    await page.getByTestId("mss-sidebar-pill-scripts").click();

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

  test("RT-02: touch Pan/Edit default, 44px sockets, BBCode sheet & Eye toggle, Tap-to-Insert, Map add sheet & Undo isolation", async ({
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

    // Jump to the first dialogue card via Contents BottomSheet (auto-zooms to 85%+ and closes)
    const scriptSubHeaderBox = (await page.getByTestId("mss-workspace-subheader").boundingBox())!;
    const scriptHistoryBox = (await page.getByTestId("mss-subheader-history").boundingBox())!;
    await page.getByTestId("mss-rail-toggle").click();
    await expect(page.getByTestId("mss-contents-sheet")).toHaveAttribute("data-sheet", "mobile");
    await page
      .getByTestId("mss-toc")
      .getByRole("button", { name: /Welcome back|Parent/i })
      .first()
      .click();
    await expect(page.getByTestId("mss-contents-sheet")).toHaveCount(0);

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

    // Tap-to-Insert for GameFunctionsDock via WorkspaceSubHeader Functions sheet
    await page.getByTestId("mss-mobile-nav-functions").click();
    await expect(page.getByTestId("mss-functions-sheet")).toHaveAttribute("data-sheet", "mobile");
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

    // Switch to Map view via Bottom Nav: verify hash route, invariant 3-tab nav & aligned sub-header
    await page.getByTestId("mss-mobile-nav-map").click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toBe("#/map");
    await expect(page.getByTestId("mss-mobile-bottom-nav").locator("button")).toHaveCount(3);
    const mapSubHeaderBox = (await page.getByTestId("mss-workspace-subheader").boundingBox())!;
    const mapHistoryBox = (await page.getByTestId("mss-subheader-history").boundingBox())!;
    expect(Math.round(mapSubHeaderBox.y)).toBe(Math.round(scriptSubHeaderBox.y));
    expect(Math.round(mapSubHeaderBox.height)).toBe(44);
    expect(Math.round(mapHistoryBox.x + mapHistoryBox.width)).toBe(
      Math.round(scriptHistoryBox.x + scriptHistoryBox.width)
    );

    // Map undo stack starts clean (independent from script edits above!)
    await expect(page.getByTestId("mss-undo")).toBeDisabled();

    // Sub-header "+ Add" opens the mobile Map Add BottomSheet
    const mapNotesBefore = await page
      .locator(".react-flow__node-note")
      .count();
    await page.getByTestId("mss-mobile-quick-add").click();
    await expect(page.getByTestId("mss-map-add-sheet")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.getByTestId("mss-map-sheet-add-note").click();
    await expect(page.getByTestId("mss-map-add-sheet")).toHaveCount(0);
    await expect(page.locator(".react-flow__node-note")).toHaveCount(
      mapNotesBefore + 1
    );
    await expect(page.getByTestId("mss-undo")).toBeEnabled();

    // Undo in Map view reverts ONLY the map note
    await page.getByTestId("mss-undo").click();
    await expect(page.locator(".react-flow__node-note")).toHaveCount(
      mapNotesBefore
    );

    // Map Tools sheet opens from WorkspaceSubHeader Tools button
    await page.getByTestId("mss-mobile-nav-map-tools").click();
    await expect(page.getByTestId("mss-map-tools-sheet")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.keyboard.press("Escape");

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

  test("RT-05: Thought Connections mobile Vertical Recipe Stack, sheets, mutual exclusion, 1:1 Benchmark, Graph toggle & Open teleport", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Record Script sub-header geometry before switching to Thoughts
    const scriptSubHeaderBox = (await page.getByTestId("mss-workspace-subheader").boundingBox())!;
    const scriptHistoryBox = (await page.getByTestId("mss-subheader-history").boundingBox())!;

    // Switch to Thoughts workspace via Bottom Nav
    await page.getByTestId("mss-mobile-nav-thoughts").click();
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toBe("#/thoughts");
    await expect(page.getByTestId("mss-mobile-bottom-nav").locator("button")).toHaveCount(3);
    const thoughtsSubHeaderBox = (await page.getByTestId("mss-workspace-subheader").boundingBox())!;
    const thoughtsHistoryBox = (await page.getByTestId("mss-subheader-history").boundingBox())!;
    expect(Math.round(thoughtsSubHeaderBox.y)).toBe(Math.round(scriptSubHeaderBox.y));
    expect(Math.round(thoughtsSubHeaderBox.height)).toBe(44);
    expect(Math.round(thoughtsHistoryBox.x + thoughtsHistoryBox.width)).toBe(
      Math.round(scriptHistoryBox.x + scriptHistoryBox.width)
    );

    // Create a Question from the empty state
    await page.getByTestId("mss-formula-empty-create").click();
    await expect(page.getByTestId("mss-mobile-recipe-stack")).toBeVisible();

    // Inline linter and .tres pills live inside the recipe section bar
    const recipeBar = page.getByTestId("mss-mobile-stack-recipe-bar");
    await expect(recipeBar).toBeVisible();
    await expect(recipeBar.getByTestId("mss-formula-mobile-linter-btn")).toBeVisible();
    await expect(recipeBar.getByTestId("mss-formula-tres-preview-btn")).toBeVisible();

    // Zero horizontal overflow in Stack mode
    const stackOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(stackOverflow).toBe(true);

    // Open Words Bank BottomSheet and add 2 thoughts
    await page.getByTestId("mss-mobile-nav-words").click();
    await expect(page.getByTestId("mss-thought-catalog-sheet")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.getByTestId("mss-catalog-add-thought").click();
    await page.getByTestId("mss-catalog-add-thought").click();

    // Mutual exclusion: tapping Play closes Words sheet and opens Benchmark sheet
    await page.getByTestId("mss-mobile-nav-play").click();
    await expect(page.getByTestId("mss-thought-catalog-sheet")).toHaveCount(0);
    await expect(page.getByTestId("mss-benchmark-sheet")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    await page.getByTestId("mss-bench-close").click();
    await expect(page.getByTestId("mss-benchmark-sheet")).toHaveCount(0);

    // Add a mix recipe in the Vertical Stack
    await page.getByTestId("mss-mobile-stack-add-mix").click();
    const card = page.getByTestId("mss-mobile-recipe-card").first();
    await expect(card).toBeVisible();

    // Slot A picker opens as BottomSheet -> pick first thought
    await card.getByTestId("mss-formula-slot-a").click();
    const slotSheetA = page.getByTestId("mss-slot-picker-sheet");
    await expect(slotSheetA).toHaveAttribute("data-sheet", "mobile");
    await slotSheetA.getByRole("button", { name: /New Word 1/i }).click();
    await expect(page.getByTestId("mss-slot-picker-sheet")).toHaveCount(0);

    // Slot B picker opens as BottomSheet -> pick second thought
    await card.getByTestId("mss-formula-slot-b").click();
    const slotSheetB = page.getByTestId("mss-slot-picker-sheet");
    await expect(slotSheetB).toHaveAttribute("data-sheet", "mobile");
    await slotSheetB.getByRole("button", { name: /New Word 2/i }).click();

    // Link .dialogue branch via BottomSheet -> pick Intro.dialogue
    await card.getByTestId("mss-formula-link-branch-btn").click();
    const branchSheet = page.getByTestId("mss-branch-picker-sheet");
    await expect(branchSheet).toHaveAttribute("data-sheet", "mobile");
    await branchSheet
      .getByTestId("mss-branch-picker-row")
      .filter({ hasText: "Intro.dialogue" })
      .first()
      .click();
    await expect(page.getByTestId("mss-branch-picker-sheet")).toHaveCount(0);

    // Open 1:1 Benchmark sheet -> tap 2 chips -> verify T1 match -> tap slotted chip to return
    await page.getByTestId("mss-mobile-nav-play").click();
    const benchSheet = page.getByTestId("mss-benchmark-sheet");
    await expect(benchSheet).toBeVisible();
    await benchSheet.getByTestId("mss-bench-chip").first().click();
    await benchSheet.getByTestId("mss-bench-chip").first().click();
    await expect(benchSheet.getByTestId("mss-bench-preview")).toContainText(/T1/i);

    // Tap slotted left chip to return it to the bubble
    await benchSheet
      .getByTestId("mss-bench-slot-left")
      .getByRole("button")
      .first()
      .click();
    await expect(benchSheet.getByTestId("mss-bench-chip")).toHaveCount(1);
    await page.getByTestId("mss-bench-close").click();

    // Toggle Stack -> Graph -> Stack
    await page.getByTestId("mss-formula-mobile-view-graph").click();
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();
    const graphOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(graphOverflow).toBe(true);
    // Compact floating toolbar fits inside the 390px phone viewport with no
    // clipping or horizontal scrolling; secondary tools stay tucked.
    const mobileToolbarFit = await page
      .getByTestId("mss-formula-toolbar")
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          left: r.left,
          right: r.right,
          overflow: el.scrollWidth - el.clientWidth,
        };
      });
    expect(mobileToolbarFit.left).toBeGreaterThanOrEqual(0);
    expect(mobileToolbarFit.right).toBeLessThanOrEqual(391);
    expect(mobileToolbarFit.overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("mss-formula-add-note")).toHaveCount(0);
    await page.getByTestId("mss-formula-mobile-view-stack").click();
    await expect(page.getByTestId("mss-mobile-recipe-stack")).toBeVisible();

    // Tap Open ↗ to teleport straight back to Script Diagram, then browser Back restores Thoughts Stack
    await card.getByTestId("mss-mobile-recipe-open").click();
    await expect(page.getByTestId("mss-formula-workspace")).toHaveCount(0);
    expect(await page.evaluate(() => window.location.hash)).toBe("#/script");
    await expect(
      page.locator(".react-flow__node-dialogue_line").first()
    ).toBeVisible();

    await page.goBack();
    expect(await page.evaluate(() => window.location.hash)).toBe("#/thoughts");
    await expect(page.getByTestId("mss-mobile-recipe-stack")).toBeVisible();
    await expect(page.getByTestId("mss-mobile-recipe-card").first()).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("Tablet Studio UX (iPad — 834×1194, touch)", () => {
  test.use({
    viewport: { width: 834, height: 1194 },
    hasTouch: true,
  });

  test("RT-03: single-row TopBar, Script|Map|Thoughts + contextual Diagram|Split, Debug in overflow, mutually exclusive drawers", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    // Tablet uses single-row TopBar (not mobile split chrome)
    await expect(page.getByTestId("mss-mobile-topbar")).toHaveCount(0);
    await expect(page.getByTestId("mss-mobile-bottom-nav")).toHaveCount(0);

    // Verify TopBar stays single-row with zero vertical wrapping
    const topBarHeight = await page
      .locator("header")
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(topBarHeight).toBeLessThanOrEqual(60);

    // Primary workspaces in TopBar + contextual Script sub-modes
    await expect(page.getByTestId("mss-workspace-script")).toBeVisible();
    await expect(page.getByTestId("mss-workspace-map")).toBeVisible();
    await expect(page.getByTestId("mss-workspace-thoughts")).toBeVisible();
    await expect(page.getByTestId("mss-script-submode-bar")).toBeVisible();
    await expect(page.getByRole("button", { name: /^diagram$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^split$/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^debug$/i })).toHaveCount(0);

    // Debug and Theme live in overflow ⋯
    await page.getByTestId("mss-topbar-overflow").click();
    await expect(page.getByTestId("mss-overflow-debug-toggle")).toBeVisible();
    await expect(
      page.getByTestId("mss-topbar-overflow-menu").getByLabel("Theme")
    ).toBeVisible();
    await page.keyboard.press("Escape");

    // Sidebar starts closed on tablet, opens as slide-over drawer, auto-closes on file select
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    const sidebar = page.getByTestId("mss-folder-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(sidebar).toHaveAttribute("data-drawer", "true");
    await page.getByTestId("mss-file-row").first().locator("button").first().click();
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);

    // Mutual exclusion between Left Sidebar and Words Bank drawers in Thoughts workspace
    await page.getByTestId("mss-workspace-thoughts").click();
    await page.getByTestId("mss-formula-empty-create").click();
    await page.getByTestId("mss-formula-words-toggle").click();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();
    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("RT-09: tablet 834px keeps the compact toolbar unclipped with zero horizontal overflow and expands secondary tools behind ⋯ Tools", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    await page.getByTestId("mss-workspace-thoughts").click();
    await page.getByTestId("mss-formula-empty-create").click();
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();

    // Zero horizontal overflow on the tablet viewport.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);

    // Compact toolbar default: primary tools visible, secondary tucked.
    const toolbar = page.getByTestId("mss-formula-toolbar");
    await expect(toolbar).toHaveAttribute("data-compact", "true");
    await expect(page.getByTestId("mss-formula-add-mix")).toBeVisible();
    await expect(page.getByTestId("mss-formula-words-toggle")).toBeVisible();
    await expect(page.getByTestId("mss-formula-add-note")).toHaveCount(0);

    const fit = await toolbar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    expect(fit.left).toBeGreaterThanOrEqual(0);
    expect(fit.right).toBeLessThanOrEqual(834);
    expect(fit.overflow).toBeLessThanOrEqual(1);

    // ⋯ Tools expands the secondary group; + Note then adds a sticky note.
    await page.getByTestId("mss-formula-tools-toggle").click();
    await expect(page.getByTestId("mss-formula-add-note")).toBeVisible();
    await page.getByTestId("mss-formula-add-note").click();
    await expect(page.getByTestId("mss-formula-note-node")).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("Desktop Studio UX (1440×900) & Gesture Paint Relief", () => {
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

  test("RT-06: single-row TopBar, Script|Map|Thoughts, contextual Diagram|Split|Debug, docked sidebar + Words Bank + 3-col canvas", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const topBarHeight = await page
      .locator("header")
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(topBarHeight).toBeLessThanOrEqual(60);

    await expect(page.getByTestId("mss-workspace-script")).toBeVisible();
    await expect(page.getByTestId("mss-workspace-map")).toBeVisible();
    await expect(page.getByTestId("mss-workspace-thoughts")).toBeVisible();
    await expect(page.getByTestId("mss-script-submode-bar")).toBeVisible();
    await expect(page.getByRole("button", { name: "diagram", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "split", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "debug", exact: true })).toBeVisible();

    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();

    await page.getByTestId("mss-workspace-thoughts").click();
    await page.getByTestId("mss-formula-empty-create").click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("RT-07: Focus / Declutter mode collapses sidebar + Words + Live Mix Tester, restores them on toggle-off, and drives the compact toolbar", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByTestId("mss-workspace-thoughts").click();
    await page.getByTestId("mss-formula-empty-create").click();
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();

    // Baseline: sidebar + Words panel + Live Mix Tester body are all open.
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();
    await expect(page.getByTestId("mss-sim-question-select")).toBeVisible();

    // Compact toolbar by default: secondary tools tucked behind ⋯ Tools.
    const focusBtn = page.getByTestId("mss-focus-toggle");
    const toolsBtn = page.getByTestId("mss-formula-tools-toggle");
    const toolbar = page.getByTestId("mss-formula-toolbar");
    await expect(toolbar).toHaveAttribute("data-compact", "true");
    await expect(page.getByTestId("mss-formula-add-note")).toHaveCount(0);
    await expect(page.getByTestId("mss-formula-tres-preview-btn")).toHaveCount(0);

    // ⋯ Tools expands all secondary tools and persists the preference.
    await toolsBtn.click();
    await expect(toolbar).toHaveAttribute("data-compact", "false");
    await expect(page.getByTestId("mss-formula-add-note")).toBeVisible();
    await expect(page.getByTestId("mss-formula-tres-preview-btn")).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.localStorage.getItem("foliolit.formulaToolbarCompact")
      )
    ).toBe("0");
    await toolsBtn.click();
    await expect(toolbar).toHaveAttribute("data-compact", "true");
    await expect(page.getByTestId("mss-formula-add-note")).toHaveCount(0);

    // ── Enter Focus mode via the toolbar button ─────────────────────────────
    await focusBtn.click();
    await expect(focusBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await expect(page.getByTestId("mss-thought-catalog")).toHaveCount(0);
    await expect(page.getByTestId("mss-formula-simulator-bar")).toBeVisible();
    await expect(page.getByTestId("mss-sim-question-select")).toHaveCount(0);
    // Toolbar is forced compact and the Tools expander is hidden in Focus.
    await expect(toolbar).toHaveAttribute("data-compact", "true");
    await expect(toolsBtn).toHaveCount(0);
    await expect(page.getByTestId("mss-formula-add-mix")).toBeVisible();
    // Canvas stays interactive.
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();

    // Shift+F inside a text field must NOT toggle Focus (native typing safe).
    await page.getByLabel("Question name").click();
    await page.keyboard.press("Shift+F");
    await expect(focusBtn).toHaveAttribute("aria-pressed", "true");

    // Shift+F exits Focus mode and restores every previously open panel.
    await page
      .getByLabel("Question name")
      .evaluate((el) => (el as HTMLElement).blur());
    await page.keyboard.press("Shift+F");
    await expect(focusBtn).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();
    await expect(page.getByTestId("mss-sim-question-select")).toBeVisible();
    await expect(toolsBtn).toBeVisible();

    // Entering Focus with expanded toolbar pref still forces compact; exit restores expanded.
    await toolsBtn.click();
    await expect(toolbar).toHaveAttribute("data-compact", "false");
    await focusBtn.click();
    await expect(toolbar).toHaveAttribute("data-compact", "true");
    await expect(page.getByTestId("mss-formula-add-note")).toHaveCount(0);
    await focusBtn.click();
    await expect(toolbar).toHaveAttribute("data-compact", "false");
    await expect(page.getByTestId("mss-formula-add-note")).toBeVisible();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();

    // Leaving the Thoughts workspace auto-exits Focus mode.
    await focusBtn.click();
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await page.getByTestId("mss-workspace-script").click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("Landscape Tablet / Compact Desktop UX (1180×820)", () => {
  test.use({ viewport: { width: 1180, height: 820 } });

  test("RT-08: medium-desktop Thoughts defaults the Live Mix Tester collapsed, fits the compact toolbar, zero overflow, and Focus reclaims the canvas", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    await page.getByTestId("mss-workspace-thoughts").click();
    await page.getByTestId("mss-formula-empty-create").click();
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();

    // Zero horizontal page overflow at 1180px.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(overflow).toBe(true);

    // Medium desktop (1024–1366): Live Mix Tester starts collapsed (header only).
    await expect(page.getByTestId("mss-formula-simulator-bar")).toBeVisible();
    await expect(page.getByTestId("mss-sim-question-select")).toHaveCount(0);
    // Expanding the drawer works on demand.
    await page.getByTestId("mss-sim-collapse-toggle").click();
    await expect(page.getByTestId("mss-sim-question-select")).toBeVisible();
    await page.getByTestId("mss-sim-collapse-toggle").click();
    await expect(page.getByTestId("mss-sim-question-select")).toHaveCount(0);

    // Compact toolbar fits within the viewport with no scroll overflow.
    const toolbarFit = await page
      .getByTestId("mss-formula-toolbar")
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          left: r.left,
          right: r.right,
          overflow: el.scrollWidth - el.clientWidth,
        };
      });
    expect(toolbarFit.left).toBeGreaterThanOrEqual(0);
    expect(toolbarFit.right).toBeLessThanOrEqual(1180);
    expect(toolbarFit.overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("mss-formula-toolbar")).toHaveAttribute(
      "data-compact",
      "true"
    );

    // Focus mode collapses the remaining side panels in 1 click; exit restores.
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();
    await page.getByTestId("mss-focus-toggle").click();
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    await expect(page.getByTestId("mss-thought-catalog")).toHaveCount(0);
    await expect(page.getByTestId("mss-formula-question-node")).toBeVisible();
    await page.getByTestId("mss-focus-toggle").click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    await expect(page.getByTestId("mss-thought-catalog")).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
