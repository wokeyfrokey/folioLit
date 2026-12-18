/**
 * Godot `RichTextLabel` BBCode helpers.
 *
 * Pure + framework-free (no React imports): the toolbar, preview popover and
 * tests all consume these primitives so tag grammar stays in one place.
 *
 * Contract boundaries that matter for this project:
 *  - Only the tag names in `BBCodeTagName` are treated as BBCode. Everything
 *    else wrapped in brackets — Dialogue Manager directives like `[wait=0.5]`,
 *    `[speed=0.8]`, `[do ...]`, `[set ...]`, `[next=auto]` and presentation
 *    tags like `[#key:val]` — is preserved verbatim as literal text.
 *  - Tags are authored lowercase (Godot's convention), but parsing/stripping is
 *    case-insensitive so hand-typed variants still render and clean up.
 */

/** All supported style, layout and built-in effect tags (Godot 4). */
export type BBCodeTagName =
  // Style
  | "b"
  | "i"
  | "u"
  | "s"
  | "code"
  | "font_size"
  | "color"
  | "bgcolor"
  | "fgcolor"
  | "outline_size"
  | "outline_color"
  | "url"
  // Layout & alignment
  | "left"
  | "center"
  | "right"
  | "fill"
  | "indent"
  // Built-in animated / effect
  | "wave"
  | "tornado"
  | "shake"
  | "fade"
  | "rainbow"
  | "pulse";

export const BBCODE_TAG_NAMES: readonly BBCodeTagName[] = [
  "b",
  "i",
  "u",
  "s",
  "code",
  "font_size",
  "color",
  "bgcolor",
  "fgcolor",
  "outline_size",
  "outline_color",
  "url",
  "left",
  "center",
  "right",
  "fill",
  "indent",
  "wave",
  "tornado",
  "shake",
  "fade",
  "rainbow",
  "pulse",
];

/**
 * Sentinel attribute key for a tag's single positional value: Godot writes
 * `[color=#ff5555]` / `[font_size=24]` / `[url=https://…]` with the value glued
 * straight to the name (no `key=`). We store that under `"@value"`, while named
 * pairs (`amp=50`) use their literal key.
 */
export const POSITIONAL_ATTR = "@value";

/** Canonical default attributes used when the toolbar inserts a tag. */
export const BBCODE_TAG_DEFAULTS: Readonly<
  Record<BBCodeTagName, Record<string, string | number>>
> = {
  b: {},
  i: {},
  u: {},
  s: {},
  code: {},
  font_size: { [POSITIONAL_ATTR]: 24 },
  color: { [POSITIONAL_ATTR]: "#ff5555" },
  bgcolor: { [POSITIONAL_ATTR]: "#ffd16633" },
  fgcolor: { [POSITIONAL_ATTR]: "#00000040" },
  outline_size: { [POSITIONAL_ATTR]: 2 },
  outline_color: { [POSITIONAL_ATTR]: "#000000" },
  url: { [POSITIONAL_ATTR]: "https://" },
  left: {},
  center: {},
  right: {},
  fill: {},
  indent: {},
  wave: { amp: 50, freq: 5, connected: 1 },
  shake: { rate: 20, level: 5, connected: 1 },
  pulse: { freq: 1.0, color: "#ffffff40", ease: -2.0 },
  tornado: { radius: 10, freq: 1, connected: 1 },
  rainbow: { freq: 1.0, sat: 0.8, val: 0.8 },
  fade: { start: 4, length: 14 },
};

const NAME_PATTERN = BBCODE_TAG_NAMES.join("|");

// An opening `[name…]` or closing `[/name]` for any supported tag. A
// `(?=[\]=\s])` boundary after the name stops short tags (`b`, `s`, `i`, `u`)
// from matching inside longer ones (`bgcolor`, `shake`, `indent`, `url`). The
// value segment allows anything except `]`, so urls and hex codes pass through.
const ANY_TAG_RE = new RegExp(
  `\\[\\s*(\\/?)(?:(${NAME_PATTERN}))(?=[\\]=\\s])([^\\]]*)\\]`,
  "gi"
);

