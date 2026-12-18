/**
 * #14 Socket Wiggle & Micro-Vibration Polish E2E.
 *
 * Verifies the three tactile cues added on top of the 32px hitbox system:
 *  1. Eager hover wiggle — oscillating x/rotate on the socket dot while it
 *     scales to 1.5x; the parent card never shifts (layout invariant).
 *  2. Rejection shake — an illegal wire drop (source→source self-pair)
 *     stamps `data-socket-cue="reject"` on the refused socket, shakes it,
 *     and mutates NOTHING (no edges, no edit badge).
 *  3. Snap pulse — completing a wire-drop Quick-Create stamps
 *     `data-socket-cue="snap"` back on the ORIGIN socket and pulses it
 *     (~500ms) before clearing.
 *
 * Under `reducedMotion: "reduce"` the oscillating x/rotate runs must vanish
 * while every static state (scale swell, accent/red rings, cue attributes)
 * survives. Both modes must end with 0 overlapping card pairs and 0 console
 * or page errors.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

async function enterSandbox(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Try Offline Sandbox/i }).click();
  await expect(page.getByTestId("mss-publish-button")).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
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

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function overlappingPairs(page: Page): Promise<number> {
  const rects: Rect[] = await page
    .locator(".react-flow__node")
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })
    );
  let pairs = 0;
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]!;
      const b = rects[j]!;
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

/**
 * Sample the dot's live transform across a short window. The loop runs IN the
 * page (requestAnimationFrame) — Node-side polling pays CDP round-trip latency
 * (~30-60ms) and routinely misses fast cues like the ~280ms reject shake.
 */
async function sampleDot(
  _page: Page,
  dot: Locator,
  windowMs = 520,
  stepMs = 40
): Promise<{ maxScale: number; txSpread: number }> {
  void stepMs; // kept for call-site readability; the in-page sampler is rAF-paced
  return dot.evaluate(
    async (el, win) => {
      const txs: number[] = [];
      let maxScale = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < win) {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        txs.push(m.e);
        maxScale = Math.max(maxScale, m.a);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return {
        maxScale,
        txSpread: Math.max(...txs) - Math.min(...txs),
      };
    },
    windowMs
  );
}

/** First pane pixel (in a ring around a grab point) that is empty canvas. */
async function findEmptyPanePoint(page: Page, x: number, y: number) {
  return page.evaluate(
    ({ sx, sy }) => {
      for (let r = 140; r < 900; r += 40) {
        for (let a = 0; a < 360; a += 30) {
          const px = Math.round(sx + Math.cos((a * Math.PI) / 180) * r);
          const py = Math.round(sy + Math.sin((a * Math.PI) / 180) * r);
          if (px < 20 || py < 80 || px > innerWidth - 20 || py > innerHeight - 80) {
            continue;
          }
          if (document.elementFromPoint(px, py)?.classList.contains("react-flow__pane")) {
            return { px, py };
          }
        }
      }
      return { px: Math.min(innerWidth - 60, sx + 180), py: Math.min(innerHeight - 60, sy + 160) };
    },
    { sx: x, sy: y }
  );
}

async function hubLocator(page: Page): Promise<Locator> {
  const hub = page
    .locator(".react-flow__node")
    .filter({ has: page.locator('input[value="Offer the token."]') });
  await expect(hub).toHaveCount(1);
  return hub;
}

/**
 * The cues are ephemeral (~620ms) — far shorter than a post-drop assertion
 * poll. Record every `data-socket-cue` transition through a MutationObserver
 * installed BEFORE the drop instead. Entries look like "reject|<nodeid>".
 */
async function startCueRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __cues: string[];
      __cueObs?: MutationObserver;
    };
    w.__cues = [];
    const record = () => {
      document
        .querySelectorAll('[data-socket-cue]:not([data-socket-cue=""])')
        .forEach((el) => {
          const key = `${el.getAttribute("data-socket-cue")}|${el.getAttribute("data-nodeid")}|${el.getAttribute("data-handleid") ?? ""}`;
          if (!w.__cues.includes(key)) w.__cues.push(key);
        });
    };
    w.__cueObs = new MutationObserver(record);
    w.__cueObs.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-socket-cue"],
    });
    record();
  });
}

async function recordedCues(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __cues: string[];
      __cueObs?: MutationObserver;
    };
    w.__cueObs?.disconnect();
    return w.__cues;
  });
}

