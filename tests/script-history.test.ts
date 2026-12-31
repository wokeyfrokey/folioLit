/**
 * Pure unit coverage for the bounded undo/redo engine: cap semantics, redo
 * clearing, typing coalescing, and per-file stack isolation. The engine is
 * DOM-free (vitest runs `node`), so these test the real production class.
 */
import { describe, expect, it } from "vitest";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import {
  COALESCE_WINDOW_MS,
  MAX_HISTORY,
  MAX_TRACKED_FILES,
  ScriptHistoryEngine,
  isolateSnapshot,
} from "@studio/hooks/useScriptHistory";

/** Opaque sentinel ASTs — the engine never inspects file contents. */
const file = (tag: string): ScriptFileAST => ({ __tag: tag } as unknown as ScriptFileAST);

describe("ScriptHistoryEngine", () => {
  it("caps past at MAX_HISTORY and drops the oldest snapshot first", () => {
    const h = new ScriptHistoryEngine();
    const snaps = Array.from({ length: 25 }, (_, i) => file(`v${i}`));
    snaps.forEach((s) => h.record("a.dlg", s));

    expect(h.depth("a.dlg").past).toBe(MAX_HISTORY);
    expect(MAX_HISTORY).toBe(20);

    // Undo walks newest → oldest; the 20 retained snapshots are the LAST 20.
    const restored: string[] = [];
    let current = file("live");
    for (let i = 0; i < 25; i++) {
      const back = h.undo("a.dlg", current);
      if (!back) break;
      restored.push((back as unknown as { __tag: string }).__tag);
      current = back;
    }
    expect(restored).toHaveLength(20);
    expect(restored[0]).toBe("v24");
    expect(restored[19]).toBe("v5"); // v0..v4 were dropped as too old
    expect(h.canUndo("a.dlg")).toBe(false);
  });

  it("caps future at MAX_HISTORY while stepping back", () => {
    const h = new ScriptHistoryEngine();
    for (let i = 0; i < 25; i++) h.record("a.dlg", file(`v${i}`));
    let current = file("live");
    for (let i = 0; i < MAX_HISTORY; i++) {
      const back = h.undo("a.dlg", current);
      expect(back).not.toBeNull();
      current = back as ScriptFileAST;
    }
    expect(h.depth("a.dlg").future).toBe(MAX_HISTORY);
  });

  it("undo → redo round-trips exactly and a new mutation clears future", () => {
    const h = new ScriptHistoryEngine();
    const v1 = file("v1");
    const v2 = file("v2");
    h.record("a.dlg", v1);
    h.record("a.dlg", v2);

    // Current state is v3 (= after v2's mutation). Undo returns v2.
    const back = h.undo("a.dlg", file("v3"));
    expect(back).toBe(v2);
    expect(h.canRedo("a.dlg")).toBe(true);

    // Redo returns the state that was replaced.
    const fwd = h.redo("a.dlg", v2);
    expect(fwd).not.toBeNull();
    expect((fwd as unknown as { __tag: string }).__tag).toBe("v3");

    // New mutation after an undo wipes the redo branch.
    h.undo("a.dlg", v2);
    expect(h.canRedo("a.dlg")).toBe(true);
    h.record("a.dlg", file("branch"));
    expect(h.canRedo("a.dlg")).toBe(false);
    expect(h.depth("a.dlg").future).toBe(0);
  });

  it("coalesces same-beat typing inside the window into ONE step", () => {
    const h = new ScriptHistoryEngine();
    const first = file("before-typing");
    expect(h.record("a.dlg", first, { coalesceKey: "text:b1", now: 1000 })).toBe(
      "pushed"
    );
    // Rapid keystrokes: same key, every 60ms — nothing new retained.
    for (let t = 1060; t <= 1540; t += 60) {
      expect(
        h.record("a.dlg", file(`mid-${t}`), { coalesceKey: "text:b1", now: t })
      ).toBe("coalesced");
    }
    expect(h.depth("a.dlg").past).toBe(1);
    // The single undo target is the PRE-BURST snapshot, not the last keystroke.
    expect(h.undo("a.dlg", file("typed"))).toBe(first);
  });

  it("breaks coalescing across window, key change, structural edits and undo", () => {
    const h = new ScriptHistoryEngine();
    h.record("a.dlg", file("s1"), { coalesceKey: "text:b1", now: 0 });

    // Different beat → distinct step.
    h.record("a.dlg", file("s2"), { coalesceKey: "text:b2", now: 10 });
    // Structural (no key) → immediate distinct step even right after a burst.
    h.record("a.dlg", file("s3"), { now: 20 });
    // Same key again after the structural edit → fresh burst, pushed.
    h.record("a.dlg", file("s4"), { coalesceKey: "text:b3", now: 30 });
    // Same key past the window → new snapshot.
    h.record("a.dlg", file("s5"), {
      coalesceKey: "text:b3",
      now: 30 + COALESCE_WINDOW_MS + 1,
    });
    expect(h.depth("a.dlg").past).toBe(5);

    // An undo ends any open burst: same key immediately after still pushes.
    h.undo("a.dlg", file("cur"));
    expect(
      h.record("a.dlg", file("s6"), { coalesceKey: "text:b3", now: 0 })
    ).toBe("pushed");
  });

  it("isolates stacks per file id", () => {
    const h = new ScriptHistoryEngine();
    const a1 = file("a1");
    const b1 = file("b1");
    const b2 = file("b2");
    h.record("a.dlg", a1);
    h.record("b.dlg", b1);
    h.record("b.dlg", b2);

    expect(h.depth("a.dlg")).toEqual({ past: 1, future: 0 });
    expect(h.depth("b.dlg")).toEqual({ past: 2, future: 0 });
    // Undoing A must not touch (or wipe) B's stacks.
    expect(h.undo("a.dlg", file("alive"))).toBe(a1);
    expect(h.depth("b.dlg")).toEqual({ past: 2, future: 0 });
    expect(h.undo("b.dlg", file("alive"))).toBe(b2);
    expect(h.depth("a.dlg")).toEqual({ past: 0, future: 1 });
  });

  it("restores pre-reflow manual positions on undo and reapplies them on redo", () => {
    const h = new ScriptHistoryEngine();
    const beforeAst = file("before");
    const afterAst = file("after");
    const beforePositions = { A: { x: 0, y: 0 }, B: { x: 800, y: 0 } };
    const afterPositions = {
      A: { x: 0, y: 0 },
      N: { x: 328, y: 0 },
      B: { x: 1128, y: 0 },
    };

    h.recordSnapshot("layout.dlg", {
      ast: beforeAst,
      stagedNodes: [],
      manualPositions: beforePositions,
    });
    const undone = h.undoSnapshot("layout.dlg", {
      ast: afterAst,
      stagedNodes: [],
      manualPositions: afterPositions,
    });
    expect(undone?.ast).toBe(beforeAst);
    expect(undone?.manualPositions).toEqual(beforePositions);

    const redone = h.redoSnapshot("layout.dlg", {
      ast: beforeAst,
      stagedNodes: [],
      manualPositions: beforePositions,
    });
    expect(redone?.ast).toBe(afterAst);
    expect(redone?.manualPositions).toEqual(afterPositions);
  });

  it("returns null from empty stacks and clears history on demand", () => {
    const h = new ScriptHistoryEngine();
    expect(h.undo("ghost.dlg", file("x"))).toBeNull();
    expect(h.redo("ghost.dlg", file("x"))).toBeNull();
    expect(h.canUndo("ghost.dlg")).toBe(false);
    expect(h.canRedo("ghost.dlg")).toBe(false);

    h.record("a.dlg", file("a1"));
    h.undo("a.dlg", file("live"));
    expect(h.canRedo("a.dlg")).toBe(true);

    h.clear("a.dlg");
    expect(h.depth("a.dlg")).toEqual({ past: 0, future: 0 });
    h.record("a.dlg", file("a2"));
    h.record("b.dlg", file("b1"));
    h.clearAll();
    expect(h.canUndo("a.dlg")).toBe(false);
    expect(h.canUndo("b.dlg")).toBe(false);
  });
});

