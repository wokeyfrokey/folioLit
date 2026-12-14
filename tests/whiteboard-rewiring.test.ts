/**
 * Blender-style socket rewiring: every drop is a pure CST edit.
 *
 * Contracts under test: one single outgoing slot per originator (option,
 * branch, beat, section header), occupied-slot takeover without ghost wires,
 * grouped dialogue cards rewired through their LAST row without splitting,
 * and disconnect that removes ONLY the jump/terminal link.
 */
import { describe, expect, it } from "vitest";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";
import {
  disconnectConnection,
  findBeatInFile,
  rewireConnection,
} from "@studio/whiteboard/beat-mutations";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;

function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_rewire_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Rewire${sequence}.dialogue`,
    repoPath: `dialogue/Rewire${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

const FORK_SOURCE = [
  "~ start",
  "\tpa: take this",
  "\t- Go north",
  "\t\tkid: north way",
  '\t\tdo StoryState.set_flag("north", true)',
  "\t- Go south => after_1",
  "\t- Go west => after_1",
  "\t=> after_2",
  "~ after_1",
  "\tone: first stop",
  "\t=> END",
  "~ after_2",
  "\ttwo: second stop",
  "\t=> END",
  "",
].join("\n");

function hub(file: ScriptFileAST): BeatNode {
  const beat = file.sections[0]!.body.find((b) => b.kind === "choice_hub")!;
  return beat;
}

describe("rewireConnection — choice option slots", () => {
  it("re-points option-1 inline target and leaves siblings + option-0 body untouched", () => {
    const file = parse(FORK_SOURCE);
    const hubBeat = hub(file);
    const after2 = file.sections.find((s) => s.title === "after_2")!;

    const next = rewireConnection(file, {
      sourceNodeId: hubBeat.uid,
      sourceHandle: "option-1",
      targetNodeId: `title_${after2.uid}`,
    });

    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("- Go south => after_2");
    expect(emitted).toContain("- Go west => after_1"); // sibling intact
    expect(emitted).toContain("north way"); // option-0 dialogue intact
    expect(emitted).toContain('do StoryState.set_flag("north", true)'); // do intact

    const moved = (hub(next) as {
      options: { uid: string; inlineJumpTarget: string | null; body: BeatNode[] }[];
    }).options;
    expect(moved[1]!.inlineJumpTarget).toBe("after_2");
    expect(moved[1]!.body).toHaveLength(0);
    expect(moved[0]!.inlineJumpTarget).toBe(null);
    expect(moved[0]!.body).toHaveLength(2);

    // Occupied single slot stays single: exactly one jump wire from option-1.
    const jumps = next.edges.filter((edge) => edge.sourceUid === moved[1]!.uid);
    expect(jumps).toHaveLength(1);
  });

  it("rewires an option WITH body beats by replacing/appending the tail jump only", () => {
    const file = parse(FORK_SOURCE);
    const hubBeat = hub(file);
    const after2 = file.sections.find((s) => s.title === "after_2")!;

    const next = rewireConnection(file, {
      sourceNodeId: hubBeat.uid,
      sourceHandle: "option-0",
      targetNodeId: `title_${after2.uid}`,
    });

    const option0 = (hub(next) as { options: { body: BeatNode[]; inlineJumpTarget: string | null }[] }).options[0]!;
    // Both authored lines survive; a portal beat was appended at the tail.
    expect(option0.body.slice(0, 2).map((b) => b.kind)).toEqual([
      "dialogue_line",
      "function_call",
    ]);
    const tail = option0.body[option0.body.length - 1]!;
    expect(tail.kind).toBe("portal_jump");
    if (tail.kind === "portal_jump") {
      expect(tail.targetRaw).toBe("after_2");
    }
    expect(option0.inlineJumpTarget).toBe(null);
    expect(emitDialogueFile(next)).toContain('do StoryState.set_flag("north", true)');
  });

  it("wiring an option onto the END card drops a terminal beat, not inline text", () => {
    const file = parse(FORK_SOURCE);
    const hubBeat = hub(file);
    const endBeat = findBeatInFile(
      file,
      file.sections.find((s) => s.title === "after_1")!.body[1]!.uid
    )!;
    expect(endBeat.kind).toBe("end_terminal");

    const next = rewireConnection(file, {
      sourceNodeId: hubBeat.uid,
      sourceHandle: "option-2",
      targetNodeId: endBeat.uid,
    });
    const option2 = (hub(next) as { options: { body: BeatNode[]; inlineJumpTarget: string | null }[] }).options[2]!;
    const tail = option2.body[option2.body.length - 1]!;
    expect(tail.kind).toBe("end_terminal");
    expect(option2.inlineJumpTarget).toBe(null);
  });
});

describe("rewireConnection — condition branch slots", () => {
  const IF_SOURCE = [
    "~ start",
    "\tpa: roll",
    "\tif pa.happy",
    "\t\tpa: yay",
    "\telse",
    "\t\tpa: meh",
    "\t\tpa: also meh",
    "~ end_dialogue",
    "\tno: done",
    "\t=> END",
    "",
  ].join("\n");

  it("rewires branch-0 (if) and branch-1 (else) independently, preserving bodies", () => {
    const file = parse(IF_SOURCE);
    const cond = file.sections[0]!.body.find((b) => b.kind === "condition")!;
    const endSection = file.sections.find((s) => s.title === "end_dialogue")!;

    const first = rewireConnection(file, {
      sourceNodeId: cond.uid,
      sourceHandle: "branch-0",
      targetNodeId: `title_${endSection.uid}`,
    });
    const condAfter = (first.sections[0]!.body.find((b) => b.kind === "condition")!) as {
      branches: { body: BeatNode[] }[];
    };
    expect(condAfter.branches[0]!.body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "portal_jump",
    ]);
    // else branch untouched by the if-branch rewire.
    expect(condAfter.branches[1]!.body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "dialogue_line",
    ]);

    // else branch onto `=> END` (the END card inside end_dialogue).
    const endBeat = endSection.body[1]!;
    const both = rewireConnection(first, {
      sourceNodeId: cond.uid,
      sourceHandle: "branch-1",
      targetNodeId: endBeat.uid,
    });
    const finalCond = (both.sections[0]!.body.find((b) => b.kind === "condition")!) as {
      branches: { body: BeatNode[] }[];
    };
    const elseTail = finalCond.branches[1]!.body;
    expect(elseTail.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "dialogue_line",
      "end_terminal",
    ]);

    const emitted = emitDialogueFile(both);
    expect(emitted).toContain("yay");
    expect(emitted).toContain("also meh");
    expect(emitted).toMatch(/yay\n\t+=> end_dialogue/);
    expect(emitted).toMatch(/also meh\n\t+=> END/);
  });
});

