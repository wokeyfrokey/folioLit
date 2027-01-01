/**
 * Pure 1:1 runtime replica of Across-The-Table's Godot Thought Connection loop
 * (`ThoughtSystemManager`, `ThoughtUIManager`, `ThoughtsBubble`, `ThoughtButton`,
 * `QuestionReference`, `ThoughtCombination`).
 *
 * Hexagonal guardrail: ZERO React or driver imports. Reuses
 * `compileQuestionReferenceTiers` directly from `./thought-formulas` so
 * evaluation is locked 1:1 to what `<question_id>_ref.tres` emits.
 */
import {
  compileQuestionReferenceTiers,
  type CompiledQuestionReferenceTiers,
  type CompiledThoughtCombination,
  type QuestionEntry,
  type ThoughtItem,
  type ThoughtMatchWitness,
  type ThoughtRecipeRow,
} from "./thought-formulas";

export {
  compileQuestionReferenceTiers,
  type CompiledQuestionReferenceTiers,
  type CompiledThoughtCombination,
};

export type Tier2SymmetryMode = "patched_symmetric" | "legacy_left_id_right_tag";

export interface SimulateThoughtMatchOptions {
  tier2Mode?: Tier2SymmetryMode;
}

export interface ThoughtMatchTraceStep {
  tier: "T1" | "T2" | "T3";
  index: number;
  rowId: string;
  a: string;
  b: string;
  passed: boolean;
  reason: string;
  skippedAfterMatch?: boolean;
  wouldHaveMatched?: boolean;
}

export interface ThoughtMatchSimulationResult {
  matchedCombo: ThoughtRecipeRow | null;
  matchedTier: "T1" | "T2" | "T3" | null;
  matchedTierIndex: number | null;
  previewText: string;
  matchedViaSwappedTier2: boolean;
  witness?: ThoughtMatchWitness;
  trace: ThoughtMatchTraceStep[];
}

export interface ThoughtSystemSimState {
  poolThoughtIds: string[];
  leftInputId: string | null;
  rightInputId: string | null;
  hoveredThoughtId: string | null;
  inputsChecked: boolean;
  currentCombo: ThoughtRecipeRow | null;
  submissionPreviewText: string;
  lastResult: ThoughtMatchSimulationResult | null;
  tier2Mode: Tier2SymmetryMode;
}

export type ThoughtSystemSimAction =
  | {
      type: "slotThought";
      thoughtId: string;
      slot?: "left" | "right" | "auto";
      question: QuestionEntry | null;
      thoughts: readonly ThoughtItem[];
    }
  | { type: "returnSlot"; slot: "left" | "right" }
  | {
      type: "swapSlots";
      question: QuestionEntry | null;
      thoughts: readonly ThoughtItem[];
    }
  | { type: "clearSlots" }
  | {
      type: "loadPair";
      leftId: string;
      rightId: string;
      question: QuestionEntry | null;
      thoughts: readonly ThoughtItem[];
    }
  | { type: "hoverThought"; thoughtId: string | null }
  | {
      type: "setTier2Mode";
      tier2Mode: Tier2SymmetryMode;
      question: QuestionEntry | null;
      thoughts: readonly ThoughtItem[];
    }
  | {
      type: "setPool";
      poolThoughtIds: string[];
      question: QuestionEntry | null;
      thoughts: readonly ThoughtItem[];
    }
  | {
      type: "syncContext";
      question: QuestionEntry | null;
      thoughts: readonly ThoughtItem[];
      poolThoughtIds?: string[];
    };

export interface PairCoverageCell {
  pairKey: string;
  leftId: string;
  rightId: string;
  leftName: string;
  rightName: string;
  tier: "T1" | "T2" | "T3" | "none";
  tierIndex: number | null;
  rowId: string | null;
  reply_summary: string;
  dialoguePath: string;
  hasDialogue: boolean;
  hasMissingDialogue: boolean;
  matchedViaSwappedTier2: boolean;
  shadowedRowIds: string[];
}

export interface PairCoverageSummary {
  totalPairs: number;
  matchedPairs: number;
  matchedPercent: number;
  t1Count: number;
  t2Count: number;
  t3Count: number;
  unmatchedCount: number;
  matchedWithoutDialogueCount: number;
  matchedWithMissingDialogueCount: number;
  unreachableRecipeIds: string[];
  shadowedRecipeIds: string[];
  shadowedByMap: Record<string, string[]>;
}

