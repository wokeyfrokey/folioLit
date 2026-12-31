import { useCallback, useEffect, useRef } from "react";
import type { ChangeEvent, RefObject } from "react";

type TextControl = HTMLInputElement | HTMLTextAreaElement;

export interface LiveTextDraftBinding<T extends TextControl> {
  ref: RefObject<T | null>;
  defaultValue: string;
  onChange: (event: ChangeEvent<T>) => void;
  /** Record a programmatic DOM value change (e.g. a custom paste handler). */
  onValueChange: (next: string) => void;
  onFocus: () => void;
  onBlur: () => void;
}

/** Upper bound on how long a typing burst can lag behind the document. */
export const COMMIT_DEBOUNCE_MS = 160;

export interface DraftTimer {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

const defaultDraftTimer: DraftTimer = {
  set: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
  clear: (id) => globalThis.clearTimeout(id),
};

export interface LiveDraftFlusher {
  /** Commit any pending draft immediately; true when a value was emitted. */
  flush: () => boolean;
  /** True while a debounced draft is waiting to commit. */
  hasPending: () => boolean;
}

const activeFlushers = new Set<LiveDraftFlusher>();

/** Register a mounted draft control with the global flush registry. */
export function registerLiveDraftFlusher(flusher: LiveDraftFlusher): () => void {
  activeFlushers.add(flusher);
  return () => {
    activeFlushers.delete(flusher);
  };
}

export function hasPendingLiveDrafts(): boolean {
  for (const flusher of activeFlushers) {
    if (flusher.hasPending()) return true;
  }
  return false;
}

/**
 * Flush every mounted live draft synchronously (no-op when none are pending).
 * Returns the number of draft commits that actually emitted a value.
 */
export function flushAllLiveTextDrafts(): number {
  let committed = 0;
  // Snapshot first: a flusher's commit can cause an unrelated draft to unmount.
  for (const flusher of Array.from(activeFlushers)) {
    if (flusher.flush()) committed += 1;
  }
  return committed;
}

/**
 * Pure state machine behind `useLiveTextDraft`, kept DOM-free so the debounce,
 * blur-flush, echo-suppression and global-flush semantics are unit-testable.
 */
export class LiveTextDraftEngine {
  private external: string;
  private focused = false;
  private lastSent: string;
  private readonly pendingValues = new Set<string>();
  private pendingValue: string | null = null;
  private timerId: number | null = null;
  private readonly debounceMs: number;
  private readonly timer: DraftTimer;
  private emit: (next: string) => void;

  constructor(
    initial: string,
    commit: (next: string) => void,
    options: { debounceMs?: number; timer?: DraftTimer } = {}
  ) {
    this.external = initial;
    this.lastSent = initial;
    this.emit = commit;
    this.debounceMs = options.debounceMs ?? COMMIT_DEBOUNCE_MS;
    this.timer = options.timer ?? defaultDraftTimer;
  }

  setCommit(commit: (next: string) => void): void {
    this.emit = commit;
  }

  setExternal(external: string): void {
    this.external = external;
  }

  isFocused(): boolean {
    return this.focused;
  }

  hasPending(): boolean {
    return this.pendingValue !== null && this.pendingValue !== this.lastSent;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      this.timer.clear(this.timerId);
      this.timerId = null;
    }
  }

  private commitPending(): boolean {
    const pending = this.pendingValue;
    this.pendingValue = null;
    if (pending !== null && pending !== this.lastSent) {
      this.lastSent = pending;
      this.emit(pending);
      return true;
    }
    return false;
  }

  flush(): boolean {
    this.clearTimer();
    return this.commitPending();
  }

  cancelTimer(): void {
    this.clearTimer();
  }

  focus(): void {
    this.focused = true;
  }

  change(next: string): void {
    this.pendingValues.add(next);
    this.pendingValue = next;
    this.clearTimer();
    this.timerId = this.timer.set(() => {
      this.timerId = null;
      this.commitPending();
    }, this.debounceMs);
  }

  blur(): void {
    this.focused = false;
    this.flush();
    // Once the parent has caught up, drop the echo bookkeeping.
    if (this.external === this.lastSent) {
      this.pendingValues.clear();
    }
  }

  /**
   * Reconcile an unfocused DOM value with a fresh external prop. Returns the
   * value to write into the element, or null when the DOM should be left alone
   * (already in sync or holding a newer value than a late echo).
   */
  reconcileExternal(currentDomValue: string): string | null {
    const external = this.external;
    if (currentDomValue === external) {
      this.pendingValues.clear();
      this.lastSent = external;
      return null;
    }
    // A late echo of one of our own keystrokes: the DOM already holds a newer
    // value, so never roll it back.
    if (this.pendingValues.has(external)) return null;
    this.pendingValues.clear();
    this.lastSent = external;
    return external;
  }
}

/**
 * Uncontrolled, local-first text binding for free-form typing surfaces
 * (React Flow node editors, side panels, drawers and mobile cards).
 *
 * Node/panel `data` updates travel through React state and React Flow's store,
 * several asynchronous hops behind the DOM `input` event. Binding a controlled
 * `value` lets a stale prop overwrite the DOM mid-typing, and committing to the
 * parent on every keystroke re-renders the whole studio per character, which
 * blocks the main thread and drops keystrokes.
 *
 * This hook keeps the DOM value authoritative while the user types (React
 * never writes `value` back) and debounces commits to one trailing update per
 * typing burst (flushed immediately on blur or via `flushAllLiveTextDrafts`).
 * External updates (undo/redo, question switch, draft hydration) are written
 * into the element only while it is unfocused and only when they are not stale
 * echoes of our own keystrokes.
 */
