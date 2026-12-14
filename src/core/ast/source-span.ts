import { z } from "zod";

export const LineEndingSchema = z.enum(["LF", "CRLF"]);
export type LineEnding = z.infer<typeof LineEndingSchema>;

export const IndentStyleSchema = z.enum(["tabs", "spaces"]);
export type IndentStyle = z.infer<typeof IndentStyleSchema>;

export const SourceSpanSchema = z.object({
  startLine: z.number().int().min(0),
  endLine: z.number().int().min(0),
  rawText: z.string(),
  dirty: z.boolean(),
  indentUnit: z.string(),
  lineEnding: LineEndingSchema,
  /**
   * When true the originating `startLine..endLine` range is spliced out of the
   * emitted source instead of recompiled. Engine-agnostic: every dialect
   * emitter honours the same deletion flag.
   */
  deleted: z.boolean().optional(),
});

export interface SourceSpan {
  startLine: number;
  endLine: number;
  rawText: string;
  dirty: boolean;
  indentUnit: string;
  lineEnding: LineEnding;
  deleted?: boolean;
}

/**
 * Creates a clean SourceSpan parsed directly from an upstream repository file.
 */
export function createFreshSpan(
  startLine: number,
  endLine: number,
  rawText: string,
  indentUnit = "\t",
  lineEnding: LineEnding = "LF"
): SourceSpan {
  return {
    startLine,
    endLine,
    rawText,
    dirty: false,
    indentUnit,
    lineEnding,
  };
}

/**
 * Creates a dirty synthetic SourceSpan for newly authored studio nodes.
 */
export function createSyntheticSpan(
  indentUnit = "\t",
  lineEnding: LineEnding = "LF"
): SourceSpan {
  return {
    startLine: 0,
    endLine: 0,
    rawText: "",
    dirty: true,
    indentUnit,
    lineEnding,
  };
}

/**
 * Returns a copy of the span marked dirty so the emitter knows to recompile it.
 */
export function markSpanDirty(span: SourceSpan): SourceSpan {
  if (span.dirty) {
    return span;
  }
  return {
    ...span,
    dirty: true,
  };
}

/**
 * Returns a copy of the span marked deleted so the emitter splices the
 * original `startLine..endLine` range out of the output.
 */
export function markSpanDeleted(span: SourceSpan): SourceSpan {
  if (span.deleted) {
    return span;
  }
  return {
    ...span,
    deleted: true,
  };
}

/**
 * Detects whether a file uses CRLF or LF line endings.
 */
export function detectLineEnding(content: string): LineEnding {
  return content.includes("\r\n") ? "CRLF" : "LF";
}

/**
 * Converts a LineEnding enum to its actual newline character sequence.
 */
export function lineEndingToString(lineEnding: LineEnding): string {
  return lineEnding === "CRLF" ? "\r\n" : "\n";
}

/**
 * Detects the dominant indentation style and unit in a text file.
 */
export function detectIndentStyle(content: string): {
  style: IndentStyle;
  unit: string;
} {
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith("\t")) {
      return { style: "tabs", unit: "\t" };
    }
    const spaceMatch = /^( +)\S/.exec(line);
    if (spaceMatch && spaceMatch[1]) {
      return { style: "spaces", unit: spaceMatch[1] };
    }
  }
  return { style: "tabs", unit: "\t" };
}
