import type {
  BeatNode,
  ChoiceOptionModel,
  ConditionBranch,
  ConditionNode,
  DialogueLineNode,
  NarrativeProjectAST,
  ScriptFileAST,
  TitleSectionNode,
} from "@core/ast/narrative-ast";
import type {
  DiagnosticCode,
  LintDiagnostic,
  ProjectSchema,
  ReflectedApiContract,
} from "@core/ast/schema-contract";
import { compileTags, firstRawLine, splitRawLines } from "./dialogue-syntax";
import { forEachNode } from "./cst-emitter";
import { parseJumpTarget } from "./cst-parser";

const ERROR_CODES: ReadonlySet<DiagnosticCode> = new Set([
  "DM001",
  "DM002",
  "DM003",
  "DM004",
  "DM005",
]);

interface SourceLine {
  text: string;
  depth: number;
  uid: string | null;
  line: number;
  isComment: boolean;
}

export interface ResolvedJump {
  fileId: string;
  sectionUid: string;
  title: string;
}

/**
 * Pre-push linter for the Nathan Hoad dialect.
 *
 * Tier 1 (`ERROR`, hard blockers): DM001-DM005.
 * Tier 2 (`WARNING`, soft warnings): DM101-DM105.
 */
export function lintWorkspace(
  project: NarrativeProjectAST,
  schema: ProjectSchema
): LintDiagnostic[] {
  const diagnostics: LintDiagnostic[] = [];
  const files = Object.values(project.files).sort((left, right) =>
    left.repoPath.localeCompare(right.repoPath)
  );

  const canonicalSpeakers = buildCanonicalSpeakers(files, schema);

  for (const file of files) {
    const lines = collectSourceLines(file);
    lintDuplicateTitles(file, diagnostics);
    lintChoiceAndConditionStructure(file, diagnostics);
    lintBracketsAndIndentation(file, lines, schema, diagnostics);
    lintImplicitFallthrough(file, diagnostics);
    lintJumps(project, file, diagnostics);
    lintPortraits(file, schema, diagnostics);
    lintReflectedSymbols(file, schema, diagnostics);
    lintSpeakerCasing(file, canonicalSpeakers, diagnostics);
  }

  return diagnostics.sort((left, right) => {
    const pathOrder = left.repoPath.localeCompare(right.repoPath);
    if (pathOrder !== 0) {
      return pathOrder;
    }
    const lineOrder = left.line - right.line;
    if (lineOrder !== 0) {
      return lineOrder;
    }
    return left.code.localeCompare(right.code);
  });
}

function report(
  diagnostics: LintDiagnostic[],
  code: DiagnosticCode,
  repoPath: string,
  line: number,
  message: string,
  extras: { nodeUid?: string; quickFixLabel?: string } = {}
): void {
  diagnostics.push({
    code,
    severity: ERROR_CODES.has(code) ? "error" : "warning",
    message,
    repoPath,
    line,
    ...extras,
  });
}

/** DM002 — duplicate `~ title` inside the same file. */
function lintDuplicateTitles(
  file: ScriptFileAST,
  diagnostics: LintDiagnostic[]
): void {
  const seen = new Map<string, TitleSectionNode>();
  for (const section of file.sections) {
    const key = section.title.toLowerCase();
    const previous = seen.get(key);
    if (previous) {
      report(
        diagnostics,
        "DM002",
        file.repoPath,
        section.span.startLine,
        `Duplicate title "~ ${section.title}" in ${file.repoPath}.`,
        { nodeUid: section.uid }
      );
      continue;
    }
    seen.set(key, section);
  }
}