/**
 * #14 flake fix (2nd gen): during a wire drop the main thread is saturated
 * (drag input + React Flow re-render storm + dev-mode double renders), so
 * rAF-paced sampling of computed styles routinely lands between the shake's
 * extremes. Instead, record the WAAPI animation's KEYFRAMES themselves from a
 * MutationObserver installed BEFORE the drop: the reject cue stamps
 * `data-socket-cue="reject"` in the same commit that starts the animation, so
 * reading `getAnimations()` right after yields the authored translateX values
 * (±3px) with zero frame-timing sensitivity.
 */
async function startShakeRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __shakeTx: number[];
      __shakeObs?: MutationObserver;
    };
    w.__shakeTx = [];
    const capture = (dot: Element) => {
      for (const anim of dot.getAnimations()) {
        const effect = anim.effect as KeyframeEffect | null;
        if (typeof effect?.getKeyframes !== "function") continue;
        for (const kf of effect.getKeyframes()) {
          const raw = (kf as Keyframe & { transform?: string }).transform;
          if (!raw) continue;
          try {
            w.__shakeTx.push(new DOMMatrix(raw).e);
          } catch {
            /* unparsable transform list: ignore */
          }
        }
      }
    };
    w.__shakeObs = new MutationObserver((muts) => {
      for (const m of muts) {
        const handle = m.target as HTMLElement;
        if (handle.getAttribute("data-socket-cue") !== "reject") continue;
        const dot = handle.querySelector('[data-testid="mss-socket-dot"]');
        if (!dot) continue;
        // The animation starts in the same commit; give it a couple of beats
        // and sample repeatedly across the cue window to be robust.
        capture(dot);
        let ticks = 0;
        const again = () => {
          capture(dot);
          if (++ticks < 30) requestAnimationFrame(again);
        };
        requestAnimationFrame(again);
      }
    });
    w.__shakeObs.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-socket-cue"],
    });
  });
}

/** Max translateX travel recorded from reject-cue keyframes (px). */
async function readShakeSpread(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __shakeTx: number[];
      __shakeObs?: MutationObserver;
    };
    const tx = w.__shakeTx ?? [];
    w.__shakeObs?.disconnect();
    if (tx.length === 0) return 0;
    return Math.max(...tx) - Math.min(...tx);
  });
}

/** 100% zoom + TOC teleport so the hub & stay_quiet sockets sit on-screen. */
async function frameHub(page: Page) {
  await page.getByTestId("mss-zoom-readout").click();
  await page.getByTestId("mss-toc-entry").filter({ hasText: /courtyard/i }).click();
  await page.waitForTimeout(600);
  // Settle the pan/zoom glide so captured handle boxes stay valid; on loaded
  // machines 600ms can land mid-animation and staleates every coordinate.
  await expect
    .poll(
      async () => {
        const probe = page.locator(".react-flow__node").first();
        const a = await probe.boundingBox();
        await page.waitForTimeout(120);
        const b = await probe.boundingBox();
        return (
          !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
        );
      },
      { timeout: 5000 }
    )
    .toBe(true);
}

