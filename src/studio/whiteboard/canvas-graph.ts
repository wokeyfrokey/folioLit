import type {
  BeatNode,
  ChoiceOptionModel,
  ConditionBranch,
  ScriptFileAST,
  TitleSectionNode,
} from "@core/ast/narrative-ast";

/**
 * Pure, React-free projection of a `ScriptFileAST` into whiteboard nodes and
 * wires. Keeping this out of `WhiteboardCanvas.tsx` makes full-tree rendering,
 * section expansion and per-branch handle isolation unit-testable.
 */

export const TITLE_NODE_PREFIX = "title_";

export function optionHandleId(index: number): string {
  return `option-${index}`;
}

export function branchHandleId(index: number): string {
  return `branch-${index}`;
}

export function titleNodeId(sectionUid: string): string {
  return `${TITLE_NODE_PREFIX}${sectionUid}`;
}

export type CanvasNodeType =
  | "title"
  | "dialogue_line"
  | "choice_hub"
  | "condition"
  | "function_call"
  | "portal_jump"
  | "end_terminal"
  | "comment"
  | "raw_block"
  | "sticky_note";

export type CanvasPillKind =
  | "CHOICE"
  | "IF"
  | "ELIF"
  | "ELSE"
  | "DO"
  | "WEIGHT"
  | "JUMP";

export interface ChoiceOptionRow {
  index: number;
  handleId: string;
  text: string;
  guardExpr: string;
  tagSummary: string;
  jumpTarget: string;
  isWired: boolean;
}

export interface ConditionBranchRow {
  index: number;
  handleId: string;
  keyword: "if" | "elif" | "else" | "random_weight";
  expr: string;
  weightPercent?: number;
  isWired: boolean;
}

export interface CanvasNodeData extends Record<string, unknown> {
  label: string;
  beatUid?: string;
  speaker?: string;
  expression?: string;
  tags?: string[];
  text?: string;
  continuationLines?: string[];
  title?: string;
  targetRaw?: string;
  conditionExpr?: string;
  functionExpr?: string;
  options?: ChoiceOptionRow[];
  branches?: ConditionBranchRow[];
  sectionTitle?: string;
  beatCount?: number;
  isExpanded?: boolean;
}

export interface CanvasNodeSpec {
  id: string;
  type: CanvasNodeType;
  position: { x: number; y: number };
  data: CanvasNodeData;
}

export interface CanvasEdgeSpec {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  pillKind?: CanvasPillKind;
  pillText?: string;
  isConvergence?: boolean;
}

export interface CanvasGraph {
  nodes: CanvasNodeSpec[];
  edges: CanvasEdgeSpec[];
}

export interface BuildCanvasGraphOptions {
  /** Section uids the writer explicitly collapsed. Everything renders expanded. */
  collapsedSections?: ReadonlySet<string>;
  origin?: { x: number; y: number };
}

const COLUMN_WIDTH = 330;
const SECTION_GAP = 150;
const ROW_GAP = 40;
const TITLE_HEIGHT = 74;
const BASE_HEIGHT = 92;
const ROW_HEIGHT = 30;
const COMPACT_HEIGHT = 58;

interface Placed {
  x: number;
  y: number;
  height: number;
}

interface LayoutState {
  nodes: CanvasNodeSpec[];
  edges: CanvasEdgeSpec[];
  seenEdgeIds: Set<string>;
  placed: Map<string, Placed>;
  /** Vertical cursor inside the section currently being laid out. */
  cursorY: number;
  /** Deepest nesting column reached for the current section. */
  maxDepth: number;
}

interface ChildGroup {
  handleId: string;
  pillKind: CanvasPillKind;
  pillText: string;
  body: readonly BeatNode[];
}

function beatHeight(node: BeatNode): number {
  switch (node.kind) {
    case "dialogue_line":
      return (
        BASE_HEIGHT +
        node.tags.length * 16 +
        node.continuationLines.length * ROW_HEIGHT
      );
    case "choice_hub":
      return 64 + Math.max(1, node.options.length) * ROW_HEIGHT + 40;
    case "condition":
      return 64 + Math.max(1, node.branches.length) * ROW_HEIGHT + 40;
    case "comment_trivia":
      return node.isBlankLine ? 24 : 44;
    default:
      return COMPACT_HEIGHT;
  }
}

