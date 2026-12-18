import type {
  BeatNode,
  ChoiceOptionModel,
  ConditionBranch,
  DialogueLineNode,
  ScriptFileAST,
  TitleSectionNode,
} from "@core/ast/narrative-ast";
import {
  findDanglingPortals,
  findUnreachableSections,
} from "@core/beat-mutations";
import {
  JUMP_CHANNEL_OFFSET,
  JUMP_CHANNEL_WIDTH,
  SEQUENCE_GAP_Y,
  boundsOf,
  isStubKey,
  layoutChain,
  type Bounds,
  type LayoutNode,
  type PlacedBox,
} from "./tree-layout";

/**
 * Pure, React-free projection of a `ScriptFileAST` into whiteboard nodes and
 * wires. Keeping this out of `WhiteboardCanvas.tsx` makes full-tree rendering,
 * section expansion and per-branch handle isolation unit-testable.
 *
 * Geometry comes from `tree-layout.ts`: sequences descend, forks open lanes to
 * the right, and every card is placed from a recursive bounding box, so a
 * multi-option choice never stacks its siblings and no branch body lands on top
 * of the beat that follows it.
 */

export const TITLE_NODE_PREFIX = "title_";
/** Sections are laid out side by side; this is the clear space between lanes. */
export const SECTION_GAP = 260;

export function optionHandleId(index: number): string {
  return `option-${index}`;
}

export function branchHandleId(index: number): string {
  return `branch-${index}`;
}

export function titleNodeId(sectionUid: string): string {
  return `${TITLE_NODE_PREFIX}${sectionUid}`;
}

export function isTitleNodeId(nodeId: string): boolean {
  return nodeId.startsWith(TITLE_NODE_PREFIX);
}

/**
 * The tag the canvas presents as a line's facial expression: an explicit
 * `[#expression:Smirk]` / `[#expr:Smirk]` pair, or Dialogue Manager's bare
 * `[#Smirk]`. Shared by rendering and mutation so an edit always targets the
 * slot the writer is looking at.
 */
export function findExpressionTag<T extends { key: string; value: string }>(
  tags: readonly T[]
): T | undefined {
  return (
    tags.find((tag) => tag.key === "expression" || tag.key === "expr") ??
    tags.find((tag) => tag.value.length === 0)
  );
}

/**
 * `Jas [#Smirk]: hello` is legal Dialogue Manager syntax, but the strict
 * `^Name:` speaker regex cannot see a name that a tag precedes, so the parser
 * returns an empty speaker with `Jas : hello` as the prose. This recovers the
 * identity for display *and* for editing (so a canvas edit of such a line writes
 * a real speaker instead of typing into the prose). The AST itself is only
 * changed when the writer actually edits, keeping emission byte-verbatim.
 */
export function deriveDialogueIdentity(beat: {
  speaker: string;
  text: string;
}): { speaker: string; text: string; derived: boolean } {
  if (beat.speaker.length > 0) {
    return { speaker: beat.speaker, text: beat.text, derived: false };
  }
  const match = /^([A-Z][A-Za-z0-9_]*)\s*:\s*(.+)$/.exec(beat.text);
  if (!match) {
    return { speaker: "", text: beat.text, derived: false };
  }
  return { speaker: match[1] ?? "", text: (match[2] ?? "").trim(), derived: true };
}

/** The section a canvas node belongs to (`title_<uid>` nodes carry their own). */
export function sectionUidForBeat(file: ScriptFileAST, beatUid: string): string | null {
  if (isTitleNodeId(beatUid)) {
    return beatUid.slice(TITLE_NODE_PREFIX.length);
  }
  for (const section of file.sections) {
    if (containsBeat(section.body, (beat) => beat.uid === beatUid)) {
      return section.uid;
    }
  }
  return null;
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
  /** Option uid, so inline edits address the exact row of the exact hub. */
  optionUid: string;
}

export interface ConditionBranchRow {
  index: number;
  handleId: string;
  keyword: "if" | "elif" | "else" | "random_weight";
  expr: string;
  weightPercent?: number;
  isWired: boolean;
}

/**
 * One rendered line inside a grouped dialogue card. Consecutive
 * `dialogue_line` beats of the same body project into a single card whose
 * `beats` rows each carry the *real* beat identity, so speaker/tag/prose
 * edits, row removal and quick-insert always address the exact AST node.
 * This is pure canvas projection: the CST (`sections[].body`) keeps one
 * independent beat per line, and parse/emit stay byte-identical.
 */
export interface DialogueBeatRow {
  uid: string;
  speaker: string;
  text: string;
  /** Portrait expression value rendered by the pill ("" when none). */
  expression: string;
  /** Tag key holding the expression, so pill edits round-trip to that slot. */
  expressionTagKey?: string;
  /** Rendered tags, e.g. `blur:0.4` (expression tag excluded). */
  tags: string[];
  /** Wrapped continuation lines belonging to this row's bubble only. */
  continuationLines: string[];
  /** True when the beat was authored in-studio (dirty span) vs parsed. */
  dirty: boolean;
}

