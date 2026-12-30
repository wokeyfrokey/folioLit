/**
 * 3-column Sugiyama layout adapter for Thought Connections.
 *
 * Reuses FolioLit's existing ELK-backed `computeSugiyamaLayout` helper (never
 * duplicating the algorithm) and locks strict column semantics:
 *   - Col 0: `QuestionAnchorNode`
 *   - Col 1: `ThoughtMixNode` cards ordered strictly `T1 → T2 → T3 → Draft`
 *            and explicit `#1, #2…` array priority vertically
 *   - Col 2: `DialogueBranchNode` portals (aligned cleanly to incoming mixes)
 * All coordinates snap to the shared 16px canvas grid with zero overlap.
 */
import { deriveTier, type DerivedTier, type QuestionEntry } from "@core/thought-formulas";
import { computeSugiyamaLayout } from "../whiteboard/layout/sugiyama-layout";

export const FORMULA_GRID = 16;
export const QUESTION_NODE_SIZE = { width: 280, height: 184 } as const;
export const MIX_NODE_SIZE = { width: 320, height: 224 } as const;
export const BRANCH_NODE_SIZE = { width: 256, height: 56 } as const;

const COL_0_X = 48;
const COL_1_X = 448;
const COL_2_X = 912;
const TOP_PAD_Y = 48;
const MIX_GAP_Y = 32;
const BRANCH_GAP_Y = 24;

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
  portalNodes: Record<string, { x: number; y: number }>;
}

/**
 * Computes deterministic, non-overlapping 3-column coordinates for a Question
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

  const portalPathSet = new Set<string>(Object.keys(question.canvas.portalNodes));
  for (const row of question.combinations) {
    const clean = row.dialoguePath.trim();
    if (clean) portalPathSet.add(clean);
  }
  const portalPaths = Array.from(portalPathSet).sort();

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
    ...portalPaths.map((p) => ({
      id: `b:${p}`,
      width: measured?.[`b:${p}`]?.width || BRANCH_NODE_SIZE.width,
      height: measured?.[`b:${p}`]?.height || BRANCH_NODE_SIZE.height,
    })),
  ];

  const edges = [
    ...orderedMixes.map(({ row }) => ({
      id: `guide:${row.id}`,
      source: questionNodeId,
      target: `m:${row.id}`,
      sourceHandle: null,
      targetHandle: null,
    })),
    ...orderedMixes
      .filter(({ row }) => row.dialoguePath.trim() !== "")
      .map(({ row }) => ({
        id: `reply:${row.id}`,
        source: `m:${row.id}`,
        target: `b:${row.dialoguePath.trim()}`,
        sourceHandle: null,
        targetHandle: null,
      })),
  ];

  // Run FolioLit's shared ELK Sugiyama engine for crossing-minimized barycenters.
  const elkLayout = await computeSugiyamaLayout(specs, edges);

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

  // Col 2: order portal nodes by average Y of incoming mixes (ELK tie-break),
  // then push downward to enforce zero overlap.
  const incomingYs = new Map<string, number[]>();
  for (const { row } of orderedMixes) {
    const clean = row.dialoguePath.trim();
    if (!clean) continue;
    const my = mixPositions[row.id]!.y;
    const list = incomingYs.get(clean);
    if (list) list.push(my);
    else incomingYs.set(clean, [my]);
  }

  const portalsWithTargetY = portalPaths.map((p) => {
    const ys = incomingYs.get(p);
    const elkY = elkLayout[`b:${p}`]?.y;
    const targetY =
      ys && ys.length > 0
        ? ys.reduce((acc, v) => acc + v, 0) / ys.length + 64
        : Number.isFinite(elkY)
          ? elkY!
          : TOP_PAD_Y;
    return { path: p, targetY };
  });
  portalsWithTargetY.sort(
    (a, b) => a.targetY - b.targetY || a.path.localeCompare(b.path)
  );

  const portalNodes: Record<string, { x: number; y: number }> = {};
  let portalCursorY = TOP_PAD_Y;
  for (const { path, targetY } of portalsWithTargetY) {
    const h = measured?.[`b:${path}`]?.height || BRANCH_NODE_SIZE.height;
    const desired = Math.max(portalCursorY, snap(targetY));
    portalNodes[path] = { x: snap(COL_2_X), y: desired };
    portalCursorY = desired + h + BRANCH_GAP_Y;
  }

  return { questionPos, mixPositions, portalNodes };
}
