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
    <div className="font-mono text-xs leading-relaxed">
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
          className={`flex gap-2 border-l-2 px-2 py-0.5 ${
            row.kind === "add"
              ? "border-emerald-500 bg-emerald-500/15 text-emerald-950 dark:text-emerald-200"
              : row.kind === "remove"
                ? "line-through border-rose-500 bg-rose-500/15 text-rose-900 dark:text-rose-200"
                : "border-transparent"
          }`}
        >
          <span className="w-8 shrink-0 select-none text-right opacity-50">
            {row.kind === "add" ? "" : (row.oldLineNumber ?? "")}
          </span>
          <span className="w-4 shrink-0 select-none font-bold" aria-hidden>
            {row.kind === "add" ? "+" : row.kind === "remove" ? "-" : " "}
          </span>
          <span className="flex-1 whitespace-pre">{row.content || "\u00a0"}</span>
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
      <span className="mss-pill bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
        +{stat.additions}
      </span>
      <span className="mss-pill bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
        -{stat.deletions}
      </span>
    </span>
  );
}