export interface CanvasNodeData extends Record<string, unknown> {
  label: string;
  beatUid?: string;
  speaker?: string;
  expression?: string;
  /** AST tag key the expression pill edits (`dialogue_line` only). */
  expressionTagKey?: string;
  tags?: string[];
  text?: string;
  continuationLines?: string[];
  title?: string;
  targetRaw?: string;
  conditionExpr?: string;
  functionExpr?: string;
  options?: ChoiceOptionRow[];
  branches?: ConditionBranchRow[];
  /**
   * Grouped dialogue card: every consecutive `dialogue_line` beat of the run,
   * in file order. Single-line cards omit it (legacy fields describe the row).
   */
  beats?: DialogueBeatRow[];
  /**
   * Uid of the LAST beat in a grouped card. Incoming wires target the card
   * id (= first beat); quick-insert, bottom-append and lower-half drops must
   * anchor here so new beats join the end of the conversation, not line 1.
   */
  lastBeatUid?: string;
  sectionTitle?: string;
  beatCount?: number;
  isExpanded?: boolean;
  /** True for the `~ start` section header: rendered with a START entry badge. */
  isStart?: boolean;
  /** Section uid this card lives in (used by the table of contents + TOC focus). */
  ownerSection?: string;
  /** Set on portal_jump nodes whose target section no longer exists in the file. */
  missingTarget?: string;
  /** True on non-start sections with 0 incoming intra-file jumps (info-only). */
  isUnreachable?: boolean;
}

export interface CanvasNodeSpec {
  id: string;
  type: CanvasNodeType;
  position: { x: number; y: number };
  /**
   * Footprint the layout engine reserved for this card. The canvas applies it as
   * an explicit node size so what was measured is what is rendered — the only way
   * the zero-overlap guarantee survives a long line of prose.
   */
  width: number;
  height: number;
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
  /**
   * Cross-section `=> target` wire: routed through a dedicated vertical channel
   * (`channelX`) instead of a diagonal bezier that would cut through the cards
   * sitting between the two sections.
   */
  isLongJump?: boolean;
  channelX?: number;
  /** True when this sequential edge connects two adjacent DialogueLineNode cards in the same parent body. */
  canMergeDialogue?: boolean;
  upperLastBeatUid?: string;
  lowerFirstBeatUid?: string;
}

export interface CanvasGraph {
  nodes: CanvasNodeSpec[];
  edges: CanvasEdgeSpec[];
  /**
   * Recursive bounding box of everything placed, in flow coordinates. The
   * canvas uses it for the clamped auto-fit so opening a file always centres
   * the tree instead of dumping the writer at 0,0.
   */
  bounds: Bounds;
}

export interface BuildCanvasGraphOptions {
  /** Section uids the writer explicitly collapsed. Everything renders expanded. */
  collapsedSections?: ReadonlySet<string>;
  origin?: { x: number; y: number };
}

/** Card footprints. Height estimates must be >= rendered content height. */
const SIZE = {
  title: { width: 252, height: 76 },
  // A dialogue card always shows: speaker row, prose area (2 rows minimum),
  // expression + tag row. Extra continuation lines and tag wraps add to it.
  dialogue: { width: 292, height: 138 },
  choice: { width: 296, height: 56 },
  condition: { width: 304, height: 56 },
  function: { width: 300, height: 56 },
  portal: { width: 240, height: 56 },
  end: { width: 210, height: 60 },
  comment: { width: 240, height: 40 },
  raw: { width: 252, height: 96 },
} as const;

const OPTION_ROW_HEIGHT = 58;
const BRANCH_ROW_HEIGHT = 54;
const CONTINUATION_ROW_HEIGHT = 20;
const TAG_ROW_HEIGHT = 20;
/** Prose rows the inline editor renders: 2 + up to 2 continuation lines. */
export const MAX_VISIBLE_CONTINUATION = 2;
/**
 * Approx characters per prose line at the card's text-xs width. The inline
 * editor auto-grows to its real content; the layout must reserve at least the
 * same height, so both sides go through `dialogueProseRows` with this shared,
 * deliberately conservative wrap width (slight over-reserve = blank space,
 * under-reserve = clipped dialogue — never acceptable).
 */
const PROSE_COLUMNS = 42;
/** Hard cap so a pathological wall of text can't produce a monster card. */
const MAX_PROSE_ROWS = 10;
/** Clearance for controls that protrude past the card border (+ pill, + rim). */
const DIALOGUE_BOTTOM_CLEARANCE = 14;
const DIALOGUE_RIGHT_CLEARANCE = 14;

/** Prose the card renders for a beat: text plus its continuation lines. */
function beatProse(beat: {
  text: string;
  continuationLines: readonly string[];
}): string {
  return [beat.text, ...beat.continuationLines].filter(Boolean).join("\n");
}

/**
 * Rows the auto-grown prose area will occupy: one per stored line plus one per
 * visual wrap. Layout (`beatSize`, `groupedDialogueHeight`) and the DOM
 * (`InlineProse` min height) both call this so boxes never fight content.
 */
