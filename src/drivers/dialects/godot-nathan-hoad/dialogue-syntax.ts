import type { TagEntry } from "@core/ast/narrative-ast";

/**
 * Engine-local lexical helpers for Nathan Hoad Dialogue Manager v4.2.0
 * `.dialogue` files. They deliberately live inside the driver so `src/core/`
 * never learns any `.dialogue` syntax.
 */

/**
 * Strict speaker pattern from the specification: `^[A-Za-z0-9_ ]+:(?!=)`.
 * The character class excludes `:`, so `Parent: Look at the clock: 7:30 PM!`
 * yields exactly `Parent`.
 */
export const SPEAKER_PATTERN = /^([A-Za-z0-9_ ]+):(?!=)/;
export const SPEAKER_WITH_TAGS_PATTERN =
  /^([A-Za-z0-9_ ]+?)\s+((?:\[#[^\]]+\]\s*)+):(?!=)(.*)$/;

const STRUCTURAL_LINE_PATTERN =
  /^(?:[-~%]|=>|\$>|using\b|if\b|elif\b|else\b|do\b|set\b|call\b|emit\b|wait\b|speed\b|#|import\b|while\b|match\b|for\b|func\b|var\b|const\b|class\b|class_name\b|extends\b|signal\b|enum\b|break\b|continue\b|return\b|pass\b|assert\b)/;

const EXOTIC_GDScript_PATTERN =
  /^(?:while\b|match\b|for\b|func\b|var\b|const\b|class\b|class_name\b|extends\b|signal\b|enum\b|break\b|continue\b|return\b|pass\b|assert\b)/;

const IMPORT_PATTERN = /^import\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;

export function isStructuralLine(content: string): boolean {
  return STRUCTURAL_LINE_PATTERN.test(content.trimStart());
}

export function isExoticGdscriptLine(content: string): boolean {
  return EXOTIC_GDScript_PATTERN.test(content.trimStart());
}

export function isSpeakerLine(content: string): boolean {
  const trimmed = content.trimStart();
  return (
    SPEAKER_PATTERN.test(trimmed) || SPEAKER_WITH_TAGS_PATTERN.test(trimmed)
  );
}

export function matchImportDirective(
  content: string
): { path: string; alias: string } | null {
  const match = IMPORT_PATTERN.exec(content.trim());
  if (!match || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  return { path: match[1], alias: match[2] };
}

export interface SplitSpeakerResult {
  speaker: string;
  text: string;
}

/** Splits `Speaker: rest` or `Speaker [#Tag]: rest` while protecting colons inside spoken text. */
export function splitSpeaker(content: string): SplitSpeakerResult {
  const withTags = SPEAKER_WITH_TAGS_PATTERN.exec(content);
  if (withTags && withTags[1] !== undefined && withTags[2] !== undefined) {
    const body = (withTags[3] ?? "").trimStart();
    const tagsBlock = withTags[2].trim();
    return {
      speaker: withTags[1].trim(),
      text: body.length > 0 ? `${body} ${tagsBlock}` : tagsBlock,
    };
  }
  const match = SPEAKER_PATTERN.exec(content);
  if (!match || match[1] === undefined) {
    return { speaker: "", text: content };
  }
  return {
    speaker: match[1],
    text: content.slice(match[0].length).trimStart(),
  };
}

export function withColon(header: string): string {
  const trimmed = header.trim();
  if (trimmed === "") {
    return ":";
  }
  return trimmed.endsWith(":") ? trimmed : `${trimmed}:`;
}

/** `[#sfx:audio:door_slam]` -> `{ key: "sfx", value: "audio:door_slam" }`. */
export function parseTagToken(raw: string): TagEntry | null {
  if (!raw.startsWith("[#") || !raw.endsWith("]")) {
    return null;
  }
  const inner = raw.slice(2, -1);
  const separator = inner.indexOf(":");
  if (separator < 0) {
    return { key: inner.trim(), value: "", raw };
  }
  return {
    key: inner.slice(0, separator).trim(),
    value: inner.slice(separator + 1).trim(),
    raw,
  };
}

export function compileTags(tags: readonly TagEntry[]): string {
  return tags
    .map((tag) =>
      tag.value.length > 0 ? `[#${tag.key}:${tag.value}]` : `[#${tag.key}]`
    )
    .join(" ");
}

export function collapseWhitespace(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export interface ExtractedInlineText {
  text: string;
  tags: TagEntry[];
}

/**
 * Extracts ONLY `[#...]` presentation tags. Inline mutations such as
 * `[do ...]`, `[set ...]`, `[wait=0.5]`, `[speed=0.8]`, `[next=auto]` and
 * Godot BBCode stay untouched inside `text`.
 */
export function extractInlineTags(input: string): ExtractedInlineText {
  const tags: TagEntry[] = [];
  const pattern = /\[#([^[\]]+)\]/g;
  let text = "";
  let cursor = 0;
  for (;;) {
    const match = pattern.exec(input);
    if (!match) {
      break;
    }
    text += input.slice(cursor, match.index);
    const tag = parseTagToken(match[0]);
    if (tag) {
      tags.push(tag);
    }
    cursor = match.index + match[0].length;
  }
  text += input.slice(cursor);
  return { text: collapseWhitespace(text), tags };
}

export interface ParsedChoiceLine {
  text: string;
  tags: TagEntry[];
  guardExpr: string;
  inlineJumpTarget: string | null;
}

/**
 * Right-to-left choice parser for `- Text [#tag:val] [if expr] => jump`.
 * Consumes the trailing jump first, then trailing `[if ...]` / `[if ... /]`
 * guards, then `[#tag]` tokens, leaving only clean display text.
 */
export function parseChoiceLine(content: string): ParsedChoiceLine {
  let rest = content.replace(/^-[ \t]?/, "").trimEnd();
  let inlineJumpTarget: string | null = null;

  const jumpIndex = findLastTopLevel(rest, "=>");
  if (jumpIndex >= 0) {
    const target = rest.slice(jumpIndex + 2).trim();
    if (target.length > 0) {
      inlineJumpTarget = target;
      rest = rest.slice(0, jumpIndex).trimEnd();
    }
  }

  let guardExpr = "";
  const trailingTags: TagEntry[] = [];
  for (;;) {
    const popped = popTrailingBracket(rest);
    if (!popped) {
      break;
    }
    const lowered = popped.token.toLowerCase();
    if (lowered.startsWith("[if ") || lowered === "[if]") {
      guardExpr = extractGuardExpression(popped.token);
      rest = popped.rest.trimEnd();
      continue;
    }
    if (popped.token.startsWith("[#")) {
      const tag = parseTagToken(popped.token);
      if (tag) {
        trailingTags.unshift(tag);
      }
      rest = popped.rest.trimEnd();
      continue;
    }
    break;
  }

  const extracted = extractInlineTags(rest);
  return {
    text: extracted.text,
    tags: [...extracted.tags, ...trailingTags],
    guardExpr,
    inlineJumpTarget,
  };
}

/** `[if has("x") /]` -> `has("x")`. */
function extractGuardExpression(token: string): string {
  let inner = token.slice(1, -1).trim();
  if (!/^if\b/.test(inner)) {
    return "";
  }
  inner = inner.slice(2).trim();
  if (inner.endsWith("/")) {
    inner = inner.slice(0, -1).trim();
  }
  return inner;
}

/** Finds the last `=>` that is not nested inside `[...]` bracket tokens. */
function findLastTopLevel(input: string, needle: string): number {
  let depth = 0;
  let found = -1;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "[") {
      depth += 1;
      continue;
    }
    if (char === "]") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0 && input.startsWith(needle, index)) {
      found = index;
    }
  }
  return found;
}

function popTrailingBracket(
  input: string
): { token: string; rest: string } | null {
  const trimmed = input.replace(/[ \t]+$/, "");
  if (!trimmed.endsWith("]")) {
    return null;
  }
  let depth = 0;
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    const char = trimmed[index];
    if (char === "]") {
      depth += 1;
      continue;
    }
    if (char === "[") {
      depth -= 1;
      if (depth === 0) {
        return {
          token: trimmed.slice(index),
          rest: trimmed.slice(0, index),
        };
      }
    }
  }
  return null;
}

/**
 * Writer paste hygiene + grammar safety: prose that starts with a structural
 * Nathan Hoad token is escaped so a dialogue line can never silently become a
 * choice, title, jump or comment.
 */
export function escapeProseText(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/^-/, "\\-")
    .replace(/^~/, "\\~")
    .replace(/^=>/, "\\=>")
    .replace(/^#/, "\\#");
}

/**
 * Deterministic snake_case import alias. Mirrors the documented example
 * `Gab's Old Diary (Week1).dialogue` -> `gab_s_old_diary_w1`.
 */
export function sanitizeDialogueAlias(fileName: string): string {
  let base = fileName.replace(/\.dialogue$/i, "");
  base = base.replace(/'s\b/gi, "_s").replace(/'/g, "_");
  base = base.replace(/week/gi, "w");
  base = base.toLowerCase();
  base = base.replace(/[^a-z0-9]+/g, "_").replace(/_+/g, "_");
  base = base.replace(/^_+|_+$/g, "");
  if (base === "") {
    base = "dialogue_file";
  }
  if (/^[0-9]/.test(base)) {
    base = `file_${base}`;
  }
  return base;
}

export function firstRawLine(rawText: string): string {
  const match = /^([^\r\n]*)/.exec(rawText);
  return match?.[1] ?? "";
}

export function splitRawLines(rawText: string): string[] {
  if (rawText === "") {
    return [];
  }
  return rawText.split(/\r\n|\n/);
}
