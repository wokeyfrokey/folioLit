import { diffWordsWithSpace } from "diff";
import { diffLineTexts } from "@core/diff/line-diff";
import type { DiffHunk, DiffLine, FileDiffSummary } from "@core/ast/schema-contract";

export interface WordDiffPart {
  value: string;
  added?: boolean;
  removed?: boolean;
}

export function computeWordDiff(oldLine: string, newLine: string): WordDiffPart[] {
  return diffWordsWithSpace(oldLine, newLine).map((p) => ({
    value: p.value,
    added: p.added,
    removed: p.removed,
  }));
}

/**
 * Computes a GitHub-style line diff between `baseRawText` and `compiledRawText`
 * using the engine-agnostic LCS utility in `src/core/diff/line-diff.ts`.
 */
export function computeDialogueFileDiff(
  repoPath: string,
  baseRawText: string,
  compiledRawText: string
): FileDiffSummary {
  if (baseRawText === compiledRawText) {
    return {
      repoPath,
      status: "unchanged",
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }

  const diff = diffLineTexts(baseRawText, compiledRawText);
  const diffLinesList: DiffLine[] = diff.rows.map((row) => ({
    kind: row.kind,
    oldLineNumber: row.oldLineNumber,
    newLineNumber: row.newLineNumber,
    content: row.content,
  }));

  const lastOld = diffLinesList.reduce(
    (max, l) => Math.max(max, l.oldLineNumber ?? 0),
    0
  );
  const lastNew = diffLinesList.reduce(
    (max, l) => Math.max(max, l.newLineNumber ?? 0),
    0
  );

  const hunk: DiffHunk = {
    id: `${repoPath}::hunk_0`,
    oldStart: 1,
    oldLines: lastOld,
    newStart: 1,
    newLines: lastNew,
    header: `@@ -1,${lastOld} +1,${lastNew} @@`,
    lines: diffLinesList,
    affectedNodeUids: [],
  };

  return {
    repoPath,
    status: baseRawText === "" ? "added" : "modified",
    additions: diff.additions,
    deletions: diff.deletions,
    hunks: [hunk],
  };
}
