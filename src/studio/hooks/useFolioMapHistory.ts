/**
 * Bounded per-map undo/redo history for `.foliomap` story maps.
 *
 * Strictly isolated from `useScriptHistory.ts` so undoing in Map view never
 * touches the active `.dialogue` script, and switching between maps never
 * leaks stale undo steps from another map.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { FolioMapDocument } from "@core/foliomap";
import {
  COALESCE_WINDOW_MS,
  MAX_HISTORY,
  MAX_TRACKED_FILES,
  isolateSnapshot,
  type HistoryRecordOptions,
  type RecordOutcome,
} from "./useScriptHistory";

interface MapStack {
  past: FolioMapDocument[];
  future: FolioMapDocument[];
  lastCoalesceKey: string | null;
  lastAt: number;
}

/** Pure, node-safe undo/redo engine keyed per `.foliomap` repo path. */
export class FolioMapHistoryEngine {
  private readonly stacks = new Map<string, MapStack>();

  private stackFor(mapPath: string): MapStack {
    let stack = this.stacks.get(mapPath);
    if (stack) {
      this.stacks.delete(mapPath);
      this.stacks.set(mapPath, stack);
      return stack;
    }
    stack = { past: [], future: [], lastCoalesceKey: null, lastAt: 0 };
    this.stacks.set(mapPath, stack);
    if (this.stacks.size > MAX_TRACKED_FILES) {
      for (const stale of this.stacks.keys()) {
        if (stale !== mapPath) {
          this.stacks.delete(stale);
          break;
        }
      }
    }
    return stack;
  }

  private touch(mapPath: string): void {
    const stack = this.stacks.get(mapPath);
    if (!stack) return;
    this.stacks.delete(mapPath);
    this.stacks.set(mapPath, stack);
  }

  record(
    mapPath: string,
    before: FolioMapDocument,
    opts: HistoryRecordOptions = {}
  ): RecordOutcome {
    const now = opts.now ?? Date.now();
    const key = opts.coalesceKey ?? null;
    const stack = this.stackFor(mapPath);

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

  undo(mapPath: string, current: FolioMapDocument): FolioMapDocument | null {
    const stack = this.stacks.get(mapPath);
    if (!stack || stack.past.length === 0) return null;
    this.touch(mapPath);
    const restored = stack.past.at(-1);
    if (!restored) return null;
    stack.past = stack.past.slice(0, -1);
    stack.future = [...stack.future, current].slice(-MAX_HISTORY);
    stack.lastCoalesceKey = null;
    return restored;
  }

  redo(mapPath: string, current: FolioMapDocument): FolioMapDocument | null {
    const stack = this.stacks.get(mapPath);
    if (!stack || stack.future.length === 0) return null;
    this.touch(mapPath);
    const reapplied = stack.future.at(-1);
    if (!reapplied) return null;
    stack.future = stack.future.slice(0, -1);
    stack.past = [...stack.past, current].slice(-MAX_HISTORY);
    stack.lastCoalesceKey = null;
    return reapplied;
  }

  canUndo(mapPath: string): boolean {
    return (this.stacks.get(mapPath)?.past.length ?? 0) > 0;
  }

  canRedo(mapPath: string): boolean {
    return (this.stacks.get(mapPath)?.future.length ?? 0) > 0;
  }

  depth(mapPath: string): { past: number; future: number } {
    const stack = this.stacks.get(mapPath);
    return { past: stack?.past.length ?? 0, future: stack?.future.length ?? 0 };
  }

  clear(mapPath: string): void {
    this.stacks.delete(mapPath);
  }

  clearAll(): void {
    this.stacks.clear();
  }
}

export interface FolioMapHistoryApi {
  record(
    mapPath: string,
    before: FolioMapDocument,
    opts?: HistoryRecordOptions
  ): void;
  undo(mapPath: string, current: FolioMapDocument): FolioMapDocument | null;
  redo(mapPath: string, current: FolioMapDocument): FolioMapDocument | null;
  clear(mapPath: string): void;
  clearAll(): void;
  depth(mapPath: string): { past: number; future: number };
  canUndo: boolean;
  canRedo: boolean;
}

export function useFolioMapHistory(
  activeMapPath: string | null
): FolioMapHistoryApi {
  const engineRef = useRef<FolioMapHistoryEngine | null>(null);
  if (!engineRef.current) engineRef.current = new FolioMapHistoryEngine();
  const engine = engineRef.current;
  const [version, setVersion] = useState(0);
  const touch = useCallback(() => setVersion((v) => v + 1), []);

  const record = useCallback(
    (mapPath: string, before: FolioMapDocument, opts?: HistoryRecordOptions) => {
      if (engine.record(mapPath, isolateSnapshot(before), opts) === "pushed") {
        touch();
      }
    },
    [engine, touch]
  );

  const undo = useCallback(
    (mapPath: string, current: FolioMapDocument) => {
      const restored = engine.undo(mapPath, isolateSnapshot(current));
      if (restored) touch();
      return restored;
    },
    [engine, touch]
  );

  const redo = useCallback(
    (mapPath: string, current: FolioMapDocument) => {
      const reapplied = engine.redo(mapPath, isolateSnapshot(current));
      if (reapplied) touch();
      return reapplied;
    },
    [engine, touch]
  );

  const clear = useCallback(
    (mapPath: string) => {
      engine.clear(mapPath);
      touch();
    },
    [engine, touch]
  );

  const clearAll = useCallback(() => {
    engine.clearAll();
    touch();
  }, [engine, touch]);

  return useMemo<FolioMapHistoryApi>(
    () => ({
      record,
      undo,
      redo,
      clear,
      clearAll,
      depth: (mapPath: string) => engine.depth(mapPath),
      canUndo: activeMapPath !== null && engine.canUndo(activeMapPath),
      canRedo: activeMapPath !== null && engine.canRedo(activeMapPath),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeMapPath, version, record, undo, redo, clear, clearAll, engine]
  );
}
