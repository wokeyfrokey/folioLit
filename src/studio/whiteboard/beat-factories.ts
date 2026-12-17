/**
 * Pure AST factories for beats spawned from the whiteboard.
 *
 * Everything here is plain TypeScript: no React, no React Flow, no driver
 * imports. Given a file AST (plus the workspace schema for reflection-backed
 * defaults) each factory returns a NEW ScriptFileAST, so the App-level state
 * owner stays the only place that touches `setProject`.
 */
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedFunction } from "@core/ast/schema-contract";
import { insertBeatAtTarget, type QuickCreateTarget } from "@core/beat-mutations";
import { formatGdArg, splitTopLevelArgs } from "@core/reflection/typed-params";
import { findBeatInFile, insertBeatAfter } from "./beat-mutations";

/** Beat kinds the unified quick-create menu can spawn. */
export type QuickInsertKind =
  | "dialogue_line"
  | "choice_hub"
  | "condition"
  | "function_call"
  | "portal_jump"
  | "end_terminal"
  | "comment_trivia";

/** Counts existing beats of a kind (nested bodies included) for deterministic uids. */
export function countBeatsOfKind(file: ScriptFileAST, kind: string): number {
  let total = 0;
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      if (node.kind === kind) total += 1;
      if (node.kind === "choice_hub") {
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  walk(file.preamble);
  for (const section of file.sections) walk(section.body);
  return total;
}

/**
 * Builds the kind-specific seed beat the quick-insert menu spawns: uids are
 * deterministic (`fileId::kind::count`), spans are dirty so the emitter keeps
 * them, and reflected schema data supplies sensible defaults (first speaker
 * that differs from the previous line, first variable for a condition, the
 * first function's typed defaults, the second section as a jump target).
 *
 * Returns `file` unchanged when the workspace has no schema — the same call
 * used to bail before touching state.
 */
export function createQuickInsertBeatAtTarget(
  file: ScriptFileAST,
  target: QuickCreateTarget,
  kind: QuickInsertKind,
  schema: ProjectSchema | null
): { file: ScriptFileAST; createdBeatUid: string | null } {
  if (!schema) return { file, createdBeatUid: null };

  const speakers = schema.characters.map((c) => c.speaker);
  const firstVar = schema.apiContract?.variables[0];
  const firstFn = schema.apiContract?.functions[0];

  const makeSpan = (rawText: string) => ({
    startLine: 0,
    endLine: 0,
    rawText,
    dirty: true,
    indentUnit: file.indentUnit,
    lineEnding: file.lineEnding,
  });

  const sourceBeat =
    target.kind === "after_beat" ? findBeatInFile(file, target.sourceUid) : null;
  const prevSpeaker =
    sourceBeat?.kind === "dialogue_line" ? sourceBeat.speaker : undefined;
  const nextSpeaker =
    speakers.find((s) => s !== prevSpeaker) ?? prevSpeaker ?? "Narrator";

  const uid = `${file.fileId}::${kind}::${countBeatsOfKind(file, kind)}`;
  let newBeat: BeatNode;

  if (kind === "dialogue_line") {
    newBeat = {
      uid,
      kind: "dialogue_line",
      speaker: nextSpeaker,
      text: "New line...",
      continuationLines: [],
      tags: [],
      span: makeSpan(`${nextSpeaker}: New line...`),
    };
  } else if (kind === "choice_hub") {
    newBeat = {
      uid,
      kind: "choice_hub",
      options: [0, 1].map((index) => ({
        uid: `${uid}::option::${index}`,
        text: `Option ${index + 1}`,
        tags: [],
        guardExpr: "",
        inlineJumpTarget: null,
        body: [],
        span: makeSpan(`- Option ${index + 1}`),
      })),
      span: makeSpan("- Option 1\n- Option 2"),
    };
  } else if (kind === "condition") {
    const expr = firstVar
      ? `${firstVar.singleton}.${firstVar.name} >= 1`
      : "true";
    newBeat = {
      uid,
      kind: "condition",
      mode: "conditional",
      branches: [
        {
          branchKind: "if",
          conditionExpr: expr,
          body: [],
          span: makeSpan(`if ${expr}`),
        },
        {
          branchKind: "else",
          conditionExpr: "",
          body: [],
          span: makeSpan("else"),
        },
      ],
      span: makeSpan(`if ${expr}\n\tNarrator: ...\nelse\n\tNarrator: ...`),
    };
  } else if (kind === "function_call") {
    const args = firstFn
      ? firstFn.params.map(
          (p) => p.defaultValue ?? (p.type === "String" ? '""' : "0")
        )
      : [];
    const callee = firstFn
      ? `${firstFn.singleton}.${firstFn.name}`
      : "do_action";
    const rawCall = `do ${callee}(${args.map(formatGdArg).join(", ")})`;
    newBeat = {
      uid,
      kind: "function_call",
      callee,
      args,
      rawExpression: rawCall,
      isSetMutation: false,
      span: makeSpan(rawCall),
    };
  } else if (kind === "portal_jump") {
    const targetTitle =
      file.sections[1]?.title ?? file.sections[0]?.title ?? "start";
    newBeat = {
      uid,
      kind: "portal_jump",
      targetRaw: targetTitle,
      targetTitle,
      span: makeSpan(`=> ${targetTitle}`),
    };
  } else if (kind === "comment_trivia") {
    newBeat = {
      uid,
      kind: "comment_trivia",
      text: "Writer note...",
      isBlankLine: false,
      span: makeSpan("# Writer note..."),
    };
  } else {
    newBeat = {
      uid,
      kind: "end_terminal",
      hardStop: false,
      span: makeSpan("=> END"),
    };
  }

  const nextFile = insertBeatAtTarget(file, target, newBeat);
  return {
    file: nextFile,
    createdBeatUid: nextFile === file ? null : uid,
  };
}

export function createQuickInsertBeat(
  file: ScriptFileAST,
  sourceNodeId: string,
  kind: QuickInsertKind,
  schema: ProjectSchema | null
): ScriptFileAST {
  return createQuickInsertBeatAtTarget(
    file,
    { kind: "after_beat", sourceUid: sourceNodeId },
    kind,
    schema
  ).file;
}

/**
 * Splices a reflected function call next to an anchor beat. The typed
 * configurator supplies a fully-formed call; a bare drop falls back to an
 * empty `callee()` — either way the argument list is split on top-level commas
 * only, so `"a, b"` and `[1, 2]` survive as single arguments.
 */
export function createFunctionCallBeat(
  file: ScriptFileAST,
  sourceNodeId: string,
  fn: ReflectedFunction,
  callExpression?: string,
  position: "before" | "after" = "after"
): ScriptFileAST {
  const callee = `${fn.singleton}.${fn.name}`;
  const callExpr = callExpression?.trim() || `${callee}()`;
  const inner = callExpr.slice(callExpr.indexOf("(") + 1, callExpr.lastIndexOf(")"));
  const args = inner.trim() === "" ? [] : splitTopLevelArgs(inner);

  const rawText = `do ${callee}(${args.join(", ")})`;
  const newBeat: BeatNode = {
    uid: `${file.fileId}::function_call::${countBeatsOfKind(file, "function_call")}`,
    kind: "function_call",
    callee,
    args,
    rawExpression: rawText,
    isSetMutation: false,
    span: {
      startLine: 0,
      endLine: 0,
      rawText,
      dirty: true,
      indentUnit: file.indentUnit,
      lineEnding: file.lineEnding,
    },
  };

  return insertBeatAfter(file, sourceNodeId, newBeat, position);
}

/**
 * The bottom `+` on a dialogue card: appends a real, independent
 * `dialogue_line` beat directly after the anchor (the card's `lastBeatUid`),
 * inheriting that beat's speaker so `dad: hello` grows into `dad: ...`.
 * The new row carries its own uid, tags and dirty span — never wrapped
 * continuation text — and canvas grouping re-joins it into the same card
 * automatically on the next projection.
 */
export function createAppendedDialogueBeat(
  file: ScriptFileAST,
  previousBeatUid: string
): ScriptFileAST {
  const anchor = findBeatInFile(file, previousBeatUid);
  if (!anchor || anchor.kind !== "dialogue_line") {
    return file;
  }

  const text = "…";
  const rawText =
    anchor.speaker.length > 0 ? `${anchor.speaker}: ${text}` : text;
  const newBeat: BeatNode = {
    uid: `${file.fileId}::dialogue_line::${countBeatsOfKind(file, "dialogue_line")}`,
    kind: "dialogue_line",
    speaker: anchor.speaker,
    text,
    continuationLines: [],
    tags: [],
    span: {
      startLine: 0,
      endLine: 0,
      rawText,
      dirty: true,
      indentUnit: file.indentUnit,
      lineEnding: file.lineEnding,
    },
  };

  return insertBeatAfter(file, previousBeatUid, newBeat, "after");
}
