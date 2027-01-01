/**
 * Smartphone-first Vertical Recipe Stack for Thought Connections (`< 768px`).
 *
 * Replaces horizontal panning across a 3-column React Flow DAG with a clean
 * grouped vertical stack backed by the exact same `QuestionEntry` state:
 * - Collapsible Question header card (`question_name`, `question_id`, `question_text`)
 * - Grouped sections: `T1 · Exact`, `T2 · Hybrid`, `T3 · Broad`, `Draft`
 * - Each recipe card (`mss-mobile-recipe-card`) shows:
 *   - Shared `SlotPillPicker` A + B (opens full-width BottomSheet on mobile)
 *   - Dad's `reply_summary` input
 *   - Priority `↑ / ↓` steppers (`44×44px`) & delete button
 *   - Linked `.dialogue` pill + `+ Link .dialogue` / `Change` + `Open ↗` teleport
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCode2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  deriveTier,
  isValidFormulaId,
  type BranchLinkEntry,
  type BranchUsageEntry,
  type DerivedTier,
  type FormulaLintDiagnostic,
  type QuestionEntry,
  type RecipeSlot,
  type ThoughtItem,
  type ThoughtRecipeRow,
} from "@core/thought-formulas";
import type { CastSpeakerOption } from "./FormulaActionsContext";
import {
  useDebouncedDraftCommit,
  useLiveTextDraft,
} from "../hooks/useLiveTextDraft";
import { usePageViewportCache } from "../navigation/PageViewportContext";
import { SlotPillPicker } from "./SlotPillPicker";

export interface ThoughtMobileStackViewProps {
  question: QuestionEntry;
  thoughts: readonly ThoughtItem[];
  canonicalCategories: readonly string[];
  castSpeakers?: readonly CastSpeakerOption[];
  existingQuestionIds: ReadonlySet<string>;
  knownDialoguePaths: ReadonlySet<string>;
  lintByRowId: ReadonlyMap<string, FormulaLintDiagnostic[]>;
  lintByQuestionId: ReadonlyMap<string, FormulaLintDiagnostic[]>;
  diagnosticsCount?: number;
  hasLintErrors?: boolean;
  onOpenLinter?: () => void;
  onOpenTresPreview?: () => void;
  onUpdateQuestion: (patch: {
    question_id?: string;
    question_name?: string;
    question_text?: string;
    asked_by?: string | null;
  }) => void;
  onAddMix: () => void;
  onUpdateMixSlot: (rowId: string, which: "slotA" | "slotB", value: RecipeSlot | null) => void;
  onUpdateMixSummary: (rowId: string, summary: string) => void;
  onUpdateMixToken?: (rowId: string, value: number | null) => void;
  /** Resolved StoryState token child for the active Question's speaker. */
  tokenChild?: "gab" | "jas" | null;
  onReorderMix: (rowId: string, direction: "up" | "down") => void;
  onDeleteMix: (rowId: string) => void;
  onOpenBranchPicker: (rowId: string) => void;
  onClearMixDialogue: (rowId: string) => void;
  onOpenScript: (repoPath: string) => void;
  /** Branch ⇄ Question continuation graph (`branch_links`). */
  branchLinks?: Readonly<Record<string, BranchLinkEntry>>;
  branchUsage?: Readonly<Record<string, BranchUsageEntry>>;
  branchQuestions?: readonly { question_id: string; question_name: string }[];
  onSetBranchNextQuestion?: (
    dialoguePath: string,
    nextQuestionId: string | null
  ) => void;
  onSelectQuestion?: (questionId: string) => void;
}

const TIER_ORDER: readonly DerivedTier[] = ["T1", "T2", "T3", "draft"];

const TIER_META: Record<
  DerivedTier,
  { title: string; subtitle: string; bg: string; ink: string; dot: string }