export interface PairCoverageMatrixReport {
  poolThoughts: ThoughtItem[];
  cells: PairCoverageCell[];
  cellByPairKey: Record<string, PairCoverageCell>;
  summary: PairCoverageSummary;
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function buildCategoryMap(thought: ThoughtItem): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of thought.categories) {
    const k = norm(raw);
    if (k && !map.has(k)) map.set(k, raw.trim());
  }
  return map;
}

function findThought(
  thoughts: readonly ThoughtItem[],
  id: string | null
): ThoughtItem | null {
  if (!id) return null;
  const key = norm(id);
  return thoughts.find((t) => norm(t.thought_id) === key) ?? null;
}

function dedupePoolIds(
  rawPool: readonly string[],
  thoughts: readonly ThoughtItem[]
): string[] {
  const byKey = new Map<string, string>();
  for (const t of thoughts) {
    const k = norm(t.thought_id);
    if (k && !byKey.has(k)) byKey.set(k, t.thought_id);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of rawPool) {
    const k = norm(id);
    const canonical = byKey.get(k);
    if (!canonical || seen.has(k)) continue;
    seen.add(k);
    out.push(canonical);
  }
  return out;
}

function evaluateEntry(
  entry: CompiledThoughtCombination,
  leftId: string,
  rightId: string,
  leftCategoryMap: ReadonlyMap<string, string>,
  rightCategoryMap: ReadonlyMap<string, string>,
  tier2Mode: Tier2SymmetryMode
): {
  passed: boolean;
  wouldMatchInActiveMode: boolean;
  swappedTier2: boolean;
  witness?: ThoughtMatchWitness;
  reason: string;
} {
  if (entry.tier === "T1") {
    const direct = entry.a === leftId && entry.b === rightId;
    const swapped = entry.a === rightId && entry.b === leftId;
    if (direct || swapped) {
      return {
        passed: true,
        wouldMatchInActiveMode: true,
        swappedTier2: false,
        witness: {
          leftKind: "thought",
          leftValue: leftId,
          rightKind: "thought",
          rightValue: rightId,
        },
        reason: direct
          ? `Exact T1 match: "${leftId}" == "${entry.a}" & "${rightId}" == "${entry.b}"`
          : `Exact T1 match (order-independent): "${rightId}" == "${entry.a}" & "${leftId}" == "${entry.b}"`,
      };
    }
    return {
      passed: false,
      wouldMatchInActiveMode: false,
      swappedTier2: false,
      reason: `T1 miss: ("${leftId}", "${rightId}") != ("${entry.a}", "${entry.b}")`,
    };
  }

  if (entry.tier === "T2") {
    const direct = entry.a === leftId && rightCategoryMap.has(entry.b);
    const swapped = entry.a === rightId && leftCategoryMap.has(entry.b);
    if (direct) {
      return {
        passed: true,
        wouldMatchInActiveMode: true,
        swappedTier2: false,
        witness: {
          leftKind: "thought",
          leftValue: leftId,
          rightKind: "category",
          rightValue: rightCategoryMap.get(entry.b)!,
        },
        reason: `T2 direct match: left id "${leftId}" == "${entry.a}" & right has "#${rightCategoryMap.get(entry.b)!}"`,
      };
    }
    if (swapped) {
      const leftCategory = leftCategoryMap.get(entry.b)!;
      if (tier2Mode === "patched_symmetric") {
        return {
          passed: true,
          wouldMatchInActiveMode: true,
          swappedTier2: true,
          witness: {
            leftKind: "category",
            leftValue: leftCategory,
            rightKind: "thought",
            rightValue: rightId,
          },
          reason: `T2 symmetric match: left has "#${leftCategory}" & right id "${rightId}" == "${entry.a}"`,
        };
      }
      return {
        passed: false,
        wouldMatchInActiveMode: false,
        swappedTier2: true,
        reason: `Legacy T2 miss: matches reversed (right id "${rightId}" + left category "#${leftCategory}") — blocked by unpatched Godot T2 asymmetry`,
      };
    }
    return {
      passed: false,
      wouldMatchInActiveMode: false,
      swappedTier2: false,
      reason:
        tier2Mode === "legacy_left_id_right_tag"
          ? `Legacy T2 miss: left "${leftId}" != "${entry.a}" or right lacks "#${entry.b}"`
          : `T2 miss: neither ("${leftId}", right.#${entry.b}) nor ("${rightId}", left.#${entry.b}) matched`,
    };
  }

  // Tier 3: category + category
  const direct = leftCategoryMap.has(entry.a) && rightCategoryMap.has(entry.b);
  const swapped = leftCategoryMap.has(entry.b) && rightCategoryMap.has(entry.a);
  if (direct) {
    const lt = leftCategoryMap.get(entry.a)!;
    const rt = rightCategoryMap.get(entry.b)!;
    return {
      passed: true,
      wouldMatchInActiveMode: true,
      swappedTier2: false,
      witness: {
        leftKind: "category",
        leftValue: lt,
        rightKind: "category",
        rightValue: rt,
      },
      reason: `T3 match: left has "#${lt}" & right has "#${rt}"`,
    };
  }
  if (swapped) {
    const lt = leftCategoryMap.get(entry.b)!;
    const rt = rightCategoryMap.get(entry.a)!;
    return {
      passed: true,
      wouldMatchInActiveMode: true,
      swappedTier2: false,
      witness: {
        leftKind: "category",
        leftValue: lt,
        rightKind: "category",
        rightValue: rt,
      },
      reason: `T3 match (reversed categories): left has "#${lt}" & right has "#${rt}"`,
    };
  }
  return {
    passed: false,
    wouldMatchInActiveMode: false,
    swappedTier2: false,
    reason: `T3 miss: categories do not satisfy "#${entry.a}" + "#${entry.b}"`,
  };
}

