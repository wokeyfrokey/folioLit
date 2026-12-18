/**
 * Drop magnet geometry for GameFunction pill drags.
 *
 * Between two stacked beat cards the only "real" drop targets are the wire
 * hit-path and the cards themselves, so a pill dropped in the empty gutter
 * does nothing. The magnet turns the whole neighbourhood of an insertion slot
 * into a forgiving hitbox: every card edge (before = top, after = bottom)
 * casts a magnetic band, and the single nearest band wins.
 *
 * Hysteresis: while the cursor sits near the boundary between two slots the
 * previously highlighted slot is kept unless another is meaningfully closer,
 * so the indicator never strobes between two candidates.
 *
 * Pure module — no DOM, unit-testable.
 */

export interface SlotCandidate {
  /** Canvas node id the slot inserts before/after. */
  nodeId: string;
  position: "before" | "after";
  /** Viewport-space slot line (top or bottom edge of the card). */
  slotY: number;
  left: number;
  right: number;
}

export interface MagnetOptions {
  /** Max perpendicular distance (px) from the slot LINE to still be pulled. */
  reach?: number;
  /** Max horizontal overhang past the card edges (px). */
  lateral?: number;
  /** A new slot must beat the held one by this many px to steal the hint. */
  hysteresis?: number;
}

const DEFAULTS: Required<MagnetOptions> = {
  reach: 96,
  lateral: 48,
  hysteresis: 32,
};

/**
 * Distance from a point to the slot's band: 0 inside the card's horizontal
 * span, otherwise the clamped overhang. Infinity → out of reach.
 */
export function slotDistance(
  slot: SlotCandidate,
  x: number,
  y: number,
  opts?: MagnetOptions
): number {
  const { reach, lateral } = { ...DEFAULTS, ...opts };
  const dy = Math.abs(y - slot.slotY);
  if (dy > reach) return Infinity;
  let dx = 0;
  if (x < slot.left) dx = slot.left - x;
  else if (x > slot.right) dx = x - slot.right;
  if (dx > lateral) return Infinity;
  // Perpendicular distance dominates: the reader aims at the GAP line, so a
  // point far past the card's side should lose to one directly under the gap.
  return dy + dx * 0.5;
}

/**
 * Picks the single nearest slot for (x, y), applying hysteresis against the
 * currently held hint. `held` only keeps priority while IT is also in reach.
 */
export function pickNearestSlot(
  candidates: readonly SlotCandidate[],
  x: number,
  y: number,
  held?: { nodeId: string; position: "before" | "after" } | null,
  opts?: MagnetOptions
): SlotCandidate | null {
  let best: SlotCandidate | null = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    const score = slotDistance(c, x, y, opts);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (!best) return null;
  const heldCandidate =
    held &&
    candidates.find(
      (c) => c.nodeId === held.nodeId && c.position === held.position
    );
  if (heldCandidate) {
    const { hysteresis } = { ...DEFAULTS, ...opts };
    const heldScore = slotDistance(heldCandidate, x, y, opts);
    if (heldScore !== Infinity && heldScore <= bestScore + hysteresis) {
      return heldCandidate;
    }
  }
  return best;
}
