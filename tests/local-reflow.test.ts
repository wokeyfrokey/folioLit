import { describe, expect, it } from "vitest";
import {
  applyLocalFlowReflow,
  LOCAL_FLOW_GAP_X,
  type LocalReflowNode,
} from "@studio/whiteboard/layout/local-reflow";

function node(
  id: string,
  x: number,
  y: number,
  width = 280,
  height = 120
): LocalReflowNode {
  return { id, x, y, width, height };
}

function noOverlaps(positions: Record<string, { x: number; y: number }>) {
  const ids = Object.keys(positions);
  return ids.every((a) => {
    const na = positions[a]!;
    return ids.every((b) => {
      if (a === b) return true;
      const nb = positions[b]!;
      return (
        !(na.x < nb.x + 280 && nb.x < na.x + 280 && na.y < nb.y + 120 && nb.y < na.y + 120)
      );
    });
  });
}

describe("applyLocalFlowReflow", () => {
  it("places an inserted node inline and shifts only the downstream chain", () => {
    const nodes: LocalReflowNode[] = [
      node("A", 0, 0),
      node("N", 900, 500, 280, 140),
      node("B", 280 + LOCAL_FLOW_GAP_X, 0),
      node("C", 280 + LOCAL_FLOW_GAP_X + 328, 0),
      node("branch", 1100, 420), // unrelated branch off A
    ];
    const edges = [
      { source: "A", target: "N" },
      { source: "N", target: "B" },
      { source: "B", target: "C" },
      { source: "A", target: "branch" },
      { source: "C", target: "A" }, // cycle back to the anchor
    ];

    const result = applyLocalFlowReflow(nodes, edges, {
      kind: "insert",
      insertedNodeIds: ["N"],
      anchorNodeId: "A",
    });

    // N is inline to the right of A, aligned to A.y.
    expect(result.positions.N).toEqual({
      x: 280 + LOCAL_FLOW_GAP_X,
      y: 0,
    });
    // Only B + downstream C shift right, by exactly N.width + GAP_X.
    const delta = 280 + LOCAL_FLOW_GAP_X;
    expect(result.positions.B).toEqual({ x: 280 + LOCAL_FLOW_GAP_X + delta, y: 0 });
    expect(result.positions.C).toEqual({
      x: 280 + LOCAL_FLOW_GAP_X + 328 + delta,
      y: 0,
    });
    // Anchor and unrelated branch stay locked at their exact coordinates.
    expect(result.positions.A).toEqual({ x: 0, y: 0 });
    expect(result.positions.branch).toEqual({ x: 1100, y: 420 });
    expect(result.placedNodeIds).toEqual(["N"]);
    expect(result.movedNodeIds).not.toContain("A");
    expect(result.movedNodeIds).not.toContain("branch");
    expect(noOverlaps(result.positions)).toBe(true);
  });

  it("closes the gap after deleting N without colliding with A", () => {
    const nodes: LocalReflowNode[] = [
      node("A", 0, 0),
      node("B", 704, 0),
      node("C", 1032, 0),
    ];
    const edges = [
      { source: "A", target: "B" },
      { source: "B", target: "C" },
      { source: "C", target: "A" }, // loop must not shift A
    ];

    const result = applyLocalFlowReflow(nodes, edges, {
      kind: "delete",
      removedLinks: [
        { removedNodeId: "N", predecessorId: "A", successorId: "B" },
      ],
    });

    expect(result.positions.A).toEqual({ x: 0, y: 0 });
    expect(result.positions.B).toEqual({
      x: 280 + LOCAL_FLOW_GAP_X,
      y: 0,
    });
    expect(result.positions.C).toEqual({
      x: 280 + LOCAL_FLOW_GAP_X + 328,
      y: 0,
    });
    expect(result.positions.B!.x - (280)).toBe(LOCAL_FLOW_GAP_X);
    expect(noOverlaps(result.positions)).toBe(true);
  });

  it("clamps a leftward delete pull against a neighbouring lane", () => {
    const nodes: LocalReflowNode[] = [
      node("A", 0, 0),
      node("lane", 400, 0, 200),
      node("B", 800, 0),
    ];
    const edges = [
      { source: "A", target: "B" },
      { source: "A", target: "lane" },
    ];
    const result = applyLocalFlowReflow(nodes, edges, {
      kind: "delete",
      removedLinks: [
        { removedNodeId: "N", predecessorId: "A", successorId: "B" },
      ],
    });
    expect(result.positions.A).toEqual({ x: 0, y: 0 });
    expect(result.positions.lane).toEqual({ x: 400, y: 0 });
    // B stops short of colliding with `lane` instead of jumping to A's right.
    expect(result.positions.B).toEqual({
      x: 800 - (800 - (600 + LOCAL_FLOW_GAP_X)),
      y: 0,
    });
    expect(result.positions.B!.x).toBeGreaterThanOrEqual(600 + LOCAL_FLOW_GAP_X);
    expect(result.positions.B!.x).toBeGreaterThanOrEqual(0);
  });

  it("leaves a line ending in a loop stable after deletion (cycle safety)", () => {
    const nodes: LocalReflowNode[] = [
      node("A", 0, 0),
      node("B", 1000, 0),
    ];
    const edges = [
      { source: "A", target: "B" },
      { source: "B", target: "A" },
    ];
    const result = applyLocalFlowReflow(nodes, edges, {
      kind: "delete",
      removedLinks: [
        { removedNodeId: "N", predecessorId: "A", successorId: "B" },
      ],
    });
    expect(result.positions.A).toEqual({ x: 0, y: 0 });
    expect(result.positions.B).toEqual({ x: 280 + LOCAL_FLOW_GAP_X, y: 0 });
  });

  it("cutting an edge moves neither endpoint", () => {
    const nodes: LocalReflowNode[] = [node("A", 0, 0), node("B", 500, 200)];
    const result = applyLocalFlowReflow(
      nodes,
      [{ source: "A", target: "B" }],
      { kind: "cut", affectedNodeIds: ["A", "B"] }
    );
    expect(result.positions).toEqual({
      A: { x: 0, y: 0 },
      B: { x: 500, y: 200 },
    });
    expect(result.movedNodeIds).toEqual([]);
  });
});
