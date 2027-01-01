/**
 * Shared `{ kind, value }` slot pill picker used identically on Slot A and Slot B
 * of every `ThoughtMixNode` (and reusable in the Live Pair Simulator).
 *
 * Wrapped in `nodrag nowheel` and rendered via `createPortal` with
 * viewport-aware flip positioning so menus never clip at canvas edges or let
 * typing/scrolling pan or zoom React Flow.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Hash, X } from "lucide-react";
import type { RecipeSlot, ThoughtItem } from "@core/thought-formulas";
import { THOUGHT_SLOT_MIME } from "./FormulaActionsContext";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

const MENU_WIDTH = 240;
const MENU_EST_HEIGHT = 280;

export interface SlotPillPickerProps {
  value: RecipeSlot | null;
  otherSlot: RecipeSlot | null;
  thoughts: readonly ThoughtItem[];
  canonicalCategories: readonly string[];
  onChange: (next: RecipeSlot | null) => void;
  placeholder?: string;
  onlyThoughts?: boolean;
  ariaLabel?: string;
  testId?: string;
}

export const SlotPillPicker = React.memo(function SlotPillPicker({
  value,
  otherSlot,
  thoughts,
  canonicalCategories,
  onChange,
  placeholder = "+ Pick word or #category",
  onlyThoughts = false,
  ariaLabel = "Pick recipe slot",
  testId,
}: SlotPillPickerProps) {
  const { isMobile } = useViewportMode();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "thoughts" | "categories">(
    onlyThoughts ? "thoughts" : "all"
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
  }>({ left: 8, top: 8 });

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open || isMobile) return;

    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const flipUp = spaceBelow < MENU_EST_HEIGHT && rect.top > spaceBelow;
      const left = Math.max(
        8,
        Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)
      );
      if (flipUp) {
        setMenuPos({
          left,
          bottom: Math.max(8, window.innerHeight - rect.top + 4),
        });
      } else {
        setMenuPos({
          left,
          top: Math.max(8, rect.bottom + 4),
        });
      }
    };

    updatePosition();
    searchRef.current?.focus();

    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  const thoughtById = useMemo(() => {
    const map = new Map<string, ThoughtItem>();
    for (const t of thoughts) map.set(t.thought_id.toLowerCase(), t);
    return map;
  }, [thoughts]);

  const categoryMembers = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const category of canonicalCategories) {
      map.set(category.toLowerCase(), []);
    }
    for (const t of thoughts) {
      const seen = new Set<string>();
      for (const category of t.categories) {
        const k = category.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        const list = map.get(k);
        if (list) list.push(t.thought_name);
        else map.set(k, [t.thought_name]);
      }
    }
    return map;
  }, [canonicalCategories, thoughts]);

  const allCategories = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const category of canonicalCategories) {
      const k = category.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(category);
      }
    }
    for (const t of thoughts) {
      for (const category of t.categories) {
        const k = category.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          out.push(category);
        }
      }
    }
    return out;
  }, [canonicalCategories, thoughts]);

  const q = query.trim().toLowerCase();
  const qNoHash = q.startsWith("#") ? q.slice(1) : q;

  const filteredThoughts = useMemo(() => {
    if (tab === "categories") return [];
    if (!q) return thoughts;
    return thoughts.filter(
      (t) =>
        t.thought_name.toLowerCase().includes(q) ||
        t.thought_id.toLowerCase().includes(q) ||
        t.categories.some((category) =>
          category.toLowerCase().includes(qNoHash)
        )
    );
  }, [thoughts, q, qNoHash, tab]);

  const filteredCategories = useMemo(() => {
    if (onlyThoughts || tab === "thoughts") return [];
    if (!q) return allCategories;
    return allCategories.filter((category) =>
      category.toLowerCase().includes(qNoHash)
    );
  }, [allCategories, q, qNoHash, tab, onlyThoughts]);

  const visibleOptions = useMemo<RecipeSlot[]>(() => {
    return [
      ...filteredThoughts.map(
        (t): RecipeSlot => ({ kind: "thought", value: t.thought_id })
      ),
      ...filteredCategories.map(
        (category): RecipeSlot => ({ kind: "category", value: category })
      ),
    ];
  }, [filteredThoughts, filteredCategories]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, tab, open]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const handleDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(THOUGHT_SLOT_MIME);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    try {
      const parsed = JSON.parse(raw) as RecipeSlot;
      if (parsed.kind !== "thought" && parsed.kind !== "category") return;
      if (onlyThoughts && parsed.kind !== "thought") return;
      if (!parsed.value) return;
      onChange({ kind: parsed.kind, value: parsed.value });
      setOpen(false);
    } catch {
      /* ignore invalid drag payload */
    }
  };

  const resolvedThought =
    value?.kind === "thought" ? thoughtById.get(value.value.toLowerCase()) : undefined;
  const categoryTooltip =
    value?.kind === "category"
      ? (categoryMembers.get(value.value.toLowerCase()) ?? []).join(", ") || "0 matching words"
      : undefined;

  const pickerContent = (
    <>
      <div
        className={`space-y-1.5 border-b ${isMobile ? "p-3" : "p-1.5"}`}
        style={{ borderColor: "var(--mss-border)" }}
      >
        <div className="flex items-center gap-1.5">
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bank..."
            className={`nodrag nowheel min-w-0 flex-1 rounded-md border bg-transparent outline-none ${
              isMobile ? "min-h-[44px] px-3 py-2 text-sm" : "px-2 py-1 text-[11px]"
            }`}
            style={{ borderColor: "var(--mss-border)" }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (visibleOptions.length > 0) {
                        setActiveIndex((i) => (i + 1) % visibleOptions.length);
                      }
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (visibleOptions.length > 0) {
                        setActiveIndex(
                          (i) => (i - 1 + visibleOptions.length) % visibleOptions.length
                        );
                      }
                      return;
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      const chosen = visibleOptions[activeIndex];
                      if (chosen) {
                        onChange(chosen);
                        setOpen(false);
                      }
                      return;
                    }
                    if (
                      e.key === "Backspace" ||
                      e.key === "Delete" ||
                      e.metaKey ||
                      e.ctrlKey
                    ) {
                      e.stopPropagation();
                    }
                  }}
                />
                {value && (
                  <button
                    type="button"
                    title="Clear slot"
                    aria-label="Clear slot"
                    onClick={() => {
                      onChange(null);
                      setOpen(false);
                    }}
                    className="rounded p-1 hover:opacity-80"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
              {!onlyThoughts && (
                <div className="flex gap-1 text-[10px] font-semibold">
                  {(["all", "thoughts", "categories"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTab(t)}
                      className="mss-pill flex-1 px-2 py-0.5 capitalize transition-colors"
                      style={
                        tab === t
                          ? {
                              background: "var(--mss-cta)",
                              color: "var(--mss-cta-ink)",
                            }
                          : { color: "var(--mss-ink-muted)" }
                      }
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div
              className={`nowheel space-y-2 overflow-y-auto p-2 text-[11px] ${
                isMobile ? "max-h-[54dvh]" : "max-h-56"
              }`}
            >
              {filteredThoughts.length > 0 && (
                <div>
                  <div
                    className="px-1.5 pb-1 text-[9px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    Thoughts
                  </div>
                  <div className="space-y-0.5">
                    {filteredThoughts.map((t, idx) => {
                      const isOther =
                        otherSlot?.kind === "thought" &&
                        otherSlot.value.toLowerCase() === t.thought_id.toLowerCase();
                      const isSelected =
                        value?.kind === "thought" &&
                        value.value.toLowerCase() === t.thought_id.toLowerCase();
                      const isKeyboardActive = idx === activeIndex;
                      return (
                        <button
                          key={t.thought_id}
                          ref={(el) => {
                            optionRefs.current[idx] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => {
                            onChange({ kind: "thought", value: t.thought_id });
                            setOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left transition-colors hover:opacity-90 ${
                            isMobile ? "min-h-[44px] py-2 text-xs" : "py-1"
                          } ${isOther ? "opacity-60" : ""}`}
                          style={{
                            background: isKeyboardActive
                              ? "var(--accent-soft)"
                              : isSelected
                                ? "var(--accent-soft)"
                                : undefined,
                            outline: isKeyboardActive
                              ? "1px solid var(--mss-cta)"
                              : undefined,
                          }}
                        >
                          <span className="truncate font-medium">
                            {t.thought_name}
                          </span>
                          <span
                            className="shrink-0 font-mono text-[9px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            {isOther ? `${t.thought_id} · other slot` : t.thought_id}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {filteredCategories.length > 0 && (
                <div>
                  <div
                    className="px-1.5 pb-1 text-[9px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    Categories
                  </div>
                  <div className="space-y-0.5">
                    {filteredCategories.map((category, categoryIdx) => {
                      const optIdx = filteredThoughts.length + categoryIdx;
                      const count = (categoryMembers.get(category.toLowerCase()) ?? []).length;
                      const isSelected =
                        value?.kind === "category" &&
                        value.value.toLowerCase() === category.toLowerCase();
                      const isKeyboardActive = optIdx === activeIndex;
                      return (
                        <button
                          key={category}
                          ref={(el) => {
                            optionRefs.current[optIdx] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setActiveIndex(optIdx)}
                          onClick={() => {
                            onChange({ kind: "category", value: category });
                            setOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left transition-colors hover:opacity-90 ${
                            isMobile ? "min-h-[44px] py-2 text-xs" : "py-1"
                          }`}
                          style={{
                            background:
                              isKeyboardActive || isSelected
                                ? "var(--mss-pill-choice-bg)"
                                : undefined,
                            outline: isKeyboardActive
                              ? "1px solid var(--mss-pill-choice-ink)"
                              : undefined,
                          }}
                        >
                          <span
                            className="truncate font-medium"
                            style={{ color: "var(--mss-pill-choice-ink)" }}
                          >
                            #{category}
                          </span>
                          <span
                            className="shrink-0 text-[9px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            {count} {count === 1 ? "word" : "words"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {filteredThoughts.length === 0 && filteredCategories.length === 0 && (
                <p
                  className="px-2 py-3 text-center text-[11px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  {onlyThoughts
                    ? "No matching words — add in Words panel."
                    : "No matches — add in Words panel."}
                </p>
              )}
            </div>
    </>
  );

  const menuEl = !open
    ? null
    : isMobile
      ? (
          <BottomSheet
            ariaLabel={ariaLabel}
            testId="mss-slot-picker-sheet"
            onClose={() => setOpen(false)}
          >
            <div className="flex flex-col overflow-hidden">{pickerContent}</div>
          </BottomSheet>
        )
      : typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              role="dialog"
              aria-label={ariaLabel}
              className="nodrag nowheel fixed z-[70] w-60 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border shadow-xl"
              style={{
                left: menuPos.left,
                top: menuPos.top,
                bottom: menuPos.bottom,
                borderColor: "var(--mss-border)",
                background: "var(--mss-card-bg)",
                color: "var(--mss-ink)",
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
            >
              {pickerContent}
            </div>,
            document.body
          )
        : null;

  return (
    <div
      ref={wrapRef}
      className="nodrag nowheel relative min-w-0 flex-1"
      onMouseDown={(e) => e.stopPropagation()}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes(THOUGHT_SLOT_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-expanded={open}
        title={
          value?.kind === "thought"
            ? value.value
            : value?.kind === "category"
              ? categoryTooltip
              : placeholder
        }
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
          setQuery("");
        }}
        className={`flex w-full min-w-0 items-center justify-between gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all ${
          value?.kind === "thought"
            ? "border"
            : "border border-dashed"
        }`}
        style={
          dragOver
            ? {
                borderColor: "var(--mss-cta)",
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
                boxShadow: "0 0 0 2px var(--accent-glow)",
              }
            : value?.kind === "thought"
              ? {
                  borderColor: "var(--mss-cta)",
                  background: "var(--accent-soft)",
                  color: "var(--mss-ink)",
                }
              : value?.kind === "category"
                ? {
                    borderColor: "var(--mss-pill-choice-ink)",
                    background: "var(--mss-pill-choice-bg)",
                    color: "var(--mss-pill-choice-ink)",
                  }
                : {
                    borderColor: "var(--mss-border)",
                    background: "transparent",
                    color: "var(--mss-ink-muted)",
                  }
        }
      >
        <span className="flex min-w-0 items-center gap-0.5 truncate">
          {value?.kind === "category" && (
            <Hash className="h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />
          )}
          <span className="truncate">
            {value
              ? value.kind === "thought"
                ? resolvedThought?.thought_name ?? value.value
                : value.value
              : placeholder}
          </span>
        </span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
      </button>
      {menuEl}
    </div>
  );
});