export function dialogueProseRows(prose: string): number {
  const visual = prose
    .split("\n")
    .reduce(
      (acc, line) => acc + Math.max(1, Math.ceil(line.length / PROSE_COLUMNS)),
      0
    );
  return Math.max(2, Math.min(visual, MAX_PROSE_ROWS));
}
/** Tag pills that fit on the expression row before it wraps. */
const TAG_WRAP_THRESHOLD = 3;
/**
 * Stacked-row geometry for grouped dialogue cards. Every row shows its own
 * speaker line, 2-row prose area and tag/expression row; rows share the card
 * padding, and the card reserves a footer strip for the bottom `+`.
 */
export const DIALOGUE_DIVIDER_HEIGHT = 10;
const DIALOGUE_ROW_BASE_HEIGHT = 94;
const DIALOGUE_CARD_PADDING = 28;
const DIALOGUE_APPEND_ROW_HEIGHT = 18;
/** Vertical rhythm between beats; also the layout engine's sequence gap. */
export const BEAT_STEP_Y = SEQUENCE_GAP_Y;

interface LayoutCtx {
  nodes: CanvasNodeSpec[];
  edges: CanvasEdgeSpec[];
  seenEdgeIds: Set<string>;
  boxes: Map<string, PlacedBox>;
  danglingPortals?: ReadonlyMap<string, string>;
}

interface ChildGroup {
  handleId: string;
  pillKind: CanvasPillKind;
  pillText: string;
  body: readonly BeatNode[];
}

