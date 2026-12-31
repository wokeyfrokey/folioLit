import { expect, test, type Page } from "@playwright/test";

function trackErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  return { consoleErrors, pageErrors };
}

async function openSandboxDiagram(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try Offline Sandbox" }).click();
  await page.getByTestId("mss-submode-diagram").click();
  await expect(page.getByTestId("mss-dialogue-row").first()).toBeVisible();
}

async function addCustomCameraTagOnRow(page: Page, rowIndex: number, value: string, createType = false) {
  const row = page.getByTestId("mss-dialogue-row").nth(rowIndex);
  await row.getByTestId("mss-add-tag-btn").click();
  const popover = page.getByTestId("mss-tag-popover");
  await expect(popover).toBeVisible();
  if (createType) {
    await popover.getByTestId("mss-tag-type-select").selectOption("__new__");
    await popover.getByTestId("mss-inline-new-type-key").fill("camera");
    await popover.getByTestId("mss-inline-new-type-label").fill("Camera");
    await popover.getByTestId("mss-inline-new-type-save").click();
    await expect(popover.getByTestId("mss-tag-type-select")).toHaveValue("camera");
  } else {
    await popover.getByTestId("mss-tag-type-select").selectOption("camera");
  }
  await popover.getByTestId("mss-tag-value-input").fill(value);
  await expect(popover.getByTestId("mss-tag-preview")).toContainText(`[#camera:${value}]`);
  await popover.getByTestId("mss-tag-submit").click();
  await expect(popover).toHaveCount(0);
}

