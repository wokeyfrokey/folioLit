/**
 * Custom `.foliomap` edge with deterministic parallel-curve separation,
 * inline label pill, wide touch-friendly hit target, and quick `×` cut button.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  EdgeLabelRenderer,
  getBezierPath,
  Position,
  type EdgeProps,
} from "@xyflow/react";
import { X } from "lucide-react";
import { useFolioMapActions } from "./MapActionsContext";

export interface MapEdgeData extends Record<string, unknown> {
  parallelOffset?: number;
  edgeLabel?: string;
  /** Loop-back edge (hub "Not done" → earlier beat): routed below the tracks. */
  isLoopBack?: boolean;
  /** Read-only `branch_links` projection from Thought Connections: never
   *  persisted, cuttable, or label-editable; clicking teleports to Thoughts. */
  projectedFromFormula?: boolean;
  /** Normalized `.dialogue` path keyed in `branch_links` (teleport target). */
  branchPath?: string;
  /** Live Story-Map `branch_links` row wire: render-only but CUTTABLE —
   *  cutting syncs `next_question_id` back to END in the sidecar. */
  projectedFromBranchLink?: boolean;
  branchLinkPath?: string;
}

/** Routes a loop-back edge down into the bottom return channel so it never
 *  cuts across combo outcome cards between its source and target. */
function buildLoopBackPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number
): { path: string; labelX: number; labelY: number } {
  // Endpoints stay exactly on the source/target handle anchors — every offset
  // lives in the intermediate control points so the wire never detaches from
  // its dot. The route exits right, sweeps on a below-the-tracks lane
  // (>= 96px clearance under the deepest card), and re-enters the target
  // handle horizontally from its outside, so it can never slice through a
  // node body even when the target sits in the same or a backward column.
  const drop = Math.max(sourceY, targetY) + 96;
  const c1x = sourceX + 80;
  const c2x = targetX - 80;
  const path = `M ${sourceX},${sourceY} C ${c1x},${drop} ${c2x},${drop} ${targetX},${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = (sourceY + targetY + 6 * drop) / 8;
  return { path, labelX, labelY };
}

function handleDir(pos: Position): number {
  return pos === Position.Left ? -1 : 1;
}

function buildOffsetBezier(
  sourceX: number,
  sourceY: number,
  sourcePosition: Position,
  targetX: number,
  targetY: number,
  targetPosition: Position,
  offset: number
): { path: string; labelX: number; labelY: number } {
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const ctrlDist = Math.max(48, Math.abs(dx) * 0.42);
  // Shift both control points by (4/3) * offset along the normal so P(0.5)
  // moves by exactly `offset` perpendicular to the chord.
  const shift = (4 / 3) * offset;
  const c1x = sourceX + handleDir(sourcePosition) * ctrlDist + nx * shift;
  const c1y = sourceY + ny * shift;
  const c2x = targetX + handleDir(targetPosition) * ctrlDist + nx * shift;
  const c2y = targetY + ny * shift;

  const labelX = (sourceX + 3 * c1x + 3 * c2x + targetX) / 8;
  const labelY = (sourceY + 3 * c1y + 3 * c2y + targetY) / 8;
  const path = `M ${sourceX},${sourceY} C ${c1x},${c1y} ${c2x},${c2y} ${targetX},${targetY}`;
  return { path, labelX, labelY };
}

export const MapEdge = React.memo(function MapEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  label,
  selected,
  data,
}: EdgeProps) {
  const { onCutEdge, onEditEdgeLabel, onOpenBranchLink, isCutMode } =
    useFolioMapActions();
  const [hovered, setHovered] = useState(false);
  const leaveTimer = useRef<number | null>(null);

  const clearLeaveTimer = useCallback(() => {
    if (leaveTimer.current !== null) {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  }, []);

  const handleEnter = useCallback(() => {
    clearLeaveTimer();
    setHovered(true);
  }, [clearLeaveTimer]);

  const handleLeave = useCallback(() => {
    clearLeaveTimer();
    leaveTimer.current = window.setTimeout(() => {
      setHovered(false);
      leaveTimer.current = null;
    }, 60);
  }, [clearLeaveTimer]);

  useEffect(() => () => clearLeaveTimer(), [clearLeaveTimer]);

  const edgeData = (data ?? {}) as MapEdgeData;
  const rawOffset =
    typeof edgeData.parallelOffset === "number" ? edgeData.parallelOffset : 0;
  const dirSign = source < target ? 1 : -1;
  const effectiveOffset = rawOffset * dirSign;

  const loopBack = edgeData.isLoopBack === true;
  const projected = edgeData.projectedFromFormula === true;
  const branchWire = edgeData.projectedFromBranchLink === true;
  const projectedLook = projected || branchWire;
  const geom = loopBack
    ? buildLoopBackPath(sourceX, sourceY, targetX, targetY)
    : effectiveOffset === 0
      ? (() => {
          const [path, labelX, labelY] = getBezierPath({
            sourceX,
            sourceY,
            sourcePosition,
            targetX,
            targetY,
            targetPosition,
          });
          return { path, labelX, labelY };
        })()
      : buildOffsetBezier(
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          effectiveOffset
        );

  const displayLabel =
    typeof label === "string"
      ? label
      : typeof edgeData.edgeLabel === "string"
        ? edgeData.edgeLabel
        : "";

  const showCutButton =
    !projected && Boolean(selected || hovered || isCutMode);
  const stroke = projectedLook
    ? hovered || selected
      ? "#047857"
      : "#059669"
    : isCutMode && hovered
      ? "#e11d48"
      : selected || hovered
        ? "var(--mss-cta)"
        : loopBack
          ? "var(--mss-warning, #d97706)"
          : "var(--mss-ink-muted)";
  const strokeWidth = projectedLook
    ? 1.6
    : selected || hovered
      ? 2.25
      : loopBack
        ? 1.8
        : 1.6;

  return (
    <>
      <g onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
        <path
          d={geom.path}
          fill="none"
          stroke="transparent"
          strokeWidth={22}
          strokeLinecap="round"
          className="react-flow__edge-interaction"
          style={{
            pointerEvents: "stroke",
            cursor: projected ? "pointer" : isCutMode ? "crosshair" : "pointer",
          }}
        />
        <path
          d={geom.path}
          fill="none"
          data-edge-id={id}
          data-loop-back={loopBack ? "true" : undefined}
          data-projected-edge={projected ? "true" : undefined}
          data-branch-wire={branchWire ? "true" : undefined}
          className="mss-map-edge-path react-flow__edge-path"
          style={{
            stroke,
            strokeWidth,
            strokeDasharray: projected
              ? "2 6"
              : branchWire
                ? "5 5"
                : isCutMode && hovered
                  ? "6 4"
                  : loopBack
                    ? "7 5"
                    : undefined,
            transition: "stroke 120ms ease, stroke-width 120ms ease",
          }}
        />
      </g>
      {(displayLabel || showCutButton) && (
        <EdgeLabelRenderer>
          <div
            onMouseEnter={handleEnter}
            onMouseLeave={handleLeave}
            className="nodrag nopan flex h-0 w-0 items-center justify-center gap-1"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${geom.labelX}px, ${geom.labelY}px)`,
              pointerEvents: "all",
              zIndex: selected || hovered ? 12 : isCutMode ? 10 : 2,
            }}
          >
            {displayLabel && (
              <span
                data-testid="mss-map-edge-label-pill"
                data-projected={projectedLook ? "true" : undefined}
                title={
                  projected
                    ? "Next Question from Thought Connections — click to edit"
                    : branchWire
                      ? "Live branch_links wire — cutting clears NEXT: back to END"
                      : undefined
                }
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (projectedLook) return;
                  onEditEdgeLabel(id, displayLabel);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (projectedLook) {
                    const path = edgeData.branchPath ?? edgeData.branchLinkPath;
                    if (path) onOpenBranchLink(path);
                    return;
                  }
                  if (isCutMode) {
                    onCutEdge(id);
                  }
                }}
                className="mss-pill shrink-0 cursor-pointer whitespace-nowrap border px-2 py-0.5 text-[11px] font-medium shadow-sm"
                style={{
                  borderColor: projectedLook
                    ? "#059669"
                    : selected
                      ? "var(--mss-cta)"
                      : "var(--mss-border)",
                  background: projectedLook
                    ? "color-mix(in srgb, #059669 10%, var(--mss-card-bg))"
                    : "var(--mss-card-bg)",
                  color: projectedLook ? "#047857" : "var(--mss-ink)",
                }}
              >
                {displayLabel}
              </span>
            )}
            {showCutButton && (
              <button
                type="button"
                data-testid="mss-map-edge-cut"
                aria-label="Cut connection"
                title="Cut connection (nodes stay intact)"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onCutEdge(id);
                }}
                className="mss-map-edge-cut-btn flex h-5 w-5 shrink-0 items-center justify-center rounded-full border shadow-sm transition-colors hover:border-[#e11d48] hover:bg-[#e11d48] hover:text-white"
                style={{
                  borderColor: isCutMode ? "#e11d48" : "var(--mss-border)",
                  background: isCutMode ? "#fff1f2" : "var(--mss-card-bg)",
                  color: isCutMode ? "#e11d48" : "var(--mss-ink-muted)",
                  cursor: "pointer",
                }}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
