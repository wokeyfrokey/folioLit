/**
 * Bottom collapsible Live Mix Tester & Linter bar for Thought Connections.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FlaskConical,
  GitCompare,
  Info,
  Play,
  ShieldAlert,
} from "lucide-react";
import { resolveTokenChildId } from "@core/characters";
import {
  evaluateThoughtPair,
  evaluateThoughtPairAcrossQuestions,
  normalizeTokenDelta,
  type FormulaLintDiagnostic,
  type QuestionEntry,
  type RecipeSlot,
  type ThoughtFormulasDocument,
  type ThoughtItem,
  type ThoughtRecipeRow,
} from "@core/thought-formulas";
import { useViewportMode } from "../hooks/useViewportMode";
import { SlotPillPicker } from "./SlotPillPicker";

export interface ThoughtSimulatorBarProps {
  question: QuestionEntry | null;
  /** Optional full document: powers the inline Question switcher + the
   *  Compare-across-questions table (`evaluateThoughtPairAcrossQuestions`). */
  doc?: ThoughtFormulasDocument;
  /** Cast entries (with `token_child_id`) used to resolve token badges. */
  castEntries?: readonly { name: string; token_child_id?: string | null }[];
  onSelectQuestion?: (questionId: string) => void;
  /** Compare-row click: switch to that question and focus its winning recipe
   *  row (or the question anchor when unmatched). */
  onFocusQuestionRow?: (questionId: string, rowId: string | null) => void;
  /** Forced collapsed (Focus / Declutter mode): renders just the header strip
   *  without touching the local open preference, so toggling Focus off
   *  restores the writer's previous drawer state. */
  collapsed?: boolean;
  thoughts: readonly ThoughtItem[];
  diagnostics: readonly FormulaLintDiagnostic[];
  knownDialoguePaths: ReadonlySet<string>;
  onSpotlightChange: (rowId: string | null, branchPath: string | null) => void;
  onOpenScript: (repoPath: string) => void;
  onFocusIssue: (diag: FormulaLintDiagnostic) => void;
  onFocusRow?: (rowId: string) => void;
  onOpenBenchmark?: () => void;
}

function truncateSimText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function shortBranchName(repoPath: string): string {
  const parts = repoPath.split("/");
  return parts[parts.length - 1] || repoPath;
}

interface TokenBadge {
  label: string;
  kind: "pos" | "neg" | "zero" | "unscored";
}

/** Crisp token badge text: `Gab -3`, `Jas +1`, `0`, or `Unscored`. */
function describeTokenBadge(
  row: ThoughtRecipeRow | null | undefined,
  speaker: string | null | undefined,
  castEntries?: readonly { name: string; token_child_id?: string | null }[]
): TokenBadge {
  const delta = normalizeTokenDelta(row?.token_delta);
  if (delta === null) return { label: "Unscored", kind: "unscored" };
  if (delta === 0) return { label: "0", kind: "zero" };
  const child = resolveTokenChildId(speaker ?? null, castEntries);
  const childLabel = child === "gab" ? "Gab" : child === "jas" ? "Jas" : "No child";
  return {
    label: `${childLabel} ${delta > 0 ? `+${delta}` : delta}`,
    kind: delta > 0 ? "pos" : "neg",
  };
}

function tokenBadgeStyle(kind: TokenBadge["kind"]) {
  if (kind === "pos") {
    return {
      background: "var(--mss-pill-pos-bg)",
      color: "var(--mss-pill-pos-ink)",
    };
  }
  if (kind === "neg") {
    return {
      background: "var(--mss-pill-neg-bg)",
      color: "var(--mss-pill-neg-ink)",
    };
  }
  if (kind === "zero") {
    return {
      background: "var(--mss-surface-elevated)",
      color: "var(--mss-ink-muted)",
    };
  }
  return {
    background: "transparent",
    color: "var(--mss-ink-muted)",
    border: "1px dashed var(--mss-border)",
  };
}