/**
 * Exact 1:1 replica of `QuestionReference.check_inputs_for_match(left, right)`
 * operating over `compileQuestionReferenceTiers(question)` with full rule trace.
 */
export function simulateThoughtMatch(
  question: QuestionEntry,
  leftThought: ThoughtItem,
  rightThought: ThoughtItem,
  options?: SimulateThoughtMatchOptions
): ThoughtMatchSimulationResult {
  const tier2Mode: Tier2SymmetryMode = options?.tier2Mode ?? "patched_symmetric";
  const compiled = compileQuestionReferenceTiers(question);
  const leftId = norm(leftThought.thought_id);
  const rightId = norm(rightThought.thought_id);
  const leftCategoryMap = buildCategoryMap(leftThought);
  const rightCategoryMap = buildCategoryMap(rightThought);

  const orderedEntries: CompiledThoughtCombination[] = [
    ...compiled.thought_thought_combinations,
    ...compiled.thought_category_combinations,
    ...compiled.category_category_combinations,
  ];

  const trace: ThoughtMatchTraceStep[] = [];
  let matchedCombo: ThoughtRecipeRow | null = null;
  let matchedTier: "T1" | "T2" | "T3" | null = null;
  let matchedTierIndex: number | null = null;
  let matchedViaSwappedTier2 = false;
  let witness: ThoughtMatchWitness | undefined;

  for (const entry of orderedEntries) {
    const check = evaluateEntry(
      entry,
      leftId,
      rightId,
      leftCategoryMap,
      rightCategoryMap,
      tier2Mode
    );

    if (matchedCombo === null) {
      if (check.passed) {
        matchedCombo = entry.row;
        matchedTier = entry.tier;
        matchedTierIndex = entry.index;
        matchedViaSwappedTier2 = check.swappedTier2;
        witness = check.witness
          ? {
              leftKind: check.witness.leftKind,
              leftValue:
                check.witness.leftKind === "thought"
                  ? leftThought.thought_id
                  : check.witness.leftValue,
              rightKind: check.witness.rightKind,
              rightValue:
                check.witness.rightKind === "thought"
                  ? rightThought.thought_id
                  : check.witness.rightValue,
            }
          : undefined;
      }
      trace.push({
        tier: entry.tier,
        index: entry.index,
        rowId: entry.row.id,
        a: entry.a,
        b: entry.b,
        passed: check.passed,
        reason: check.reason,
      });
    } else {
      const winnerLabel = `${matchedTier} #${(matchedTierIndex ?? 0) + 1}`;
      trace.push({
        tier: entry.tier,
        index: entry.index,
        rowId: entry.row.id,
        a: entry.a,
        b: entry.b,
        passed: false,
        skippedAfterMatch: true,
        wouldHaveMatched: check.wouldMatchInActiveMode,
        reason: check.wouldMatchInActiveMode
          ? `Shadowed by ${winnerLabel} — ${check.reason}`
          : `Skipped after ${winnerLabel} match`,
      });
    }
  }

  return {
    matchedCombo,
    matchedTier,
    matchedTierIndex,
    previewText: matchedCombo?.reply_summary ?? "",
    matchedViaSwappedTier2,
    ...(witness ? { witness } : {}),
    trace,
  };
}

