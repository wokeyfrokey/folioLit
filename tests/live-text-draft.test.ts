/**
 * Pure unit coverage for the shared live-draft hook engine and global flush
 * registry: debounce coalescing, blur flush without double-commit, synchronous
 * global flush, stale-echo suppression, and debounced numeric/range commits.
 *
 * Runs under the `node` vitest environment — no DOM required because the
 * engines are DOM-free and `useLiveTextDraft` is a thin React wrapper.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThoughtFormulasDocument } from "@core/thought-formulas";
import {
  COMMIT_DEBOUNCE_MS,
  DebouncedCommitEngine,
  LiveTextDraftEngine,
  flushAllLiveTextDrafts,
  hasPendingLiveDrafts,
  registerLiveDraftFlusher,
} from "@studio/hooks/useLiveTextDraft";
import { ThoughtFormulasHistoryEngine } from "@studio/recipes/useThoughtFormulasHistory";

afterEach(() => {
  vi.useRealTimers();
});

describe("LiveTextDraftEngine", () => {
  it("coalesces rapid typing into one trailing commit", () => {
    vi.useFakeTimers();
    const commits: string[] = [];
    const engine = new LiveTextDraftEngine("start", (v) => commits.push(v));
    engine.focus();
    engine.change("s");
    engine.change("st");
    engine.change("sta");
    expect(commits).toEqual([]);
    vi.advanceTimersByTime(COMMIT_DEBOUNCE_MS - 1);
    expect(commits).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(commits).toEqual(["sta"]);
  });

  it("flushes immediately on blur and never double-commits afterwards", () => {
    vi.useFakeTimers();
    const commits: string[] = [];
    const engine = new LiveTextDraftEngine("", (v) => commits.push(v));
    engine.focus();
    engine.change("hello");
    engine.blur();
    expect(commits).toEqual(["hello"]);
    // Repeated blur / flush / timer advance must not emit a duplicate.
    engine.blur();
    expect(engine.flush()).toBe(false);
    vi.advanceTimersByTime(COMMIT_DEBOUNCE_MS * 3);
    expect(commits).toEqual(["hello"]);
  });

  it("does not commit a redundant blur after the debounce already fired", () => {
    vi.useFakeTimers();
    const commits: string[] = [];
    const engine = new LiveTextDraftEngine("", (v) => commits.push(v));
    engine.focus();
    engine.change("abc");
    vi.advanceTimersByTime(COMMIT_DEBOUNCE_MS);
    expect(commits).toEqual(["abc"]);
    engine.blur();
    expect(commits).toEqual(["abc"]);
  });

  it("keeps the DOM value authoritative over stale external echoes", () => {
    const engine = new LiveTextDraftEngine("old", () => {});
    engine.focus();
    engine.change("t");
    engine.change("ty");
    engine.change("typ");
    engine.cancelTimer();
    // Late echo of an older keystroke must never roll the DOM back.
    engine.setExternal("ty");
    expect(engine.reconcileExternal("typ")).toBeNull();
    // A genuinely external value (undo/draft switch) syncs while unfocused.
    engine.blur();
    engine.setExternal("undo");
    expect(engine.reconcileExternal("typ")).toBe("undo");
    // Already in sync: leave the element untouched.
    engine.setExternal("undo");
    expect(engine.reconcileExternal("undo")).toBeNull();
  });
});

describe("global live-draft flush registry", () => {
  it("flushes every pending draft synchronously and cancels their timers", () => {
    vi.useFakeTimers();
    const aCommits: string[] = [];
    const bCommits: string[] = [];
    const a = new LiveTextDraftEngine("", (v) => aCommits.push(v));
    const b = new LiveTextDraftEngine("", (v) => bCommits.push(v));
    const unregA = registerLiveDraftFlusher({
      flush: () => a.flush(),
      hasPending: () => a.hasPending(),
    });
    const unregB = registerLiveDraftFlusher({
      flush: () => b.flush(),
      hasPending: () => b.hasPending(),
    });

    a.focus();
    b.focus();
    a.change("alpha");
    b.change("beta");
    expect(hasPendingLiveDrafts()).toBe(true);
    expect(flushAllLiveTextDrafts()).toBe(2);
    expect(aCommits).toEqual(["alpha"]);
    expect(bCommits).toEqual(["beta"]);
    expect(hasPendingLiveDrafts()).toBe(false);
    // Timers were cleared: no second commit after the debounce window.
    vi.advanceTimersByTime(COMMIT_DEBOUNCE_MS * 2);
    expect(aCommits).toEqual(["alpha"]);
    expect(bCommits).toEqual(["beta"]);
    expect(flushAllLiveTextDrafts()).toBe(0);

    unregA();
    unregB();
    expect(hasPendingLiveDrafts()).toBe(false);
  });
});

describe("DebouncedCommitEngine", () => {
  it("coalesces numeric edits, skips no-op values, and flushes on demand", () => {
    vi.useFakeTimers();
    const commits: Array<number | null> = [];
    const engine = new DebouncedCommitEngine<number | null>(null, (v) =>
      commits.push(v)
    );
    engine.schedule(null); // equals initial baseline → no-op
    engine.schedule(1);
    engine.schedule(2);
    vi.advanceTimersByTime(COMMIT_DEBOUNCE_MS);
    expect(commits).toEqual([2]);
    // Same value as lastSent is suppressed.
    engine.schedule(2);
    expect(engine.flush()).toBe(false);
    expect(commits).toEqual([2]);
    // Blur/global flush after a pending edit commits once.
    engine.schedule(-3);
    expect(engine.flush()).toBe(true);
    expect(engine.flush()).toBe(false);
    expect(commits).toEqual([2, -3]);
  });

  it("coalesces token / export-setting history edits into one undo step", () => {
    vi.useFakeTimers();
    const history = new ThoughtFormulasHistoryEngine();
    const doc = {
      version: 1,
      thoughts: [],
      canonical_categories: [],
      questions: [],
    } as unknown as ThoughtFormulasDocument;
    for (let i = 0; i < 6; i += 1) {
      history.record(doc, { coalesceKey: "mix-token:row_1" });
    }
    expect(history.depth().past).toBe(1);
    for (let i = 0; i < 4; i += 1) {
      history.record(doc, { coalesceKey: "export-setting:dataRootDir" });
    }
    expect(history.depth().past).toBe(2);
    // A different field / row still gets its own undo step.
    history.record(doc, { coalesceKey: "export-setting:orphanScanFolder" });
    history.record(doc, { coalesceKey: "mix-token:row_2" });
    expect(history.depth().past).toBe(4);
  });

  it("syncExternal adopts undo values and clears matching pending drafts", () => {
    vi.useFakeTimers();
    const commits: Array<number | null> = [];
    const engine = new DebouncedCommitEngine<number | null>(null, (v) =>
      commits.push(v)
    );
    engine.schedule(5);
    engine.syncExternal(5); // parent echo caught up
    expect(engine.hasPending()).toBe(false);
    expect(engine.flush()).toBe(false);
    // Undo moves the baseline; re-entering the old value schedules again.
    engine.syncExternal(null);
    engine.schedule(5);
    expect(engine.flush()).toBe(true);
    expect(commits).toEqual([5]);
  });
});
