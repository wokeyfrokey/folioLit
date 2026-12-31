/**
 * Module-scoped custom React Flow nodes for the Thought Connections 3-column canvas:
 * - Col 0: `QuestionAnchorNode`
 * - Col 1: `ThoughtMixNode`
 * - Col 2: `DialogueBranchNode`
 * - Floating sidecar: `FormulaNoteNode`
 */
import React, { useEffect, useState } from "react";
import { Position, type NodeProps } from "@xyflow/react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ExternalLink,
  FileCode2,
  StickyNote,
  X,
} from "lucide-react";
import {
  isValidFormulaId,
  type DerivedTier,
  type FormulaLintDiagnostic,
  type RecipeSlot,
} from "@core/thought-formulas";
import { MapSocketHandle } from "../foliomap/MapSocketHandle";
import { SCRIPT_REF_MIME, useFormulaActions } from "./FormulaActionsContext";
import { SlotPillPicker } from "./SlotPillPicker";

export interface QuestionAnchorNodeData extends Record<string, unknown> {
  question_id: string;
  question_name: string;
  question_text: string;
  asked_by: string | null;
}

export interface ThoughtMixNodeData extends Record<string, unknown> {
  rowId: string;
  tier: DerivedTier;
  tierRank: number;
  tierTotal: number;
  slotA: RecipeSlot | null;
  slotB: RecipeSlot | null;
  reply_summary: string;
  dialoguePath: string;
  token_delta: number | null;
  tokenChild: "gab" | "jas" | null;
}

export interface DialogueBranchNodeData extends Record<string, unknown> {
  path: string;
  label: string;
  incomingCount: number;
  missing: boolean;
}

export interface FormulaNoteNodeData extends Record<string, unknown> {
  noteId: string;
  text: string;
}

function guardInputKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
  if (e.key === "Escape") {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).blur();
    return;
  }
  if (
    e.key === "Backspace" ||
    e.key === "Delete" ||
    e.ctrlKey ||
    e.metaKey
  ) {
    e.stopPropagation();
  }
}

const TIER_STYLE: Record<
  DerivedTier,
  { label: string; bg: string; ink: string; dot: string }
> = {
  T1: {
    label: "T1 · Exact",
    bg: "var(--mss-pill-pos-bg)",
    ink: "var(--mss-pill-pos-ink)",
    dot: "#059669",
  },
  T2: {
    label: "T2 · Hybrid",
    bg: "var(--mss-pill-portal-bg)",
    ink: "var(--mss-pill-portal-ink)",
    dot: "#0284c7",
  },
  T3: {
    label: "T3 · Broad",
    bg: "var(--mss-pill-choice-bg)",
    ink: "var(--mss-pill-choice-ink)",
    dot: "#7c3aed",
  },
  draft: {
    label: "Draft",
    bg: "var(--mss-pill-condition-bg)",
    ink: "var(--mss-pill-condition-ink)",
    dot: "#d97706",
  },
};

function shortFileName(repoPath: string): string {
  const parts = repoPath.split("/");
  return parts[parts.length - 1] || repoPath;
}

function slotMatchesHighlight(
  slot: RecipeSlot | null,
  highlight: { kind: "thought" | "category"; value: string } | null
): boolean {
  if (!slot || !highlight) return false;
  return (
    slot.kind === highlight.kind &&
    slot.value.trim().toLowerCase() === highlight.value.trim().toLowerCase()
  );
}

function lintSummaryColor(diags: readonly FormulaLintDiagnostic[]): string | null {
  if (diags.length === 0) return null;
  if (diags.some((d) => d.severity === "error")) return "#e11d48";
  return "#d97706";
}

// ---------------------------------------------------------------------------
// Col 0: Question Anchor
// ---------------------------------------------------------------------------

