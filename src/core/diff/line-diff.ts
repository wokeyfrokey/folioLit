/**
 * Engine-agnostic line diffing (LCS) for local drafts vs. the last synced
 * baseline.
 *
 * Lives in `src/core/` because the "what changed against what we last
 * published" question is a property of the narrative model, not of a renderer or
 * a git host: the Split view, the `.dialogue` drawer and the publish flow all
 * need the same answer, and every dialect gets it for free. Deliberately
 * dependency-free so it is trivially unit-testable and never drags a VCS client
 * into the studio layer.
 */

export type LineDiffKind = "context" | "add" | "remove";

export interface LineDiffRow {
  /** `add` = present only in current, `remove` = present only in baseline. */
  kind: LineDiffKind;
  content: string;
  /** 1-based line in the baseline text, or null for pure additions. */
  oldLineNumber: number | null;
  /** 1-based line in the current text, or null for pure deletions. */
  newLineNumber: number | null;
}

export interface LineDiffStat {
  additions: number;
  deletions: number;
}

export interface LineDiff extends LineDiffStat {
  rows: LineDiffRow[];
  /** True when the two texts are byte-identical after line splitting. */
  unchanged: boolean;
}

/** A `hunk` is a maximal run of changed rows plus its surrounding context. */
export interface LineDiffHunk {
  id: string;
  /** 1-based first baseline line covered by this hunk. */
  oldStart: number;
  /** 1-based first current line covered by this hunk. */
  newStart: number;
  rows: LineDiffRow[];
  additions: number;
  deletions: number;
}

/**
 * Splits text into logical lines. CRLF is normalised to LF for comparison only;
 * callers never write these lines back to disk, so the source file's real line
 * endings stay untouched.
 */
export function splitDiffLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  // A trailing newline yields a final empty element that is not a real line.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Full unified diff of `baseline` against `current`.
 *
 * Classic LCS dynamic programming, preceded by common prefix/suffix trimming:
 * dialogue drafts are typically one inserted line deep in an otherwise identical
 * file, so trimming collapses the matrix to a few rows and keeps the diff O(n)
 * for the realistic case while staying exact in the worst case.
 */
export function diffLineTexts(baseline: string, current: string): LineDiff {
  const before = splitDiffLines(baseline);
  const after = splitDiffLines(current);

  if (baseline === current || (before.length === after.length && equal(before, after))) {
    return {
      rows: before.map((content, i) => ({
        kind: "context" as const,
        content,
        oldLineNumber: i + 1,
        newLineNumber: i + 1,
      })),
      additions: 0,
      deletions: 0,
      unchanged: true,
    };
  }

  const rows = lcsRows(before, after);
  let additions = 0;
  let deletions = 0;
  for (const row of rows) {
    if (row.kind === "add") additions += 1;
    else if (row.kind === "remove") deletions += 1;
  }
  return { rows, additions, deletions, unchanged: false };
}

/** Cheap additions/deletions counters for header badges (`+N / -M`). */
export function lineDiffStat(baseline: string, current: string): LineDiffStat {
  const diff = diffLineTexts(baseline, current);
  return { additions: diff.additions, deletions: diff.deletions };
}

/**
 * Groups changed rows into hunks, keeping `contextLines` unchanged rows on each
 * side. Used to render diffs inline in context instead of dumping the whole file
 * when only one section moved.
 */