function beatSize(node: BeatNode): { width: number; height: number } {
  switch (node.kind) {
    case "dialogue_line": {
      // Mirrors the inline editor's own geometry: auto-grown prose rows (one
      // per stored line + wrap, shared `dialogueProseRows`), one tag row that
      // wraps past 3 extra tags, plus clearance for the straddling bottom
      // `+ next line` pill and the right-edge quick-insert circle.
      const rows = dialogueProseRows(beatProse(node));
      const tagCount = node.tags.filter((tag) => tag !== findExpressionTag(node.tags)).length;
      return {
        width: SIZE.dialogue.width + DIALOGUE_RIGHT_CLEARANCE,
        height:
          SIZE.dialogue.height +
          (rows - 2) * CONTINUATION_ROW_HEIGHT +
          (tagCount > TAG_WRAP_THRESHOLD ? TAG_ROW_HEIGHT : 0) +
          DIALOGUE_BOTTOM_CLEARANCE,
      };
    }
    case "choice_hub":
      return {
        width: SIZE.choice.width,
        height: SIZE.choice.height + Math.max(1, node.options.length) * OPTION_ROW_HEIGHT,
      };
    case "condition":
      return {
        width: SIZE.condition.width,
        height:
          SIZE.condition.height + Math.max(1, node.branches.length) * BRANCH_ROW_HEIGHT,
      };
    case "comment_trivia":
      return { width: SIZE.comment.width, height: node.isBlankLine ? 24 : SIZE.comment.height };
    case "function_call":
      return { width: SIZE.function.width, height: SIZE.function.height };
    case "portal_jump":
      return { width: SIZE.portal.width, height: SIZE.portal.height };
    case "end_terminal":
      return { width: SIZE.end.width, height: SIZE.end.height };
    case "raw_block":
      return { width: SIZE.raw.width, height: SIZE.raw.height };
    default:
      return { width: SIZE.comment.width, height: SIZE.comment.height };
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

function containsBeat(
  nodes: readonly BeatNode[],
  predicate: (node: BeatNode) => boolean
): boolean {
  for (const node of nodes) {
    if (predicate(node)) {
      return true;
    }
    if (node.kind === "choice_hub") {
      for (const option of node.options) {
        if (containsBeat(option.body, predicate)) return true;
      }
    } else if (node.kind === "condition") {
      for (const branch of node.branches) {
        if (containsBeat(branch.body, predicate)) return true;
      }
    }
  }
  return false;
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

function pushEdge(ctx: LayoutCtx, edge: CanvasEdgeSpec): void {
  if (ctx.seenEdgeIds.has(edge.id)) {
    return;
  }
  ctx.seenEdgeIds.add(edge.id);
  ctx.edges.push(edge);
}

function beatNodeData(beat: BeatNode): {
  type: CanvasNodeType;
  data: CanvasNodeData;
} {
  const data: CanvasNodeData = { label: "", beatUid: beat.uid };

  if (beat.kind === "dialogue_line") {
    const expressionTag = findExpressionTag(beat.tags);
    const identity = deriveDialogueIdentity(beat);
    return {
      type: "dialogue_line",
      data: {
        ...data,
        label: identity.text,
        speaker: identity.speaker,
        text: identity.text,
        expression: expressionTag
          ? expressionTag.value.length > 0
            ? expressionTag.value
            : expressionTag.key
          : undefined,
        /** Which tag slot holds the expression so canvas edits round-trip it. */
        expressionTagKey: expressionTag?.key,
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
      data: {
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
          optionUid: option.uid,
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
      data: {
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
      data: {
        ...data,
        label: beat.rawExpression || beat.callee,
        functionExpr: beat.rawExpression || beat.callee,
      },
    };
  }

  if (beat.kind === "portal_jump") {
    return {
      type: "portal_jump",
      data: { ...data, label: beat.targetRaw, targetRaw: beat.targetRaw },
    };
  }

  if (beat.kind === "end_terminal") {
    return {
      type: "end_terminal",
      data: { ...data, label: beat.hardStop ? "=> END!" : "=> END" },
    };
  }

  if (beat.kind === "raw_block") {
    return { type: "raw_block", data: { ...data, label: beat.span.rawText.trim() } };
  }

  return { type: "comment", data: { ...data, label: beat.text.trim() } };
}

/** One projected row of a grouped dialogue card, from a real AST beat. */
function rowForBeat(beat: DialogueLineNode): DialogueBeatRow {
  const expressionTag = findExpressionTag(beat.tags);
  const identity = deriveDialogueIdentity(beat);
  return {
    uid: beat.uid,
    speaker: identity.speaker,
    text: identity.text,
    expression: expressionTag
      ? expressionTag.value.length > 0
        ? expressionTag.value
        : expressionTag.key
      : "",
    ...(expressionTag ? { expressionTagKey: expressionTag.key } : {}),
    tags: beat.tags
      .filter((tag) => tag !== expressionTag)
      .map((tag) => (tag.value ? `${tag.key}:${tag.value}` : tag.key)),
    continuationLines: beat.continuationLines,
    dirty: beat.span.dirty,
  };
}

/**
 * Reserved height for a stacked card: shared padding + one block per row
 * (speaker line, prose rows incl. capped continuations, tag row incl. wraps)
 * + a divider between rows + the bottom `+` strip. Estimates must stay >=
 * rendered content so the zero-overlap guarantee holds on grouped cards too.
 */
function groupedDialogueHeight(beats: readonly DialogueLineNode[]): number {
  let rows = 0;
  for (const beat of beats) {
    const proseRows = dialogueProseRows(beatProse(beat));
    const extraTags = beat.tags.filter(
      (tag) => tag !== findExpressionTag(beat.tags)
    ).length;
    rows +=
      DIALOGUE_ROW_BASE_HEIGHT +
      (proseRows - 2) * CONTINUATION_ROW_HEIGHT +
      (extraTags > TAG_WRAP_THRESHOLD ? TAG_ROW_HEIGHT : 0);
  }
  return (
    DIALOGUE_CARD_PADDING +
    rows +
    (beats.length - 1) * DIALOGUE_DIVIDER_HEIGHT +
    DIALOGUE_APPEND_ROW_HEIGHT +
    DIALOGUE_BOTTOM_CLEARANCE
  );
}

/**
 * One position in a laid-out sequence: either a single beat, or a run of two
 * or more consecutive `dialogue_line` beats projected into one taller card.
 * The unit's canvas id is always the FIRST beat's uid; incoming wires, edges
 * and TOC teleports all key off it while the run's beats stay individual.
 */
export type LayoutUnit =
  | { kind: "single"; id: string; beat: BeatNode }
  | { kind: "group"; id: string; beats: readonly DialogueLineNode[] };

/** Groups consecutive dialogue runs of a body into layout units. Pure. */
export function layoutUnits(beats: readonly BeatNode[]): LayoutUnit[] {
  const units: LayoutUnit[] = [];
  let run: DialogueLineNode[] = [];
  const flush = (): void => {
    if (run.length === 0) {
      return;
    }
    if (run.length === 1) {
      const only = run[0]!;
      units.push({ kind: "single", id: only.uid, beat: only });
    } else {
      units.push({ kind: "group", id: run[0]!.uid, beats: run });
    }
    run = [];
  };
  for (const beat of beats) {
    if (beat.kind === "dialogue_line") {
      run.push(beat);
    } else if (beat.kind === "comment_trivia" && beat.isBlankLine) {
      flush();
    } else {
      flush();
      units.push({ kind: "single", id: beat.uid, beat });
    }
  }
  flush();
  return units;
}

/** Canvas node id the given beat renders as, honouring grouped dialogue runs. */
function nodeIdForBeatInUnits(
  units: readonly LayoutUnit[],
  beatUid: string
): string | null {
  for (const unit of units) {
    if (unit.kind === "group") {
      if (unit.beats.some((beat) => beat.uid === beatUid)) {
        return unit.id;
      }
    } else if (unit.id === beatUid) {
      return unit.id;
    }
  }
  return null;
}

/**
 * Builds the grouped card. Legacy single-row fields (speaker/text/expression/
 * tags/…) mirror the FIRST row so every existing consumer — TOC labels, the
 * inline-edit tests, diagnostics — keeps reading the same shape; the stacked
 * rows arrive through `beats`, and `lastBeatUid` re-anchors outgoing wiring.
 */
function dialogueGroupNodeData(
  beats: readonly DialogueLineNode[]
): CanvasNodeData {
  const first = beats[0]!;
  const { data } = beatNodeData(first);
  return {
    ...data,
    beats: beats.map(rowForBeat),
    lastBeatUid: beats[beats.length - 1]!.uid,
  };
}

/**
 * Turns one beat into a layout node, recursing into its fork bodies first so the
 * parent's lane reservations are based on true subtree extents.
 */
function toLayoutNode(
  ctx: LayoutCtx,
  beat: BeatNode,
  ownerSection: string
): LayoutNode {
  const { type, data } = beatNodeData(beat);
  const baseSize = beatSize(beat);
  const missingTarget = ctx.danglingPortals?.get(beat.uid);
  const width = baseSize.width;
  const height = missingTarget ? baseSize.height + 42 : baseSize.height;
  ctx.nodes.push({
    id: beat.uid,
    type,
    position: { x: 0, y: 0 },
    width,
    height,
    data: {
      ...data,
      ownerSection,
      ...(missingTarget ? { missingTarget } : {}),
    },
  });

  const lanes = childGroups(beat).map((group) =>
    // Keep every fork — an empty `- Option` still reserves its own column so the
    // writer can type into it without the tree reflowing sideways.
    layoutUnits(group.body).map((unit) =>
      toLayoutUnit(ctx, unit, ownerSection)
    )
  );

  return { id: beat.uid, width, height, lanes };
}

/** Single beat or grouped dialogue card — one layout node either way. */
function toLayoutUnit(
  ctx: LayoutCtx,
  unit: LayoutUnit,
  ownerSection: string
): LayoutNode {
  if (unit.kind === "single") {
    return toLayoutNode(ctx, unit.beat, ownerSection);
  }
  const height = groupedDialogueHeight(unit.beats);
  const width = SIZE.dialogue.width + DIALOGUE_RIGHT_CLEARANCE;
  ctx.nodes.push({
    id: unit.id,
    type: "dialogue_line",
    position: { x: 0, y: 0 },
    width,
    height,
    data: { ...dialogueGroupNodeData(unit.beats), ownerSection },
  });
  // A dialogue run never forks: its lanes are the rows' own wires downstream.
  return { id: unit.id, width, height };
}

function isDialogueUnit(unit: LayoutUnit | null): boolean {
  if (!unit) return false;
  return unit.kind === "group" || (unit.kind === "single" && unit.beat.kind === "dialogue_line");
}

function lastBeatUidOfUnit(unit: LayoutUnit): string {
  if (unit.kind === "group") {
    return unit.beats[unit.beats.length - 1]!.uid;
  }
  return unit.beat.uid;
}

/** Sequence wires + per-handle fork wires for one laid-out chain of beats. */
function wireChain(
  ctx: LayoutCtx,
  beats: readonly BeatNode[],
  from: string | null,
  fromHandle?: string,
  fromPill?: { kind: CanvasPillKind; text: string }
): void {
  const units = layoutUnits(beats);
  let previous = from;
  let previousUnit: LayoutUnit | null = null;
  let first = true;

  for (const unit of units) {
    if (previous) {
      if (first && fromHandle && fromPill) {
        pushEdge(ctx, {
          id: `edge_${previous}_${fromHandle}_${unit.id}`,
          source: previous,
          sourceHandle: fromHandle,
          target: unit.id,
          pillKind: fromPill.kind,
          pillText: fromPill.text,
        });
      } else {
        const canMergeDialogue =
          isDialogueUnit(previousUnit) && isDialogueUnit(unit);
        pushEdge(ctx, {
          id: `edge_seq_${previous}_${unit.id}`,
          source: previous,
          target: unit.id,
          ...(unit.kind === "single" && unit.beat.kind === "function_call"
            ? { pillKind: "DO" as const }
            : {}),
          ...(canMergeDialogue && previousUnit
            ? {
                canMergeDialogue: true,
                upperLastBeatUid: lastBeatUidOfUnit(previousUnit),
                lowerFirstBeatUid: unit.id,
              }
            : {}),
        });
      }
    }
    if (unit.kind === "single") {
      for (const group of childGroups(unit.beat)) {
        if (!group.body.some(isRenderableBeat)) {
          continue;
        }
        // Each fork's body is its own recursive chain, wired from its index handle.
        wireChain(ctx, group.body, unit.id, group.handleId, {
          kind: group.pillKind,
          text: group.pillText,
        });
      }
    }
    previous = unit.id;
    previousUnit = unit;
    first = false;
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

/**
 * Cross-section `=> target` wires, including inline jump options. Each jump gets
 * its own routing channel x so parallel long jumps never share a corridor.
 */
/**
 * Places the jump trunk OUTSIDE every card the corridor could clip: right of
 * both endpoint cards, then pushed past each obstacle that crosses the trunk
 * band, the exit run (source row) or the entry run (target row). Backward
 * jumps (`=> after_section_1` written in a later section) previously parked
 * the trunk just right of the TARGET column, so the vertical drop cut through
 * every section in between — the loop now clears the whole span. Monotonic
 * rightward growth with a bounded pass count keeps layout deterministic.
 */
function routeChannelX(
  boxes: Map<string, PlacedBox>,
  sourceId: string,
  targetId: string,
  sourceBox: PlacedBox,
  targetBox: PlacedBox,
  startX?: number
): number {
  const CLEAR = 28;
  // The label pill sits ON the trunk and is up to ~150px wide; no foreign
  // card may fall inside that envelope, so the trunk band clears a wider box
  // than the bare wire needs.
  const PILL = 84;
  let x = Math.max(
    startX ?? 0,
    Math.max(
      sourceBox.x + sourceBox.width,
      targetBox.x + targetBox.width
    ) + JUMP_CHANNEL_OFFSET
  );
  const bandY0 = Math.min(sourceBox.y, targetBox.y) - 12;
  const bandY1 =
    Math.max(sourceBox.y + sourceBox.height, targetBox.y + targetBox.height) + 12;
  const overlapsBand = (b: PlacedBox, y0: number, y1: number) =>
    b.y < y1 && b.y + b.height > y0;
  for (let pass = 0; pass < 32; pass++) {
    let moved = false;
    for (const [id, b] of boxes) {
      if (id === sourceId || id === targetId) continue;
      // Trunk band: any card inside the corridor+pill envelope gets skirted.
      if (b.x < x + PILL && b.x + b.width > x - PILL && overlapsBand(b, bandY0, bandY1)) {
        x = Math.max(x, b.x + b.width + PILL);
        moved = true;
        continue;
      }
      // Exit run: cards between the source card and the trunk, on its row.
      if (
        b.x < x &&
        b.x + b.width > sourceBox.x + sourceBox.width + 2 &&
        overlapsBand(b, sourceBox.y - 6, sourceBox.y + sourceBox.height + 6)
      ) {
        x = Math.max(x, b.x + b.width + CLEAR);
        moved = true;
        continue;
      }
      // Entry run: cards between the trunk and the target card, on its row.
      if (
        b.x < x &&
        b.x + b.width > targetBox.x + targetBox.width + 2 &&
        b.x > targetBox.x - 2 &&
        overlapsBand(b, targetBox.y - 6, targetBox.y + targetBox.height + 6)
      ) {
        x = Math.max(x, b.x + b.width + CLEAR);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return x;
}

function buildJumpEdges(
  file: ScriptFileAST,
  ctx: LayoutCtx,
  sectionChannels: Map<string, { x: number; used: number }>
): void {
  const occupiedChannels: number[] = [];
  for (const edge of file.edges) {
    if (edge.kind !== "jump") {
      continue;
    }
    const targetId = titleNodeId(edge.targetUid);
    const targetBox = ctx.boxes.get(targetId);
    if (!targetBox) {
      continue;
    }
    const pillText = `=> ${edge.targetUid.split("::")[1] ?? ""}`.trim();

    let sourceId: string | null = null;
    let sourceHandle: string | undefined;
    if (ctx.boxes.has(edge.sourceUid)) {
      sourceId = edge.sourceUid;
    } else {
      for (const section of file.sections) {
        const owner = findOptionOwner(section, edge.sourceUid);
        if (owner) {
          sourceId = owner.hubUid;
          sourceHandle = owner.handleId;
          break;
        }
      }
    }
    if (!sourceId || !ctx.boxes.has(sourceId)) {
      continue;
    }

    // Obstacle-free trunk, shared by every jump aimed at the same section.
    const sourceBox = ctx.boxes.get(sourceId)!;
    const routed = routeChannelX(
      ctx.boxes,
      sourceId,
      targetId,
      sourceBox,
      targetBox
    );
    const prev = sectionChannels.get(edge.targetUid);
    const sharesBase = !!prev && Math.abs(prev.x - routed) < 64;
    // Staggered siblings re-run the obstacle sweep so their label envelopes
    // clear cards too, not just the first trunk.
    let channelX = sharesBase
      ? routeChannelX(
          ctx.boxes,
          sourceId,
          targetId,
          sourceBox,
          targetBox,
          prev!.x + prev!.used * JUMP_CHANNEL_WIDTH
        )
      : routed;
    // No two trunks — even for different targets — may visually merge.
    while (
      occupiedChannels.some((cx) => Math.abs(cx - channelX) < JUMP_CHANNEL_WIDTH / 2)
    ) {
      channelX = routeChannelX(
        ctx.boxes,
        sourceId,
        targetId,
        sourceBox,
        targetBox,
        channelX + JUMP_CHANNEL_WIDTH
      );
    }
    occupiedChannels.push(channelX);
    sectionChannels.set(edge.targetUid, {
      x: sharesBase ? prev!.x : channelX,
      used: (prev?.used ?? 0) + 1,
    });

    pushEdge(ctx, {
      id: `wire_${edge.id}`,
      source: sourceId,
      ...(sourceHandle ? { sourceHandle } : {}),
      target: targetId,
      pillKind: "JUMP",
      pillText,
      isLongJump: true,
      channelX,
    });
  }
}

/**
 * Renders every section of `file` as a fully expanded dialogue tree: speaker
 * lines, tags, choice options, condition branches and nested bodies. Each section
 * is one lane: its `~ title` header on top and the beat sequence descending
 * underneath it, with every fork opening a labelled lane to the right. Choice
 * options and condition branches each get a dedicated, index-stable source
 * handle (`option-<n>` / `branch-<n>`) so wires never stack on the first one,
 * and every card is placed from a recursive subtree box so nothing overlaps.
 */
export function buildCanvasGraph(
  file: ScriptFileAST | null,
  options: BuildCanvasGraphOptions = {}
): CanvasGraph {
  const collapsed = options.collapsedSections ?? new Set<string>();
  const origin = options.origin ?? { x: 40, y: 40 };
  if (!file) {
    return { nodes: [], edges: [], bounds: { x: 0, y: 0, width: 0, height: 0 } };
  }

  const danglingPortals = new Map(
    findDanglingPortals(file).map((d) => [d.beatUid, d.targetTitle])
  );
  const unreachableSectionUids = new Set(
    findUnreachableSections(file).map((s) => s.uid)
  );
  const ctx: LayoutCtx & { danglingPortals?: ReadonlyMap<string, string> } = {
    nodes: [],
    edges: [],
    seenEdgeIds: new Set<string>(),
    boxes: new Map<string, PlacedBox>(),
    danglingPortals,
  };
  const sectionChannels = new Map<string, { x: number; used: number }>();

  let sectionX = origin.x;
  // Layout nodes are pushed top-down while the tree is walked, so positions are
  // patched from the boxes the layout engine returns, afterwards.
  const pending: { id: string; box: PlacedBox }[] = [];

  for (const section of file.sections) {
    const isExpanded = !collapsed.has(section.uid);

    ctx.nodes.push({
      id: titleNodeId(section.uid),
      type: "title",
      position: { x: sectionX, y: origin.y },
      width: SIZE.title.width,
      height: SIZE.title.height,
      data: {
        label: section.title,
        title: section.title,
        sectionTitle: section.title,
        beatUid: section.uid,
        beatCount: section.body.filter(isRenderableBeat).length,
        isExpanded,
        isStart: section.title === "start",
        isUnreachable: unreachableSectionUids.has(section.uid),
        ownerSection: section.uid,
      },
    });
    pending.push({
      id: titleNodeId(section.uid),
      box: { x: sectionX, y: origin.y, width: SIZE.title.width, height: SIZE.title.height },
    });

    const units = layoutUnits(section.body);
    const chain: LayoutNode[] = [];
    if (isExpanded) {
      for (const unit of units) {
        chain.push(toLayoutUnit(ctx, unit, section.uid));
      }
      const first = units[0];
      if (first) {
        pushEdge(ctx, {
          id: `edge_title_${section.uid}_${first.id}`,
          source: titleNodeId(section.uid),
          target: first.id,
        });
      }
      wireChain(ctx, section.body, null);
    }

    // Header on top, sequence descending directly below it in the same column,
    // so a section reads top-to-bottom like the screenplay it stands for.
    const laid = layoutChain(
      chain,
      sectionX,
      origin.y + SIZE.title.height + SEQUENCE_GAP_Y
    );

    for (const [id, box] of laid.boxes) {
      if (isStubKey(id)) {
        continue;
      }
      pending.push({ id, box });
    }
    const right = Math.max(
      sectionX + SIZE.title.width,
      laid.extent.x + laid.extent.width
    );
    sectionChannels.set(section.uid, { x: right + JUMP_CHANNEL_OFFSET, used: 0 });
    // Sections advance by their true subtree width, keeping lanes apart.
    sectionX = right + SECTION_GAP;
  }

  const index = new Map(ctx.nodes.map((node) => [node.id, node]));
  const placed: PlacedBox[] = [];
  for (const { id, box } of pending) {
    const node = index.get(id);
    if (node) {
      node.position = { x: box.x, y: box.y };
      placed.push(box);
    }
  }
  ctx.boxes = new Map(pending.map(({ id, box }) => [id, box]));

  buildJumpEdges(file, ctx, sectionChannels);

  return { nodes: ctx.nodes, edges: ctx.edges, bounds: boundsOf(placed) };
}

/**
 * Resolves the CANVAS NODE id a beat renders as, anywhere in the file,
 * including inside nested option/branch bodies. Beats grouped into a
 * consecutive dialogue run resolve to that card's id (the run's first uid),
 * so TOC teleport, diagnostics and simulator highlighting always find the
 * rendered card even though each row stays its own AST beat.
 */
export function findNodeUidForBeat(
  file: ScriptFileAST,
  beatUid: string
): string | null {
  let found: string | null = null;
  const scan = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (found) {
        return;
      }
      if (!isRenderableBeat(node)) {
        continue;
      }
      const hit = nodeIdForBeatInUnits(layoutUnits(nodes), beatUid);
      if (hit) {
        found = hit;
        return;
      }
      if (node.kind === "choice_hub") {
        for (const option of node.options) scan(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) scan(branch.body);
      }
    }
  };
  scan(file.preamble);
  if (found) {
    return found;
  }
  for (const section of file.sections) {
    scan(section.body);
    if (found) {
      return found;
    }
  }
  return found;
}

/* ------------------------------------------------------------------ TOC --- */

export type TocEntryKind =
  | "dialogue"
  | "choice"
  | "condition"
  | "function"
  | "jump"
  | "end"
  | "comment"
  | "raw";

export interface TocEntry {
  /** Canvas node id the panel teleports the camera to. */
  nodeId: string;
  kind: TocEntryKind;
  label: string;
  /** Secondary line: expression tags, branch counts, guard conditions. */
  detail?: string;
  /**
   * Extra stacked lines grouped under this entry's card (grouped dialogue
   * run of n beats reports n-1). Renders as a `+N lines` badge.
   */
  extraLines?: number;
  ownerSection: string;
}

export interface TocSection {
  /** Canvas id of the section header card (`~ title`). */
  nodeId: string;
  sectionUid: string;
  title: string;
  isStart: boolean;
  beatCount: number;
  entries: TocEntry[];
}

function truncate(text: string, max = 64): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function tocEntryFor(beat: BeatNode, ownerSection: string): TocEntry | null {
  const base = { nodeId: beat.uid, ownerSection };
  switch (beat.kind) {
    case "dialogue_line": {
      const identity = deriveDialogueIdentity(beat);
      const detail = beat.tags
        .map((tag) => (tag.value ? `#${tag.key}:${tag.value}` : `#${tag.key}`))
        .join(" ");
      return {
        ...base,
        kind: "dialogue",
        label: `${identity.speaker || "Narrator"}: ${truncate(identity.text, 52)}`,
        ...(detail ? { detail } : {}),
      };
    }
    case "choice_hub":
      return {
        ...base,
        kind: "choice",
        label: `◆ Choice: ${beat.options.map((o) => truncate(o.text, 22)).join(" / ")}`,
        detail: `${beat.options.length} option${beat.options.length === 1 ? "" : "s"}`,
      };
    case "condition": {
      const keywords = beat.branches.map((branch) =>
        branch.branchKind === "random_weight" ? "%" : branch.branchKind
      );
      return {
        ...base,
        kind: "condition",
        label: `◇ ${beat.branches[0]?.conditionExpr || beat.mode}`.slice(0, 72),
        detail: keywords.join(" / "),
      };
    }
    case "function_call":
      return {
        ...base,
        kind: "function",
        label: `ƒ ${truncate(beat.rawExpression || beat.callee, 58)}`,
      };
    case "portal_jump":
      return { ...base, kind: "jump", label: `➔ ${beat.targetRaw}` };
    case "end_terminal":
      return {
        ...base,
        kind: "end",
        label: beat.hardStop ? "■ END! (hard stop)" : "■ END",
      };
    case "comment_trivia":
      return { ...base, kind: "comment", label: `# ${truncate(beat.text, 56)}` };
    case "raw_block":
      return { ...base, kind: "raw", label: `⬛ ${truncate(beat.span.rawText, 56)}` };
    default:
      return null;
  }
}

/**
 * Writer-facing table of contents for the open file: one collapsible block per
 * `~ section`, listing its top-level beats (dialogue lines, choice hubs,
 * condition gates, jumps and terminals) with the canvas node id each entry
 * teleports to. Pure and React-free so the panel and its tests share one source.
 */
export function buildTableOfContents(file: ScriptFileAST | null): TocSection[] {
  if (!file) {
    return [];
  }
  const flatten = (
    beats: readonly BeatNode[],
    ownerSection: string,
    out: TocEntry[]
  ): void => {
    for (const unit of layoutUnits(beats)) {
      // A grouped dialogue run lists once: opening line + a "+N lines" badge,
      // because every row shares the single canvas card it teleports to.
      if (unit.kind === "group") {
        const entry = tocEntryFor(unit.beats[0]!, ownerSection);
        if (entry) {
          out.push({ ...entry, extraLines: unit.beats.length - 1 });
        }
        continue;
      }
      const beat = unit.beat;
      const entry = tocEntryFor(beat, ownerSection);
      if (entry) {
        out.push(entry);
      }
      // Nested bodies (choice options, if/elif/else branches) contain real beats
      // that exist as canvas nodes, so they must be teleportable from the TOC.
      if (beat.kind === "choice_hub") {
        for (const option of beat.options) {
          flatten(option.body, ownerSection, out);
        }
      } else if (beat.kind === "condition") {
        for (const branch of beat.branches) {
          flatten(branch.body, ownerSection, out);
        }
      }
    }
  };
  return file.sections.map((section) => {
    const entries: TocEntry[] = [];
    flatten(section.body, section.uid, entries);
    return {
      nodeId: titleNodeId(section.uid),
      sectionUid: section.uid,
      title: section.title,
      isStart: section.title === "start",
      beatCount: entries.length,
      entries,
    };
  });
}

