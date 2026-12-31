/**
 * Anchored, non-disruptive local reflow for the dialogue whiteboard.
 *
 * Full Sugiyama Auto-Arrange stays a manual action. Structural edits (inline
 * insert, card split, delete, wire cut) instead run this pure, cheap pass:
 * upstream cards and unrelated branches keep their exact coordinates, only the
 * affected downstream chain moves just enough to stay clear, and every graph
 * walk uses a visited set so `=>` loops (cycles back to the anchor) terminate.
 *
 * No React, no DOM, no camera calls — plain boxes and edges in, positions out.
 */

export const LOCAL_FLOW_GAP_X = 48;
export const LOCAL_FLOW_GAP_Y = 24;

export interface LocalReflowNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LocalReflowEdge {
  source: string;
  target: string;
}

export interface LocalReflowPoint {
  x: number;
  y: number;
}

/**
 * A removed node's pre-delete linear neighbours (`A -> N -> B`), used to
 * gently pull `B` and its downstream subgraph left after `N` disappears.
 */
export interface RemovedLocalLink {
  removedNodeId: string;
  predecessorId: string | null;
  successorId: string | null;
}

export type LocalReflowOperation =
  | {
      kind: "insert";
      /** Newly added node ids to place inline after their predecessor. */
      insertedNodeIds?: readonly string[];
      /** Alternative to `insertedNodeIds`: ids present before the edit. */
      previousNodeIds?: readonly string[];
      /** Preferred upstream anchor when a node has several predecessors. */
      anchorNodeId?: string | null;
    }
  | {
      kind: "delete";
      removedLinks: readonly RemovedLocalLink[];
    }
  | {
      kind: "cut";
      /** Endpoints of the severed wire; only touched if they overlap. */
      affectedNodeIds?: readonly string[];
    }
  | {
      kind: "overlap";
      /** Nodes allowed to move while resolving local overlaps. */
      affectedNodeIds?: readonly string[];
    };

export interface LocalReflowOptions {
  gapX?: number;
  gapY?: number;
  /** Nodes that must never move (nor be traversed through during shifts). */
  pinnedNodeIds?: readonly string[];
}

export interface LocalReflowResult {
  /** Final coordinates for every input node (unchanged nodes included). */
  positions: Record<string, LocalReflowPoint>;
  /** Nodes whose coordinates changed relative to the input. */
  movedNodeIds: string[];
  /** Inserted nodes explicitly positioned inline. */
  placedNodeIds: string[];
}

function overlaps(a: LocalReflowNode, b: LocalReflowNode): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** Horizontal band test for downstream-vs-inserted clearance. */
function overlapsBand(
  a: LocalReflowNode,
  b: LocalReflowNode,
  gapX: number,
  gapY: number
): boolean {
  return (
    a.y < b.y + b.height + gapY &&
    b.y < a.y + a.height + gapY &&
    a.x < b.x + b.width + gapX &&
    b.x < a.x + a.width + gapX
  );
}

function cloneNodes(
  nodes: readonly LocalReflowNode[]
): Map<string, LocalReflowNode> {
  return new Map(nodes.map((node) => [node.id, { ...node }]));
}

function buildAdjacency(
  edges: readonly LocalReflowEdge[],
  nodeMap: Map<string, LocalReflowNode>
): {
  outgoing: Map<string, string[]>;
  incoming: Map<string, string[]>;
} {
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) {
      continue;
    }
    const out = outgoing.get(edge.source);
    if (out) out.push(edge.target);
    else outgoing.set(edge.source, [edge.target]);
    const inc = incoming.get(edge.target);
    if (inc) inc.push(edge.source);
    else incoming.set(edge.target, [edge.source]);
  }
  return { outgoing, incoming };
}

/**
 * All nodes reachable from `startIds` via outgoing edges. `blockedIds` are
 * neither visited nor traversed through — excluding the anchor makes a cycle
 * (`B -> ... -> A`) stop cleanly without shifting `A` or its other branches.
 */
