/**
 * Playable 1:1 Godot Gameplay Benchmark Simulator for Thought Connections.
 *
 * Replicates Across-The-Table's `table_view.tscn` loop:
 * - `ThoughtsBubble` + `ThoughtButton` (draggable chips by `thought_name`,
 *   live `EventBus.hovered_thought` telemetry, chip conservation)
 * - `ThoughtUIManager` (`left_input`, `right_input`, right-click return,
 *   `submission_preview_box`)
 * - `ThoughtSystemManager` (`question_text`, reactive `inputs_checked`,
 *   Submit / Play Reply Branch bridged to `SimulatorDrawer`)
 * - `QuestionReference` + `ThoughtCombination` (compiled `.tres` tier
 *   partition, full execution trace, Patched vs Legacy T2 symmetry toggle,
 *   and N×N upper-triangle Pair Coverage Matrix)
 */
import { useEffect, useMemo, useReducer, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Grid3X3,
  Play,
  RotateCcw,
  SkipForward,
  Slash,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import {
  buildPairKey,
  createInitialThoughtSimState,
  getAvailableBubbleThoughts,
  runPairCoverageMatrix,
  thoughtSystemSimReducer,
  type Tier2SymmetryMode,
} from "@core/thought-simulator";
import type { QuestionEntry, ThoughtItem } from "@core/thought-formulas";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

const BENCH_CHIP_MIME = "application/x-foliolit-bench-chip";

export interface ThoughtBenchmarkSimulatorProps {
  question: QuestionEntry | null;
  thoughts: readonly ThoughtItem[];
  knownDialoguePaths: ReadonlySet<string>;
  onSpotlightChange: (rowId: string | null, branchPath: string | null) => void;
  onOpenScript: (repoPath: string) => void;
  onPlayDialogueBranch?: (repoPath: string) => void;
  onFocusRow?: (rowId: string) => void;
  onClose: () => void;
}

function normalizePath(p: string): string {
  return p
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "");
}

function tierBadgeStyle(tier: "T1" | "T2" | "T3" | "none"): React.CSSProperties {
  if (tier === "T1") {
    return {
      background: "var(--mss-pill-pos-bg)",
      color: "var(--mss-pill-pos-ink)",
    };
  }
  if (tier === "T2") {
    return {
      background: "var(--mss-pill-portal-bg)",
      color: "var(--mss-pill-portal-ink)",
    };
  }
  if (tier === "T3") {
    return {
      background: "var(--mss-pill-choice-bg)",
      color: "var(--mss-pill-choice-ink)",
    };
  }
  return {
    background: "var(--mss-surface-elevated)",
    color: "var(--mss-ink-muted)",
  };
}

