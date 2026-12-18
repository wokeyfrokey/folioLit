import { expect, test, type Page } from "@playwright/test";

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

test.describe("Changes Inspector Popover & Cross-File Teleport", () => {
  test("shows synced empty state, indexes multi-file edits, and teleports across scripts with arrival ring", async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // 1. Initial boot (synced): click mss-changes-pill -> empty state
    const pill = page.getByTestId("mss-changes-pill");
    await expect(pill).toBeVisible();
    await expect(pill).toContainText("Up to date ✓");
    await pill.click();

    const popover = page.getByTestId("mss-changes-popover");
    await expect(popover).toBeVisible();
    await expect(popover).toContainText(
      "All published — the workspace matches main on GitHub."
    );

    // Dismiss with Escape
    await page.keyboard.press("Escape");
    await expect(popover).not.toBeVisible();

    // 2. Edit a dialogue line in Script A (Intro.dialogue)
    await page.getByTestId("mss-zoom-fit").click();
    const introProse = page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-inline-prose")
      .first();
    await introProse.click();
    await introProse.fill("Updated intro greeting from E2E.");
    await introProse.blur();

    // 3. Switch to Script B (MorningBell.dialogue) and edit a line there too
    await page.getByText("MorningBell.dialogue").click();
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByTestId("mss-zoom-fit").click();

    const morningProse = page
      .locator(".react-flow__node-dialogue_line")
      .first()
      .getByTestId("mss-inline-prose")
      .first();
    await morningProse.click();
    await morningProse.fill("Updated morning bell line from E2E.");
    await morningProse.blur();

    // 4. Open mss-changes-pill (2 edited) and verify both files + diff snippets
    await expect(pill).toContainText("2 unpublished");
    await pill.click();
    await expect(popover).toBeVisible();

    const fileGroups = popover.getByTestId("mss-changes-file-group");
    await expect(fileGroups).toHaveCount(2);
    await expect(popover).toContainText("Intro.dialogue");
    await expect(popover).toContainText("MorningBell.dialogue");
    await expect(popover).toContainText("Updated intro greeting from E2E.");
    await expect(popover).toContainText("Updated morning bell line from E2E.");

    // 5. Click the change row belonging to Script A (Intro.dialogue) while viewing Script B
    const introGroup = fileGroups.filter({ hasText: "Intro.dialogue" });
    await introGroup.getByTestId("mss-change-row").first().click();

    // Popover closes, Studio switches back to Intro.dialogue, centers node, and rings it
    await expect(popover).not.toBeVisible();
    await expect(
      page.locator(".react-flow__node-dialogue_line").first().getByTestId("mss-inline-prose").first()
    ).toHaveValue("Updated intro greeting from E2E.");

    const ringedNode = page
      .locator(".react-flow__node")
      .filter({ has: page.locator(".mss-arrival-ring") })
      .first();
    await expect(ringedNode).toBeVisible();

    // Verify centered node is to the right of the left rail (x > railRightEdge)
    const tocBox = await page.getByTestId("mss-toc").boundingBox();
    const railRightEdge = tocBox ? tocBox.x + tocBox.width : 0;
    const nodeBox = await ringedNode.boundingBox();
    expect(nodeBox).not.toBeNull();
    if (nodeBox) {
      expect(nodeBox.x).toBeGreaterThan(railRightEdge);
    }

    // Wait briefly for camera transition to settle, then verify zero overlaps
    await page.waitForTimeout(400);
    expect(await overlappingPairs(page)).toBe(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