export const QuestionAnchorNode = React.memo(function QuestionAnchorNode({
  data,
  selected,
}: NodeProps) {
  const { existingQuestionIds, lintByQuestionId, onUpdateQuestion, castSpeakers } =
    useFormulaActions();
  const d = data as QuestionAnchorNodeData;
  const askedBy = (d.asked_by ?? "").trim() || null;
  const missingSpeaker =
    askedBy !== null && !castSpeakers.some((c) => c.name === askedBy);
  const speakerColor = askedBy
    ? castSpeakers.find((c) => c.name === askedBy)?.color
    : undefined;
  const [idDraft, setIdDraft] = useState<string | null>(null);
  const effectiveId = idDraft ?? d.question_id;
  const trimmedId = effectiveId.trim();
  const idInvalid = trimmedId === "" || !isValidFormulaId(trimmedId);
  const idDuplicate =
    !idInvalid &&
    trimmedId.toLowerCase() !== d.question_id.toLowerCase() &&
    existingQuestionIds.has(trimmedId.toLowerCase());
  const idError = idInvalid
    ? "Use lowercase letters, numbers, and underscores only."
    : idDuplicate
      ? "That question_id is already taken."
      : null;
  const diags = lintByQuestionId.get(d.question_id) ?? [];
  const diagColor = lintSummaryColor(diags);

  return (
    <div
      data-testid="mss-formula-question-node"
      className="w-[280px] rounded-xl border shadow-sm transition-shadow"
      style={{
        background: "var(--mss-card-bg)",
        borderColor: selected ? "var(--mss-cta)" : "var(--mss-border)",
        boxShadow: selected ? "0 0 0 2px var(--accent-glow)" : undefined,
        color: "var(--mss-ink)",
      }}
    >
      <div
        className="flex items-center justify-between gap-2 rounded-t-xl border-b px-3 py-2"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-surface-elevated)",
        }}
      >
        <span
          className="text-[10px] font-bold uppercase tracking-wider"
          style={{ color: "var(--mss-cta)" }}
        >
          Question Anchor
        </span>
        {diagColor && (
          <span
            data-testid="mss-formula-question-lint"
            title={diags.map((x) => x.message).join("\n")}
            className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
            style={{
              background:
                diagColor === "#e11d48"
                  ? "var(--mss-pill-neg-bg)"
                  : "var(--mss-pill-condition-bg)",
              color:
                diagColor === "#e11d48"
                  ? "var(--mss-pill-neg-ink)"
                  : "var(--mss-pill-condition-ink)",
            }}
          >
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            {diags.length}
          </span>
        )}
      </div>

      <div className="space-y-2 p-3 text-xs">
        {/* ASKED BY: who asks this Question (canonical characters.foliocast) */}
        <label className="block space-y-0.5">
          <span
            className="text-[10px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            Asked By
          </span>
          <div className="flex items-center gap-1.5">
            <select
              data-testid="mss-formula-asked-by"
              aria-label="Asked by character"
              value={askedBy ?? ""}
              onChange={(e) =>
                onUpdateQuestion({
                  asked_by: e.target.value === "" ? null : e.target.value,
                })
              }
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={guardInputKeyDown}
              className="nodrag nopan min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1 text-xs font-semibold outline-none focus:border-[var(--mss-cta)]"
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
                <option value={askedBy ?? ""}>
                  {askedBy} (Missing from Cast)
                </option>
              )}
            </select>
            {speakerColor && (
              <span
                aria-hidden="true"
                data-testid="mss-formula-asked-by-dot"
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: speakerColor }}
              />
            )}
          </div>
          {missingSpeaker && (
            <span
              data-testid="mss-formula-asked-by-missing"
              className="block text-[10px] font-semibold"
              style={{ color: "#d97706" }}
            >
              Missing from Cast — re-pick a character or use Any / Set in Script
            </span>
          )}
        </label>

        <label className="block space-y-0.5">
          <span
            className="text-[10px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            Title
          </span>
          <input
            type="text"
            value={d.question_name}
            aria-label="Question name"
            onChange={(e) => onUpdateQuestion({ question_name: e.target.value })}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={guardInputKeyDown}
            className="nodrag nopan w-full rounded-md border bg-transparent px-2 py-1 text-xs font-semibold outline-none focus:border-[var(--mss-cta)]"
            style={{ borderColor: "var(--mss-border)" }}
          />
        </label>

        <label className="block space-y-0.5">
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
              const clean = (idDraft ?? d.question_id).trim();
              if (!clean || !isValidFormulaId(clean)) {
                return;
              }
              if (
                clean.toLowerCase() !== d.question_id.toLowerCase() &&
                existingQuestionIds.has(clean.toLowerCase())
              ) {
                return;
              }
              setIdDraft(null);
              if (clean !== d.question_id) {
                onUpdateQuestion({ question_id: clean });
              }
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setIdDraft(null);
                e.currentTarget.blur();
                return;
              }
              if (e.key === "Enter") {
                e.currentTarget.blur();
                return;
              }
              guardInputKeyDown(e);
            }}
            className="nodrag nopan w-full rounded-md border bg-transparent px-2 py-1 font-mono text-[11px] outline-none"
            style={{
              borderColor: idError ? "#e11d48" : "var(--mss-border)",
            }}
          />
          {idError && (
            <span
              data-testid="mss-formula-question-id-error"
              className="block text-[10px]"
              style={{ color: "#e11d48" }}
            >
              {idError}
            </span>
          )}
        </label>

        <label className="block space-y-0.5">
          <span
            className="text-[10px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            Question Text
          </span>
          <textarea
            rows={2}
            value={d.question_text}
            aria-label="Question text"
            placeholder="How are you feeling?"
            onChange={(e) => onUpdateQuestion({ question_text: e.target.value })}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={guardInputKeyDown}
            className="nodrag nowheel nopan w-full resize-none rounded-md border bg-transparent px-2 py-1 text-[11px] leading-snug outline-none focus:border-[var(--mss-cta)]"
            style={{ borderColor: "var(--mss-border)" }}
          />
          <span
            className="block text-[10px]"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            What the character asks the player
          </span>
          <span
            data-testid="mss-formula-ref-badge"
            title="Dedicated QuestionReference — pairings here only apply to this question, so other questions can reuse the same thoughts with different replies."
            className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-md border px-1.5 py-0.5 font-mono text-[9px]"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
              background: "var(--mss-surface-elevated)",
            }}
          >
            <FileCode2 className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate" data-testid="mss-formula-ref-badge-text">
              Ref: {d.question_id.trim() || "(question_id)"}_ref.tres
            </span>
          </span>
        </label>

        <div
          className="flex items-center justify-between border-t pt-2 text-[10px] font-semibold"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
        >
          <span>Priority Lanes</span>
          <div className="flex items-center gap-1.5">
            {(["T1", "T2", "T3"] as const).map((tier) => (
              <span
                key={tier}
                className="flex items-center gap-1"
                style={{ color: TIER_STYLE[tier].dot }}
              >
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ background: TIER_STYLE[tier].dot }}
                />
                {tier}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Three tier guide sockets spaced vertically along the right edge */}
      <div
        className="pointer-events-none absolute inset-y-0 right-0 flex flex-col justify-evenly py-6"
        aria-hidden="true"
      >
        <div className="relative h-4 w-0">
          <MapSocketHandle id="tier-T1" type="source" position={Position.Right} />
        </div>
        <div className="relative h-4 w-0">
          <MapSocketHandle id="tier-T2" type="source" position={Position.Right} />
        </div>
        <div className="relative h-4 w-0">
          <MapSocketHandle id="tier-T3" type="source" position={Position.Right} />
        </div>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Col 1: Thought Mix Card
