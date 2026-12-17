import type {
  BeatNode,
  ChoiceHubNode,
  ChoiceOptionModel,
  CommentTriviaNode,
  ConditionBranch,
  ConditionNode,
  DialogueLineNode,
  EdgeKind,
  EdgeModel,
  EndTerminalNode,
  FunctionCallNode,
  ImportDirective,
  PortalJumpNode,
  RawBlockNode,
  ScriptFileAST,
  SemanticUid,
  TitleSectionNode,
} from "@core/ast/narrative-ast";
import { buildSemanticUid } from "@core/ast/narrative-ast";
import type { LineEnding, SourceSpan } from "@core/ast/source-span";
import {
  createFreshSpan,
  detectIndentStyle,
  detectLineEnding,
  lineEndingToString,
} from "@core/ast/source-span";
import type { ParseFileInput } from "@core/ports/dialect-driver.port";
import {
  extractInlineTags,
  isExoticGdscriptLine,
  isSpeakerLine,
  isStructuralLine,
  matchImportDirective,
  parseChoiceLine,
  splitSpeaker,
} from "./dialogue-syntax";

const PREAMBLE_SCOPE = "__preamble__";

interface CstLine {
  index: number;
  raw: string;
  indent: string;
  depth: number;
  content: string;
}

export interface ParsedJumpTarget {
  file: string | undefined;
  title: string;
}

/**
 * Splits `=> alias/title`, `=> File/title` and `=> folder/File.dialogue/title`
 * into an optional file reference and the trailing title.
 */
export function parseJumpTarget(targetRaw: string): ParsedJumpTarget {
  const segments = targetRaw
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  const last = segments[segments.length - 1];
  if (segments.length <= 1 || last === undefined) {
    return { file: undefined, title: last ?? targetRaw.trim() };
  }
  return { file: segments.slice(0, -1).join("/"), title: last };
}

/**
 * Lossless, two-pass Nathan Hoad v4.2.0 `.dialogue` parser.
 *
 * Pass 1 lexes the raw file into physical lines (preserving every byte,
 * line ending and indentation run) and classifies structural trivia.
 * Pass 2 projects that CST into the engine-agnostic Universal Narrative AST,
 * attaching a verbatim `SourceSpan` to every node.
 */
class DialogueFileParser {
  private readonly input: ParseFileInput;
  private readonly lines: CstLine[];
  private readonly eol: string;
  private readonly lineEnding: LineEnding;
  private readonly indentStyle: "tabs" | "spaces";
  private readonly indentUnit: string;
  private readonly trailingNewline: boolean;
  private readonly hadBom: boolean;
  private readonly occurrences = new Map<string, number>();
  private readonly imports: ImportDirective[] = [];
  private readonly preamble: BeatNode[] = [];
  private readonly sections: TitleSectionNode[] = [];
  private cursor = 0;

  constructor(input: ParseFileInput) {
    this.input = input;
    // UTF-8 BOM tolerance (audit item 50): parse on the BOM-stripped text so
    // a leading \uFEFF never breaks line-1 `~ start` / `using` recognition.
    // The flag is carried on the AST so re-emission keeps the file
    // byte-identical when untouched.
    this.hadBom = input.rawText.charCodeAt(0) === 0xfeff;
    const source = this.hadBom ? input.rawText.slice(1) : input.rawText;
    this.lineEnding = detectLineEnding(source);
    this.eol = lineEndingToString(this.lineEnding);
    const detectedIndent = detectIndentStyle(source);
    this.indentStyle = detectedIndent.style;
    this.indentUnit = detectedIndent.unit;
    this.trailingNewline = source.length > 0 && source.endsWith(this.eol);
    this.lines = lexLines(source, this.eol);
  }

