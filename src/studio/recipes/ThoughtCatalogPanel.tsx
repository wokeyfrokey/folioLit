/**
 * Right-hand collapsible & resizable Words & Categories Table for Thought Connections.
 *
 * - Default width 320px, drag-resizable 260px–440px on desktop
 * - Slide-over drawer on mobile/tablet via `useViewportMode`
 * - Tight 3-column table (Thought, ID, Categories), plus optional `In Question`
 *   column shown strictly when `export_settings.emitAvailableThoughts === true`.
 * - Every Thought row and Category chip is draggable with `THOUGHT_SLOT_MIME`.
 * - Clicking a Thought row or Category chip highlights matching mix cards on
 *   canvas and displays cross-question usage counts.
 * - Deleting a Thought or Category opens `SidebarConfirmDialog` with exact
 *   usage impact.
 */
import React, { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  GripVertical,
  Hash,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  countCategoryUsage,
  countThoughtUsage,
  isValidFormulaId,
  slugifyFormulaId,
  type QuestionEntry,
  type ThoughtFormulasDocument,
  type ThoughtItem,
} from "@core/thought-formulas";
import { flushLiveDraftsSync } from "../hooks/flushLiveDraftsSync";
import { useLiveTextDraft } from "../hooks/useLiveTextDraft";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";
import { SidebarConfirmDialog } from "../sidebar/SidebarConfirmDialog";
import { THOUGHT_SLOT_MIME, type CatalogHighlight } from "./FormulaActionsContext";

export interface ThoughtCatalogPanelProps {
  doc: ThoughtFormulasDocument;
  activeQuestion: QuestionEntry | null;
  highlight: CatalogHighlight | null;
  onHighlightChange: (next: CatalogHighlight | null) => void;
  onAddThought: (item: ThoughtItem) => void;
  onUpdateThought: (
    oldId: string,
    patch: { thought_id?: string; thought_name?: string; categories?: string[] }
  ) => void;
  onDeleteThought: (thoughtId: string) => void;
  onAddCategory: (category: string) => void;
  onRenameCategory: (oldCategory: string, newCategory: string) => void;
  onDeleteCategory: (category: string) => void;
  onToggleThoughtInQuestion: (questionId: string, thoughtId: string) => void;
  onClose?: () => void;
}

type ConfirmState =
  | { kind: "thought"; thought: ThoughtItem }
  | { kind: "category"; category: string }
  | null;

/**
 * Local-first thought display-name editor. The name commit flushes
 * synchronously on blur so the optional `word_N` → slug ID rename below always
 * operates on the freshly committed name and never stale text.
 */
function ThoughtNameInput({
  thought,
  thoughts,
  onUpdateThought,
}: {
  thought: ThoughtItem;
  thoughts: readonly ThoughtItem[];
  onUpdateThought: (
    oldId: string,
    patch: { thought_id?: string; thought_name?: string; categories?: string[] }
  ) => void;
}) {
  const draft = useLiveTextDraft(thought.thought_name, (next) =>
    onUpdateThought(thought.thought_id, { thought_name: next })
  );
  return (
    <input
      type="text"
      ref={draft.ref}
      defaultValue={draft.defaultValue}
      aria-label={`Thought name for ${thought.thought_id}`}
      onClick={(e) => e.stopPropagation()}
      onChange={draft.onChange}
      onFocus={draft.onFocus}
      onBlur={() => {
        // Flush + render the display-name commit before slugifying the ID.
        flushSync(() => {
          draft.onBlur();
        });
        if (/^word_\d+$/.test(thought.thought_id)) {
          const currentName = draft.ref.current?.value ?? thought.thought_name;
          const slug = slugifyFormulaId(currentName);
          if (
            slug &&
            isValidFormulaId(slug) &&
            !thoughts.some(
              (other) => other.thought_id.toLowerCase() === slug.toLowerCase()
            )
          ) {
            onUpdateThought(thought.thought_id, { thought_id: slug });
          }
        }
      }}
      className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-[11px] font-medium outline-none focus:bg-[var(--mss-canvas-bg)]"
    />
  );
}