// ---------------------------------------------------------------------------

/**
 * Compact signed relationship-token input for one combo row. `null` (blank) =
 * unscored; `0` = explicitly neutral; signed integer = delta inherited by the
 * Question speaker's mapped StoryState child. Color-coded by sign.
 */
function TokenDeltaControl({
  value,
  child,
  onChange,
}: {
  value: number | null;
  child: "gab" | "jas" | null;
  onChange: (next: number | null) => void;
}) {
  const toDraft = (v: number | null) =>
    v === null || v === undefined ? "" : v > 0 ? `+${v}` : String(v);
  const [draft, setDraft] = useState(() => toDraft(value));
  useEffect(() => {
    setDraft(toDraft(value));
  }, [value]);

  const sign =
    value === null || value === undefined
      ? "unscored"
      : value > 0
        ? "pos"
        : value < 0
          ? "neg"
          : "zero";
  const fg =
    sign === "pos"
      ? "#059669"
      : sign === "neg"
        ? "#e11d48"
        : "var(--mss-ink-muted)";
  const borderColor =
    sign === "pos"
      ? "#059669"
      : sign === "neg"
        ? "#e11d48"
        : "var(--mss-border)";
  const childLabel = child === "gab" ? "Gab" : child === "jas" ? "Jas" : null;
  const showNoChild = sign !== "unscored" && sign !== "zero" && childLabel === null;

  return (
    <div
      className="flex items-center gap-1.5"
      data-testid="mss-formula-token-row"
      data-token-sign={sign}
    >
      <span
        className="shrink-0 text-[10px] font-semibold uppercase tracking-wide"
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
          setDraft(raw);
          const clean = raw.trim();
          if (clean === "") {
            onChange(null);
            return;
          }
          if (/^[+-]?\d+$/.test(clean)) {
            const parsed = parseInt(clean, 10);
            onChange(Object.is(parsed, -0) ? 0 : parsed);
          }
        }}
        onBlur={() => {
          const clean = draft.trim();
          if (clean === "") {
            onChange(null);
          } else if (!/^[+-]?\d+$/.test(clean)) {
            setDraft(toDraft(value));
          } else {
            setDraft(toDraft(parseInt(clean, 10)));
          }
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={guardInputKeyDown}
        className="nodrag nopan w-14 rounded-md border bg-transparent px-1.5 py-0.5 text-center text-[11px] font-semibold outline-none"
        style={{
          borderColor,
          borderStyle: sign === "unscored" ? "dashed" : "solid",
          color: sign === "unscored" ? "var(--mss-ink)" : fg,
          background:
            sign === "pos"
              ? "color-mix(in srgb, #059669 10%, transparent)"
              : sign === "neg"
                ? "color-mix(in srgb, #e11d48 10%, transparent)"
                : "transparent",
        }}
      />
      {childLabel ? (
        <span
          data-testid="mss-formula-token-child"
          className="mss-pill shrink-0 border px-1.5 py-0.5 text-[10px] font-semibold"
          style={{
            borderColor: "var(--mss-border)",
            color: child === "gab" ? "#059669" : "#0284c7",
          }}
          title={`Token delta applies to ${childLabel} (from the Cast mapping)`}
        >
          {childLabel}
        </span>
      ) : showNoChild ? (
        <span
          data-testid="mss-formula-token-no-child"
          className="mss-pill shrink-0 border px-1.5 py-0.5 text-[10px] font-semibold"
          style={{
            borderColor: "var(--mss-warning, #d97706)",
            color: "var(--mss-warning, #d97706)",
            background: "color-mix(in srgb, #d97706 12%, transparent)",
          }}
          title="Score won't apply yet — assign a Cast speaker mapped to 'gab' or 'jas'."
        >
          No child ID
        </span>
      ) : sign === "unscored" ? (
        <span
          data-testid="mss-formula-token-unscored"
          className="text-[10px]"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          Unscored
        </span>
      ) : null}
    </div>
  );
}

