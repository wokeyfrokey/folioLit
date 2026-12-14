import { diffLines, diffWordsWithSpace } from "diff";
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
 * Computes a GitHub-style line diff between `baseRawText` and `compiledRawText`.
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

  const changes = diffLines(baseRawText, compiledRawText);
  const diffLinesList: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  let additions = 0;
  let deletions = 0;

  for (const part of changes) {
    const rawLines = part.value.split(/\r?\n/);
    if (rawLines[rawLines.length - 1] === "") {
      rawLines.pop();
    }

    for (const line of rawLines) {
      if (part.added) {
        additions++;
        diffLinesList.push({
          kind: "add",
          oldLineNumber: null,
          newLineNumber: newLine++,
          content: line,
        });
      } else if (part.removed) {
        deletions++;
        diffLinesList.push({
          kind: "remove",
          oldLineNumber: oldLine++,
          newLineNumber: null,
          content: line,
        });
      } else {
        diffLinesList.push({
          kind: "context",
          oldLineNumber: oldLine++,
          newLineNumber: newLine++,
          content: line,
        });
      }
    }
  }

  const hunk: DiffHunk = {
    id: `${repoPath}::hunk_0`,
    oldStart: 1,
    oldLines: oldLine - 1,
    newStart: 1,
    newLines: newLine - 1,
    header: `@@ -1,${oldLine - 1} +1,${newLine - 1} @@`,
    lines: diffLinesList,
    affectedNodeUids: [],
  };

  return {
    repoPath,
    status: baseRawText === "" ? "added" : "modified",
    additions,
    deletions,
    hunks: [hunk],
  };
}
