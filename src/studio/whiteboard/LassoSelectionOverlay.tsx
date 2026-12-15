import type { Point2D } from "./lasso-geometry";

export interface LassoSelectionOverlayProps {
  points: readonly Point2D[];
}

/**
 * Lightweight, pointer-transparent SVG overlay rendering the active freehand
 * lasso polygon in viewport coordinates while dragging in Lasso Select mode.
 */
export function LassoSelectionOverlay({ points }: LassoSelectionOverlayProps) {
  if (points.length < 2) {
    return null;
  }

  const pointsAttr = points.map((p) => `${p.x},${p.y}`).join(" ");

  return (
    <svg
      data-testid="mss-lasso-overlay"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible"
    >
      <polygon
        points={pointsAttr}
        fill="var(--mss-cta)"
        fillOpacity={0.14}
        stroke="var(--mss-cta)"
        strokeWidth={2}
        strokeDasharray="6 4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