export function ThoughtCatalogPanel({
  doc,
  activeQuestion,
  highlight,
  onHighlightChange,
  onAddThought,
  onUpdateThought,
  onDeleteThought,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  onToggleThoughtInQuestion,
  onClose,
}: ThoughtCatalogPanelProps) {
  const { isMobile, isTablet } = useViewportMode();
  const isOverlay = isMobile || isTablet;

  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem("foliolit.formulaCatalogWidth"));
      if (Number.isFinite(saved) && saved >= 260 && saved <= 440) return saved;
    } catch {
      /* ignore storage errors */
    }
    return 320;
  });
  const resizingRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);

  const [idDrafts, setIdDrafts] = useState<Record<string, string>>({});
  const [addingCategoryFor, setAddingCategoryFor] = useState<string | null>(null);
  const [categoryDraft, setCategoryDraft] = useState("");

  const [newCategoryName, setNewCategoryName] = useState("");
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null);
  const [renameCategoryDraft, setRenameCategoryDraft] = useState("");
  const handleClose = () => {
    flushLiveDraftsSync();
    onClose?.();
  };

  const allCategories = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const category of doc.canonical_categories) {
      const k = category.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(category);
      }
    }
    for (const t of doc.thoughts) {
      for (const category of t.categories) {
        const k = category.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          out.push(category);
        }
      }
    }
    return out;
  }, [doc.canonical_categories, doc.thoughts]);

  const q = search.trim().toLowerCase();
  const filteredThoughts = useMemo(() => {
    return doc.thoughts.filter((t) => {
      if (
        categoryFilter &&
        !t.categories.some(
          (category) =>
            category.toLowerCase() === categoryFilter.toLowerCase()
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        t.thought_name.toLowerCase().includes(q) ||
        t.thought_id.toLowerCase().includes(q) ||
        t.categories.some((category) =>
          category.toLowerCase().includes(q)
        )
      );
    });
  }, [doc.thoughts, q, categoryFilter]);

  const showInQuestionCol = doc.export_settings.emitAvailableThoughts;
  const availableSet = useMemo(() => {
    return new Set(
      (activeQuestion?.available_thoughts ?? []).map((id) => id.toLowerCase())
    );
  }, [activeQuestion?.available_thoughts]);

  const handleResizeStart = (e: React.PointerEvent) => {
    if (isOverlay) return;
    e.preventDefault();
    resizingRef.current = { startX: e.clientX, startWidth: width };
    let latestWidth = width;
    const onMove = (ev: PointerEvent) => {
      if (!resizingRef.current) return;
      const delta = resizingRef.current.startX - ev.clientX;
      latestWidth = Math.max(
        260,
        Math.min(440, resizingRef.current.startWidth + delta)
      );
      setWidth(latestWidth);
    };
    const onUp = () => {
      resizingRef.current = null;
      try {
        window.localStorage.setItem(
          "foliolit.formulaCatalogWidth",
          String(latestWidth)
        );
      } catch {
        /* ignore storage errors */
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleCreateThought = () => {
    let idx = doc.thoughts.length + 1;
    let candidate = `word_${idx}`;
    const existing = new Set(doc.thoughts.map((t) => t.thought_id.toLowerCase()));
    while (existing.has(candidate)) {
      idx++;
      candidate = `word_${idx}`;
    }
    onAddThought({
      thought_id: candidate,
      thought_name: `New Word ${idx}`,
      categories: categoryFilter ? [categoryFilter] : [],
    });
  };

  const commitAddCategoryToThought = (thought: ThoughtItem, rawCategory: string) => {
    const clean = rawCategory.trim().replace(/^#/, "");
    if (!clean) return;
    // Snap to existing canonical category casing if present.
    const existingCanonical = allCategories.find(
      (t) => t.toLowerCase() === clean.toLowerCase()
    );
    const finalCategory = existingCanonical ?? clean;
    if (thought.categories.some((t) => t.toLowerCase() === finalCategory.toLowerCase())) {
      setCategoryDraft("");
      setAddingCategoryFor(null);
      return;
    }
    onUpdateThought(thought.thought_id, { categories: [...thought.categories, finalCategory] });
    setCategoryDraft("");
    setAddingCategoryFor(null);
  };

  const activeUsage = useMemo(() => {
    if (!highlight) return null;
    return highlight.kind === "thought"
      ? countThoughtUsage(doc, highlight.value)
      : countCategoryUsage(doc, highlight.value);
  }, [doc, highlight]);

  const panelBody = (
    <aside
      data-testid="mss-thought-catalog"
      className={`relative flex shrink-0 flex-col ${
        isMobile
          ? "h-full min-h-0 w-full"
          : isTablet
            ? "h-full w-[min(360px,92vw)] border-l shadow-2xl"
            : "h-full border-l"
      }`}
      style={{
        width: isOverlay ? undefined : width,
        borderColor: "var(--mss-border)",
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
      }}
    >
      {/* Desktop resize handle */}
      {!isOverlay && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Words & Categories panel"
          onPointerDown={handleResizeStart}
          className="absolute inset-y-0 left-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-[var(--mss-cta)]/30"
        />
      )}

      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 border-b px-3 py-2"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-surface-elevated)",
        }}
      >
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide">
            Words & Categories
          </h2>
          <p className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
            Global word bank · Drag rows or #categories onto Mix cards
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="mss-catalog-add-thought"
            onClick={handleCreateThought}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
            }}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            Thought
          </button>
          {onClose && (
            <button
              type="button"
              aria-label="Close Words & Categories panel"
              onClick={handleClose}
              className="rounded p-1 hover:opacity-75"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Search + Usage Banner */}
      <div
        className="space-y-2 border-b p-2.5"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <div
          className="flex items-center gap-1.5 rounded-lg border px-2 py-1"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-canvas-bg)",
          }}
        >
          <Search
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--mss-ink-muted)" }}
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter words, IDs, or #categories..."
            aria-label="Filter words and categories"
            className="min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setSearch("")}
              className="opacity-60 hover:opacity-100"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Category chip bar */}
        <div className="flex flex-wrap items-center gap-1">
          {allCategories.map((category) => {
            const isFiltered =
              categoryFilter?.toLowerCase() === category.toLowerCase();
            const isHighlighted =
              highlight?.kind === "category" &&
              highlight.value.toLowerCase() === category.toLowerCase();

            if (renamingCategory === category) {
              return (
                <input
                  key={category}
                  autoFocus
                  value={renameCategoryDraft}
                  onChange={(e) => setRenameCategoryDraft(e.target.value)}
                  onBlur={() => {
                    const clean = renameCategoryDraft.trim().replace(/^#/, "");
                    setRenamingCategory(null);
                    if (clean && clean !== category) {
                      onRenameCategory(category, clean);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenamingCategory(null);
                  }}
                  className="w-24 rounded-full border px-2 py-0.5 text-[10px] outline-none"
                  style={{ borderColor: "var(--mss-cta)" }}
                />
              );
            }

            return (
              <span
                key={category}
                draggable
                onDragStart={(e) => {
                  e.stopPropagation();
                  e.dataTransfer.setData(
                    THOUGHT_SLOT_MIME,
                    JSON.stringify({ kind: "category", value: category })
                  );
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className="inline-flex cursor-grab items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-medium active:cursor-grabbing"
                style={
                  isHighlighted || isFiltered
                    ? {
                        borderColor: "var(--mss-pill-choice-ink)",
                        background: "var(--mss-pill-choice-bg)",
                        color: "var(--mss-pill-choice-ink)",
                      }
                    : {
                        borderColor: "var(--mss-border)",
                        background: "var(--mss-surface-elevated)",
                        color: "var(--mss-ink-muted)",
                      }
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter((prev) =>
                      prev?.toLowerCase() === category.toLowerCase()
                        ? null
                        : category
                    );
                    onHighlightChange(
                      isHighlighted
                        ? null
                        : { kind: "category", value: category }
                    );
                  }}
                  onDoubleClick={() => {
                    setRenamingCategory(category);
                    setRenameCategoryDraft(category);
                  }}
                  title="Click to highlight/filter · Double-click to rename · Drag onto a Mix slot"
                  className="flex items-center gap-0.5"
                >
                  <Hash className="h-2.5 w-2.5 opacity-80" aria-hidden="true" />
                  {category}
                </button>
                <button
                  type="button"
                  aria-label={`Delete category ${category}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirm({ kind: "category", category });
                  }}
                  className="ml-0.5 opacity-60 hover:text-rose-500 hover:opacity-100"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </span>
            );
          })}
          <input
            type="text"
            value={newCategoryName}
            onChange={(e) => setNewCategoryName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const clean = newCategoryName.trim().replace(/^#/, "");
                if (clean) {
                  onAddCategory(clean);
                  setNewCategoryName("");
                }
              }
            }}
            placeholder="+ #category"
            aria-label="Add canonical category"
            className="w-16 rounded-full border border-dashed bg-transparent px-2 py-0.5 text-[10px] outline-none focus:w-24 focus:border-[var(--mss-cta)]"
            style={{ borderColor: "var(--mss-border)" }}
          />
        </div>

        {highlight && activeUsage && (
          <div
            data-testid="mss-catalog-usage-banner"
            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[10px]"
            style={{
              background: "var(--accent-soft)",
              color: "var(--mss-ink)",
            }}
          >
            <span className="truncate">
              Highlighting{" "}
              <strong>
                {highlight.kind === "category" ? `#${highlight.value}` : highlight.value}
              </strong>
              : {activeUsage.totalRecipes} mix
              {activeUsage.totalRecipes === 1 ? "" : "es"} in{" "}
              {activeUsage.questionCount} question
              {activeUsage.questionCount === 1 ? "" : "s"}
            </span>
            <button
              type="button"
              onClick={() => {
                onHighlightChange(null);
                setCategoryFilter(null);
              }}
              className="shrink-0 font-semibold underline"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* Tight 3-column table (+ optional In Question column) */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full table-fixed border-collapse text-[11px]">
          <thead
            className="sticky top-0 z-10 border-b text-[9px] font-bold uppercase tracking-wider"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-surface-elevated)",
              color: "var(--mss-ink-muted)",
            }}
          >
            <tr>
              <th className="w-[34%] px-2 py-1.5 text-left">Thought</th>
              <th className="w-[26%] px-1.5 py-1.5 text-left">ID</th>
              <th className={showInQuestionCol ? "w-[28%] px-1.5 py-1.5 text-left" : "w-[40%] px-1.5 py-1.5 text-left"}>
                CATEGORIES
              </th>
              {showInQuestionCol && (
                <th className="w-[12%] px-1 py-1.5 text-center" title="Included in active Question available_thoughts">
                  In Q
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {filteredThoughts.map((t) => {
              const isHighlighted =
                highlight?.kind === "thought" &&
                highlight.value.toLowerCase() === t.thought_id.toLowerCase();
              const draftId = idDrafts[t.thought_id];
              const displayedId = draftId ?? t.thought_id;
              const trimmedId = displayedId.trim();
              const idBad = trimmedId === "" || !isValidFormulaId(trimmedId);
              const idDuplicate =
                !idBad &&
                trimmedId.toLowerCase() !== t.thought_id.toLowerCase() &&
                doc.thoughts.some(
                  (other) =>
                    other.thought_id.toLowerCase() === trimmedId.toLowerCase()
                );
              const idError = idBad
                ? "Use a-z, 0-9, _ only"
                : idDuplicate
                  ? "ID already exists"
                  : null;
              const inQ = availableSet.has(t.thought_id.toLowerCase());

              return (
                <tr
                  key={t.thought_id}
                  draggable
                  data-testid="mss-catalog-thought-row"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      THOUGHT_SLOT_MIME,
                      JSON.stringify({ kind: "thought", value: t.thought_id })
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() =>
                    onHighlightChange(
                      isHighlighted
                        ? null
                        : { kind: "thought", value: t.thought_id }
                    )
                  }
                  className="group border-b align-top transition-colors"
                  style={{
                    borderColor: "var(--mss-border)",
                    background: isHighlighted ? "var(--accent-soft)" : undefined,
                  }}
                >
                  {/* Column 1: Thought display name */}
                  <td className="px-1.5 py-1.5">
                    <div className="flex items-center gap-0.5">
                      <GripVertical
                        className="h-3 w-3 shrink-0 cursor-grab opacity-40 group-hover:opacity-80"
                        aria-hidden="true"
                      />
                      <ThoughtNameInput
                        thought={t}
                        thoughts={doc.thoughts}
                        onUpdateThought={onUpdateThought}
                      />
                    </div>
                  </td>

                  {/* Column 2: thought_id (monospace) */}
                  <td className="px-1 py-1.5">
                    <div className="flex items-center gap-0.5">
                      <input
                        type="text"
                        value={displayedId}
                        title="Renaming thought_id cascades across all Questions"
                        aria-label={`Thought ID for ${t.thought_name}`}
                        aria-invalid={Boolean(idError)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          setIdDrafts((prev) => ({
                            ...prev,
                            [t.thought_id]: e.target.value,
                          }))
                        }
                        onBlur={() => {
                          const next = (idDrafts[t.thought_id] ?? t.thought_id).trim();
                          if (!next || !isValidFormulaId(next)) {
                            return;
                          }
                          if (
                            next.toLowerCase() !== t.thought_id.toLowerCase() &&
                            doc.thoughts.some(
                              (other) =>
                                other.thought_id.toLowerCase() === next.toLowerCase()
                            )
                          ) {
                            return;
                          }
                          setIdDrafts((prev) => {
                            const copy = { ...prev };
                            delete copy[t.thought_id];
                            return copy;
                          });
                          if (next !== t.thought_id) {
                            onUpdateThought(t.thought_id, { thought_id: next });
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            setIdDrafts((prev) => {
                              const copy = { ...prev };
                              delete copy[t.thought_id];
                              return copy;
                            });
                            e.currentTarget.blur();
                          }
                        }}
                        className="min-w-0 flex-1 rounded border bg-transparent px-1 py-0.5 font-mono text-[10px] outline-none"
                        style={{
                          borderColor: idError ? "#e11d48" : "transparent",
                          color: "var(--mss-ink-muted)",
                        }}
                      />
                      <button
                        type="button"
                        aria-label={`Delete thought ${t.thought_name}`}
                        title="Delete thought"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirm({ kind: "thought", thought: t });
                        }}
                        className="mss-hover-reveal shrink-0 rounded p-0.5 opacity-0 transition-opacity hover:text-rose-500 group-hover:opacity-100 focus:opacity-100"
                        style={{ color: "var(--mss-ink-muted)" }}
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                    {idError && (
                      <div
                        data-testid="mss-catalog-id-error"
                        className="mt-0.5 px-1 text-[9px] leading-tight"
                        style={{ color: "#e11d48" }}
                      >
                        {idError}
                      </div>
                    )}
                  </td>

                  {/* Column 3: Categories (draggable individually!) */}
                  <td className="px-1.5 py-1.5">
                    <div
                      className="flex flex-wrap items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {t.categories.map((category) => {
                        const isCategoryHighlighted =
                          highlight?.kind === "category" &&
                          highlight.value.toLowerCase() === category.toLowerCase();
                        return (
                          <span
                            key={category}
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              e.dataTransfer.setData(
                                THOUGHT_SLOT_MIME,
                                JSON.stringify({ kind: "category", value: category })
                              );
                              e.dataTransfer.effectAllowed = "copy";
                            }}
                            title="Click to highlight/filter · Drag #category onto a Mix slot"
                            className="inline-flex cursor-grab items-center gap-0.5 rounded-full px-1.5 py-0 text-[9px] font-semibold active:cursor-grabbing"
                            style={{
                              background: "var(--mss-pill-choice-bg)",
                              color: "var(--mss-pill-choice-ink)",
                              outline: isCategoryHighlighted
                                ? "1px solid var(--mss-pill-choice-ink)"
                                : undefined,
                            }}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCategoryFilter((prev) =>
                                  prev?.toLowerCase() === category.toLowerCase()
                                    ? null
                                    : category
                                );
                                onHighlightChange(
                                  isCategoryHighlighted
                                    ? null
                                    : { kind: "category", value: category }
                                );
                              }}
                              className="cursor-grab active:cursor-grabbing"
                            >
                              #{category}
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${category} from ${t.thought_name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateThought(t.thought_id, {
                                  categories: t.categories.filter(
                                    (x) => x !== category
                                  ),
                                });
                              }}
                              className="opacity-65 hover:opacity-100"
                            >
                              <X className="h-2.5 w-2.5" aria-hidden="true" />
                            </button>
                          </span>
                        );
                      })}
                      {addingCategoryFor === t.thought_id ? (
                        <>
                          <input
                            autoFocus
                            list={`category-options-${t.thought_id}`}
                            value={categoryDraft}
                            onChange={(e) => setCategoryDraft(e.target.value)}
                            onBlur={() => {
                              commitAddCategoryToThought(t, categoryDraft);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                commitAddCategoryToThought(t, categoryDraft);
                              }
                              if (e.key === "Escape") {
                                setCategoryDraft("");
                                setAddingCategoryFor(null);
                              }
                            }}
                            placeholder="Category"
                            className="w-16 rounded border px-1 py-0 text-[9px] outline-none"
                            style={{ borderColor: "var(--mss-cta)" }}
                          />
                          <datalist id={`category-options-${t.thought_id}`}>
                            {allCategories.map((category) => (
                              <option key={category} value={category} />
                            ))}
                          </datalist>
                        </>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Add category to ${t.thought_name}`}
                          onClick={() => {
                            setAddingCategoryFor(t.thought_id);
                            setCategoryDraft("");
                          }}
                          className="rounded-full border border-dashed px-1.5 py-0 text-[9px] opacity-65 hover:opacity-100"
                          style={{
                            borderColor: "var(--mss-border)",
                            color: "var(--mss-ink-muted)",
                          }}
                        >
                          +
                        </button>
                      )}
                    </div>
                  </td>

                  {/* Optional Column 4: In Question */}
                  {showInQuestionCol && (
                    <td
                      className="px-1 py-1.5 text-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={inQ}
                        disabled={!activeQuestion}
                        aria-label={`Include ${t.thought_name} in active question`}
                        onChange={() => {
                          if (activeQuestion) {
                            onToggleThoughtInQuestion(
                              activeQuestion.question_id,
                              t.thought_id
                            );
                          }
                        }}
                        className="h-3.5 w-3.5 accent-[var(--mss-cta)]"
                      />
                    </td>
                  )}
                </tr>
              );
            })}
            {filteredThoughts.length === 0 && (
              <tr>
                <td
                  colSpan={showInQuestionCol ? 4 : 3}
                  className="px-3 py-6 text-center text-[11px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  {doc.thoughts.length === 0
                    ? "No thoughts yet. Click + Thought to build your word bank."
                    : "No thoughts match the current filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Confirm delete dialog */}
      {confirm?.kind === "thought" && (() => {
        const usage = countThoughtUsage(doc, confirm.thought.thought_id);
        return (
          <SidebarConfirmDialog
            title={`Delete thought "${confirm.thought.thought_name}"?`}
            body={
              <>
                <p>
                  This removes <code>{confirm.thought.thought_id}</code> from the
                  Words bank and clears it from{" "}
                  <strong>
                    {usage.totalRecipes} mix
                    {usage.totalRecipes === 1 ? "" : "es"}
                  </strong>{" "}
                  across{" "}
                  <strong>
                    {usage.questionCount} question
                    {usage.questionCount === 1 ? "" : "s"}
                  </strong>
                  {usage.questionIds.length > 0
                    ? ` (${usage.questionIds.join(", ")})`
                    : ""}
                  .
                </p>
                <p style={{ color: "var(--mss-ink-muted)" }}>
                  Affected mixes become Drafts until refilled. You can undo with
                  Ctrl/Cmd+Z.
                </p>
              </>
            }
            confirmLabel="Delete thought"
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              onDeleteThought(confirm.thought.thought_id);
              setConfirm(null);
            }}
          />
        );
      })()}

      {confirm?.kind === "category" && (() => {
        const usage = countCategoryUsage(doc, confirm.category);
        return (
          <SidebarConfirmDialog
            title={`Delete category "#${confirm.category}"?`}
            body={
              <>
                <p>
                  This removes <code>#{confirm.category}</code> from every Thought
                  and clears it from{" "}
                  <strong>
                    {usage.totalRecipes} mix
                    {usage.totalRecipes === 1 ? "" : "es"}
                  </strong>{" "}
                  across{" "}
                  <strong>
                    {usage.questionCount} question
                    {usage.questionCount === 1 ? "" : "s"}
                  </strong>
                  {usage.questionIds.length > 0
                    ? ` (${usage.questionIds.join(", ")})`
                    : ""}
                  .
                </p>
                <p style={{ color: "var(--mss-ink-muted)" }}>
                  You can undo with Ctrl/Cmd+Z.
                </p>
              </>
            }
            confirmLabel="Delete category"
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              onDeleteCategory(confirm.category);
              setConfirm(null);
            }}
          />
        );
      })()}
    </aside>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel="Words & Categories"
        testId="mss-thought-catalog-sheet"
        dockBetweenChrome
        onClose={handleClose}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {panelBody}
        </div>
      </BottomSheet>
    );
  }

  if (isTablet) {
    return (
      <div
        className="fixed inset-x-0 bottom-0 top-12 z-40 flex justify-end"
        style={{ background: "rgba(15, 23, 42, 0.4)" }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) handleClose();
        }}
      >
        {panelBody}
      </div>
    );
  }

  return panelBody;
}
