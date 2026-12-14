import { describe, expect, it } from "vitest";
import { computeDialogueFileDiff, computeWordDiff } from "@studio/debug/diff-engine";
import { tokenizeDialogueLine } from "@studio/debug/dm-syntax-highlighter";

describe("Debug & Diff Mode (T-DBG-01..08)", () => {
  it("T-DBG-01..02: computes exact +1/-1 surgical diff on a 400-line file", () => {
    const baseLines = Array.from({ length: 400 }, (_, i) =>
      i === 0 ? "~ start" : `Narrator: Line ${i}`
    );
    const editedLines = [...baseLines];
    editedLines[200] = "Narrator: Edited Line 200";

    const diff = computeDialogueFileDiff(
      "Resources/Dialogue Scripts/Long.dialogue",
      baseLines.join("\n") + "\n",
      editedLines.join("\n") + "\n"
    );

    expect(diff.status).toBe("modified");
    expect(diff.additions).toBe(1);
    expect(diff.deletions).toBe(1);
  });

  it("T-DBG-03: returns unchanged with 0 hunks when base and compiled match byte-for-byte", () => {
    const raw = "~ start\nNarrator: Hello.\n=> END\n";
    const diff = computeDialogueFileDiff("Intro.dialogue", raw, raw);
    expect(diff.status).toBe("unchanged");
    expect(diff.hunks).toHaveLength(0);
  });

  it("T-DBG-04: computes intra-line word diff for modified dialogue lines", () => {
    const parts = computeWordDiff(
      "Narrator: Hello world.",
      "Narrator: Hello brave world."
    );
    expect(parts.some((p) => p.added && p.value.includes("brave"))).toBe(true);
  });

  it("T-DBG-05..08: tokenizes Nathan Hoad .dialogue syntax accurately", () => {
    expect(tokenizeDialogueLine("~ start")[0]?.kind).toBe("title");
    expect(tokenizeDialogueLine("# comment")[0]?.kind).toBe("comment");
    expect(tokenizeDialogueLine("=> END")[0]?.kind).toBe("jump");
    expect(tokenizeDialogueLine("if StoryState.gab >= 1")[0]?.kind).toBe("keyword");
    expect(tokenizeDialogueLine("do StoryState.add_gab(1)")[0]?.kind).toBe("mutation");
    expect(tokenizeDialogueLine("- Choice A")[0]?.kind).toBe("choice");
    expect(tokenizeDialogueLine("Parent: Look at 7:30 PM!")[0]?.kind).toBe("speaker");
  });
});