describe("rewireConnection — beats, portals and grouped cards", () => {
  const RUN_SOURCE = [
    "~ start",
    "\tdad: hello",
    "\tdad: appending",
    "\tdad: still talking",
    "\t=> END",
    "~ other",
    "\tsol: elsewhere",
    "",
  ].join("\n");

  it("a grouped card rewired via lastBeatUid appends the jump AFTER the run, never splitting it", () => {
    const file = parse(RUN_SOURCE);
    const graph = buildCanvasGraph(file);
    const card = graph.nodes.find((node) => node.data.beats)!;
    const anchor = card.data.lastBeatUid!;
    const other = file.sections.find((s) => s.title === "other")!;

    const next = rewireConnection(file, {
      sourceNodeId: anchor, // exactly what WhiteboardCanvas translates to
      sourceHandle: null,
      targetNodeId: `title_${other.uid}`,
    });

    // All three rows are still one card.
    const after = buildCanvasGraph(next);
    const sameCard = after.nodes.find((node) => node.id === card.id)!;
    expect(sameCard.data.beats).toHaveLength(3);
    expect(sameCard.data.lastBeatUid).toBe(anchor);

    const body = next.sections[0]!.body;
    // The `=> END` tail is the occupied slot: swapped in place for the jump
    // (uid kept), so no END beat survives in `start`.
    expect(body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "dialogue_line",
      "dialogue_line",
      "portal_jump",
    ]);
    expect(body[3]!.uid).toBe(file.sections[0]!.body[3]!.uid);
    const portal = body[3]!;
    expect(portal.kind === "portal_jump" && portal.targetRaw).toBe("other");
    // The wire runs card → portal (canvas ids): card's seq neighbour updated.
    expect(after.edges.some((e) => e.source === card.id && e.target === portal.uid)).toBe(true);
  });

  it("retargets a portal beat in place (uid kept) and swaps it to END on the terminal", () => {
    const file = parse(FORK_SOURCE);
    const portal = file.sections[0]!.body.find((b) => b.kind === "portal_jump")!;
    const after2 = file.sections.find((s) => s.title === "after_2")!;
    const after1 = file.sections.find((s) => s.title === "after_1")!;

    // Portal already points at after_2 → dropping on that title is a no-op.
    expect(
      rewireConnection(file, {
        sourceNodeId: portal.uid,
        sourceHandle: null,
        targetNodeId: `title_${after2.uid}`,
      })
    ).toBe(file);

    const retargeted = rewireConnection(file, {
      sourceNodeId: portal.uid,
      sourceHandle: null,
      targetNodeId: `title_${after1.uid}`,
    });
    const moved = findBeatInFile(retargeted, portal.uid)!;
    expect(moved.kind).toBe("portal_jump"); // same beat, same uid
    if (moved.kind === "portal_jump") {
      expect(moved.targetRaw).toBe("after_1");
    }

    const asEnd = rewireConnection(retargeted, {
      sourceNodeId: portal.uid,
      sourceHandle: null,
      targetNodeId: after1.body[1]!.uid, // END card of after_1
    });
    const swapped = findBeatInFile(asEnd, portal.uid)!;
    expect(swapped.kind).toBe("end_terminal");
    expect(asEnd.sections[0]!.body.some((b) => b.kind === "portal_jump")).toBe(false);
  });

  it("rejects END sources, self-drops and unknown ids without touching the file", () => {
    const file = parse(RUN_SOURCE);
    const end = file.sections[0]!.body[3]!;
    expect(end.kind).toBe("end_terminal");
    expect(
      rewireConnection(file, {
        sourceNodeId: end.uid,
        sourceHandle: null,
        targetNodeId: `title_${file.sections[1]!.uid}`,
      })
    ).toBe(file);
    const dad = file.sections[0]!.body[0]!;
    expect(
      rewireConnection(file, {
        sourceNodeId: dad.uid,
        sourceHandle: null,
        targetNodeId: dad.uid,
      })
    ).toBe(file);
    expect(
      rewireConnection(file, {
        sourceNodeId: "nope::dialogue_line::99",
        sourceHandle: null,
        targetNodeId: `title_${file.sections[1]!.uid}`,
      })
    ).toBe(file);
  });
});