  parse(): ScriptFileAST {
    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]!;
      if (this.tryParseImport(line)) {
        continue;
      }
      if (isTitleLine(line.content)) {
        this.parseSection();
        continue;
      }
      const before = this.cursor;
      const nodes = this.parseBeats(0, PREAMBLE_SCOPE);
      if (this.cursor === before) {
        this.cursor += 1;
      }
      this.preamble.push(...nodes);
    }

    const file: ScriptFileAST = {
      fileId: this.input.fileId,
      folderId: this.input.folderId,
      fileName: this.input.fileName,
      repoPath: this.input.repoPath,
      baseBlobSha: this.input.baseBlobSha,
      lineEnding: this.lineEnding,
      indentStyle: this.indentStyle,
      indentUnit: this.indentUnit,
      imports: this.imports,
      preamble: this.preamble,
      sections: this.sections,
      edges: [],
      dirty: false,
      trailingNewline: this.trailingNewline,
      hadBom: this.hadBom,
      baselineText: this.input.baselineText ?? this.input.rawText,
    };
    file.edges = buildEdges(file);
    return file;
  }

  private tryParseImport(line: CstLine): boolean {
    if (!line.content.startsWith("import ")) {
      return false;
    }
    const directive = matchImportDirective(line.content);
    if (!directive) {
      return false;
    }
    this.imports.push({
      path: directive.path,
      alias: directive.alias,
      span: this.span(line.index, line.index),
    });
    this.cursor += 1;
    return true;
  }

  private parseSection(): void {
    const line = this.lines[this.cursor]!;
    const title = line.content.replace(/^~\s?/, "").trim();
    const uid = this.nextUid(title, "title_section");
    const start = this.cursor;
    this.cursor += 1;
    const body = this.parseBeats(0, title);
    const end = Math.max(start, this.cursor - 1);
    this.sections.push({
      kind: "title_section",
      uid,
      title,
      body,
      span: this.span(start, end),
    });
  }

  private parseBeats(minDepth: number, scope: string): BeatNode[] {
    const nodes: BeatNode[] = [];
    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]!;
      const content = line.content;

      if (isTitleLine(content)) {
        break;
      }
      if (content.trim() === "") {
        nodes.push(this.buildBlankLine(line, scope));
        this.cursor += 1;
        continue;
      }
      if (line.depth < minDepth) {
        break;
      }
      if (content.startsWith("#")) {
        nodes.push(this.buildComment(line, scope));
        this.cursor += 1;
        continue;
      }
      if (/^(if|elif|else)\b/.test(content)) {
        nodes.push(this.parseCondition(line.depth, scope));
        continue;
      }
      if (/^%\d*\s*$/.test(content)) {
        nodes.push(this.parseRandomBlock(line.depth, scope));
        continue;
      }
      if (/^-(?:\s|$)/.test(content)) {
        nodes.push(this.parseChoiceHub(line.depth, scope));
        continue;
      }
      if (content.startsWith("=>")) {
        nodes.push(this.parseJump(line, scope));
        continue;
      }
      if (/^(?:\$>|using\b)/.test(content)) {
        // DM4 `$>` mutation lines and top-level `using <Namespace>` directives
        // are recognized (audit item 52): preserved verbatim as raw blocks so
        // they never masquerade as dialogue and never break section discovery.
        nodes.push(this.parseRawBlock(line, scope));
        continue;
      }
      if (/^(do|call|set|emit|wait|speed)\b/.test(content)) {
        nodes.push(this.parseFunctionCall(line, scope));
        this.cursor += 1;
        continue;
      }
      if (isExoticGdscriptLine(content)) {
        nodes.push(this.parseRawBlock(line, scope));
        continue;
      }
      nodes.push(this.parseDialogueLine(line, scope));
    }
    return nodes;
  }

  private parseCondition(depth: number, scope: string): ConditionNode {
    const uid = this.nextUid(scope, "condition");
    const start = this.cursor;
    const branches: ConditionBranch[] = [];

    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]!;
      if (line.depth !== depth) {
        break;
      }
      const match = /^(if|elif|else)\b\s*(.*)$/.exec(line.content);
      if (!match) {
        break;
      }
      const keyword = match[1] ?? "";
      const rawExpr = (match[2] ?? "").trim();
      const headerIndex = line.index;
      this.cursor += 1;
      const body = this.parseBeats(depth + 1, scope);
      const end = Math.max(headerIndex, this.cursor - 1);
      const branchKind: ConditionBranch["branchKind"] =
        keyword === "else" ? "else" : keyword === "elif" ? "elif" : "if";
      branches.push({
        branchKind,
        conditionExpr:
          branchKind === "else" ? "" : stripTrailingColon(rawExpr),
        body,
        span: this.span(headerIndex, end),
      });
    }

    const end = Math.max(start, this.cursor - 1);
    return {
      kind: "condition",
      uid,
      mode: "conditional",
      branches,
      span: this.span(start, end),
    };
  }

  private parseRandomBlock(depth: number, scope: string): ConditionNode {
    const uid = this.nextUid(scope, "condition");
    const start = this.cursor;
    const drafts: { weight: number; body: BeatNode[]; span: SourceSpan }[] =
      [];

    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]!;
      if (line.depth !== depth) {
        break;
      }
      const match = /^%(\d*)\s*$/.exec(line.content);
      if (!match) {
        break;
      }
      const rawWeight = match[1] ?? "";
      const parsedWeight =
        rawWeight === "" ? 1 : Number.parseInt(rawWeight, 10);
      const weight = Number.isFinite(parsedWeight)
        ? Math.max(1, parsedWeight)
        : 1;
      const headerIndex = line.index;
      this.cursor += 1;
      const body = this.parseBeats(depth + 1, scope);
      const end = Math.max(headerIndex, this.cursor - 1);
      drafts.push({ weight, body, span: this.span(headerIndex, end) });
    }

    const total = drafts.reduce((sum, draft) => sum + draft.weight, 0);
    let allocated = 0;
    const branches: ConditionBranch[] = drafts.map((draft, index) => {
      const isLast = index === drafts.length - 1;
      const weightPercent = isLast
        ? 100 - allocated
        : Math.round((draft.weight / total) * 100);
      allocated += weightPercent;
      return {
        branchKind: "random_weight",
        conditionExpr: "",
        weight: draft.weight,
        weightPercent,
        body: draft.body,
        span: draft.span,
      };
    });

    const end = Math.max(start, this.cursor - 1);
    return {
      kind: "condition",
      uid,
      mode: "random_weight",
      branches,
      span: this.span(start, end),
    };
  }

  private parseChoiceHub(depth: number, scope: string): ChoiceHubNode {
    const hubUid = this.nextUid(scope, "choice_hub");
    const start = this.cursor;
    const options: ChoiceOptionModel[] = [];

    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]!;
      if (line.depth !== depth || !/^-(?:\s|$)/.test(line.content)) {
        break;
      }
      const parsed = parseChoiceLine(line.content);
      const headerIndex = line.index;
      this.cursor += 1;
      const body = this.parseBeats(depth + 1, scope);
      const end = Math.max(headerIndex, this.cursor - 1);
      options.push({
        uid: this.nextUid(scope, "choice_option"),
        text: parsed.text,
        tags: parsed.tags,
        guardExpr: parsed.guardExpr,
        inlineJumpTarget: parsed.inlineJumpTarget,
        body,
        span: this.span(headerIndex, end),
      });
    }

    const end = Math.max(start, this.cursor - 1);
    return {
      kind: "choice_hub",
      uid: hubUid,
      options,
      span: this.span(start, end),
    };
  }

  private parseDialogueLine(line: CstLine, scope: string): DialogueLineNode {
    const headerIndex = line.index;
    const split = splitSpeaker(line.content);
    const extracted = extractInlineTags(split.text);
    this.cursor += 1;

    const continuationLines: string[] = [];
    while (this.cursor < this.lines.length) {
      const next = this.lines[this.cursor]!;
      if (next.content.trim() === "" || next.depth <= line.depth) {
        break;
      }
      if (
        isStructuralLine(next.content) ||
        isSpeakerLine(next.content) ||
        next.content.startsWith("[")
      ) {
        break;
      }
      continuationLines.push(next.content.trimEnd());
      this.cursor += 1;
    }

    const end = Math.max(headerIndex, this.cursor - 1);
    return {
      kind: "dialogue_line",
      uid: this.nextUid(scope, "dialogue_line"),
      speaker: split.speaker,
      text: extracted.text,
      continuationLines,
      tags: extracted.tags,
      span: this.span(headerIndex, end),
    };
  }

  private parseJump(line: CstLine, scope: string): BeatNode {
    // `=>< target` is Nathan Hoad's subroutine (call-return) jump: the same
    // target grammar as `=>`, but the `<` marker must survive the round-trip
    // (audit item 51).
    const isSubroutine = /^=><[^>]/.test(line.content);
    const target = line.content.replace(/^=><?\s*/, "").trim();
    this.cursor += 1;

    if (!isSubroutine && (target === "END" || target === "END!")) {
      const terminal: EndTerminalNode = {
        kind: "end_terminal",
        uid: this.nextUid(scope, "end_terminal"),
        hardStop: target === "END!",
        span: this.span(line.index, line.index),
      };
      return terminal;
    }

    const parsed = parseJumpTarget(target);
    const jump: PortalJumpNode = {
      kind: "portal_jump",
      uid: this.nextUid(scope, "portal_jump"),
      targetRaw: target,
      span: this.span(line.index, line.index),
    };
    if (isSubroutine) {
      jump.subroutine = true;
    }
    if (parsed.file !== undefined) {
      jump.targetFile = parsed.file;
    }
    if (parsed.title.length > 0) {
      jump.targetTitle = parsed.title;
    }
    return jump;
  }

  private parseFunctionCall(line: CstLine, scope: string): FunctionCallNode {
    const content = line.content;
    const match = /^(do|call|set|emit|wait|speed)\b\s*(.*)$/.exec(content);
    const prefix = match?.[1] ?? "do";
    const rest = match?.[2] ?? "";
    const identifier = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(rest)?.[1];
    return {
      kind: "function_call",
      uid: this.nextUid(scope, "function_call"),
      callee: identifier ?? prefix,
      rawExpression: content,
      args: extractArgs(rest),
      isSetMutation: prefix === "set",
      span: this.span(line.index, line.index),
    };
  }

  private parseRawBlock(line: CstLine, scope: string): RawBlockNode {
    const start = this.cursor;
    const headerDepth = line.depth;
    this.cursor += 1;
    while (this.cursor < this.lines.length) {
      const next = this.lines[this.cursor]!;
      if (next.content.trim() === "") {
        this.cursor += 1;
        continue;
      }
      if (next.depth <= headerDepth) {
        break;
      }
      this.cursor += 1;
    }
    const end = Math.max(start, this.cursor - 1);
    return {
      kind: "raw_block",
      uid: this.nextUid(scope, "raw_block"),
      reason: "exotic_gdscript",
      span: this.span(start, end),
    };
  }

  private buildComment(line: CstLine, scope: string): CommentTriviaNode {
    return {
      kind: "comment_trivia",
      uid: this.nextUid(scope, "comment_trivia"),
      text: line.content.slice(1),
      isBlankLine: false,
      span: this.span(line.index, line.index),
    };
  }

  private buildBlankLine(line: CstLine, scope: string): CommentTriviaNode {
    return {
      kind: "comment_trivia",
      uid: this.nextUid(scope, "comment_trivia"),
      text: "",
      isBlankLine: true,
      span: this.span(line.index, line.index),
    };
  }

  private span(start: number, end: number): SourceSpan {
    const rawText = this.lines
      .slice(start, end + 1)
      .map((line) => line.raw)
      .join(this.eol);
    return createFreshSpan(
      start,
      end,
      rawText,
      this.indentUnit,
      this.lineEnding
    );
  }

  private nextUid(scope: string, nodeKind: string): SemanticUid {
    const key = `${scope}::${nodeKind}`;
    const occurrence = this.occurrences.get(key) ?? 0;
    this.occurrences.set(key, occurrence + 1);
    return buildSemanticUid(
      this.input.folderSlug,
      this.input.fileName,
      scope,
      nodeKind,
      occurrence
    );
  }
}