> = {
  T1: {
    title: "T1 · Exact",
    subtitle: "Thought + Thought",
    bg: "var(--mss-pill-pos-bg)",
    ink: "var(--mss-pill-pos-ink)",
    dot: "#059669",
  },
  T2: {
    title: "T2 · Hybrid",
    subtitle: "Thought + Category",
    bg: "var(--mss-pill-portal-bg)",
    ink: "var(--mss-pill-portal-ink)",
    dot: "#0284c7",
  },
  T3: {
    title: "T3 · Broad",
    subtitle: "Category + Category",
    bg: "var(--mss-pill-choice-bg)",
    ink: "var(--mss-pill-choice-ink)",
    dot: "#7c3aed",
  },
  draft: {
    title: "Draft",
    subtitle: "Incomplete slots (skipped on emit)",
    bg: "var(--mss-pill-condition-bg)",
    ink: "var(--mss-pill-condition-ink)",
    dot: "#d97706",
  },
};

function shortFileName(repoPath: string): string {
  const parts = repoPath.split("/");
  return parts[parts.length - 1] || repoPath;
}

/** Compact signed token delta editor for the mobile recipe card. */
function MobileTokenInput({
  value,
  child,
  onChange,
}: {
  value: number | null;
  child: "gab" | "jas" | null;
  onChange?: (next: number | null) => void;
}) {
  const toDraft = (v: number | null) =>
    v === null || v === undefined ? "" : v > 0 ? `+${v}` : String(v);
  const [draft, setDraft] = useState(() => toDraft(value));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const focusedRef = useRef(false);
  const queue = useDebouncedDraftCommit<number | null>(
    value ?? null,
    (next) => onChange?.(next)
  );
  const parseDraft = (raw: string): number | null | undefined => {
    const clean = raw.trim();
    if (clean === "") return null;
    if (!/^[+-]?\d+$/.test(clean)) return undefined;
    const parsed = parseInt(clean, 10);
    return Object.is(parsed, -0) ? 0 : parsed;
  };
  useEffect(() => {
    queue.syncExternal(value ?? null);
    if (!focusedRef.current) {
      setDraft(toDraft(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const sign =
    value === null || value === undefined
      ? "unscored"
      : value > 0
        ? "pos"
        : value < 0
          ? "neg"
          : "zero";
  const fg = sign === "pos" ? "#059669" : sign === "neg" ? "#e11d48" : "var(--mss-ink-muted)";
  const childLabel = child === "gab" ? "Gab" : child === "jas" ? "Jas" : null;
  return (
    <div className="flex items-center gap-2" data-testid="mss-mobile-token-row">
      <span
        className="text-[10px] font-semibold uppercase tracking-wide"
        style={{ color: "var(--mss-ink-muted)" }}
      >
        Token
      </span>
      <input
        type="text"
        inputMode="numeric"
        data-testid="mss-formula-token-input"
        aria-label="Relationship token delta"
        placeholder="—"
        value={draft}
        onChange={(e) => {
          const raw = e.target.value;
          draftRef.current = raw;
          setDraft(raw);
          if (!onChange) return;
          const parsed = parseDraft(raw);
          if (parsed === undefined) {
            queue.cancel();
          } else {
            queue.schedule(parsed);
          }
        }}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onBlur={() => {
          focusedRef.current = false;
          const parsed = parseDraft(draftRef.current);
          if (!onChange) {
            setDraft(parsed === undefined ? toDraft(value) : toDraft(parsed));
            return;
          }
          if (parsed === undefined) {
            queue.cancel();
            setDraft(toDraft(value));
          } else {
            queue.schedule(parsed);
            queue.flush();
            setDraft(toDraft(parsed));
          }
        }}
        className="min-h-[40px] w-20 rounded-lg border bg-transparent px-2 text-center text-sm font-semibold outline-none"
        style={{
          borderColor: sign === "neg" ? "#e11d48" : sign === "pos" ? "#059669" : "var(--mss-border)",
          borderStyle: sign === "unscored" ? "dashed" : "solid",
          color: sign === "unscored" ? "var(--mss-ink)" : fg,
        }}
      />
      {sign === "unscored" ? (
        <span className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
          Unscored
        </span>
      ) : childLabel ? (
        <span
          data-testid="mss-formula-token-child"
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{ borderColor: "var(--mss-border)", color: child === "gab" ? "#059669" : "#0284c7" }}
        >
          {childLabel}
        </span>
      ) : sign !== "zero" ? (
        <span
          data-testid="mss-formula-token-no-child"
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{ borderColor: "#d97706", color: "#d97706" }}
        >
          No child ID
        </span>
      ) : null}
    </div>
  );
}

/** Local-first reply-summary input for one mobile recipe card. */
function MobileReplySummaryInput({
  rowId,
  value,
  onUpdateMixSummary,
}: {
  rowId: string;
  value: string;
  onUpdateMixSummary: (rowId: string, summary: string) => void;
}) {
  const draft = useLiveTextDraft(value, (next) =>
    onUpdateMixSummary(rowId, next)
  );
  return (
    <input
      type="text"
      ref={draft.ref}
      defaultValue={draft.defaultValue}
      aria-label="Reply summary preview"
      placeholder="Dad's reply summary..."
      onChange={draft.onChange}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      className="min-h-[42px] w-full rounded-lg border bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-[var(--mss-cta)]"
      style={{ borderColor: "var(--mss-border)" }}
    />
  );
}

export function ThoughtMobileStackView({
  question,
  thoughts,
  canonicalCategories,
  castSpeakers = [],
  existingQuestionIds,
  knownDialoguePaths,
  lintByRowId,
  lintByQuestionId,
  diagnosticsCount = 0,
  hasLintErrors = false,
  onOpenLinter,
  onOpenTresPreview,
  onUpdateQuestion,
  onAddMix,
  onUpdateMixSlot,
  onUpdateMixSummary,
  onUpdateMixToken,
  tokenChild = null,
  onReorderMix,
  onDeleteMix,
  onOpenBranchPicker,
  onClearMixDialogue,
  onOpenScript,
  branchLinks,
  branchUsage,
  branchQuestions,
  onSetBranchNextQuestion,
  onSelectQuestion,
}: ThoughtMobileStackViewProps) {
  const { getScrollTop, setScrollTop } = usePageViewportCache();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollKey = `thoughts-stack:${question.question_id}`;

  // Same repo-relative key normalization as `branch_links`.
  const branchKey = (p: string) =>
    p
      .trim()
      .replace(/\\/g, "/")
      .replace(/\/+/g, "/")
      .replace(/^\/+/, "")
      .replace(/^(\.\/)+/, "")
      .replace(/\/+$/, "");

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = getScrollTop(scrollKey);
    if (saved > 0) {
      el.scrollTop = saved;
    }
  }, [scrollKey, getScrollTop]);

  const [headerExpanded, setHeaderExpanded] = useState(true);
  const [idDraft, setIdDraft] = useState<string | null>(null);
  const questionNameDraft = useLiveTextDraft(question.question_name, (next) =>
    onUpdateQuestion({ question_name: next })
  );
  const questionTextDraft = useLiveTextDraft<HTMLTextAreaElement>(
    question.question_text,
    (next) => onUpdateQuestion({ question_text: next })
  );

  const effectiveId = idDraft ?? question.question_id;
  const trimmedId = effectiveId.trim();
  const idInvalid = trimmedId === "" || !isValidFormulaId(trimmedId);
  const idDuplicate =
    !idInvalid &&
    trimmedId.toLowerCase() !== question.question_id.toLowerCase() &&
    existingQuestionIds.has(trimmedId.toLowerCase());
  const idError = idInvalid
    ? "Use lowercase letters, numbers, and underscores only."
    : idDuplicate
      ? "That question_id is already taken."
      : null;

  const qDiags = lintByQuestionId.get(question.question_id) ?? [];
  const askedBy = (question.asked_by ?? "").trim() || null;
  const missingSpeaker =
    askedBy !== null && !castSpeakers.some((c) => c.name === askedBy);

  const grouped = useMemo(() => {
    const map: Record<DerivedTier, ThoughtRecipeRow[]> = {
      T1: [],
      T2: [],
      T3: [],
      draft: [],
    };
    for (const row of question.combinations) {
      map[deriveTier(row.slotA, row.slotB)].push(row);
    }
    return map;
  }, [question.combinations]);

  return (
    <div
      ref={scrollRef}
      data-testid="mss-mobile-recipe-stack"
      onScroll={(e) => setScrollTop(scrollKey, e.currentTarget.scrollTop)}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-24 pt-2"
    >
      {/* Collapsible Question Header Card */}
      <section
        className="rounded-xl border shadow-sm"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
        }}
      >
        <button
          type="button"
          onClick={() => setHeaderExpanded((v) => !v)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left"
        >
          <div className="min-w-0 flex-1">
            <div
              className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider"
              style={{ color: "var(--mss-cta)" }}
            >
              <span>Question</span>
              {qDiags.length > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5"
                  style={{
                    background: qDiags.some((d) => d.severity === "error")
                      ? "var(--mss-pill-neg-bg)"
                      : "var(--mss-pill-condition-bg)",
                    color: qDiags.some((d) => d.severity === "error")
                      ? "var(--mss-pill-neg-ink)"
                      : "var(--mss-pill-condition-ink)",
                  }}
                >
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  {qDiags.length}
                </span>
              )}
            </div>
            <div className="truncate text-sm font-bold">
              {question.question_name || question.question_id}
            </div>
          </div>
          {headerExpanded ? (
            <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
        </button>

        {headerExpanded && (
          <div
            className="space-y-2.5 border-t px-3 pb-3 pt-2.5"
            style={{ borderColor: "var(--mss-border)" }}
          >
            <label className="block space-y-1">
              <span
                className="text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Asked By
              </span>
              <select
                data-testid="mss-mobile-asked-by"
                aria-label="Asked by character"
                value={askedBy ?? ""}
                onChange={(e) =>
                  onUpdateQuestion({
                    asked_by: e.target.value === "" ? null : e.target.value,
                  })
                }
                className="min-h-[40px] w-full rounded-lg border bg-transparent px-2.5 py-1.5 text-sm font-semibold outline-none focus:border-[var(--mss-cta)]"
                style={{
                  borderColor: missingSpeaker ? "#d97706" : "var(--mss-border)",
                }}
              >
                <option value="">Any / Set in Script</option>
                {castSpeakers.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
                {missingSpeaker && (
                  <option value={askedBy ?? ""}>{askedBy} (Missing from Cast)</option>
                )}
              </select>
              {missingSpeaker && (
                <span
                  data-testid="mss-mobile-asked-by-missing"
                  className="block text-[11px] font-semibold"
                  style={{ color: "#d97706" }}
                >
                  Missing from Cast — re-pick a character or use Any / Set in Script
                </span>
              )}
            </label>

            <label className="block space-y-1">
              <span
                className="text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Title
              </span>
              <input
                type="text"
                ref={questionNameDraft.ref}
                defaultValue={questionNameDraft.defaultValue}
                aria-label="Question name"
                onChange={questionNameDraft.onChange}
                onFocus={questionNameDraft.onFocus}
                onBlur={questionNameDraft.onBlur}
                className="min-h-[40px] w-full rounded-lg border bg-transparent px-2.5 py-1.5 text-sm font-semibold outline-none focus:border-[var(--mss-cta)]"
                style={{ borderColor: "var(--mss-border)" }}
              />
            </label>

            <label className="block space-y-1">
              <span
                className="text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                question_id
              </span>
              <input
                type="text"
                value={effectiveId}
                aria-label="Question ID"
                aria-invalid={Boolean(idError)}
                onChange={(e) => setIdDraft(e.target.value)}
                onBlur={() => {
                  const clean = (idDraft ?? question.question_id).trim();
                  if (!clean || !isValidFormulaId(clean)) return;
                  if (
                    clean.toLowerCase() !== question.question_id.toLowerCase() &&
                    existingQuestionIds.has(clean.toLowerCase())
                  ) {
                    return;
                  }
                  setIdDraft(null);
                  if (clean !== question.question_id) {
                    onUpdateQuestion({ question_id: clean });
                  }
                }}
                className="min-h-[40px] w-full rounded-lg border bg-transparent px-2.5 py-1.5 font-mono text-xs outline-none"
                style={{ borderColor: idError ? "#e11d48" : "var(--mss-border)" }}
              />
              {idError && (
                <span className="block text-[11px]" style={{ color: "#e11d48" }}>
                  {idError}
                </span>
              )}
            </label>

            <label className="block space-y-1">
              <span
                className="text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Question Text
              </span>
              <textarea
                rows={2}
                ref={questionTextDraft.ref}
                defaultValue={questionTextDraft.defaultValue}
                aria-label="Question text"
                placeholder="How are you feeling?"
                onChange={questionTextDraft.onChange}
                onFocus={questionTextDraft.onFocus}
                onBlur={questionTextDraft.onBlur}
                className="w-full resize-none rounded-lg border bg-transparent px-2.5 py-2 text-sm leading-snug outline-none focus:border-[var(--mss-cta)]"
                style={{ borderColor: "var(--mss-border)" }}
              />
              <span
                className="block text-[11px]"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                What the character asks the player
              </span>
            </label>
          </div>
        )}
      </section>

      {/* Recipe section bar: count + Linter + .tres + Add Mix */}
      <div
        data-testid="mss-mobile-stack-recipe-bar"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1.5">
          <span
            className="text-xs font-semibold"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            {question.combinations.length}{" "}
            {question.combinations.length === 1 ? "recipe" : "recipes"}
          </span>
          {onOpenLinter && (
            <button
              type="button"
              data-testid="mss-formula-mobile-linter-btn"
              aria-label={`Formula linter (${diagnosticsCount} issues)`}
              onClick={onOpenLinter}
              className="mss-pill inline-flex min-h-[34px] items-center gap-1 border px-2 text-[11px] font-semibold"
              style={{
                borderColor: hasLintErrors
                  ? "#e11d48"
                  : diagnosticsCount > 0
                    ? "#d97706"
                    : "var(--mss-border)",
                color: hasLintErrors
                  ? "#e11d48"
                  : diagnosticsCount > 0
                    ? "#d97706"
                    : "var(--mss-ink-muted)",
                background: "var(--mss-card-bg)",
              }}
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              <span>{diagnosticsCount}</span>
            </button>
          )}
          {onOpenTresPreview && (
            <button
              type="button"
              data-testid="mss-formula-tres-preview-btn"
              aria-label=".tres Preview and Settings"
              onClick={onOpenTresPreview}
              className="mss-pill inline-flex min-h-[34px] items-center gap-1 border px-2 text-[11px] font-semibold"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
                background: "var(--mss-card-bg)",
              }}
            >
              <FileCode2 className="h-3 w-3" aria-hidden="true" />
              <span>.tres</span>
            </button>
          )}
        </div>
        <button
          type="button"
          data-testid="mss-mobile-stack-add-mix"
          onClick={onAddMix}
          className="mss-pill inline-flex min-h-[40px] items-center gap-1.5 px-3.5 text-xs font-semibold shadow-sm"
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Mix
        </button>
      </div>

      {/* Grouped Tier Sections */}
      {TIER_ORDER.map((tier) => {
        const list = grouped[tier];
        const meta = TIER_META[tier];
        if (list.length === 0 && tier === "draft") return null;

        return (
          <section key={tier} className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
                  style={{ background: meta.bg, color: meta.ink }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: meta.dot }}
                  />
                  {meta.title}
                </span>
                <span
                  className="text-[11px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  {meta.subtitle}
                </span>
              </div>
              <span
                className="text-[11px] font-semibold"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                {list.length}
              </span>
            </div>

            {list.length === 0 ? (
              <div
                className="rounded-xl border border-dashed px-3 py-3 text-center text-xs"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                No {meta.title} mixes yet.
              </div>
            ) : (
              list.map((row, idx) => {
                const diags = lintByRowId.get(row.id) ?? [];
                const hasPath = row.dialoguePath.trim() !== "";
                const isMissing =
                  hasPath && !knownDialoguePaths.has(row.dialoguePath.trim());

                return (
                  <article
                    key={row.id}
                    data-testid="mss-mobile-recipe-card"
                    data-row-id={row.id}
                    className="space-y-2.5 rounded-xl border p-3 shadow-sm"
                    style={{
                      background: "var(--mss-card-bg)",
                      borderColor: diags.some((d) => d.severity === "error")
                        ? "#e11d48"
                        : "var(--mss-border)",
                    }}
                  >
                    {/* Card top meta + priority steppers + delete */}
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                          style={{ background: meta.bg, color: meta.ink }}
                        >
                          #{idx + 1}
                        </span>
                        {diags.length > 0 && (
                          <span
                            title={diags.map((d) => d.message).join("\n")}
                            className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              background: diags.some((d) => d.severity === "error")
                                ? "var(--mss-pill-neg-bg)"
                                : "var(--mss-pill-condition-bg)",
                              color: diags.some((d) => d.severity === "error")
                                ? "var(--mss-pill-neg-ink)"
                                : "var(--mss-pill-condition-ink)",
                            }}
                          >
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            {diags.length}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label="Move mix higher priority"
                          disabled={idx === 0}
                          onClick={() => onReorderMix(row.id, "up")}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border disabled:opacity-30"
                          style={{ borderColor: "var(--mss-border)" }}
                        >
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label="Move mix lower priority"
                          disabled={idx === list.length - 1}
                          onClick={() => onReorderMix(row.id, "down")}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border disabled:opacity-30"
                          style={{ borderColor: "var(--mss-border)" }}
                        >
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label="Delete mix recipe"
                          onClick={() => onDeleteMix(row.id)}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-rose-500"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Slot A + Slot B */}
                    <div className="flex items-center gap-1.5">
                      <SlotPillPicker
                        value={row.slotA}
                        otherSlot={row.slotB}
                        thoughts={thoughts}
                        canonicalCategories={canonicalCategories}
                        onChange={(next) => onUpdateMixSlot(row.id, "slotA", next)}
                        placeholder="Slot A"
                        ariaLabel="Slot A word or category"
                        testId="mss-formula-slot-a"
                      />
                      <span
                        className="shrink-0 text-xs font-bold"
                        style={{ color: "var(--mss-ink-muted)" }}
                        aria-hidden="true"
                      >
                        +
                      </span>
                      <SlotPillPicker
                        value={row.slotB}
                        otherSlot={row.slotA}
                        thoughts={thoughts}
                        canonicalCategories={canonicalCategories}
                        onChange={(next) => onUpdateMixSlot(row.id, "slotB", next)}
                        placeholder="Slot B"
                        ariaLabel="Slot B word or category"
                        testId="mss-formula-slot-b"
                      />
                    </div>

                    {/* Dad reply summary */}
                    <MobileReplySummaryInput
                      rowId={row.id}
                      value={row.reply_summary}
                      onUpdateMixSummary={onUpdateMixSummary}
                    />

                    <MobileTokenInput
                      value={typeof row.token_delta === "number" ? row.token_delta : null}
                      child={tokenChild}
                      onChange={
                        onUpdateMixToken
                          ? (next) => onUpdateMixToken(row.id, next)
                          : undefined
                      }
                    />

                    {/* Dialogue branch row */}
                    <div
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-2.5 py-2"
                      style={{
                        borderColor: isMissing ? "#e11d48" : "var(--mss-border)",
                        background: isMissing ? "var(--mss-pill-neg-bg)" : undefined,
                      }}
                    >
                      {hasPath ? (
                        <>
                          <span
                            className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-[11px]"
                            style={{
                              color: isMissing
                                ? "var(--mss-pill-neg-ink)"
                                : "var(--mss-pill-portal-ink)",
                            }}
                          >
                            <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{shortFileName(row.dialoguePath)}</span>
                            {isMissing && (
                              <span
                                className="shrink-0 rounded px-1 text-[9px] font-sans font-bold uppercase"
                                style={{ background: "#e11d48", color: "#fff" }}
                              >
                                Missing
                              </span>
                            )}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {!isMissing && (
                              <button
                                type="button"
                                data-testid="mss-mobile-recipe-open"
                                onClick={() => onOpenScript(row.dialoguePath.trim())}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-md border px-2 text-[11px] font-semibold"
                                style={{
                                  borderColor: "var(--mss-cta)",
                                  color: "var(--mss-cta)",
                                }}
                              >
                                Open
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid="mss-formula-link-branch-btn"
                              onClick={() => onOpenBranchPicker(row.id)}
                              className="inline-flex min-h-[36px] items-center rounded-md border px-2 text-[11px] font-semibold"
                              style={{ borderColor: "var(--mss-border)" }}
                            >
                              Change
                            </button>
                            <button
                              type="button"
                              aria-label="Clear dialogue link"
                              onClick={() => onClearMixDialogue(row.id)}
                              className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md"
                              style={{ color: "var(--mss-ink-muted)" }}
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid="mss-formula-link-branch-btn"
                          onClick={() => onOpenBranchPicker(row.id)}
                          className="flex min-h-[36px] w-full items-center justify-center gap-1.5 text-xs font-semibold"
                          style={{ color: "var(--mss-cta)" }}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          Link .dialogue branch
                        </button>
                      )}
                    </div>
                    {/* Next Question after this branch (`branch_links`, keyed by dialoguePath) */}
                    {hasPath &&
                      branchLinks &&
                      onSetBranchNextQuestion &&
                      (() => {
                        const norm = branchKey(row.dialoguePath);
                        const nextQId =
                          branchLinks[norm]?.next_question_id ?? null;
                        const isBroken =
                          nextQId !== null &&
                          !existingQuestionIds.has(nextQId.trim().toLowerCase());
                        const usage = branchUsage?.[norm];
                        const totalRefs = usage?.totalRefs ?? 1;
                        const isCrossQuestion =
                          (usage?.questionIds.length ?? 0) > 1;
                        return (
                          <div
                            data-testid="mss-mobile-branch-next-row"
                            className="flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px]"
                            style={{
                              borderColor: isBroken
                                ? "#e11d48"
                                : "var(--mss-border)",
                              background: isBroken
                                ? "var(--mss-pill-neg-bg)"
                                : "var(--mss-surface-elevated)",
                            }}
                          >
                            <span
                              className="shrink-0 font-semibold uppercase tracking-wide"
                              style={{
                                color: isBroken
                                  ? "#e11d48"
                                  : "var(--mss-ink-muted)",
                              }}
                            >
                              Next:
                            </span>
                            <select
                              data-testid="mss-mobile-branch-next-select"
                              aria-label="Next question after this branch"
                              value={nextQId ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                onSetBranchNextQuestion(
                                  norm,
                                  val === "" ? null : val
                                );
                              }}
                              className="min-w-0 flex-1 rounded border bg-transparent px-1 py-1 text-[11px] font-medium outline-none"
                              style={{
                                borderColor: "var(--mss-border)",
                                color: "var(--mss-ink)",
                              }}
                            >
                              <option value="">END (no next question)</option>
                              {(branchQuestions ?? []).map((q) => (
                                <option
                                  key={q.question_id}
                                  value={q.question_id}
                                >
                                  {q.question_name || q.question_id} (
                                  {q.question_id})
                                </option>
                              ))}
                              {isBroken && nextQId && (
                                <option value={nextQId}>
                                  Missing: {nextQId}
                                </option>
                              )}
                            </select>
                            {totalRefs > 1 && (
                              <span
                                data-testid="mss-mobile-branch-shared-badge"
                                className="mss-pill shrink-0 border px-1.5 py-0 text-[9px] font-bold"
                                style={
                                  isCrossQuestion
                                    ? {
                                        borderColor: "#d97706",
                                        color: "var(--mss-pill-condition-ink)",
                                      }
                                    : {
                                        borderColor: "var(--mss-border)",
                                        color: "var(--mss-ink-muted)",
                                      }
                                }
                              >
                                Shared ×{totalRefs}
                              </span>
                            )}
                            {isBroken && nextQId && (
                              <button
                                type="button"
                                data-testid="mss-mobile-branch-clear-broken"
                                onClick={() => onSetBranchNextQuestion(norm, null)}
                                className="shrink-0 rounded bg-[#e11d48] px-1.5 py-1 text-[9px] font-bold text-white"
                              >
                                Clear to END
                              </button>
                            )}
                            {nextQId &&
                              !isBroken &&
                              onSelectQuestion && (
                                <button
                                  type="button"
                                  aria-label={`Jump to next question ${nextQId}`}
                                  data-testid="mss-mobile-branch-jump-next"
                                  onClick={() => onSelectQuestion(nextQId)}
                                  className="shrink-0 px-1 text-[11px] font-semibold"
                                  style={{ color: "var(--mss-cta)" }}
                                >
                                  ↗
                                </button>
                              )}
                          </div>
                        );
                      })()}
                  </article>
                );
              })
            )}
          </section>
        );
      })}
    </div>
  );
}
