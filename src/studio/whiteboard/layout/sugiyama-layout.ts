/**
 * Sugiyama layered layout with port constraints for the whiteboard.
 *
 * Pipeline (Sugiyama 1981 phases as configured by ELK's `layered`
 * algorithm, plus the port-constrained model of Schulze, Spönemann &
 * von Hanxleden 2014 "Layered Graph Drawing with Fixed Port Ordering"):
 *
 *   1. Cycle breaking  — GREEDY          (handles backward `=> start` jumps)
 *   2. Layering        — NETWORK_SIMPLEX (minimizes total wire span)
 *   3. Crossing min.   — LAYER_SWEEP with model-order tie-breaking so the
 *                        vertical order matches script reading order
 *   4. Node placement  — BRANDES_KOEPF   (straightens primary chains)
 *   5. Port assignment — every wire endpoint is an explicit ELK port pinned
 *                        WEST (incoming) / EAST (outgoing) with FIXED_ORDER,
 *                        mirroring the real React Flow handle stack
 *                        (`option-0…n`, `branch-0…n`) top-to-bottom.
 *
 * Hexagonal guard: `elkjs` is a canvas-layout concern, so this module lives
 * strictly under `src/studio/whiteboard/**` and never imports from the
 * React Flow runtime — plain specs in, plain coordinates out.
 */
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api";

const elk = new ELK();

/** Perimeter clearance of the "+ next beat" button to the right of a card. */
export const PERIM_CLEARANCE_RIGHT = 24;
/** Perimeter clearance of the "⤶ next line" pill under a card. */
export const PERIM_CLEARANCE_BOTTOM = 28;

const IN_PORT = "__in__";
const OUT_PORT = "__out__";

export interface SugiyamaNodeSpec {
  id: string;
  /** Rendered card width (before perimeter clearance). */
  width: number;
  /** Rendered card height (before perimeter clearance). */
  height: number;
}

export interface SugiyamaEdgeSpec {
  id: string;
  source: string;
  target: string;
  /** React Flow `sourceHandle` (e.g. `option-1`, `branch-0`) when multi-out. */
  sourceHandle?: string | null;
  /** React Flow `targetHandle`; the app uses a single unnamed WEST socket. */
  targetHandle?: string | null;
}

export interface SugiyamaPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SugiyamaLayout = Record<string, SugiyamaPlacement>;

/** Root options: the 5-phase Sugiyama recipe tuned for airy dialogue graphs. */
const ROOT_OPTIONS: ElkNode["layoutOptions"] = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
  "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
  // Distinct `~ section` subgraphs stack without colliding instead of being
  // welded into one component with overlapping lanes.
  "elk.separateConnectedComponents": "true",
  "elk.spacing.componentComponent": "140",
  "elk.layered.spacing.nodeNodeBetweenLayers": "192",
  "elk.spacing.nodeNodeBetweenLayers": "192",
  "elk.spacing.nodeNode": "44",
  "elk.spacing.portPort": "28",
  "elk.spacing.edgeNode": "44",
  "elk.layered.spacing.edgeNodeBetweenLayers": "44",
  "elk.spacing.edgeEdge": "24",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "24",
  "elk.spacing.edgeEdgeBetweenLayers": "24",
  "elk.padding": "[top=48,left=48,bottom=48,right=48]",
};

/**
 * Numeric suffix of a port/handle id (`option-2` → 2) so `option-10` sorts
 * after `option-9`, matching the DOM stack the writer actually sees.
 */
function handleOrder(handle: string): number {
  const m = /(\d+)$/.exec(handle);
  return m ? Number(m[1]) : 0;
}

interface PortPlan {
  /** West (incoming) port ids in top-to-bottom model order. */
  inputs: string[];
  /** East (outgoing) port ids in top-to-bottom model order. */
  outputs: string[];
}

/**
 * Collect the port inventory per node. Outgoing ports come from the edges'
 * `sourceHandle` values in first-seen (script) order — exactly the order
 * ChoiceHub/Condition render their `<Handle>` list items — so the
 * FIXED_ORDER constraint reproduces the real DOM handle stack.
 */
function planPorts(
  nodes: readonly SugiyamaNodeSpec[],
  edgeList: readonly SugiyamaEdgeSpec[]
): Map<string, PortPlan> {
  const plans = new Map<string, PortPlan>();
  for (const node of nodes) {
    plans.set(node.id, { inputs: [], outputs: [] });
  }
  for (const edge of edgeList) {
    const src = plans.get(edge.source);
    const dst = plans.get(edge.target);
    if (!src || !dst) continue;
    const outPort = edge.sourceHandle ?? OUT_PORT;
    if (!src.outputs.includes(outPort)) src.outputs.push(outPort);
    const inPort = edge.targetHandle ?? IN_PORT;
    if (!dst.inputs.includes(inPort)) dst.inputs.push(inPort);
  }
  return plans;
}

interface LayoutedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Flatten ELK's possibly-nested result (component containers) absolutely. */
function flattenPlacements(
  node: ElkNode,
  offsetX: number,
  offsetY: number,
  out: Map<string, LayoutedBox>
): void {
  for (const child of node.children ?? []) {
    if (child.id === "__labels__") continue;
    const x = offsetX + (child.x ?? 0);
    const y = offsetY + (child.y ?? 0);
    if (child.children && child.children.length > 0) {
      // Component container from separateConnectedComponents packing.
      flattenPlacements(child, x, y, out);
    } else {
      out.set(child.id, {
        x,
        y,
        width: child.width ?? 0,
        height: child.height ?? 0,
      });
    }
  }
}

