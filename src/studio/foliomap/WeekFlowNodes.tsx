/**
 * Week Flow Map node cards (planning-only `.foliomap` projections):
 *
 *  - `MilestoneNode`  — structural anchor + cyclic-safe gate rollup badge
 *  - `HubNode`        — condition/loop hub (outgoing edges are loop-backs)
 *  - `QuestionBeatNode` — live projection of a `thought_formulas` Question
 *  - `ComboOutcomeNode` — live projection of one scored combo row
 *
 * All node data is plain projection data computed by FolioMapCanvas; handler
 * identities arrive through FolioMapActions context (never through RF `data`)
 * so the memoized cards never invalidate on parent re-renders.
 */
import React, { useEffect } from "react";
import {
  type NodeProps,
  Position,
  useUpdateNodeInternals,
} from "@xyflow/react";
import { MapSocketHandle } from "./MapSocketHandle";
import { useFolioMapActions } from "./MapActionsContext";
import {
  resolveMilestoneAnchorKind,
  WEEK_FLOW_ANCHOR_META,
  WEEK_FLOW_QUESTION_ICON,
  type WeekFlowAnchorKind,
} from "./weekFlowMeta";

export type WeekFlowChild = "gab" | "jas" | null;

export interface MilestoneNodeData extends Record<string, unknown> {
  label: string;
  gate?: "gab" | "jas" | "week";
  anchorKind?: WeekFlowAnchorKind;
  gabMin?: number;
  gabMax?: number;
  jasMin?: number;
  jasMax?: number;
  incomplete?: boolean;
  issueCount?: number;
}

export interface HubNodeData extends Record<string, unknown> {
  label: string;
  anchorKind?: WeekFlowAnchorKind;
}

export interface QuestionBeatRowData {
  rowId: string;
  label: string;
  slotAKind?: "thought" | "category";
  slotALabel?: string;
  slotBKind?: "thought" | "category";
  slotBLabel?: string;
  tier: string;
  tokenDelta: number | null;
  child: WeekFlowChild;
  dialoguePath: string;
  replySummary: string;
  /** True when a dialogue path is assigned but no live `.dialogue` file exists. */
  dialogueMissing: boolean;
  /** Read-only `branch_links` projection (week_flow only): next Question name,
   *  `"END"` when unlinked, or `"missing"` for a deleted target Question. */
  nextQuestionState?: "linked" | "end" | "missing";
  nextQuestionLabel?: string;
}

export interface QuestionBeatNodeData extends Record<string, unknown> {
  nodeId: string;
  questionId: string;
  exists: boolean;
  questionName: string;
  /** e.g. `"Gab 1"` — deterministic per-map track label. */
  trackLabel: string | null;
  child: WeekFlowChild;
  speaker: string | null;
  collapsed: boolean;
  rowCount: number;
  rows: QuestionBeatRowData[];
  min: number | null;
  max: number | null;
  unscoredCount: number;
}

export interface ComboOutcomeNodeData extends Record<string, unknown> {
  questionId: string;
  rowId: string;
  questionExists: boolean;
  rowExists: boolean;
  label: string;
  tier: string;
  tokenDelta: number | null;
  child: WeekFlowChild;
  dialoguePath: string;
  unscored: boolean;
}

function fmtSigned(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

function childLabel(child: WeekFlowChild): string {
  return child === "gab" ? "Gab" : child === "jas" ? "Jas" : "No child ID";
}

function childColor(child: WeekFlowChild): string {
  return child === "gab" ? "#059669" : child === "jas" ? "#0284c7" : "#d97706";
}

export function describeComboToken(
  delta: number | null | undefined,
  child: WeekFlowChild
): { label: string; kind: "pos" | "neg" | "zero" | "unscored" } {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return { label: "Unscored", kind: "unscored" };
  }
  if (delta === 0) return { label: "0", kind: "zero" };
  return {
    label: `${child === "gab" ? "Gab" : child === "jas" ? "Jas" : "No child"} ${fmtSigned(delta)}`,
    kind: delta > 0 ? "pos" : "neg",
  };
}

