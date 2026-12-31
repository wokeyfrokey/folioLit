import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 1 live-draft hardening regressions:
 * - React Flow node editors keep every keystroke and focus across the debounce
 *   window (Sticky Note + Condition branch expression).
 * - Ctrl/Cmd+S inside the 160 ms debounce window flushes pending live drafts
 *   into the project snapshot before IndexedDB persists it.
 */

async function enterSandbox(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}

async function openThoughts(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await page.getByTestId("mss-workspace-thoughts").click();
  await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
  const emptyCreate = page.getByTestId("mss-formula-empty-create");
  if (await emptyCreate.isVisible().catch(() => false)) {
    await emptyCreate.click();
  }
  await expect(page.getByTestId("mss-formula-question-node")).toBeVisible({
    timeout: 10_000,
  });
}

async function restoreDraftAfterReload(page: Page) {
  await page.reload();
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await expect(page.getByText("Restored uncommitted local draft")).toBeVisible({
    timeout: 8_000,
  });
  await page.getByTestId("mss-workspace-thoughts").click();
  await expect(page.getByTestId("mss-formula-workspace")).toBeVisible();
  await expect(page.getByTestId("mss-formula-question-node")).toBeVisible({
    timeout: 10_000,
  });
}

async function typeAcrossPause(
  page: Page,
  field: ReturnType<Page["locator"]>,
  first: string,
  second: string
) {
  await field.click();
  await field.fill("");
  await page.keyboard.type(first);
  await page.waitForTimeout(260);
  await expect(field).toHaveValue(first);
  expect(await field.evaluate((el) => document.activeElement === el)).toBe(true);
  await page.keyboard.type(second);
  await expect(field).toHaveValue(`${first}${second}`);
  expect(await field.evaluate((el) => document.activeElement === el)).toBe(true);
  await field.blur();
  await expect(field).toHaveValue(`${first}${second}`);
}

test.describe("live-draft hardening", () => {
  test("Sticky Note keeps every keystroke and focus across its commit pause", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await enterSandbox(page);
    // The sticky note is placed at screen (400, 260); close the folder rail so
    // the floating Table of Contents does not sit over that point.
    await page.getByRole("button", { name: "Toggle Folders" }).click();
    await page.getByRole("button", { name: "Add sticky note" }).click();
    const note = page.getByTestId("mss-sticky-note");
    await expect(note).toBeVisible();
    const textarea = note.locator("textarea").first();
    await textarea.click();
    await textarea.fill("");

    const first = "Writer note alpha ";
    const second = "beta gamma delta";
    await page.keyboard.type(first);
    // Cross the 160 ms trailing debounce mid-sentence so the external echo
    // lands while the textarea is still focused.
    await page.waitForTimeout(260);
    await expect(textarea).toHaveValue(first);
    expect(await textarea.evaluate((el) => document.activeElement === el)).toBe(true);

    await page.keyboard.type(second);
    await expect(textarea).toHaveValue(`${first}${second}`);
    expect(await textarea.evaluate((el) => document.activeElement === el)).toBe(true);

    await textarea.blur();
    await expect(textarea).toHaveValue(`${first}${second}`);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("Condition branch expression keeps every keystroke and focus across its commit pause", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();

    const input = page
      .getByTestId("mss-condition-gate")
      .first()
      .locator("input.mss-condition-input")
      .first();
    await expect(input).toBeEditable();
    await input.click();
    await input.fill("");

    const first = 'StoryState.get_flag("read_';
    const second = 'diary") == true';
    await page.keyboard.type(first);
    await page.waitForTimeout(260);
    await expect(input).toHaveValue(first);
    expect(await input.evaluate((el) => document.activeElement === el)).toBe(true);

    await page.keyboard.type(second);
    await expect(input).toHaveValue(`${first}${second}`);
    expect(await input.evaluate((el) => document.activeElement === el)).toBe(true);

    await input.blur();
    await expect(input).toHaveValue(`${first}${second}`);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("Story Map title keeps every keystroke and focus across its commit pause", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await enterSandbox(page);
    await page.getByRole("button", { name: "map", exact: true }).click();
    await expect(page.getByTestId("mss-foliomap-canvas")).toBeVisible();
    await typeAcrossPause(
      page,
      page.getByTestId("mss-map-title"),
      "Act One ",
      "Rehearsal"
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("Script Sheet line editor keeps every keystroke and focus across its commit pause", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await enterSandbox(page);
    await page
      .getByRole("button", { name: /Open Script Sheet/i })
      .first()
      .click({ timeout: 10_000 });
    await expect(page.getByTestId("mss-show-dialogue")).toBeVisible();
    const textarea = page.locator("aside textarea").first();
    await typeAcrossPause(
      page,
      textarea,
      "Line draft alpha ",
      "omega"
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("Thought Catalog name keeps focus across pause and slugifies ID after flushing the name", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await openThoughts(page);
    await page.getByTestId("mss-catalog-add-thought").click();
    const row = page.getByTestId("mss-catalog-thought-row").first();
    const name = row.locator('input[aria-label^="Thought name for"]');
    await typeAcrossPause(page, name, "Warm Lantern ", "Glow");
    await expect(
      row.locator('input[aria-label^="Thought name for"]')
    ).toHaveValue("Warm Lantern Glow");
    await expect(
      row.locator('input[title^="Renaming thought_id"]')
    ).toHaveValue("warm_lantern_glow");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test(".tres export setting keeps focus across pause and commits without spamming", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await openThoughts(page);
    await page.getByRole("button", { name: "More tools" }).click();
    await page.getByTestId("mss-formula-tres-preview-btn").click();
    await expect(page.getByTestId("mss-tres-preview-drawer")).toBeVisible();
    await page.getByRole("button", { name: "Export Settings" }).click();
    const field = page.getByLabel(/Data Root Directory/i);
    await typeAcrossPause(page, field, "src/data/", "dialogue");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("Ctrl+S flushes pending Question TITLE and QUESTION TEXT drafts inside the debounce window", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await openThoughts(page);

    // TITLE: commit a prefix, then type the last chars and hit Ctrl+S with no
    // blur / debounce wait.
    const title = page.getByLabel("Question name");
    await title.click();
    await title.fill("");
    const titlePrefix = "Flush guard question ";
    const titleSuffix = "XY";
    await page.keyboard.type(titlePrefix);
    await page.waitForTimeout(260);
    await expect(title).toHaveValue(titlePrefix);
    await page.keyboard.type(titleSuffix);
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(500);

    await restoreDraftAfterReload(page);
    const restoredTitle = page.getByLabel("Question name");
    await expect(restoredTitle).toHaveValue(`${titlePrefix}${titleSuffix}`);

    // QUESTION TEXT: same race for the textarea draft.
    const questionText = page.getByLabel("Question text");
    await questionText.click();
    await questionText.fill("");
    const textPrefix = "How are you feeling ";
    const textSuffix = "ok";
    await page.keyboard.type(textPrefix);
    await page.waitForTimeout(260);
    await expect(questionText).toHaveValue(textPrefix);
    await page.keyboard.type(textSuffix);
    await page.keyboard.press("Control+s");
    await page.waitForTimeout(500);

    await restoreDraftAfterReload(page);
    await expect(page.getByLabel("Question text")).toHaveValue(
      `${textPrefix}${textSuffix}`
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