export function useLiveTextDraft<T extends TextControl = HTMLInputElement>(
  external: string,
  commit: (next: string) => void
): LiveTextDraftBinding<T> {
  const ref = useRef<T | null>(null);
  // Keep `defaultValue` frozen at mount: letting it track the live prop would
  // make React rewrite the input's default value on every parent re-render.
  const initialRef = useRef(external);
  const engineRef = useRef<LiveTextDraftEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new LiveTextDraftEngine(external, commit);
  }
  const engine = engineRef.current;
  engine.setCommit(commit);
  engine.setExternal(external);

  useEffect(() => {
    const el = ref.current;
    if (!el || engine.isFocused()) return;
    const next = engine.reconcileExternal(el.value);
    if (next !== null) el.value = next;
  }, [external, engine]);

  const flush = useCallback(() => engine.flush(), [engine]);

  // Register with the global flush registry; on unmount drop any pending
  // timer instead of committing into a possibly-reassigned active target.
  useEffect(() => {
    const unregister = registerLiveDraftFlusher({
      flush,
      hasPending: () => engine.hasPending(),
    });
    return () => {
      unregister();
      engine.cancelTimer();
    };
  }, [engine, flush]);

  const onChange = useCallback(
    (event: ChangeEvent<T>) => {
      // The DOM keeps every keystroke; no parent render runs while a burst is
      // in flight. Commit once typing pauses (or immediately on blur/flush).
      engine.change(event.target.value);
    },
    [engine]
  );

  const onValueChange = useCallback(
    (next: string) => {
      engine.change(next);
    },
    [engine]
  );

  const onFocus = useCallback(() => {
    engine.focus();
  }, [engine]);

  const onBlur = useCallback(() => {
    engine.blur();
  }, [engine]);

  return {
    ref,
    defaultValue: initialRef.current,
    onChange,
    onValueChange,
    onFocus,
    onBlur,
  };
}

export interface DebouncedDraftBinding<T> {
  schedule: (next: T) => void;
  flush: () => boolean;
  cancel: () => void;
  syncExternal: (value: T) => void;
}

/**
 * Pure debounced-commit queue for validated/local controlled inputs (numeric
 * token deltas, parameter sliders). DOM state stays local; only the parent
 * commit is debounced and globally flushable.
 */
export class DebouncedCommitEngine<T> {
  private emit: (next: T) => void;
  private readonly equals: (a: T, b: T) => boolean;
  private readonly debounceMs: number;
  private readonly timer: DraftTimer;
  private lastSent: T;
  private hasPendingValue = false;
  private pendingValue: T | undefined;
  private timerId: number | null = null;

  constructor(
    initial: T,
    commit: (next: T) => void,
    options: {
      debounceMs?: number;
      equals?: (a: T, b: T) => boolean;
      timer?: DraftTimer;
    } = {}
  ) {
    this.lastSent = initial;
    this.emit = commit;
    this.equals = options.equals ?? Object.is;
    this.debounceMs = options.debounceMs ?? COMMIT_DEBOUNCE_MS;
    this.timer = options.timer ?? defaultDraftTimer;
  }

  setCommit(commit: (next: T) => void): void {
    this.emit = commit;
  }

  hasPending(): boolean {
    return this.hasPendingValue;
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      this.timer.clear(this.timerId);
      this.timerId = null;
    }
  }

  schedule(next: T): void {
    if (this.equals(next, this.lastSent)) {
      this.clearTimer();
      this.hasPendingValue = false;
      return;
    }
    this.hasPendingValue = true;
    this.pendingValue = next;
    this.clearTimer();
    this.timerId = this.timer.set(() => {
      this.timerId = null;
      this.flush();
    }, this.debounceMs);
  }

  flush(): boolean {
    this.clearTimer();
    if (!this.hasPendingValue) return false;
    this.hasPendingValue = false;
    const next = this.pendingValue as T;
    this.pendingValue = undefined;
    if (this.equals(next, this.lastSent)) return false;
    this.lastSent = next;
    this.emit(next);
    return true;
  }

  cancel(): void {
    this.clearTimer();
    this.hasPendingValue = false;
    this.pendingValue = undefined;
  }

  cancelTimer(): void {
    this.clearTimer();
  }

  /** Adopt a new external value; clear pending if it already matches. */
  syncExternal(value: T): void {
    this.lastSent = value;
    if (
      this.hasPendingValue &&
      this.equals(this.pendingValue as T, value)
    ) {
      this.cancel();
    }
  }
}

export function useDebouncedDraftCommit<T>(
  initial: T,
  commit: (next: T) => void,
  options?: { debounceMs?: number; equals?: (a: T, b: T) => boolean }
): DebouncedDraftBinding<T> {
  const engineRef = useRef<DebouncedCommitEngine<T> | null>(null);
  if (!engineRef.current) {
    engineRef.current = new DebouncedCommitEngine(initial, commit, options);
  }
  const engine = engineRef.current;
  engine.setCommit(commit);

  const schedule = useCallback((next: T) => engine.schedule(next), [engine]);
  const flush = useCallback(() => engine.flush(), [engine]);
  const cancel = useCallback(() => engine.cancel(), [engine]);
  const syncExternal = useCallback(
    (value: T) => engine.syncExternal(value),
    [engine]
  );

  useEffect(() => {
    const unregister = registerLiveDraftFlusher({
      flush,
      hasPending: () => engine.hasPending(),
    });
    return () => {
      unregister();
      engine.cancelTimer();
    };
  }, [engine, flush]);

  return { schedule, flush, cancel, syncExternal };
}
