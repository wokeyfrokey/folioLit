import { describe, expect, it } from "vitest";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import {
  mergeAdjacentDialogueCards,
  splitDialogueCardAtRow,
} from "@core/beat-mutations";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";
import { ScriptHistoryEngine } from "@studio/hooks/useScriptHistory";

registerGodotNathanHoadDialect(undefined, true);

let seq = 0;
function parse(rawText: string): ScriptFileAST {
  seq += 1;
  return parseDialogueFile({
    fileId: `file_split_merge_${seq}`,
    folderId: "__default__",
    folderSlug: "",
    fileName: `SplitMerge${seq}.dialogue`,
    repoPath: `Resources/Dialogue Scripts/SplitMerge${seq}.dialogue`,
    baseBlobSha: null,
    rawText,
  });
}

const FOUR_ROW_SCRIPT = [
  "~ start",
  "\tGabriel: Line one [#calm]",
  "\tJasmine: Line two",
  "\tGabriel: Line three [#tense]",
  "\tJasmine: Line four",
  "\t=> END",
  "",
].join("\n");

describe("Beat-Card Split & Merge (#5b Text-Morphism)", () => {
  it("splits a 4-row DialogueLineNode at row boundary 1 into two 2-row cards wired sequentially, preserving dirty: false on untouched lines", () => {
    const file = parse(FOUR_ROW_SCRIPT);
    const firstBeat = file.sections[0]!.body[0]!;

    const splitFile = splitDialogueCardAtRow(file, firstBeat.uid, 1);
    expect(splitFile).not.toBe(file);
    expect(splitFile.dirty).toBe(true);

    // Untouched dialogue beats keep dirty: false
    const dialogueBeats = splitFile.sections[0]!.body.filter(
      (b) => b.kind === "dialogue_line"
    );
    expect(dialogueBeats).toHaveLength(4);
    for (const beat of dialogueBeats) {
      expect(beat.span.dirty).toBe(false);
    }

    const graph = buildCanvasGraph(splitFile);
    const dialogueCards = graph.nodes.filter((n) => n.type === "dialogue_line");
    expect(dialogueCards).toHaveLength(2);
    expect(dialogueCards[0]!.data.beats).toHaveLength(2);
    expect(dialogueCards[1]!.data.beats).toHaveLength(2);

    // Sequential mergeable edge connects Card A -> Card B
    const seqEdge = graph.edges.find(
      (e) =>
        e.source === dialogueCards[0]!.id &&
        e.target === dialogueCards[1]!.id
    );
    expect(seqEdge).toBeDefined();
    expect(seqEdge?.canMergeDialogue).toBe(true);
    expect(seqEdge?.upperLastBeatUid).toBe(dialogueBeats[1]!.uid);
    expect(seqEdge?.lowerFirstBeatUid).toBe(dialogueBeats[2]!.uid);

    // Valid .dialogue round-trip
    const emitted = emitDialogueFile(splitFile);
    const reparsed = parse(emitted);
    const reparsedGraph = buildCanvasGraph(reparsed);
    expect(reparsedGraph.nodes.filter((n) => n.type === "dialogue_line")).toHaveLength(2);
  });

  it("merges two adjacent 2-row DialogueLineNode cards back into one 4-row card with intact tags and wiring", () => {
    const file = parse(FOUR_ROW_SCRIPT);
    const firstBeat = file.sections[0]!.body[0]!;
    const splitFile = splitDialogueCardAtRow(file, firstBeat.uid, 1);

    const dialogueBeats = splitFile.sections[0]!.body.filter(
      (b) => b.kind === "dialogue_line"
    );
    const mergedFile = mergeAdjacentDialogueCards(
      splitFile,
      dialogueBeats[1]!.uid,
      dialogueBeats[2]!.uid
    );

    const graph = buildCanvasGraph(mergedFile);
    const dialogueCards = graph.nodes.filter((n) => n.type === "dialogue_line");
    expect(dialogueCards).toHaveLength(1);
    expect(dialogueCards[0]!.data.beats).toHaveLength(4);
    // Value-less `[#x]` tags are expression/stage-direction rows per the
    // canvas-graph row contract (see rowForBeat), not rendered tag chips.
    expect(dialogueCards[0]!.data.beats?.[0]!.expression).toBe("calm");
    expect(dialogueCards[0]!.data.beats?.[2]!.expression).toBe("tense");
    expect(dialogueCards[0]!.data.beats?.[0]!.tags).toEqual([]);
    expect(dialogueCards[0]!.data.beats?.[2]!.tags).toEqual([]);

    // Outgoing wire to END terminal remains intact
    const endNode = graph.nodes.find((n) => n.type === "end_terminal");
    expect(endNode).toBeDefined();
    expect(
      graph.edges.some(
        (e) => e.source === dialogueCards[0]!.id && e.target === endNode!.id
      )
    ).toBe(true);
  });

  it("rejects merging across a ChoiceHub, Condition, or section boundary (dirty: false)", () => {
    const crossBoundary = parse(
      [
        "~ start",
        "\tGabriel: Before choice.",
        "\t- Option A",
        "\tGabriel: After choice.",
        "\tif StoryState.flag",
        "\t\tGabriel: Inside if.",
        "\tGabriel: After condition.",
        "",
        "~ second",
        "\tJasmine: Other section.",
        "\t=> END",
        "",
      ].join("\n")
    );

    const b0 = crossBoundary.sections[0]!.body[0]!;
    const bAfterChoice = crossBoundary.sections[0]!.body[2]!;
    const bAfterCond = crossBoundary.sections[0]!.body[4]!;
    const bSecondSec = crossBoundary.sections[1]!.body[0]!;

    expect(mergeAdjacentDialogueCards(crossBoundary, b0.uid, bAfterChoice.uid)).toBe(
      crossBoundary
    );
    expect(mergeAdjacentDialogueCards(crossBoundary, bAfterChoice.uid, bAfterCond.uid)).toBe(
      crossBoundary
    );
    expect(mergeAdjacentDialogueCards(crossBoundary, bAfterCond.uid, bSecondSec.uid)).toBe(
      crossBoundary
    );
    expect(crossBoundary.dirty).toBe(false);
  });

  it("restores exact pre-split and pre-merge AST in 1 undo step on ScriptHistoryEngine", () => {
    const file = parse(FOUR_ROW_SCRIPT);
    const history = new ScriptHistoryEngine();

    const firstBeat = file.sections[0]!.body[0]!;
    history.record(file.fileId, file);
    const splitAst = splitDialogueCardAtRow(file, firstBeat.uid, 1);

    const beats = splitAst.sections[0]!.body.filter((b) => b.kind === "dialogue_line");
    history.record(file.fileId, splitAst);
    const mergedAst = mergeAdjacentDialogueCards(splitAst, beats[1]!.uid, beats[2]!.uid);

    // 1 step Undo -> back to 2-card split state
    const undoMerge = history.undo(file.fileId, mergedAst);
    expect(undoMerge).not.toBeNull();
    expect(
      buildCanvasGraph(undoMerge!).nodes.filter((n) => n.type === "dialogue_line")
    ).toHaveLength(2);

    // 1 more Undo -> back to original 1-card 4-row state
    const undoSplit = history.undo(file.fileId, undoMerge!);
    expect(undoSplit).not.toBeNull();
    expect(
      buildCanvasGraph(undoSplit!).nodes.filter((n) => n.type === "dialogue_line")
    ).toHaveLength(1);
    expect(undoSplit!.dirty).toBe(false);
  });
});