test.describe("Structured Dialogue Tags (`tags.foliotags`)", () => {
  test("TAGS-01: creates custom type from + Tag popover, updates sidebar count, and reuses on line 2", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await openSandboxDiagram(page);

    const tagsBtn = page.getByTestId("mss-open-tags-modal");
    await expect(tagsBtn).toContainText("Tags (5)");

    await addCustomCameraTagOnRow(page, 0, "pan", true);

    // Tinted two-part pill appears on line 1, sidebar count updates to 6.
    const line1Pill = page
      .getByTestId("mss-dialogue-row")
      .nth(0)
      .locator('[data-testid="mss-tag-pill"][data-tag-raw="camera:pan"]');
    await expect(line1Pill).toBeVisible();
    await expect(line1Pill).toHaveAttribute("data-tag-type", "camera");
    await expect(line1Pill).toContainText("camera:");
    await expect(line1Pill).toContainText("pan");
    await expect(tagsBtn).toContainText("Tags (6)");

    // Custom type appears in Tags Manager.
    await tagsBtn.click();
    const modal = page.getByTestId("mss-tags-modal");
    await expect(modal).toBeVisible();
    await expect(
      modal.locator('[data-testid="mss-tag-type-row"][data-type-key="camera"]')
    ).toBeVisible();
    await page.getByTestId("mss-tags-modal-close").click();
    await expect(modal).toHaveCount(0);

    // Immediately selectable on line 2 without reloading.
    await addCustomCameraTagOnRow(page, 1, "zoom", false);
    const line2Pill = page
      .getByTestId("mss-dialogue-row")
      .nth(1)
      .locator('[data-testid="mss-tag-pill"][data-tag-raw="camera:zoom"]');
    await expect(line2Pill).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TAGS-02: upgrades legacy #Smirk to expression:Smirk and emits cleanly in Debug view", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await openSandboxDiagram(page);

    await page.getByTestId("mss-open-tags-modal").click();
    const modal = page.getByTestId("mss-tags-modal");
    await modal.getByTestId("mss-tags-tab-all").click();

    const smirkRow = modal.locator(
      '[data-testid="mss-all-tag-row"][data-tag-raw="Smirk"]'
    );
    await expect(smirkRow).toBeVisible();
    await smirkRow.getByTestId("mss-all-tag-edit").click();
    await smirkRow.getByTestId("mss-all-tag-edit-type").selectOption("expression");
    await smirkRow.getByTestId("mss-all-tag-save").click();

    await expect(
      modal.locator('[data-testid="mss-all-tag-row"][data-tag-raw="expression:Smirk"]')
    ).toBeVisible();
    await page.getByTestId("mss-tags-modal-close").click();

    await page.getByTestId("mss-submode-debug").click();
    await expect(page.getByText("[#expression:Smirk]").first()).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TAGS-03: safe delete removes type from dropdown only, flags Unregistered, and re-registers cleanly", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await openSandboxDiagram(page);

    await addCustomCameraTagOnRow(page, 0, "pan", true);

    await page.getByTestId("mss-open-tags-modal").click();
    const modal = page.getByTestId("mss-tags-modal");
    await modal.getByTestId("mss-tag-type-delete-camera").click();

    // Neutral safe default button keeps script tags intact.
    await expect(page.getByTestId("mss-sidebar-confirm")).toBeVisible();
    await page.getByTestId("mss-confirm-secondary").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toHaveCount(0);

    const unregSection = modal.getByTestId("mss-tag-type-unregistered");
    await expect(unregSection).toBeVisible();
    await expect(
      unregSection.locator('[data-testid="mss-tag-type-row"][data-type-key="camera"]')
    ).toBeVisible();

    // Tag pill stays intact in script after closing modal.
    await page.getByTestId("mss-tags-modal-close").click();
    await expect(
      page
        .getByTestId("mss-dialogue-row")
        .nth(0)
        .locator('[data-testid="mss-tag-pill"][data-tag-raw="camera:pan"]')
    ).toBeVisible();

    // One-click Register restores the type out of Unregistered.
    await page.getByTestId("mss-open-tags-modal").click();
    await modal.getByTestId("mss-tag-type-register").click();
    await expect(modal.getByTestId("mss-tag-type-unregistered")).toHaveCount(0);
    await expect(
      modal.locator('[data-testid="mss-tag-type-row"][data-type-key="camera"]')
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("TAGS-04: cascade delete strips tags from scripts and two-click Revert restores both files", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await openSandboxDiagram(page);

    // Upgrade existing baseline tag Smirk -> expression:Smirk so stripping
    // `expression` mutates both `tags.foliotags` (5->4 types) AND Intro.dialogue
    // relative to its baseline.
    await page.getByTestId("mss-open-tags-modal").click();
    const modal = page.getByTestId("mss-tags-modal");
    await modal.getByTestId("mss-tags-tab-all").click();
    const smirkRow = modal.locator(
      '[data-testid="mss-all-tag-row"][data-tag-raw="Smirk"]'
    );
    await smirkRow.getByTestId("mss-all-tag-edit").click();
    await smirkRow.getByTestId("mss-all-tag-edit-type").selectOption("expression");
    await smirkRow.getByTestId("mss-all-tag-save").click();

    // Delete `expression` type and strip all occurrences from scripts.
    await modal.getByTestId("mss-tags-tab-types").click();
    await modal.getByTestId("mss-tag-type-delete-expression").click();
    await page.getByTestId("mss-confirm-destructive").click();
    await page.getByTestId("mss-tags-modal-close").click();

    await expect(
      page.locator('[data-testid="mss-tag-pill"][data-tag-raw="expression:Smirk"]')
    ).toHaveCount(0);
    await expect(page.getByTestId("mss-open-tags-modal")).toContainText("Tags (4)");

    // Both `tags.foliotags` and the script appear in ChangesPopover.
    await page.getByTestId("mss-changes-pill").click();
    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    await expect(
      popover.getByTestId("mss-changes-file-group").filter({ hasText: "tags.foliotags" })
    ).toHaveCount(1);
    await expect(
      popover.getByTestId("mss-changes-file-group").filter({ hasText: ".dialogue" })
    ).toHaveCount(1);

    // Two-click Confirm? Revert on both entries restores clean baseline.
    while ((await popover.getByTestId("mss-changes-revert-file").count()) > 0) {
      const btn = popover.getByTestId("mss-changes-revert-file").first();
      await btn.click();
      await expect(btn).toHaveText("Confirm?");
      await btn.click();
    }

    await expect(popover.getByTestId("mss-changes-file-group")).toHaveCount(0);
    await expect(page.getByTestId("mss-open-tags-modal")).toContainText("Tags (5)");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