function collectDownstream(
  startIds: readonly string[],
  outgoing: Map<string, string[]>,
  nodeMap: Map<string, LocalReflowNode>,
  blockedIds: ReadonlySet<string>
): Set<string> {
  const result = new Set<string>();
  const stack = [...startIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id) || blockedIds.has(id) || !nodeMap.has(id)) {
      continue;
    }
    result.add(id);
    for (const next of outgoing.get(id) ?? []) {
      if (!result.has(next) && !blockedIds.has(next)) {
        stack.push(next);
      }
    }
  }
  return result;
}

/**
 * Fast local collision guard. Only nodes in `affectedIds` may move (and never
 * pinned nodes); each overlapping affected card is nudged downward just below
 * the card it collides with until the lane is collision free.
 */
function resolveLocalOverlaps(
  nodeMap: Map<string, LocalReflowNode>,
  affectedIds: ReadonlySet<string>,
  pinnedIds: ReadonlySet<string>,
  gapY: number
): void {
  const affected = [...affectedIds]
    .filter((id) => nodeMap.has(id) && !pinnedIds.has(id))
    .sort((a, b) => {
      const na = nodeMap.get(a)!;
      const nb = nodeMap.get(b)!;
      return na.y - nb.y || na.x - nb.x || a.localeCompare(b);
    });
  for (const id of affected) {
    const node = nodeMap.get(id)!;
    for (let guard = 0; guard < 64; guard += 1) {
      let hit: LocalReflowNode | undefined;
      for (const other of nodeMap.values()) {
        if (other.id === node.id) continue;
        if (overlaps(node, other)) {
          hit = other;
          break;
        }
      }
      if (!hit) {
        break;
      }
      node.y = hit.y + hit.height + gapY;
    }
  }
}