/** DM003 — empty `- ` choice or orphan `elif` / `else`. */
function lintChoiceAndConditionStructure(
  file: ScriptFileAST,
  diagnostics: LintDiagnostic[]
): void {
  forEachNode(file, (node) => {
    if (node.kind === "choice_hub") {
      for (const option of node.options) {
        if (option.text.trim().length === 0 && !hasRenderableChoicePayload(option)) {
          report(
            diagnostics,
            "DM003",
            file.repoPath,
            option.span.startLine,
            "Empty choice option: a `- ` choice needs display text.",
            { nodeUid: option.uid, quickFixLabel: "Delete empty choice" }
          );
        }
      }
      return;
    }
    if (node.kind === "condition" && node.mode === "conditional") {
      const first = node.branches[0];
      if (first && (first.branchKind === "elif" || first.branchKind === "else")) {
        report(
          diagnostics,
          "DM003",
          file.repoPath,
          first.span.startLine,
          `Orphan \`${first.branchKind}\` block without a preceding \`if\`.`,
          { nodeUid: node.uid, quickFixLabel: "Add `if` branch" }
        );
      }
    }
  });
}

function hasRenderableChoicePayload(option: ChoiceOptionModel): boolean {
  return option.tags.length > 0 || option.inlineJumpTarget !== null;
}

/** DM004 — unbalanced `[#...]` or `[if ...]`; DM005 — indentation jump > 1. */
function lintBracketsAndIndentation(
  file: ScriptFileAST,
  lines: readonly SourceLine[],
  schema: ProjectSchema,
  diagnostics: LintDiagnostic[]
): void {
  const level = Math.max(1, file.indentUnit.length);
  let previous: SourceLine | null = null;

  for (const line of lines) {
    if (!line.isComment && hasUnbalancedTagBrackets(line.text)) {
      report(
        diagnostics,
        "DM004",
        file.repoPath,
        line.line,
        "Unbalanced `[#...]` or `[if ...]` bracket.",
        {
          ...(line.uid !== null ? { nodeUid: line.uid } : {}),
          quickFixLabel: "Close bracket",
        }
      );
    }

    if (line.text.length > schema.maxLineLength) {
      report(
        diagnostics,
        "DM102",
        file.repoPath,
        line.line,
        `Line is ${line.text.length} characters (limit ${schema.maxLineLength}).`,
        {
          ...(line.uid !== null ? { nodeUid: line.uid } : {}),
          quickFixLabel: "Split line",
        }
      );
    }

    if (
      previous !== null &&
      line.text.trim().length > 0 &&
      previous.text.trim().length > 0 &&
      line.depth > previous.depth + level
    ) {
      report(
        diagnostics,
        "DM005",
        file.repoPath,
        line.line,
        `Indentation jumps ${line.depth - previous.depth} levels (maximum 1).`,
        { quickFixLabel: "Re-indent block" }
      );
    }

    if (line.text.trim().length > 0) {
      previous = line;
    }
  }
}

/** DM103 — implicit `~ title` fallthrough without `=> END` / `=>` jump. */
function lintImplicitFallthrough(
  file: ScriptFileAST,
  diagnostics: LintDiagnostic[]
): void {
  for (const section of file.sections) {
    if (section.body.length === 0 || endsWithJump(section.body)) {
      continue;
    }
    report(
      diagnostics,
      "DM103",
      file.repoPath,
      section.span.startLine,
      `Section "~ ${section.title}" can fall through without an explicit \`=>\` jump or \`=> END\`.`,
      { nodeUid: section.uid, quickFixLabel: "Add `=> END`" }
    );
  }
}

function endsWithJump(nodes: readonly BeatNode[]): boolean {
  const last = nodes[nodes.length - 1];
  if (!last) {
    return false;
  }
  switch (last.kind) {
    case "portal_jump":
    case "end_terminal":
      return true;
    case "choice_hub":
      return last.options.every(
        (option) => option.inlineJumpTarget !== null || endsWithJump(option.body)
      );
    case "condition":
      return last.branches.every((branch) => endsWithJump(branch.body));
    default:
      return false;
  }
}

