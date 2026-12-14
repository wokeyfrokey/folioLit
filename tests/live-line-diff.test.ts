import { describe, expect, it } from "vitest";
import {
  diffLineTexts,
  groupLineHunks,
  hasLineDiff,
  lineDiffStat,
  splitDiffLines,
} from "@core/diff/line-diff";

/**
 * The green/red source colours in Split View and the `.dialogue` drawer come from
 * this LCS utility, so its identity rules are what protect the writer from a
 * misleading diff.
 */
describe("Core line diff (LCS)", () => {
  const base = ["~ start", "Narrator: One.", "Narrator: Two.", "=> END"].join("\n");

  it("marks only the changed line and keeps context rows", () => {
    const current = ["~ start", "Narrator: One!", "Narrator: Two.", "=> END"].join("\n");
    const diff = diffLineTexts(base, current);

    expect(diff.rows.filter((r) => r.kind === "add")).toHaveLength(1);
    expect(diff.rows.filter((r) => r.kind === "remove")).toHaveLength(1);
    expect(diff.rows.filter((r) => r.kind === "context")).toHaveLength(3);
    expect(diff.rows.find((r) => r.kind === "add")?.content).toBe("Narrator: One!");
  });

  it("reports +N/-M stats and equality", () => {
    expect(lineDiffStat(base, base)).toEqual({ additions: 0, deletions: 0 });
    expect(hasLineDiff(base, base)).toBe(false);

    const inserted = `${base}\nNarrator: Three.`;
    expect(lineDiffStat(base, inserted)).toEqual({ additions: 1, deletions: 0 });
    expect(hasLineDiff(base, inserted)).toBe(true);
  });

  it("treats a middle insert as one add, not a cascade of rewrites", () => {
    // A naive index comparison would flag every following line as changed.
    const current = ["~ start", "Narrator: One.", "Narrator: Aside.", "Narrator: Two.", "=> END"].join("\n");
    const stat = lineDiffStat(base, current);
    expect(stat).toEqual({ additions: 1, deletions: 0 });
  });

  it("preserves CRLF by normalising for comparison only", () => {
    const crlf = base.replace(/\n/g, "\r\n");
    expect(lineDiffStat(crlf, base)).toEqual({ additions: 0, deletions: 0 });
    // Row content never carries the carriage return into the renderer.
    expect(diffLineTexts(crlf, crlf).rows.every((r) => !r.content.includes("\r"))).toBe(true);
  });

  it("does not count a trailing-newline-only change as an edit", () => {
    expect(splitDiffLines("a\nb\n")).toEqual(["a", "b"]);
    expect(lineDiffStat("a\nb", "a\nb\n")).toEqual({ additions: 0, deletions: 0 });
  });

  it("groups changed rows into hunks with surrounding context", () => {
    const before = Array.from({ length: 20 }, (_, i) => `Narrator: Line ${i}`);
    const after = [...before];
    after[2] = "Narrator: Edited early";
    after[17] = "Narrator: Edited late";

    const hunks = groupLineHunks(diffLineTexts(before.join("\n"), after.join("\n")), 2);
    expect(hunks).toHaveLength(2);
    // Edited 1-based lines are 3 and 18; each hunk absorbs two context lines.
    expect(hunks[0]?.oldStart).toBeLessThanOrEqual(2);
    expect(hunks[1]?.oldStart).toBeGreaterThan(14);
    expect(hunks.map((h) => [h.additions, h.deletions])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(hunks.every((h) => h.rows.some((r) => r.kind !== "context"))).toBe(true);
  });

  it("advances gutter line numbers across later context rows", () => {
    // Regression: matched rows inside the diffed window must bump both counters,
    // otherwise the gutter repeats the first realigned line number forever.
    const before = Array.from({ length: 20 }, (_, i) => `Narrator: Line ${i}`);
    const after = [...before];
    after[2] = "Narrator: Edited early";
    after[17] = "Narrator: Edited late";

    const rows = diffLineTexts(before.join("\n"), after.join("\n")).rows;
    const context = rows.filter((r) => r.kind === "context");
    expect(new Set(context.map((r) => r.oldLineNumber)).size).toBe(context.length);
    expect(context[context.length - 1]?.oldLineNumber).toBe(20);
    expect(context[context.length - 1]?.newLineNumber).toBe(20);
  });

  it("handles empty baselines as a pure addition", () => {
    const diff = diffLineTexts("", base);
    expect(diff.additions).toBe(4);
    expect(diff.deletions).toBe(0);
  });
});