describe("History growth bounds (audit items 42/53)", () => {
  it("evicts least-recently-used file stacks past MAX_TRACKED_FILES", () => {
    const h = new ScriptHistoryEngine();
    for (let i = 0; i < MAX_TRACKED_FILES; i++) {
      h.record(`f${i}.dlg`, file(`v${i}`));
    }
    // Touch f0 (a real record re-orders the Map; canUndo is read-only).
    h.record("f0.dlg", file("v0b"));
    expect(h.canUndo("f0.dlg")).toBe(true);
    // A brand-new file overflows the cap and must evict the LRU victim (f1,
    // since f0 was just touched), never the current file.
    h.record("fresh.dlg", file("v-new"));
    expect(h.canUndo("f1.dlg")).toBe(false);
    expect(h.depth("f1.dlg").past).toBe(0);
    expect(h.canUndo("f0.dlg")).toBe(true);
    expect(h.canUndo("fresh.dlg")).toBe(true);

    // Continuing to add files keeps the tracked set bounded.
    for (let i = 0; i < 10; i++) h.record(`extra${i}.dlg`, file("x"));
    let tracked = 0;
    for (let i = 0; i < MAX_TRACKED_FILES; i++) {
      if (h.canUndo(`f${i}.dlg`)) tracked += 1;
    }
    expect(tracked + 1 + 10).toBeLessThanOrEqual(MAX_TRACKED_FILES);
  });

  it("undo/redo touches keep a stack alive while cold stacks die", () => {
    const h = new ScriptHistoryEngine();
    for (let i = 0; i < MAX_TRACKED_FILES; i++) {
      h.record(`g${i}.dlg`, file("v"));
    }
    for (let r = 0; r < 5; r++) h.undo("g0.dlg", file("live"));
    h.record("overflow.dlg", file("v"));
    // g0's stack survived (it was most-recently-touched): redo still works.
    expect(h.redo("g0.dlg", file("now"))).not.toBeNull();
    // g1 was the LRU victim.
    expect(h.depth("g1.dlg").past).toBe(0);
  });

  it("isolateSnapshot deep-copies plain objects and passes primitives", () => {
    const src = { ast: { dirty: true, sections: [{ uid: "s" }] }, stagedNodes: [] };
    const copy = isolateSnapshot(src);
    expect(copy).not.toBe(src);
    expect(copy.ast).not.toBe(src.ast);
    expect(copy).toEqual(src);
    expect(isolateSnapshot("str")).toBe("str");
    expect(isolateSnapshot(null)).toBe(null);
  });
});
