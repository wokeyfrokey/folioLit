import type {
  BeatNode,
  ChoiceOptionModel,
  ConditionBranch,
  ConditionNode,
  DialogueLineNode,
  FunctionCallNode,
  ImportDirective,
  NarrativeProjectAST,
  PortalJumpNode,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import { lineEndingToString } from "@core/ast/source-span";
import { formatGdArg } from "@core/reflection/typed-params";
import {
  compileTags,
  escapeProseText,
  firstRawLine,
  sanitizeDialogueAlias,
  splitRawLines,
  withColon,
} from "./dialogue-syntax";
import { parseJumpTarget } from "./cst-parser";

export interface EmitDialogueOptions {
  /** Indent unit used ONLY for dirty / synthetic nodes. Defaults to a tab. */
  indentUnit?: string;
}

interface EmitContext {
  file: ScriptFileAST;
  project: NarrativeProjectAST | undefined;
  indentUnit: string;
  lines: string[];
  /** Normalized import path -> alias (existing + auto-injected). */
  aliasByPath: Map<string, string>;
  injectedImports: { path: string; alias: string }[];
}

/**
 * Emits a `.dialogue` file with surgical span preservation:
 *
 * - `span.deleted === true`  -> the `startLine..endLine` range is spliced out.
 * - `span.dirty === false`   -> `span.rawText` is emitted byte-for-byte.
 * - `span.dirty === true`    -> canonical Nathan Hoad syntax is recompiled
 *                               with tab indentation for the node's depth.
 *
 * No layout metadata, JSON, coordinates or studio comments are ever written.
 */
export function emitDialogueFile(
  file: ScriptFileAST,
  project?: NarrativeProjectAST,
  options: EmitDialogueOptions = {}
): string {
  const eol = lineEndingToString(file.lineEnding);
  const indentUnit = options.indentUnit ?? "\t";
  const context: EmitContext = {
    file,
    project,
    indentUnit,
    lines: [],
    aliasByPath: new Map(),
    injectedImports: [],
  };

  registerImports(context);

  for (const directive of file.imports) {
    if (directive.span.deleted) {
      continue;
    }
    context.lines.push(
      directive.span.dirty || directive.span.rawText === ""
        ? compileImportDirective(directive)
        : directive.span.rawText
    );
  }
  for (const injected of context.injectedImports) {
    context.lines.push(`import "${injected.path}" as ${injected.alias}`);
  }

  emitNodes(context.file.preamble, 0, context);

  for (const section of context.file.sections) {
    if (section.span.deleted) {
      continue;
    }
    const sectionRawFirst = firstRawLine(section.span.rawText);
    const headerIndentMatch = /^[ \t]*/.exec(sectionRawFirst);
    const headerIndent = headerIndentMatch ? headerIndentMatch[0] : "";
    context.lines.push(
      section.span.dirty || section.span.rawText === ""
        ? `${headerIndent}~ ${section.title}`.trimEnd()
        : sectionRawFirst
    );
    const countIndentLevels = (ws: string): number => {
      if (ws.length === 0) return 0;
      if (ws.includes("\t")) return (ws.match(/\t/g) ?? []).length;
      const step = context.file.indentUnit.startsWith(" ")
        ? Math.max(1, context.file.indentUnit.length)
        : 2;
      return Math.max(1, Math.round(ws.length / step));
    };
    const firstSpannedBeat = section.body.find(
      (b) => b.kind !== "comment_trivia" && b.span.rawText.trim().length > 0
    );
    let bodyDepth = Math.max(1, countIndentLevels(headerIndent));
    if (firstSpannedBeat) {
      const beatFirst = firstRawLine(firstSpannedBeat.span.rawText);
      const beatIndentMatch = /^[ \t]*/.exec(beatFirst);
      const beatIndent = beatIndentMatch ? beatIndentMatch[0] : "";
      bodyDepth = countIndentLevels(beatIndent);
    }
    emitNodes(section.body, bodyDepth, context);
  }

  const body = context.lines.join(eol);
  if (context.lines.length === 0) {
    return file.hadBom ? "\uFEFF" : "";
  }
  const text = file.trailingNewline === false ? body : `${body}${eol}`;
  return file.hadBom ? `\uFEFF${text}` : text;
}

function emitNodes(
  nodes: readonly BeatNode[],
  depth: number,
  context: EmitContext
): void {
  for (const node of nodes) {
    emitNode(node, depth, context);
  }
}

function emitNode(node: BeatNode, depth: number, context: EmitContext): void {
  if (node.span.deleted) {
    return;
  }

  switch (node.kind) {
    case "dialogue_line":
      context.lines.push(...renderDialogueLine(node, depth, context));
      return;
    case "function_call":
      context.lines.push(
        node.span.dirty || node.span.rawText === ""
          ? compileFunctionCall(node, depth, context)
          : node.span.rawText
      );
      return;
    case "portal_jump":
      context.lines.push(
        node.span.dirty || node.span.rawText === ""
          ? compilePortalJump(node, depth, context)
          : node.span.rawText
      );
      return;
    case "end_terminal":
      context.lines.push(
        node.span.dirty || node.span.rawText === ""
          ? `${indentOf(depth, context)}${node.hardStop ? "=> END!" : "=> END"}`
          : node.span.rawText
      );
      return;
    case "comment_trivia":
      if (node.isBlankLine) {
        context.lines.push(node.span.rawText);
        return;
      }
      context.lines.push(
        node.span.dirty || node.span.rawText === ""
          ? `${indentOf(depth, context)}#${node.text}`.trimEnd()
          : node.span.rawText
      );
      return;
    case "raw_block":
      if (node.span.rawText !== "") {
        context.lines.push(node.span.rawText);
      }
      return;
    case "choice_hub":
      emitChoiceHub(node, depth, context);
      return;
    case "condition":
      emitCondition(node, depth, context);
      return;
  }
}

function emitChoiceHub(
  node: Extract<BeatNode, { kind: "choice_hub" }>,
  depth: number,
  context: EmitContext
): void {
  for (const option of node.options) {
    if (option.span.deleted) {
      continue;
    }
    context.lines.push(
      option.span.dirty || option.span.rawText === ""
        ? compileChoiceOption(option, depth, context)
        : firstRawLine(option.span.rawText)
    );
    const before = context.lines.length;
    emitNodes(option.body, depth + 1, context);
    // A newly emptied option would make Godot Dialogue Manager throw on the
    // bare `-` header (audit item 23): emit an indented placeholder comment.
    if (
      context.lines.length === before &&
      (option.span.dirty ||
        option.span.rawText === "" ||
        option.body.some((beat) => beat.span.deleted))
    ) {
      context.lines.push(
        `${indentOf(depth + 1, context)}# TODO empty branch`
      );
    }
  }
}

function emitCondition(
  node: ConditionNode,
  depth: number,
  context: EmitContext
): void {
  for (const branch of node.branches) {
    if (branch.span.deleted) {
      continue;
    }
    context.lines.push(
      branch.span.dirty || branch.span.rawText === ""
        ? compileBranchHeader(branch, node.mode, depth, context)
        : firstRawLine(branch.span.rawText)
    );
    const beforeBranch = context.lines.length;
    emitNodes(branch.body, depth + 1, context);
    // Same bare-header protection as choice options (audit item 23): a branch
    // that emits nothing (newly emptied or emptied by deletion) gets a
    // placeholder comment so the `if`/`elif`/`else` header is never childless.
    if (
      context.lines.length === beforeBranch &&
      (branch.span.dirty ||
        branch.span.rawText === "" ||
        branch.body.some((beat) => beat.span.deleted))
    ) {
      context.lines.push(
        `${indentOf(depth + 1, context)}# TODO empty branch`
      );
    }
  }
}

function renderDialogueLine(
  node: DialogueLineNode,
  depth: number,
  context: EmitContext
): string[] {
  if (!node.span.dirty && node.span.rawText !== "") {
    return splitRawLines(node.span.rawText);
  }
  const indent = indentOf(depth, context);
  const segments: string[] = [];
  const text = escapeProseText(node.text.replace(/\u00a0/g, " ").trim());
  if (text.length > 0) {
    segments.push(text);
  }
  const tags = compileTags(node.tags);
  if (tags.length > 0) {
    segments.push(tags);
  }
  const speaker = node.speaker.length > 0 ? `${node.speaker}: ` : "";
  const rendered = `${indent}${speaker}${segments.join(" ")}`.trimEnd();
  const lines = [rendered];
  const continuationIndent = indentOf(depth + 1, context);
  for (const continuation of node.continuationLines) {
    lines.push(
      `${continuationIndent}${escapeProseText(continuation.trim())}`.trimEnd()
    );
  }
  return lines;
}

function compileChoiceOption(
  option: ChoiceOptionModel,
  depth: number,
  context: EmitContext
): string {
  const indent = indentOf(depth, context);
  const segments: string[] = [];
  const text = escapeProseText(option.text.trim());
  if (text.length > 0) {
    segments.push(text);
  }
  const tags = compileTags(option.tags);
  if (tags.length > 0) {
    segments.push(tags);
  }
  let line =
    segments.length > 0 ? `${indent}- ${segments.join(" ")}` : `${indent}-`;
  if (option.guardExpr.trim().length > 0) {
    line += ` [if ${option.guardExpr.trim()}]`;
  }
  if (option.inlineJumpTarget !== null) {
    line += ` => ${compileJumpTarget(option.inlineJumpTarget, context)}`;
  }
  return line.trimEnd();
}

function compileBranchHeader(
  branch: ConditionBranch,
  mode: ConditionNode["mode"],
  depth: number,
  context: EmitContext
): string {
  const indent = indentOf(depth, context);
  if (mode === "random_weight") {
    const weight = branch.weight ?? 1;
    return weight > 1 ? `${indent}%${weight}` : `${indent}%`;
  }
  if (branch.branchKind === "else") {
    return `${indent}else:`;
  }
  return `${indent}${branch.branchKind} ${withColon(branch.conditionExpr)}`;
}

function compileFunctionCall(
  node: FunctionCallNode,
  depth: number,
  context: EmitContext
): string {
  const indent = indentOf(depth, context);
  const raw = node.rawExpression.trim();
  if (raw.length > 0) {
    return `${indent}${raw}`;
  }
  if (node.isSetMutation) {
    return `${indent}set ${node.callee} = ${formatGdArg(node.args[0] ?? "")}`.trimEnd();
  }
  return `${indent}do ${node.callee}(${node.args.map(formatGdArg).join(", ")})`;
}

function compilePortalJump(
  node: PortalJumpNode,
  depth: number,
  context: EmitContext
): string {
  const indent = indentOf(depth, context);
  // Subroutine jumps keep their `<` marker (audit item 51).
  return `${indent}${node.subroutine ? "=><" : "=>"} ${compileJumpTarget(node.targetRaw, context)}`;
}

function compileJumpTarget(raw: string, context: EmitContext): string {
  const parsed = parseJumpTarget(raw);
  if (parsed.file === undefined) {
    return raw;
  }
  const alias = context.aliasByPath.get(normalizePath(parsed.file));
  if (alias === undefined) {
    return raw;
  }
  return `${alias}/${parsed.title}`;
}

function compileImportDirective(directive: ImportDirective): string {
  return `import "${directive.path}" as ${directive.alias}`;
}

function indentOf(depth: number, context: EmitContext): string {
  return context.indentUnit.repeat(Math.max(0, depth));
}

/**
 * Resolves (and if necessary auto-injects) `import "<res://...>" as alias`
 * headers for dirty cross-file jumps, including filenames containing spaces,
 * apostrophes or parentheses and duplicate filenames across folders.
 */
function registerImports(context: EmitContext): void {
  const usedAliases = new Set<string>();

  for (const directive of context.file.imports) {
    context.aliasByPath.set(normalizePath(directive.path), directive.alias);
    usedAliases.add(directive.alias.toLowerCase());
  }

  forEachNode(context.file, (node) => {
    if (node.kind !== "portal_jump" || !node.span.dirty) {
      return;
    }
    if (node.targetFile === undefined || node.targetTitle === undefined) {
      return;
    }
    ensureImport(node.targetFile, context, usedAliases);
  });

  forEachNode(context.file, (node) => {
    if (node.kind !== "choice_hub") {
      return;
    }
    for (const option of node.options) {
      if (!option.span.dirty || option.inlineJumpTarget === null) {
        continue;
      }
      const parsed = parseJumpTarget(option.inlineJumpTarget);
      if (parsed.file !== undefined) {
        ensureImport(parsed.file, context, usedAliases);
      }
    }
  });
}

function ensureImport(
  targetFile: string,
  context: EmitContext,
  usedAliases: Set<string>
): void {
  const normalized = normalizePath(targetFile);
  if (context.aliasByPath.has(normalized)) {
    return;
  }

  const baseName = basename(targetFile);
  const duplicateCount = context.project
    ? Object.values(context.project.files).filter(
        (file) => file.fileName.toLowerCase() === baseName.toLowerCase()
      ).length
    : 0;

  let alias = sanitizeDialogueAlias(baseName);
  if (duplicateCount > 1) {
    const folderHint = sanitizeDialogueAlias(parentDirectory(targetFile));
    alias = `${alias}_${folderHint}`;
  }
  let unique = alias;
  let suffix = 2;
  while (usedAliases.has(unique.toLowerCase())) {
    unique = `${alias}_${suffix}`;
    suffix += 1;
  }

  const path = toResPath(targetFile);
  usedAliases.add(unique.toLowerCase());
  context.aliasByPath.set(normalized, unique);
  context.injectedImports.push({ path, alias: unique });
}

function toResPath(targetFile: string): string {
  return targetFile.startsWith("res://")
    ? targetFile
    : `res://${targetFile.replace(/^\/+/, "")}`;
}

function normalizePath(path: string): string {
  return path
    .replace(/^res:\/\//i, "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
}

function basename(path: string): string {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  return segments[segments.length - 1] ?? path;
}

function parentDirectory(path: string): string {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  return segments.length >= 2 ? (segments[segments.length - 2] ?? "") : "";
}

/** Depth-first traversal of every beat node (choice/condition bodies included). */
export function forEachNode(
  file: ScriptFileAST,
  visit: (node: BeatNode) => void
): void {
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      visit(node);
      if (node.kind === "choice_hub") {
        for (const option of node.options) {
          walk(option.body);
        }
      } else if (node.kind === "condition") {
        for (const branch of node.branches) {
          walk(branch.body);
        }
      }
    }
  };
  walk(file.preamble);
  for (const section of file.sections) {
    walk(section.body);
  }
}