function tagSummary(tags: readonly { key: string; value: string }[]): string {
  return tags
    .map((tag) => (tag.value.length > 0 ? `#${tag.key}:${tag.value}` : `#${tag.key}`))
    .join(" ");
}

function isRenderableBeat(node: BeatNode): boolean {
  return !(node.kind === "comment_trivia" && node.isBlankLine);
}

/** Nested bodies that hang off per-index handles (options or condition branches). */
function childGroups(beat: BeatNode): ChildGroup[] {
  if (beat.kind === "choice_hub") {
    return beat.options.map((option: ChoiceOptionModel, index) => ({
      handleId: optionHandleId(index),
      pillKind: "CHOICE" as const,
      pillText: option.text,
      body: option.body,
    }));
  }
  if (beat.kind === "condition") {
    return beat.branches.map((branch: ConditionBranch, index) => ({
      handleId: branchHandleId(index),
      pillKind:
        beat.mode === "random_weight"
          ? ("WEIGHT" as const)
          : branch.branchKind === "elif"
            ? ("ELIF" as const)
            : branch.branchKind === "else"
              ? ("ELSE" as const)
              : ("IF" as const),
      pillText:
        beat.mode === "random_weight"
          ? `${branch.weightPercent ?? 100}%`
          : branch.conditionExpr,
      body: branch.body,
    }));
  }
  return [];
}

function pushEdge(state: LayoutState, edge: CanvasEdgeSpec): void {
  if (state.seenEdgeIds.has(edge.id)) {
    return;
  }
  state.seenEdgeIds.add(edge.id);
  state.edges.push(edge);
}

function place(
  state: LayoutState,
  spec: Omit<CanvasNodeSpec, "position">,
  x: number,
  y: number,
  height: number
): void {
  state.nodes.push({ ...spec, position: { x, y } });
  state.placed.set(spec.id, { x, y, height });
}

function beatNodeSpec(beat: BeatNode): { type: CanvasNodeType; spec: CanvasNodeData; height: number } {
  const data: CanvasNodeData = { label: "", beatUid: beat.uid };

  if (beat.kind === "dialogue_line") {
    const expressionTag =
      beat.tags.find((tag) => tag.key === "expression" || tag.key === "expr") ??
      // DM's bare `Jas [#Smirk]:` form carries the expression as a valueless tag.
      beat.tags.find((tag) => tag.value.length === 0);
    // Display-only recovery for `Jas [#Smirk]: line`: the strict speaker regex
    // cannot see a tag before the colon, so the parsed text still carries `Jas :`.
    // The AST is untouched, so emission stays byte-verbatim.
    const derived =
      beat.speaker.length === 0
        ? /^([A-Z][A-Za-z0-9_]*)\s*:\s*(.+)$/.exec(beat.text)
        : null;
    const speaker = beat.speaker || derived?.[1] || "";
    const text = derived?.[2]?.trim() || beat.text;
    return {
      type: "dialogue_line",
      height: beatHeight(beat),
      spec: {
        ...data,
        label: text,
        speaker,
        text,
        expression: expressionTag
          ? expressionTag.value.length > 0
            ? expressionTag.value
            : expressionTag.key
          : undefined,
        tags: beat.tags
          .filter((tag) => tag !== expressionTag)
          .map((tag) => (tag.value ? `${tag.key}:${tag.value}` : tag.key)),
        continuationLines: beat.continuationLines,
      },
    };
  }

  if (beat.kind === "choice_hub") {
    return {
      type: "choice_hub",
      height: beatHeight(beat),
      spec: {
        ...data,
        label: "Choice",
        options: beat.options.map((option, index) => ({
          index,
          handleId: optionHandleId(index),
          text: option.text,
          guardExpr: option.guardExpr,
          tagSummary: tagSummary(option.tags),
          jumpTarget: option.inlineJumpTarget ?? "",
          isWired:
            option.body.some(isRenderableBeat) ||
            (option.inlineJumpTarget ?? "").length > 0,
        })),
      },
    };
  }

  if (beat.kind === "condition") {
    const branches: ConditionBranchRow[] = beat.branches.map((branch, index) => ({
      index,
      handleId: branchHandleId(index),
      keyword: branch.branchKind,
      expr: branch.conditionExpr,
      weightPercent: branch.weightPercent,
      isWired: branch.body.some(isRenderableBeat),
    }));
    return {
      type: "condition",
      height: beatHeight(beat),
      spec: {
        ...data,
        label: branches[0]?.expr || (beat.mode === "random_weight" ? "%" : "if"),
        conditionExpr: branches[0]?.expr,
        branches,
      },
    };
  }

  if (beat.kind === "function_call") {
    return {
      type: "function_call",
      height: beatHeight(beat),
      spec: {
        ...data,
        label: beat.rawExpression || beat.callee,
        functionExpr: beat.rawExpression || beat.callee,
      },
    };
  }

  if (beat.kind === "portal_jump") {
    return {
      type: "portal_jump",
      height: beatHeight(beat),
      spec: { ...data, label: beat.targetRaw, targetRaw: beat.targetRaw },
    };
  }

  if (beat.kind === "end_terminal") {
    return {
      type: "end_terminal",
      height: beatHeight(beat),
      spec: { ...data, label: beat.hardStop ? "=> END!" : "=> END" },
    };
  }

  if (beat.kind === "raw_block") {
    return {
      type: "raw_block",
      height: beatHeight(beat),
      spec: { ...data, label: beat.span.rawText.trim() },
    };
  }

  return {
    type: "comment",
    height: beatHeight(beat),
    spec: { ...data, label: beat.text.trim() },
  };
}