export function groupLineHunks(diff: LineDiff, contextLines = 3): LineDiffHunk[] {
  const changed: number[] = [];
  diff.rows.forEach((row, i) => {
    if (row.kind !== "context") changed.push(i);
  });
  if (changed.length === 0) return [];

  const included = new Set<number>();
  for (const index of changed) {
    for (let i = index - contextLines; i <= index + contextLines; i += 1) {
      if (i >= 0 && i < diff.rows.length) included.add(i);
    }
  }

  const hunks: LineDiffHunk[] = [];
  let run: LineDiffRow[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const firstOld = run.find((r) => r.oldLineNumber !== null)?.oldLineNumber ?? 1;
    const firstNew = run.find((r) => r.newLineNumber !== null)?.newLineNumber ?? 1;
    hunks.push({
      id: `hunk_${firstOld}_${firstNew}`,
      oldStart: firstOld,
      newStart: firstNew,
      rows: run,
      additions: run.filter((r) => r.kind === "add").length,
      deletions: run.filter((r) => r.kind === "remove").length,
    });
    run = [];
  };

  diff.rows.forEach((row, i) => {
    if (included.has(i)) run.push(row);
    else flush();
  });
  flush();
  return hunks;
}

/** True when `current` diverges from `baseline` in any way. */
export function hasLineDiff(baseline: string, current: string): boolean {
  return !diffLineTexts(baseline, current).unchanged;
}

function equal(a: string[], b: string[]): boolean {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function lcsRows(before: string[], after: string[]): LineDiffRow[] {
  // Trim the common prefix and suffix so the DP matrix stays small.
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) {
    head += 1;
  }
  let tailBefore = before.length;
  let tailAfter = after.length;
  while (
    tailBefore > head &&
    tailAfter > head &&
    before[tailBefore - 1] === after[tailAfter - 1]
  ) {
    tailBefore -= 1;
    tailAfter -= 1;
  }

  const rows: LineDiffRow[] = [];
  const at = (arr: string[], idx: number): string => arr[idx] ?? "";
  for (let i = 0; i < head; i += 1) {
    rows.push({
      kind: "context",
      content: at(before, i),
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
    });
  }

  const midBefore = before.slice(head, tailBefore);
  const midAfter = after.slice(head, tailAfter);

  // dp[i][j] = LCS length of midBefore[i..] vs midAfter[j..]
  const n = midBefore.length;
  const m = midAfter.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const cell = (row: number, col: number): number => dp[row]?.[col] ?? 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = dp[i];
    if (!row) continue;
    for (let j = m - 1; j >= 0; j -= 1) {
      row[j] =
        at(midBefore, i) === at(midAfter, j)
          ? cell(i + 1, j + 1) + 1
          : Math.max(cell(i + 1, j), cell(i, j + 1));
    }
  }

  let i = 0;
  let j = 0;
  let oldNo = head + 1;
  let newNo = head + 1;
  while (i < n && j < m) {
    if (at(midBefore, i) === at(midAfter, j)) {
      rows.push({
        kind: "context",
        content: at(midBefore, i),
        oldLineNumber: oldNo,
        newLineNumber: newNo,
      });
      i += 1;
      j += 1;
      // Both sides advance, otherwise every later context row keeps the line
      // number of the first realigned pair.
      oldNo += 1;
      newNo += 1;
    } else if (cell(i + 1, j) >= cell(i, j + 1)) {
      rows.push({
        kind: "remove",
        content: at(midBefore, i),
        oldLineNumber: oldNo,
        newLineNumber: null,
      });
      i += 1;
      oldNo += 1;
    } else {
      rows.push({
        kind: "add",
        content: at(midAfter, j),
        oldLineNumber: null,
        newLineNumber: newNo,
      });
      j += 1;
      newNo += 1;
    }
  }
  while (i < n) {
    rows.push({
      kind: "remove",
      content: at(midBefore, i),
      oldLineNumber: oldNo,
      newLineNumber: null,
    });
    i += 1;
    oldNo += 1;
  }
  while (j < m) {
    rows.push({
      kind: "add",
      content: at(midAfter, j),
      oldLineNumber: null,
      newLineNumber: newNo,
    });
    j += 1;
    newNo += 1;
  }

  for (let k = tailBefore; k < before.length; k += 1) {
    const offset = before.length - k;
    rows.push({
      kind: "context",
      content: at(before, k),
      oldLineNumber: k + 1,
      newLineNumber: after.length - offset + 1,
    });
  }
  return rows;
}
