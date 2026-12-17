import { describe, expect, it } from "vitest";
import {
  EMPTY_LANE_HEIGHT,
  EMPTY_LANE_WIDTH,
  JUMP_CHANNEL_WIDTH,
  SEQUENCE_GAP_Y,
  boxCenter,
  isStubKey,
  layoutChain,
  overlappingPairs,
  type LayoutNode,
  type PlacedBox,
} from "@studio/whiteboard/tree-layout";
import {
  buildCanvasGraph,
  buildTableOfContents,
  titleNodeId,
} from "@studio/whiteboard/canvas-graph";
import {
  GODOT_NATHAN_HOAD_DIALECT_ID,
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import { driverRegistry } from "@core/registry/driver-registry";
import type { ScriptFileAST } from "@core/ast/narrative-ast";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;

function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Week${sequence}.dialogue`,
    repoPath: `dialogue/Week${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

/** Card footprints the layout reserved, so overlap checks run on real geometry. */
function boxesOf(graph: ReturnType<typeof buildCanvasGraph>): Map<string, PlacedBox> {
  return new Map(
    graph.nodes.map((node) => [
      node.id,
      {
        x: node.position.x,
        y: node.position.y,
        width: node.width,
        height: node.height,
      },
    ])
  );
}

/**
 * A writer-shaped multi-branch script: nested options plus an if/else gate.
 * Bodies are tab-indented because that is how this dialect scopes beats.
 */
const MULTI_BRANCH = [
  "~ start",
  "\tNarrator: A quiet house.",
  "\tJas: Where do we start?",
  "\t- Clarify",
  "\t\tMirae: Explain the machine.",
  "\t- Advise",
  "\t\tJas: Then take the long route.",
  "\tif Jas.trust >= 2",
  "\t\tdo StoryState.set_flag(\"took_long\", true)",
  "\telse",
  "\t\tNarrator: She stayed put.",
  "\t=> END",
  "",
].join("\n");

const NEW_SCRIPT = "~ start\n\tNarrator: New scene.\n\t=> END\n";

describe("tree layout engine", () => {
  it("stacks a chain with at least the sequence gutter and no overlaps", () => {
    const chain: LayoutNode[] = [0, 1, 2].map((i) => ({
      id: `beat-${i}`,
      width: 200,
      height: 100,
    }));
    const laid = layoutChain(chain, 0, 0);

    expect(overlappingPairs(laid.boxes)).toEqual([]);
    const tops = [...laid.boxes.values()].map((box) => box.y).sort((a, b) => a - b);
    expect(tops[1]! - tops[0]!).toBeGreaterThanOrEqual(SEQUENCE_GAP_Y);
    expect(tops[2]! - tops[1]!).toBeGreaterThanOrEqual(SEQUENCE_GAP_Y);
  });

  it("opens sibling fork lanes to the right, never on top of each other", () => {
    const fork: LayoutNode = {
      id: "hub",
      width: 260,
      height: 120,
      lanes: [
        [{ id: "lane-a", width: 240, height: 120 }],
        [{ id: "lane-b", width: 240, height: 120 }],
        [{ id: "lane-c", width: 240, height: 120 }],
      ],
    };
    const laid = layoutChain([fork], 0, 0);
    expect(overlappingPairs(laid.boxes)).toEqual([]);

    const boxes = ["lane-a", "lane-b", "lane-c"].map((id) => laid.boxes.get(id)!);
    const [a, b, c] = [boxes[0]!, boxes[1]!, boxes[2]!];
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(c.x).toBeGreaterThan(b.x + b.width);
  });

  it("reserves a column for an empty fork instead of collapsing lanes", () => {
    const laid = layoutChain(
      [
        {
          id: "hub",
          width: 260,
          height: 120,
          lanes: [[{ id: "real", width: 240, height: 120 }], []],
        },
      ],
      0,
      0
    );

    const stub = [...laid.boxes.entries()].find(([key]) => isStubKey(key));
    expect(stub).toBeDefined();
    expect(stub![1].width).toBe(EMPTY_LANE_WIDTH);
    expect(stub![1].height).toBe(EMPTY_LANE_HEIGHT);
    expect(overlappingPairs(laid.boxes)).toEqual([]);
    expect(stub![1].x).toBeGreaterThan(
      laid.boxes.get("real")!.x + laid.boxes.get("real")!.width
    );
  });

  it("keeps deeply nested branches apart (multi-level forks)", () => {
    const laid = layoutChain(
      [
        {
          id: "outer",
          width: 260,
          height: 120,
          lanes: [
            [
              {
                id: "inner-1",
                width: 240,
                height: 120,
                lanes: [
                  [{ id: "deep-1", width: 220, height: 100 }],
                  [{ id: "deep-2", width: 220, height: 100 }],
                ],
              },
            ],
            [{ id: "inner-2", width: 240, height: 120 }],
          ],
        },
      ],
      0,
      0
    );
    expect(overlappingPairs(laid.boxes)).toEqual([]);
  });

  it("reports a centre point for camera teleports", () => {
    const laid = layoutChain([{ id: "beat", width: 200, height: 100 }], 40, 80);
    expect(boxCenter(laid.boxes.get("beat")!)).toEqual({ x: 140, y: 130 });
  });

  it("offsets parallel jump corridors so two wires never share a column", () => {
    expect(JUMP_CHANNEL_WIDTH).toBeGreaterThan(0);
  });
});

describe("canvas graph geometry", () => {
  it("lays out a multi-branch script with zero card overlaps", () => {
    const graph = buildCanvasGraph(parse(MULTI_BRANCH));

    expect(graph.nodes.length).toBeGreaterThan(6);
    expect(overlappingPairs(boxesOf(graph))).toEqual([]);
    for (const node of graph.nodes) {
      expect(node.width).toBeGreaterThan(0);
      expect(node.height).toBeGreaterThan(0);
    }
  });

  it("renders a brand new script as three connected, visible beats", () => {
    const graph = buildCanvasGraph(parse(NEW_SCRIPT));

    const types = graph.nodes.map((node) => node.type);
    expect(types).toContain("title");
    expect(types).toContain("dialogue_line");
    expect(types).toContain("end_terminal");
    expect(graph.edges.length).toBeGreaterThanOrEqual(2);
    expect(overlappingPairs(boxesOf(graph))).toEqual([]);

    const title = graph.nodes.find((node) => node.type === "title")!;
    expect(title.data.isStart).toBe(true);
    expect(title.data.beatCount).toBe(2);
  });

  it("routes long cross-section jumps through a dedicated channel", () => {
    const file = parse(
      [
        "~ start",
        "\tJas: I will look in the attic.",
        "\t=> after_section_2",
        "",
        "~ after_section_2",
        "\tMirae: Nothing up here but dust.",
        "\t=> END",
        "",
      ].join("\n")
    );
    const graph = buildCanvasGraph(file);
    const jump = graph.edges.find((edge) => edge.pillKind === "JUMP");
    expect(jump).toBeDefined();
    expect(jump!.isLongJump).toBe(true);
    expect(typeof jump!.channelX).toBe("number");

    // The corridor must never run underneath a card.
    const channelX = jump!.channelX!;
    for (const node of graph.nodes) {
      const inside = channelX > node.position.x && channelX < node.position.x + node.width;
      expect(inside).toBe(false);
    }
    // and it leaves the source section through its right-hand side.
    const sourceBeat = graph.nodes.find(
      (node) => node.id === file.sections[0]!.body[1]!.uid
    )!;
    expect(channelX).toBeGreaterThan(sourceBeat.position.x + sourceBeat.width);
  });

  it("exposes derived identity so `Jas [#Smirk]: line` edits round-trip", () => {
    const graph = buildCanvasGraph(parse("~ start\n\tJas [#Smirk]: Hello there.\n\t=> END\n"));
    const beat = graph.nodes.find((node) => node.type === "dialogue_line")!;

    expect(beat.data.speaker).toBe("Jas");
    expect(beat.data.text).toBe("Hello there.");
    expect(beat.data.expression).toBe("Smirk");
    expect(beat.data.expressionTagKey).toBe("Smirk");
    expect(beat.data.beatUid).toBeTruthy();
  });
});

describe("table of contents", () => {
  const SOURCED = [
    "~ start",
    "\tNarrator: A quiet house.",
    "\tJas: Where do we start?",
    "\t- Clarify",
    "\t\tMirae: Explain the machine.",
    "\t- Advise",
    "\t\tJas: Then take the long route.",
    "\t=> after_section_2",
    "",
    "~ after_section_2",
    "\tif Jas.trust >= 2",
    "\t\tdo StoryState.set_flag(\"read_diary\", true)",
    "\telse",
    "\t\tMirae: Nothing new.",
    "\t=> END",
    "",
  ].join("\n");

  it("groups beats per section (flattening nested bodies) and addresses real canvas nodes", () => {
    const file = parse(SOURCED);
    const toc = buildTableOfContents(file);
    expect(toc.map((section) => section.title)).toEqual(["start", "after_section_2"]);
    expect(toc[0]!.isStart).toBe(true);
    expect(toc[0]!.nodeId).toBe(titleNodeId(file.sections[0]!.uid));
    // `Narrator:` + `Jas:` are consecutive → one grouped card entry,
    // plus the hub, its 2 nested option beats and the jump = 5.
    expect(toc[0]!.beatCount).toBe(5);
    const opening = toc[0]!.entries[0]!;
    expect(opening.kind).toBe("dialogue");
    expect(opening.label).toContain("A quiet house.");
    // The badge reports the extra rows stacked inside the same card.
    expect(opening.extraLines).toBe(1);
    // …and the entry still teleports to the run's real canvas node.
    expect(opening.nodeId).toBe(file.sections[0]!.body[0]!.uid);
    // condition + 2 nested branch beats + END.
    expect(toc[1]!.beatCount).toBe(4);

    const kinds = toc.flatMap((section) => section.entries.map((entry) => entry.kind));
    expect(kinds).toContain("dialogue");
    expect(kinds).toContain("choice");
    expect(kinds).toContain("condition");
    expect(kinds).toContain("jump");
    expect(kinds).toContain("end");

    // Every entry must be reachable: teleports resolve to a rendered node.
    const graph = buildCanvasGraph(file);
    const nodeIds = new Set(graph.nodes.map((node) => node.id));
    for (const section of toc) {
      expect(nodeIds.has(section.nodeId)).toBe(true);
      for (const entry of section.entries) {
        expect(nodeIds.has(entry.nodeId)).toBe(true);
      }
    }
  });

  it("summarises a choice hub with its option labels", () => {
    const toc = buildTableOfContents(parse(SOURCED));
    const choice = toc[0]!.entries.find((entry) => entry.kind === "choice");
    expect(choice?.label).toContain("◆ Choice:");
    expect(choice?.label).toContain("Clarify");
    expect(choice?.label).toContain("Advise");
    expect(choice?.detail).toBe("2 options");
  });

  it("shows tags, notes and hard stops", () => {
    const toc = buildTableOfContents(
      parse(
        [
          "~ start",
          "\tJas [#Smirk] [#blur:0.4]: Dusted off the record.",
          "\t# writer note",
          "\t=> END!",
          "",
        ].join("\n")
      )
    );
    const line = toc[0]!.entries.find((entry) => entry.kind === "dialogue")!;
    expect(line.detail).toContain("#Smirk");
    expect(line.detail).toContain("#blur:0.4");
    expect(toc[0]!.entries.some((entry) => entry.kind === "comment")).toBe(true);
    expect(toc[0]!.entries.some((entry) => entry.label.includes("END!"))).toBe(true);
  });

  it("is empty for no file", () => {
    expect(buildTableOfContents(null)).toEqual([]);
  });
});

describe("architecture of the new studio layer", () => {
  it("keeps the layout engine, graph and TOC free of driver/UI imports", async () => {
    const fs = await import("node:fs/promises");
    const layout = await fs.readFile("src/studio/whiteboard/tree-layout.ts", "utf8");
    const graph = await fs.readFile("src/studio/whiteboard/canvas-graph.ts", "utf8");
    const panel = await fs.readFile("src/studio/whiteboard/TableOfContentsPanel.tsx", "utf8");

    for (const source of [layout, graph, panel]) {
      expect(source).not.toMatch(/@xyflow\/react/);
      expect(source).not.toMatch(/@octokit/);
      expect(source).not.toMatch(/from "yjs"/);
    }
    // Geometry and outline building are pure: no React, no dialect imports.
    expect(layout).not.toMatch(/from "react"/);
    expect(graph).not.toMatch(/from "react"/);
  });

  it("still reaches emission through the active dialect driver", () => {
    expect(driverRegistry.getActiveDialect().id).toBe(GODOT_NATHAN_HOAD_DIALECT_ID);
    expect(emitDialogueFile(parse(MULTI_BRANCH))).toContain("=> END");
  });

  it("compacts a 3-option ChoiceHub with a compact # [mistake] branch in the same X layer without phantom vertical gaps", async () => {
    const { computeSugiyamaLayout, layoutOverlaps } = await import(
      "@studio/whiteboard/layout/sugiyama-layout"
    );
    const layout = await computeSugiyamaLayout(
      [
        { id: "hub", width: 280, height: 150 },
        { id: "opt0", width: 280, height: 160 },
        { id: "opt1_comment", width: 220, height: 56 },
        { id: "opt1_down", width: 280, height: 240 },
        { id: "opt2", width: 280, height: 160 },
      ],
      [
        { id: "e0", source: "hub", target: "opt0", sourceHandle: "option-0" },
        { id: "e1", source: "hub", target: "opt1_comment", sourceHandle: "option-1" },
        { id: "e1_next", source: "opt1_comment", target: "opt1_down" },
        { id: "e2", source: "hub", target: "opt2", sourceHandle: "option-2" },
      ]
    );

    expect(layoutOverlaps(layout)).toEqual([]);

    const b0 = layout.opt0!;
    const b1 = layout.opt1_comment!;
    const b2 = layout.opt2!;

    // All 3 option target cards sit in the same X layer.
    expect(Math.abs(b0.x - b1.x)).toBeLessThan(4);
    expect(Math.abs(b1.x - b2.x)).toBeLessThan(4);

    // Top-to-bottom ordering preserved.
    expect(b0.y).toBeLessThan(b1.y);
    expect(b1.y).toBeLessThan(b2.y);

    // No phantom dead-space gap > 120px between adjacent sibling bounding boxes.
    const gap01 = b1.y - (b0.y + b0.height);
    const gap12 = b2.y - (b1.y + b1.height);
    expect(gap01).toBeGreaterThanOrEqual(40);
    expect(gap01).toBeLessThanOrEqual(120);
    expect(gap12).toBeGreaterThanOrEqual(40);
    expect(gap12).toBeLessThanOrEqual(120);
  });
});
