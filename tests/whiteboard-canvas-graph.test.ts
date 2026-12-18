import { describe, expect, it } from "vitest";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import {
  GODOT_NATHAN_HOAD_DIALECT_ID,
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import {
  buildCanvasGraph,
  branchHandleId,
  optionHandleId,
  titleNodeId,
  type CanvasNodeSpec,
} from "@studio/whiteboard/canvas-graph";
import {
  appendChoiceOption,
  appendConditionBranch,
  insertBeatAfter,
} from "@studio/whiteboard/beat-mutations";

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

/** Walks every beat, including nested choice/branch bodies. */
function allBeats(file: ScriptFileAST): BeatNode[] {
  const out: BeatNode[] = [];
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      out.push(node);
      if (node.kind === "choice_hub") {
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  walk(file.preamble);
  for (const section of file.sections) walk(section.body);
  return out;
}

/** Mirrors the writer's `Jas's Bleeding (Week3).dialogue` shape. */
const TREE_SOURCE = [
  "~ start",
  "\tParent [#Base]: Did you talk to Jas yet?",
  "\t- Yes, we spoke briefly.",
  "\t\tJas [#Smirk]: Good.",
  "\t\t- Offer the token.",
  "\t\t\tJas: That was reckless.",
  "\t\t\t=> END",
  "\t\t- Stay quiet.",
  "\t\t\tJas: Nothing to say, then.",
  "\t\t\t=> END",
  "\t\t- Change the subject. => start",
  "\t- Not yet. => END",
  "",
  "~ bleeding",
  "\tif StoryState.gab_tokens >= 1",
  "\t\tJas [#Smirk]: You brought tokens.",
  "\telif StoryState.has_flag(\"jas_ally\")",
  "\t\tJas [#Base]: You still vouch for me?",
  "\telse",
  "\t\tJas [#Surprised]: You're empty-handed?",
  "\t=> bleeding_end",
  "",
  "~ bleeding_end",
  "\tNarrator: The courtyard goes quiet.",
  "\t=> END",
  "",
].join("\n");

/** Three columns; two BACKWARD jumps from the far-right section. */
const JUMP_BACK_SOURCE = [
  "~ alpha",
  "\tA: One.",
  "\t=> END",
  "~ beta",
  "\t- Left path option with plenty of words so the lane card is wide.",
  "\t\tB: This nested card stretches beta's column considerably rightward.",
  "\t\t=> END",
  "\t- Right.",
  "\t\tB2: Short.",
  "\t\t=> END",
  "~ gamma",
  "\tG: From the far right, jump back to alpha.",
  "\t=> alpha",
  "\tG2: And also back to beta.",
  "\t=> beta",
  "\t=> END",
  "",
].join("\n");

function hubs(graph: { nodes: CanvasNodeSpec[] }): CanvasNodeSpec[] {
  return graph.nodes.filter((node) => node.type === "choice_hub");
}

describe("Whiteboard canvas graph (full dialogue-tree rendering)", () => {
  it("expands sections into the whole flow instead of collapsed pills", () => {
    const graph = buildCanvasGraph(parse(TREE_SOURCE));
    const labels = graph.nodes.map((node) => String(node.data.label ?? ""));

    expect(graph.nodes.filter((node) => node.type === "title")).toHaveLength(3);
    expect(labels.some((label) => /double-click to open/i.test(label))).toBe(false);

    // Prose buried inside nested choice options and every branch is visible.
    expect(labels).toContain("Good.");
    expect(labels).toContain("That was reckless.");
    expect(labels).toContain("Nothing to say, then.");
    expect(labels).toContain("You still vouch for me?");
    expect(labels).toContain("You're empty-handed?");
  });

  it("recovers the speaker for DM's `Name [#tag]: line` form (display only)", () => {
    const graph = buildCanvasGraph(parse(TREE_SOURCE));
    const good = graph.nodes.find((node) => node.data.label === "Good.");
    expect(good?.data.speaker).toBe("Jas");
    expect(good?.data.expression).toBe("Smirk");
    // The AST itself is untouched so emission stays verbatim.
    expect(parse(TREE_SOURCE).sections[0]?.body[1]).toMatchObject({
      kind: "choice_hub",
    });
  });

  it("gives every choice option its own source handle and entry wire", () => {
    const graph = buildCanvasGraph(parse(TREE_SOURCE));
    const nested = hubs(graph).find(
      (node) => (node.data.options?.length ?? 0) === 3
    );
    expect(nested).toBeDefined();

    const optionEdges = graph.edges.filter(
      (edge) => edge.source === nested?.id && edge.pillKind === "CHOICE"
    );
    expect(optionEdges.map((edge) => edge.sourceHandle)).toEqual([
      optionHandleId(0),
      optionHandleId(1),
    ]);
    expect(new Set(optionEdges.map((edge) => edge.target)).size).toBe(2);

    // Rows carry index-stable handle ids for the two unwired/inline options.
    expect(nested?.data.options?.map((row) => row.handleId)).toEqual([
      optionHandleId(0),
      optionHandleId(1),
      optionHandleId(2),
    ]);
  });

  it("gives if / elif / else branches their own handles and pills", () => {
    const graph = buildCanvasGraph(parse(TREE_SOURCE));
    const gate = graph.nodes.find((node) => node.type === "condition");
    expect(gate).toBeDefined();

    const branchEdges = graph.edges.filter(
      (edge) => edge.source === gate?.id && edge.sourceHandle
    );
    expect(branchEdges.map((edge) => edge.sourceHandle)).toEqual([
      branchHandleId(0),
      branchHandleId(1),
      branchHandleId(2),
    ]);
    expect(branchEdges.map((edge) => edge.pillKind)).toEqual([
      "IF",
      "ELIF",
      "ELSE",
    ]);
    // Each branch lands on its own first beat (no stacking onto branch-0).
    expect(new Set(branchEdges.map((edge) => edge.target)).size).toBe(3);
  });

  it("wires => target_section jumps onto the section title node", () => {
    const file = parse(TREE_SOURCE);
    const graph = buildCanvasGraph(file);
    const jumps = graph.edges.filter((edge) => edge.pillKind === "JUMP");
    const bleedingEnd = file.sections.find((s) => s.title === "bleeding_end");
    const start = file.sections.find((s) => s.title === "start");

    expect(jumps.some((edge) => edge.target === titleNodeId(bleedingEnd?.uid ?? "")))
      .toBe(true);
    // Inline `- Change the subject. => start` leaves the owning option handle.
    const inline = jumps.find((edge) => edge.sourceHandle === optionHandleId(2));
    expect(inline?.target).toBe(titleNodeId(start?.uid ?? ""));
  });

  it("routes backward jump trunks clear of every card in the span", () => {
    const file = parse(JUMP_BACK_SOURCE);
    const graph = buildCanvasGraph(file);
    const alpha = file.sections.find((s) => s.title === "alpha");
    const jump = graph.edges.find(
      (edge) => edge.pillKind === "JUMP" && edge.target === titleNodeId(alpha?.uid ?? "")
    );
    expect(jump).toBeDefined();
    const channelX = (jump as { channelX?: number }).channelX;
    expect(typeof channelX).toBe("number");

    // No card other than the endpoints may straddle the trunk line — allowing
    // for the lane offset that carries a card's own handle column into it.
    for (const node of graph.nodes) {
      if (node.id === jump?.source || node.id === jump?.target) continue;
      const left = node.position.x;
      const right = node.position.x + (node.width ?? 0);
      const straddles = left < (channelX ?? 0) && right > (channelX ?? 0) - 8;
      expect(straddles).toBe(false);
    }
  });

  it("staggeres trunk channels so jumps to different targets never visually merge", () => {
    const file = parse(JUMP_BACK_SOURCE);
    const graph = buildCanvasGraph(file);
    const alpha = file.sections.find((s) => s.title === "alpha");
    const beta = file.sections.find((s) => s.title === "beta");
    const xs = graph.edges
      .filter(
        (edge) =>
          edge.pillKind === "JUMP" &&
          (edge.target === titleNodeId(alpha?.uid ?? "") ||
            edge.target === titleNodeId(beta?.uid ?? ""))
      )
      .map((edge) => (edge as { channelX?: number }).channelX)
      .filter((x): x is number => typeof x === "number");
    expect(xs.length).toBeGreaterThanOrEqual(2);
    const sorted = [...xs].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(20);
    }
  });

  it("honours collapsed sections and never leaks layout artifacts", () => {
    const file = parse(TREE_SOURCE);
    const collapsed = buildCanvasGraph(file, {
      collapsedSections: new Set([file.sections[1]?.uid ?? ""]),
    });
    const titles = collapsed.nodes.filter((node) => node.type === "title");
    expect(
      titles.find((node) => node.data.title === "bleeding")?.data.isExpanded
    ).toBe(false);
    expect(
      titles.find((node) => node.data.title === "start")?.data.isExpanded
    ).toBe(true);
    // Collapsed sections render only their header, nothing else.
    expect(
      collapsed.nodes.some(
        (node) => node.data.title === "bleeding" || node.id.includes("bleeding::condition")
      ) &&
        !collapsed.nodes.some((node) => node.data.label === "You're empty-handed?")
    ).toBe(true);

    const json = JSON.stringify(buildCanvasGraph(file));
    expect(json).not.toContain("@viz_layout");
    expect(json).not.toContain("xPos");
    expect(json).not.toContain("studio:");
  });
});

describe("Per-branch / per-option handle isolation", () => {
  it("keeps existing option wires when a new option is added", () => {
    const file = parse(TREE_SOURCE);
    const outer = hubs(buildCanvasGraph(file)).find(
      (node) => (node.data.options?.length ?? 0) === 2
    );
    expect(outer).toBeDefined();
    const before = buildCanvasGraph(file).edges.filter(
      (edge) => edge.source === outer?.id
    );

    const next = appendChoiceOption(file, outer?.id ?? "");
    const hub = allBeats(next).find(
      (beat) => beat.kind === "choice_hub" && beat.options.length === 3
    );
    expect(hub?.kind === "choice_hub" && hub.options[2]?.text).toBe("New Option 3");

    const after = buildCanvasGraph(next).edges.filter(
      (edge) => edge.source === outer?.id
    );
    // Every prior wire survives, each on its own handle.
    for (const edge of before) {
      expect(after.some((entry) => entry.target === edge.target)).toBe(true);
    }
    expect(after.map((edge) => edge.sourceHandle)).toEqual([optionHandleId(0)]);
    // The two extra rows keep unique handles for their future wires.
    const hubNode = buildCanvasGraph(next).nodes.find((n) => n.id === outer?.id);
    expect(hubNode?.data.options?.map((row) => row.handleId)).toEqual([
      optionHandleId(0),
      optionHandleId(1),
      optionHandleId(2),
    ]);
  });

  it("adds a new elif on its own handle without disturbing existing wires", () => {
    const file = parse(TREE_SOURCE);
    const gate = buildCanvasGraph(file).nodes.find((n) => n.type === "condition");
    expect(gate).toBeDefined();

    const wiredBefore = buildCanvasGraph(file)
      .edges.filter((edge) => edge.source === gate?.id && edge.sourceHandle)
      .map((edge) => edge.sourceHandle);

    let next = appendConditionBranch(file, gate?.id ?? "", "elif", "StoryState.jas_trust > 2");
    next = appendConditionBranch(next, gate?.id ?? "", "else");

    const condition = allBeats(next).find((beat) => beat.kind === "condition");
    expect(condition?.kind === "condition" && condition.branches).toHaveLength(4);
    if (condition?.kind === "condition") {
      // New elif is spliced before the fallthrough, and a second `else` is refused.
      expect(condition.branches.map((branch) => branch.branchKind)).toEqual([
        "if",
        "elif",
        "elif",
        "else",
      ]);
      expect(condition.branches[2]?.conditionExpr).toBe("StoryState.jas_trust > 2");
      expect(condition.branches[2]?.body).toHaveLength(0);
    }

    const gateNode = buildCanvasGraph(next).nodes.find((n) => n.id === gate?.id);
    expect(gateNode?.data.branches?.map((row) => row.handleId)).toEqual([
      branchHandleId(0),
      branchHandleId(1),
      branchHandleId(2),
      branchHandleId(3),
    ]);

    const wiredAfter = buildCanvasGraph(next)
      .edges.filter((edge) => edge.source === gate?.id && edge.sourceHandle)
      .map((edge) => edge.sourceHandle);
    // The empty branch-2 owns a handle but no wire; nothing else moved.
    expect(wiredBefore).toEqual([
      branchHandleId(0),
      branchHandleId(1),
      branchHandleId(2),
    ]);
    expect(wiredAfter).toEqual([
      branchHandleId(0),
      branchHandleId(1),
      branchHandleId(3),
    ]);
  });

  it("inserts nested beats inside option bodies rather than the section root", () => {
    const file = parse(TREE_SOURCE);
    const nested = buildCanvasGraph(file).nodes.find(
      (node) => node.data.label === "Good."
    );
    expect(nested).toBeDefined();

    const next = insertBeatAfter(file, nested?.id ?? "", {
      uid: "probe-end",
      kind: "end_terminal",
      hardStop: true,
      span: {
        startLine: 0,
        endLine: 0,
        rawText: "=> END!",
        dirty: true,
        indentUnit: "\t",
        lineEnding: "LF",
      },
    });

    const outer = allBeats(next).find((beat) => beat.kind === "choice_hub");
    expect(outer?.kind).toBe("choice_hub");
    if (outer?.kind === "choice_hub") {
      expect(outer.options[0]?.body.map((beat) => beat.uid)).toContain("probe-end");
      expect(outer.options[1]?.body.some((beat) => beat.uid === "probe-end")).toBe(
        false
      );
    }
    expect(emitDialogueFile(next)).toContain("=> END!");
  });

  it("re-emits the live local .dialogue draft while the baseline stays put", () => {
    const file = parse(TREE_SOURCE);
    expect(file.baselineText).toBe(TREE_SOURCE);

    const outer = hubs(buildCanvasGraph(file)).find(
      (node) => (node.data.options?.length ?? 0) === 2
    );
    const next = appendChoiceOption(file, outer?.id ?? "");
    const emitted = emitDialogueFile(next);

    expect(emitted).toContain("- New Option 3");
    expect(emitted).not.toBe(file.baselineText);
    // Publishing is still what moves the baseline, not editing.
    expect(next.baselineText).toBe(TREE_SOURCE);
    expect(next.dirty).toBe(true);
  });
});

describe("Dialect driver port", () => {
  it("exposes rebuildEdges so studio edits keep their wires", () => {
    expect(GODOT_NATHAN_HOAD_DIALECT_ID).toBe("godot-nathan-hoad-dm");
    const file = parse(TREE_SOURCE);
    const outer = hubs(buildCanvasGraph(file)).find(
      (node) => (node.data.options?.length ?? 0) === 2
    );
    const next = appendChoiceOption(file, outer?.id ?? "");
    const rebuilt = registerGodotNathanHoadDialect().rebuildEdges?.(next);
    expect(rebuilt?.length ?? 0).toBeGreaterThan(0);
  });
});
