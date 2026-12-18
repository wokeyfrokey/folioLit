/**
 * Shared display payload for whiteboard cards.
 *
 * After the actions moved to `WhiteboardActionsContext`, this is exactly what
 * React Flow carries per node: serializable view data (never callbacks), so a
 * handler identity change can no longer churn every node object.
 */
import type { Node } from "@xyflow/react";
import type { StagedNode } from "@studio/types/staged-nodes";
import type { CanvasNodeData } from "../canvas-graph";

export interface StudioNodeData extends CanvasNodeData {
  /** TOC focus flashes the target card for a moment. */
  isHighlighted?: boolean;
  /** Ephemeral workbench card payload (never in CST). */
  stagedNode?: StagedNode;
  /** Sticky-note tint key (persisted to the `.folionote` sidecar). */
  stickyColor?: string;
}

/**
 * Shared sticky-note palette: `STICKY_PALETTE_ORDER` drives the click-to-cycle
 * action, `STICKY_NOTE_TINTS` supplies the render styling. Keys are what gets
 * stored in `.folionote` JSON (`color`), so they must stay stable.
 */
/** Palette keys stored in `.folionote` JSON `color` — keep these stable. */
export type StickyTintKey = "yellow" | "green" | "blue" | "pink" | "purple";

export const STICKY_NOTE_TINTS: Record<
  StickyTintKey,
  { bg: string; border: string; ink: string }
> = {
  yellow: { bg: "#FEF9C3", border: "#FDE047", ink: "#422006" },
  green: { bg: "#DCFCE7", border: "#86EFAC", ink: "#14532D" },
  blue: { bg: "#DBEAFE", border: "#93C5FD", ink: "#1E3A8A" },
  pink: { bg: "#FCE7F3", border: "#F9A8D4", ink: "#831843" },
  purple: { bg: "#F3E8FF", border: "#D8B4FE", ink: "#581C87" },
};

export const STICKY_PALETTE_ORDER: StickyTintKey[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

/** Safe lookup for externally-authored color keys (unknown → yellow). */
export function stickyTint(key: string | undefined): StickyTintKey {
  return key && key in STICKY_NOTE_TINTS ? (key as StickyTintKey) : "yellow";
}

export type StudioNode = Node<StudioNodeData>;
