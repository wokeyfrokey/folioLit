/**
 * Inline editing primitives shared by every beat card.
 *
 * Keys typed inside a card belong to the card, never to the canvas: React
 * Flow's delete/pan shortcuts and the studio's `V` / `H` / `Ctrl+Shift+L`
 * bindings all listen on the window, so every editor isolates its events and
 * carries the `nodrag nopan nowheel` guards.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

export const baseCardStyle: React.CSSProperties = {
  background: "var(--mss-card-bg)",
  borderColor: "var(--mss-border)",
  color: "var(--mss-ink)",
};

export const OPTION_ROW_STYLE: React.CSSProperties = {
  borderColor: "var(--mss-border)",
};

export const EDIT_CLASS = "nodrag nopan nowheel";

export function isolateKey(e: React.KeyboardEvent): void {
  e.stopPropagation();
}

/**
 * A field whose value lives in local state and reaches the AST only when the
 * writer leaves it (blur) or presses an explicit accept key, so keystrokes never
 * re-parse the whole file mid-word.
 */
export function useCommitOnLeave(initial: string, commit: (value: string) => void) {
  const [value, setValue] = useState(initial);
  const dirty = useRef(false);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // A committed edit comes back down as new node data; adopt it unless the writer
  // is mid-edit, so external changes (Script Sheet, undo, publish) stay in sync.
  useEffect(() => {
    if (!dirty.current) {
      setValue(initial);
    }
  }, [initial]);

  const flush = () => {
    if (!dirty.current) {
      return;
    }
    dirty.current = false;
    if (value !== initial) {
      commitRef.current(value);
    }
  };

  return {
    value,
    setValue: (next: string) => {
      dirty.current = true;
      setValue(next);
    },
    flush,
    cancel: () => {
      dirty.current = false;
      setValue(initial);
    },
  };
}

/** Borderless inline text field that reads as part of the card. */
export function InlineField({
  field,
  ariaLabel,
  placeholder,
  testId,
  listId,
  className,
  style,
}: {
  field: ReturnType<typeof useCommitOnLeave>;
  ariaLabel: string;
  placeholder?: string;
  testId: string;
  listId?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { value, setValue, flush, cancel } = field;
  return (
    <input
      type="text"
      value={value}
      list={listId}
      spellCheck={false}
      aria-label={ariaLabel}
      data-testid={testId}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={flush}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        isolateKey(e);
        if (e.key === "Enter") {
          e.preventDefault();
          flush();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={`${EDIT_CLASS} min-w-0 rounded border bg-transparent px-1 py-0.5 text-xs outline-none focus:border-current ${className ?? ""}`}
      style={{ borderColor: "transparent", ...style }}
    />
  );
}

/** Prose area: grows line by line, commits on blur / Enter / Ctrl|Cmd+Enter. */
export function InlineProse({
  field,
  rows,
  ariaLabel,
  testId,
  placeholder,
  onSelectionChange,
  onShiftEnter,
}: {
  field: ReturnType<typeof useCommitOnLeave>;
  rows: number;
  ariaLabel: string;
  testId: string;
  placeholder?: string;
  /** Fires on focus/click/keyup/select with the live caret range. */
  onSelectionChange?: (start: number, end: number) => void;
  /** `Shift + Enter` splits the line instead of inserting a newline. */
  onShiftEnter?: (start: number, end: number) => void;
}) {
  const { value, setValue, flush, cancel } = field;
  const ref = useRef<HTMLTextAreaElement | null>(null);

  // Auto-grow to the FULL content height — dialogue must read at a glance, so
  // the box never scrolls. The layout engine reserves the same height it grows
  // to (both use `dialogueProseRows`), and the ResizeObserver re-syncs whenever
  // the card width changes wrapping (lane reflow, window zoom is transform-only).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const grow = () => {
      el.style.height = "auto";
      const next = `${el.scrollHeight}px`;
      if (el.style.height !== next) {
        el.style.height = next;
      }
    };
    grow();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        grow();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, rows]);

  return (
    <textarea
      ref={ref}
      rows={rows}
      value={value}
      aria-label={ariaLabel}
      data-testid={testId}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={flush}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        const el = e.target as HTMLTextAreaElement;
        onSelectionChange?.(el.selectionStart, el.selectionEnd);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onSelect={(e) => {
        const el = e.target as HTMLTextAreaElement;
        onSelectionChange?.(el.selectionStart, el.selectionEnd);
      }}
      onKeyUp={(e) => {
        const el = e.target as HTMLTextAreaElement;
        onSelectionChange?.(el.selectionStart, el.selectionEnd);
      }}
      onFocus={(e) => {
        const el = e.target as HTMLTextAreaElement;
        onSelectionChange?.(el.selectionStart, el.selectionEnd);
      }}
      onKeyDown={(e) => {
        isolateKey(e);
        if (e.key === "Enter" && e.shiftKey) {
          e.preventDefault();
          const el = e.currentTarget;
          onShiftEnter?.(el.selectionStart, el.selectionEnd);
        } else if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          flush();
          (e.target as HTMLTextAreaElement).blur();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          flush();
          (e.target as HTMLTextAreaElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      className={`${EDIT_CLASS} mss-inline-prose block w-full resize-none overflow-hidden rounded border bg-transparent px-1.5 py-1 text-xs leading-5 outline-none focus:border-current`}
      style={{ borderColor: "var(--mss-border)" }}
    />
  );
}

/**
 * Click-to-edit pill: the tag stays readable text (`#Smirk`) until the writer
 * picks it, so a card full of expression pills still scans like prose instead of
 * a wall of form fields.
 */
export function PillEditor({
  field,
  ariaLabel,
  placeholder,
  testId,
  listId,
  suggestions,
}: {
  field: ReturnType<typeof useCommitOnLeave>;
  ariaLabel: string;
  placeholder: string;
  testId: string;
  listId: string;
  suggestions: readonly string[];
}) {
  const [editing, setEditing] = useState(false);
  const { value, setValue, flush, cancel } = field;

  const pillStyle: React.CSSProperties = {
    borderColor: "var(--mss-border)",
    background: "var(--mss-pill-choice-bg)",
    color: "var(--mss-pill-choice-ink)",
  };

  if (!editing) {
    return (
      <button
        type="button"
        data-testid={testId}
        aria-label={`${ariaLabel}: ${value.length > 0 ? value : "none"}`}
        title={`${ariaLabel} — click to edit`}
        onClick={(e) => {
          e.stopPropagation();
          setEditing(true);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className={`${EDIT_CLASS} inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[9px] font-medium`}
        style={pillStyle}
      >
        #{value.length > 0 ? value : placeholder}
      </button>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-[9px] font-medium"
      style={pillStyle}
    >
      #
      <input
        type="text"
        autoFocus
        value={value}
        list={listId}
        spellCheck={false}
        aria-label={ariaLabel}
        data-testid={testId}
        placeholder={placeholder}
        onChange={(e) => {
          e.stopPropagation();
          setValue(e.target.value);
        }}
        onBlur={() => {
          flush();
          setEditing(false);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          isolateKey(e);
          if (e.key === "Enter") {
            e.preventDefault();
            flush();
            setEditing(false);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancel();
            setEditing(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className={`${EDIT_CLASS} w-[56px] bg-transparent px-0.5 outline-none`}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
    </span>
  );
}