function tokenStyle(kind: "pos" | "neg" | "zero" | "unscored") {
  if (kind === "pos") {
    return {
      background: "var(--mss-pill-pos-bg, #ecfdf5)",
      color: "var(--mss-pill-pos-ink, #047857)",
    };
  }
  if (kind === "neg") {
    return {
      background: "var(--mss-pill-neg-bg, #fff1f2)",
      color: "var(--mss-pill-neg-ink, #be123c)",
    };
  }
  if (kind === "zero") {
    return {
      background: "var(--mss-surface-elevated, rgba(127,127,127,0.12))",
      color: "var(--mss-ink-muted)",
    };
  }
  return {
    background: "transparent",
    color: "var(--mss-ink-muted)",
    border: "1px dashed var(--mss-border)",
  };
}

function MissingBadge({ text }: { text: string }) {
  return (
    <span
      data-testid="mss-map-missing-badge"
      className="shrink-0 rounded px-1 py-0.5 text-[9px] font-bold"
      style={{
        background: "color-mix(in srgb, var(--mss-warning, #d97706) 18%, transparent)",
        color: "var(--mss-warning, #d97706)",
      }}
    >
      {text}
    </span>
  );
}

function ComboSlotPill({
  kind,
  label,
}: {
  kind: "thought" | "category";
  label: string;
}) {
  const isCategory = kind === "category";
  const text = isCategory && !label.startsWith("#") ? `#${label}` : label;
  return (
    <span
      data-slot-kind={kind}
      className="min-w-0 max-w-[116px] truncate rounded px-1.5 py-0.5 text-[10px] font-semibold leading-tight"
      style={{
        borderWidth: 1,
        borderStyle: isCategory ? "dashed" : "solid",
        borderColor: "var(--mss-border)",
        background: isCategory
          ? "transparent"
          : "var(--mss-surface-elevated, rgba(127,127,127,0.12))",
        color: "var(--mss-ink)",
      }}
      title={text}
    >
      {text}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Milestone (structural anchor + gate rollup)
// ---------------------------------------------------------------------------

export const MilestoneNode = React.memo(function MilestoneNode({
  data,
  selected,
}: NodeProps) {
  const d = data as unknown as MilestoneNodeData;
  const gate = d.gate;
  const isGate = gate === "gab" || gate === "jas" || gate === "week";
  const tilde = d.incomplete ? "~" : "";
  let rollupLine = "";
  if (isGate) {
    if (gate === "week") {
      rollupLine = `Gab ${tilde}${fmtSigned(d.gabMin ?? 0)} to ${fmtSigned(
        d.gabMax ?? 0
      )} · Jas ${tilde}${fmtSigned(d.jasMin ?? 0)} to ${fmtSigned(
        d.jasMax ?? 0
      )}`;
    } else if (gate === "gab") {
      rollupLine = `Gab ${tilde}${fmtSigned(d.gabMin ?? 0)} to ${fmtSigned(
        d.gabMax ?? 0
      )}`;
    } else {
      rollupLine = `Jas ${tilde}${fmtSigned(d.jasMin ?? 0)} to ${fmtSigned(
        d.jasMax ?? 0
      )}`;
    }
  }
  const anchorKind =
    d.anchorKind ?? resolveMilestoneAnchorKind({ gate, label: d.label });
  const anchorMeta = WEEK_FLOW_ANCHOR_META[anchorKind];
  const AnchorIcon = anchorMeta.icon;
  const accent = anchorMeta.accent;
  return (
    <div
      data-testid="mss-map-milestone-node"
      data-gate={gate ?? ""}
      data-anchor-kind={anchorKind}
      data-incomplete={d.incomplete ? "true" : "false"}
      className="relative w-[220px] text-xs"
      title={d.label}
    >
      <MapSocketHandle id="left" type="target" position={Position.Left} />
      <MapSocketHandle id="bottom" type="source" position={Position.Bottom} />
      <MapSocketHandle id="top" type="source" position={Position.Top} />
      {/* Uniform card anatomy: 12px radius, 1.5px border, 10px/14px padding,
          one subtle shadow. The gate hue reads as a 3px inner accent bar
          inside an overflow-hidden surface — never a thick border-left, which
          pinches a crescent bulge at the rounded corners. */}
      <div
        className="relative overflow-hidden rounded-xl px-3.5 py-2.5"
        style={{
          border: selected
            ? "1.5px solid var(--mss-cta)"
            : "1.5px solid var(--mss-border)",
          boxShadow: selected
            ? "0 0 0 2px color-mix(in srgb, var(--mss-cta) 28%, transparent)"
            : "0 1px 3px rgba(15, 23, 42, 0.08)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-[3px]"
          style={{ background: accent }}
        />
        <div className="flex items-center gap-1.5">
          <AnchorIcon
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: accent }}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate font-bold">{d.label}</span>
          {isGate && d.incomplete && (
            <span
              data-testid="mss-map-gate-incomplete"
              title={`Incomplete gate: ${d.issueCount ?? 0} issue${
                (d.issueCount ?? 0) === 1 ? "" : "s"
              } upstream (unscored rows / missing question / unmapped speaker)`}
              className="shrink-0 rounded px-1 py-0.5 text-[9px] font-bold"
              style={{
                background:
                  "color-mix(in srgb, var(--mss-warning, #d97706) 18%, transparent)",
                color: "var(--mss-warning, #d97706)",
              }}
            >
              chk
            </span>
          )}
        </div>
        {isGate && (
          <div
            data-testid="mss-map-gate-rollup"
            data-gate={gate}
            data-incomplete={d.incomplete ? "true" : "false"}
            className="mt-1 truncate rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            style={{
              background: "var(--mss-surface-elevated, rgba(127,127,127,0.10))",
              color: "var(--mss-ink-muted)",
            }}
          >
            {rollupLine}
          </div>
        )}
      </div>
      <MapSocketHandle id="right" type="source" position={Position.Right} />
    </div>
  );
});

