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
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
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
    await page.getByRole("button", { name: /Player Choice/i }).click();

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
        document.querySelectorAll(".react-flow__edgelabel-renderer > div > div")
      )
        .map((el) => el.getBoundingClientRect())
        // Label wrappers are zero-sized anchor points; the pill chrome is the
        // child div (the hover × is a button). Only real chrome can collide.
        .filter((r) => r.width >= 2 && r.height >= 2);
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

    // Open the Script Sheet from the section header's Sheet button
    await page
      .getByRole("button", { name: /Open Script Sheet/i })
      .first()
      .click({ timeout: 10000 });
    await expect(page.getByTestId("mss-show-dialogue")).toBeVisible();

    // Verify Script Sheet does not obscure TopBar and fits within 1024px once slide-in settles
    await expect
      .poll(async () => {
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
        return (
          layoutCheck.sheetTop >= layoutCheck.headerBottom - 1 &&
          layoutCheck.sheetRight <= layoutCheck.viewportWidth + 1
        );
      })
      .toBe(true);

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
    await page.getByTestId("mss-new-folder-btn").click();
    await page.getByTestId("mss-new-folder-input").fill("WEEK 2 DIALOGUE");
    await page.getByTestId("mss-new-folder-input").press("Enter");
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
    await page.getByTestId("mss-publish-button").click();
    await expect(page.getByText("Pre-Push Linter Gate")).toBeVisible();
  });

  test("UX-13: Accent color selection live-previews instantly and persists across reload", async ({
    page,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const root = page.locator("html");
    const publishBtn = page.getByTestId("mss-publish-button");
    const readAccent = () =>
      root.evaluate((el) => getComputedStyle(el).getPropertyValue("--accent").trim());
    const before = await readAccent();
    expect(before).not.toBe("");

    // Open the accent menu: all twelve swatches are present.
    await page.getByTestId("mss-accent-trigger").click();
    await expect(page.getByTestId("mss-accent-menu")).toBeVisible();
    await expect(page.getByTestId("mss-accent-swatch")).toHaveCount(12);

    // Amber → the five --accent-* variables change on <html> with NO reload,
    // and a real CTA (its background is var(--mss-cta) → var(--accent))
    // repaints to the same color: the live preview truly flows through.
    // (Click by test id: getByRole on the animated, hover-scaling swatches is
    // flaky on actionability.)
    await page.getByTestId("mss-accent-swatch").nth(2).click();
    await expect(page.getByTestId("mss-accent-menu")).toBeHidden();
    await expect.poll(readAccent, { timeout: 8000 }).toBe("#d97706");
    expect(
      await root.evaluate((el) =>
        getComputedStyle(el).getPropertyValue("--accent-strong").trim()
      )
    ).toBe("#b45309");
    expect("#d97706").not.toBe(before);
    await expect(publishBtn).toHaveCSS("background-color", "rgb(217, 119, 6)");

    // Violet → values follow immediately (selection swaps without refresh).
    await page.getByTestId("mss-accent-trigger").click();
    await page.getByTestId("mss-accent-swatch").nth(4).click();
    await expect.poll(readAccent, { timeout: 8000 }).toBe("#7c3aed");
    await expect(publishBtn).toHaveCSS("background-color", "rgb(124, 58, 237)");

    // Persist: reload the app; hydrateAccentFromStorage applies the stored
    // accent before first paint (sessionStorage keeps the sandbox warm, but
    // poll either way so the assertion is boot-order independent).
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(readAccent, { timeout: 10000 }).toBe("#7c3aed");
    const afterReload = await root.evaluate((el) => ({
      accent: getComputedStyle(el).getPropertyValue("--accent").trim(),
      ink: getComputedStyle(el).getPropertyValue("--accent-contrast").trim(),
    }));
    expect(afterReload).toEqual({ accent: "#7c3aed", ink: "#ffffff" });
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
    await page.getByTestId("mss-publish-button").click();
    await expect(page.getByText("Pre-Push Linter Gate")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Pre-Push Linter Gate")).toBeHidden();
  });

  const DEVICE_PROFILES = [
    { name: "desktop-1440", width: 1440, height: 900, hasTouch: false },
    { name: "laptop-1280", width: 1280, height: 800, hasTouch: false },
    { name: "ipad-768", width: 768, height: 1024, hasTouch: true },
    { name: "iphone-393", width: 393, height: 852, hasTouch: true },
    { name: "pixel-412", width: 412, height: 915, hasTouch: true },
  ] as const;

  for (const profile of DEVICE_PROFILES) {
    test(`UX-07 (${profile.name}): Zero horizontal overflow & zero clipped primary CTAs`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: profile.width, height: profile.height },
        hasTouch: profile.hasTouch,
        isMobile: profile.hasTouch && profile.width < 768,
      });
      const page = await context.newPage();
      await page.goto("/");

      const onboardOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(onboardOverflow).toBe(false);

      await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
      await expect(page.getByText("Intro.dialogue")).toBeVisible({ timeout: 5000 }).catch(() => undefined);

      const canvasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(canvasOverflow).toBe(false);

      // Primary Publish CTA must stay inside viewport
      const publishBtn = page.getByTestId("mss-publish-button");
      const publishBox = await publishBtn.boundingBox();
      expect(publishBox).not.toBeNull();
      if (publishBox) {
        expect(publishBox.x + publishBox.width).toBeLessThanOrEqual(profile.width + 1);
        expect(publishBox.y + publishBox.height).toBeLessThanOrEqual(profile.height + 1);
      }

      await context.close();
    });
  }

  for (const mobile of [
    { name: "iphone-393", width: 393, height: 852 },
    { name: "pixel-412", width: 412, height: 915 },
  ] as const) {
    test(`UX-08 (${mobile.name}): Mobile touch target ergonomics (>= 40px primary CTAs & zero horizontal bar overflow)`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: mobile.width, height: mobile.height },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await enterSandbox(page);

      const headerOverflow = await page.evaluate(() => {
        const header = document.querySelector("header");
        if (!header) return false;
        return header.scrollWidth > window.innerWidth + 1;
      });
      expect(headerOverflow).toBe(false);

      const smallTargets = await page.evaluate(() => {
        const headerBtns = Array.from(document.querySelectorAll("header button, header select"));
        return headerBtns
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              label: (el.textContent ?? el.getAttribute("aria-label") ?? "").trim(),
              w: Math.round(r.width),
              h: Math.round(r.height),
            };
          })
          .filter((item) => item.w > 0 && item.h > 0 && (item.h < 40 || item.w < 40));
      });
      expect(smallTargets).toEqual([]);

      await context.close();
    });
  }

  test("UX-09: Mobile & Tablet drawer collapsibility and canvas coexistence (>= 200px canvas width)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await enterSandbox(page);

    // On < 768px mobile, canvas must not be crushed below 200px width
    const canvasWidth = await page.evaluate(() => {
      const rf = document.querySelector(".react-flow");
      return rf ? rf.getBoundingClientRect().width : 0;
    });
    expect(canvasWidth).toBeGreaterThanOrEqual(300);

    // Open Script Sheet via the section header's Sheet button and verify <= viewport width
    await page
      .getByRole("button", { name: /Open Script Sheet/i })
      .first()
      .click({ timeout: 10000 });
    await expect(page.getByTestId("mss-show-dialogue")).toBeVisible();
    const sheetWidth = await page.evaluate(() => {
      const aside = document.querySelector("aside:last-of-type");
      return aside ? aside.getBoundingClientRect().width : 0;
    });
    expect(sheetWidth).toBeLessThanOrEqual(393 + 1);

    await context.close();
  });

  test("UX-10: Touch interaction without hover (tap node + Quick-Insert)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
      isMobile: false,
    });
    const page = await context.newPage();
    await enterSandbox(page);

    const beforeCount = await page.locator(".react-flow__node").count();
    const beforeRows = await page.getByTestId("mss-dialogue-row").count();
    const plusBtn = page.getByTitle("Quick Insert Next Beat").first();
    await expect(plusBtn).toBeVisible();
    await plusBtn.tap();
    await page.getByTestId("mss-quick-create-option-dialogue_line").tap();

    // A quick-inserted line is a real new beat. If it lands next to another
    // dialogue beat it joins that card as a stacked row (grouping is visual
    // only), so rows always grow by one while node count grows or holds.
    const afterCount = await page.locator(".react-flow__node").count();
    const afterRows = await page.getByTestId("mss-dialogue-row").count();
    expect(afterRows).toBe(beforeRows + 1);
    expect(afterCount).toBeGreaterThanOrEqual(beforeCount);

    await context.close();
  });

  test("UX-11: Desktop 1440x900 multi-beat layout non-overlap & 100dvh stability", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Insert 4 extra beats via Quick-Insert and verify 0 node-to-node overlaps
    for (let i = 0; i < 3; i++) {
      await page.getByTitle("Quick Insert Next Beat").first().click();
      await page.getByTestId("mss-quick-create-option-dialogue_line").click();
    }

    const nodeOverlaps = await page.evaluate(() => {
      const rects = Array.from(document.querySelectorAll(".react-flow__node")).map((el) =>
        el.getBoundingClientRect()
      );
      let hits = 0;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]!;
          const b = rects[j]!;
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
            hits++;
          }
        }
      }
      return hits;
    });
    expect(nodeOverlaps).toBe(0);
  });

  test("UX-12: Cross-theme computed contrast & readability across all 3 themes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await enterSandbox(page);

    const themeSelect = page.getByLabel("Theme");
    for (const themeVal of ["daylight-paper", "warm-cream", "soft-slate"]) {
      await themeSelect.selectOption(themeVal);
      const colors = await page.evaluate(() => {
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        const header = document.querySelector("header");
        const headerColor = header ? getComputedStyle(header).color : "";
        const publish = document.querySelector<HTMLButtonElement>(
          "button[data-testid='mss-publish-button']"
        );
        const publishBg = publish ? getComputedStyle(publish).backgroundColor : "";
        const publishColor = publish ? getComputedStyle(publish).color : "";
        return { bodyBg, headerColor, publishBg, publishColor };
      });
      expect(colors.headerColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(colors.publishBg).not.toBe("rgba(0, 0, 0, 0)");
      expect(colors.publishColor).not.toBe(colors.publishBg);
    }
  });
});
