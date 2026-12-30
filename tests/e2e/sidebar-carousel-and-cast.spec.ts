/**
 * Screen 1 / Screen 2 redesign coverage:
 *  - 3-pill carousel sidebar (Scripts / Maps / Thoughts) + contextual filters
 *  - shared CastRegistryModal from both sidebar footer and #/files
 *  - #/files domain tabs with Maps / Thoughts projections (no JSON sidecars)
 *  - 390×844 zero horizontal overflow for the mobile drawer and #/files
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(
  page: Page,
  viewport = { width: 1440, height: 900 }
) {
  await page.setViewportSize(viewport);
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

async function openGallery(page: Page) {
  await page.getByTestId("mss-open-file-system").click();
  await expect(page.getByTestId("mss-files-gallery")).toBeVisible();
  await expect(page).toHaveURL(/#\/files$/);
}

async function castCount(text: string | null): Promise<number> {
  const match = text?.match(/Cast \((\d+)\)/);
  if (!match) throw new Error(`Cast count missing from "${text}"`);
  return Number(match[1]);
}

test.describe("3-pill sidebar carousel + shared Cast modal + gallery domains", () => {
  test("CAR-01: sidebar pills slide the carousel and swap contextual filter/actions", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    const scriptsPill = page.getByTestId("mss-sidebar-pill-scripts");
    const mapsPill = page.getByTestId("mss-sidebar-pill-maps");
    const thoughtsPill = page.getByTestId("mss-sidebar-pill-thoughts");
    await expect(scriptsPill).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("mss-sidebar-filter")).toHaveAttribute(
      "placeholder",
      "Filter scripts (Cmd/Ctrl + K)..."
    );
    await expect(page.getByTestId("mss-new-file-btn")).toBeVisible();
    await expect(page.getByTestId("mss-new-folder-btn")).toBeVisible();
    await expect(page.getByTestId("mss-map-create")).toHaveCount(0);
    await expect(page.getByTestId("mss-formula-create")).toHaveCount(0);

    await mapsPill.click();
    await expect(mapsPill).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("mss-sidebar-filter")).toHaveAttribute(
      "placeholder",
      "Filter maps (Cmd/Ctrl + K)..."
    );
    await expect(page.getByTestId("mss-map-create")).toBeVisible();
    await expect(page.getByTestId("mss-new-file-btn")).toHaveCount(0);
    await expect(page.getByTestId("mss-sidebar-slide-scripts")).toHaveAttribute(
      "aria-hidden",
      "true"
    );
    await expect(page.getByTestId("mss-sidebar-slide-maps")).toHaveAttribute(
      "aria-hidden",
      "false"
    );
    await expect(page.getByTestId("mss-sidebar-carousel-track")).toHaveCSS(
      "transform",
      /matrix/
    );
    const mapsTransform = await page
      .getByTestId("mss-sidebar-carousel-track")
      .evaluate((el) => (el as HTMLElement).style.transform);
    expect(mapsTransform).toContain("-33.333");

    await thoughtsPill.click();
    await expect(thoughtsPill).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("mss-sidebar-filter")).toHaveAttribute(
      "placeholder",
      "Filter questions (Cmd/Ctrl + K)..."
    );
    await expect(page.getByTestId("mss-tag-bank-btn")).toBeVisible();
    await expect(page.getByTestId("mss-formula-create")).toBeVisible();
    await expect(page.getByTestId("mss-map-create")).toHaveCount(0);
    const thoughtsTransform = await page
      .getByTestId("mss-sidebar-carousel-track")
      .evaluate((el) => (el as HTMLElement).style.transform);
    expect(thoughtsTransform).toContain("-66.666");

    // Edge affordance + footer are present; dots reflect the active slide.
    await expect(page.getByTestId("mss-sidebar-carousel-affordance")).toBeVisible();
    await expect(
      page.getByTestId("mss-sidebar-carousel-dot-thoughts")
    ).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("mss-open-cast-modal")).toBeVisible();
    await expect(page.getByTestId("mss-open-api-schema")).toBeVisible();
    // Old inline accordions / four-tab mobile bar are gone.
    await expect(page.getByTestId("mss-cast-toggle")).toHaveCount(0);
    await expect(page.getByTestId("mss-map-toggle")).toHaveCount(0);
    await expect(page.getByTestId("mss-formula-toggle")).toHaveCount(0);
    await expect(page.getByTestId("mss-sidebar-segment-files")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("CAR-02: Cast (N) opens the shared modal from sidebar + #/files, keeps child-select, and increments live", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);

    const sidebarCast = page.getByTestId("mss-open-cast-modal");
    const before = await castCount(await sidebarCast.textContent());
    await sidebarCast.click();
    await expect(page.getByTestId("mss-cast-modal")).toBeVisible();
    await expect(page.getByTestId("mss-cast-repo-caption")).toContainText(
      "characters.foliocast"
    );
    await expect(page.getByTestId("mss-cast-helper")).toContainText(
      "token_child_id"
    );
    const existingSelects = await page
      .getByTestId("mss-cast-child-select")
      .count();
    expect(existingSelects).toBeGreaterThan(0);
    await page.getByTestId("mss-cast-new-name").fill("Sidebar Ghost");
    await page.getByTestId("mss-cast-add").click();
    await expect(
      page.getByTestId("mss-cast-entry").filter({ hasText: "Sidebar Ghost" })
    ).toHaveCount(1);
    await expect(sidebarCast).toHaveText(`Cast (${before + 1})`);
    // Escape closes the modal.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-cast-modal")).toHaveCount(0);

    await openGallery(page);
    const galleryCast = page.getByTestId("mss-gallery-open-cast-modal");
    await expect(galleryCast).toHaveText(`Cast (${before + 1})`);
    await galleryCast.click();
    await expect(page.getByTestId("mss-cast-modal")).toBeVisible();
    await expect(
      page.getByTestId("mss-cast-entry").filter({ hasText: "Sidebar Ghost" })
    ).toHaveCount(1);
    await expect(
      page.getByTestId("mss-cast-entry").first().getByTestId(
        "mss-cast-child-select"
      )
    ).toBeVisible();
    await page.getByTestId("mss-cast-new-name").fill("Gallery Ghost");
    await page.getByTestId("mss-cast-add").click();
    await expect(
      page.getByTestId("mss-cast-entry").filter({ hasText: "Gallery Ghost" })
    ).toHaveCount(1);
    await expect(galleryCast).toHaveText(`Cast (${before + 2})`);
    // Backdrop click closes the shared modal.
    await page
      .getByTestId("mss-cast-modal-backdrop")
      .click({ position: { x: 4, y: 4 } });
    await expect(page.getByTestId("mss-cast-modal")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("CAR-03: #/files domain pills show Maps + Thoughts projections without leaking JSON sidecars", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await openGallery(page);

    // Scripts domain exposes script/folder creation; maps/thoughts are hidden.
    await expect(page.getByTestId("mss-gallery-domain-scripts")).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(page.getByTestId("mss-files-new-script")).toBeVisible();
    await expect(page.getByTestId("mss-files-new-folder")).toBeVisible();
    await expect(page.getByTestId("mss-files-new-map")).toHaveCount(0);

    // Maps domain: the confirm-dropdown creates a Normal Story Map (agnostic)
    // and immediately opens it; the Week Flow palette stays hidden.
    await page.getByTestId("mss-gallery-domain-maps").click();
    await expect(page.getByTestId("mss-files-new-map")).toBeVisible();
    await expect(page.getByTestId("mss-files-new-script")).toHaveCount(0);
    await page.getByTestId("mss-files-new-map").click();
    await page.getByTestId("mss-gallery-create-input").fill("Planning Map");
    await page.getByTestId("mss-gallery-create-save").click();
    await expect(page.getByTestId("mss-gallery-map-create-menu")).toBeVisible();
    await page.getByTestId("mss-gallery-map-create-normal").click();
    await expect(page).toHaveURL(/#\/map$/);
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveAttribute(
      "data-map-mode",
      "agnostic"
    );
    await expect(page.getByTestId("mss-map-week-palette")).toHaveCount(0);
    await expect(page.getByText(/drag a script \/ folder/i)).toBeVisible();

    // Create a Week Template the same way; it opens with the palette visible.
    await openGallery(page);
    await page.getByTestId("mss-gallery-domain-maps").click();
    await page.getByTestId("mss-files-new-map").click();
    await page.getByTestId("mss-gallery-create-input").fill("Week Plan");
    await page.getByTestId("mss-gallery-create-input").press("Enter");
    await expect(page.getByTestId("mss-gallery-map-create-menu")).toBeVisible();
    await page.getByTestId("mss-gallery-map-create-week").click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toHaveAttribute(
      "data-map-mode",
      "week_flow"
    );
    await expect(page.getByTestId("mss-map-week-palette")).toBeVisible();
    // Week Template is pre-seeded with the 5 starter anchors + starter wires.
    await expect(page.getByTestId("mss-map-milestone-node")).toHaveCount(4);
    await expect(page.getByTestId("mss-map-hub-node")).toHaveCount(1);
    await expect(page.locator("path.mss-map-edge-path")).toHaveCount(4);

    // Both projections appear as cards with clear mode badges and no sidecars.
    await openGallery(page);
    await page.getByTestId("mss-gallery-domain-maps").click();
    const normalCard = page
      .getByTestId("mss-gallery-map-card")
      .filter({ hasText: "Planning Map" });
    await expect(normalCard).toHaveCount(1);
    await expect(normalCard.getByTestId("mss-gallery-map-mode")).toHaveText(
      "Notes"
    );
    await expect(normalCard.getByTestId("mss-gallery-map-count")).toContainText(
      "0 nodes"
    );
    const weekCard = page
      .getByTestId("mss-gallery-map-card")
      .filter({ hasText: "Week Plan" });
    await expect(weekCard).toHaveCount(1);
    await expect(weekCard.getByTestId("mss-gallery-map-mode")).toHaveText(
      "Week Flow"
    );
    await expect(page.getByText(/\.foliomap\b/)).toHaveCount(0);

    // Thoughts domain: create a question (routes to #/thoughts), then return.
    await page.getByTestId("mss-gallery-domain-thoughts").click();
    await expect(page.getByTestId("mss-gallery-tag-bank")).toBeVisible();
    await expect(page.getByTestId("mss-files-new-question")).toBeVisible();
    await expect(page.getByTestId("mss-files-new-map")).toHaveCount(0);
    await page.getByTestId("mss-files-new-question").click();
    await page.getByTestId("mss-gallery-create-input").fill("Gallery Question");
    await page.getByTestId("mss-gallery-create-input").press("Enter");
    await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();

    await openGallery(page);
    await page.getByTestId("mss-gallery-domain-thoughts").click();
    const thoughtCard = page
      .getByTestId("mss-gallery-thought-card")
      .filter({ hasText: "Gallery Question" });
    await expect(thoughtCard).toHaveCount(1);
    await expect(
      thoughtCard.getByTestId("mss-gallery-thought-recipe-count")
    ).toContainText("0 recipes");
    await expect(page.getByText(/thought_formulas\.folioformula/)).toHaveCount(
      0
    );

    // Maps stay out of Scripts; raw sidecars never become script cards.
    await page.getByTestId("mss-gallery-domain-scripts").click();
    await expect(
      page
        .getByTestId("mss-gallery-script-card")
        .filter({ hasText: /Planning Map|Gallery Question|\.foliomap/ })
    ).toHaveCount(0);

    // Open from a projection card routes into the real workspace.
    await page.getByTestId("mss-gallery-domain-maps").click();
    await page.getByTestId("mss-gallery-map-open").first().click();
    await expect(page).toHaveURL(/#\/map$/);
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("CAR-04: 390×844 mobile drawer and #/files have zero horizontal overflow", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page, { width: 390, height: 844 });
    const noOverflow = async () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      );

    await page.getByRole("button", { name: /Toggle Folders/i }).click();
    await expect(page.getByTestId("mss-folder-sidebar")).toBeVisible();
    expect(await noOverflow()).toBe(true);
    await expect(page.getByTestId("mss-sidebar-pill-scripts")).toBeVisible();

    await page.getByTestId("mss-sidebar-pill-maps").click();
    expect(await noOverflow()).toBe(true);
    await page.getByTestId("mss-sidebar-pill-thoughts").click();
    expect(await noOverflow()).toBe(true);

    // Mobile cast modal renders as a BottomSheet and stays overflow-free.
    await page.getByTestId("mss-open-cast-modal").click();
    await expect(page.getByTestId("mss-cast-modal")).toHaveAttribute(
      "data-sheet",
      "mobile"
    );
    expect(await noOverflow()).toBe(true);
    await page.getByTestId("mss-cast-modal-close").click();
    await expect(page.getByTestId("mss-cast-modal")).toHaveCount(0);

    await openGallery(page);
    await expect(page.getByTestId("mss-folder-sidebar")).toHaveCount(0);
    expect(await noOverflow()).toBe(true);
    await expect(page.getByTestId("mss-gallery-domain-scripts")).toBeVisible();
    await page.getByTestId("mss-gallery-domain-maps").click();
    expect(await noOverflow()).toBe(true);
    await page.getByTestId("mss-gallery-domain-thoughts").click();
    expect(await noOverflow()).toBe(true);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("CAR-05: sidebar + New Map requires confirm-dropdown choice, guards duplicates/empty, and opens the chosen mode", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await enterSandbox(page);
    await page.getByTestId("mss-sidebar-pill-maps").click();
    await page.getByTestId("mss-map-create").click();

    const input = page.getByTestId("mss-map-name-input");
    const confirm = page.getByTestId("mss-map-create-confirm");
    await expect(input).toBeFocused();
    await expect(confirm).toBeDisabled();

    // Enter never silently creates: it opens + focuses the 2-option dropdown.
    await input.fill("act-2");
    await expect(confirm).toBeEnabled();
    await input.press("Enter");
    await expect(page.getByTestId("mss-map-create-menu")).toBeVisible();
    await expect(page.getByTestId("mss-map-create-normal")).toBeFocused();
    await expect(page.getByTestId("mss-map-create-normal")).toContainText(
      "Pure planning notes & dialogue portals"
    );
    await expect(page.getByTestId("mss-map-create-week")).toContainText(
      "Pre-seeded Week architecture (planning only)"
    );

    // ArrowDown moves to Week Template; Enter confirms and opens it.
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("mss-map-create-week")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/map$/);
    const canvas = page.getByTestId("mss-foliomap-canvas");
    await expect(canvas).toHaveAttribute("data-map-mode", "week_flow");
    await expect(page.getByTestId("mss-map-week-palette")).toBeVisible();
    const paletteRadius = await page
      .getByTestId("mss-map-week-palette")
      .evaluate((el) => getComputedStyle(el).borderRadius);
    expect(paletteRadius).toBe("14px");
    const weekRow = page
      .getByTestId("mss-map-row")
      .filter({ hasText: "act-2" });
    await expect(weekRow.getByTestId("mss-map-mode-badge")).toHaveText(
      "Week Flow"
    );

    // Duplicate and blank names disable the confirm trigger with inline hint.
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("act-2");
    await expect(page.getByTestId("mss-map-create-confirm")).toBeDisabled();
    await expect(page.getByTestId("mss-map-create-error")).toContainText(
      /already exists/i
    );
    await page.getByTestId("mss-map-name-input").fill("   ");
    await expect(page.getByTestId("mss-map-create-confirm")).toBeDisabled();

    // Escape closes the inline bar with no side effects.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-map-name-input")).toHaveCount(0);
    await expect(page.getByTestId("mss-map-row")).toHaveCount(1);

    // Outside click closes the inline bar without creating a map.
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("unsaved-map");
    await page.mouse.click(900, 650);
    await expect(page.getByTestId("mss-map-name-input")).toHaveCount(0);
    await expect(page.getByTestId("mss-map-row")).toHaveCount(1);

    // Normal Story Map creates with agnostic mode and hides Week Flow chrome.
    await page.getByTestId("mss-map-create").click();
    await page.getByTestId("mss-map-name-input").fill("normal-notes");
    await page.getByTestId("mss-map-create-confirm").click();
    await page.getByTestId("mss-map-create-normal").click();
    await expect(canvas).toHaveAttribute("data-map-mode", "agnostic");
    await expect(page.getByTestId("mss-map-week-palette")).toHaveCount(0);
    await expect(page.getByText(/drag a script \/ folder/i)).toBeVisible();
    await expect(
      page
        .getByTestId("mss-map-row")
        .filter({ hasText: "normal-notes" })
        .getByTestId("mss-map-mode-badge")
    ).toHaveText("Notes");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
