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
}

export type StudioNode = Node<StudioNodeData>;
