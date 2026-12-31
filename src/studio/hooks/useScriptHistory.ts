/**
 * Bounded per-file undo/redo history for the studio.
 *
 * The engine (`ScriptHistoryEngine`) is a plain class with zero React and zero
 * DOM dependencies so it is directly unit-testable; the hook below only mirrors
 * it into render-time values (`canUndo` / `canRedo`) by bumping a version
 * counter whenever a stack actually changes.
 *
 * Contracts:
 *  - Snapshots are the *whole* `ScriptFileAST` captured by reference before a
 *    mutation ran, so undoing back to the initial synced state restores the
 *    exact pre-edit AST — the live `.dialogue` diff and `editedCount` fall back
 *    to `0 edited` because every derived memo re-reads the identical object.
 *  - Stacks are keyed per project-file id, so switching scripts never mixes or
 *    wipes another script's history.
 *  - `MAX_HISTORY = 20` caps BOTH stacks; the 21st push drops the oldest.
 *  - Redo semantics: any fresh push clears `future`; undo/redo move states
 *    between the stacks symmetrically.
 *  - Typing coalescing: consecutive pushes sharing a `coalesceKey` (e.g. one
 *    beat's inline prose) within `COALESCE_WINDOW_MS` collapse into ONE step —
 *    the snapshot of the burst's first keystroke — so a sentence can never
 *    burn all 20 slots. Structural actions pass no key and always push.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { StagedNode } from "@studio/types/staged-nodes";

/** Maximum undo (and redo) snapshots retained per file. */
export const MAX_HISTORY = 20;
/**
 * Maximum per-file stacks retained overall (audit item 42): opening many
 * scripts must not grow history unboundedly; the least-recently-used stack is
 * dropped once the cap is exceeded.
 */
export const MAX_TRACKED_FILES = 15;
/** Window in which same-key edits coalesce into one history step. */
export const COALESCE_WINDOW_MS = 600;

/**
 * Deep-copies a live snapshot before it enters history (audit item 53) so an
 * accidental in-place mutation of the working AST can never rewrite recorded
 * undo steps. The ENGINE contract stays by-reference (its tests assert stack
 * identity); isolation is applied at the App boundary that feeds live objects.
 */
export function isolateSnapshot<T>(value: T): T {
  if (
    typeof structuredClone === "function" &&
    typeof value === "object" &&
    value !== null
  ) {
    try {
      return structuredClone(value);
    } catch {
      return value;
    }
  }
  return value;
}

export interface HistorySnapshot {
  ast: ScriptFileAST;
  stagedNodes: readonly StagedNode[];
  /**
   * Whiteboard manual/local-reflow positions captured with the AST snapshot,
   * so undoing an insert/split/delete also restores the cards' pre-reflow spots.
   */
  manualPositions?: Readonly<Record<string, { x: number; y: number }>>;
}

export interface HistoryRecordOptions {
  /**
   * Identity of the edit stream a snapshot belongs to, e.g. `text:beat_3`.
   * Two records with the same key inside the coalescing window collapse into
   * one undo step. `null`/`undefined` marks a structural mutation: it always
   * pushes immediately and ends any open burst.
   */
  coalesceKey?: string | null;
  /** Injectable clock (tests); defaults to `Date.now()`. */
  now?: number;
}

export type RecordOutcome = "pushed" | "coalesced";

interface FileStack {
  past: HistorySnapshot[];
  future: HistorySnapshot[];
  lastCoalesceKey: string | null;
  lastAt: number;
}

/** Pure, node-safe history manager — no React, no `window`. */
export class ScriptHistoryEngine {
  private readonly stacks = new Map<string, FileStack>();

  private stackFor(fileId: string): FileStack {
    let stack = this.stacks.get(fileId);
    if (stack) {
      // LRU: re-insert so the touched file is the newest Map entry.
      this.stacks.delete(fileId);
      this.stacks.set(fileId, stack);
      return stack;
    }
    stack = { past: [], future: [], lastCoalesceKey: null, lastAt: 0 };
    this.stacks.set(fileId, stack);
    // Audit item 42: cap tracked files; the least-recently-touched stack is
    // dropped first and the just-used file is never the eviction victim.
    if (this.stacks.size > MAX_TRACKED_FILES) {
      for (const staleId of this.stacks.keys()) {
        if (staleId !== fileId) {
          this.stacks.delete(staleId);
          break;
        }
      }
    }
    return stack;
  }

