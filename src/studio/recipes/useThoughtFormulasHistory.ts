/**
 * Isolated undo/redo history for `thought_formulas.folioformula`.
 *
 * Strictly separate from `useScriptHistory.ts` and `useFolioMapHistory.ts` so
 * undoing in Thought Connections never touches `.dialogue` scripts or `.foliomap`
 * story maps.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { ThoughtFormulasDocument } from "@core/thought-formulas";
import {
  COALESCE_WINDOW_MS,
  MAX_HISTORY,
  isolateSnapshot,
  type HistoryRecordOptions,
  type RecordOutcome,
} from "../hooks/useScriptHistory";

/** Pure, node-safe undo/redo engine for ThoughtFormulasDocument snapshots. */
export class ThoughtFormulasHistoryEngine {
  private past: ThoughtFormulasDocument[] = [];
  private future: ThoughtFormulasDocument[] = [];
  private lastCoalesceKey: string | null = null;
  private lastAt = 0;

  record(
    before: ThoughtFormulasDocument,
    opts: HistoryRecordOptions = {}
  ): RecordOutcome {
    const now = opts.now ?? Date.now();
    const key = opts.coalesceKey ?? null;

    if (
      key !== null &&
      this.lastCoalesceKey === key &&
      this.past.length > 0 &&
      now - this.lastAt <= COALESCE_WINDOW_MS
    ) {
      this.lastAt = now;
      return "coalesced";
    }

    this.past = [...this.past, before].slice(-MAX_HISTORY);
    this.future = [];
    this.lastCoalesceKey = key;
    this.lastAt = now;
    return "pushed";
  }

  undo(current: ThoughtFormulasDocument): ThoughtFormulasDocument | null {
    if (this.past.length === 0) return null;
    const restored = this.past.at(-1);
    if (!restored) return null;
    this.past = this.past.slice(0, -1);
    this.future = [...this.future, current].slice(-MAX_HISTORY);
    this.lastCoalesceKey = null;
    return restored;
  }

  redo(current: ThoughtFormulasDocument): ThoughtFormulasDocument | null {
    if (this.future.length === 0) return null;
    const reapplied = this.future.at(-1);
    if (!reapplied) return null;
    this.future = this.future.slice(0, -1);
    this.past = [...this.past, current].slice(-MAX_HISTORY);
    this.lastCoalesceKey = null;
    return reapplied;
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  depth(): { past: number; future: number } {
    return { past: this.past.length, future: this.future.length };
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.lastCoalesceKey = null;
    this.lastAt = 0;
  }
}

export interface ThoughtFormulasHistoryApi {
  record(before: ThoughtFormulasDocument, opts?: HistoryRecordOptions): void;
  undo(current: ThoughtFormulasDocument): ThoughtFormulasDocument | null;
  redo(current: ThoughtFormulasDocument): ThoughtFormulasDocument | null;
  clear(): void;
  depth(): { past: number; future: number };
  canUndo: boolean;
  canRedo: boolean;
}

export function useThoughtFormulasHistory(): ThoughtFormulasHistoryApi {
  const engineRef = useRef<ThoughtFormulasHistoryEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new ThoughtFormulasHistoryEngine();
  }
  const engine = engineRef.current;
  const [version, setVersion] = useState(0);
  const touch = useCallback(() => setVersion((v) => v + 1), []);

  const record = useCallback(
    (before: ThoughtFormulasDocument, opts?: HistoryRecordOptions) => {
      if (engine.record(isolateSnapshot(before), opts) === "pushed") {
        touch();
      }
    },
    [engine, touch]
  );

  const undo = useCallback(
    (current: ThoughtFormulasDocument) => {
      const restored = engine.undo(isolateSnapshot(current));
      if (restored) touch();
      return restored;
    },
    [engine, touch]
  );

  const redo = useCallback(
    (current: ThoughtFormulasDocument) => {
      const reapplied = engine.redo(isolateSnapshot(current));
      if (reapplied) touch();
      return reapplied;
    },
    [engine, touch]
  );

  const clear = useCallback(() => {
    engine.clear();
    touch();
  }, [engine, touch]);

  return useMemo<ThoughtFormulasHistoryApi>(
    () => ({
      record,
      undo,
      redo,
      clear,
      depth: () => engine.depth(),
      canUndo: engine.canUndo(),
      canRedo: engine.canRedo(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, record, undo, redo, clear, engine]
  );
}