/** Case-fold a matched name back to its canonical lowercase union member. */
function canonicalName(raw: string): BBCodeTagName | null {
  const lowered = raw.toLowerCase();
  return (BBCODE_TAG_NAMES as readonly string[]).includes(lowered)
    ? (lowered as BBCodeTagName)
    : null;
}

/** Formats the attribute payload that follows a tag name (leading part included). */
function formatAttrs(attrs: Record<string, string | number>): string {
  let out = "";
  if (attrs[POSITIONAL_ATTR] !== undefined && attrs[POSITIONAL_ATTR] !== "") {
    out += `=${attrs[POSITIONAL_ATTR]}`;
  }
  for (const [key, value] of Object.entries(attrs)) {
    if (key === POSITIONAL_ATTR) {
      continue;
    }
    out += ` ${key}=${value}`;
  }
  return out;
}

/** `[name attrs]` opening token. */
function openToken(tag: BBCodeTagName, attrs: Record<string, string | number>): string {
  return `[${tag}${formatAttrs(attrs)}]`;
}

/** Parses the raw payload after a tag name into an attribute map. */
function parseAttrPayload(raw: string): Record<string, string | number> {
  const attrs: Record<string, string | number> = {};
  const payload = raw ?? "";
  if (payload.startsWith("=")) {
    attrs[POSITIONAL_ATTR] = payload.slice(1);
    return attrs;
  }
  const trimmed = payload.trim();
  if (trimmed.length === 0) {
    return attrs;
  }
  for (const part of trimmed.split(/\s+/)) {
    const eq = part.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    const numeric = Number(value);
    attrs[key] = value.length > 0 && Number.isFinite(numeric) ? numeric : value;
  }
  return attrs;
}

/**
 * Wraps the selection `[start, end)` in a tag. An empty selection (start ===
 * end) wraps the entire `text`. Returns the shifted selection so the wrapped
 * content stays highlighted after the open tag is inserted — which also yields
 * valid LIFO nesting when a second tag wraps the same range.
 */
export function wrapSelectionWithBBCode(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  tag: BBCodeTagName,
  attrs?: Record<string, string | number>
): { text: string; nextStart: number; nextEnd: number } {
  const resolvedAttrs = attrs ?? BBCODE_TAG_DEFAULTS[tag];
  const rawStart = Math.min(Math.max(0, selectionStart), text.length);
  const rawEnd = Math.min(Math.max(rawStart, selectionEnd), text.length);
  // Empty selection ⇒ wrap the entire line (spec contract).
  const start = rawStart === rawEnd ? 0 : rawStart;
  const end = rawStart === rawEnd ? text.length : rawEnd;
  const open = openToken(tag, resolvedAttrs);
  const close = `[/${tag}]`;
  const wrapped = open + text.slice(start, end) + close;
  const rebuilt = text.slice(0, start) + wrapped + text.slice(end);
  return {
    text: rebuilt,
    nextStart: start + open.length,
    nextEnd: start + open.length + (end - start),
  };
}

/** Loose attribute equality (positional values may parse back as strings). */
function attrsEqual(
  a: Record<string, string | number>,
  b: Record<string, string | number>
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const av = a[key];
    const bv = b[key];
    if (av === undefined || bv === undefined) {
      if (String(av ?? "") !== String(bv ?? "")) {
        return false;
      }
    } else if (String(av) !== String(bv)) {
      return false;
    }
  }
  return true;
}

