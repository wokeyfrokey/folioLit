import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useViewport,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { useWhiteboardActions } from "../WhiteboardActionsContext";

export type TransitionPillKind =
  | "CHOICE"
  | "IF"
  | "ELIF"
  | "ELSE"
  | "DO"
  | "WEIGHT"
  | "JUMP";

export interface TransitionEdgeData extends Record<string, unknown> {
  pillKind?: TransitionPillKind;
  pillText?: string;
  isDropHighlighted?: boolean;
  isConvergence?: boolean;
  /**
   * Cross-section `=> target` wire: routed as an orthogonal corridor through the
   * dedicated channel column (`channelX`) instead of a diagonal bezier that cuts
   * across every card sitting between the two sections.
   */
  isLongJump?: boolean;
  channelX?: number;
}

export type StudioEdge = Edge<TransitionEdgeData>;

/**
 * Right-angle route for a long jump: out of the source, down the section's
 * reserved channel column, then into the target header's left handle.
 */
function corridorPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  channelX: number
): string {
  const radius = 14;
  const down = targetY >= sourceY;
  const bendOut = channelX > sourceX ? radius : -radius;
  const bendIn = targetX > channelX ? radius : -radius;
  return [
    `M ${sourceX},${sourceY}`,
    `L ${channelX - bendOut},${sourceY}`,
    `Q ${channelX},${sourceY} ${channelX},${sourceY + (down ? radius : -radius)}`,
    `L ${channelX},${targetY - (down ? radius : -radius)}`,
    `Q ${channelX},${targetY} ${channelX + bendIn},${targetY}`,
    `L ${targetX},${targetY}`,
  ].join(" ");
}

export const TransitionEdge = React.memo(function TransitionEdge({
  id,
  source,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<StudioEdge>) {
  const { requestFunctionDrop } = useWhiteboardActions();
  const { zoom } = useViewport();
  const [dragHover, setDragHover] = React.useState(false);
  const channelX = data?.channelX;
  const useCorridor = Boolean(data?.isLongJump) && channelX !== undefined;
  const [edgePath, labelX, labelY] = useCorridor
    ? [
        corridorPath(sourceX, sourceY, targetX, targetY, channelX as number),
        channelX as number,
        (sourceY + targetY) / 2,
      ]
    : getBezierPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
      });

  const showPill = Boolean(data?.pillKind) && zoom >= 0.45;
  const pillScale = Math.min(1.1, Math.max(0.65, zoom));
  const highlighted = Boolean(data?.isDropHighlighted) || dragHover;
  const isJump = data?.pillKind === "JUMP";
  const isBranch =
    data?.pillKind === "IF" ||
    data?.pillKind === "ELIF" ||
    data?.pillKind === "ELSE" ||
    data?.pillKind === "WEIGHT";

  const pillBackground = isJump
    ? "var(--mss-pill-portal-bg)"
    : isBranch
      ? "var(--mss-pill-condition-bg)"
      : data?.pillKind === "DO"
        ? "var(--mss-pill-pos-bg)"
        : "var(--mss-pill-choice-bg)";
  const pillInk = isJump
    ? "var(--mss-pill-portal-ink)"
    : isBranch
      ? "var(--mss-pill-condition-ink)"
      : data?.pillKind === "DO"
        ? "var(--mss-pill-pos-ink)"
        : "var(--mss-pill-choice-ink)";

  return (
    <>
      {/* 24px-wide invisible hit-target path for wire drag-and-drop */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        className="react-flow__edge-interaction"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/mss-function")) {
            e.preventDefault();
            setDragHover(true);
          }
        }}
        onDragLeave={() => setDragHover(false)}
        onDrop={(e) => {
          const fnJson = e.dataTransfer.getData("application/mss-function");
          setDragHover(false);
          if (fnJson) {
            e.preventDefault();
            requestFunctionDrop(source, fnJson, {
              x: e.clientX,
              y: e.clientY,
            });
          }
        }}
      />
      <BaseEdge
        id={id}
        path={edgePath}
        data-testid={dragHover ? "mss-edge-drop-glow" : undefined}
        style={{
          stroke: highlighted ? "#0D9488" : "var(--mss-border)",
          strokeWidth: highlighted ? 3 : 2,
          strokeDasharray: isJump ? "7 5" : undefined,
          filter: dragHover ? "drop-shadow(0 0 6px #0D9488)" : undefined,
        }}
      />
      {showPill && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px) scale(${pillScale})`,
              pointerEvents: "all",
              background: pillBackground,
              color: pillInk,
              // Fork badges must fit inside the lane gutter they float in, so the
              // canvas never shows a wire label sitting on top of a beat card.
              maxWidth: isJump ? 150 : 96,
            }}
            className="mss-pill truncate px-2 py-0.5 text-[10px] font-semibold shadow-sm"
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
