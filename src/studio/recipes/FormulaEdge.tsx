/**
 * Custom edge component for Thought Connections:
 * - `guide` edges connect `QuestionAnchorNode` tier sockets → `ThoughtMixNode`
 * - `reply` edges connect `ThoughtMixNode` → `DialogueBranchNode` with a
 *   wide 22px hit target, spotlight highlighting, and quick `×` cut button.
 */
import React, { useState } from "react";
import {
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from "@xyflow/react";
import { X } from "lucide-react";
import { useFormulaActions } from "./FormulaActionsContext";

export interface FormulaEdgeData extends Record<string, unknown> {
  edgeKind: "guide" | "reply";
  rowId: string;
  tier?: "T1" | "T2" | "T3" | "draft";
  isSpotlight?: boolean;
}

const TIER_STROKE: Record<string, string> = {
  T1: "#059669",
  T2: "#0284c7",
  T3: "#7c3aed",
  draft: "var(--mss-ink-muted)",
};

export const FormulaEdge = React.memo(function FormulaEdge({
  id,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  selected,
  data,
}: EdgeProps) {
  const { isCutMode, onCutReplyEdge } = useFormulaActions();
  const [hovered, setHovered] = useState(false);

  const edgeData = (data ?? { edgeKind: "guide", rowId: "" }) as FormulaEdgeData;
  const isReply = edgeData.edgeKind === "reply";
  const isSpotlight = Boolean(edgeData.isSpotlight);

  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const stroke = isReply
    ? isCutMode && hovered
      ? "#e11d48"
      : isSpotlight || selected || hovered
        ? "var(--mss-cta)"
        : "var(--mss-ink-muted)"
    : TIER_STROKE[edgeData.tier ?? "draft"] ?? "var(--mss-ink-muted)";

  const strokeWidth = isReply
    ? isSpotlight
      ? 3
      : selected || hovered
        ? 2.25
        : 1.75
    : 1.25;

  const opacity = isReply ? 1 : 0.42;

  return (
    <>
      <g
        onMouseEnter={() => isReply && setHovered(true)}
        onMouseLeave={() => isReply && setHovered(false)}
      >
        {isReply && (
          <path
            d={path}
            fill="none"
            stroke="transparent"
            strokeWidth={22}
            strokeLinecap="round"
            className="react-flow__edge-interaction"
            style={{
              pointerEvents: "stroke",
              cursor: isCutMode ? "crosshair" : "pointer",
            }}
          />
        )}
        <path
          d={path}
          fill="none"
          data-edge-id={id}
          data-row-id={isReply ? edgeData.rowId : undefined}
          className={
            isReply
              ? "mss-formula-reply-edge react-flow__edge-path"
              : "react-flow__edge-path"
          }
          style={{
            stroke,
            strokeWidth,
            opacity,
            strokeDasharray: !isReply
              ? "4 4"
              : isCutMode && hovered
                ? "6 4"
                : undefined,
            transition: "stroke 120ms ease, stroke-width 120ms ease",
          }}
        />
      </g>

      {isReply && (selected || hovered || isCutMode) && (
        <EdgeLabelRenderer>
          <div
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="nodrag nopan flex h-0 w-0 items-center justify-center"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
              zIndex: 12,
            }}
          >
            <button
              type="button"
              data-testid="mss-formula-edge-cut"
              aria-label="Cut reply wire"
              title="Disconnect reply .dialogue (nodes stay intact)"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onCutReplyEdge(edgeData.rowId);
              }}
              className="mss-map-edge-cut-btn flex h-5 w-5 items-center justify-center rounded-full border shadow-sm transition-colors hover:border-[#e11d48] hover:bg-[#e11d48] hover:text-white"
              style={{
                borderColor: isCutMode ? "#e11d48" : "var(--mss-border)",
                background: isCutMode ? "#fff1f2" : "var(--mss-card-bg)",
                color: isCutMode ? "#e11d48" : "var(--mss-ink-muted)",
              }}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