// ---------------------------------------------------------------------------
// Hub (condition / loop-back anchor)
// ---------------------------------------------------------------------------

export const HubNode = React.memo(function HubNode({ data, selected }: NodeProps) {
  const d = data as unknown as HubNodeData;
  const anchorKind = d.anchorKind ?? "not_done";
  const anchorMeta = WEEK_FLOW_ANCHOR_META[anchorKind];
  const AnchorIcon = anchorMeta.icon;
  return (
    <div
      data-testid="mss-map-hub-node"
      data-anchor-kind={anchorKind}
      className="relative w-[180px] text-xs"
      title={`${d.label} — outgoing edges are loop-backs`}
    >
      <MapSocketHandle id="left" type="target" position={Position.Left} />
      <MapSocketHandle id="top" type="target" position={Position.Top} />
      <MapSocketHandle id="bottom" type="target" position={Position.Bottom} />
      {/* Same 12px rounded anatomy as the milestone cards (dashed border keeps
          the "condition hub" semantics); the old pill capsule no longer
          mismatches the rectangular gate cards beside it. */}
      <div
        className="rounded-xl px-3.5 py-2.5"
        style={{
          border: selected
            ? "1.5px solid var(--mss-cta)"
            : "1.5px dashed var(--mss-border)",
          boxShadow: selected
            ? "0 0 0 2px color-mix(in srgb, var(--mss-cta) 28%, transparent)"
            : "0 1px 3px rgba(15, 23, 42, 0.08)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <AnchorIcon
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: anchorMeta.accent }}
            aria-hidden="true"
          />
        <span className="min-w-0 flex-1 truncate font-semibold">{d.label}</span>
        </div>
      </div>
      <MapSocketHandle id="right" type="source" position={Position.Right} />
    </div>
  );
});

// ---------------------------------------------------------------------------
// Question beat (live question projection)
// ---------------------------------------------------------------------------

