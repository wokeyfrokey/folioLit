/**
 * Pure live-node resolution for Table of Contents / teleport camera moves.
 *
 * The TOC is projected from the AST (`buildTableOfContents`) and those node
 * ids must never be paired with `canvas-graph.ts` coordinates — those are only
 * the initial deterministic layout. Sugiyama Auto-Arrange, manual drags and
 * natural card height changes all live in React Flow's node store, so every
 * jump resolves the target's *current* position and measured size at call time.
 */

export interface LiveNavigationNode {
  id: string;
  position: { x: number; y: number };
  width?: number | null;
  height?: number | null;
  measured?: { width?: number | null; height?: number | null };
  data?: unknown;
}

export interface LiveNavigationInternalNode {
  measured?: { width?: number; height?: number };
  internals?: {
    positionAbsolute?: { x: number; y: number };
  };
}

export interface LiveNavigationLookup {
  getNode(id: string): LiveNavigationNode | undefined;
  getNodes(): readonly LiveNavigationNode[];
  getInternalNode(id: string): LiveNavigationInternalNode | undefined;
}

export interface ResolvedLiveNodeCenter {
  /** The live canvas card id (may differ from an inner row beat uid). */
  nodeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DialogueNodeDataShape {
  beatUid?: string;
  lastBeatUid?: string;
  beats?: readonly { uid: string }[];
}

/** True when a canvas card renders the given beat/line uid (incl. inner rows). */
function nodeContainsBeat(node: LiveNavigationNode, beatUid: string): boolean {
  if (node.id === beatUid) {
    return true;
  }
  const data = node.data as DialogueNodeDataShape | undefined;
  if (!data) {
    return false;
  }
  return (
    data.beatUid === beatUid ||
    data.lastBeatUid === beatUid ||
    Boolean(data.beats?.some((row) => row.uid === beatUid))
  );
}

/**
 * Resolve the live center of a canvas card from React Flow's current nodes.
 * Returns `null` when the node is not rendered yet (e.g. its section is still
 * collapsed and expanding on this click).
 */
export function resolveLiveNodeCenter(
  lookup: LiveNavigationLookup,
  targetId: string
): ResolvedLiveNodeCenter | null {
  const userNode =
    lookup.getNode(targetId) ??
    lookup.getNodes().find((node) => nodeContainsBeat(node, targetId));
  if (!userNode) {
    return null;
  }
  const internal = lookup.getInternalNode(userNode.id);
  const position =
    internal?.internals?.positionAbsolute ?? userNode.position;
  const measured = internal?.measured ?? userNode.measured;
  const width = measured?.width ?? userNode.width ?? 0;
  const height = measured?.height ?? userNode.height ?? 0;
  return {
    nodeId: userNode.id,
    x: position.x + width / 2,
    y: position.y + height / 2,
    width,
    height,
  };
}