export function applyLocalFlowReflow(
  nodes: readonly LocalReflowNode[],
  edges: readonly LocalReflowEdge[],
  operation: LocalReflowOperation,
  options: LocalReflowOptions = {}
): LocalReflowResult {
  const gapX = options.gapX ?? LOCAL_FLOW_GAP_X;
  const gapY = options.gapY ?? LOCAL_FLOW_GAP_Y;
  const nodeMap = cloneNodes(nodes);
  const { outgoing, incoming } = buildAdjacency(edges, nodeMap);
  const pinnedIds = new Set(options.pinnedNodeIds ?? []);
  const placedNodeIds = new Set<string>();
  const affectedIds = new Set<string>();

  if (operation.kind === "insert") {
    const inserted = new Set<string>();
    if (operation.insertedNodeIds && operation.insertedNodeIds.length > 0) {
      for (const id of operation.insertedNodeIds) {
        if (nodeMap.has(id)) inserted.add(id);
      }
    } else if (operation.previousNodeIds) {
      const previous = new Set(operation.previousNodeIds);
      for (const node of nodes) {
        if (!previous.has(node.id)) inserted.add(node.id);
      }
    }

    // Deterministic order matching the input node order.
    for (const node of nodes) {
      const id = node.id;
      if (!inserted.has(id) || !nodeMap.has(id)) {
        continue;
      }
      const preds = (incoming.get(id) ?? []).filter(
        (pred) => nodeMap.has(pred) && !inserted.has(pred)
      );
      if (preds.length === 0) {
        continue;
      }
      const anchorId =
        operation.anchorNodeId && preds.includes(operation.anchorNodeId)
          ? operation.anchorNodeId
          : preds.reduce((best, candidate) => {
              const bestNode = nodeMap.get(best)!;
              const candidateNode = nodeMap.get(candidate)!;
              return candidateNode.x + candidateNode.width >
                bestNode.x + bestNode.width
                ? candidate
                : best;
            }, preds[0]!);
      const anchor = nodeMap.get(anchorId)!;
      const insertedNode = nodeMap.get(id)!;
      insertedNode.x = anchor.x + anchor.width + gapX;
      insertedNode.y = anchor.y;
      placedNodeIds.add(id);
      affectedIds.add(id);

      const successors = (outgoing.get(id) ?? []).filter(
        (next) => nodeMap.has(next) && !inserted.has(next)
      );
      if (successors.length === 0) {
        continue;
      }
      const blocked = new Set<string>([
        ...inserted,
        anchorId,
        ...pinnedIds,
      ]);
      const downstream = collectDownstream(
        successors,
        outgoing,
        nodeMap,
        blocked
      );
      let delta = 0;
      for (const downstreamId of downstream) {
        const candidate = nodeMap.get(downstreamId)!;
        if (overlapsBand(candidate, insertedNode, gapX, gapY)) {
          delta = Math.max(
            delta,
            insertedNode.x + insertedNode.width + gapX - candidate.x
          );
        }
      }
      if (delta > 0) {
        for (const downstreamId of downstream) {
          if (pinnedIds.has(downstreamId)) continue;
          const downstreamNode = nodeMap.get(downstreamId)!;
          downstreamNode.x += delta;
          affectedIds.add(downstreamId);
        }
      }
      // The downstream chain should only move right; guard the newly placed
      // node against any unrelated card sitting at the inline slot.
      resolveLocalOverlaps(nodeMap, affectedIds, pinnedIds, gapY);
    }
  } else if (operation.kind === "delete") {
    for (const link of operation.removedLinks) {
      const { removedNodeId, predecessorId, successorId } = link;
      // Still present (e.g. only one row of a grouped card was removed): the
      // card did not disappear, so there is no gap to close.
      if (nodeMap.has(removedNodeId)) {
        continue;
      }
      if (!predecessorId || !successorId) {
        continue;
      }
      const predecessor = nodeMap.get(predecessorId);
      const successor = nodeMap.get(successorId);
      if (!predecessor || !successor) {
        continue;
      }
      const blocked = new Set<string>([
        removedNodeId,
        predecessorId,
        ...pinnedIds,
      ]);
      const downstream = collectDownstream(
        [successorId],
        outgoing,
        nodeMap,
        blocked
      );
      if (!downstream.has(successorId)) {
        continue;
      }
      const desiredX = predecessor.x + predecessor.width + gapX;
      const gapToClose = successor.x - desiredX;
      if (gapToClose <= 0) {
        continue;
      }
      // Clamp so no downstream card collides with the predecessor, a
      // neighbouring lane, or any other non-downstream card while moving left.
      let allowed = gapToClose;
      const blockers = [...nodeMap.values()].filter(
        (candidate) =>
          !downstream.has(candidate.id) && candidate.id !== removedNodeId
      );
      for (const downstreamId of downstream) {
        const moving = nodeMap.get(downstreamId)!;
        for (const blocker of blockers) {
          const verticalOverlap =
            moving.y < blocker.y + blocker.height &&
            blocker.y < moving.y + moving.height;
          if (!verticalOverlap) {
            continue;
          }
          if (blocker.x + blocker.width <= moving.x + 0.001) {
            const room = moving.x - (blocker.x + blocker.width + gapX);
            if (room < allowed) {
              allowed = room;
            }
          }
        }
      }
      if (allowed <= 0) {
        continue;
      }
      const shift = Math.min(gapToClose, allowed);
      for (const downstreamId of downstream) {
        if (pinnedIds.has(downstreamId)) continue;
        const downstreamNode = nodeMap.get(downstreamId)!;
        downstreamNode.x -= shift;
        affectedIds.add(downstreamId);
      }
      resolveLocalOverlaps(nodeMap, affectedIds, pinnedIds, gapY);
    }
  } else {
    // `cut` / `overlap`: cards stay exactly where they are unless the named
    // endpoints are currently stacked on top of each other.
    for (const id of operation.affectedNodeIds ?? []) {
      if (nodeMap.has(id)) {
        affectedIds.add(id);
      }
    }
    resolveLocalOverlaps(nodeMap, affectedIds, pinnedIds, gapY);
  }

  const positions: Record<string, LocalReflowPoint> = {};
  const movedNodeIds: string[] = [];
  for (const node of nodes) {
    const finalNode = nodeMap.get(node.id)!;
    positions[node.id] = { x: finalNode.x, y: finalNode.y };
    if (finalNode.x !== node.x || finalNode.y !== node.y) {
      movedNodeIds.push(node.id);
    }
  }
  return {
    positions,
    movedNodeIds,
    placedNodeIds: [...placedNodeIds],
  };
}