function clearMatchFields(state: ThoughtSystemSimState): ThoughtSystemSimState {
  return {
    ...state,
    inputsChecked: false,
    currentCombo: null,
    submissionPreviewText: "",
    lastResult: null,
  };
}

function evaluateCurrentSlots(
  state: ThoughtSystemSimState,
  question: QuestionEntry | null,
  thoughts: readonly ThoughtItem[]
): ThoughtSystemSimState {
  if (!question || !state.leftInputId || !state.rightInputId) {
    return clearMatchFields(state);
  }
  const left = findThought(thoughts, state.leftInputId);
  const right = findThought(thoughts, state.rightInputId);
  if (!left || !right) {
    return clearMatchFields(state);
  }
  const result = simulateThoughtMatch(question, left, right, {
    tier2Mode: state.tier2Mode,
  });
  return {
    ...state,
    inputsChecked: true,
    currentCombo: result.matchedCombo,
    submissionPreviewText: result.previewText,
    lastResult: result,
  };
}

export function createInitialThoughtSimState(
  poolThoughtIds: readonly string[],
  thoughts: readonly ThoughtItem[],
  tier2Mode: Tier2SymmetryMode = "patched_symmetric"
): ThoughtSystemSimState {
  return {
    poolThoughtIds: dedupePoolIds(poolThoughtIds, thoughts),
    leftInputId: null,
    rightInputId: null,
    hoveredThoughtId: null,
    inputsChecked: false,
    currentCombo: null,
    submissionPreviewText: "",
    lastResult: null,
    tier2Mode,
  };
}

export function getAvailableBubbleThoughts(
  state: ThoughtSystemSimState,
  thoughts: readonly ThoughtItem[]
): ThoughtItem[] {
  const leftKey = state.leftInputId ? norm(state.leftInputId) : null;
  const rightKey = state.rightInputId ? norm(state.rightInputId) : null;
  const out: ThoughtItem[] = [];
  for (const id of state.poolThoughtIds) {
    const key = norm(id);
    if (key === leftKey || key === rightKey) continue;
    const item = findThought(thoughts, id);
    if (item) out.push(item);
  }
  return out;
}