export const ThoughtMixNode = React.memo(function ThoughtMixNode({
  data,
  selected,
}: NodeProps) {
  const {
    thoughts,
    canonicalTags,
    questions,
    branchLinks,
    branchUsage,
    existingQuestionIds,
    knownDialoguePaths,
    highlight,
    spotlightRowId,
    spotlightBranchLinkPath,
    lintByRowId,
    sidebarDragActive,
    onUpdateMixSlot,
    onUpdateMixSummary,
    onUpdateMixToken,
    onReorderMix,
    onAssignMixDialogue,
    onClearMixDialogue,
    onOpenBranchPicker,
    onSetBranchNextQuestion,
    onSelectQuestion,
    onOpenScript,
  } = useFormulaActions();

  const d = data as ThoughtMixNodeData;
  // Defensive fallback: a stale/manual recipe row could carry an unexpected
  // tier value; never dereference an undefined style entry while rendering.
  const tierMeta =
    (TIER_STYLE as Record<string, (typeof TIER_STYLE)[DerivedTier]>)[d.tier] ??
    TIER_STYLE.draft;
  const diags = lintByRowId.get(d.rowId) ?? [];
  const diagColor = lintSummaryColor(diags);

  const [dropState, setDropState] = useState<"idle" | "valid" | "reject">("idle");
  const isSpotlight = spotlightRowId === d.rowId;
  const matchesHighlight =
    !highlight ||
    slotMatchesHighlight(d.slotA, highlight) ||
    slotMatchesHighlight(d.slotB, highlight);

  const hasPath = d.dialoguePath.trim() !== "";
  const isMissingPath = hasPath && !knownDialoguePaths.has(d.dialoguePath.trim());

  const handleScriptDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(SCRIPT_REF_MIME);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      const parsed = JSON.parse(raw) as {
        path?: string;
        kind?: string;
      };
      if (parsed.kind !== "file" || !parsed.path) {
        setDropState("reject");
        setTimeout(() => setDropState("idle"), 1400);
        return;
      }
      setDropState("idle");
      onAssignMixDialogue(d.rowId, parsed.path);
    } catch {
      setDropState("idle");
    }
  };

  return (
    <div
      data-testid="mss-formula-mix-node"
      data-row-id={d.rowId}
      className="relative w-[320px] rounded-xl border shadow-sm transition-all"
      style={{
        background: "var(--mss-card-bg)",
        borderColor: isSpotlight
          ? "#059669"
          : selected
            ? "var(--mss-cta)"
            : dropState === "reject"
              ? "#e11d48"
              : dropState === "valid"
                ? "var(--mss-cta)"
                : "var(--mss-border)",
        boxShadow: isSpotlight
          ? "0 0 0 3px rgba(5, 150, 105, 0.35)"
          : selected
            ? "0 0 0 2px var(--accent-glow)"
            : undefined,
        opacity: highlight && !matchesHighlight ? 0.35 : 1,
        color: "var(--mss-ink)",
      }}
    >
      <MapSocketHandle id="in" type="target" position={Position.Left} />
      <MapSocketHandle id="reply" type="source" position={Position.Right} />

      {/* Header: tier pill + priority steppers + lint indicator */}
      <div
        className="flex items-center justify-between gap-2 rounded-t-xl border-b px-2.5 py-1.5"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-surface-elevated)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <span
            className="mss-pill px-2 py-0.5 text-[10px] font-bold"
            style={{ background: tierMeta.bg, color: tierMeta.ink }}
          >
            {tierMeta.label}
          </span>
          {d.tier !== "draft" && (
            <span
              className="font-mono text-[10px] font-semibold"
              style={{ color: "var(--mss-ink-muted)" }}
              title={`Priority #${d.tierRank + 1} of ${d.tierTotal} inside ${d.tier}`}
            >
              #{d.tierRank + 1}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {diagColor && (
            <span
              data-testid="mss-formula-mix-lint"
              title={diags.map((x) => x.message).join("\n")}
              className="inline-flex h-5 w-5 items-center justify-center rounded-full"
              style={{
                background:
                  diagColor === "#e11d48"
                    ? "var(--mss-pill-neg-bg)"
                    : "var(--mss-pill-condition-bg)",
                color:
                  diagColor === "#e11d48"
                    ? "var(--mss-pill-neg-ink)"
                    : "var(--mss-pill-condition-ink)",
              }}
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            </span>
          )}
          <button
            type="button"
            disabled={d.tier === "draft" || d.tierRank <= 0}
            aria-label="Move priority up"
            title="Check earlier inside this tier"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onReorderMix(d.rowId, "up");
            }}
            className="nodrag nopan rounded p-0.5 disabled:opacity-30 hover:opacity-80"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={d.tier === "draft" || d.tierRank >= d.tierTotal - 1}
            aria-label="Move priority down"
            title="Check later inside this tier"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onReorderMix(d.rowId, "down");
            }}
            className="nodrag nopan rounded p-0.5 disabled:opacity-30 hover:opacity-80"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Body: Slot A + Slot B + reply summary + dialogue drop zone */}
      <div className="space-y-2 p-2.5">
        <div className="flex items-center gap-1">
          <SlotPillPicker
            value={d.slotA}
            otherSlot={d.slotB}
            thoughts={thoughts}
            canonicalTags={canonicalTags}
            onChange={(next) => onUpdateMixSlot(d.rowId, "slotA", next)}
            placeholder="Slot A"
            ariaLabel="Slot A word or category"
            testId="mss-formula-slot-a"
          />
          <span
            className="shrink-0 text-[11px] font-bold"
            style={{ color: "var(--mss-ink-muted)" }}
            aria-hidden="true"
          >
            +
          </span>
          <SlotPillPicker
            value={d.slotB}
            otherSlot={d.slotA}
            thoughts={thoughts}
            canonicalTags={canonicalTags}
            onChange={(next) => onUpdateMixSlot(d.rowId, "slotB", next)}
            placeholder="Slot B"
            ariaLabel="Slot B word or category"
            testId="mss-formula-slot-b"
          />
        </div>

        <TokenDeltaControl
          value={d.token_delta ?? null}
          child={d.tokenChild ?? null}
          onChange={(next) => onUpdateMixToken(d.rowId, next)}
        />

        <input
          type="text"
          value={d.reply_summary}
          aria-label="Reply summary preview"
          placeholder="Dad's reply summary..."
          onChange={(e) => onUpdateMixSummary(d.rowId, e.target.value)}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={guardInputKeyDown}
          className="nodrag nopan w-full rounded-md border bg-transparent px-2 py-1 text-[11px] outline-none focus:border-[var(--mss-cta)]"
          style={{ borderColor: "var(--mss-border)" }}
        />

        {/* Drop target for sidebar `.dialogue` file */}
        <div
          data-testid="mss-formula-dialogue-dropzone"
          onDragOver={(e) => {
            if (!Array.from(e.dataTransfer.types).includes(SCRIPT_REF_MIME)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "link";
            setDropState("valid");
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropState("idle");
            }
          }}
          onDrop={handleScriptDrop}
          className="nodrag flex min-h-[28px] items-center justify-between gap-1.5 rounded-lg border border-dashed px-2 py-1 text-[11px] transition-all"
          style={{
            borderColor:
              dropState === "reject"
                ? "#e11d48"
                : dropState === "valid" || (sidebarDragActive && dropState === "idle")
                  ? "var(--mss-cta)"
                  : isMissingPath
                    ? "#e11d48"
                    : "var(--mss-border)",
            background:
              dropState === "valid" || (sidebarDragActive && dropState === "idle")
                ? "var(--accent-soft)"
                : isMissingPath
                  ? "var(--mss-pill-neg-bg)"
                  : undefined,
            boxShadow:
              sidebarDragActive && dropState === "idle"
                ? "0 0 0 2px var(--accent-glow)"
                : undefined,
          }}
        >
          {dropState === "reject" ? (
            <span className="truncate text-[10px] font-medium" style={{ color: "#e11d48" }}>
              Drop a .dialogue file, not a folder
            </span>
          ) : hasPath ? (
            <>
              <span
                className="flex min-w-0 items-center gap-1 truncate font-mono text-[10px]"
                title={d.dialoguePath}
                style={{
                  color: isMissingPath
                    ? "var(--mss-pill-neg-ink)"
                    : "var(--mss-pill-portal-ink)",
                }}
              >
                <FileCode2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{shortFileName(d.dialoguePath)}</span>
                {isMissingPath && (
                  <span
                    className="shrink-0 rounded px-1 text-[9px] font-sans font-bold uppercase"
                    style={{ background: "#e11d48", color: "#fff" }}
                  >
                    Missing
                  </span>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-0.5">
                {!isMissingPath && (
                  <button
                    type="button"
                    aria-label={`Open ${shortFileName(d.dialoguePath)}`}
                    title="Open script in Diagram view"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenScript(d.dialoguePath.trim());
                    }}
                    className="rounded p-0.5 hover:opacity-75"
                    style={{ color: "var(--mss-cta)" }}
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  data-testid="mss-formula-link-branch-btn"
                  aria-label="Change linked dialogue file"
                  title="Change .dialogue branch"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenBranchPicker(d.rowId);
                  }}
                  className="nodrag nopan rounded px-1.5 py-0.5 text-[10px] font-semibold hover:opacity-80"
                  style={{ color: "var(--mss-cta)" }}
                >
                  Change
                </button>
                <button
                  type="button"
                  aria-label="Clear dialogue link"
                  title="Unassign .dialogue file"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearMixDialogue(d.rowId);
                  }}
                  className="nodrag nopan rounded p-0.5 hover:opacity-75"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            </>
          ) : (
            <button
              type="button"
              data-testid="mss-formula-link-branch-btn"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenBranchPicker(d.rowId);
              }}
              className="nodrag nopan flex w-full items-center justify-between gap-1 text-left text-[10px] font-medium hover:opacity-80"
              style={{ color: "var(--mss-cta)" }}
            >
              <span className="truncate">+ Link .dialogue branch</span>
              <span
                className="hidden shrink-0 text-[9px] sm:inline"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                or drop →
              </span>
            </button>
          )}
        </div>

        {hasPath && (() => {
          const normPath = d.dialoguePath
            .trim()
            .replace(/\\/g, "/")
            .replace(/\/+/g, "/")
            .replace(/^\/+/, "")
            .replace(/^(\.\/)+/, "")
            .replace(/\/+$/, "");
          const nextQId = branchLinks[normPath]?.next_question_id ?? null;
          const isBrokenNext =
            nextQId !== null &&
            nextQId.trim() !== "" &&
            !existingQuestionIds.has(nextQId.trim().toLowerCase());
          const usage = branchUsage[normPath];
          const totalRefs = usage?.totalRefs ?? 1;
          const isCrossQuestion = (usage?.questionIds.length ?? 0) > 1;
          const isLinkSpotlight = spotlightBranchLinkPath === normPath;
          return (
            <div
              data-testid="mss-formula-branch-next-row"
              data-dialogue-path={normPath}
              className="nodrag nopan flex flex-wrap items-center gap-1 rounded-md border px-1.5 py-1 text-[10px]"
              style={{
                borderColor: isBrokenNext
                  ? "#e11d48"
                  : isLinkSpotlight
                    ? "#059669"
                    : "var(--mss-border)",
                background: isBrokenNext
                  ? "var(--mss-pill-neg-bg)"
                  : "var(--mss-surface-elevated)",
                boxShadow: isLinkSpotlight
                  ? "0 0 0 2px rgba(5, 150, 105, 0.35)"
                  : undefined,
              }}
            >
              <span
                className="shrink-0 font-semibold uppercase tracking-wide"
                style={{
                  color: isBrokenNext ? "#e11d48" : "var(--mss-ink-muted)",
                }}
              >
                Next:
              </span>
              <select
                data-testid="mss-formula-branch-next-select"
                aria-label="Next question after this branch"
                value={nextQId ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  onSetBranchNextQuestion(normPath, val === "" ? null : val);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={guardInputKeyDown}
                className="nodrag nopan min-w-0 flex-1 rounded border bg-transparent px-1 py-0.5 text-[10px] font-medium outline-none"
                style={{
                  borderColor: isBrokenNext ? "#e11d48" : "var(--mss-border)",
                  color: isBrokenNext ? "#e11d48" : "var(--mss-ink)",
                }}
              >
                <option value="">END (no next question)</option>
                {questions.map((q) => (
                  <option key={q.question_id} value={q.question_id}>
                    {q.question_name || q.question_id} ({q.question_id})
                  </option>
                ))}
                {isBrokenNext && nextQId && (
                  <option value={nextQId}>Missing: {nextQId}</option>
                )}
              </select>

              {isBrokenNext && (
                <button
                  type="button"
                  data-testid="mss-formula-branch-clear-broken"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetBranchNextQuestion(normPath, null);
                  }}
                  className="nodrag nopan shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold text-white"
                  style={{ background: "#e11d48" }}
                >
                  Clear to END
                </button>
              )}

              {totalRefs > 1 && (
                <span
                  data-testid="mss-formula-branch-shared-badge"
                  title={
                    isCrossQuestion
                      ? `Shared across ${totalRefs} mixes in multiple questions — changing Next Question updates all ${totalRefs} rows sharing ${shortFileName(normPath)}`
                      : `Shared across ${totalRefs} mixes — changing Next Question updates all ${totalRefs} rows sharing ${shortFileName(normPath)}`
                  }
                  className="mss-pill shrink-0 border px-1.5 py-0 text-[9px] font-bold"
                  style={
                    isCrossQuestion
                      ? {
                          borderColor: "#d97706",
                          background: "var(--mss-pill-condition-bg)",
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

              {nextQId && !isBrokenNext && (
                <button
                  type="button"
                  data-testid="mss-formula-branch-jump-next"
                  aria-label={`Jump to next question ${nextQId}`}
                  title={`Jump to ${nextQId}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectQuestion(nextQId);
                  }}
                  className="nodrag nopan shrink-0 rounded p-0.5 hover:opacity-75"
                  style={{ color: "var(--mss-cta)" }}
                >
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Col 2: Dialogue Branch Portal
// ---------------------------------------------------------------------------

export const DialogueBranchNode = React.memo(function DialogueBranchNode({
  data,
  selected,
}: NodeProps) {
  const { spotlightBranchPath, isCutMode, onOpenScript } = useFormulaActions();
  const d = data as DialogueBranchNodeData;
  const isSpotlight =
    spotlightBranchPath !== null &&
    spotlightBranchPath.trim() === d.path.trim();

  const canOpen = !d.missing && !isCutMode;

  return (
    <div
      data-testid="mss-formula-branch-node"
      data-path={d.path}
      onDoubleClick={(e) => {
        if (!canOpen) return;
        e.stopPropagation();
        onOpenScript(d.path);
      }}
      className="mss-map-portal relative flex w-[256px] items-center justify-between gap-2 rounded-xl border px-3 py-2.5 shadow-sm transition-all"
      style={{
        background: d.missing ? "var(--mss-pill-neg-bg)" : "var(--mss-card-bg)",
        borderColor: isSpotlight
          ? "#059669"
          : d.missing
            ? "#e11d48"
            : selected
              ? "var(--mss-cta)"
              : "var(--mss-border)",
        boxShadow: isSpotlight
          ? "0 0 0 3px rgba(5, 150, 105, 0.35)"
          : selected
            ? "0 0 0 2px var(--accent-glow)"
            : undefined,
        color: d.missing ? "var(--mss-pill-neg-ink)" : "var(--mss-ink)",
      }}
    >
      <MapSocketHandle id="in" type="target" position={Position.Left} />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <FileCode2
            className="h-3.5 w-3.5 shrink-0"
            style={{
              color: d.missing ? "#e11d48" : "var(--mss-pill-portal-ink)",
            }}
            aria-hidden="true"
          />
          <span
            className="truncate text-xs font-semibold"
            title={d.path}
          >
            {d.label || shortFileName(d.path)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[10px]">
          <span
            className="mss-pill px-1.5 py-0 font-mono text-[9px] font-semibold"
            style={{
              background: d.missing ? "#e11d48" : "var(--mss-pill-portal-bg)",
              color: d.missing ? "#fff" : "var(--mss-pill-portal-ink)",
            }}
          >
            {d.missing ? "MISSING" : ".dialogue"}
          </span>
          <span
            style={{
              color: d.missing ? "var(--mss-pill-neg-ink)" : "var(--mss-ink-muted)",
            }}
          >
            {d.incomingCount} {d.incomingCount === 1 ? "mix" : "mixes"} →
          </span>
        </div>
      </div>

      <button
        type="button"
        disabled={!canOpen}
        aria-label={`Open ${d.label}`}
        title={
          d.missing
            ? "Referenced file not found in workspace"
            : isCutMode
              ? "Exit Cut mode to open script"
              : "Open script in Diagram view"
        }
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (canOpen) onOpenScript(d.path);
        }}
        className="nodrag nopan flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold disabled:opacity-40 hover:opacity-85"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-surface-elevated)",
          color: "var(--mss-cta)",
        }}
      >
        Open ↗
      </button>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Sidecar-only Sticky Note
// ---------------------------------------------------------------------------

export const FormulaNoteNode = React.memo(function FormulaNoteNode({
  data,
  selected,
}: NodeProps) {
  const { onUpdateNoteText } = useFormulaActions();
  const d = data as FormulaNoteNodeData;

  return (
    <div
      data-testid="mss-formula-note-node"
      className="w-[224px] rounded-xl border p-2.5 shadow-sm"
      style={{
        background: "var(--mss-pill-condition-bg)",
        borderColor: selected ? "var(--mss-cta)" : "#f59e0b",
        boxShadow: selected ? "0 0 0 2px var(--accent-glow)" : undefined,
        color: "var(--mss-pill-condition-ink)",
      }}
    >
      <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide opacity-80">
        <StickyNote className="h-3 w-3" aria-hidden="true" />
        <span>Sidecar Note</span>
      </div>
      <textarea
        rows={3}
        value={d.text}
        aria-label="Formula planning note"
        placeholder="Scratch note (never exported to .tres)..."
        onChange={(e) => onUpdateNoteText(d.noteId, e.target.value)}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={guardInputKeyDown}
        className="nodrag nowheel nopan w-full resize-none rounded bg-transparent text-xs leading-snug outline-none placeholder:opacity-55"
      />
    </div>
  );
});