/**
 * Toggle-aware wrap. Behaves like `wrapSelectionWithBBCode` when the target
 * range is not already covered by `tag`, but avoids the duplicate-tag pile-up a
 * naive wrap causes when the same button is clicked repeatedly:
 *  - If `[start, end)` is *exactly* wrapped by this tag with the same attrs, the
 *    wrapper is removed (toggle off) and the inner content stays selected.
 *  - If it is wrapped by the same tag but with *different* attrs (e.g. a new
 *    color/size/wave strength), the opening token is rewritten in place so no
 *    second copy stacks.
 * An empty selection targets the whole line, matching `wrapSelectionWithBBCode`.
 */
export function toggleBBCodeOnSelection(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  tag: BBCodeTagName,
  attrs?: Record<string, string | number>
): { text: string; nextStart: number; nextEnd: number } {
  const resolvedAttrs = attrs ?? BBCODE_TAG_DEFAULTS[tag];
  const rawStart = Math.min(Math.max(0, selectionStart), text.length);
  const rawEnd = Math.min(Math.max(rawStart, selectionEnd), text.length);
  const isEmpty = rawStart === rawEnd;
  const start = isEmpty ? 0 : rawStart;
  const end = isEmpty ? text.length : rawEnd;

  // Two orientations of "already wrapped":
  //  A) The tag wraps the OUTSIDE of the range (selection == the inner content,
  //     which is exactly what `wrapSelectionWithBBCode` returns on the prior
  //     apply — so a re-click of the same button lands here and toggles off).
  //  B) The range already INCLUDES the tag tokens (open at start, close at end).
  // Both collapse to a wrapper descriptor so toggling off removes the right
  // tokens and a parameter change rewrites the opener instead of stacking.
  const before = text.slice(0, start);
  const after = text.slice(end);
  const openAround = new RegExp(
    `\\[\\s*${tag}(?=[\\]=\\s])([^\\]]*)\\]$`,
    "i"
  ).exec(before);
  const closeAround = new RegExp(`^\\[\\s*/\\s*${tag}\\s*\\]`, "i").exec(after);

  let ws = -1; // raw start of the opening token
  let openLen = 0;
  let closeLen = 0;
  let innerStart = 0;
  let innerEnd = 0;
  let existing: Record<string, string | number> | null = null;

  if (openAround && closeAround) {
    openLen = openAround[0].length;
    closeLen = closeAround[0].length;
    ws = start - openLen;
    innerStart = start;
    innerEnd = end;
    existing = parseAttrPayload(openAround[1] ?? "");
  } else {
    const openAt = new RegExp(
      `^\\[\\s*${tag}(?=[\\]=\\s])([^\\]]*)\\]`,
      "i"
    ).exec(text.slice(start));
    const closeAt = new RegExp(`\\[\\s*/\\s*${tag}\\s*\\]$`, "i").exec(
      text.slice(0, end)
    );
    if (
      openAt &&
      closeAt &&
      start + openAt[0].length <= end - closeAt[0].length
    ) {
      ws = start;
      openLen = openAt[0].length;
      closeLen = closeAt[0].length;
      innerStart = start + openLen;
      innerEnd = end - closeLen;
      existing = parseAttrPayload(openAt[1] ?? "");
    }
  }

  if (existing !== null && ws >= 0) {
    if (attrsEqual(existing, resolvedAttrs)) {
      // Toggle off: remove the wrapper, keep (and re-select) the inner content.
      return {
        text:
          text.slice(0, ws) +
          text.slice(innerStart, innerEnd) +
          text.slice(innerEnd + closeLen),
        nextStart: ws,
        nextEnd: ws + (innerEnd - innerStart),
      };
    }
    // Same tag, different attrs → rewrite the opener in place (no stacking).
    const nextOpen = openToken(tag, resolvedAttrs);
    const delta = nextOpen.length - openLen;
    return {
      text:
        text.slice(0, ws) + nextOpen + text.slice(innerStart, innerEnd + closeLen),
      nextStart: innerStart + delta,
      nextEnd: innerEnd + delta,
    };
  }

  return wrapSelectionWithBBCode(
    text,
    selectionStart,
    selectionEnd,
    tag,
    attrs
  );
}