test.describe("Socket Wiggle & Micro-Vibration Polish (#14)", () => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`WIG-01 (${reducedMotion}): hover wiggle oscillates (or stays still under reduce) without shifting the card`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 900 });
      await enterSandbox(page);
      await frameHub(page);

      const hub = await hubLocator(page);
      const hubTransformBefore = await hub.evaluate(
        (el) => (el as HTMLElement).style.transform
      );
      const option0 = hub.locator('[data-handleid="option-0"]');
      const option0Dot = option0.getByTestId("mss-socket-dot");
      await option0.scrollIntoViewIfNeeded();

      await page.mouse.move(0, 0);
      const option0Box = (await option0.boundingBox())!;
      await page.mouse.move(
        option0Box.x + option0Box.width / 2,
        option0Box.y + option0Box.height / 2
      );
      await expect(option0).toHaveAttribute("data-socket-state", "hover");

      const { maxScale, txSpread } = await sampleDot(page, option0Dot);
      // Scale swell is shared by both motion modes.
      expect(maxScale).toBeGreaterThan(1.25);
      if (reducedMotion === "no-preference") {
        // Wiggle: x in [0,-1.5,1.5,-1,1,0] ⇒ visible travel (±~1.5px ⇒ ~3px).
        expect(txSpread).toBeGreaterThan(1);
      } else {
        expect(txSpread).toBeLessThan(0.6);
      }

      // The parent card never shifts.
      const hubTransformAfter = await hub.evaluate(
        (el) => (el as HTMLElement).style.transform
      );
      expect(hubTransformAfter).toBe(hubTransformBefore);
      expect(await overlappingPairs(page)).toBe(0);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });

    test(`WIG-02 (${reducedMotion}): illegal self-pair drop shakes the refused socket with zero AST damage`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 900 });
      await enterSandbox(page);
      await frameHub(page);

      const hub = await hubLocator(page);
      await hub.scrollIntoViewIfNeeded();
      const option0 = hub.locator('[data-handleid="option-0"]');
      const option1 = hub.locator('[data-handleid="option-1"]');
      const option1NodeId = (await option1.getAttribute("data-nodeid"))!;
      const from = (await option0.boundingBox())!;
      const to = (await option1.boundingBox())!;
      const edgesBefore = await page.locator(".react-flow__edge").count();
      await startCueRecorder(page);
      await startShakeRecorder(page);

      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2 + 30, to.y + to.height / 2, {
        steps: 8,
      });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
        steps: 5,
      });
      await page.mouse.up();

      // The swell is slow enough to sample live; the 280ms shake travel is
      // measured from the WAAPI keyframes the pre-drop recorder captured.
      const option1Dot = option1.getByTestId("mss-socket-dot");
      const { maxScale } = await sampleDot(page, option1Dot, 400);
      const shakeSpread = await readShakeSpread(page);

      // The refused socket recorded the reject cue…
      expect(await recordedCues(page)).toContain(
        `reject|${option1NodeId}|option-1`
      );
      expect(maxScale).toBeGreaterThan(1.02);
      if (reducedMotion === "no-preference") {
        // Shake: x in [0,-3,3,-2,2,0] ⇒ ~6px of authored travel.
        expect(shakeSpread).toBeGreaterThan(2);
      } else {
        // Reduced motion: the reject target is pure scale — no x keyframes
        // beyond the static rest position.
        expect(shakeSpread).toBeLessThan(0.6);
      }

      // …and nothing in the document changed: rejection is pure feedback.
      expect(await page.locator(".react-flow__edge").count()).toBe(
        edgesBefore
      );
      await expect(page.getByText(/1 unpublished/)).toBeHidden();
      expect(await overlappingPairs(page)).toBe(0);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });

    test(`WIG-03 (${reducedMotion}): wire-drop Quick-Create snaps a pulse back onto the origin socket`, async ({
      page,
    }) => {
      const { consoleErrors, pageErrors } = trackErrors(page);
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 900 });
      await enterSandbox(page);
      await frameHub(page);

      const hub = await hubLocator(page);
      const option2 = hub.locator('[data-handleid="option-2"]');
      await option2.scrollIntoViewIfNeeded();
      const hubNodeId = (await option2.getAttribute("data-nodeid"))!;
      const box = (await option2.boundingBox())!;
      const grabX = box.x + box.width / 2;
      const grabY = box.y + box.height / 2;
      const drop = await findEmptyPanePoint(page, grabX, grabY);
      await startCueRecorder(page);

      await page.mouse.move(grabX, grabY);
      await page.mouse.down();
      await page.mouse.move(drop.px, drop.py, { steps: 12 });
      await expect(page.locator(".react-flow__connection")).toBeVisible();
      await page.mouse.up();

      // Release over empty canvas opens the Quick-Create menu; completing it
      // rewires this fork slot, so the origin socket must receive the snap.
      await expect(page.getByTestId("mss-quick-create-menu")).toBeVisible();
      await page
        .locator('[data-testid^="mss-quick-create-option-"]')
        .first()
        .click();

      // Sample immediately — the ~500ms arrival pulse beats any poll race.
      const originDot = option2.getByTestId("mss-socket-dot");
      const { maxScale } = await sampleDot(page, originDot, 420);

      expect(await recordedCues(page)).toContain(
        `snap|${hubNodeId}|option-2`
      );
      expect(maxScale).toBeGreaterThan(1.15);
      // The drop really mutated the story (Quick-Create wired in)…
      await expect(page.getByText(/1 unpublished/)).toBeVisible();
      // …and the ephemeral cue self-clears after ~one cycle.
      await expect(option2).toHaveAttribute("data-socket-cue", "", {
        timeout: 2500,
      });

      expect(await overlappingPairs(page)).toBe(0);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  }
});