export function thoughtSystemSimReducer(
  state: ThoughtSystemSimState,
  action: ThoughtSystemSimAction
): ThoughtSystemSimState {
  switch (action.type) {
    case "hoverThought":
      return state.hoveredThoughtId === action.thoughtId
        ? state
        : { ...state, hoveredThoughtId: action.thoughtId };

    case "returnSlot": {
      const next: ThoughtSystemSimState = {
        ...state,
        ...(action.slot === "left"
          ? { leftInputId: null }
          : { rightInputId: null }),
      };
      return clearMatchFields(next);
    }

    case "clearSlots":
      return clearMatchFields({
        ...state,
        leftInputId: null,
        rightInputId: null,
      });

    case "slotThought": {
      const targetKey = norm(action.thoughtId);
      const inPool = state.poolThoughtIds.find((id) => norm(id) === targetKey);
      if (!inPool || !findThought(action.thoughts, inPool)) return state;

      const leftKey = state.leftInputId ? norm(state.leftInputId) : null;
      const rightKey = state.rightInputId ? norm(state.rightInputId) : null;

      let chosen: "left" | "right";
      if (!action.slot || action.slot === "auto") {
        // Clicking an already-slotted chip is a no-op under chip conservation.
        if (targetKey === leftKey || targetKey === rightKey) return state;
        chosen =
          state.leftInputId === null
            ? "left"
            : state.rightInputId === null
              ? "right"
              : "right";
      } else {
        chosen = action.slot;
      }

      let leftInputId = state.leftInputId;
      let rightInputId = state.rightInputId;

      if (chosen === "left") {
        if (targetKey === leftKey) return state;
        if (targetKey === rightKey) {
          // Move/swap chip from right slot into left slot cleanly (no duplicates).
          rightInputId = leftInputId;
          leftInputId = inPool;
        } else {
          leftInputId = inPool;
        }
      } else {
        if (targetKey === rightKey) return state;
        if (targetKey === leftKey) {
          leftInputId = rightInputId;
          rightInputId = inPool;
        } else {
          rightInputId = inPool;
        }
      }

      const next: ThoughtSystemSimState = {
        ...state,
        leftInputId,
        rightInputId,
        hoveredThoughtId:
          state.hoveredThoughtId && norm(state.hoveredThoughtId) === targetKey
            ? null
            : state.hoveredThoughtId,
        inputsChecked: false,
      };
      return evaluateCurrentSlots(next, action.question, action.thoughts);
    }

    case "swapSlots": {
      const next: ThoughtSystemSimState = {
        ...state,
        leftInputId: state.rightInputId,
        rightInputId: state.leftInputId,
        inputsChecked: false,
      };
      return evaluateCurrentSlots(next, action.question, action.thoughts);
    }

    case "loadPair": {
      const leftKey = norm(action.leftId);
      const rightKey = norm(action.rightId);
      if (!leftKey || !rightKey || leftKey === rightKey) return state;
      const leftId = state.poolThoughtIds.find((id) => norm(id) === leftKey);
      const rightId = state.poolThoughtIds.find((id) => norm(id) === rightKey);
      if (!leftId || !rightId) return state;
      const next: ThoughtSystemSimState = {
        ...state,
        leftInputId: leftId,
        rightInputId: rightId,
        hoveredThoughtId: null,
        inputsChecked: false,
      };
      return evaluateCurrentSlots(next, action.question, action.thoughts);
    }

    case "setTier2Mode": {
      const next: ThoughtSystemSimState = {
        ...state,
        tier2Mode: action.tier2Mode,
        inputsChecked: false,
      };
      return evaluateCurrentSlots(next, action.question, action.thoughts);
    }

    case "setPool": {
      const nextPool = dedupePoolIds(action.poolThoughtIds, action.thoughts);
      const poolSet = new Set(nextPool.map(norm));
      const leftInputId =
        state.leftInputId && poolSet.has(norm(state.leftInputId))
          ? nextPool.find((id) => norm(id) === norm(state.leftInputId!)) ?? null
          : null;
      const rightInputId =
        state.rightInputId && poolSet.has(norm(state.rightInputId))
          ? nextPool.find((id) => norm(id) === norm(state.rightInputId!)) ?? null
          : null;
      const next: ThoughtSystemSimState = {
        ...state,
        poolThoughtIds: nextPool,
        leftInputId,
        rightInputId,
        hoveredThoughtId:
          state.hoveredThoughtId && poolSet.has(norm(state.hoveredThoughtId))
            ? state.hoveredThoughtId
            : null,
        inputsChecked: false,
      };
      return evaluateCurrentSlots(next, action.question, action.thoughts);
    }

    case "syncContext": {
      const rawPool = action.poolThoughtIds ?? state.poolThoughtIds;
      const nextPool = dedupePoolIds(rawPool, action.thoughts);
      const poolSet = new Set(nextPool.map(norm));
      const leftInputId =
        state.leftInputId && poolSet.has(norm(state.leftInputId))
          ? nextPool.find((id) => norm(id) === norm(state.leftInputId!)) ?? null
          : null;
      const rightInputId =
        state.rightInputId && poolSet.has(norm(state.rightInputId))
          ? nextPool.find((id) => norm(id) === norm(state.rightInputId!)) ?? null
          : null;
      const next: ThoughtSystemSimState = {
        ...state,
        poolThoughtIds: nextPool,
        leftInputId,
        rightInputId,
        hoveredThoughtId:
          state.hoveredThoughtId && poolSet.has(norm(state.hoveredThoughtId))
            ? state.hoveredThoughtId
            : null,
        inputsChecked: false,
      };
      return evaluateCurrentSlots(next, action.question, action.thoughts);
    }
  }
}

export function buildPairKey(leftId: string, rightId: string): string {
  return `${leftId}::${rightId}`;
}

/**
 * Benchmarks every distinct unordered pair `(i, j)` with `i < j` across
 * `poolIds`, reporting tier counts, missing/unassigned `.dialogue` links,
 * unreachable recipes, and shadowed rules for the active pool.
 */
