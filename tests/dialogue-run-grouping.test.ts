/**
 * The bottom `+` dialogue extender and its visual-only grouping substrate.
 *
 * Contracts under test:
 *  - consecutive `dialogue_line` beats project into ONE taller card whose
 *    rows are the real beats (`beats`/`lastBeatUid`), while the CST keeps one
 *    independent beat per line and emission stays byte-identical;
 *  - every internal row uid resolves to the card's canvas node id;
 *  - wiring (quick-insert, drops, edges) anchors on the LAST row;
 *  - `removeBeat` deletes exactly one row and re-derives the rest;
 *  - stacked cards keep the layout engine's zero-overlap guarantee.
 */
import { describe, expect, it } from "vitest";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import {
  buildCanvasGraph,
  DIALOGUE_DIVIDER_HEIGHT,
  estimateDialogueCardHeight,
  findNodeUidForBeat,
  layoutUnits,
} from "@studio/whiteboard/canvas-graph";
import {
  overlappingPairs,
  type PlacedBox,
} from "@studio/whiteboard/tree-layout";
import { createAppendedDialogueBeat } from "@studio/whiteboard/beat-factories";
import {
  createQuickInsertBeat,
  createFunctionCallBeat,
} from "@studio/whiteboard/beat-factories";
import { findBeatInFile, removeBeat } from "@studio/whiteboard/beat-mutations";
import type { ReflectedFunction } from "@core/ast/schema-contract";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;