  /** Marks a file's stack as most-recently used without creating one. */
  private touch(fileId: string): void {
    const stack = this.stacks.get(fileId);
    if (!stack) return;
    this.stacks.delete(fileId);
    this.stacks.set(fileId, stack);
  }

  recordSnapshot(
    fileId: string,
    before: HistorySnapshot,
    opts: HistoryRecordOptions = {}
  ): RecordOutcome {
    const now = opts.now ?? Date.now();
    const key = opts.coalesceKey ?? null;
    const stack = this.stackFor(fileId);

    if (
      key !== null &&
      stack.lastCoalesceKey === key &&
      stack.past.length > 0 &&
      now - stack.lastAt <= COALESCE_WINDOW_MS
    ) {
      stack.lastAt = now;
      return "coalesced";
    }

    stack.past = [...stack.past, before].slice(-MAX_HISTORY);
    stack.future = [];
    stack.lastCoalesceKey = key;
    stack.lastAt = now;
    return "pushed";
  }

  undoSnapshot(
    fileId: string,
    current: HistorySnapshot
  ): HistorySnapshot | null {
    const stack = this.stacks.get(fileId);
    if (!stack || stack.past.length === 0) return null;
    this.touch(fileId);
    const restored = stack.past.at(-1);
    if (!restored) return null;
    stack.past = stack.past.slice(0, -1);
    stack.future = [...stack.future, current].slice(-MAX_HISTORY);
    stack.lastCoalesceKey = null;
    return restored;
  }

  redoSnapshot(
    fileId: string,
    current: HistorySnapshot
  ): HistorySnapshot | null {
    const stack = this.stacks.get(fileId);
    if (!stack || stack.future.length === 0) return null;
    this.touch(fileId);
    const reapplied = stack.future.at(-1);
    if (!reapplied) return null;
    stack.future = stack.future.slice(0, -1);
    stack.past = [...stack.past, current].slice(-MAX_HISTORY);
    stack.lastCoalesceKey = null;
    return reapplied;
  }

  /**
   * Captures `before` (the file as it stood prior to a mutation) for `fileId`.
   * Returns whether a snapshot was actually retained, so the hook can skip
   * re-render churn for coalesced keystrokes.
   */
  record(
    fileId: string,
    before: ScriptFileAST,
    opts: HistoryRecordOptions = {}
  ): RecordOutcome {
    return this.recordSnapshot(fileId, { ast: before, stagedNodes: [] }, opts);
  }

  /**
   * Pops the latest snapshot to restore. `current` is the live AST being
   * replaced — it goes onto `future` so `redo()` can come back to it.
   * Returns `null` when nothing is undoable.
   */
  undo(fileId: string, current: ScriptFileAST): ScriptFileAST | null {
    return this.undoSnapshot(fileId, { ast: current, stagedNodes: [] })?.ast ?? null;
  }

  /** Mirror of `undo()`: pops `future`, pushes the replaced state onto `past`. */
  redo(fileId: string, current: ScriptFileAST): ScriptFileAST | null {
    return this.redoSnapshot(fileId, { ast: current, stagedNodes: [] })?.ast ?? null;
  }

  canUndo(fileId: string): boolean {
    return (this.stacks.get(fileId)?.past.length ?? 0) > 0;
  }

  canRedo(fileId: string): boolean {
    return (this.stacks.get(fileId)?.future.length ?? 0) > 0;
  }

  depth(fileId: string): { past: number; future: number } {
    const stack = this.stacks.get(fileId);
    return { past: stack?.past.length ?? 0, future: stack?.future.length ?? 0 };
  }

  /** Drops one file's history (used when an external revert wipes its edits). */
  clear(fileId: string): void {
    this.stacks.delete(fileId);
  }

