import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useViewport,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";

export type TransitionPillKind =
  | "CHOICE"
  | "IF"
  | "ELIF"
  | "ELSE"
  | "DO"
  | "WEIGHT";

export interface TransitionEdgeData extends Record<string, unknown> {
  pillKind?: TransitionPillKind;
  pillText?: string;
  isDropHighlighted?: boolean;
}

export type StudioEdge = Edge<TransitionEdgeData>;

export const TransitionEdge = React.memo(function TransitionEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<StudioEdge>) {
  const { zoom } = useViewport();
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const showPill = Boolean(data?.pillKind) && zoom >= 0.45;
  const pillScale = Math.min(1.1, Math.max(0.65, zoom));

  return (
    <>
      {/* 24px-wide invisible hit-target path for wire drag-and-drop */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        className="react-flow__edge-interaction"
      />
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: data?.isDropHighlighted ? "#0D9488" : "var(--mss-border)",
          strokeWidth: data?.isDropHighlighted ? 3 : 2,
        }}
      />
      {showPill && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px) scale(${pillScale})`,
              pointerEvents: "all",
              background: "var(--mss-pill-choice-bg)",
              color: "var(--mss-pill-choice-ink)",
            }}
            className="mss-pill px-2 py-0.5 text-[10px] font-semibold shadow-sm"
          >
            {data?.pillText || data?.pillKind}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const studioEdgeTypes = {
  transition: TransitionEdge,
} as const;
