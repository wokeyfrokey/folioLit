import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChangeNotificationStore,
  DEFAULT_TTL_MS,
  INLINE_EDIT_DEBOUNCE_MS,
  MAX_VISIBLE_TOASTS,
  UNDOABLE_TTL_MS,
} from "@studio/notifications/useChangeNotifications";

describe("ChangeNotificationStore (#11 Notification System)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces and coalesces rapid inline edits to the same beatUid into 1 notification", () => {
    const store = new ChangeNotificationStore();

    store.notify({
      kind: "edited",
      title: "Edited dialogue line",
      detail: "H",
      coalesceKey: "edit:Intro.dialogue:b1",
      debounceMs: INLINE_EDIT_DEBOUNCE_MS,
    });
    vi.advanceTimersByTime(300);
    expect(store.getSnapshot()).toHaveLength(0);

    store.notify({
      kind: "edited",
      title: "Edited dialogue line",
      detail: "Hello",
      coalesceKey: "edit:Intro.dialogue:b1",
      debounceMs: INLINE_EDIT_DEBOUNCE_MS,
    });
    vi.advanceTimersByTime(300);
    expect(store.getSnapshot()).toHaveLength(0);

    store.notify({
      kind: "edited",
      title: "Edited dialogue line",
      detail: "Hello world!",
      coalesceKey: "edit:Intro.dialogue:b1",
      debounceMs: INLINE_EDIT_DEBOUNCE_MS,
    });

    vi.advanceTimersByTime(INLINE_EDIT_DEBOUNCE_MS);
    expect(store.getSnapshot()).toHaveLength(1);
    expect(store.getSnapshot()[0]!.detail).toBe("Hello world!");

    // Subsequent edit with same coalesceKey updates the existing toast in place
    store.notify({
      kind: "edited",
      title: "Edited dialogue line",
      detail: "Hello world! Updated.",
      coalesceKey: "edit:Intro.dialogue:b1",
    });
    expect(store.getSnapshot()).toHaveLength(1);
    expect(store.getSnapshot()[0]!.detail).toBe("Hello world! Updated.");
  });

  it("caps visible toast stack at MAX_VISIBLE_TOASTS (3), dropping the oldest", () => {
    const store = new ChangeNotificationStore();

    store.notify({ kind: "created", title: "Toast 1" });
    store.notify({ kind: "created", title: "Toast 2" });
    store.notify({ kind: "created", title: "Toast 3" });
    store.notify({ kind: "created", title: "Toast 4" });

    const items = store.getSnapshot();
    expect(items).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(items.map((t) => t.title)).toEqual(["Toast 4", "Toast 3", "Toast 2"]);
  });

  it("pauses auto-dismiss countdown on hover and resumes remaining time on leave", () => {
    const store = new ChangeNotificationStore();

    store.notify({ kind: "created", title: "Added Dialogue Line" });
    const toast = store.getSnapshot()[0]!;

    // Advance 3s out of 4.5s
    vi.advanceTimersByTime(3000);
    expect(store.getSnapshot()).toHaveLength(1);

    // Pause on hover
    store.pause(toast.id);
    vi.advanceTimersByTime(5000);
    expect(store.getSnapshot()).toHaveLength(1);

    // Resume on leave: remaining ~1.5s
    store.resume(toast.id);
    vi.advanceTimersByTime(1400);
    expect(store.getSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(store.getSnapshot()).toHaveLength(0);
  });

  it("uses 4.5s TTL for standard toasts and 6s TTL for undoable destructive toasts", () => {
    const store = new ChangeNotificationStore();

    store.notify({ kind: "info", title: "Standard toast" });
    store.notify({ kind: "deleted", title: "Deleted Choice", undoable: true });

    vi.advanceTimersByTime(DEFAULT_TTL_MS + 10);
    expect(store.getSnapshot().map((t) => t.title)).toEqual(["Deleted Choice"]);

    vi.advanceTimersByTime(UNDOABLE_TTL_MS - DEFAULT_TTL_MS);
    expect(store.getSnapshot()).toHaveLength(0);
  });
});