export function ThoughtBenchmarkSimulator({
  question,
  thoughts,
  knownDialoguePaths,
  onSpotlightChange,
  onOpenScript,
  onPlayDialogueBranch,
  onFocusRow,
  onClose,
}: ThoughtBenchmarkSimulatorProps) {
  const { isMobile } = useViewportMode();
  const [tab, setTab] = useState<"table" | "matrix">("table");
  const [tall, setTall] = useState(true);
  const [poolMode, setPoolMode] = useState<"all" | "custom">("all");
  const [customPoolIds, setCustomPoolIds] = useState<string[]>(() =>
    question?.available_thoughts && question.available_thoughts.length > 0
      ? question.available_thoughts.slice()
      : thoughts.map((t) => t.thought_id)
  );
  const [dragSlot, setDragSlot] = useState<"left" | "right" | null>(null);

  const normalizedKnownPaths = useMemo(
    () => new Set(Array.from(knownDialoguePaths).map(normalizePath)),
    [knownDialoguePaths]
  );

  // Re-seed custom pool when switching to a different Question.
  useEffect(() => {
    if (!question) return;
    setCustomPoolIds(
      question.available_thoughts && question.available_thoughts.length > 0
        ? question.available_thoughts.slice()
        : thoughts.map((t) => t.thought_id)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question?.question_id]);

  const activePoolIds = useMemo(() => {
    if (poolMode === "all") return thoughts.map((t) => t.thought_id);
    return customPoolIds;
  }, [poolMode, thoughts, customPoolIds]);

  const [state, dispatch] = useReducer(
    thoughtSystemSimReducer,
    undefined,
    () => createInitialThoughtSimState(activePoolIds, thoughts)
  );

  // Keep reducer synced with live edits to question, thoughts, and pool selection.
  useEffect(() => {
    dispatch({
      type: "syncContext",
      question,
      thoughts,
      poolThoughtIds: activePoolIds,
    });
  }, [question, thoughts, activePoolIds]);

  // Live canvas spotlight synced to current_combo.
  useEffect(() => {
    if (state.currentCombo) {
      const path = normalizePath(state.currentCombo.dialoguePath);
      onSpotlightChange(state.currentCombo.id, path || null);
    } else {
      onSpotlightChange(null, null);
    }
  }, [state.currentCombo, onSpotlightChange]);

  // Clear spotlight on unmount so closing the benchmark cleans canvas rings.
  useEffect(() => {
    return () => {
      onSpotlightChange(null, null);
    };
  }, [onSpotlightChange]);

  const thoughtById = useMemo(() => {
    const map = new Map<string, ThoughtItem>();
    for (const t of thoughts) map.set(t.thought_id.trim().toLowerCase(), t);
    return map;
  }, [thoughts]);

  const leftThought = state.leftInputId
    ? thoughtById.get(state.leftInputId.trim().toLowerCase()) ?? null
    : null;
  const rightThought = state.rightInputId
    ? thoughtById.get(state.rightInputId.trim().toLowerCase()) ?? null
    : null;
  const hoveredThought = state.hoveredThoughtId
    ? thoughtById.get(state.hoveredThoughtId.trim().toLowerCase()) ?? null
    : null;

  const bubbleThoughts = useMemo(
    () => getAvailableBubbleThoughts(state, thoughts),
    [state, thoughts]
  );

  const matrixReport = useMemo(() => {
    if (!question) return null;
    return runPairCoverageMatrix(question, thoughts, state.poolThoughtIds, {
      tier2Mode: state.tier2Mode,
      knownDialoguePaths: normalizedKnownPaths,
    });
  }, [question, thoughts, state.poolThoughtIds, state.tier2Mode, normalizedKnownPaths]);

  const recipeById = useMemo(() => {
    const map = new Map<string, { label: string; summary: string }>();
    if (!question) return map;
    for (const r of question.combinations) {
      const a = r.slotA
        ? r.slotA.kind === "category"
          ? `#${r.slotA.value}`
          : r.slotA.value
        : "?";
      const b = r.slotB
        ? r.slotB.kind === "category"
          ? `#${r.slotB.value}`
          : r.slotB.value
        : "?";
      map.set(r.id, { label: `${a} + ${b}`, summary: r.reply_summary });
    }
    return map;
  }, [question]);

  const toggleCustomPoolId = (id: string) => {
    const key = id.trim().toLowerCase();
    setCustomPoolIds((prev) =>
      prev.some((x) => x.trim().toLowerCase() === key)
        ? prev.filter((x) => x.trim().toLowerCase() !== key)
        : [...prev, id]
    );
  };

  const handleChipDragStart = (e: React.DragEvent, thoughtId: string) => {
    e.stopPropagation();
    e.dataTransfer.setData(BENCH_CHIP_MIME, thoughtId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleSlotDrop = (e: React.DragEvent, slot: "left" | "right") => {
    const thoughtId = e.dataTransfer.getData(BENCH_CHIP_MIME);
    if (!thoughtId) return;
    e.preventDefault();
    e.stopPropagation();
    setDragSlot(null);
    dispatch({ type: "slotThought", thoughtId, slot, question, thoughts });
  };

  const matchedPath = state.currentCombo
    ? normalizePath(state.currentCombo.dialoguePath)
    : "";
  const matchedPathValid = Boolean(
    matchedPath && normalizedKnownPaths.has(matchedPath)
  );

  const toggleTier2Mode = (mode: Tier2SymmetryMode) => {
    dispatch({ type: "setTier2Mode", tier2Mode: mode, question, thoughts });
  };

  const bodyHeightClass = isMobile
    ? "min-h-0 flex-1"
    : tall
      ? "max-h-[420px] min-h-[290px]"
      : "max-h-[230px] min-h-[180px]";

  const simBody = (
    <section
      data-testid="mss-formula-benchmark"
      aria-label="Godot 1:1 Thought Connection Benchmark Simulator"
      className={`nodrag nowheel flex flex-col ${
        isMobile ? "min-h-0 flex-1 overflow-hidden" : "shrink-0 border-t"
      }`}
      style={{
        borderColor: "var(--mss-border)",
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* Header strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-surface-elevated)",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1 px-1.5 text-[11px] font-bold"
            style={{ color: "var(--mss-cta)" }}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Godot 1:1 Table Benchmark
          </span>
          <button
            type="button"
            data-testid="mss-bench-tab-table"
            onClick={() => setTab("table")}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
            style={
              tab === "table"
                ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                : { color: "var(--mss-ink-muted)" }
            }
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            Playable Table
          </button>
          <button
            type="button"
            data-testid="mss-bench-tab-matrix"
            onClick={() => setTab("matrix")}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
            style={
              tab === "matrix"
                ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                : { color: "var(--mss-ink-muted)" }
            }
          >
            <Grid3X3 className="h-3 w-3" aria-hidden="true" />
            Pair Matrix
            {matrixReport && (
              <span
                className="rounded-full px-1.5 py-0 text-[9px] font-bold"
                style={{
                  background:
                    tab === "matrix"
                      ? "rgba(255,255,255,0.22)"
                      : "var(--accent-soft)",
                  color: tab === "matrix" ? "var(--mss-cta-ink)" : "var(--mss-cta)",
                }}
              >
                {matrixReport.summary.matchedPercent}%
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          {/* T2 Symmetry debug toggle */}
          <div
            data-testid="mss-bench-t2-mode"
            className="inline-flex overflow-hidden rounded-md border"
            style={{ borderColor: "var(--mss-border)" }}
            title="Toggle Tier 2 matching symmetry to compare patched Godot vs unpatched ed162a0"
          >
            <button
              type="button"
              onClick={() => toggleTier2Mode("patched_symmetric")}
              className="px-2 py-0.5 font-semibold"
              style={
                state.tier2Mode === "patched_symmetric"
                  ? { background: "var(--accent-soft)", color: "var(--mss-cta)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              T2: Patched
            </button>
            <button
              type="button"
              onClick={() => toggleTier2Mode("legacy_left_id_right_tag")}
              className="border-l px-2 py-0.5 font-semibold"
              style={{
                borderColor: "var(--mss-border)",
                ...(state.tier2Mode === "legacy_left_id_right_tag"
                  ? {
                      background: "var(--mss-pill-condition-bg)",
                      color: "var(--mss-pill-condition-ink)",
                    }
                  : { color: "var(--mss-ink-muted)" }),
              }}
            >
              Legacy
            </button>
          </div>

          {/* Pool selector toggle */}
          <div
            data-testid="mss-bench-pool-mode"
            className="inline-flex overflow-hidden rounded-md border"
            style={{ borderColor: "var(--mss-border)" }}
            title="Simulate all catalog thoughts or a custom thoughts_to_show subset"
          >
            <button
              type="button"
              onClick={() => setPoolMode("all")}
              className="px-2 py-0.5 font-semibold"
              style={
                poolMode === "all"
                  ? { background: "var(--accent-soft)", color: "var(--mss-cta)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              All ({thoughts.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolMode("custom")}
              className="border-l px-2 py-0.5 font-semibold"
              style={{
                borderColor: "var(--mss-border)",
                ...(poolMode === "custom"
                  ? { background: "var(--accent-soft)", color: "var(--mss-cta)" }
                  : { color: "var(--mss-ink-muted)" }),
              }}
            >
              Custom Pool
            </button>
          </div>

          <button
            type="button"
            aria-label={tall ? "Compact benchmark panel" : "Expand benchmark panel"}
            title={tall ? "Compact height" : "Expand height"}
            onClick={() => setTall((v) => !v)}
            className="rounded p-1 hover:opacity-75"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            {tall ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            data-testid="mss-bench-close"
            aria-label="Close benchmark simulator"
            onClick={onClose}
            className="rounded p-1 hover:opacity-75"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Custom pool selector strip */}
      {poolMode === "custom" && (
        <div
          className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5 text-[10px]"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-canvas-bg)",
          }}
        >
          <span className="font-semibold" style={{ color: "var(--mss-ink-muted)" }}>
            thoughts_to_show:
          </span>
          {thoughts.map((t) => {
            const active = customPoolIds.some(
              (id) => id.trim().toLowerCase() === t.thought_id.trim().toLowerCase()
            );
            return (
              <label
                key={t.thought_id}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 font-medium"
                style={
                  active
                    ? {
                        borderColor: "var(--mss-cta)",
                        background: "var(--accent-soft)",
                        color: "var(--mss-cta)",
                      }
                    : {
                        borderColor: "var(--mss-border)",
                        color: "var(--mss-ink-muted)",
                      }
                }
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => toggleCustomPoolId(t.thought_id)}
                  className="h-3 w-3 accent-[var(--mss-cta)]"
                />
                {t.thought_name}
              </label>
            );
          })}
          <button
            type="button"
            onClick={() => setCustomPoolIds(thoughts.map((t) => t.thought_id))}
            className="ml-1 font-semibold underline"
            style={{ color: "var(--mss-cta)" }}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setCustomPoolIds([])}
            className="font-semibold underline"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            None
          </button>
        </div>
      )}

      {!question ? (
        <div
          className="flex h-32 items-center justify-center p-4 text-xs"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          Select or create a Question to launch the Godot 1:1 Table Benchmark.
        </div>
      ) : tab === "table" ? (
        /* TAB 1 — Playable Table + Execution Trace */
        <div
          className={`grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:overflow-hidden ${bodyHeightClass}`}
        >
          {/* Left column: table_view.tscn replica */}
          <div
            className="flex min-h-0 flex-col gap-2.5 overflow-y-auto border-b p-3 md:border-b-0 md:border-r"
            style={{ borderColor: "var(--mss-border)" }}
          >
            {/* Child prompt banner */}
            <div
              className="rounded-lg border px-3 py-1.5"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-surface-elevated)",
              }}
            >
              <div
                className="text-[9px] font-bold uppercase tracking-wider"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                question_text · {question.question_name || question.question_id}
              </div>
              <div className="text-xs font-medium">
                {question.question_text.trim() || "(No question prompt entered yet)"}
              </div>
            </div>

            {/* Mixing slots: Left + Swap + Right + Clear */}
            <div className="space-y-1">
              <div className="flex flex-wrap items-stretch gap-2">
                {(["left", "right"] as const).map((slot, idx) => {
                  const chip = slot === "left" ? leftThought : rightThought;
                  const isDragTarget = dragSlot === slot;
                  return (
                    <div key={slot} className="contents">
                      {idx === 1 && (
                        <button
                          type="button"
                          data-testid="mss-bench-swap"
                          onClick={() =>
                            dispatch({ type: "swapSlots", question, thoughts })
                          }
                          disabled={!leftThought && !rightThought}
                          title="Swap Left ↔ Right slots"
                          aria-label="Swap left and right slots"
                          className="inline-flex shrink-0 items-center justify-center rounded-lg border px-2 text-xs font-semibold disabled:opacity-40 hover:opacity-85"
                          style={{
                            borderColor: "var(--mss-border)",
                            background: "var(--mss-surface-elevated)",
                            color: "var(--mss-ink)",
                          }}
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <div
                        data-testid={`mss-bench-slot-${slot}`}
                        onDragOver={(e) => {
                          if (!Array.from(e.dataTransfer.types).includes(BENCH_CHIP_MIME)) {
                            return;
                          }
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = "move";
                          setDragSlot(slot);
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            setDragSlot(null);
                          }
                        }}
                        onDrop={(e) => handleSlotDrop(e, slot)}
                        onContextMenu={(e) => {
                          if (!chip) return;
                          e.preventDefault();
                          e.stopPropagation();
                          dispatch({ type: "returnSlot", slot });
                        }}
                        className="flex min-h-[52px] min-w-[120px] flex-1 flex-col justify-center rounded-xl border-2 border-dashed px-2.5 py-1.5 transition-all"
                        style={{
                          borderColor: isDragTarget
                            ? "var(--mss-cta)"
                            : chip
                              ? "var(--mss-cta)"
                              : "var(--mss-border)",
                          background: isDragTarget
                            ? "var(--accent-soft)"
                            : chip
                              ? "var(--accent-soft)"
                              : "var(--mss-canvas-bg)",
                        }}
                      >
                        <span
                          className="text-[9px] font-bold uppercase tracking-wider"
                          style={{ color: "var(--mss-ink-muted)" }}
                        >
                          {slot === "left" ? "left_input" : "right_input"}
                        </span>
                        {chip ? (
                          <div
                            draggable
                            role="button"
                            tabIndex={0}
                            onDragStart={(e) => handleChipDragStart(e, chip.thought_id)}
                            onClick={() => dispatch({ type: "returnSlot", slot })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                dispatch({ type: "returnSlot", slot });
                              }
                            }}
                            className="mt-0.5 flex min-h-[36px] md:min-h-0 cursor-pointer items-center justify-between gap-1.5"
                            title={`${chip.thought_id} · categories: [${chip.categories.join(", ")}] (tap or right-click to return)`}
                          >
                            <span className="truncate text-xs font-bold">
                              {chip.thought_name}
                            </span>
                            <button
                              type="button"
                              aria-label={`Return ${chip.thought_name} to bubble`}
                              onClick={(e) => {
                                e.stopPropagation();
                                dispatch({ type: "returnSlot", slot });
                              }}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded p-0.5 opacity-75 hover:opacity-100"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <span
                            className="mt-0.5 text-[11px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            Drop chip here
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                <button
                  type="button"
                  data-testid="mss-bench-clear"
                  onClick={() => dispatch({ type: "clearSlots" })}
                  disabled={!leftThought && !rightThought}
                  title="Return both chips to bubble"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium disabled:opacity-40 hover:opacity-85"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              </div>
              <div
                className="text-[10px]"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Drag or click chips to slot · Right-click slot to return
              </div>
            </div>

            {/* Dad's submission_preview_box + Submit actions */}
            <div
              data-testid="mss-bench-preview"
              className="rounded-xl border p-2.5 text-xs space-y-2"
              style={{
                borderColor: state.currentCombo
                  ? "#059669"
                  : state.inputsChecked
                    ? "#d97706"
                    : "var(--mss-border)",
                background: "var(--mss-canvas-bg)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-[9px] font-bold uppercase tracking-wider"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  submission_preview_box
                </span>
                {state.lastResult?.matchedCombo && state.lastResult.matchedTier && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onFocusRow?.(state.lastResult!.matchedCombo!.id)}
                      title="Focus winning Mix card on canvas"
                      className="mss-pill cursor-pointer px-2 py-0.5 text-[10px] font-bold hover:opacity-85"
                      style={tierBadgeStyle(state.lastResult.matchedTier)}
                    >
                      {state.lastResult.matchedTier} #
                      {(state.lastResult.matchedTierIndex ?? 0) + 1}
                    </button>
                    {state.lastResult.matchedViaSwappedTier2 && (
                      <span
                        className="mss-pill px-2 py-0.5 text-[10px] font-medium"
                        style={{
                          background: "var(--mss-pill-condition-bg)",
                          color: "var(--mss-pill-condition-ink)",
                        }}
                      >
                        Swapped T2
                      </span>
                    )}
                  </div>
                )}
              </div>

              {!state.inputsChecked ? (
                <p style={{ color: "var(--mss-ink-muted)" }}>
                  Slot two thoughts to preview Dad&apos;s reply.
                </p>
              ) : state.currentCombo ? (
                <div className="space-y-2">
                  {state.submissionPreviewText.trim() ? (
                    <p className="font-medium leading-snug">
                      {state.submissionPreviewText}
                    </p>
                  ) : (
                    <p
                      className="text-[11px] font-medium"
                      style={{ color: "var(--mss-pill-condition-ink)" }}
                    >
                      Matched recipe has empty reply_summary (renders blank in Godot).
                    </p>
                  )}

                  {matchedPathValid ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="mss-bench-play-branch"
                        onClick={() => {
                          if (onPlayDialogueBranch) {
                            onPlayDialogueBranch(matchedPath);
                          } else {
                            onOpenScript(matchedPath);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold hover:opacity-90"
                        style={{
                          background: "var(--mss-cta)",
                          color: "var(--mss-cta-ink)",
                        }}
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        Play Reply Branch
                      </button>
                      <button
                        type="button"
                        data-testid="mss-bench-open-whiteboard"
                        onClick={() => onOpenScript(matchedPath)}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold hover:opacity-85"
                        style={{
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-cta)",
                        }}
                      >
                        Open in Whiteboard ↗
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div
                      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px]"
                      style={{
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {matchedPath
                        ? `Missing .dialogue branch: ${matchedPath}`
                        : "Matched recipe has no valid .dialogue branch assigned"}
                    </div>
                  )}
                </div>
              ) : (
                <p
                  className="font-medium"
                  style={{ color: "var(--mss-pill-condition-ink)" }}
                >
                  No matching combination
                </p>
              )}
            </div>

            {/* ThoughtsBubble tray + Hover Telemetry */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-[9px] font-bold uppercase tracking-wider"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  ThoughtsBubble ({bubbleThoughts.length} available)
                </span>
                <code
                  data-testid="mss-bench-hover-telemetry"
                  className="rounded px-1.5 py-0.5 font-mono text-[9px]"
                  style={{
                    background: "var(--mss-surface-elevated)",
                    color: hoveredThought
                      ? "var(--mss-cta)"
                      : "var(--mss-ink-muted)",
                  }}
                >
                  {hoveredThought
                    ? `hovered_thought → id: "${hoveredThought.thought_id}" · categories: [${hoveredThought.categories.join(", ")}]`
                    : "hovered_thought → clear: true"}
                </code>
              </div>

              <div
                data-testid="mss-bench-bubble"
                className="flex flex-wrap gap-1.5 rounded-xl border p-2"
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-surface-elevated)",
                }}
              >
                {bubbleThoughts.length === 0 ? (
                  <span
                    className="text-[11px]"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    {thoughts.length === 0
                      ? "No thoughts in catalog yet — add words in the Words panel."
                      : "All pool thoughts are currently slotted on the table."}
                  </span>
                ) : (
                  bubbleThoughts.map((t) => (
                    <button
                      key={t.thought_id}
                      type="button"
                      draggable
                      data-testid="mss-bench-chip"
                      data-thought-id={t.thought_id}
                      onDragStart={(e) => handleChipDragStart(e, t.thought_id)}
                      onMouseEnter={() =>
                        dispatch({ type: "hoverThought", thoughtId: t.thought_id })
                      }
                      onMouseLeave={() =>
                        dispatch({ type: "hoverThought", thoughtId: null })
                      }
                      onFocus={() =>
                        dispatch({ type: "hoverThought", thoughtId: t.thought_id })
                      }
                      onBlur={() =>
                        dispatch({ type: "hoverThought", thoughtId: null })
                      }
                      onClick={() =>
                        dispatch({
                          type: "slotThought",
                          thoughtId: t.thought_id,
                          slot: "auto",
                          question,
                          thoughts,
                        })
                      }
                      title={`${t.thought_id} · [${t.categories.join(", ")}]`}
                      className="min-h-[44px] sm:min-h-[30px] cursor-grab rounded-full border px-3 sm:px-2.5 py-1 text-xs font-semibold shadow-sm transition-transform hover:-translate-y-0.5 active:cursor-grabbing"
                      style={{
                        borderColor: "var(--mss-border)",
                        background: "var(--mss-card-bg)",
                        color: "var(--mss-ink)",
                      }}
                    >
                      {t.thought_name}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right column: Godot Execution Trace */}
          <div
            data-testid="mss-bench-trace"
            className="flex min-h-0 flex-col overflow-hidden"
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[10px]"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-surface-elevated)",
              }}
            >
              <span className="font-bold uppercase tracking-wider">
                Execution Trace
              </span>
              <div className="flex items-center gap-1.5 font-mono">
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: state.inputsChecked
                      ? "var(--mss-pill-pos-bg)"
                      : "var(--mss-card-bg)",
                    color: state.inputsChecked
                      ? "var(--mss-pill-pos-ink)"
                      : "var(--mss-ink-muted)",
                  }}
                >
                  inputs_checked: {String(state.inputsChecked)}
                </span>
                <span
                  className="rounded px-1.5 py-0.5"
                  style={{
                    background: "var(--mss-card-bg)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  current_combo: {state.currentCombo ? state.currentCombo.id : "null"}
                </span>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1 text-[11px]">
              {!state.lastResult ? (
                <p
                  className="p-3 text-center text-[11px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Slot two thoughts to inspect every compiled{" "}
                  <code>QuestionReference</code> rule in array order.
                </p>
              ) : state.lastResult.trace.length === 0 ? (
                <p
                  className="p-3 text-center text-[11px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  No compiled recipes (draft rows are skipped just like{" "}
                  <code>_ref.tres</code>).
                </p>
              ) : (
                state.lastResult.trace.map((step) => {
                  const isShadowed = Boolean(
                    step.skippedAfterMatch && step.wouldHaveMatched
                  );
                  const isSkipped = Boolean(
                    step.skippedAfterMatch && !step.wouldHaveMatched
                  );
                  return (
                    <button
                      key={`${step.tier}-${step.index}-${step.rowId}`}
                      type="button"
                      onClick={() => onFocusRow?.(step.rowId)}
                      className="flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-opacity hover:opacity-90"
                      style={{
                        borderColor: step.passed
                          ? "#059669"
                          : isShadowed
                            ? "#d97706"
                            : "var(--mss-border)",
                        background: step.passed
                          ? "var(--mss-pill-pos-bg)"
                          : isShadowed
                            ? "var(--mss-pill-condition-bg)"
                            : "var(--mss-canvas-bg)",
                        color: step.passed
                          ? "var(--mss-pill-pos-ink)"
                          : isShadowed
                            ? "var(--mss-pill-condition-ink)"
                            : "var(--mss-ink-muted)",
                        opacity: isSkipped ? 0.65 : 1,
                      }}
                    >
                      {step.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : isShadowed ? (
                        <Slash className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : isSkipped ? (
                        <SkipForward className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
                          <span>
                            {step.tier} #{step.index + 1}
                          </span>
                          <span>
                            &quot;{step.a}&quot; + &quot;{step.b}&quot;
                          </span>
                          {step.passed && <span>MATCH</span>}
                          {isShadowed && <span>SHADOWED</span>}
                        </span>
                        <span className="block text-[10px] opacity-90">
                          {step.reason}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        /* TAB 2 — Pair Coverage Matrix */
        <div
          data-testid="mss-bench-matrix"
          className={`flex min-h-0 flex-col gap-2.5 overflow-y-auto p-3 ${bodyHeightClass}`}
        >
          {matrixReport && (
            <>
              {/* KPI summary strip */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                {[
                  ["Pairs", matrixReport.summary.totalPairs],
                  [
                    "Matched",
                    `${matrixReport.summary.matchedPairs} (${matrixReport.summary.matchedPercent}%)`,
                  ],
                  ["T1", matrixReport.summary.t1Count],
                  ["T2", matrixReport.summary.t2Count],
                  ["T3", matrixReport.summary.t3Count],
                  ["Unmatched", matrixReport.summary.unmatchedCount],
                  [
                    "No .dialogue",
                    matrixReport.summary.matchedWithoutDialogueCount +
                      matrixReport.summary.matchedWithMissingDialogueCount,
                  ],
                  ["Shadowed", matrixReport.summary.shadowedRecipeIds.length],
                ].map(([label, val]) => (
                  <span
                    key={String(label)}
                    className="rounded-lg border px-2 py-1 font-semibold"
                    style={{
                      borderColor: "var(--mss-border)",
                      background: "var(--mss-surface-elevated)",
                    }}
                  >
                    <span style={{ color: "var(--mss-ink-muted)" }}>{label}: </span>
                    <span className="font-mono">{val}</span>
                  </span>
                ))}
              </div>

              {matrixReport.poolThoughts.length < 2 ? (
                <p className="text-xs" style={{ color: "var(--mss-ink-muted)" }}>
                  Add at least 2 thoughts to the active pool to benchmark all
                  pairs.
                </p>
              ) : (
                <div className="touch-pan-x overflow-x-auto rounded-lg border" style={{ borderColor: "var(--mss-border)" }}>
                  <table className="border-collapse text-[10px]">
                    <thead>
                      <tr style={{ background: "var(--mss-surface-elevated)" }}>
                        <th
                          className="sticky left-0 z-10 border-b border-r px-2 py-1 text-left font-bold"
                          style={{
                            borderColor: "var(--mss-border)",
                            background: "var(--mss-surface-elevated)",
                          }}
                        >
                          Pair
                        </th>
                        {matrixReport.poolThoughts.map((col) => (
                          <th
                            key={col.thought_id}
                            title={col.thought_id}
                            className="min-w-[68px] border-b px-1.5 py-1 text-center font-semibold"
                            style={{ borderColor: "var(--mss-border)" }}
                          >
                            {col.thought_name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {matrixReport.poolThoughts.map((rowT, i) => (
                        <tr key={rowT.thought_id}>
                          <th
                            title={rowT.thought_id}
                            className="sticky left-0 z-10 border-b border-r px-2 py-1 text-left font-semibold"
                            style={{
                              borderColor: "var(--mss-border)",
                              background: "var(--mss-surface-elevated)",
                            }}
                          >
                            {rowT.thought_name}
                          </th>
                          {matrixReport.poolThoughts.map((colT, j) => {
                            if (j <= i) {
                              return (
                                <td
                                  key={colT.thought_id}
                                  className="border-b px-1.5 py-1 text-center opacity-25"
                                  style={{
                                    borderColor: "var(--mss-border)",
                                    background: "var(--mss-canvas-bg)",
                                  }}
                                >
                                  ·
                                </td>
                              );
                            }
                            const cell =
                              matrixReport.cellByPairKey[
                                buildPairKey(rowT.thought_id, colT.thought_id)
                              ];
                            if (!cell) return <td key={colT.thought_id} />;
                            const warnNoDlg =
                              cell.tier !== "none" &&
                              (!cell.hasDialogue || cell.hasMissingDialogue);
                            return (
                              <td
                                key={colT.thought_id}
                                className="border-b p-0.5 text-center"
                                style={{ borderColor: "var(--mss-border)" }}
                              >
                                <button
                                  type="button"
                                  data-testid="mss-bench-matrix-cell"
                                  title={`${cell.leftName} + ${cell.rightName} → ${
                                    cell.tier === "none"
                                      ? "No match"
                                      : `${cell.tier} #${(cell.tierIndex ?? 0) + 1}: ${cell.reply_summary || "(empty summary)"}${
                                          warnNoDlg ? " [No valid .dialogue]" : ""
                                        }`
                                  }`}
                                  onClick={() => {
                                    dispatch({
                                      type: "loadPair",
                                      leftId: cell.leftId,
                                      rightId: cell.rightId,
                                      question,
                                      thoughts,
                                    });
                                    setTab("table");
                                  }}
                                  className="relative flex w-full items-center justify-center gap-0.5 rounded px-1 py-1 font-mono font-bold hover:opacity-85"
                                  style={tierBadgeStyle(cell.tier)}
                                >
                                  {cell.tier === "none" ? "—" : cell.tier}
                                  {warnNoDlg && (
                                    <span
                                      aria-label="No valid .dialogue"
                                      className="inline-block h-1.5 w-1.5 rounded-full"
                                      style={{ background: "#d97706" }}
                                    />
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Shadowed & Unreachable Recipes */}
              {(matrixReport.summary.shadowedRecipeIds.length > 0 ||
                matrixReport.summary.unreachableRecipeIds.length > 0) && (
                <div className="space-y-1 text-[11px]">
                  <div
                    className="text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--mss-pill-condition-ink)" }}
                  >
                    Shadowed / Unreachable Recipes (active pool)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {matrixReport.summary.unreachableRecipeIds.map((rowId) => {
                      const shadowers = matrixReport.summary.shadowedByMap[rowId];
                      const meta = recipeById.get(rowId);
                      return (
                        <button
                          key={rowId}
                          type="button"
                          onClick={() => onFocusRow?.(rowId)}
                          className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] hover:opacity-85"
                          style={{
                            borderColor: shadowers ? "#d97706" : "var(--mss-border)",
                            background: shadowers
                              ? "var(--mss-pill-condition-bg)"
                              : "var(--mss-surface-elevated)",
                            color: shadowers
                              ? "var(--mss-pill-condition-ink)"
                              : "var(--mss-ink-muted)",
                          }}
                        >
                          <span className="font-mono font-bold">
                            {meta?.label ?? rowId}
                          </span>
                          <span>
                            {shadowers
                              ? `shadowed by ${shadowers
                                  .map((id) => recipeById.get(id)?.label ?? id)
                                  .join(", ")}`
                              : "unreachable in pool"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel="Godot 1:1 Table Benchmark"
        testId="mss-benchmark-sheet"
        dockBetweenChrome
        onClose={onClose}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {simBody}
        </div>
      </BottomSheet>
    );
  }

  return simBody;
}
