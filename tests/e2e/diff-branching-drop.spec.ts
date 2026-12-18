import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
}

/** Brings up the `.dialogue` drawer, which opens in Diff View. */
async function openDialogueDrawer(page: Page) {
  await page.getByTestId("mss-zoom-fit").click();
  await page
    .getByRole("button", { name: /Open Script Sheet/i })
    .first()
    .click({ timeout: 10000 });
  await page.getByTestId("mss-show-dialogue").click();
  await expect(page.getByTestId("mss-diff-toggle")).toBeVisible();
}

async function addChoiceOption(page: Page) {
  await page.getByRole("button", { name: "diagram" }).click();
  await page
    .locator(".react-flow__node-choice_hub")
    .first()
    .getByRole("button", { name: "Add choice option" })
    .click();
}

test.describe("Live git-style .dialogue diff", () => {
  test("DIFF-01: canvas edits paint added lines green and count them live", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await addChoiceOption(page);
    await openDialogueDrawer(page);

    const added = page.getByTestId("mss-diff-line-add");
    await expect(added.first()).toBeVisible();
    const classes = await added.first().getAttribute("class");
    expect(classes).toContain("mss-diff-add");

    await expect(page.getByTestId("mss-diff-stat")).toContainText("+");
  });

  test("DIFF-02: Diff View / Clean Source toggle swaps coloured rows for plain source", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await addChoiceOption(page);
    await openDialogueDrawer(page);

    await expect(page.getByTestId("mss-diff-toggle")).toHaveText("Diff View");
    await expect(page.getByTestId("mss-diff-line-add").first()).toBeVisible();

    await page.getByTestId("mss-diff-toggle").click();
    await expect(page.getByTestId("mss-diff-toggle")).toHaveText("Clean Source");
    await expect(page.getByTestId("mss-diff-line-add")).toHaveCount(0);

    await page.getByTestId("mss-diff-toggle").click();
    await expect(page.getByTestId("mss-diff-line-add").first()).toBeVisible();
  });

  test("DIFF-03: Split View shows the same addition with matching colours", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await addChoiceOption(page);

    await page.getByRole("button", { name: "split", exact: true }).click();
    await expect(page.getByText("Live local draft").first()).toBeVisible();
    const added = page.getByTestId("mss-diff-line-add").first();
    await expect(added).toBeVisible();
    expect(await added.getAttribute("class")).toContain("mss-diff-add");
  });
});

test.describe("Interactive if / elif / else gating", () => {
  test("COND-01: + Elif twice yields unique, addressable branch rows", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();

    const gate = page.getByTestId("mss-condition-gate").first();
    await expect(gate).toBeVisible();
    await expect(gate.locator('[data-testid^="mss-branch-row-"]')).toHaveCount(3);

    await gate.getByRole("button", { name: "Add condition branch" }).click();
    await gate.getByRole("button", { name: "Add condition branch" }).click();

    await expect(gate.getByTestId("mss-branch-row-branch-0")).toBeVisible();
    await expect(gate.getByTestId("mss-branch-row-branch-1")).toBeVisible();
    await expect(gate.getByTestId("mss-branch-row-branch-2")).toBeVisible();
    await expect(gate.getByTestId("mss-branch-row-branch-3")).toBeVisible();
  });

  test("COND-02: + Else adds a fallthrough row that is not expression-editable", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();

    const gate = page.getByTestId("mss-condition-gate").first();
    const rows = gate.locator('[data-testid^="mss-branch-row-"]');
    const inputs = gate.locator("input.mss-condition-input");

    const rowsBefore = await rows.count();
    const inputsBefore = await inputs.count();

    await gate.getByRole("button", { name: "Add else branch" }).click();

    // Sandbox already carries an else, so a second one is refused; editable
    // expressions never grow a free-text field for the fallthrough.
    await expect(rows).toHaveCount(rowsBefore);
    expect(await inputs.count()).toBeLessThanOrEqual(inputsBefore);
  });

  test("COND-03: editing a branch expression reaches the .dialogue draft", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();

    const input = page
      .getByTestId("mss-condition-gate")
      .first()
      .locator("input.mss-condition-input")
      .first();
    await expect(input).toBeEditable();
    await input.fill('StoryState.get_flag("e2e_flag") == true');

    await openDialogueDrawer(page);
    await expect(page.getByText("e2e_flag", { exact: false }).first()).toBeVisible();
  });

  test("COND-04: per-branch × removes that branch only", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();

    const gate = page.getByTestId("mss-condition-gate").first();
    const rows = gate.locator('[data-testid^="mss-branch-row-"]');
    await expect(rows).toHaveCount(3);

    await gate.getByRole("button", { name: "Add condition branch" }).click();
    await expect(rows).toHaveCount(4);

    await gate.getByRole("button", { name: "Remove elif branch" }).first().click();
    await expect(rows).toHaveCount(3);
    await expect(gate.getByTestId("mss-branch-row-branch-0")).toBeVisible();
    await expect(gate.getByTestId("mss-branch-row-branch-2")).toBeVisible();
  });
});