export function runPairCoverageMatrix(
  question: QuestionEntry,
  thoughts: readonly ThoughtItem[],
  poolIds: readonly string[],
  options?: {
    tier2Mode?: Tier2SymmetryMode;
    knownDialoguePaths?: ReadonlySet<string>;
  }
): PairCoverageMatrixReport {
  const tier2Mode: Tier2SymmetryMode = options?.tier2Mode ?? "patched_symmetric";
  const normalizedKnown = options?.knownDialoguePaths
    ? new Set(
        Array.from(options.knownDialoguePaths).map((p) =>
          p.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+/, "").replace(/^(\.\/)+/, "")
        )
      )
    : null;

  const dedupedIds = dedupePoolIds(poolIds, thoughts);
  const poolThoughts: ThoughtItem[] = [];
  for (const id of dedupedIds) {
    const t = findThought(thoughts, id);
    if (t) poolThoughts.push(t);
  }

  const compiled = compileQuestionReferenceTiers(question);
  const allCompiled = [
    ...compiled.thought_thought_combinations,
    ...compiled.thought_category_combinations,
    ...compiled.category_category_combinations,
  ];

  const cells: PairCoverageCell[] = [];
  const cellByPairKey: Record<string, PairCoverageCell> = {};
  const winningRowIds = new Set<string>();
  const shadowersByRow = new Map<string, Set<string>>();

  let t1Count = 0;
  let t2Count = 0;
  let t3Count = 0;
  let unmatchedCount = 0;
  let matchedWithoutDialogueCount = 0;
  let matchedWithMissingDialogueCount = 0;

  for (let i = 0; i < poolThoughts.length; i++) {
    for (let j = i + 1; j < poolThoughts.length; j++) {
      const left = poolThoughts[i]!;
      const right = poolThoughts[j]!;
      const result = simulateThoughtMatch(question, left, right, { tier2Mode });
      const shadowedRowIds = result.trace
        .filter((s) => s.skippedAfterMatch && s.wouldHaveMatched)
        .map((s) => s.rowId);

      const dialoguePath = result.matchedCombo
        ? result.matchedCombo.dialoguePath
            .trim()
            .replace(/\\/g, "/")
            .replace(/\/+/g, "/")
            .replace(/^\/+/, "")
            .replace(/^(\.\/)+/, "")
        : "";
      const hasDialogue = dialoguePath !== "";
      const hasMissingDialogue = Boolean(
        hasDialogue && normalizedKnown && !normalizedKnown.has(dialoguePath)
      );

      if (result.matchedCombo && result.matchedTier) {
        winningRowIds.add(result.matchedCombo.id);
        if (result.matchedTier === "T1") t1Count += 1;
        else if (result.matchedTier === "T2") t2Count += 1;
        else t3Count += 1;

        if (!hasDialogue) matchedWithoutDialogueCount += 1;
        else if (hasMissingDialogue) matchedWithMissingDialogueCount += 1;

        for (const shadowedId of shadowedRowIds) {
          let set = shadowersByRow.get(shadowedId);
          if (!set) {
            set = new Set<string>();
            shadowersByRow.set(shadowedId, set);
          }
          set.add(result.matchedCombo.id);
        }
      } else {
        unmatchedCount += 1;
      }

      const pairKey = buildPairKey(left.thought_id, right.thought_id);
      const cell: PairCoverageCell = {
        pairKey,
        leftId: left.thought_id,
        rightId: right.thought_id,
        leftName: left.thought_name,
        rightName: right.thought_name,
        tier: result.matchedTier ?? "none",
        tierIndex: result.matchedTierIndex,
        rowId: result.matchedCombo?.id ?? null,
        reply_summary: result.previewText,
        dialoguePath,
        hasDialogue,
        hasMissingDialogue,
        matchedViaSwappedTier2: result.matchedViaSwappedTier2,
        shadowedRowIds,
      };
      cells.push(cell);
      cellByPairKey[pairKey] = cell;
    }
  }

  const unreachableRecipeIds: string[] = [];
  const shadowedRecipeIds: string[] = [];
  const shadowedByMap: Record<string, string[]> = {};
  for (const entry of allCompiled) {
    if (!winningRowIds.has(entry.row.id)) {
      unreachableRecipeIds.push(entry.row.id);
      const shadowers = shadowersByRow.get(entry.row.id);
      if (shadowers && shadowers.size > 0) {
        shadowedRecipeIds.push(entry.row.id);
        shadowedByMap[entry.row.id] = Array.from(shadowers);
      }
    }
  }

  const totalPairs = cells.length;
  const matchedPairs = totalPairs - unmatchedCount;
  const matchedPercent =
    totalPairs === 0 ? 0 : Math.round((matchedPairs / totalPairs) * 1000) / 10;

  return {
    poolThoughts,
    cells,
    cellByPairKey,
    summary: {
      totalPairs,
      matchedPairs,
      matchedPercent,
      t1Count,
      t2Count,
      t3Count,
      unmatchedCount,
      matchedWithoutDialogueCount,
      matchedWithMissingDialogueCount,
      unreachableRecipeIds,
      shadowedRecipeIds,
      shadowedByMap,
    },
  };
}
