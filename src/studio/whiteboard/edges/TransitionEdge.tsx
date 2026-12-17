import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useViewport,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { m } from "motion/react";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import { SPRING_TACTILE, TAP_DETENT } from "../../ui/motion-tokens";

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
  /**
   * This wire visualises an actual jump/terminal link (portal, option or
   * branch target, `=> END`), so it offers the hover `×` disconnect badge.
   * Plain sequence beards never do — they are pure layout adjacency.
   */
  canDisconnect?: boolean;
  /**
   * The fork/beat handle this wire leaves from (`option-1`, `branch-0`, …).
   * EdgeProps hides `sourceHandle`, so the canvas mirrors it here for the
   * drag-bleed highlight and disconnect translation.
   */
  sourceHandle?: string | null;
  /** True when this sequential edge connects two adjacent DialogueLineNode cards in the same parent body. */
  canMergeDialogue?: boolean;
  upperLastBeatUid?: string;
  lowerFirstBeatUid?: string;
}

export type StudioEdge = Edge<TransitionEdgeData>;

/**
 * Cross-branch / convergence wire: a plain bezier between the two handles cuts
 * straight behind the cards sitting between the lanes. Instead the wire bows
 * OUT of the source socket first, runs its vertical leg inside the empty gutter
 * beside its own lane, and only then turns into the target — so the route stays
 * traceable end to end.
 */
function parseBranchIndex(handle?: string | null): number {
  if (!handle) return 0;
  const match = /(\d+)$/.exec(handle);
  return match ? Number(match[1]) : 0;
}

/**
 * Evaluates a point at parameter `t` in [0, 1] on React Flow's horizontal
 * cubic Bezier curve (`Position.Right` -> `Position.Left`) for a given curvature.
 */
function cubicBezierPointAt(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  curvature: number,
  t: number
): [number, number] {
  const dx = Math.abs(targetX - sourceX);
  const controlOffset = curvature * dx;
  const c1x = sourceX + controlOffset;
  const c2x = targetX - controlOffset;
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const x =
    mt2 * mt * sourceX +
    3 * mt2 * t * c1x +
    3 * mt * t2 * c2x +
    t2 * t * targetX;
  const y =
    mt2 * mt * sourceY +
    3 * mt2 * t * sourceY +
    3 * mt * t2 * targetY +
    t2 * t * targetY;
  return [x, y];
}

function convergencePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  branchIndex = 0
): string {
  const radius = 14;
  const drop = targetY >= sourceY ? 1 : -1;
  // Stagger vertical spine per branchIndex so sibling wires never share a trunk.
  const base = sourceX + Math.min(80, Math.max(40, (targetX - sourceX) * 0.4));
  const x = Math.min(targetX - radius - 8, Math.max(sourceX + radius + 8, base + (branchIndex - 1) * 18));
  return [
    `M ${sourceX},${sourceY}`,
    `L ${x - (x > sourceX ? radius : -radius)},${sourceY}`,
    `Q ${x},${sourceY} ${x},${sourceY + drop * radius}`,
    `L ${x},${targetY - drop * radius}`,
    `Q ${x},${targetY} ${x - radius},${targetY}`,
    `L ${targetX},${targetY}`,
  ].join(" ");
}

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

const FAN_OUT_CURVATURE = 0.45;

