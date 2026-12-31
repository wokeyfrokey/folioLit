/**
 * E2E for tier-colored QnA sockets (Thought Connections): the whole chain
 * `anchor tier dot → dashed tier wire → mix in-dot` must carry the semantic
 * `--tier-*` tokens — never the user webapp accent — in both themes, empty
 * tiers render hollow rings, and Draft mix cards stay unwired from the
 * QuestionAnchorNode until they resolve into a real tier.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}

async function openThoughts(page: Page) {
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

async function addThoughts(page: Page, count: number) {
  const addThought = page.getByTestId("mss-catalog-add-thought");
  await expect(addThought).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < count; i += 1) await addThought.click();
}

async function assignPair(page: Page, mixIndex: number, first: string, second: string) {
  const mixNode = page.getByTestId("mss-formula-mix-node").nth(mixIndex);
  await expect(mixNode).toBeVisible();
  for (const [slot, word] of [
    ["mss-formula-slot-a", first],
    ["mss-formula-slot-b", second],
  ] as const) {
    await mixNode.getByTestId(slot).click();
    const dialog = page.getByRole("dialog", { name: /word or category/i });
    await expect(dialog).toBeVisible();
    await dialog
      .locator("button")
      .filter({ hasText: new RegExp(word, "i") })
      .first()
      .click();
    await expect(dialog).toHaveCount(0);
  }
}

/** Resolves a CSS custom property to its computed rgb() string, theme-safe. */
function tokenColor(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("div");
    probe.style.color = `var(${name})`;
    probe.style.display = "none";
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    return rgb;
  }, token);
}

function socketDot(_page: Page, scope: Locator, handleId: string): Locator {
  return scope.locator(`[data-handleid='${handleId}'] .mss-map-socket-dot`).first();
}

async function dotStyle(dot: Locator) {
  return dot.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      bg: s.backgroundColor,
      border: s.borderColor,
      hollow: el.classList.contains("mss-map-socket-dot--empty"),
    };
  });
}

test.describe("Tier-colored sockets + unwired drafts", () => {
  test("TS-01: tier dots follow --tier-* tokens, hollow empty tiers, drafts unwired", async ({
    page,
  }) => {
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 4);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");

    const anchor = page.getByTestId("mss-formula-question-node");
    const mix1 = page.getByTestId("mss-formula-mix-node").first();
    const edges = page.locator(".react-flow__edge");

    const t1 = await tokenColor(page, "--tier-t1");
    const t2 = await tokenColor(page, "--tier-t2");
    const t3 = await tokenColor(page, "--tier-t3");
    const cardBg = await tokenColor(page, "--mss-card-bg");

    // Only the resolved T1 mix is wired: exactly one guide edge.
    await expect(edges).toHaveCount(1);

    // Active tier socket: full-saturation teal, solid.
    const s1 = await dotStyle(socketDot(page, anchor, "tier-T1"));
    expect(s1.bg).toBe(t1);
    expect(s1.hollow).toBe(false);

    // Empty tiers: hollow card-filled rings wearing their tier hue as border
    // (never the webapp accent), so the node border line can't slice through.
    const s2 = await dotStyle(socketDot(page, anchor, "tier-T2"));
    expect(s2.hollow).toBe(true);
    expect(s2.bg).toBe(cardBg);
    expect(s2.border).toBe(t2);
    const s3 = await dotStyle(socketDot(page, anchor, "tier-T3"));
    expect(s3.hollow).toBe(true);
    expect(s3.border).toBe(t3);

    // Mix input socket continues the chain with the same teal as its tier.
    const m1 = await dotStyle(socketDot(page, mix1, "in"));
    expect(m1.bg).toBe(t1);

    // A fresh draft mix: slate in-dot, but ZERO guide wires off the anchor.
    await page.getByTestId("mss-formula-add-mix").click();
    const mix2 = page.getByTestId("mss-formula-mix-node").nth(1);
    await expect(mix2).toBeVisible();
    await expect(edges).toHaveCount(1);
    const draft = await tokenColor(page, "--tier-draft");
    const m2 = await dotStyle(socketDot(page, mix2, "in"));
    expect(m2.bg).toBe(draft);

    // Auto-Arrange must still stack the UNWIRED draft in Column 1 below the
    // anchor (never stranded in Col 0), and the fitView it triggers brings
    // the card back on-screen for interaction.
    await page.getByTestId("mss-formula-arrange").click();
    await expect
      .poll(
        async () => {
          const a = await anchor.boundingBox();
          const b1 = await mix1.boundingBox();
          const b2 = await mix2.boundingBox();
          return a && b1 && b2 ? b1.x > a.x + a.width && b2.x > a.x + a.width : false;
        },
        { timeout: 5_000 }
      )
      .toBe(true);

    // Resolving the draft's slots spawns its wire and lifts it to T1.
    await assignPair(page, 1, "New Word 3", "New Word 4");
    await expect(edges).toHaveCount(2);
  });

  test("TS-02: sockets follow lifted --tier-* tokens in soft-slate dark theme", async ({
    page,
  }) => {
    await enterSandbox(page);
    await openThoughts(page);
    await addThoughts(page, 2);
    await page.getByTestId("mss-formula-add-mix").click();
    await assignPair(page, 0, "New Word 1", "New Word 2");
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-theme", "soft-slate")
    );
    const anchor = page.getByTestId("mss-formula-question-node");
    const mix = page.getByTestId("mss-formula-mix-node").first();
    const darkT1 = await tokenColor(page, "--tier-t1");
    expect(darkT1).toBe("rgb(16, 185, 129)");
    const s1 = await dotStyle(socketDot(page, anchor, "tier-T1"));
    expect(s1.bg).toBe(darkT1);
    const m1 = await dotStyle(socketDot(page, mix, "in"));
    expect(m1.bg).toBe(darkT1);
  });
});