export const QuestionBeatNode = React.memo(function QuestionBeatNode({
  id,
  data,
  selected,
}: NodeProps) {
  const {
    onOpenQuestion,
    onOpenScript,
    onToggleBeatCollapse,
    onOpenBranchLink,
    isCutMode,
  } = useFolioMapActions();
  const d = data as unknown as QuestionBeatNodeData;
  const nodeId = d.nodeId || id;
  const updateNodeInternals = useUpdateNodeInternals();
  const rowSignature = d.rows.map((r) => r.rowId).join("|");

  // Per-row handles + collapse change the card's handle geometry; tell React
  // Flow to re-measure immediately and after layout settles so existing edges
  // stay anchored to their row circles across live edits and view remounts.
  useEffect(() => {
    updateNodeInternals(nodeId);
    const raf = window.requestAnimationFrame(() => {
      updateNodeInternals(nodeId);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [nodeId, rowSignature, d.collapsed, d.exists, updateNodeInternals]);

  const rangeText =
    d.min === null || d.max === null
      ? "unscored"
      : `${d.unscoredCount > 0 ? "~" : ""}${fmtSigned(d.min)} to ${fmtSigned(
          d.max
        )}`;
  const title = d.trackLabel
    ? `${d.trackLabel}: ${d.questionName}`
    : d.questionName;
  const summary = `${d.rowCount} combo${d.rowCount === 1 ? "" : "s"} · ${rangeText}`;
  const open = () => {
    if (d.exists && !isCutMode) onOpenQuestion(d.questionId);
  };
  return (
    <div
      data-testid="mss-map-question-beat"
      data-question-id={d.questionId}
      data-collapsed={d.collapsed ? "true" : "false"}
      data-child={d.child ?? "none"}
      data-row-count={d.rowCount}
      className="relative w-[360px] max-w-[85vw] rounded-xl border text-xs shadow-sm"
      style={{
        borderColor: d.exists
          ? selected
            ? "var(--mss-cta)"
            : childColor(d.child)
          : "var(--mss-warning, #d97706)",
        boxShadow: selected
          ? "0 0 0 2px color-mix(in srgb, var(--mss-cta) 28%, transparent)"
          : undefined,
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
        opacity: d.exists ? 1 : 0.8,
      }}
    >
      <MapSocketHandle id="in" type="target" position={Position.Left} />
      <MapSocketHandle id="out" type="source" position={Position.Right} />

      {/* Question-level header: title, speaker/child, range, collapse + teleport */}
      <div
        data-testid="mss-map-question-row-header"
        className="flex items-start gap-2 px-3 py-2"
        title={d.exists ? title : `Missing question: ${d.questionId}`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          open();
        }}
      >
        <WEEK_FLOW_QUESTION_ICON
          className="mt-0.5 h-3.5 w-3.5 shrink-0"
          style={{ color: "var(--mss-ink-muted)" }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="min-w-0 flex-1 truncate text-xs font-bold"
              style={{ color: d.exists ? "var(--mss-ink)" : "var(--mss-warning, #d97706)" }}
            >
              {title}
            </span>
            {!d.exists && <MissingBadge text="missing question" />}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {d.speaker && (
              <span
                data-testid="mss-map-beat-speaker"
                className="shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold"
                style={{
                  borderColor: childColor(d.child),
                  color: childColor(d.child),
                }}
              >
                {d.speaker}
              </span>
            )}
            <span
              data-testid="mss-map-beat-child"
              className="mss-pill shrink-0 border px-1.5 py-0.5 text-[9px] font-semibold"
              style={{
                borderColor: childColor(d.child),
                color: childColor(d.child),
              }}
            >
              {childLabel(d.child)}
            </span>
            <span
              data-testid="mss-map-beat-summary"
              className="min-w-0 truncate font-mono text-[10px] font-semibold"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              {summary}
            </span>
          </div>
        </div>
        {d.exists && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="mss-map-beat-collapse"
              aria-label={
                d.collapsed
                  ? "Expand combination rows"
                  : "Collapse combination rows"
              }
              aria-expanded={!d.collapsed}
              title={
                d.collapsed
                  ? "Expand combination rows"
                  : "Collapse combination rows"
              }
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleBeatCollapse(nodeId);
              }}
              className="nodrag nopan mss-pill shrink-0 border px-2 py-0.5 text-[10px] font-semibold"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink-muted)",
              }}
            >
              {d.collapsed ? "Expand ▸" : "Collapse ▾"}
            </button>
            <button
              type="button"
              data-testid="mss-map-beat-open"
              aria-label={`Open question ${d.questionName} in Thought Connections`}
              title="Open in Thought Connections"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                open();
              }}
              className="nodrag nopan mss-pill shrink-0 border px-2 py-0.5 text-[10px] font-semibold transition-opacity"
              style={{
                borderColor: "var(--mss-cta)",
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
              }}
            >
              ↗
            </button>
          </div>
        )}
      </div>

      {/* Stacked combination cells: no internal scrollbar, grows naturally. */}
      {!d.collapsed && d.exists && (
        <div
          data-testid="mss-map-question-rows"
          className="border-t"
          style={{ borderColor: "var(--mss-border)" }}
        >
          {d.rows.length === 0 ? (
            <p
              data-testid="mss-map-question-rows-empty"
              className="px-3 py-2.5 text-[10px]"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              No thought combinations yet — click ↗ to author in Thoughts
            </p>
          ) : (
            d.rows.map((row) => {
              const badge = describeComboToken(row.tokenDelta, row.child);
              const fileName =
                row.dialoguePath.split("/").pop() || row.dialoguePath;
              const hasPath = row.dialoguePath !== "";
              const canTeleport =
                hasPath && !row.dialogueMissing && !isCutMode;
              const openScript = () => {
                if (canTeleport) onOpenScript(row.dialoguePath);
              };
              const hasStructuredSlots = Boolean(
                row.slotAKind &&
                  row.slotALabel &&
                  row.slotBKind &&
                  row.slotBLabel
              );
              return (
                <div
                  key={row.rowId}
                  data-testid="mss-map-question-row"
                  data-row-id={row.rowId}
                  className="relative flex min-h-[48px] flex-col justify-center gap-0.5 border-b px-3 py-1.5 pr-5 last:border-b-0"
                  style={{ borderColor: "var(--mss-border)" }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    openScript();
                  }}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      data-testid="mss-map-question-row-combo"
                      className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-[11px] font-medium"
                      title={row.label}
                    >
                      {hasStructuredSlots ? (
                        <>
                          <ComboSlotPill
                            kind={row.slotAKind!}
                            label={row.slotALabel!}
                          />
                          <span
                            aria-hidden
                            className="shrink-0 text-[10px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            +
                          </span>
                          <ComboSlotPill
                            kind={row.slotBKind!}
                            label={row.slotBLabel!}
                          />
                        </>
                      ) : (
                        <span className="truncate">{row.label}</span>
                      )}
                    </span>
                    {/^T[123]$/.test(row.tier) && (
                      <span
                        className="shrink-0 rounded px-1 py-0.5 text-[9px] font-bold"
                        style={{
                          background:
                            "var(--mss-surface-elevated, rgba(127,127,127,0.12))",
                          color: "var(--mss-ink-muted)",
                        }}
                      >
                        {row.tier}
                      </span>
                    )}
                    <span
                      data-testid="mss-map-question-row-token"
                      data-token-kind={badge.kind}
                      className="mss-pill shrink-0 px-1.5 py-0.5 text-[10px] font-bold"
                      style={tokenStyle(badge.kind)}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5 text-[10px]">
                    <span
                      data-testid="mss-map-question-row-reply"
                      className="min-w-0 flex-1 truncate"
                      style={{ color: "var(--mss-ink-muted)" }}
                      title={row.replySummary || undefined}
                    >
                      {row.replySummary || "No reply summary yet"}
                    </span>
                    {hasPath ? (
                      row.dialogueMissing ? (
                        <span
                          data-testid="mss-map-question-row-dialogue"
                          data-state="missing"
                          title={`Missing dialogue file: ${row.dialoguePath}`}
                          className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold"
                          style={{
                            background: "var(--mss-pill-neg-bg, #fff1f2)",
                            color: "var(--mss-pill-neg-ink, #be123c)",
                          }}
                        >
                          Missing · {fileName}
                        </span>
                      ) : (
                        <button
                          type="button"
                          data-testid="mss-map-question-row-dialogue"
                          data-state="linked"
                          title={`Open ${row.dialoguePath} in Script view`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            openScript();
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            openScript();
                          }}
                          className="nodrag nopan inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-[9px] font-semibold"
                          style={{
                            borderColor: "var(--mss-cta)",
                            background: "var(--accent-soft)",
                            color: "var(--mss-cta)",
                          }}
                        >
                          <span className="max-w-[110px] truncate">
                            {fileName}
                          </span>
                          ↗
                        </button>
                      )
                    ) : (
                      <span
                        data-testid="mss-map-question-row-dialogue"
                        data-state="unassigned"
                        className="shrink-0 rounded border border-dashed px-1.5 py-0.5 text-[9px]"
                        style={{
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink-muted)",
                        }}
                      >
                        Unassigned
                      </span>
                    )}
                    {hasPath && row.nextQuestionState && (
                      <button
                        type="button"
                        data-testid="mss-map-question-row-next"
                        data-next-state={row.nextQuestionState}
                        title={
                          row.nextQuestionState === "linked"
                            ? `Next question: ${row.nextQuestionLabel} — edit in Thought Connections`
                            : row.nextQuestionState === "missing"
                              ? "Next Question points to a deleted question — fix in Thought Connections"
                              : "No next question (END) — set in Thought Connections"
                        }
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isCutMode) onOpenBranchLink(row.dialoguePath);
                        }}
                        className="nodrag nopan inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-[9px] font-semibold"
                        style={
                          row.nextQuestionState === "missing"
                            ? {
                                borderColor: "#e11d48",
                                background: "var(--mss-pill-neg-bg, #fff1f2)",
                                color: "var(--mss-pill-neg-ink, #be123c)",
                              }
                            : row.nextQuestionState === "linked"
                              ? {
                                  borderColor: "#059669",
                                  background:
                                    "color-mix(in srgb, #059669 12%, transparent)",
                                  color: "#059669",
                                }
                              : {
                                  borderColor: "var(--mss-border)",
                                  borderStyle: "dashed",
                                  color: "var(--mss-ink-muted)",
                                }
                        }
                      >
                        <span className="max-w-[92px] truncate">
                          →{" "}
                          {row.nextQuestionState === "linked"
                            ? row.nextQuestionLabel
                            : row.nextQuestionState === "missing"
                              ? "missing"
                              : "END"}
                        </span>
                      </button>
                    )}
                  </div>
                  <MapSocketHandle
                    id={`row:${row.rowId}`}
                    type="source"
                    position={Position.Right}
                  />
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Combo outcome (live combo-row projection)
// ---------------------------------------------------------------------------

export const ComboOutcomeNode = React.memo(function ComboOutcomeNode({
  data,
  selected,
}: NodeProps) {
  const { onOpenQuestion, onOpenScript, isCutMode } = useFolioMapActions();
  const d = data as unknown as ComboOutcomeNodeData;
  const badge = describeComboToken(d.tokenDelta, d.child);
  const open = () => {
    if (isCutMode) return;
    if (!d.questionExists) return;
    if (d.rowExists && d.dialoguePath) onOpenScript(d.dialoguePath);
    else onOpenQuestion(d.questionId);
  };
  return (
    <div
      data-testid="mss-map-combo-outcome"
      data-question-id={d.questionId}
      data-row-id={d.rowId}
      className="w-[260px] rounded-xl border px-3 py-1.5 text-xs shadow-sm"
      style={{
        borderColor:
          d.questionExists && d.rowExists
            ? selected
              ? "var(--mss-cta)"
              : "var(--mss-border)"
            : "var(--mss-warning, #d97706)",
        boxShadow: selected
          ? "0 0 0 2px color-mix(in srgb, var(--mss-cta) 28%, transparent)"
          : undefined,
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
        opacity: d.questionExists && d.rowExists ? 1 : 0.8,
      }}
      title={
        d.rowExists && d.questionExists
          ? `${d.label}${d.dialoguePath ? ` → ${d.dialoguePath}` : " (no dialogue path yet)"}`
          : !d.questionExists
            ? `Missing question: ${d.questionId}`
            : `Missing combo row: ${d.rowId}`
      }
      onDoubleClick={(e) => {
        e.stopPropagation();
        open();
      }}
    >
      <MapSocketHandle id="left" type="target" position={Position.Left} />
      <MapSocketHandle id="right" type="source" position={Position.Right} />
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate font-medium">
          {d.rowExists ? d.label : `${d.rowId} (removed)`}
        </span>
        {!d.questionExists ? (
          <MissingBadge text="missing question" />
        ) : !d.rowExists ? (
          <MissingBadge text="missing row" />
        ) : (
          <>
            {/^T[123]$/.test(d.tier) && (
              <span
                className="shrink-0 rounded px-1 py-0.5 text-[9px] font-bold"
                style={{
                  background: "var(--mss-surface-elevated, rgba(127,127,127,0.12))",
                  color: "var(--mss-ink-muted)",
                }}
              >
                {d.tier}
              </span>
            )}
            <span
              data-testid="mss-map-combo-token"
              data-token-kind={badge.kind}
              className="mss-pill shrink-0 px-1.5 py-0.5 text-[10px] font-bold"
              style={tokenStyle(badge.kind)}
            >
              {badge.label}
            </span>
            <button
              type="button"
              data-testid="mss-map-combo-open"
              aria-label={`Open ${d.label}`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                open();
              }}
              className="nodrag nopan mss-pill shrink-0 border px-2 py-0.5 text-[10px] font-semibold"
              style={{
                borderColor: "var(--mss-cta)",
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
              }}
            >
              Open ↗
            </button>
          </>
        )}
      </div>
    </div>
  );
});