  clearAll(): void {
    this.stacks.clear();
  }
}

export interface ScriptHistoryApi {
  record(
    fileId: string,
    before: ScriptFileAST,
    opts?: HistoryRecordOptions
  ): void;
  recordSnapshot(
    fileId: string,
    before: HistorySnapshot,
    opts?: HistoryRecordOptions
  ): void;
  undo(fileId: string, current: ScriptFileAST): ScriptFileAST | null;
  undoSnapshot(fileId: string, current: HistorySnapshot): HistorySnapshot | null;
  redo(fileId: string, current: ScriptFileAST): ScriptFileAST | null;
  redoSnapshot(fileId: string, current: HistorySnapshot): HistorySnapshot | null;
  clear(fileId: string): void;
  clearAll(): void;
  depth(fileId: string): { past: number; future: number };
  /** Stack availability for the ACTIVE file, live against the render. */
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * React binding around `ScriptHistoryEngine`. All mutating calls are expected
 * from event handlers (never from render), keeping the engine safe under
 * StrictMode double-invocation.
 */
export function useScriptHistory(activeFileId: string | null): ScriptHistoryApi {
  const engineRef = useRef<ScriptHistoryEngine | null>(null);
  if (!engineRef.current) engineRef.current = new ScriptHistoryEngine();
  const engine = engineRef.current;
  const [version, setVersion] = useState(0);

  const touch = useCallback(() => setVersion((v) => v + 1), []);

  const record = useCallback(
    (fileId: string, before: ScriptFileAST, opts?: HistoryRecordOptions) => {
      // Audit item 53: isolate at the hook boundary so recorded history is
      // immune to later in-place mutations of the live project objects.
      if (engine.record(fileId, isolateSnapshot(before), opts) === "pushed") touch();
    },
    [engine, touch]
  );

  const recordSnapshot = useCallback(
    (fileId: string, before: HistorySnapshot, opts?: HistoryRecordOptions) => {
      if (
        engine.recordSnapshot(fileId, isolateSnapshot(before), opts) === "pushed"
      )
        touch();
    },
    [engine, touch]
  );

  const undo = useCallback(
    (fileId: string, current: ScriptFileAST) => {
      const restored = engine.undo(fileId, isolateSnapshot(current));
      if (restored) touch();
      return restored;
    },
    [engine, touch]
  );

  const undoSnapshot = useCallback(
    (fileId: string, current: HistorySnapshot) => {
      const restored = engine.undoSnapshot(fileId, isolateSnapshot(current));
      if (restored) touch();
      return restored;
    },
    [engine, touch]
  );

  const redo = useCallback(
    (fileId: string, current: ScriptFileAST) => {
      const reapplied = engine.redo(fileId, isolateSnapshot(current));
      if (reapplied) touch();
      return reapplied;
    },
    [engine, touch]
  );

  const redoSnapshot = useCallback(
    (fileId: string, current: HistorySnapshot) => {
      const reapplied = engine.redoSnapshot(fileId, isolateSnapshot(current));
      if (reapplied) touch();
      return reapplied;
    },
    [engine, touch]
  );

  const clear = useCallback(
    (fileId: string) => {
      engine.clear(fileId);
      touch();
    },
    [engine, touch]
  );

  const clearAll = useCallback(() => {
    engine.clearAll();
    touch();
  }, [engine, touch]);

  return useMemo<ScriptHistoryApi>(
    // `version` participates so stacks mutated through the ref re-derive the
    // canUndo/canRedo booleans for the toolbar after every real change.
    () => ({
      record,
      recordSnapshot,
      undo,
      undoSnapshot,
      redo,
      redoSnapshot,
      clear,
      clearAll,
      depth: (fileId: string) => engine.depth(fileId),
      canUndo: activeFileId !== null && engine.canUndo(activeFileId),
      canRedo: activeFileId !== null && engine.canRedo(activeFileId),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      activeFileId,
      version,
      record,
      recordSnapshot,
      undo,
      undoSnapshot,
      redo,
      redoSnapshot,
      clear,
      clearAll,
      engine,
    ]
  );
}
