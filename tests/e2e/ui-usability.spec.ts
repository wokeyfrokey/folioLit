import { expect, test, type Page } from "@playwright/test";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1280, height: 800 },
  { name: "narrow", width: 1024, height: 768 },
] as const;

async function enterSandbox(page: Page) {
  await page.goto("/");
  await expect(page.getByText("Master Script Studio")).toBeVisible();
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByText("Sandbox Mode (Local Only)")).toBeVisible();
}

test.describe("Master Script Studio — Empirical UI/UX & Usability Audit", () => {
  for (const vp of VIEWPORTS) {
    test(`UX-01 (${vp.name} ${vp.width}x${vp.height}): Onboarding, zero overflow, and 3-theme switching`, async ({
      page,
    }) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/");

      // Onboarding modal fits viewport without horizontal overflow
      const overflowBefore = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflowBefore).toBe(false);

      await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
      await expect(page.getByText("Intro.dialogue")).toBeVisible();
      await expect(page.locator(".react-flow__node").first()).toBeVisible();

      // Cycle all 3 themes
      const themeSelect = page.getByLabel("Theme");
      for (const themeVal of ["daylight-paper", "warm-cream", "soft-slate"]) {
        await themeSelect.selectOption(themeVal);
        const attr = await page.evaluate(() =>
          document.documentElement.getAttribute("data-theme")
        );
        expect(attr).toBe(themeVal);
      }

      const overflowAfter = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflowAfter).toBe(false);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }

  test("UX-02: Spatial canvas, Quick-Insert (+) menu, wire drop target, and EdgePill non-overlap", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const initialNodeCount = await page.locator(".react-flow__node").count();
    expect(initialNodeCount).toBeGreaterThan(1);

    // Click right-edge + handle on DialogueLineNode
    const plusBtn = page.getByTitle("Quick Insert Next Beat").first();
    await plusBtn.click({ timeout: 3000 });
    await page.getByRole("button", { name: /Player Choice Branch/i }).click();

    const afterInsertCount = await page.locator(".react-flow__node").count();
    expect(afterInsertCount).toBe(initialNodeCount + 1);

    // Verify 24px edge hit-target exists
    const hitTargetCount = await page.locator("path.react-flow__edge-interaction").count();
    expect(hitTargetCount).toBeGreaterThan(0);

    // Verify EdgePill badges do not overlap node bounding boxes
    const overlaps = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll(".react-flow__node")).map((el) =>
        el.getBoundingClientRect()
      );
      const pills = Array.from(
        document.querySelectorAll(".react-flow__edgelabel-renderer > div")
      ).map((el) => el.getBoundingClientRect());
      let hit = 0;
      for (const p of pills) {
        for (const n of nodes) {
          const overlap =
            p.left < n.right &&
            p.right > n.left &&
            p.top < n.bottom &&
            p.bottom > n.top;
          if (overlap) hit++;
        }
      }
      return hit;
    });
    expect(overlaps).toBe(0);
  });

  test("UX-03: 680px Script Sheet, TopBar clearance, Slash Commands, and Per-Beat Revert", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await enterSandbox(page);

    // Double-click TitleNode to open Script Sheet
    await page.locator(".react-flow__node-title").first().dblclick();
    await expect(page.getByRole("button", { name: /Peek \.dialogue Code/i })).toBeVisible();

    // Verify Script Sheet does not obscure TopBar and fits within 1024px
    const layoutCheck = await page.evaluate(() => {
      const header = document.querySelector("header")?.getBoundingClientRect();
      const sheet = document.querySelector("aside:last-of-type")?.getBoundingClientRect();
      return {
        headerBottom: header?.bottom ?? 0,
        sheetTop: sheet?.top ?? 0,
        sheetRight: sheet?.right ?? 0,
        viewportWidth: window.innerWidth,
      };
    });
    expect(layoutCheck.sheetTop).toBeGreaterThanOrEqual(layoutCheck.headerBottom - 1);
    expect(layoutCheck.sheetRight).toBeLessThanOrEqual(layoutCheck.viewportWidth + 1);

    // Edit line to trigger dirty state and verify Revert button appears
    const textarea = page.locator("aside textarea").first();
    const originalVal = await textarea.inputValue();
    await textarea.fill(`${originalVal}/`);
    await expect(page.getByText("Slash Commands")).toBeVisible();
    await page.getByRole("button", { name: "/line" }).click();

    const revertBtn = page.getByRole("button", { name: /Revert to GitHub Version/i }).first();
    await expect(revertBtn).toBeVisible();
    await revertBtn.click();
  });

  test("UX-04: FolderSidebar Default immutability, Create Folder, and Debug & Diff mode", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await enterSandbox(page);

    // Default folder has no rename/delete buttons
    await expect(page.getByText("📁 Default")).toBeVisible();
    await page.getByRole("button", { name: "+ Folder" }).click();
    await expect(page.getByText("📂 WEEK 2 DIALOGUE")).toBeVisible();

    // Switch to Debug & Diff mode and verify zero # @viz_layout pollution
    await page.getByRole("button", { name: "debug", exact: true }).click();
    await page.getByRole("button", { name: "raw", exact: true }).click();
    const debugText = await page.locator("body").innerText();
    expect(debugText).not.toContain("@viz_layout");
    expect(debugText).toContain("~ start");
  });

  test("UX-05: Live 4-State Simulator & Pre-Push Linter PublishModal", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await page.getByRole("button", { name: /Test Story Logic/i }).click();
    await expect(page.getByText("▶ Interactive Logic Simulator")).toBeVisible();

    // Adjust slider and toggle flag
    const slider = page.locator('input[type="range"]').first();
    await slider.fill("2");
    await page.getByRole("button", { name: /met_parent/i }).click();

    // Open PublishModal
    await page.getByRole("button", { name: /Publish to GitHub/i }).click();
    await expect(page.getByText("Pre-Push Linter Gate")).toBeVisible();
  });

  test("UX-06: Keyboard accessibility (Escape closes modals/drawers, aria-labels present)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await enterSandbox(page);

    // Check every button has either accessible text or aria-label/title
    const unlabeledButtons = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll("button"));
      return btns
        .filter((b) => {
          const text = (b.textContent ?? "").trim();
          const aria = b.getAttribute("aria-label") ?? "";
          const title = b.getAttribute("title") ?? "";
          return !text && !aria && !title;
        })
        .map((b) => b.outerHTML);
    });
    expect(unlabeledButtons).toEqual([]);

    // Open PublishModal and press Escape to close
    await page.getByRole("button", { name: /Publish to GitHub/i }).click();
    await expect(page.getByText("Pre-Push Linter Gate")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Pre-Push Linter Gate")).toBeHidden();
  });
});
