/**
 * Unified, ephemeral Change Notification Store (`ChangeToastStack`).
 *
 * Consolidates all Studio notifications (node creation, debounced/coalesced
 * inline edits, cursor/card splits, socket rewiring, staging, `~ start`
 * protection warnings, and undoable deletions) into one in-memory bus.
 * Zero `localStorage` usage; zero `.dialogue` pollution.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";

export type ChangeNotificationKind =
  | "created"
  | "edited"
  | "deleted"
  | "rewired"
  | "staged"
  | "info"
  | "warning";

export interface NotificationTarget {
  repoPath: string;
  beatUid?: string;
  sectionTitle?: string;
  lineNumber?: number;
}

export interface ChangeNotificationInput {
  kind: ChangeNotificationKind;
  title: string;
  detail?: string;
  target?: NotificationTarget;
  undoable?: boolean;
  coalesceKey?: string;
  debounceMs?: number;
}

export interface ChangeNotification {
  id: string;
  kind: ChangeNotificationKind;
  title: string;
  detail?: string;
  target?: NotificationTarget;
  undoable?: boolean;
  coalesceKey?: string;
  createdAt: number;
  ttlMs: number;
}

export const MAX_VISIBLE_TOASTS = 3;
export const DEFAULT_TTL_MS = 4500;
export const UNDOABLE_TTL_MS = 6000;
export const INLINE_EDIT_DEBOUNCE_MS = 700;

interface TimerState {
  timer: ReturnType<typeof setTimeout> | null;
  startedAt: number;
  remainingMs: number;
  paused: boolean;
}

function truncateDetail(detail: string | undefined): string | undefined {
  if (!detail) return undefined;
  const clean = detail.replace(/\s+/g, " ").trim();
  if (clean.length <= 72) return clean;
  return `${clean.slice(0, 69)}…`;
}

export class ChangeNotificationStore {
  private items: ChangeNotification[] = [];
  private timers = new Map<string, TimerState>();
  private debounceTimers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; input: ChangeNotificationInput }
  >();
  private listeners = new Set<() => void>();
  private seq = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): readonly ChangeNotification[] => this.items;

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private clearDismissTimer(id: string): void {
    const state = this.timers.get(id);
    if (state?.timer) {
      clearTimeout(state.timer);
    }
    this.timers.delete(id);
  }

  private scheduleDismiss(id: string, delayMs: number): void {
    const existing = this.timers.get(id);
    if (existing?.timer) {
      clearTimeout(existing.timer);
    }
    const timer = setTimeout(() => {
      this.dismiss(id);
    }, delayMs);
    this.timers.set(id, {
      timer,
      startedAt: Date.now(),
      remainingMs: delayMs,
      paused: false,
    });
  }

  private commit(input: ChangeNotificationInput): ChangeNotification {
    const ttlMs = input.undoable ? UNDOABLE_TTL_MS : DEFAULT_TTL_MS;
    const detail = truncateDetail(input.detail);
    const now = Date.now();

    if (input.coalesceKey) {
      const existingIdx = this.items.findIndex(
        (item) => item.coalesceKey === input.coalesceKey
      );
      if (existingIdx >= 0) {
        const existing = this.items[existingIdx]!;
        const updated: ChangeNotification = {
          ...existing,
          kind: input.kind,
          title: input.title,
          ...(detail !== undefined ? { detail } : {}),
          ...(input.target !== undefined ? { target: input.target } : {}),
          ...(input.undoable !== undefined ? { undoable: input.undoable } : {}),
          createdAt: now,
          ttlMs,
        };
        const rest = this.items.filter((_, idx) => idx !== existingIdx);
        this.items = [updated, ...rest].slice(0, MAX_VISIBLE_TOASTS);
        this.scheduleDismiss(updated.id, ttlMs);
        this.emit();
        return updated;
      }
    }

    this.seq += 1;
    const id = `toast_${now}_${this.seq}`;
    const created: ChangeNotification = {
      id,
      kind: input.kind,
      title: input.title,
      ...(detail !== undefined ? { detail } : {}),
      ...(input.target !== undefined ? { target: input.target } : {}),
      ...(input.undoable !== undefined ? { undoable: input.undoable } : {}),
      ...(input.coalesceKey !== undefined
        ? { coalesceKey: input.coalesceKey }
        : {}),
      createdAt: now,
      ttlMs,
    };

    const next = [created, ...this.items];
    const dropped = next.slice(MAX_VISIBLE_TOASTS);
    for (const old of dropped) {
      this.clearDismissTimer(old.id);
    }
    this.items = next.slice(0, MAX_VISIBLE_TOASTS);
    this.scheduleDismiss(created.id, ttlMs);
    this.emit();
    return created;
  }

  notify = (input: ChangeNotificationInput): void => {
    const key = input.coalesceKey;
    const delay = input.debounceMs ?? 0;
    if (delay > 0 && key) {
      const pending = this.debounceTimers.get(key);
      if (pending) {
        clearTimeout(pending.timer);
      }
      const timer = setTimeout(() => {
        this.debounceTimers.delete(key);
        this.commit(input);
      }, delay);
      this.debounceTimers.set(key, { timer, input });
      return;
    }

    if (key) {
      const pending = this.debounceTimers.get(key);
      if (pending) {
        clearTimeout(pending.timer);
        this.debounceTimers.delete(key);
      }
    }
    this.commit(input);
  };

  flushCoalesced = (coalesceKey?: string): void => {
    if (coalesceKey) {
      const pending = this.debounceTimers.get(coalesceKey);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.debounceTimers.delete(coalesceKey);
      this.commit(pending.input);
      return;
    }
    for (const [key, pending] of this.debounceTimers.entries()) {
      clearTimeout(pending.timer);
      this.debounceTimers.delete(key);
      this.commit(pending.input);
    }
  };

  pause = (id: string): void => {
    const state = this.timers.get(id);
    if (!state || state.paused) return;
    if (state.timer) {
      clearTimeout(state.timer);
    }
    const elapsed = Date.now() - state.startedAt;
    const remainingMs = Math.max(400, state.remainingMs - elapsed);
    this.timers.set(id, {
      timer: null,
      startedAt: state.startedAt,
      remainingMs,
      paused: true,
    });
  };

  resume = (id: string): void => {
    const state = this.timers.get(id);
    if (!state || !state.paused) return;
    this.scheduleDismiss(id, state.remainingMs);
  };

  dismiss = (id: string): void => {
    this.clearDismissTimer(id);
    const next = this.items.filter((item) => item.id !== id);
    if (next.length !== this.items.length) {
      this.items = next;
      this.emit();
    }
  };

  clear = (): void => {
    for (const pending of this.debounceTimers.values()) {
      clearTimeout(pending.timer);
    }
    this.debounceTimers.clear();
    for (const id of this.timers.keys()) {
      this.clearDismissTimer(id);
    }
    if (this.items.length > 0) {
      this.items = [];
      this.emit();
    }
  };
}

export function useChangeNotifications() {
  const storeRef = useRef<ChangeNotificationStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new ChangeNotificationStore();
  }
  const store = storeRef.current;

  useEffect(() => () => store.clear(), [store]);

  const notifications = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot
  );

  return {
    notifications,
    notify: store.notify,
    flushCoalesced: store.flushCoalesced,
    pause: store.pause,
    resume: store.resume,
    dismiss: store.dismiss,
    clear: store.clear,
  };
}
