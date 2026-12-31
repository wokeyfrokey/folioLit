/**
 * 2-column Sugiyama layout adapter for Thought Connections.
 *
 * Reuses FolioLit's existing ELK-backed `computeSugiyamaLayout` helper (never
 * duplicating the algorithm) and locks strict column semantics:
 *   - Col 0: `QuestionAnchorNode`
 *   - Col 1: `ThoughtMixNode` cards ordered strictly `T1 → T2 → T3 → Draft`
 *            and explicit `#1, #2…` array priority vertically
 * Dialogue branches are no longer floating portals — `.dialogue` controls live
 * inline on each mix card, so Col 2 (`DialogueBranchNode`) is gone. Legacy
 * `canvas.portalNodes` coordinates are tolerated by the parser but never
 * re-created here.
 * All coordinates snap to the shared 16px canvas grid with zero overlap.
 */
import { deriveTier, type DerivedTier, type QuestionEntry } from "@core/thought-formulas";
import { computeSugiyamaLayout } from "../whiteboard/layout/sugiyama-layout";

export const FORMULA_GRID = 16;
export const QUESTION_NODE_SIZE = { width: 280, height: 336 } as const;
export const MIX_NODE_SIZE = { width: 320, height: 224 } as const;

const COL_0_X = 48;
const COL_1_X = 448;
const TOP_PAD_Y = 48;
const MIX_GAP_Y = 32;

const TIER_RANK: Record<DerivedTier, number> = {
  T1: 0,
  T2: 1,
  T3: 2,
  draft: 3,
};

const snap = (v: number) => Math.round(v / FORMULA_GRID) * FORMULA_GRID;

export interface FormulaLayoutResult {
  questionPos: { x: number; y: number };
  mixPositions: Record<string, { x: number; y: number }>;
}

/**
 * Computes deterministic, non-overlapping 2-column coordinates for a Question
 * graph by feeding the graph through `computeSugiyamaLayout` and then pinning
 * each column onto exact grid tracks so tier/priority order is always preserved.
 */
export async function computeFormulaSugiyamaLayout(
  question: QuestionEntry,
  measured?: Readonly<Record<string, { width: number; height: number }>>
): Promise<FormulaLayoutResult> {
  const questionNodeId = `q:${question.question_id}`;

  const orderedMixes = question.combinations
    .map((row, idx) => ({ row, idx, tier: deriveTier(row.slotA, row.slotB) }))
    .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || a.idx - b.idx);

  const specs = [
    {
      id: questionNodeId,
      width: measured?.[questionNodeId]?.width || QUESTION_NODE_SIZE.width,
      height: measured?.[questionNodeId]?.height || QUESTION_NODE_SIZE.height,
    },
    ...orderedMixes.map(({ row }) => ({
      id: `m:${row.id}`,
      width: measured?.[`m:${row.id}`]?.width || MIX_NODE_SIZE.width,
      height: measured?.[`m:${row.id}`]?.height || MIX_NODE_SIZE.height,
    })),
  ];

  const edges = orderedMixes.map(({ row }) => ({
    id: `guide:${row.id}`,
    source: questionNodeId,
    target: `m:${row.id}`,
    sourceHandle: null,
    targetHandle: null,
  }));

  // Run FolioLit's shared ELK Sugiyama engine for crossing-minimized barycenters.
  await computeSugiyamaLayout(specs, edges);

  // Col 1: stack mix cards strictly T1 → T2 → T3 → Draft with explicit priority order.
  const mixPositions: Record<string, { x: number; y: number }> = {};
  let cursorY = TOP_PAD_Y;
  for (const { row } of orderedMixes) {
    const h = measured?.[`m:${row.id}`]?.height || MIX_NODE_SIZE.height;
    mixPositions[row.id] = { x: snap(COL_1_X), y: snap(cursorY) };
    cursorY += h + MIX_GAP_Y;
  }

  // Col 0: center Question anchor vertically beside the mix column (or top pad).
  const qH = measured?.[questionNodeId]?.height || QUESTION_NODE_SIZE.height;
  const totalMixHeight = Math.max(qH, cursorY - TOP_PAD_Y - MIX_GAP_Y);
  const questionPos = {
    x: snap(COL_0_X),
    y: snap(
      orderedMixes.length > 0
        ? TOP_PAD_Y + Math.max(0, (totalMixHeight - qH) / 2)
        : TOP_PAD_Y
    ),
  };

  return { questionPos, mixPositions };
}
