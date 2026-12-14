import { useMemo } from "react";
import { diffLineTexts, type LineDiffRow } from "@core/diff/line-diff";

export interface DiffCodeLinesProps {
  /** Last fetched/published GitHub content. */
  baselineText: string;
  /** Live local draft. */
  currentText: string;
  /** `diff` = git-style colored rows, `clean` = plain current source. */
  mode: "diff" | "clean";
  onJumpToLine?: (lineNumber: number) => void;
}

/**
 * Renders a `.dialogue` draft the way a code host renders a commit: additions get
 * a green highlight + `+` gutter marker, deletions stay inline in context with a
 * red highlight, strikethrough and a `-` marker. Shared by the Split view and the
 * `.dialogue` drawer so both describe the same unsaved local draft identically.
 */
export function DiffCodeLines({
  baselineText,
  currentText,
  mode,
  onJumpToLine,
}: DiffCodeLinesProps) {
  const rows = useMemo<LineDiffRow[]>(() => {
    if (mode === "clean") {
      return currentText
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((content, i) => ({
          kind: "context",
          content,
          oldLineNumber: i + 1,
          newLineNumber: i + 1,
        }));
    }
    return diffLineTexts(baselineText, currentText).rows;
  }, [baselineText, currentText, mode]);

  return (
    <div className="overflow-x-auto font-mono text-xs leading-relaxed">
      {rows.map((row, idx) => (
        <div
          key={idx}
          role="row"
          data-diff-kind={row.kind}
          data-testid={
            row.kind === "add"
              ? "mss-diff-line-add"
              : row.kind === "remove"
                ? "mss-diff-line-remove"
                : undefined
          }
          onClick={() =>
            row.kind !== "remove" &&
            row.newLineNumber !== null &&
            onJumpToLine?.(row.newLineNumber)
          }
          className={`flex w-max min-w-full gap-2 px-2 py-0.5 ${
            row.kind === "add"
              ? "mss-diff-add"
              : row.kind === "remove"
                ? "mss-diff-del line-through"
                : "border-l-2 border-transparent"
          }`}
        >
          <span
            className={`w-8 shrink-0 select-none text-right ${
              row.kind === "add"
                ? "mss-diff-gutter-add"
                : row.kind === "remove"
                  ? "mss-diff-gutter-del"
                  : "opacity-50"
            }`}
          >
            {row.kind === "add" ? "" : (row.oldLineNumber ?? "")}
          </span>
          <span
            className={`w-4 shrink-0 select-none font-bold ${
              row.kind === "add"
                ? "mss-diff-gutter-add"
                : row.kind === "remove"
                  ? "mss-diff-gutter-del"
                  : ""
            }`}
            aria-hidden
          >
            {row.kind === "add" ? "+" : row.kind === "remove" ? "-" : " "}
          </span>
          <span className="whitespace-pre">{row.content || "\u00a0"}</span>
        </div>
      ))}
    </div>
  );
}

/** `+N / -M` live line counters for a draft-vs-baseline header badge. */
export function DiffStatBadges({
  baselineText,
  currentText,
}: {
  baselineText: string;
  currentText: string;
}) {
  const stat = useMemo(
    () => diffLineTexts(baselineText, currentText),
    [baselineText, currentText]
  );
  return (
    <span className="flex items-center gap-1 font-mono" data-testid="mss-diff-stat">
      <span className="mss-pill mss-diff-stat-add px-1.5 py-0.5">
        +{stat.additions}
      </span>
      <span className="mss-pill mss-diff-stat-del px-1.5 py-0.5">
        -{stat.deletions}
      </span>
    </span>
  );
}
