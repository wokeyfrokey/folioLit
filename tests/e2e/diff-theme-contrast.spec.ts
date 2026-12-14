/**
 * Master diff-theme contrast regression.
 *
 * Guards the cascade fix: with the OS in Dark mode but folioLit in Daylight,
 * no `dark:` rule may leak into the diff rows (previously emerald-200/rose-200
 * rendered as washed-out near-invisible text on pale rows). Every +/− surface
 * must keep WCAG AAA (>= 7:1) text contrast in BOTH app themes, and long lines
 * must never collapse the fixed-width gutter.
 */
import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
}

/** Dirty the draft with both an add and a remove, then open the diff drawer. */
async function openDirtyDiff(page: Page) {
  await page.getByTestId("mss-zoom-fit").click();
  await page
    .getByRole("button", { name: /Open Script Sheet/i })
    .first()
    .click({ timeout: 10000 });
  const prose = page.getByTestId("mss-inline-prose").first();
  await prose.click();
  await prose.fill("Revised kettle sentence that replaces the original line.");
  await prose.press("Enter");
  await page.getByTestId("mss-show-dialogue").click();
  await expect(page.getByTestId("mss-diff-toggle")).toBeVisible();
}

async function setStudioTheme(page: Page, theme: "daylight-paper" | "soft-slate") {
  await page.getByLabel("Theme").selectOption(theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

const CONTRAST_FN = `
  const parse = (c) => {
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return [0, 0, 0, 1];
    const p = m[1].split(/[,\\s/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  // Full ancestor composite: walk up, then blend top-down so every partially
  // transparent layer (row tint over card over canvas) is accounted for.
  const stackBg = (el) => {
    const layers = [];
    for (let p = el; p; p = p.parentElement) {
      const [r, g, b, a] = parse(getComputedStyle(p).backgroundColor);
      if (a > 0) layers.push([r, g, b, a]);
      if (a === 1) break;
    }
    let acc = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      acc = [
        l[0] * l[3] + acc[0] * (1 - l[3]),
        l[1] * l[3] + acc[1] * (1 - l[3]),
        l[2] * l[3] + acc[2] * (1 - l[3]),
      ];
    }
    return acc;
  };
  const lum = (r, g, b) => {
    const f = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4));
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  window.__diffReport = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const [fr, fg, fb] = parse(getComputedStyle(el).color);
    const bg = stackBg(el);
    const l1 = lum(fr, fg, fb);
    const l2 = lum(bg[0], bg[1], bg[2]);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    return {
      color: getComputedStyle(el).color,
      bg: bg.map((v) => Math.round(v)).join(","),
      ratio,
    };
  };
`;

test.describe("Master diff theme contrast (Daylight/Dark × OS clash)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
  });

  test("DTC-01: OS dark mode + app Daylight keeps diff rows at AAA contrast, zero dark: leakage", async ({
    page,
  }) => {
    // The exact clash condition: operating system in dark, studio in Daylight.
    await page.emulateMedia({ colorScheme: "dark" });
    await enterSandbox(page);
    await setStudioTheme(page, "daylight-paper");
    await openDirtyDiff(page);

    const add = page.getByTestId("mss-diff-line-add").first();
    const del = page.getByTestId("mss-diff-line-remove").first();
    await expect(add).toBeVisible();
    await expect(del).toBeVisible();

    // Token classes are applied and no dark: utility survives on any row.
    expect(await add.getAttribute("class")).toContain("mss-diff-add");
    expect(await del.getAttribute("class")).toContain("mss-diff-del");
    const anyDark = await page
      .locator('[data-testid="mss-diff-line-add"] , [data-testid="mss-diff-line-remove"]')
      .evaluateAll((els) => els.some((e) => /\bdark:/.test(e.className)));
    expect(anyDark).toBe(false);

    await page.evaluate(CONTRAST_FN);
    const report = await page.evaluate(() => ({
      add: (window as any).__diffReport('[data-testid="mss-diff-line-add"]'),
      del: (window as any).__diffReport('[data-testid="mss-diff-line-remove"]'),
    }));

    // Deep ink colors — the old washed-out emerald-200/rose-200 leak is gone.
    expect(report.add.color).toBe("rgb(5, 46, 22)");
    expect(report.del.color).toBe("rgb(76, 5, 25)");
    expect(report.add.ratio).toBeGreaterThanOrEqual(7);
    expect(report.del.ratio).toBeGreaterThanOrEqual(7);
  });

  test("DTC-02: app Dark theme diff rows also hold AAA contrast", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await enterSandbox(page);
    await setStudioTheme(page, "soft-slate");
    await openDirtyDiff(page);

    await page.evaluate(CONTRAST_FN);
    const report = await page.evaluate(() => ({
      add: (window as any).__diffReport('[data-testid="mss-diff-line-add"]'),
      del: (window as any).__diffReport('[data-testid="mss-diff-line-remove"]'),
    }));

    expect(report.add.color).toBe("rgb(236, 253, 245)");
    expect(report.del.color).toBe("rgb(255, 241, 242)");
    expect(report.add.ratio).toBeGreaterThanOrEqual(7);
    expect(report.del.ratio).toBeGreaterThanOrEqual(7);
  });

  test("DTC-03: long prose lines scroll instead of collapsing the gutter", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await enterSandbox(page);
    await setStudioTheme(page, "daylight-paper");

    await page.getByTestId("mss-zoom-fit").click();
    await page
      .getByRole("button", { name: /Open Script Sheet/i })
      .first()
      .click({ timeout: 10000 });
    const long = `MIRA ${"verylong token sequence ".repeat(30)}end`;
    const prose = page.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill(long);
    await prose.press("Enter");
    await page.getByTestId("mss-show-dialogue").click();

    const add = page.getByTestId("mss-diff-line-add").first();
    await expect(add).toBeVisible();

    const geo = await add.evaluate((row) => {
      const gutter = row.firstElementChild as HTMLElement;
      const scroller = row.parentElement as HTMLElement;
      return {
        gutterWidth: gutter.getBoundingClientRect().width,
        rowScrolls: scroller.scrollWidth >= scroller.clientWidth,
        rowWide: (row as HTMLElement).scrollWidth > scroller.clientWidth,
      };
    });
    // w-8 gutter holds exactly 32px regardless of line length:
    expect(geo.gutterWidth).toBeGreaterThanOrEqual(30);
    // The overflowing text scrolls horizontally rather than clipping:
    expect(geo.rowWide).toBe(true);
    expect(geo.rowScrolls).toBe(true);
  });
});
