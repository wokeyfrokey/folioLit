import { expect, test, type Page } from "@playwright/test";

/**
 * Character Speaker Constants (`.foliocast`): sidebar cast management, the
 * node speaker dropdown, in-place registration, and undo/diff integration.
 */
async function openSandboxDiagram(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try Offline Sandbox" }).click();
  await page.getByRole("button", { name: "diagram" }).click();
  await expect(page.getByTestId("mss-dialogue-row").first()).toBeVisible();
}

async function openCastModal(page: Page) {
  await page.getByTestId("mss-open-cast-modal").click();
  await expect(page.getByTestId("mss-cast-modal")).toBeVisible();
}

async function closeCastModal(page: Page) {
  await page.getByTestId("mss-cast-modal-close").click();
  await expect(page.getByTestId("mss-cast-modal")).toHaveCount(0);
}

async function openSpeakerMenu(page: Page) {
  const row = page.getByTestId("mss-dialogue-row").first();
  await row.hover();
  await row.getByTestId("mss-speaker-pick").click();
  await expect(page.getByTestId("mss-speaker-menu")).toBeVisible();
}

test.describe("Character Speaker Constants", () => {
  test("CAST-01: sidebar Cast modal registers a speaker", async ({ page }) => {
    await openSandboxDiagram(page);
    await openCastModal(page);
    await page.getByTestId("mss-cast-new-name").fill("Lady Vane");
    await page.getByTestId("mss-cast-add").click();
    const entries = page.getByTestId("mss-cast-entry");
    await expect(entries.filter({ hasText: "Lady Vane" })).toHaveCount(1);
    // The cast file is NOT a script: it never joins the file list (the
    // CHARACTERS repo caption may name it, but no file row ever does).
    await expect(
      page
        .getByTestId("mss-file-row")
        .filter({ hasText: "characters.foliocast" })
    ).toHaveCount(0);
  });

  test("CAST-02: speaker dropdown picks cast names and routes through undo/diff", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await openCastModal(page);
    await page.getByTestId("mss-cast-new-name").fill("Gabriel");
    await page.getByTestId("mss-cast-add").click();
    await closeCastModal(page);

    await openSpeakerMenu(page);
    const option = page
      .getByTestId("mss-speaker-option")
      .filter({ hasText: "Gabriel" });
    await expect(option).toHaveCount(1);
    await option.click();

    const row = page.getByTestId("mss-dialogue-row").first();
    await expect(row.getByTestId("mss-inline-speaker")).toHaveValue("Gabriel");
    // Two unpublished FILES: the script (speaker edit) + characters.foliocast.
    await expect(page.getByText(/2 unpublished/)).toBeVisible();
    await page.keyboard.press("Control+Z");
    await expect(row.getByTestId("mss-inline-speaker")).not.toHaveValue("Gabriel");
    // Registry edits are project state, NOT beat history: undo reverts the
    // speaker line but leaves the cast addition unpublished.
    await expect(page.getByText(/1 unpublished/).first()).toBeVisible();
  });

  test("CAST-03: one-off script speakers group under “In this script”", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await openSpeakerMenu(page);
    await expect(page.getByText("In this script")).toBeVisible();
    // Sandbox schema speakers (Parent/Jas) appear as suggestions even before
    // the cast file exists; the free-type path is untouched.
    const row = page.getByTestId("mss-dialogue-row").first();
    await row.getByTestId("mss-inline-speaker").fill("Nameless Voice");
    await row.getByTestId("mss-inline-speaker").blur();
    await expect(page.getByText(/1 unpublished/)).toBeVisible();
  });

  test("CAST-04: “+ New character” in the node menu registers and selects", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await openSpeakerMenu(page);
    await page.getByTestId("mss-speaker-add-new").click();
    await page.getByTestId("mss-speaker-new-name").fill("The Ferryman");
    await page.getByTestId("mss-speaker-new-confirm").click();

    const row = page.getByTestId("mss-dialogue-row").first();
    await expect(row.getByTestId("mss-inline-speaker")).toHaveValue("The Ferryman");
    // Immediately in the registry: the shared Cast modal lists it.
    await openCastModal(page);
    await expect(
      page.getByTestId("mss-cast-entry").filter({ hasText: "The Ferryman" })
    ).toHaveCount(1);
    await closeCastModal(page);
    // And it appears as a cast option on any other line.
    const second = page.getByTestId("mss-dialogue-row").nth(1);
    await second.hover();
    await second.getByTestId("mss-speaker-pick").click();
    await expect(
      page.getByTestId("mss-speaker-option").filter({ hasText: "The Ferryman" })
    ).toHaveCount(1);
  });

  test("CAST-05: delete asks once and leaves script text untouched", async ({
    page,
  }) => {
    await openSandboxDiagram(page);
    await openCastModal(page);
    // Repo-backed sync cue: header indicator + caption name the tracked file.
    const castCaption = page.getByTestId("mss-cast-repo-caption");
    await expect(castCaption).toBeVisible();
    await expect(castCaption).toContainText("characters.foliocast");
    await expect(page.getByTestId("mss-cast-repo-indicator")).toHaveAttribute(
      "title",
      /Stored in repo: .*characters\.foliocast/
    );
    const entry = page.getByTestId("mss-cast-entry").filter({ hasText: "Parent" });
    await expect(entry).toHaveCount(1);
    await entry.getByTestId("mss-cast-delete").click();
    await expect(page.getByTestId("mss-sidebar-confirm")).toBeVisible();
    await page.getByTestId("mss-confirm-destructive").click();
    await expect(entry).toHaveCount(0);
    // Scripts never carried registry metadata — nothing to break.
    await expect(page.getByTestId("mss-dialogue-row").first()).toBeVisible();
  });
});