/** DM001 — unresolved `=>` jump target (portal or inline choice jump). */
function lintJumps(
  project: NarrativeProjectAST,
  file: ScriptFileAST,
  diagnostics: LintDiagnostic[]
): void {
  forEachNode(file, (node) => {
    if (node.kind === "portal_jump") {
      if (resolveJumpTarget(project, file, node.targetRaw) === null) {
        report(
          diagnostics,
          "DM001",
          file.repoPath,
          node.span.startLine,
          `Unresolved jump target "=> ${node.targetRaw}".`,
          { nodeUid: node.uid }
        );
      }
      return;
    }
    if (node.kind === "choice_hub") {
      for (const option of node.options) {
        if (
          option.inlineJumpTarget !== null &&
          resolveJumpTarget(project, file, option.inlineJumpTarget) === null
        ) {
          report(
            diagnostics,
            "DM001",
            file.repoPath,
            option.span.startLine,
            `Unresolved choice jump target "=> ${option.inlineJumpTarget}".`,
            { nodeUid: option.uid }
          );
        }
      }
    }
  });
}

const PORTRAIT_TAG_KEYS = new Set([
  "portrait",
  "expression",
  "face",
  "portrait_expression",
]);

/** DM101 — invalid / disabled portrait expression combination. */
function lintPortraits(
  file: ScriptFileAST,
  schema: ProjectSchema,
  diagnostics: LintDiagnostic[]
): void {
  forEachNode(file, (node) => {
    if (node.kind !== "dialogue_line") {
      return;
    }
    const portraitTag = node.tags.find((tag) =>
      PORTRAIT_TAG_KEYS.has(tag.key.toLowerCase())
    );
    if (!portraitTag || portraitTag.value.length === 0) {
      return;
    }
    const expression = portraitTag.value;
    const rule = schema.characters.find(
      (character) =>
        character.speaker.toLowerCase() === node.speaker.toLowerCase()
    );
    if (!rule) {
      return;
    }
    const disabled = rule.disabledExpressions.includes(expression);
    const disallowed =
      rule.allowedExpressions.length > 0 &&
      !rule.allowedExpressions.includes(expression);
    if (disabled || disallowed) {
      report(
        diagnostics,
        "DM101",
        file.repoPath,
        node.span.startLine,
        `Portrait ${node.speaker} + ${expression} is unavailable (missing expression folder).`,
        { nodeUid: node.uid, quickFixLabel: "Pick valid expression" }
      );
    }
  });
}

