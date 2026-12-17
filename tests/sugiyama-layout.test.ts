/**
 * Sugiyama + Port-Constraint engine contract (#7 Rearranger).
 * Runs the real elkjs layered pipeline (bundled variant) on synthetic
 * dialogue-shaped graphs.
 */
import { describe, expect, it } from "vitest";
import {
  computeSugiyamaLayout,
  layoutCrossings,
  layoutOverlaps,
  type SugiyamaEdgeSpec,
  type SugiyamaNodeSpec,
} from "../src/studio/whiteboard/layout/sugiyama-layout";

const CARD: Pick<SugiyamaNodeSpec, "width" | "height"> = {
  width: 280,
  height: 120,
};

function chain(n: number): { nodes: SugiyamaNodeSpec[]; edges: SugiyamaEdgeSpec[] } {
  const nodes = Array.from({ length: n }, (_, i) => ({
    id: `b${i}`,
    ...CARD,
  }));
  const edges = nodes.slice(1).map((node, i) => ({
    id: `e${i}`,
    source: `b${i}`,
    target: node.id,
  }));
  return { nodes, edges };
}

describe("computeSugiyamaLayout — acyclic chain & branching", () => {
  it("layers strictly left-to-right (x(parent) < x(child)) with zero overlaps", async () => {
    const { nodes, edges } = chain(5);
    const layout = await computeSugiyamaLayout(nodes, edges);

    expect(Object.keys(layout)).toHaveLength(5);
    for (let i = 0; i < 4; i++) {
      const curr = layout[`b${i}`]!;
      const next = layout[`b${i + 1}`]!;
      expect(curr.x).toBeLessThan(next.x);
      expect(next.x - (curr.x + curr.width)).toBeGreaterThanOrEqual(130);
    }
    expect(layoutOverlaps(layout)).toEqual([]);
  });

  it("keeps branch children right of their parent and never overlapping", async () => {
    const nodes: SugiyamaNodeSpec[] = [
      { id: "hub", ...CARD },
      { id: "a", ...CARD },
      { id: "b", ...CARD },
      { id: "join", ...CARD },
    ];
    const edges: SugiyamaEdgeSpec[] = [
      { id: "e0", source: "hub", target: "a", sourceHandle: "option-0" },
      { id: "e1", source: "hub", target: "b", sourceHandle: "option-1" },
      { id: "e2", source: "a", target: "join" },
      { id: "e3", source: "b", target: "join" },
    ];
    const layout = await computeSugiyamaLayout(nodes, edges);

    expect(layout.hub!.x).toBeLessThan(layout.a!.x);
    expect(layout.hub!.x).toBeLessThan(layout.b!.x);
    expect(layout.a!.x).toBeLessThan(layout.join!.x);
    expect(layout.b!.x).toBeLessThan(layout.join!.x);
    expect(layoutOverlaps(layout)).toEqual([]);
  });
});

describe("computeSugiyamaLayout — port-constrained ordering (Schulze 2014)", () => {
  it("stacks a 3-option hub top-to-bottom option-0/1/2 with zero crossings", async () => {
    const nodes: SugiyamaNodeSpec[] = [
      { id: "hub", ...CARD },
      { id: "t0", ...CARD },
      { id: "t1", ...CARD },
      { id: "t2", ...CARD },
    ];
    // Edges intentionally fed in scrambled order: port indices must come
    // from the handle numbering, not arrival order.
    const edges: SugiyamaEdgeSpec[] = [
      { id: "e2", source: "hub", target: "t2", sourceHandle: "option-2" },
      { id: "e0", source: "hub", target: "t0", sourceHandle: "option-0" },
      { id: "e1", source: "hub", target: "t1", sourceHandle: "option-1" },
    ];
    const layout = await computeSugiyamaLayout(nodes, edges);

    expect(layout.t0!.y).toBeLessThan(layout.t1!.y);
    expect(layout.t1!.y).toBeLessThan(layout.t2!.y);
    expect(layout.t1!.y - (layout.t0!.y + layout.t0!.height)).toBeGreaterThanOrEqual(64);
    expect(layout.t2!.y - (layout.t1!.y + layout.t1!.height)).toBeGreaterThanOrEqual(64);
    expect(layoutCrossings(layout, edges)).toBe(0);
    expect(layoutOverlaps(layout)).toEqual([]);
  });
});

describe("computeSugiyamaLayout — cycle breaking", () => {
  it("resolves a backward `=> start` loop cleanly without overlaps", async () => {
    const nodes: SugiyamaNodeSpec[] = [
      { id: "start", ...CARD },
      { id: "mid", ...CARD },
      { id: "last", ...CARD },
    ];
    const edges: SugiyamaEdgeSpec[] = [
      { id: "e0", source: "start", target: "mid" },
      { id: "e1", source: "mid", target: "last" },
      { id: "back", source: "last", target: "start" },
    ];
    const layout = await computeSugiyamaLayout(nodes, edges);

    expect(Object.keys(layout)).toHaveLength(3);
    expect(layout.start!.x).toBeLessThan(layout.mid!.x);
    expect(layout.mid!.x).toBeLessThan(layout.last!.x);
    expect(layoutOverlaps(layout)).toEqual([]);
  });
});

describe("computeSugiyamaLayout — disconnected sections", () => {
  it("packs two independent chains without any collision", async () => {
    const a = chain(3);
    const b = chain(3).nodes.map((n) => ({ ...n, id: `q_${n.id}` }));
    const bEdges = chain(3).edges.map((e) => ({
      ...e,
      source: `q_${e.source}`,
      target: `q_${e.target}`,
    }));
    const layout = await computeSugiyamaLayout(
      [...a.nodes, ...b],
      [...a.edges, ...bEdges]
    );

    expect(Object.keys(layout)).toHaveLength(6);
    expect(layoutOverlaps(layout)).toEqual([]);
  });
});

describe("computeSugiyamaLayout — edge cases", () => {
  it("returns an empty map for an empty graph and survives unknown edge ends", async () => {
    expect(await computeSugiyamaLayout([], [])).toEqual({});
    const layout = await computeSugiyamaLayout(
      [{ id: "solo", ...CARD }],
      [{ id: "ghost", source: "solo", target: "missing" }]
    );
    expect(layout.solo).toBeTruthy();
    expect(layout.missing).toBeUndefined();
  });
});
