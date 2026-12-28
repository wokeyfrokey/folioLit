import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useStore,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { m } from "motion/react";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import { useFunctionDragActive } from "../function-dock/function-drag-broadcast";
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
  const drop = targetY >= sourceY ? 1 : -1;
  // Stagger vertical spine per branchIndex so sibling wires never share a trunk.
  const base = sourceX + Math.min(80, Math.max(40, (targetX - sourceX) * 0.4));
  const x = Math.min(targetX - 14 - 8, Math.max(sourceX + 14 + 8, base + (branchIndex - 1) * 18));
  // Radii shrink to fit the shortest leg so bends stay round, never overshoot.
  const radius = Math.max(
    0,
    Math.min(14, Math.abs(x - sourceX) * 0.45, Math.abs(targetY - sourceY) * 0.45)
  );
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
  const down = targetY >= sourceY;
  const bendOut = channelX > sourceX ? 1 : -1;
  const bendIn = targetX > channelX ? 1 : -1;
  // Rounded corners that adapt to the shortest leg (refined, never rigid-clip).
  const radius = Math.max(
    0,
    Math.min(
      14,
      Math.abs(channelX - sourceX) * 0.45,
      Math.abs(targetY - sourceY) * 0.45,
      Math.abs(targetX - channelX) * 0.45
    )
  );
  return [
    `M ${sourceX},${sourceY}`,
    `L ${channelX - bendOut * radius},${sourceY}`,
    `Q ${channelX},${sourceY} ${channelX},${sourceY + (down ? radius : -radius)}`,
    `L ${channelX},${targetY - (down ? radius : -radius)}`,
    `Q ${channelX},${targetY} ${channelX + bendIn * radius},${targetY}`,
    `L ${targetX},${targetY}`,
  ].join(" ");
}

const FAN_OUT_CURVATURE = 0.45;

/**
 * The wire's floating label layer — the ONLY part of an edge that cares about
 * viewport zoom (pill fade-out threshold + counter-scaling). Subscribing to
 * the zoom slice HERE instead of in `TransitionEdge` itself means a pan/zoom
 * tick re-renders this tiny portal div rather than every edge's SVG path,
 * hit-target and drop plumbing (N edges × per-frame = the canvas interaction
 * bottleneck this replaces). `useStore(s => s.transform[2])` only wakes this
 * component when the zoom factor changes — a pure pan never re-renders it.
 */