describe("disconnectConnection", () => {
  it("clears an inline option jump, keeps every dialogue line", () => {
    const file = parse(FORK_SOURCE);
    const next = disconnectConnection(file, {
      sourceNodeId: hub(file).uid,
      sourceHandle: "option-1",
      targetNodeId: `title_${file.sections[1]!.uid}`,
    });
    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("- Go south");
    expect(emitted).not.toContain("- Go south => after_1");
    expect(emitted).toContain("- Go west => after_1"); // sibling stays wired
    expect(emitted).toContain("north way"); // option-0 body intact
    const options = (hub(next) as { options: { inlineJumpTarget: string | null }[] }).options;
    expect(options[1]!.inlineJumpTarget).toBe(null);
  });

  it("drops a branch's trailing jump beat but none of its dialogue", () => {
    const file = parse(FORK_SOURCE);
    const wired = rewireConnection(file, {
      sourceNodeId: hub(file).uid,
      sourceHandle: "option-0",
      targetNodeId: `title_${file.sections[2]!.uid}`,
    });
    const option0 = (hub(wired) as { options: { body: BeatNode[] }[] }).options[0]!;
    const tailUid = option0.body[option0.body.length - 1]!.uid;
    const cut = disconnectConnection(wired, {
      sourceNodeId: hub(wired).uid,
      sourceHandle: "option-0",
      targetNodeId: tailUid,
    });
    const after = (hub(cut) as { options: { body: BeatNode[] }[] }).options[0]!;
    expect(after.body.map((b) => b.kind)).toEqual(["dialogue_line", "function_call"]);
    expect(findBeatInFile(cut, tailUid)).toBe(null);
  });

  it("plain-beat disconnect removes only the jump beat following the anchor", () => {
    const file = parse(FORK_SOURCE);
    const third = file.sections[0]!.body[0]!; // `pa: take this` dialogue
    const wired = rewireConnection(file, {
      sourceNodeId: third.uid,
      sourceHandle: null,
      targetNodeId: `title_${file.sections[2]!.uid}`,
    });
    // A portal was inserted right after the dialogue beat.
    const list = wired.sections[0]!.body;
    const jumpUid = list[list.findIndex((b) => b.uid === third.uid) + 1]!.uid;
    const cut = disconnectConnection(wired, {
      sourceNodeId: third.uid,
      sourceHandle: null,
      targetNodeId: jumpUid,
    });
    expect(findBeatInFile(cut, jumpUid)).toBe(null);
    expect(cut.sections[0]!.body[0]!.uid).toBe(third.uid); // dialogue survives
    expect(emitDialogueFile(cut)).toContain("take this");
  });

  it("disconnecting a portal WIRE deletes the portal beat itself (that beat is the link)", () => {
    const file = parse(FORK_SOURCE);
    const portal = file.sections[0]!.body.find((b) => b.kind === "portal_jump")!;
    const cut = disconnectConnection(file, {
      sourceNodeId: portal.uid,
      sourceHandle: null,
      targetNodeId: `title_${file.sections[2]!.uid}`,
    });
    expect(findBeatInFile(cut, portal.uid)).toBe(null);
    // Everything else, dialogue included, stays byte-identical.
    expect(emitDialogueFile(cut)).toBe(emitDialogueFile(file).replace("\t=> after_2\n", ""));
  });
});

describe("rewiring preserves the lossless round-trip", () => {
  it("untouched files still emit byte-identical text after no-op rewires", () => {
    const file = parse(FORK_SOURCE);
    expect(emitDialogueFile(file)).toBe(FORK_SOURCE);
    const noop = disconnectConnection(file, {
      sourceNodeId: "ghost::dialogue_line::0",
      sourceHandle: "option-3",
      targetNodeId: "whatever",
    });
    expect(noop).toBe(file);
    expect(emitDialogueFile(noop)).toBe(FORK_SOURCE);
  });
});