export const TransitionEdge = React.memo(function TransitionEdge({
  id,
  source,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<StudioEdge>) {
  const { mutations, requestFunctionDrop, disconnectWire, connectingFrom } =
    useWhiteboardActions();
  const { zoom } = useViewport();
  const [dragHover, setDragHover] = React.useState(false);
  // Blender bleed: while a wire is dragged out of THIS socket, every wire it
  // already owns lights up in the accent colour, marking the slot that is
  // about to be re-pointed (or taken over) on drop.
  const bleeding =
    connectingFrom !== null &&
    connectingFrom.nodeId === source &&
    (connectingFrom.handleId ?? null) === (data?.sourceHandle ?? null);
  const channelX = data?.channelX;
  const useCorridor = Boolean(data?.isLongJump) && channelX !== undefined;
  const isJump = data?.pillKind === "JUMP";
  const isBranch =
    data?.pillKind === "IF" ||
    data?.pillKind === "ELIF" ||
    data?.pillKind === "ELSE" ||
    data?.pillKind === "WEIGHT";
  const isFanOut = isBranch || data?.pillKind === "CHOICE";
  const branchIndex = parseBranchIndex(data?.sourceHandle);

  const [edgePath, rawLabelX, rawLabelY] = useCorridor
    ? [
        corridorPath(sourceX, sourceY, targetX, targetY, channelX as number),
        channelX as number,
        (sourceY + targetY) / 2,
      ]
    : data?.isConvergence
      ? [
          convergencePath(sourceX, sourceY, targetX, targetY, branchIndex),
          (sourceX + targetX) / 2,
          (sourceY + targetY) / 2,
        ]
      : getBezierPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          curvature: isFanOut ? FAN_OUT_CURVATURE : 0.25,
        });

  // Anchor choice/branch pills directly on their own Bezier curve, staggered
  // between even/odd branches so sibling labels never crowd each other.
  const [labelX, labelY] =
    !useCorridor && !data?.isConvergence && isFanOut && targetX > sourceX + 70
      ? cubicBezierPointAt(
          sourceX,
          sourceY,
          targetX,
          targetY,
          FAN_OUT_CURVATURE,
          branchIndex % 2 === 0 ? 0.36 : 0.5
        )
      : [rawLabelX, rawLabelY];

  const showPill = Boolean(data?.pillKind) && zoom >= 0.45;
  const pillScale = Math.min(1.1, Math.max(0.65, zoom));
  const highlighted = Boolean(data?.isDropHighlighted) || dragHover;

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
        className={`${bleeding ? "mss-wire-bleed" : ""} ${
          selected || highlighted || bleeding ? "mss-edge-active" : ""
        }`.trim() || undefined}
        style={{
          stroke: bleeding
            ? "var(--mss-cta)"
            : highlighted
              ? "#0D9488"
              : selected
                ? "var(--accent)"
                : "var(--mss-border)",
          strokeWidth: bleeding || highlighted || selected ? 3 : 2,
          strokeDasharray: isJump ? "7 5" : undefined,
          filter: dragHover
            ? "drop-shadow(0 0 6px #0D9488)"
            : bleeding
              ? "drop-shadow(0 0 5px var(--mss-cta))"
              : undefined,
        }}
      />
      {(showPill || data?.canDisconnect || data?.canMergeDialogue) && (
        <EdgeLabelRenderer>
          {/*
            The wrapper is deliberately ZERO-sized: pill and badge lay out
            centered on the wire's label point but never grow the parent rect,
            so wide labels can't "overlap" cards in the canvas-geometry audits
            (ui-usability UX-02 measures `.react-flow__edgelabel-renderer > div`).
          */}
          <div
            className="group relative flex h-0 w-0 items-center justify-center gap-1"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px) scale(${pillScale})`,
              pointerEvents: "all",
            }}
          >
            {showPill && (
              <div
                data-testid="mss-edge-pill"
                data-pill-kind={data?.pillKind}
                style={{
                  background: pillBackground,
                  color: pillInk,
                  borderColor: "color-mix(in srgb, var(--mss-border) 85%, transparent)",
                  // Fork badges must fit inside the lane gutter they float in, so the
                  // canvas never shows a wire label sitting on top of a beat card.
                  maxWidth: isJump ? 150 : 96,
                }}
                className="mss-pill shrink-0 truncate border px-2 py-0.5 text-[10px] font-semibold shadow-sm"
              >
                {data?.pillText || data?.pillKind}
              </div>
            )}
            {data?.canMergeDialogue &&
              data.upperLastBeatUid &&
              data.lowerFirstBeatUid && (
                <m.button
                  type="button"
                  aria-label="Merge adjacent dialogue cards"
                  title="Merge these two sequential dialogue cards into one"
                  data-testid="mss-merge-cards"
                  onClick={(e) => {
                    e.stopPropagation();
                    mutations.mergeDialogueCards(
                      data.upperLastBeatUid!,
                      data.lowerFirstBeatUid!
                    );
                  }}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill shrink-0 whitespace-nowrap border px-2 py-0.5 text-[10px] font-semibold shadow-sm hover:opacity-100"
                  style={{
                    borderColor: "var(--mss-border)",
                    background: "var(--mss-card-bg)",
                    color: "var(--mss-ink)",
                  }}
                >
                  ⇅ Merge Cards
                </m.button>
              )}
            {data?.canDisconnect && (
              <m.button
                type="button"
                aria-label="Remove wire link"
                title="Remove this jump link (all dialogue stays intact)"
                data-testid="mss-edge-disconnect"
                onClick={(e) => {
                  e.stopPropagation();
                  disconnectWire(id);
                }}
                whileTap={TAP_DETENT}
                transition={SPRING_TACTILE}
                className={`mss-pill flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold leading-none transition-all duration-150 ${
                  selected
                    ? "scale-100 opacity-100"
                    : "scale-90 opacity-0 group-hover:scale-100 group-hover:opacity-100"
                }`}
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-card-bg)",
                  color: "var(--mss-danger, #E11D48)",
                }}
              >
                ×
              </m.button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const studioEdgeTypes = {
  transition: TransitionEdge,
} as const;