/** DM104 — unregistered method / var / flag symbol. */
function lintReflectedSymbols(
  file: ScriptFileAST,
  schema: ProjectSchema,
  diagnostics: LintDiagnostic[]
): void {
  const contract = schema.apiContract;
  if (!contract) {
    return;
  }
  const knownSymbols = new Set<string>([
    ...contract.functions.map((fn) => fn.name),
    ...contract.variables.map((variable) => variable.name),
  ]);
  const excluded = new Set<string>(contract.excludedMethods);

  forEachNode(file, (node) => {
    if (node.kind === "function_call") {
      if (!knownSymbols.has(node.callee) && !excluded.has(node.callee)) {
        report(
          diagnostics,
          "DM104",
          file.repoPath,
          node.span.startLine,
          `Unregistered function or variable symbol "${node.callee}".`,
          { nodeUid: node.uid }
        );
      }
      return;
    }
    if (node.kind === "condition" && node.mode === "conditional") {
      for (const branch of node.branches) {
        const callee = /([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(
          branch.conditionExpr
        )?.[1];
        if (
          callee !== undefined &&
          !knownSymbols.has(callee) &&
          !excluded.has(callee)
        ) {
          report(
            diagnostics,
            "DM104",
            file.repoPath,
            branch.span.startLine,
            `Unregistered condition symbol "${callee}".`,
            { nodeUid: node.uid }
          );
        }
      }
      return;
    }
    if (node.kind === "dialogue_line") {
      for (const tag of node.tags) {
        const key = tag.key.toLowerCase();
        if (
          (key === "flag" || key === "mistake" || key === "event") &&
          tag.value.length > 0 &&
          contract.knownFlags.length > 0 &&
          !contract.knownFlags.includes(tag.value) &&
          !contract.knownEvents.includes(tag.value)
        ) {
          report(
            diagnostics,
            "DM104",
            file.repoPath,
            node.span.startLine,
            `Unregistered flag or event "${tag.value}".`,
            { nodeUid: node.uid }
          );
        }
      }
    }
  });
}

/** DM105 — non-canonical speaker casing. */
function lintSpeakerCasing(
  file: ScriptFileAST,
  canonical: ReadonlyMap<string, string>,
  diagnostics: LintDiagnostic[]
): void {
  forEachNode(file, (node) => {
    if (node.kind !== "dialogue_line" || node.speaker.length === 0) {
      return;
    }
    const expected = canonical.get(node.speaker.toLowerCase());
    if (expected !== undefined && expected !== node.speaker) {
      report(
        diagnostics,
        "DM105",
        file.repoPath,
        node.span.startLine,
        `Non-canonical speaker casing "${node.speaker}" (expected "${expected}").`,
        { nodeUid: node.uid, quickFixLabel: `Rename to "${expected}"` }
      );
    }
  });
}

function buildCanonicalSpeakers(
  files: readonly ScriptFileAST[],
  schema: ProjectSchema
): Map<string, string> {
  const canonical = new Map<string, string>();
  for (const character of schema.characters) {
    const key = character.speaker.toLowerCase();
    if (!canonical.has(key)) {
      canonical.set(key, character.speaker);
    }
  }
  if (canonical.size > 0) {
    return canonical;
  }
  for (const file of files) {
    forEachNode(file, (node) => {
      if (node.kind !== "dialogue_line" || node.speaker.length === 0) {
        return;
      }
      const key = node.speaker.toLowerCase();
      if (!canonical.has(key)) {
        canonical.set(key, node.speaker);
      }
    });
  }
  return canonical;
}

/**
 * Resolves `=> title`, `=> alias/title`, `=> File/title` and
 * `=> folder/File.dialogue/title` across the whole workspace.
 */
export function resolveJumpTarget(
  project: NarrativeProjectAST,
  sourceFile: ScriptFileAST,
  rawTarget: string
): ResolvedJump | null {
  const parsed = parseJumpTarget(rawTarget);
  if (parsed.title.length === 0) {
    return null;
  }
  const files = Object.values(project.files);

  if (parsed.file === undefined) {
    const section = findSection(sourceFile, parsed.title);
    return section
      ? { fileId: sourceFile.fileId, sectionUid: section.uid, title: section.title }
      : null;
  }

  const candidates = findReferencedFiles(sourceFile, parsed.file, files);
  for (const candidate of candidates) {
    const section = findSection(candidate, parsed.title);
    if (section) {
      return {
        fileId: candidate.fileId,
        sectionUid: section.uid,
        title: section.title,
      };
    }
  }
  return null;
}

function findReferencedFiles(
  sourceFile: ScriptFileAST,
  reference: string,
  files: readonly ScriptFileAST[]
): ScriptFileAST[] {
  const lowered = reference.toLowerCase();
  const imported = sourceFile.imports.find(
    (directive) => directive.alias.toLowerCase() === lowered
  );
  if (imported) {
    const path = imported.path.replace(/^res:\/\//i, "").toLowerCase();
    const matches = files.filter((file) => {
      const repoPath = file.repoPath.toLowerCase();
      return (
        repoPath === path ||
        path.endsWith(`/${repoPath}`) ||
        repoPath.endsWith(`/${path}`) ||
        path.endsWith(`/${file.fileName.toLowerCase()}`)
      );
    });
    if (matches.length > 0) {
      return matches;
    }
  }
  return files.filter((file) => referenceMatchesFile(file, lowered));
}

function referenceMatchesFile(file: ScriptFileAST, reference: string): boolean {
  const repoPath = file.repoPath.toLowerCase();
  const fileName = file.fileName.toLowerCase();
  const baseName = fileName.replace(/\.dialogue$/, "");
  const referenceBase = reference.replace(/\.dialogue$/, "");
  return (
    repoPath === reference ||
    repoPath.endsWith(`/${reference}`) ||
    repoPath.endsWith(`/${reference}.dialogue`) ||
    fileName === reference ||
    fileName === `${reference}.dialogue` ||
    baseName === reference ||
    baseName === referenceBase
  );
}

function findSection(
  file: ScriptFileAST,
  title: string
): TitleSectionNode | undefined {
  const lowered = title.toLowerCase();
  return file.sections.find(
    (section) => section.title.toLowerCase() === lowered
  );
}

interface PushLineEntry {
  text: string;
  depth: number;
  uid: string | null;
  line: number;
  isComment?: boolean;
}

type PushLine = (entry: PushLineEntry) => void;

/**
 * Measures the real leading-whitespace run of a raw line (tabs and spaces each
 * count as one indentation character) so DM005 sees actual source indentation.
 */
function measureIndent(text: string): number | null {
  const match = /^[ \t]+/.exec(text);
  return match ? match[0].length : null;
}

/** Reconstructs the logical source lines together with their nesting depth. */
function collectSourceLines(file: ScriptFileAST): SourceLine[] {
  const lines: SourceLine[] = [];
  const push: PushLine = (entry) => {
    lines.push({
      text: entry.text,
      depth: measureIndent(entry.text) ?? entry.depth,
      uid: entry.uid,
      line: entry.line,
      isComment: entry.isComment === true,
    });
  };

  const walk = (nodes: readonly BeatNode[], depth: number): void => {
    for (const node of nodes) {
      if (node.span.deleted) {
        continue;
      }
      switch (node.kind) {
        case "dialogue_line":
          pushDialogue(node, depth, push);
          break;
        case "function_call":
        case "portal_jump":
        case "end_terminal":
          pushLeaf(
            node.span.rawText,
            node.span.dirty,
            renderLeaf(node),
            depth,
            node.uid,
            node.span.startLine,
            push
          );
          break;
        case "comment_trivia": {
          const raws = splitRawLines(node.span.rawText);
          if (!node.span.dirty && raws.length > 0) {
            raws.forEach((raw, index) => {
              push({
                text: raw,
                depth,
                uid: node.uid,
                line: node.span.startLine + index,
                isComment: true,
              });
            });
          } else {
            push({
              text: `#${node.text}`,
              depth,
              uid: node.uid,
              line: node.span.startLine,
              isComment: true,
            });
          }
          break;
        }
        case "raw_block":
          splitRawLines(node.span.rawText).forEach((raw, index) => {
            push({
              text: raw,
              depth: depth + (index > 0 ? 1 : 0),
              uid: node.uid,
              line: node.span.startLine + index,
              isComment: true,
            });
          });
          break;
        case "choice_hub":
          for (const option of node.options) {
            if (option.span.deleted) {
              continue;
            }
            push({
              text:
                option.span.dirty || option.span.rawText === ""
                  ? renderChoice(option)
                  : firstRawLine(option.span.rawText),
              depth,
              uid: option.uid,
              line: option.span.startLine,
            });
            walk(option.body, depth + 1);
          }
          break;
        case "condition":
          for (const branch of node.branches) {
            if (branch.span.deleted) {
              continue;
            }
            push({
              text:
                branch.span.dirty || branch.span.rawText === ""
                  ? renderBranch(branch, node.mode)
                  : firstRawLine(branch.span.rawText),
              depth,
              uid: node.uid,
              line: branch.span.startLine,
            });
            walk(branch.body, depth + 1);
          }
          break;
      }
    }
  };

  for (const directive of file.imports) {
    if (!directive.span.deleted) {
      push({
        text:
          directive.span.rawText === ""
            ? `import "${directive.path}" as ${directive.alias}`
            : directive.span.rawText,
        depth: 0,
        uid: null,
        line: directive.span.startLine,
      });
    }
  }

  walk(file.preamble, 0);
  for (const section of file.sections) {
    if (section.span.deleted) {
      continue;
    }
    push({
      text:
        section.span.rawText === ""
          ? `~ ${section.title}`
          : firstRawLine(section.span.rawText),
      depth: 0,
      uid: section.uid,
      line: section.span.startLine,
    });
    walk(section.body, 1);
  }

  return lines;
}

function pushDialogue(
  node: DialogueLineNode,
  depth: number,
  push: PushLine
): void {
  const raws = splitRawLines(node.span.rawText);
  if (!node.span.dirty && raws.length > 0) {
    raws.forEach((raw, index) => {
      push({
        text: raw,
        depth: depth + (index > 0 ? 1 : 0),
        uid: node.uid,
        line: node.span.startLine + index,
      });
    });
    return;
  }
  push({
    text: renderDialogue(node),
    depth,
    uid: node.uid,
    line: node.span.startLine,
  });
  node.continuationLines.forEach((continuation, index) => {
    push({
      text: continuation.trim(),
      depth: depth + 1,
      uid: node.uid,
      line: node.span.startLine + 1 + index,
    });
  });
}

function pushLeaf(
  rawText: string,
  dirty: boolean,
  rendered: string,
  depth: number,
  uid: string,
  startLine: number,
  push: PushLine
): void {
  if (!dirty && rawText !== "") {
    splitRawLines(rawText).forEach((raw, index) => {
      push({ text: raw, depth, uid, line: startLine + index });
    });
    return;
  }
  push({ text: rendered, depth, uid, line: startLine });
}

function renderDialogue(node: DialogueLineNode): string {
  const segments: string[] = [];
  if (node.text.trim().length > 0) {
    segments.push(node.text.trim());
  }
  const tags = compileTags(node.tags);
  if (tags.length > 0) {
    segments.push(tags);
  }
  return `${node.speaker.length > 0 ? `${node.speaker}: ` : ""}${segments.join(" ")}`.trimEnd();
}

function renderLeaf(
  node: Extract<BeatNode, { kind: "portal_jump" | "end_terminal" | "function_call" }>
): string {
  if (node.kind === "portal_jump") {
    return `=> ${node.targetRaw}`;
  }
  if (node.kind === "end_terminal") {
    return node.hardStop ? "=> END!" : "=> END";
  }
  return node.rawExpression;
}

function renderChoice(option: ChoiceOptionModel): string {
  const segments: string[] = [];
  if (option.text.trim().length > 0) {
    segments.push(option.text.trim());
  }
  const tags = compileTags(option.tags);
  if (tags.length > 0) {
    segments.push(tags);
  }
  let line = segments.length > 0 ? `- ${segments.join(" ")}` : "-";
  if (option.guardExpr.trim().length > 0) {
    line += ` [if ${option.guardExpr.trim()}]`;
  }
  if (option.inlineJumpTarget !== null) {
    line += ` => ${option.inlineJumpTarget}`;
  }
  return line;
}

function renderBranch(
  branch: ConditionBranch,
  mode: ConditionNode["mode"]
): string {
  if (mode === "random_weight") {
    const weight = branch.weight ?? 1;
    return weight > 1 ? `%${weight}` : "%";
  }
  if (branch.branchKind === "else") {
    return "else:";
  }
  return `${branch.branchKind} ${branch.conditionExpr}:`;
}

function hasUnbalancedTagBrackets(text: string): boolean {
  for (const prefix of ["[#", "[if"]) {
    let index = text.indexOf(prefix);
    while (index >= 0) {
      const escaped = index > 0 && text[index - 1] === "\\";
      if (!escaped) {
        const close = text.indexOf("]", index + prefix.length);
        if (close < 0) {
          return true;
        }
      }
      index = text.indexOf(prefix, index + 1);
    }
  }
  return false;
}

/** Harvests flag/event keys from already-parsed `.dialogue` sources. */
export function collectReflectedApi(
  repoFiles: ReadonlyMap<string, string>,
  excludedMethods: readonly string[]
): ReflectedApiContract {
  const knownFlags = new Set<string>();
  const knownEvents = new Set<string>();
  for (const [path, content] of repoFiles) {
    if (!path.endsWith(".dialogue")) {
      continue;
    }
    const pattern = /\[#(flag|mistake|event)[:]([^[\]:]+)\]/g;
    for (;;) {
      const match = pattern.exec(content);
      if (!match) {
        break;
      }
      const value = (match[2] ?? "").trim();
      if (value.length === 0) {
        continue;
      }
      if (match[1] === "event") {
        knownEvents.add(value);
      } else {
        knownFlags.add(value);
      }
    }
  }
  return {
    singletons: [],
    functions: [],
    variables: [],
    knownFlags: Array.from(knownFlags).sort(),
    knownEvents: Array.from(knownEvents).sort(),
    excludedMethods: [...excludedMethods],
  };
}