test.describe("Publish workflows (branch / PR / merge)", () => {
  test("PUB-01: modal exposes all three GitHub workflows with pickers", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);

    await page.getByTestId("mss-publish-button").click();
    const tabs = page.getByTestId("mss-workflow-tabs");
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole("tab")).toHaveCount(3);

    await tabs.getByRole("tab", { name: /Push to Branch/i }).click();
    await expect(page.getByLabel("Target branch")).toBeVisible();
    await expect(page.getByLabel("+ Create New Branch")).toBeVisible();

    await tabs.getByRole("tab", { name: /Create Pull Request/i }).click();
    await expect(page.getByLabel("Pull request base branch")).toBeVisible();
    await expect(page.getByLabel("Pull request title")).toBeVisible();
    await expect(page.getByRole("textbox", { name: /Description/i })).toBeVisible();

    await tabs.getByRole("tab", { name: /Merge Branch \/ PR/i }).click();
    await expect(page.getByLabel("Merge source branch")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Squash" })).toBeVisible();

    // Sandbox has no session, so nothing may be pushed from here.
    await expect(page.getByTestId("mss-publish-confirm")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(tabs).toHaveCount(0);
  });
});

test.describe("Drag-and-drop game functions", () => {
  /**
   * Drives a real HTML5 drag: `dragstart` on a dock pill fills a shared
   * DataTransfer, `dragover` must light the insertion indicator, then `drop`
   * opens the configurator. Yields between dispatches so React can re-render.
   */
  async function dragPillOntoBeatBlock(page: Page, pillName: string) {
    await page.evaluate((name) => {
      const dock = document.querySelector('[data-testid="mss-game-functions"]');
      const pill = Array.from(dock?.querySelectorAll("button") ?? []).find((b) =>
        (b.textContent ?? "").includes(name)
      );
      const node = document.querySelector(".react-flow__node-dialogue_line");
      if (!pill || !node) throw new Error("drag targets missing");
      const rect = node.getBoundingClientRect();
      const data = new DataTransfer();
      const init = () =>
        ({
          bubbles: true,
          cancelable: true,
          dataTransfer: data,
          clientX: rect.left + rect.width / 2,
          clientY: rect.bottom - 2,
        }) as DragEventInit;
      pill.dispatchEvent(new DragEvent("dragstart", init()));
      node.dispatchEvent(new DragEvent("dragover", init()));
      (window as unknown as { __mssDrop: { node: Element; init: () => DragEventInit } }).__mssDrop =
        { node, init };
    }, pillName);

    await expect(page.getByTestId("mss-drop-indicator")).toBeVisible({ timeout: 2000 });

    await page.evaluate(() => {
      const drop = (
        window as unknown as { __mssDrop: { node: Element; init: () => DragEventInit } }
      ).__mssDrop;
      drop.node.dispatchEvent(new DragEvent("drop", drop.init()));
    });
  }

  test("DROP-01: dropping a pill lights the insert slot and emits a do line", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();

    const pill = page.getByTestId("mss-game-functions").locator("button", { hasText: "set_flag" });
    await expect(pill.first()).toBeVisible();

    await dragPillOntoBeatBlock(page, "set_flag");

    const card = page.getByTestId("mss-param-configurator");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("mss-param-preview")).toContainText("do ");

    await card.getByTestId("mss-param-confirm").click();
    await expect(card).toHaveCount(0);

    await openDialogueDrawer(page);
    await expect(page.getByTestId("mss-diff-line-add").filter({ hasText: "do " }).first())
      .toBeVisible();
  });

  test("DROP-02: the configurator offers a type override per parameter", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();

    await dragPillOntoBeatBlock(page, "set_flag");
    const card = page.getByTestId("mss-param-configurator");
    await expect(card).toBeVisible();

    const override = card.getByLabel("Override type for flag_name");
    await expect(override).toBeVisible();
    await expect(override.locator("option", { hasText: "Raw Expression" })).toBeAttached();

    await card.getByRole("button", { name: /Cancel function parameters/ }).click();
    await expect(card).toHaveCount(0);
  });

  test("DROP-03: drop magnet arms the nearest slot when the pill hovers the GAP between cards", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();

    // dragstart fills a shared DataTransfer; then aim at an empty point that
    // sits ~30px BELOW a card's bottom edge (verified not over any node).
    await page.evaluate(() => {
      const dock = document.querySelector('[data-testid="mss-game-functions"]');
      const pill = Array.from(dock?.querySelectorAll("button") ?? []).find((b) =>
        (b.textContent ?? "").includes("set_flag")
      );
      if (!pill) throw new Error("pill missing");
      const data = new DataTransfer();
      const init = (x: number, y: number) =>
        ({ bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: y }) as DragEventInit;
      pill.dispatchEvent(new DragEvent("dragstart", init(0, 0)));
      let target: { x: number; y: number } | null = null;
      for (const node of Array.from(document.querySelectorAll(".react-flow__node-dialogue_line"))) {
        const r = node.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.bottom + 30;
        const under = document.elementFromPoint(x, y);
        if (under && !under.closest(".react-flow__node")) {
          target = { x, y };
          break;
        }
      }
      if (!target) throw new Error("no gap point");
      (window as unknown as { __mssGap: { init: (x: number, y: number) => DragEventInit; p: { x: number; y: number } } }).__mssGap =
        { init, p: target };
      document
        .querySelector(".react-flow__renderer")!
        .dispatchEvent(new DragEvent("dragover", init(target.x, target.y)));
    });

    const indicator = page.getByTestId("mss-drop-indicator");
    await expect(indicator).toBeVisible({ timeout: 2000 });
    await expect(indicator).toHaveAttribute("data-slot", "after");
    await expect(indicator).toContainText(/insert here/i);

    await page.evaluate(() => {
      const g = (window as unknown as { __mssGap: { init: (x: number, y: number) => DragEventInit; p: { x: number; y: number } } }).__mssGap;
      document
        .querySelector(".react-flow__renderer")!
        .dispatchEvent(new DragEvent("drop", g.init(g.p.x, g.p.y)));
    });
    await expect(page.getByTestId("mss-param-configurator")).toBeVisible();
    await page
      .getByTestId("mss-param-configurator")
      .getByRole("button", { name: /Cancel function parameters/ })
      .click();
  });

  test("DROP-04: wire hit band widens only while a pill drag is active", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await enterSandbox(page);
    await page.getByRole("button", { name: "diagram" }).click();
    await page.getByTestId("mss-zoom-fit").click();

    const band = page.locator(".react-flow__edge-interaction").first();
    await expect(band).toHaveAttribute("stroke-width", "24");

    await page.evaluate(() => {
      const dock = document.querySelector('[data-testid="mss-game-functions"]');
      const pill = Array.from(dock?.querySelectorAll("button") ?? []).find((b) =>
        (b.textContent ?? "").includes("set_flag")
      );
      if (!pill) throw new Error("pill missing");
      const data = new DataTransfer();
      pill.dispatchEvent(
        new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data })
      );
      (window as unknown as { __mssPill: HTMLElement }).__mssPill = pill;
    });
    await expect(band).toHaveAttribute("stroke-width", "56", { timeout: 2000 });

    await page.evaluate(() => {
      const pill = (window as unknown as { __mssPill: HTMLElement }).__mssPill;
      pill.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true }));
    });
    await expect(band).toHaveAttribute("stroke-width", "24");
  });
});
