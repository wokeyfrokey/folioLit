import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Regression: typing in the Thought Connections Question Anchor must never
 * lose focus, drop characters, or jump the caret — including across the
 * 600 ms workspace-draft autosave window.
 *
 * Root cause this guards: node `data` reaches a React Flow node several async
 * hops after the DOM input event (App state -> graph -> setNodes effect ->
 * React Flow store), and committing to the parent on every keystroke blocked
 * the main thread per character. Both truncated fast typing. Question Anchor
 * text controls now own their DOM value locally and commit once typing pauses.
 */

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

/** Types `text` into `field` as two chunks separated by a 700 ms pause. */
async function typeAcrossAutosaveWindow(
  page: Page,
  field: Locator
): Promise<{ full: string; first: string; second: string }> {
  const first = "How are you ";
  const second = "feeling today?";
  const full = `${first}${second}`;
  await field.click();
  await field.fill("");
  await field.evaluate((el) => {
    (window as unknown as { __anchorFocus?: Element }).__anchorFocus =
      el;
  });
  await page.keyboard.type(first);
  await expect
    .poll(async () => field.inputValue())
    .toBe(first);
  expect(
    await page.evaluate(
      () => document.activeElement === (window as unknown as { __anchorFocus?: Element }).__anchorFocus
    )
  ).toBe(true);
  // Span the 600 ms workspace-draft autosave tick mid-sentence.
  await page.waitForTimeout(750);
  expect(
    await page.evaluate(
      () => document.activeElement === (window as unknown as { __anchorFocus?: Element }).__anchorFocus
    )
  ).toBe(true);
  await page.keyboard.type(second);
  await expect
    .poll(async () => field.inputValue())
    .toBe(full);
  expect(
    await page.evaluate(
      () => document.activeElement === (window as unknown as { __anchorFocus?: Element }).__anchorFocus
    )
  ).toBe(true);
  return { full, first, second };
}

test("Question Anchor TITLE / QUESTION TEXT / QUESTION_ID keep focus, caret, and every keystroke across autosave", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await openThoughts(page);

  // 1) TITLE — full sentence across the autosave window.
  const title = page.getByLabel("Question name");
  const titleTyped = await typeAcrossAutosaveWindow(page, title);
  await expect(title).toHaveValue(titleTyped.full);
  // The debounced commit reached the document: simulator bar echoes the title.
  await expect(page.getByTestId("mss-sim-question-select")).toContainText(
    titleTyped.full,
    { timeout: 5_000 }
  );

  // 2) QUESTION TEXT — same guarantee for the textarea (nowheel/nopan/nodrag).
  const questionText = page.getByLabel("Question text");
  const textTyped = await typeAcrossAutosaveWindow(page, questionText);
  await expect(questionText).toHaveValue(textTyped.full);
  await expect(page.getByTestId("mss-sim-prompt-text")).toHaveAttribute(
    "title",
    textTyped.full,
    { timeout: 5_000 }
  );

  // 3) QUESTION_ID — local draft commits on Enter; typing stays uninterrupted.
  const questionId = page.getByLabel("Question ID");
  const newId = "focus_guard_question";
  await questionId.click();
  await questionId.fill("");
  await questionId.evaluate((el) => {
    (window as unknown as { __anchorFocus?: Element }).__anchorFocus = el;
  });
  const firstIdHalf = "focus_guard_";
  const secondIdHalf = "question";
  await page.keyboard.type(firstIdHalf);
  await page.waitForTimeout(750);
  expect(
    await page.evaluate(
      () => document.activeElement === (window as unknown as { __anchorFocus?: Element }).__anchorFocus
    )
  ).toBe(true);
  await page.keyboard.type(secondIdHalf);
  await expect(questionId).toHaveValue(newId);
  expect(
    await page.evaluate(
      () => document.activeElement === (window as unknown as { __anchorFocus?: Element }).__anchorFocus
    )
  ).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mss-formula-ref-badge-text")).toContainText(
    `${newId}_ref.tres`,
    { timeout: 5_000 }
  );

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