function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_runs_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Runs${sequence}.dialogue`,
    repoPath: `dialogue/Runs${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

/** A single section with three consecutive lines, then the terminal. */
const RUN_SOURCE = [
  "~ start",
  "\tdad: hello",
  "\tdad: appending",
  "\tdad: still talking",
  "\t=> END",
  "",
].join("\n");

const SAMPLE_FN: ReflectedFunction = {
  name: "set_flag",
  singleton: "StoryState",
  role: "flag-action",
  params: [],
  returnType: "void",
  docComment: "",
  isStatic: false,
};

function boxesOf(graph: ReturnType<typeof buildCanvasGraph>): Map<string, PlacedBox> {
  return new Map(
    graph.nodes.map((node) => [
      node.id,
      { x: node.position.x, y: node.position.y, width: node.width, height: node.height },
    ])
  );
}

function runBeats(file: ScriptFileAST): BeatNode[] {
  return file.sections[0]!.body.slice(0, 3);
}

describe("grouped dialogue run projection (canvas-only)", () => {
  it("projects 3 consecutive beats into 1 card and keeps emission byte-identical", () => {
    const file = parse(RUN_SOURCE);
    const graph = buildCanvasGraph(file);
    const [first, second, third] = runBeats(file);

    const cards = graph.nodes.filter((node) => node.type === "dialogue_line");
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.id).toBe(first!.uid);
    expect(card.data.beats).toHaveLength(3);
    expect(card.data.beats?.map((row) => row.uid)).toEqual([
      first!.uid,
      second!.uid,
      third!.uid,
    ]);
    expect(card.data.beats?.map((row) => row.text)).toEqual([
      "hello",
      "appending",
      "still talking",
    ]);
    expect(card.data.lastBeatUid).toBe(third!.uid);

    // Grouping is a projection: the CST still holds independent beats, and
    // untouched parse → emit round-trips byte-for-byte.
    expect(file.sections[0]!.body.filter((b) => b.kind === "dialogue_line")).toHaveLength(3);
    expect(emitDialogueFile(file)).toBe(RUN_SOURCE);
  });

  it("splits the run at any non-dialogue beat (grouping never spans blocks)", () => {
    const file = parse(
      [
        "~ start",
        "\tpa: one",
        "\tpa: two",
        "\tnarr: aside",
        "\t- Option A",
        "\t\tpa: three",
        "\tpa: four",
        "\t=> END",
        "",
      ].join("\n")
    );
    const units = layoutUnits(file.sections[0]!.body);
    // [group(1,2)] [single aside] [single hub] [single END]  (3/4 live in bodies)
    expect(units.map((unit) => unit.kind)).toEqual([
      "group",
      "single",
      "single",
      "single",
    ]);
    const graph = buildCanvasGraph(file);
    const cards = graph.nodes.filter(
      (node) => node.type === "dialogue_line" && (node.data.beats?.length ?? 0) > 1
    );
    expect(cards).toHaveLength(1); // the option-body pair stays a separate run
    expect(graph.nodes.find((n) => n.data.label === "three")?.data.beats).toBeUndefined();
  });

  it("findNodeUidForBeat maps EVERY row of the run to the card id", () => {
    const file = parse(RUN_SOURCE);
    const [first, second, third] = runBeats(file);
    expect(findNodeUidForBeat(file, first!.uid)).toBe(first!.uid);
    expect(findNodeUidForBeat(file, second!.uid)).toBe(first!.uid);
    expect(findNodeUidForBeat(file, third!.uid)).toBe(first!.uid);
    // A beat outside any run resolves to itself.
    const end = file.sections[0]!.body[3]!;
    expect(findNodeUidForBeat(file, end.uid)).toBe(end.uid);
    expect(findNodeUidForBeat(file, "nope::dialogue_line::99")).toBe(null);
  });

  it("reserves a taller box for the stack and keeps overlappingPairs at 0", () => {
    const file = parse(RUN_SOURCE);
    const single = parse(
      ["~ start", "\tpa: one", "\t=> END", ""].join("\n")
    );
    const runGraph = buildCanvasGraph(file);
    const card = runGraph.nodes.find((node) => node.data.beats)!;
    const solo = buildCanvasGraph(single).nodes.find((node) => node.data.beats === undefined && node.type === "dialogue_line")!;
    expect(card.height).toBeGreaterThan(solo.height + 3 * 40);

    expect(overlappingPairs(boxesOf(runGraph))).toEqual([]);
  });

  it("estimates 6+ wrapped, tagged rows with every divider and tag wrap included", () => {
    const longText =
      "This is a deliberately long dialogue line that wraps across several visual rows inside the card body";
    const wrappedSource = [
      "~ start",
      ...Array.from(
        { length: 6 },
        () =>
          `\tJas [#Smirk] [#blur:0.4] [#keyword:Apologize]: ${longText}`
      ),
      "\t=> END",
      "",
    ].join("\n");
    const shortSource = [
      "~ start",
      ...Array.from({ length: 6 }, (_, i) => `\tJas: short ${i}`),
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(wrappedSource);
    const shortFile = parse(shortSource);
    const graph = buildCanvasGraph(file);
    const shortGraph = buildCanvasGraph(shortFile);
    const card = graph.nodes.find((node) => node.type === "dialogue_line")!;
    const shortCard = shortGraph.nodes.find(
      (node) => node.type === "dialogue_line"
    )!;
    expect(card.data.beats).toHaveLength(6);

    // Layout height matches the exported estimator, which counts the outer
    // chrome/footer, every row's header + wrapped textarea + wrapped tag row,
    // and the 24px `Split Card Here` divider between adjacent rows.
    const dialogueBeats = file.sections[0]!.body.filter(
      (beat): beat is Extract<BeatNode, { kind: "dialogue_line" }> =>
        beat.kind === "dialogue_line"
    );
    expect(dialogueBeats).toHaveLength(6);
    expect(card.height).toBe(estimateDialogueCardHeight(dialogueBeats));

    const chromeAndFooter = 40 + 14; // p-2.5 + border + append spacer + clearance
    const minRow = 30 + (2 * 20 + 10) + 28; // header + 2 prose rows + 1 tag row
    expect(card.height).toBeGreaterThanOrEqual(
      chromeAndFooter + 6 * minRow + 5 * DIALOGUE_DIVIDER_HEIGHT
    );
    // Wrapped prose + extra tag pills must reserve substantially more than the
    // six short lines and the same row count.
    expect(card.height).toBeGreaterThan(
      shortCard.height + 6 * (2 * 20) // at least 2 extra prose lines per row
    );
    // Wrapped cards still keep downstream beats clear of each other.
    expect(overlappingPairs(boxesOf(graph))).toEqual([]);
  });

  it("wires incoming + outgoing edges to the card, never to inner rows", () => {
    const file = parse(RUN_SOURCE);
    const graph = buildCanvasGraph(file);
    const [first, second, third] = runBeats(file);
    const end = file.sections[0]!.body[3]!;

    // title → card(first); card → END as ONE wire (inner seq edges are hidden).
    const titleEdge = graph.edges.find((edge) => edge.target === first!.uid);
    expect(titleEdge?.source.startsWith("title_")).toBe(true);
    const seqEdges = graph.edges.filter((edge) => edge.id.startsWith("edge_seq_"));
    expect(seqEdges).toHaveLength(1);
    expect(seqEdges[0]).toMatchObject({ source: first!.uid, target: end.uid });
    expect(
      graph.edges.some(
        (edge) =>
          edge.target === second!.uid ||
          edge.target === third!.uid ||
          edge.source === second!.uid ||
          edge.source === third!.uid
      )
    ).toBe(false);
  });
});

describe("createAppendedDialogueBeat (bottom +)", () => {
  it("appends an independent beat inheriting the anchor speaker", () => {
    const file = parse(RUN_SOURCE);
    const [first, , third] = runBeats(file);
    const next = createAppendedDialogueBeat(file, third!.uid);
    const body = next.sections[0]!.body;
    expect(body).toHaveLength(5); // was dad,dad,dad,END → 4 dialogue + END
    const appended = body[3]!;
    expect(appended.kind).toBe("dialogue_line");
    if (appended.kind === "dialogue_line") {
      expect(appended.speaker).toBe("dad");
      // A REAL beat: its own uid + dirty span, never continuation text.
      expect(appended.uid).toBe(`${next.fileId}::dialogue_line::3`);
      expect(appended.continuationLines).toEqual([]);
      expect(appended.span.dirty).toBe(true);
      expect(findBeatInFile(next, appended.uid)).toBe(appended);
    }
    // It joins the same grouped card on re-projection.
    const card = buildCanvasGraph(next).nodes.find((n) => n.id === first!.uid)!;
    expect(card.data.beats).toHaveLength(4);
    expect(card.data.lastBeatUid).toBe(appended.uid);
    // Emission now carries the new line (only the appended beat changed).
    expect(emitDialogueFile(next)).toContain("dad: …");
  });

  it("is a no-op for unknown anchors and non-dialogue beats", () => {
    const file = parse(RUN_SOURCE);
    expect(createAppendedDialogueBeat(file, "missing::uid")).toBe(file);
    const end = file.sections[0]!.body[3]!;
    expect(createAppendedDialogueBeat(file, end.uid)).toBe(file);
  });
});

describe("removeBeat (side −)", () => {
  it("deletes one stacked row, keeps the rest, and re-reports lastBeatUid", () => {
    const file = parse(RUN_SOURCE);
    const [first, second, third] = runBeats(file);

    const middle = removeBeat(file, second!.uid);
    expect(middle.sections[0]!.body.map((b) => b.uid)).toEqual([
      first!.uid,
      third!.uid,
      file.sections[0]!.body[3]!.uid,
    ]);
    const midGraph = buildCanvasGraph(middle);
    const card = midGraph.nodes.find((n) => n.data.beats)!;
    expect(card.data.beats).toHaveLength(2);
    expect(card.data.lastBeatUid).toBe(third!.uid);
    expect(overlappingPairs(boxesOf(midGraph))).toEqual([]);
    // The draft re-emits without the removed line; the wire to END survives.
    expect(emitDialogueFile(middle)).not.toContain("appending");
    expect(midGraph.edges.some((e) => e.target === middle.sections[0]!.body[2]!.uid)).toBe(true);

    const lastAgain = removeBeat(middle, third!.uid);
    expect(lastAgain.sections[0]!.body).toHaveLength(2); // dad + END
    // One beat left: it renders as a plain single card, never an empty group.
    const soloCard = buildCanvasGraph(lastAgain).nodes.find(
      (n) => n.type === "dialogue_line"
    )!;
    expect(soloCard.data.beats).toBeUndefined();

    // Unknown uid: identity, no churn.
    expect(removeBeat(file, "nope::dialogue_line::99")).toBe(file);
  });

  it("reaches nested option/branch bodies and the preamble", () => {
    const nested = parse(
      [
        "~ start",
        "\tpa: solo",
        "\t- Take it",
        "\t\tkid: extra",
        "\t\tkid: delete me",
        "\t=> END",
        "",
      ].join("\n")
    );
    const hub = nested.sections[0]!.body[1]!;
    expect(hub.kind).toBe("choice_hub");
    if (hub.kind !== "choice_hub") throw new Error("fixture drift");
    const inner = hub.options[0]!.body[1]!;
    const removed = removeBeat(nested, inner.uid);
    const hubAfter = removed.sections[0]!.body[1]!;
    expect(hubAfter.kind === "choice_hub" && hubAfter.options[0]!.body).toHaveLength(1);
    // The nested run's remaining line keeps its own card.
    expect(
      buildCanvasGraph(removed).nodes.some((n) => n.data.label === "extra")
    ).toBe(true);
  });
});

describe("last-row anchoring (right + / divider splice)", () => {
  it("quick-insert from the card anchors AFTER the whole run", () => {
    const file = parse(RUN_SOURCE);
    const [first, second, third] = runBeats(file);
    const graph = buildCanvasGraph(file);
    const card = graph.nodes.find((n) => n.id === first!.uid)!;

    const next = createQuickInsertBeat(file, card.data.lastBeatUid!, "choice_hub", {
      schemaVersion: "1.0.0",
      targetDialogueDir: "d",
      maxLineLength: 100,
      excludedMethods: [],
      characters: [{ speaker: "dad", allowedExpressions: [], disabledExpressions: [] }],
      apiContract: undefined,
    });
    const body = next.sections[0]!.body;
    // Choice lands after `still talking`, NOT after `hello`.
    expect(body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "dialogue_line",
      "dialogue_line",
      "choice_hub",
      "end_terminal",
    ]);
    const after = buildCanvasGraph(next);
    // The card still holds all three rows and wires onward to the hub.
    const sameCard = after.nodes.find((n) => n.id === first!.uid)!;
    expect(sameCard.data.beats).toHaveLength(3);
    expect(sameCard.data.lastBeatUid).toBe(third!.uid);
    expect(after.edges.some((e) => e.source === first!.uid && e.target === body[3]!.uid)).toBe(true);
    void second;
  });

  it("splicing a call after beats[0] splits the run into card → ƒ → card", () => {
    const file = parse(RUN_SOURCE);
    const [first, second, third] = runBeats(file);
    const spliced = createFunctionCallBeat(file, first!.uid, SAMPLE_FN, "do StoryState.set_flag()", "after");
    const graph = buildCanvasGraph(spliced);

    const fn = graph.nodes.find((n) => n.type === "function_call")!;
    // First card now holds ONLY beat0; the tail re-grouped as its own card.
    const head = graph.nodes.find((n) => n.id === first!.uid)!;
    expect(head.data.beats).toBeUndefined(); // single-row card
    const tail = graph.nodes.find((n) => n.id === second!.uid)!;
    expect(tail.data.beats?.map((r) => r.uid)).toEqual([second!.uid, third!.uid]);
    expect(tail.data.lastBeatUid).toBe(third!.uid);

    // Chain order preserved: head → ƒ → tail → END.
    expect(graph.edges.some((e) => e.source === first!.uid && e.target === fn.id)).toBe(true);
    expect(graph.edges.some((e) => e.source === fn.id && e.target === second!.uid)).toBe(true);
    expect(overlappingPairs(boxesOf(graph))).toEqual([]);
    // The CST keeps three independent beats.
    expect(spliced.sections[0]!.body.filter((b) => b.kind === "dialogue_line")).toHaveLength(3);
  });
});
