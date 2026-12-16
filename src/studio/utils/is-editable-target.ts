/**
 * Single source of truth for the keyboard-shortcut "should I yield to a text
 * owner?" guard used by every global chord — `V`, `H`, `Ctrl+\`, `Ctrl+B`,
 * `Delete`/`Backspace` on a selected wire, etc.
 *
 * Prior inline guards each hand-rolled a subset of this check:
 *   - `WhiteboardCanvas.tsx`'s `isTyping()` covered INPUT/TEXTAREA/SELECT/
 *     contentEditable/dialog but NOT `role="combobox"`/`role="listbox"`.
 *   - The wire-delete capture listener only tested `instanceof HTMLInputElement`
 *     /`HTMLTextAreaElement`/`isContentEditable` — so a focused `<select>` (an
 *     `aria`-less native dropdown) would leak a Delete press to the canvas and
 *     disconnect the selected wire while the writer is picking an option.
 *   - `App.tsx`'s `Ctrl/Cmd+B` sidebar toggle has no guard at all; a focused
 *     contentEditable bold chord was hijacked into a sidebar toggle.
 *
 * The centralized helper closes all three at once and is safe to reuse for any
 * future global chord. Kept as a pure function over an `EventTarget` so it can
 * be unit-tested against plain object stubs in the `node`-env vitest suite —
 * no DOM shim required.
 */
const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const EDITABLE_ROLES = ['[role="combobox"]', '[role="listbox"]', '[role="dialog"]'];

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target) {
    return false;
  }
  // Duck-typed against `Element`/`HTMLElement` so tests can pass plain objects.
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => Element | null;
  };
  if (el.tagName && EDITABLE_TAGS.has(el.tagName)) {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.closest === "function") {
    for (const role of EDITABLE_ROLES) {
      if (el.closest(role) !== null && el.closest(role) !== undefined) {
        return true;
      }
    }
  }
  return false;
}

/** Convenience wrapper: `isEditableTarget(event.target)` for KeyboardEvent. */
export function eventTargetsEditable(event: { target: EventTarget | null }): boolean {
  return isEditableTarget(event.target);
}
