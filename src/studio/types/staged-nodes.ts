import type { BeatNode } from "@core/ast/narrative-ast";

/**
 * In-memory workbench card for detached or duplicated beats.
 *
 * Never emitted into `.dialogue`, never committed to GitHub, never counted
 * in `editedCount`, and never listed in `TableOfContentsPanel`.
 */
export interface StagedNode {
  id: string;
  position: { x: number; y: number };
  beats: BeatNode[];
  sourceLabel?: string;
}

export const STAGED_NODE_PREFIX = "staged_";

export function isStagedNodeId(nodeId: string): boolean {
  return nodeId.startsWith(STAGED_NODE_PREFIX);
}