/** Places a beat, then stacks its nested groups to the right and centres it. */
function layoutBeat(
  state: LayoutState,
  beat: BeatNode,
  depth: number,
  sectionX: number
): void {
  const x = sectionX + depth * COLUMN_WIDTH;
  state.maxDepth = Math.max(state.maxDepth, depth);
  const ownTop = state.cursorY;
  const { type, spec, height } = beatNodeSpec(beat);
  const groups = childGroups(beat).filter((group) =>
    group.body.some(isRenderableBeat)
  );

  let entryTop: number | null = null;
  let entryBottom: number | null = null;

  for (const group of groups) {
    const before = state.cursorY;
    layoutSequence(state, group.body, depth + 1, sectionX);
    const entry = group.body.find(isRenderableBeat);
    const placedEntry = entry ? state.placed.get(entry.uid) : undefined;
    if (placedEntry) {
      entryTop = entryTop === null ? placedEntry.y : Math.min(entryTop, placedEntry.y);
      entryBottom = entryBottom === null
        ? placedEntry.y + placedEntry.height
        : Math.max(entryBottom, placedEntry.y + placedEntry.height);
    }
    // Empty groups (a fresh `+` insert) still reserve a row so handles never stack.
    if (!entry) {
      state.cursorY = Math.max(state.cursorY, before + ROW_HEIGHT + ROW_GAP);
    }
  }

  const childrenBottom = state.cursorY;
  const y =
    entryTop !== null && entryBottom !== null
      ? Math.max(ownTop, (entryTop + entryBottom) / 2 - height / 2)
      : ownTop;

  place(state, { id: beat.uid, type, data: spec }, x, y, height);
  state.cursorY = Math.max(childrenBottom, y + height + ROW_GAP);

  for (const group of groups) {
    const entry = group.body.find(isRenderableBeat);
    if (!entry) {
      continue;
    }
    pushEdge(state, {
      id: `edge_${beat.uid}_${group.handleId}_${entry.uid}`,
      source: beat.uid,
      sourceHandle: group.handleId,
      target: entry.uid,
      pillKind: group.pillKind,
      pillText: group.pillText,
    });
  }
}

/** Top-to-bottom sequence of beats inside one nesting column. */
function layoutSequence(
  state: LayoutState,
  beats: readonly BeatNode[],
  depth: number,
  sectionX: number
): void {
  let previous: string | null = null;
  for (const beat of beats.filter(isRenderableBeat)) {
    if (previous) {
      pushEdge(state, {
        id: `edge_seq_${previous}_${beat.uid}`,
        source: previous,
        target: beat.uid,
        ...(beat.kind === "function_call" ? { pillKind: "DO" as const } : {}),
      });
    }
    layoutBeat(state, beat, depth, sectionX);
    previous = beat.uid;
  }
}