/**
 * Replaces the attribute payload of the first matching opening tag in-place,
 * leaving the enclosed content and every other tag untouched. Used by the live
 * parameter sliders so dragging `amp` never duplicates or reorders tags.
 */
export function updateBBCodeAttrs(
  text: string,
  tag: BBCodeTagName,
  attrs: Record<string, string | number>
): string {
  const target = new RegExp(
    `\\[\\s*${tag}(?=[\\]=\\s])([^\\]]*)\\]`,
    "i"
  );
  return text.replace(target, openToken(tag, attrs));
}

/** Removes only recognised BBCode open/close tokens; all other text survives. */
export function stripBBCode(text: string): string {
  return text.replace(ANY_TAG_RE, "");
}

/** True when the text contains at least one supported BBCode tag. */
export function hasBBCode(text: string): boolean {
  ANY_TAG_RE.lastIndex = 0;
  return ANY_TAG_RE.test(text);
}

export interface BBCodeTagInstance {
  name: BBCodeTagName;
  attrs: Record<string, string | number>;
}

export interface BBCodeSegment {
  text: string;
  /** Active tags covering this run, outermost → innermost. */
  tags: BBCodeTagInstance[];
  /**
   * Inclusive raw offset into the source string where `text` begins, and
   * exclusive where it ends. `text` is always the CONTIGUOUS slice
   * `source.slice(start, end)` (the parser never merges two runs separated by a
   * token), so a character at display index `i` maps to raw index `start + i`.
   * This is what lets the preview map a rendered selection back to the raw
   * BBCode string without re-walking the tokens.
   */
  start: number;
  end: number;
}

function stackKey(stack: readonly BBCodeTagInstance[]): string {
  return stack.map((t) => t.name).join(">");
}

/**
 * Parses BBCode into runs of text tagged with the active stack. Unknown bracket
 * tokens (Dialogue Manager directives, `[#tags]`) are emitted as literal text
 * inside the current run. Unclosed tags degrade gracefully: their styling simply
 * continues to the end of the string rather than dropping.
 */
export function parseBBCodeToSegments(text: string): BBCodeSegment[] {
  const segments: BBCodeSegment[] = [];
  const stack: BBCodeTagInstance[] = [];
  let buffer = "";
  let bufferStart = -1; // raw index of buffer's first char, -1 when empty
  let cursor = 0;

  const appendLiteral = (from: number, to: number) => {
    if (to <= from) {
      return;
    }
    if (buffer.length === 0) {
      bufferStart = from;
    }
    buffer += text.slice(from, to);
  };

  const pushBuffer = (endIdx: number) => {
    if (buffer.length === 0) {
      return;
    }
    const key = stackKey(stack);
    const last = segments[segments.length - 1];
    // Merge only when the previous run shares the tag stack AND abuts this one,
    // so every segment's `start`/`end` still describe a contiguous raw slice.
    if (last && stackKey(last.tags) === key && last.end === bufferStart) {
      last.text += buffer;
      last.end = endIdx;
    } else {
      segments.push({
        text: buffer,
        tags: stack.map((t) => ({ ...t })),
        start: bufferStart,
        end: endIdx,
      });
    }
    buffer = "";
    bufferStart = -1;
  };

  ANY_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ANY_TAG_RE.exec(text)) !== null) {
    // Anything between the previous token and this one is literal text.
    appendLiteral(cursor, match.index);
    cursor = match.index + match[0].length;

    const closing = match[1] === "/";
    const name = canonicalName(match[2] ?? "");
    if (name === null) {
      // Defensive: the regex only matches known names, but never silently drop.
      appendLiteral(match.index, cursor);
      continue;
    }

    pushBuffer(match.index);
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.name === name) {
          stack.splice(i);
          break;
        }
      }
    } else {
      stack.push({ name, attrs: parseAttrPayload(match[3] ?? "") });
    }
  }
  appendLiteral(cursor, text.length);
  pushBuffer(text.length);
  return segments;
}