function isTitleLine(content: string): boolean {
  return /^~(?:\s|$)/.test(content);
}

function stripTrailingColon(value: string): string {
  return value.endsWith(":")
    ? value.slice(0, -1).trimEnd()
    : value.trimEnd();
}

function extractArgs(expression: string): string[] {
  const open = expression.indexOf("(");
  if (open < 0) {
    return [];
  }
  // Split the call body respecting strings and nested parens, so a quoted
  // argument containing commas survives as ONE arg (audit item 22).
  const args: string[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let current = "";
  for (let i = open + 1; i < expression.length; i += 1) {
    const ch = expression[i]!;
    if (inString) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      current += ch;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      if (depth === 0) {
        // Closing paren of the call itself.
        break;
      }
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) {
    args.push(current.trim());
  }
  return args.filter((argument) => argument.length > 0);
}

function lexLines(rawText: string, eol: string): CstLine[] {
  if (rawText === "") {
    return [];
  }
  const parts = rawText.split(eol);
  if (rawText.endsWith(eol)) {
    parts.pop();
  }
  return parts.map((raw, index) => {
    const indent = /^[ \t]*/.exec(raw)?.[0] ?? "";
    return {
      index,
      raw,
      indent,
      depth: indent.length,
      content: raw.slice(indent.length),
    };
  });
}

/**
 * Builds sequential, choice, condition, random-weight, fallthrough, jump and
 * loop/back-edge relationships. Branch tails converge onto a single shared
 * downstream UID (zero subtree duplication).
 */
export function buildEdges(file: ScriptFileAST): EdgeModel[] {
  const edges: EdgeModel[] = [];
  const sectionRanks = new Map<string, number>();
  const sectionByTitle = new Map<string, TitleSectionNode>();
  file.sections.forEach((section, rank) => {
    sectionRanks.set(section.uid, rank);
    const key = section.title.toLowerCase();
    if (!sectionByTitle.has(key)) {
      sectionByTitle.set(key, section);
    }
  });

  let sequence = 0;
  const add = (
    sourceUid: string,
    targetUid: string,
    kind: EdgeKind,
    extra: Partial<EdgeModel> = {}
  ): void => {
    if (sourceUid === targetUid) {
      return;
    }
    const duplicate = edges.some(
      (edge) =>
        edge.sourceUid === sourceUid &&
        edge.targetUid === targetUid &&
        edge.kind === kind
    );
    if (duplicate) {
      return;
    }
    sequence += 1;
    edges.push({
      id: `edge-${sequence}`,
      sourceUid,
      targetUid,
      kind,
      isBackEdge: false,
      ...extra,
    });
  };

  const resolveLocal = (
    targetRaw: string
  ): { section: TitleSectionNode; rank: number } | null => {
    const parsed = parseJumpTarget(targetRaw);
    if (parsed.file !== undefined) {
      // Cross-file jumps are resolved by the workspace linter, which owns the
      // full project AST; a single file cannot know its siblings.
      return null;
    }
    const section = sectionByTitle.get(parsed.title.toLowerCase());
    if (!section) {
      return null;
    }
    return { section, rank: sectionRanks.get(section.uid) ?? 0 };
  };

  const walk = (
    nodes: BeatNode[],
    followingUid: string | null,
    sectionRank: number
  ): void => {
    let following = followingUid;
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index]!;

      if (node.kind === "choice_hub") {
        for (const option of node.options) {
          const entry = firstUid(option.body);
          const resolved = option.inlineJumpTarget
            ? resolveLocal(option.inlineJumpTarget)
            : null;
          if (entry) {
            add(node.uid, entry, "choice", {
              label: option.text,
              guardExpr: option.guardExpr || undefined,
            });
          } else if (resolved) {
            add(node.uid, resolved.section.uid, "choice", {
              label: option.text,
              guardExpr: option.guardExpr || undefined,
              isBackEdge: resolved.rank <= sectionRank,
            });
          }
          if (resolved) {
            add(option.uid, resolved.section.uid, "jump", {
              guardExpr: option.guardExpr || undefined,
              isBackEdge: resolved.rank <= sectionRank,
            });
          }
          walk(option.body, following, sectionRank);
        }
      } else if (node.kind === "condition") {
        for (const branch of node.branches) {
          const kind: EdgeKind =
            node.mode === "random_weight"
              ? "random_weight"
              : branch.branchKind === "if"
                ? "condition_true"
                : branch.branchKind === "elif"
                  ? "condition_elif"
                  : "condition_else";
          const entry = firstUid(branch.body) ?? following;
          if (entry) {
            add(node.uid, entry, kind, {
              guardExpr: branch.conditionExpr || undefined,
              weightPercent: branch.weightPercent,
              label:
                branch.weightPercent !== undefined
                  ? `${branch.weightPercent}%`
                  : undefined,
            });
          }
          walk(branch.body, following, sectionRank);
        }
        const hasElse = node.branches.some(
          (branch) => branch.branchKind === "else"
        );
        if (node.mode === "conditional" && !hasElse && following) {
          add(node.uid, following, "condition_fallthrough");
        }
      } else if (node.kind === "portal_jump") {
        const resolved = resolveLocal(node.targetRaw);
        if (resolved) {
          add(node.uid, resolved.section.uid, "jump", {
            isBackEdge: resolved.rank <= sectionRank,
          });
        }
      }

      if (following) {
        for (const tail of tailUids(node)) {
          add(tail, following, "sequential");
        }
      }
      following = node.uid;
    }
  };

  walk(file.preamble, null, 0);
  file.sections.forEach((section, rank) => {
    walk(section.body, null, rank);
  });
  return edges;
}

function firstUid(nodes: readonly BeatNode[]): string | null {
  const first = nodes[0];
  return first ? first.uid : null;
}

function tailUids(node: BeatNode): string[] {
  switch (node.kind) {
    case "portal_jump":
    case "end_terminal":
    case "choice_hub":
    case "condition":
      return [];
    default:
      return [node.uid];
  }
}

/**
 * Parses one `.dialogue` file into a lossless CST-backed `ScriptFileAST`.
 */
export function parseDialogueFile(input: ParseFileInput): ScriptFileAST {
  return new DialogueFileParser(input).parse();
}