/**
 * Run the full Sugiyama pipeline. Returns absolute top-left positions
 * (minus the perimeter padding, so React Flow's node origin matches the
 * visible card) plus the inflated boxes used for the zero-overlap contract.
 */
export async function computeSugiyamaLayout(
  nodes: readonly SugiyamaNodeSpec[],
  edges: readonly SugiyamaEdgeSpec[]
): Promise<SugiyamaLayout> {
  if (nodes.length === 0) return {};
  // Multi-output handles (`option-N`, `branch-N`) define the intended
  // top-to-bottom port stack. ELK's `considerModelOrder` consumes BOTH node
  // declaration order and edge array order, so the edge list fed to ELK must
  // already be in handle order — otherwise arrival order (e.g. scrambled by
  // jump wiring) wins and the port constraints fight the layer sweep.
  const edgeList = [...edges].sort((a, b) => {
    const oa = handleOrder(a.sourceHandle ?? "");
    const ob = handleOrder(b.sourceHandle ?? "");
    return oa === ob ? 0 : oa - ob;
  });
  const plans = planPorts(nodes, edgeList);

  const children: ElkNode[] = nodes.map((node) => {
    const plan = plans.get(node.id)!;
    return {
      id: node.id,
      width: node.width + PERIM_CLEARANCE_RIGHT,
      height: node.height + PERIM_CLEARANCE_BOTTOM,
      layoutOptions: {
        "elk.portConstraints": "FIXED_ORDER",
        "elk.alignment": "LEFT",
      },
      ports: [
        ...plan.inputs.map((id, i) => ({
          id,
          layoutOptions: { "elk.port.side": "WEST", "elk.port.index": String(i) },
        })),
        ...plan.outputs.map((id, i) => ({
          id,
          layoutOptions: { "elk.port.side": "EAST", "elk.port.index": String(i) },
        })),
      ],
    };
  });

  const elkEdges: ElkExtendedEdge[] = edgeList
    .filter((edge) => plans.has(edge.source) && plans.has(edge.target))
    .map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
      sourcePort: edge.sourceHandle ?? OUT_PORT,
      targetPort: edge.targetHandle ?? IN_PORT,
    }));

  const root: ElkNode = {
    id: "mss-sugiyama-root",
    layoutOptions: ROOT_OPTIONS,
    children,
    edges: elkEdges,
  };

  const laidOut = await elk.layout(root);

  const boxes = new Map<string, LayoutedBox>();
  flattenPlacements(laidOut, 0, 0, boxes);

  const result: SugiyamaLayout = {};
  for (const node of nodes) {
    const box = boxes.get(node.id);
    if (!box) continue;
    result[node.id] = {
      // Strip the perimeter clearance baked into the ELK box so the visible
      // card keeps its measured footprint while gaps stay clearance-aware.
      x: box.x,
      y: box.y,
      width: Math.max(1, box.width - PERIM_CLEARANCE_RIGHT),
      height: Math.max(1, box.height - PERIM_CLEARANCE_BOTTOM),
    };
  }
  return result;
}

/** Axis-aligned overlap pairs across the returned boxes (invariant check). */
export function layoutOverlaps(layout: SugiyamaLayout): Array<[string, string]> {
  const entries = Object.entries(layout);
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [ia, a] = entries[i]!;
      const [ib, b] = entries[j]!;
      const overlap =
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y;
      if (overlap) pairs.push([ia, ib]);
    }
  }
  return pairs;
}

/**
 * Straight-line edge crossings between node centers (Sugiyama phase-3
 * quality metric; adequate because ports pin endpoints to stable sides).
 */
export function layoutCrossings(
  layout: SugiyamaLayout,
  edges: readonly SugiyamaEdgeSpec[]
): number {
  const segs = edges
    .map((e) => {
      const s = layout[e.source];
      const t = layout[e.target];
      if (!s || !t) return null;
      return {
        x1: s.x + s.width / 2,
        y1: s.y + s.height / 2,
        x2: t.x + t.width / 2,
        y2: t.y + t.height / 2,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const cross = (
    a1: number,
    a2: number,
    b1: number,
    b2: number,
    c1: number,
    c2: number,
    d1: number,
    d2: number
  ) => {
    // Proper intersection of segments (p1p2) x (p3p4) via orientation tests.
    const orient = (
      px: number,
      py: number,
      qx: number,
      qy: number,
      rx: number,
      ry: number
    ) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    const o1 = orient(a1, a2, b1, b2, c1, c2);
    const o2 = orient(a1, a2, b1, b2, d1, d2);
    const o3 = orient(c1, c2, d1, d2, a1, a2);
    const o4 = orient(c1, c2, d1, d2, b1, b2);
    return ((o1 > 0) !== (o2 > 0)) && ((o3 > 0) !== (o4 > 0));
  };

  let count = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s1 = segs[i]!;
      const s2 = segs[j]!;
      // Shared endpoints never count as a crossing.
      const shares =
        (s1.x1 === s2.x1 && s1.y1 === s2.y1) ||
        (s1.x2 === s2.x2 && s1.y2 === s2.y2) ||
        (s1.x1 === s2.x2 && s1.y1 === s2.y2) ||
        (s1.x2 === s2.x1 && s1.y2 === s2.y1);
      if (shares) continue;
      if (
        cross(s1.x1, s1.y1, s1.x2, s1.y2, s2.x1, s2.y1, s2.x2, s2.y2)
      ) {
        count += 1;
      }
    }
  }
  return count;
}
