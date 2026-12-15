/**
 * Unified Node Quick-Create Menu (Unreal Blueprint / Blender style).
 *
 * Shared by both the right `+` Quick-Insert button and empty-space wire
 * drops from any output socket (`Dialogue`, `Title`, `Function`, `Comment`,
 * `ChoiceHub` options, and `Condition` if/elif/else branches).
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { QuickCreateTarget } from "@core/beat-mutations";
import type { QuickInsertKind } from "./beat-factories";

export type QuickCreateSource = QuickCreateTarget & {
  screenPosition: { x: number; y: number };
  flowPosition?: { x: number; y: number };
  origin: "plus_button" | "wire_drop";
};

interface QuickCreateItem {
  kind: QuickInsertKind;
  icon: string;
  label: string;
  hint: string;
  keywords: string;
}

const QUICK_CREATE_ITEMS: readonly QuickCreateItem[] = [
  {
    kind: "dialogue_line",
    icon: "💬",
    label: "Dialogue Line",
    hint: "Speaker: ...",
    keywords: "dialogue line speaker prose say",
  },
  {
    kind: "choice_hub",
    icon: "⑂",
    label: "Player Choice",
    hint: "- Option",
    keywords: "choice option branch player",
  },
  {
    kind: "condition",
    icon: "◇",
    label: "Condition (if / else)",
    hint: "if condition:",
    keywords: "condition if elif else gate",
  },
  {
    kind: "function_call",
    icon: "ƒ",
    label: "Game Function (do)",
    hint: "do Singleton.fn()",
    keywords: "function do call effect mutation",
  },
  {
    kind: "portal_jump",
    icon: "➔",
    label: "Jump / Portal (=>)",
    hint: "=> target_section",
    keywords: "jump portal goto section",
  },
  {
    kind: "end_terminal",
    icon: "■",
    label: "End (=> END)",
    hint: "=> END",
    keywords: "end terminal stop",
  },
  {
    kind: "comment_trivia",
    icon: "#",
    label: "Comment (#)",
    hint: "# Writer note",
    keywords: "comment note trivia",
  },
];

function formatContextChip(source: QuickCreateSource): string {
  if (source.kind === "choice_option") {
    return `Add to branch: ${source.contextLabel || `Option ${source.optionIndex + 1}`}`;
  }
  if (source.kind === "condition_branch") {
    return `Add to: ${source.contextLabel || source.branchKeyword}`;
  }
  return `Add after ${source.contextLabel || "beat"}`;
}

export function NodeQuickCreateMenu({
  source,
  onSelect,
  onCancel,
}: {
  source: QuickCreateSource;
  onSelect: (kind: QuickInsertKind) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [clampedPos, setClampedPos] = useState(source.screenPosition);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_CREATE_ITEMS;
    return QUICK_CREATE_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [query]);

  // Reset active index when filter changes
  useEffect(() => {
    setActiveIndex(0);
  }, [query, source]);

  // Autofocus search input on open
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      searchRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [source]);

  // Clamp position within viewport bounds
  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth || 272;
    const height = el?.offsetHeight || 340;
    const margin = 12;
    const maxX = Math.max(margin, window.innerWidth - width - margin);
    const maxY = Math.max(margin, window.innerHeight - height - margin);
    setClampedPos({
      x: Math.min(Math.max(margin, source.screenPosition.x), maxX),
      y: Math.min(Math.max(margin, source.screenPosition.y), maxY),
    });
  }, [source.screenPosition.x, source.screenPosition.y, filtered.length]);

  // Outside click and Escape key cancel cleanly
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current) return;
      if (!menuRef.current.contains(event.target as Node)) {
        onCancel();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onCancel]);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = filtered[activeIndex] ?? filtered[0];
      if (chosen) {
        onSelect(chosen.kind);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div
      ref={menuRef}
      role="dialog"
      aria-label="Quick create node"
      data-testid="mss-quick-create-menu"
      data-origin={source.origin}
      className="fixed z-50 w-[272px] rounded-xl border p-2 shadow-2xl transition-all duration-150 ease-out"
      style={{
        left: clampedPos.x,
        top: clampedPos.y,
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
        <span
          data-testid="mss-quick-create-context"
          className="mss-pill truncate px-2 py-0.5 text-[10px] font-semibold"
          style={{
            background: "var(--mss-pill-choice-bg)",
            color: "var(--mss-pill-choice-ink)",
          }}
          title={formatContextChip(source)}
        >
          {formatContextChip(source)}
        </span>
        <span className="shrink-0 text-[10px] opacity-55">Esc</span>
      </div>

      <input
        ref={searchRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleInputKeyDown}
        placeholder="Filter node type…"
        aria-label="Filter node type"
        data-testid="mss-quick-create-search"
        className="mb-1.5 w-full rounded-lg border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:ring-1"
        style={{
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      />

      <ul role="listbox" className="max-h-64 space-y-0.5 overflow-y-auto">
        {filtered.length === 0 ? (
          <li className="px-2.5 py-2 text-center text-xs opacity-60">
            No matching node types
          </li>
        ) : (
          filtered.map((item, idx) => {
            const isActive = idx === activeIndex;
            return (
              <li key={item.kind} role="option" aria-selected={isActive}>
                <button
                  type="button"
                  data-testid={`mss-quick-create-option-${item.kind}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(item.kind);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
                  style={
                    isActive
                      ? {
                          background: "var(--mss-cta)",
                          color: "var(--mss-cta-ink)",
                        }
                      : {
                          background: "transparent",
                          color: "var(--mss-ink)",
                        }
                  }
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium">
                    <span className="w-4 shrink-0 text-center" aria-hidden>
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span
                    className={`shrink-0 font-mono text-[10px] ${
                      isActive ? "opacity-85" : "opacity-55"
                    }`}
                  >
                    {item.hint}
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