const EdgePillLayer = React.memo(function EdgePillLayer({
  edgeId,
  source,
  data,
  labelX,
  labelY,
  lifted,
  isJump,
  pillBackground,
  pillInk,
  selected,
  hovered,
}: {
  edgeId: string;
  source: string;
  data?: TransitionEdgeData;
  labelX: number;
  labelY: number;
  lifted: boolean;
  isJump: boolean;
  pillBackground: string;
  pillInk: string;
  selected: boolean;
  hovered: boolean;
}) {
  const { mutations, disconnectWire, armedFunction, insertArmedFunction } =
    useWhiteboardActions();
  const zoom = useStore((s) => s.transform[2]);
  const showPill = Boolean(data?.pillKind) && zoom >= 0.45;
  const pillScale = Math.min(1.1, Math.max(0.65, zoom));
  if (
    !showPill &&
    !data?.canDisconnect &&
    !data?.canMergeDialogue &&
    !armedFunction
  )
    return null;
  return (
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
          // Hovered/selected edges (and their labels) rise above siblings.
          zIndex: armedFunction ? 20 : lifted ? 6 : isJump ? 3 : 1,
        }}
      >
        {armedFunction && (
          <m.button
            type="button"
            data-testid="mss-edge-insert-fn"
            aria-label={`Insert ${armedFunction.name} here`}
            title={`Tap to insert ${armedFunction.singleton}.${armedFunction.name}()`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              insertArmedFunction(
                data?.upperLastBeatUid ?? source,
                "after",
                { x: e.clientX, y: e.clientY },
                !data?.upperLastBeatUid
              );
            }}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="nodrag nopan mss-pill flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center gap-1 rounded-full border-2 px-2.5 text-xs font-bold shadow-lg"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
              borderColor: "var(--mss-card-bg)",
              boxShadow: "0 0 0 4px color-mix(in srgb, var(--mss-cta) 28%, transparent)",
            }}
          >
            + ƒ
          </m.button>
        )}
        {showPill && (
          <div
            data-testid="mss-edge-pill"
            data-pill-kind={data?.pillKind}
            style={{
              // Opaque surface: mix the kind tint onto the card colour so
              // the underlying wire can never bleed through the text.
              background: `color-mix(in srgb, ${pillBackground} 84%, var(--mss-card-bg))`,
              color: pillInk,
              borderColor: `color-mix(in srgb, ${pillInk} 38%, transparent)`,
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
              disconnectWire(edgeId);
            }}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className={`mss-pill flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold leading-none transition-all duration-150 ${
              selected || hovered
                ? "scale-100 opacity-100"
                : // Invisible ≠ clickable: without this, the 16px hitbox
                  // floats over whatever card sits behind the wire label
                  // and steals its clicks (EXTEND-01 regression class).
                  // Hovering the wire (path under the badge) or the label
                  // group reveals the button and re-arms pointer events.
                  "scale-90 opacity-0 pointer-events-none group-hover:pointer-events-auto group-hover:scale-100 group-hover:opacity-100"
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
  );
});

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
  const { requestFunctionDrop, connectingFrom } = useWhiteboardActions();
  const fnDrag = useFunctionDragActive();
  const [dragHover, setDragHover] = React.useState(false);
  // Plain pointer hover (no drag) lifts this wire + label above its siblings.
  const [hovered, setHovered] = React.useState(false);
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
        // Keep the pill clear of BOTH horizontal runs: at least ~28px away
        // from the source row and the target handle row, so it never crowds
        // the magenta target handle on short corridors.
        Math.abs(targetY - sourceY) >= 64
          ? Math.min(Math.max((sourceY + targetY) / 2, Math.min(sourceY, targetY) + 28), Math.max(sourceY, targetY) - 28)
          : (sourceY + targetY) / 2 - 28,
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

  const highlighted = Boolean(data?.isDropHighlighted) || dragHover;
  // Visual hierarchy: idle wires recede, jump wires get a distinct muted
  // portal tone, and hover/selection brings any wire forward crisply.
  const lifted = hovered || selected;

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
      {/*
        Invisible hit-target path. At rest it stays a normal 24px wire target;
        while a GAME FUNCTIONS pill is mid-drag it balloons to a forgiving
        56px magnetic band and OWNS the drag events (stopPropagation), so the
        canvas never double-arms a competing slot hint under the same cursor.
      */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={fnDrag ? 56 : 24}
        className="react-flow__edge-interaction"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/mss-function")) {
            e.preventDefault();
            e.stopPropagation();
            setDragHover(true);
          }
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          setDragHover(false);
        }}
        onDrop={(e) => {
          const fnJson = e.dataTransfer.getData("application/mss-function");
          setDragHover(false);
          if (fnJson) {
            e.preventDefault();
            e.stopPropagation();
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
        markerEnd="url(#mss-edge-arrow)"
        data-testid={dragHover ? "mss-edge-drop-glow" : undefined}
        className={`mss-edge-visual ${bleeding ? "mss-wire-bleed" : ""} ${
          selected || highlighted || bleeding ? "mss-edge-active" : ""
        }`.trim()}
        style={{
          stroke: bleeding
            ? "var(--mss-cta)"
            : highlighted
              ? "#0D9488"
              : selected || hovered
                ? isJump
                  ? "var(--mss-pill-portal-ink)"
                  : "var(--accent)"
                : isJump
                  ? // Muted portal blue: traceable without hovering, still calm.
                    "color-mix(in srgb, var(--mss-pill-portal-ink) 55%, var(--mss-border))"
                  : // Primary flow: a touch more ink than the raw hairline border.
                    "color-mix(in srgb, var(--mss-border) 68%, var(--mss-ink))",
          strokeWidth: bleeding || highlighted ? 3 : selected || hovered ? 2.5 : 2,
          strokeDasharray: isJump ? "8 6" : undefined,
          filter: dragHover
            ? "drop-shadow(0 0 6px #0D9488)"
            : bleeding
              ? "drop-shadow(0 0 5px var(--mss-cta))"
              : hovered || selected
                ? isJump
                  ? "drop-shadow(0 0 4px color-mix(in srgb, var(--mss-pill-portal-ink) 60%, transparent))"
                  : undefined
                : undefined,
        }}
      />
      <EdgePillLayer
        edgeId={id}
        source={source}
        data={data}
        labelX={labelX}
        labelY={labelY}
        lifted={Boolean(lifted)}
        isJump={isJump}
        pillBackground={pillBackground}
        pillInk={pillInk}
        selected={Boolean(selected)}
        hovered={hovered}
      />
    </>
  );
});

export const studioEdgeTypes = {
  transition: TransitionEdge,
} as const;