export function ThoughtSimulatorBar({
  question,
  doc,
  castEntries,
  onSelectQuestion,
  onFocusQuestionRow,
  collapsed = false,
  thoughts,
  diagnostics,
  knownDialoguePaths,
  onSpotlightChange,
  onOpenScript,
  onFocusIssue,
  onFocusRow,
  onOpenBenchmark,
}: ThoughtSimulatorBarProps) {
  const { isMediumDesktop } = useViewportMode();
  // Smart default: on compact-desktop / landscape-tablet widths (1024–1366px)
  // start collapsed so the canvas keeps full vertical height.
  const [open, setOpen] = useState<boolean>(() => !isMediumDesktop);
  const bodyOpen = open && !collapsed;
  const [tab, setTab] = useState<"tester" | "linter">("tester");
  // Sticky pairing: these live in component state and are NEVER cleared when
  // the active Question changes, so writers can flip questions and watch the
  // same (Left, Right) pairing resolve differently per QuestionReference.
  const [leftSlot, setLeftSlot] = useState<RecipeSlot | null>(null);
  const [rightSlot, setRightSlot] = useState<RecipeSlot | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    },
    []
  );
  const copyLintSnippet = (key: string, snippet: string) => {
    try {
      void navigator.clipboard?.writeText(snippet).catch(() => {});
    } catch {
      /* clipboard unavailable — feedback still confirms the snippet text */
    }
    setCopiedKey(key);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copiedTimerRef.current = null;
    }, 1600);
  };

  const questionOptions = useMemo<readonly QuestionEntry[]>(
    () => doc?.questions ?? (question ? [question] : []),
    [doc, question]
  );

  // Per-Question resolution table for the current pair (only when 2+ questions).
  const compareReport = useMemo(() => {
    if (!doc || doc.questions.length <= 1) return null;
    if (!leftSlot || !rightSlot) return null;
    if (leftSlot.kind !== "thought" || rightSlot.kind !== "thought") return null;
    return evaluateThoughtPairAcrossQuestions(
      doc,
      leftSlot.value,
      rightSlot.value
    );
  }, [doc, leftSlot, rightSlot]);

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.filter((d) => d.severity === "warning").length;

  const { evalResult, leftThought, rightThought } = useMemo(() => {
    if (!question || !leftSlot || !rightSlot) {
      return { evalResult: null, leftThought: null, rightThought: null };
    }
    if (leftSlot.kind !== "thought" || rightSlot.kind !== "thought") {
      return { evalResult: null, leftThought: null, rightThought: null };
    }
    const left =
      thoughts.find(
        (t) => t.thought_id.toLowerCase() === leftSlot.value.toLowerCase()
      ) ?? null;
    const right =
      thoughts.find(
        (t) => t.thought_id.toLowerCase() === rightSlot.value.toLowerCase()
      ) ?? null;
    if (!left || !right) {
      return { evalResult: null, leftThought: left, rightThought: right };
    }
    return {
      evalResult: evaluateThoughtPair(question, left, right),
      leftThought: left,
      rightThought: right,
    };
  }, [question, thoughts, leftSlot, rightSlot]);

  const isSameThought = Boolean(
    leftSlot &&
      rightSlot &&
      leftSlot.kind === "thought" &&
      rightSlot.kind === "thought" &&
      leftSlot.value.trim().toLowerCase() === rightSlot.value.trim().toLowerCase()
  );

  useEffect(() => {
    if (evalResult?.matched && evalResult.row) {
      const path = evalResult.row.dialoguePath.trim();
      onSpotlightChange(evalResult.row.id, path || null);
    } else {
      onSpotlightChange(null, null);
    }
  }, [evalResult, onSpotlightChange]);

  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");

  return (
    <div
      data-testid="mss-formula-simulator-bar"
      className="shrink-0 border-t"
      style={{
        borderColor: "var(--mss-border)",
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
      }}
    >
      {/* Header strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
        style={{ background: "var(--mss-surface-elevated)" }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setTab("tester");
              setOpen(true);
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
            style={
              open && tab === "tester"
                ? {
                    background: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                  }
                : { color: "var(--mss-ink-muted)" }
            }
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            Live Mix Tester
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("linter");
              setOpen(true);
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
            style={
              open && tab === "linter"
                ? {
                    background: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                  }
                : { color: "var(--mss-ink-muted)" }
            }
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Linter
            {errorCount > 0 && (
              <span
                className="rounded-full px-1.5 py-0 text-[9px] font-bold text-white"
                style={{ background: "#e11d48" }}
              >
                {errorCount}
              </span>
            )}
            {warningCount > 0 && (
              <span
                className="rounded-full px-1.5 py-0 text-[9px] font-bold"
                style={{
                  background: "var(--mss-pill-condition-bg)",
                  color: "var(--mss-pill-condition-ink)",
                }}
              >
                {warningCount}
              </span>
            )}
          </button>
          {onOpenBenchmark && (
            <button
              type="button"
              data-testid="mss-sim-open-benchmark"
              onClick={onOpenBenchmark}
              className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold hover:opacity-85"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
              }}
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              Play Table / Benchmark
            </button>
          )}
        </div>

        {!collapsed && (
          <button
            type="button"
            data-testid="mss-sim-collapse-toggle"
            aria-label={open ? "Collapse bottom bar" : "Expand bottom bar"}
            onClick={() => setOpen((v) => !v)}
            className="rounded p-1 hover:opacity-75"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            {bodyOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {bodyOpen && tab === "tester" && (
        <div
          className="space-y-1.5 border-t px-3 py-2 text-xs"
          style={{ borderColor: "var(--mss-border)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {questionOptions.length > 0 && (
              <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
                <span
                  className="shrink-0 text-[10px] font-semibold uppercase tracking-wide"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Question:
                </span>
                <select
                  data-testid="mss-sim-question-select"
                  aria-label="Simulator active question"
                  value={question?.question_id ?? ""}
                  onChange={(e) => onSelectQuestion?.(e.target.value)}
                  className="nodrag nopan min-w-0 max-w-[280px] truncate rounded-md border bg-transparent px-2 py-0.5 text-[11px] font-semibold outline-none focus:border-[var(--mss-cta)]"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink)",
                  }}
                >
                  {questionOptions.map((q) => (
                    <option key={q.question_id} value={q.question_id}>
                      {(q.asked_by ?? "").trim() || "Any / Set in Script"} ·{" "}
                      {q.question_name || q.question_id}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {question && (
              <div
                data-testid="mss-sim-prompt-context"
                className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px]"
              >
                <span
                  data-testid="mss-sim-prompt-speaker"
                  className="mss-pill shrink-0 px-2 py-0.5 font-semibold"
                  style={{
                    background: "var(--mss-pill-portal-bg)",
                    color: "var(--mss-pill-portal-ink)",
                  }}
                >
                  {(question.asked_by ?? "").trim() || "Character"} asks:
                </span>
                <span
                  data-testid="mss-sim-prompt-text"
                  className="truncate italic"
                  style={{ color: "var(--mss-ink-muted)" }}
                  title={question.question_text}
                >
                  {truncateSimText(
                    question.question_text.trim() || "(No question text yet)",
                    110
                  )}
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <div className="flex w-full max-w-sm items-center gap-1.5">
            <span
              className="shrink-0 text-[10px] font-semibold uppercase tracking-wide"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              Player combines:
            </span>
            <SlotPillPicker
              value={leftSlot}
              otherSlot={rightSlot}
              thoughts={thoughts}
              canonicalCategories={[]}
              onlyThoughts
              onChange={setLeftSlot}
              placeholder="Pick 1st thought"
              ariaLabel="Simulator first thought"
              testId="mss-sim-slot-a"
            />
            <span
              className="font-bold"
              style={{ color: "var(--mss-ink-muted)" }}
              aria-hidden="true"
            >
              +
            </span>
            <SlotPillPicker
              value={rightSlot}
              otherSlot={leftSlot}
              thoughts={thoughts}
              canonicalCategories={[]}
              onlyThoughts
              onChange={setRightSlot}
              placeholder="Pick 2nd thought"
              ariaLabel="Simulator second thought"
              testId="mss-sim-slot-b"
            />
          </div>

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {isSameThought && (
              <span
                data-testid="mss-sim-self-pair-warning"
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  background: "var(--mss-pill-condition-bg)",
                  color: "var(--mss-pill-condition-ink)",
                }}
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                Same thought in both slots (players pick two distinct thoughts)
              </span>
            )}
            {!evalResult ? (
              <span
                className="text-[11px]"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Pick or drop two thoughts to trace T1 → T2 → T3 matching.
              </span>
            ) : evalResult.matched && evalResult.row ? (
              <>
                <button
                  type="button"
                  data-testid="mss-sim-result-tier"
                  title="Click to focus winning recipe on canvas"
                  onClick={() => onFocusRow?.(evalResult.row!.id)}
                  className="mss-pill cursor-pointer px-2 py-0.5 text-[10px] font-bold hover:opacity-85"
                  style={{
                    background: "var(--mss-pill-pos-bg)",
                    color: "var(--mss-pill-pos-ink)",
                  }}
                >
                  {evalResult.tier} #{(evalResult.tierIndex ?? 0) + 1}
                </button>
                {evalResult.witness && leftThought && rightThought && (
                  <code
                    data-testid="mss-sim-witness"
                    className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                    style={{
                      background: "var(--mss-surface-elevated)",
                      color: "var(--mss-ink-muted)",
                    }}
                  >
                    {leftThought.thought_name}[
                    {evalResult.witness.leftKind === "category" ? "#" : ""}
                    {evalResult.witness.leftValue}] + {rightThought.thought_name}[
                    {evalResult.witness.rightKind === "category" ? "#" : ""}
                    {evalResult.witness.rightValue}]
                  </code>
                )}
                {(() => {
                  const badge = describeTokenBadge(
                    evalResult.row,
                    question?.asked_by,
                    castEntries
                  );
                  return (
                    <span
                      data-testid="mss-sim-token-badge"
                      data-token-kind={badge.kind}
                      className="mss-pill px-2 py-0.5 text-[10px] font-bold"
                      style={tokenBadgeStyle(badge.kind)}
                      title="Relationship token delta for this combo (inherits the Question speaker's StoryState child)"
                    >
                      {badge.label}
                    </span>
                  );
                })()}
                <span
                  className="text-[10px] font-semibold uppercase tracking-wide"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Player replies (preview):
                </span>
                {evalResult.row.reply_summary.trim() === "" ? (
                  <span
                    data-testid="mss-sim-empty-summary"
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      background: "var(--mss-pill-condition-bg)",
                      color: "var(--mss-pill-condition-ink)",
                    }}
                  >
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    Empty reply_summary (renders blank in Godot)
                  </span>
                ) : (
                  <span className="truncate font-medium">
                    {evalResult.row.reply_summary}
                  </span>
                )}
                {evalResult.matchedViaSwappedTier2 && (
                  <span
                    data-testid="mss-sim-swapped-t2-note"
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      background: "var(--mss-pill-condition-bg)",
                      color: "var(--mss-pill-condition-ink)",
                    }}
                    title="Matched symmetrically (right thought + left #category). Note: Across-The-Table question_reference.gd currently checks left-thought + right-#category only until the T2 symmetry fix lands in Godot."
                  >
                    <Info className="h-3 w-3" aria-hidden="true" />
                    Swapped T2 (needs Godot symmetry fix)
                  </span>
                )}
                <span
                  className="text-[10px] font-semibold uppercase tracking-wide"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Branch:
                </span>
                {(() => {
                  const branchPath = evalResult.row.dialoguePath.trim();
                  if (!branchPath) {
                    return (
                      <span
                        data-testid="mss-sim-no-branch"
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px]"
                        style={{
                          background: "var(--mss-surface-elevated)",
                          color: "var(--mss-ink-muted)",
                        }}
                      >
                        Preview only — no .dialogue assigned
                      </span>
                    );
                  }
                  if (knownDialoguePaths.has(branchPath)) {
                    return (
                      <>
                        <span
                          data-testid="mss-sim-branch-name"
                          className="font-mono text-[10px]"
                          style={{ color: "var(--mss-ink-muted)" }}
                          title={branchPath}
                        >
                          {shortBranchName(branchPath)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenScript(branchPath)}
                          className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            borderColor: "var(--mss-border)",
                            color: "var(--mss-cta)",
                          }}
                        >
                          Open Script
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </>
                    );
                  }
                  return (
                    <span
                      className="mss-pill px-2 py-0.5 text-[10px] font-semibold"
                      style={{
                        background: "var(--mss-pill-neg-bg)",
                        color: "var(--mss-pill-neg-ink)",
                      }}
                      title={branchPath}
                    >
                      Missing .dialogue ({shortBranchName(branchPath)})
                    </span>
                  );
                })()}
              </>
            ) : (
              <span
                data-testid="mss-sim-no-match"
                className="mss-pill px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  background: "var(--mss-pill-condition-bg)",
                  color: "var(--mss-pill-condition-ink)",
                }}
              >
                No match (returns null — preview stays blank)
              </span>
            )}
          </div>
          </div>
          {compareReport && (
            <div className="space-y-1" data-testid="mss-sim-compare-region">
              <button
                type="button"
                data-testid="mss-sim-compare-toggle"
                aria-expanded={compareOpen}
                onClick={() => setCompareOpen((v) => !v)}
                className="mss-pill inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-semibold hover:opacity-90"
                style={{
                  borderColor: "var(--mss-border)",
                  background: compareOpen ? "var(--accent-soft)" : "transparent",
                  color: "var(--mss-cta)",
                }}
              >
                <GitCompare className="h-3 w-3" aria-hidden="true" />
                {compareOpen
                  ? `Hide comparison`
                  : `Compare across ${compareReport.evaluations.length} questions`}
              </button>
              {compareOpen && (
                <div
                  data-testid="mss-sim-compare-panel"
                  className="max-h-60 overflow-auto rounded-lg border"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead>
                      <tr
                        style={{
                          background: "var(--mss-surface-elevated)",
                          color: "var(--mss-ink-muted)",
                        }}
                      >
                        <th className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide">
                          Question (Speaker)
                        </th>
                        <th className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide">
                          Result Tier
                        </th>
                        <th className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide">
                          Token
                        </th>
                        <th className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide">
                          Player Reply Preview
                        </th>
                        <th className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide">
                          Target .dialogue
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {compareReport.evaluations.map((e) => {
                        const isActive = e.questionId === question?.question_id;
                        const row = e.result.matched ? e.result.row ?? null : null;
                        const path = row ? row.dialoguePath.trim() : "";
                        const matched = Boolean(row);
                        const speaker = e.askedBy || "Any / Set in Script";
                        const tokenBadge = describeTokenBadge(
                          row,
                          e.askedBy,
                          castEntries
                        );
                        return (
                          <tr
                            key={e.questionId}
                            data-testid="mss-sim-compare-row"
                            data-question-id={e.questionId}
                            data-active={isActive ? "true" : "false"}
                            onClick={() =>
                              onFocusQuestionRow?.(
                                e.questionId,
                                row ? row.id : null
                              )
                            }
                            className="cursor-pointer border-t align-top hover:opacity-90"
                            style={{
                              borderColor: "var(--mss-border)",
                              background: isActive
                                ? "var(--accent-soft)"
                                : undefined,
                              color: "var(--mss-ink)",
                            }}
                            title="Click to switch to this question and focus its winning recipe"
                          >
                            <td className="px-2 py-1">
                              <span className="block font-semibold">
                                {e.questionName || e.questionId}
                              </span>
                              <span
                                className="block text-[10px]"
                                style={{ color: "var(--mss-ink-muted)" }}
                              >
                                {speaker} ·{" "}
                                <code className="font-mono">{e.questionId}</code>
                              </span>
                            </td>
                            <td
                              className="whitespace-nowrap px-2 py-1"
                              data-testid="mss-sim-compare-tier"
                            >
                              {e.result.matched && e.result.tier ? (
                                <span
                                  className="mss-pill px-1.5 py-0.5 text-[10px] font-bold"
                                  style={{
                                    background: "var(--mss-pill-pos-bg)",
                                    color: "var(--mss-pill-pos-ink)",
                                  }}
                                >
                                  {e.result.tier} #
                                  {(e.result.tierIndex ?? 0) + 1}
                                </span>
                              ) : (
                                <span
                                  className="mss-pill px-1.5 py-0.5 text-[10px] font-semibold"
                                  style={{
                                    background: "var(--mss-pill-condition-bg)",
                                    color: "var(--mss-pill-condition-ink)",
                                  }}
                                >
                                  No Match (null)
                                </span>
                              )}
                            </td>
                            <td
                              className="whitespace-nowrap px-2 py-1"
                              data-testid="mss-sim-compare-token"
                            >
                              {matched ? (
                                <span
                                  className="mss-pill px-1.5 py-0.5 text-[10px] font-bold"
                                  data-token-kind={tokenBadge.kind}
                                  style={tokenBadgeStyle(tokenBadge.kind)}
                                >
                                  {tokenBadge.label}
                                </span>
                              ) : (
                                <span
                                  className="text-[10px]"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  —
                                </span>
                              )}
                            </td>
                            <td
                              className="px-2 py-1"
                              data-testid="mss-sim-compare-reply"
                            >
                              {matched ? (
                                row!.reply_summary.trim() !== "" ? (
                                  row!.reply_summary
                                ) : (
                                  <span
                                    style={{ color: "var(--mss-ink-muted)" }}
                                  >
                                    (empty reply summary)
                                  </span>
                                )
                              ) : (
                                <span style={{ color: "var(--mss-ink-muted)" }}>
                                  —
                                </span>
                              )}
                            </td>
                            <td
                              className="px-2 py-1"
                              data-testid="mss-sim-compare-dialogue"
                            >
                              {matched ? (
                                path ? (
                                  <span className="flex flex-wrap items-center gap-1">
                                    <span
                                      className="font-mono text-[10px]"
                                      title={path}
                                    >
                                      {shortBranchName(path)}
                                    </span>
                                    {e.isSharedDialogue && (
                                      <span
                                        data-testid="mss-sim-compare-shared"
                                        className="mss-pill px-1.5 py-0.5 text-[9px] font-bold"
                                        style={{
                                          background:
                                            "var(--mss-pill-condition-bg)",
                                          color:
                                            "var(--mss-pill-condition-ink)",
                                        }}
                                        title="Another question resolves this same pairing to the same .dialogue path"
                                      >
                                        Shared file
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      data-testid="mss-sim-compare-open"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        onOpenScript(path);
                                      }}
                                      className="inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                                      style={{
                                        borderColor: "var(--mss-border)",
                                        color: "var(--mss-cta)",
                                      }}
                                    >
                                      Open ↗
                                    </button>
                                  </span>
                                ) : (
                                  <span
                                    className="text-[10px]"
                                    style={{ color: "var(--mss-ink-muted)" }}
                                  >
                                    Unassigned
                                  </span>
                                )
                              ) : (
                                <span
                                  className="text-[10px]"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  —
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {bodyOpen && tab === "linter" && (
        <div
          className="max-h-40 overflow-y-auto border-t px-3 py-2 text-[11px] space-y-2"
          style={{ borderColor: "var(--mss-border)" }}
        >
          {diagnostics.length === 0 ? (
            <p style={{ color: "var(--mss-pill-pos-ink)" }}>
              All formulas look healthy — zero errors or warnings.
            </p>
          ) : (
            <>
              {[
                {
                  label: "Errors",
                  items: errors,
                  color: "var(--mss-pill-neg-ink)",
                  bg: "var(--mss-pill-neg-bg)",
                },
                {
                  label: "Warnings",
                  items: warnings,
                  color: "var(--mss-pill-condition-ink)",
                  bg: "var(--mss-pill-condition-bg)",
                },
              ].map(({ label, items, color, bg }) =>
                items.length === 0 ? null : (
                  <div key={label} className="space-y-1">
                    <div
                      className="text-[10px] font-bold uppercase tracking-wider"
                      style={{ color }}
                    >
                      {label} ({items.length})
                    </div>
                    {items.map((diag, i) => {
                      const key = `${diag.code}-${diag.questionId ?? ""}-${diag.rowId ?? ""}-${i}`;
                      return (
                        <div key={key} className="space-y-1">
                          <button
                            type="button"
                            onClick={() => onFocusIssue(diag)}
                            className="flex w-full items-start gap-2 rounded-lg px-2 py-1 text-left hover:opacity-85"
                            style={{ background: bg, color }}
                          >
                            <AlertTriangle
                              className="mt-0.5 h-3 w-3 shrink-0"
                              style={{ color }}
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="font-mono text-[10px] font-bold">
                                {diag.code}
                              </span>{" "}
                              {diag.message}
                            </span>
                          </button>
                          {diag.copySnippet && (
                            <div
                              className="flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1"
                              style={{
                                borderColor: "var(--mss-border)",
                                background: "var(--mss-surface-elevated)",
                              }}
                            >
                              <code
                                data-testid="mss-lint-snippet"
                                className="min-w-0 flex-1 truncate font-mono text-[10px]"
                                style={{ color: "var(--mss-ink)" }}
                                title={diag.copySnippet}
                              >
                                {diag.copySnippet}
                              </code>
                              <button
                                type="button"
                                data-testid="mss-lint-copy-snippet"
                                onClick={() =>
                                  copyLintSnippet(key, diag.copySnippet!)
                                }
                                className="mss-pill inline-flex shrink-0 items-center gap-1 border px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  borderColor: "var(--mss-cta)",
                                  color: "var(--mss-cta)",
                                }}
                              >
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                {copiedKey === key ? "Copied" : "Copy snippet"}
                              </button>
                              {diag.placementHint && (
                                <span
                                  className="w-full text-[10px]"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  {diag.placementHint}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
