import { expect, test, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByRole("button", { name: /Publish/i })).toBeVisible();
}

async function spawnScript(page: Page, name = "Script_New") {
  await page.getByTestId("mss-new-file-btn").click();
  const input = page.getByTestId("mss-new-file-input");
  await input.fill(name);
  await input.press("Enter");
  await expect(page.getByTestId("mss-new-file-input")).toHaveCount(0);
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rendered geometry of every node card, in viewport pixels. */
async function nodeRects(page: Page): Promise<Rect[]> {
  return page
    .locator(".react-flow__node")
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })
    );
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width - 1 &&
    b.x < a.x + a.width - 1 &&
    a.y < b.y + b.height - 1 &&
    b.y < a.y + a.height - 1
  );
}

async function viewportTransform(page: Page): Promise<string> {
  return (await page.locator(".react-flow__viewport").getAttribute("style")) ?? "";
}

test.describe("Studio authoring flow: spawn, inline edit, layout, contents", () => {
  test("SPAWN-01: + Script spawns a visible, connected start -> beat -> END chain", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    await spawnScript(page);

    await expect(page.getByTestId("mss-section-header")).toBeVisible();
    const beat = page.getByTestId("mss-beat-card");
    const end = page.getByTestId("mss-end-terminal");
    await expect(beat).toHaveCount(1);
    await expect(end).toHaveCount(1);

    // The START badge marks the entry lane so the writer sees where play begins.
    await expect(page.getByTestId("mss-start-badge")).toBeVisible();

    // Every spawned card is on screen once the auto-fit settles, not parked
    // off-canvas while the camera is still moving.
    const window = { x: 0, y: 0, width: 1440, height: 900 };
    let rects: Rect[] = [];
    await expect
      .poll(
        async () => {
          rects = await nodeRects(page);
          return rects.length === 3 && rects.every((r) => intersects(r, window));
        },
        { timeout: 4000 }
      )
      .toBe(true);
    expect(rects).toHaveLength(3);

    // Three cards, two wires, zero overlap.
    await expect(page.locator(".react-flow__edge")).toHaveCount(2);
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        expect(intersects(rects[i]!, rects[j]!)).toBe(false);
      }
    }

    // Auto-fit lands readable: zoom inside the 0.65–1.0 contract band.
    // The fit-view animation needs one settle beat after the spawn re-render;
    // poll instead of reading a single in-flight frame.
    let scale = 0;
    await expect
      .poll(
        async () => {
          scale = Number(
            /scale\(([\d.]+)\)/.exec(await viewportTransform(page))?.[1] ?? "0"
          );
          return scale >= 0.65 - 0.01;
        },
        { timeout: 5000 }
      )
      .toBe(true);
    expect(scale).toBeLessThanOrEqual(1.02);
  });

  test("INLINE-01: typing prose in a block updates the live local draft", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await spawnScript(page);

    const prose = page.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill("The kettle ticks on its own.");
    await prose.press("Enter");

    await expect(prose).toHaveValue("The kettle ticks on its own.");

    // Split view: the compiled draft (right pane) re-emits without any push.
    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(
      page.getByText("Narrator: The kettle ticks on its own.", { exact: false }).first()
    ).toBeVisible();
    // Nothing was published: the workspace is still local-only.
    await expect(page.getByText("Sandbox Mode (Local Only)")).toBeVisible();
  });

  test("INLINE-02: speaker + expression edits round-trip into the draft", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await spawnScript(page);

    const speaker = page.getByTestId("mss-inline-speaker").first();
    await speaker.click();
    await speaker.fill("Mirae");
    await speaker.blur();
    await expect(speaker).toHaveValue("Mirae");

    const expression = page.getByTestId("mss-inline-expression").first();
    await expression.click();
    await expression.fill("Quiet");
    await expression.press("Enter");
    await expect(expression).toHaveText("#Quiet");

    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(
      page.getByText("Mirae: New scene. [#Quiet]", { exact: false }).first()
    ).toBeVisible();
  });

  test("INLINE-03: keys typed inside a block never reach canvas hotkeys", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await spawnScript(page);

    const before = await page.locator(".react-flow__node").count();
    const prose = page.getByTestId("mss-inline-prose").first();
    await prose.click();
    await prose.fill("Hello");

    // Backspace/Delete are React Flow's node-removal keys; V and H are the tool
    // switches. Inside a card they must behave like plain text editing.
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.keyboard.press("v");
    await page.keyboard.press("h");

    await expect(prose).toHaveValue("Hellvh");
    expect(await page.locator(".react-flow__node").count()).toBe(before);

    // Escape abandons the draft instead of writing it to the AST.
    await prose.press("Escape");
    await expect(prose).toHaveValue("New scene.");
  });

  test("EXTEND-01: bottom + stacks real rows, diff shows them, side − removes one", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await spawnScript(page);

    const card = page.getByTestId("mss-beat-card").first();
    await expect(card.getByTestId("mss-dialogue-row")).toHaveCount(1);

    // Bottom `+` twice: one grouped card, three stacked rows, two dividers.
    await card.getByTestId("mss-dialogue-extend").click();
    await card.getByTestId("mss-dialogue-extend").click();
    await expect(card.getByTestId("mss-dialogue-row")).toHaveCount(3);
    await expect(card.getByTestId("mss-dialogue-divider")).toHaveCount(2);

    // Auto-focus landed in the newest row; type into the appended rows.
    const appended = card.getByTestId("mss-inline-prose");
    await appended.nth(1).fill("Second appended line.");
    await appended.nth(1).press("Enter");
    await appended.nth(2).fill("Third appended line.");
    await appended.nth(2).press("Enter");

    // Live local draft: both appended rows emit as their own `Speaker:` lines.
    await page.getByRole("button", { name: /^split$/i }).click();
    // The split view halves the canvas pane; re-fit so node cards stay inside
    // it instead of being covered by the diff panel.
    await page.getByTestId("mss-zoom-fit").click();
    await expect(page.getByText("Narrator: Second appended line.").first()).toBeVisible();
    await expect(page.getByText("Narrator: Third appended line.").first()).toBeVisible();
    // The baseline line is untouched.
    await expect(page.getByText("Narrator: New scene.").first()).toBeVisible();

    // Remove the middle row via its side −. Rows collapse to two, its text
    // leaves the draft, the survivor rows and the END wire stay intact.
    const removeButtons = card.getByTestId("mss-dialogue-row-remove");
    await expect(removeButtons).toHaveCount(3);
    await removeButtons.nth(1).click();
    await expect(card.getByTestId("mss-dialogue-row")).toHaveCount(2);
    await expect(page.getByText("Second appended line.")).toHaveCount(0);
    await expect(page.getByText("Third appended line.").first()).toBeVisible();
    await expect(page.getByTestId("mss-end-terminal")).toBeVisible();
  });

  test("WIRE-01: socket cancel, rewire onto title, × and Backspace disconnects keep prose", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const edges = page.locator(".react-flow__edge");
    const edgeCount = await edges.count();
    // One wire feeds every END card (the sequential link from its prior beat).
    const endWires = page.locator('.react-flow__edge[data-id*="end_terminal"]');
    await expect(endWires).toHaveCount(3); // jas_branch, give_token, stay_quiet

    // Courtyard hub: options render as inline inputs, so match on value.
    const hub = page
      .locator(".react-flow__node")
      .filter({ has: page.locator('input[value="Offer the token."]') });
    await expect(hub).toHaveCount(1);
    const option0 = hub.locator('[data-handleid="option-0"]');
    await expect(option0).toBeVisible();

    // ---- Grab + release in empty space = clean cancel (zero side effects) ----
    const grab = (await option0.boundingBox())!;
    const grabX = grab.x + grab.width / 2;
    const grabY = grab.y + grab.height / 2;
    // Find a guaranteed-empty pane pixel around the socket to drop on.
    const drop = await page.evaluate(
      ({ x, y }) => {
        for (let r = 140; r < 900; r += 40) {
          for (let a = 0; a < 360; a += 30) {
            const px = Math.round(x + Math.cos((a * Math.PI) / 180) * r);
            const py = Math.round(y + Math.sin((a * Math.PI) / 180) * r);
            if (px < 8 || py < 8 || px > innerWidth - 8 || py > innerHeight - 8) {
              continue;
            }
            if (document.elementFromPoint(px, py)?.classList.contains("react-flow__pane")) {
              return { px, py };
            }
          }
        }
        return { px: x + 200, py: y + 200 };
      },
      { x: grabX, y: grabY }
    );
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(drop.px, drop.py, { steps: 12 });
    // The live preview noodle follows the cursor while dragging.
    await expect(page.locator(".react-flow__connection")).toBeVisible();
    await page.mouse.up();
    await expect(page.locator(".react-flow__connection")).toHaveCount(0);
    // Releasing on empty space opens the unified NodeQuickCreateMenu; Escape cancels cleanly.
    await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("mss-quick-create-menu")).toHaveCount(0);
    await expect(edges).toHaveCount(edgeCount); // nothing wired, nothing cut
    await expect(hub.getByText("⇒ give_token")).toBeVisible(); // slot unchanged

    // ---- Release on a title header = the option's single slot re-points ----
    const stayQuiet = page.locator(
      '.react-flow__node:has([data-section-title="stay_quiet"])'
    );
    // RF only connects when the cursor is within connectionRadius of the
    // receiving handle, so release right on the header's left socket.
    const landing = (await stayQuiet.locator(".react-flow__handle").first().boundingBox())!;
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(landing.x + landing.width / 2, landing.y + landing.height / 2, {
      steps: 10,
    });
    // Compatible landing spots glow while the noodle is live.
    await expect(page.locator(".react-flow__handle.mss-socket-hot").first()).toBeVisible();
    await page.mouse.up();

    await page.getByRole("button", { name: /^split$/i }).click();
    await expect(
      page.getByText("- Offer the token. => stay_quiet").first()
    ).toBeVisible();
    // Siblings untouched: option-1/2 and every dialogue line are still there.
    await expect(page.getByText("- Stay quiet. => stay_quiet").first()).toBeVisible();
    await expect(page.getByText("- Change the subject. => start").first()).toBeVisible();
    await expect(edges).toHaveCount(edgeCount); // replaced, never duplicated

    // ---- Click-select an END wire, × badge disconnects it ----
    // (Dispatched on the edge <g> itself: the S-curve's bbox center sits far
    // from the thin stroke, and RF's handler is onClick on the group.)
    await endWires.first().dispatchEvent("click");
    const badge = page.locator('[data-testid="mss-edge-disconnect"]');
    // Selection lights exactly one × badge (opacity-100); click it.
    await expect(badge.first()).toBeAttached();
    const visibleBadge = page.locator(
      '[data-testid="mss-edge-disconnect"].opacity-100, .opacity-100:has([data-testid="mss-edge-disconnect"])'
    );
    await expect(visibleBadge).toHaveCount(1);
    await visibleBadge.click();
    await expect(endWires).toHaveCount(2);
    await expect(page.getByTestId("mss-end-terminal")).toHaveCount(2);
    await expect(page.getByText("That was reckless. I like it.").first()).toBeVisible();
    await expect(page.getByText("Nothing to say, then.").first()).toBeVisible();

    // ---- Backspace on the next selected wire clears only its link ----
    await endWires.first().dispatchEvent("click");
    await expect(visibleBadge).toHaveCount(1);
    await page.keyboard.press("Backspace");
    await expect(endWires).toHaveCount(1);
    await expect(page.getByTestId("mss-end-terminal")).toHaveCount(1);
    // All authored dialogue across sections is intact after both disconnects.
    await expect(page.getByText("Welcome back. Did you talk to Jas yet?").first()).toBeVisible();
    await expect(page.getByText("Good, you brought tokens.").first()).toBeVisible();
    await expect(page.getByText("You're empty-handed?").first()).toBeVisible();
  });

  test("VIS-01: perimeter + circle and next-line pill render unclipped, protruding past the card", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const card = page.getByTestId("mss-beat-card").first();
    await expect(card).toBeVisible();

    const report = await card.evaluate((cardEl) => {
      const pill = cardEl.querySelector(
        '[data-testid="mss-dialogue-extend"]'
      ) as HTMLElement;
      const plus = cardEl.querySelector(
        'button[title="Quick Insert Next Beat"]'
      ) as HTMLElement;
      // Masking risk lives BETWEEN the control and its card shell; above the
      // card the canvas viewport legitimately clips globally. Layout units
      // (offsetTop/clientHeight) are immune to the canvas zoom transform.
      const clippedByShell = (el: HTMLElement): boolean => {
        for (let p = el.parentElement; p; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (
            ["hidden", "clip"].includes(s.overflowX) ||
            ["hidden", "clip"].includes(s.overflowY)
          ) {
            return true;
          }
          if (p === cardEl) return false;
        }
        return false;
      };
      return {
        pillBelowBorder: pill.offsetTop + pill.offsetHeight >= cardEl.clientHeight + 10,
        pillStraddles: pill.offsetTop < cardEl.clientHeight,
        pillFullHeight: pill.offsetHeight >= 20,
        pillClipped: clippedByShell(pill),
        plusPastRight: plus.offsetLeft + plus.offsetWidth >= cardEl.clientWidth + 10,
        plusStraddles: plus.offsetLeft < cardEl.clientWidth,
        plusFullWidth: plus.offsetWidth >= 24,
        plusClipped: clippedByShell(plus),
        plusClearsSocket:
          Math.abs(
            plus.offsetTop + plus.offsetHeight / 2 - cardEl.clientHeight / 2
          ) > plus.offsetHeight,
      };
    });

    // Bottom pill: straddles the border, full 20px height, nothing clipping it.
    expect(report.pillBelowBorder, JSON.stringify(report)).toBe(true);
    expect(report.pillStraddles).toBe(true);
    expect(report.pillFullHeight).toBe(true);
    expect(report.pillClipped).toBe(false);
    // Right circle: protrudes past the right border, full 24px, unmasked,
    // and vertically clear of the outgoing socket at the card's midline.
    expect(report.plusPastRight).toBe(true);
    expect(report.plusFullWidth).toBe(true);
    expect(report.plusClipped).toBe(false);
    expect(report.plusClearsSocket).toBe(true);

    // Still functional where they now visually live:
    const rowsBefore = await card.locator('[data-testid="mss-dialogue-row"]').count();
    await card.getByTestId("mss-dialogue-extend").click();
    await expect(card.locator('[data-testid="mss-dialogue-row"]')).toHaveCount(rowsBefore + 1);
    await card.getByTitle("Quick Insert Next Beat").click();
    await expect(
      page.getByTestId("mss-quick-create-option-choice_hub")
    ).toBeVisible();
  });

  test("LAYOUT-01: the sandbox tree renders with zero card overlap", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    // Expand everything so nested option/branch lanes are measured too.
    await page.getByRole("button", { name: /Expand All/i }).click();
    await page.getByTestId("mss-rearranger").click();
    // The Rearranger tweens cards into the ELK layering; measure only once
    // positions have settled so the overlap audit sees the final geometry.
    await expect
      .poll(
        async () => {
          const a = await page.locator(".react-flow__node").first().boundingBox();
          await page.waitForTimeout(120);
          const b = await page.locator(".react-flow__node").first().boundingBox();
          return !!a && !!b && a.x === b.x && a.y === b.y;
        },
        { timeout: 6000 }
      )
      .toBe(true);

    const rects = await nodeRects(page);
    expect(rects.length).toBeGreaterThan(10);
    const collisions: Array<[number, number]> = [];
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        if (intersects(rects[i]!, rects[j]!)) {
          collisions.push([i, j]);
        }
      }
    }
    expect(collisions).toEqual([]);
  });

  test("TOC-01: the contents panel lists beats and teleports the camera", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);

    const toc = page.getByTestId("mss-toc");
    await expect(toc).toBeVisible();
    await expect(toc.getByTestId("mss-toc-section").first()).toContainText("~ start");

    // Scrollable: the list body is capped and overflow-scrolls.
    const scroller = toc.locator("div").nth(1);
    const metrics = await scroller.evaluate((el) => ({
      maxHeight: Number.parseInt(getComputedStyle(el).maxHeight || "0", 10),
      scrollable: el.scrollHeight > el.clientHeight,
    }));
    expect(metrics.maxHeight).toBeGreaterThan(0);
    expect(metrics.scrollable).toBe(true);

    const before = await viewportTransform(page);
    const target = toc.getByTestId("mss-toc-entry").last();
    await target.click();

    await expect
      .poll(() => viewportTransform(page), { timeout: 3000 })
      .not.toBe(before);

    // The teleported card is briefly ringed so the eye catches it.
    await expect(
      page.locator(".react-flow__node").filter({ has: page.locator(".ring-indigo-500") }).first()
    ).toBeVisible();
  });

  test("TOC-02: a freshly spawned script is listed immediately", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterSandbox(page);
    await spawnScript(page);

    const toc = page.getByTestId("mss-toc");
    await expect(toc.getByTestId("mss-toc-section")).toHaveCount(1);
    const entries = toc.getByTestId("mss-toc-entry");
    await expect(entries).toHaveCount(2);
    await expect(entries.first()).toContainText("Narrator: New scene.");
    await expect(entries.nth(1)).toContainText("END");
  });
});