function findOptionOwner(
  section: TitleSectionNode,
  optionUid: string
): { hubUid: string; handleId: string } | null {
  let found: { hubUid: string; handleId: string } | null = null;
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (found) {
        return;
      }
      if (node.kind === "choice_hub") {
        const index = node.options.findIndex((option) => option.uid === optionUid);
        if (index >= 0) {
          found = { hubUid: node.uid, handleId: optionHandleId(index) };
          return;
        }
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  walk(section.body);
  return found;
}

/** Cross-section `=> target` wires, including inline jump options. */
function buildJumpEdges(
  file: ScriptFileAST,
  state: LayoutState
): void {
  for (const edge of file.edges) {
    if (edge.kind !== "jump") {
      continue;
    }
    const targetId = titleNodeId(edge.targetUid);
    if (!state.placed.has(targetId)) {
      continue;
    }
    const pillText = `=> ${edge.targetUid.split("::")[1] ?? ""}`.trim();
    if (state.placed.has(edge.sourceUid)) {
      pushEdge(state, {
        id: `wire_${edge.id}`,
        source: edge.sourceUid,
        target: targetId,
        pillKind: "JUMP",
        pillText,
      });
      continue;
    }
    // Choice options are rows, not nodes: jump from the owning hub's option handle.
    for (const section of file.sections) {
      const owner = findOptionOwner(section, edge.sourceUid);
      if (!owner) {
        continue;
      }
      pushEdge(state, {
        id: `wire_${edge.id}`,
        source: owner.hubUid,
        sourceHandle: owner.handleId,
        target: targetId,
        pillKind: "JUMP",
        pillText,
      });
    }
  }
}

/**
 * Renders every section of `file` as a fully expanded dialogue tree: speaker
 * lines, tags, choice options, condition branches and nested bodies. Choice
 * options and condition branches each get a dedicated, index-stable source
 * handle (`option-<n>` / `branch-<n>`) so wires never stack on the first one.
 */
export function buildCanvasGraph(
  file: ScriptFileAST | null,
  options: BuildCanvasGraphOptions = {}
): CanvasGraph {
  const collapsed = options.collapsedSections ?? new Set<string>();
  const origin = options.origin ?? { x: 40, y: 40 };
  if (!file) {
    return { nodes: [], edges: [] };
  }

  const state: LayoutState = {
    nodes: [],
    edges: [],
    seenEdgeIds: new Set<string>(),
    placed: new Map<string, Placed>(),
    cursorY: origin.y,
    maxDepth: 0,
  };
  let sectionX = origin.x;

  for (const section of file.sections) {
    const isExpanded = !collapsed.has(section.uid);
    state.cursorY = origin.y;
    state.maxDepth = 0;

    place(
      state,
      {
        id: titleNodeId(section.uid),
        type: "title",
        data: {
          label: section.title,
          title: section.title,
          sectionTitle: section.title,
          beatUid: section.uid,
          beatCount: section.body.filter(isRenderableBeat).length,
          isExpanded,
        },
      },
      sectionX,
      origin.y,
      TITLE_HEIGHT
    );

    if (isExpanded) {
      const beats = section.body.filter(isRenderableBeat);
      const first = beats[0];
      if (first) {
        pushEdge(state, {
          id: `edge_title_${section.uid}_${first.uid}`,
          source: titleNodeId(section.uid),
          target: first.uid,
        });
      }
      layoutSequence(state, beats, 1, sectionX);
    }

    sectionX += (state.maxDepth + 1) * COLUMN_WIDTH + SECTION_GAP;
  }

  buildJumpEdges(file, state);

  return { nodes: state.nodes, edges: state.edges };
}

/**
 * Resolves whether a beat uid is reachable as a rendered node anywhere in the
 * file, including inside nested option/branch bodies.
 */
export function findNodeUidForBeat(
  file: ScriptFileAST,
  beatUid: string
): string | null {
  let found: string | null = null;
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (found) {
        return;
      }
      if (node.uid === beatUid) {
        found = node.uid;
        return;
      }
      if (node.kind === "choice_hub") {
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  for (const section of file.sections) {
    walk(section.body);
    if (found) {
      return found;
    }
  }
  return found;
}
