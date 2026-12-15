import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  deleteChoiceOptionSafely,
  deleteConditionBranchSafely,
  deleteNodeSafely,
  findDanglingPortals,
  isProtectedStartBeat,
} from "@core/beat-mutations";
import type {
  ChoiceHubNode,
  ConditionNode,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import { DriverRegistry } from "@core/registry/driver-registry";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";

const registry = new DriverRegistry();
registerGodotNathanHoadDialect(registry, true);

function parse(raw: string, fileName = "SafeDelete.dialogue"): ScriptFileAST {
  return parseDialogueFile({
    fileId: "file-safe-del",
    folderId: "__default__",
    folderSlug: "",
    fileName,
    repoPath: `Resources/Dialogue Scripts/${fileName}`,
    baseBlobSha: null,
    rawText: raw,
  });
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("Scope-aware deletion rules (core)", () => {
  it("protects ~ start from deletion (no-op, dirty: false, byte-identical)", () => {
    const raw = [
      "~ start",
      "\tNarrator: Opening.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const startSec = file.sections[0]!;

    expect(isProtectedStartBeat(file, startSec.uid)).toBe(true);
    expect(isProtectedStartBeat(file, `title_${startSec.uid}`)).toBe(true);

    const resByUid = deleteNodeSafely(file, startSec.uid);
    expect(resByUid.protectedStart).toBe(true);
    expect(resByUid.deleted).toBe(false);
    expect(resByUid.file).toBe(file);
    expect(resByUid.file.dirty).toBe(false);
    expect(sha256(emitDialogueFile(resByUid.file))).toBe(sha256(raw));

    const resByCanvasId = deleteNodeSafely(file, `title_${startSec.uid}`);
    expect(resByCanvasId.protectedStart).toBe(true);
    expect(resByCanvasId.deleted).toBe(false);
    expect(resByCanvasId.file).toBe(file);
  });

  it("splices sequential beat B out of A -> B -> C and reconnects A -> C", () => {
    const raw = [
      "~ start",
      "\tNarrator: Line A.",
      "\tdo StoryState.add_tokens(1)",
      "\t# middle note",
      "\tNarrator: Line C.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const body = file.sections[0]!.body;
    const lineA = body[0]!;
    const fnB = body[1]!;
    const commentB2 = body[2]!;
    const lineC = body[3]!;

    const afterFn = deleteNodeSafely(file, fnB.uid);
    expect(afterFn.deleted).toBe(true);
    expect(afterFn.deletedKind).toBe("function_call");
    expect(afterFn.nestedBeatsDeleted).toBe(0);

    const afterBoth = deleteNodeSafely(afterFn.file, commentB2.uid);
    expect(afterBoth.deleted).toBe(true);
    expect(afterBoth.deletedKind).toBe("comment_trivia");

    expect(
      afterBoth.file.edges.some(
        (e) => e.sourceUid === lineA.uid && e.targetUid === lineC.uid
      )
    ).toBe(true);

    const graph = buildCanvasGraph(afterBoth.file);
    const groupedCard = graph.nodes.find((n) => n.id === lineA.uid);
    expect(groupedCard?.data.beats?.map((b) => b.uid)).toEqual([
      lineA.uid,
      lineC.uid,
    ]);

    const emitted = emitDialogueFile(afterBoth.file);
    expect(emitted).toContain("Line A.");
    expect(emitted).toContain("Line C.");
    expect(emitted).not.toContain("add_tokens");
    expect(emitted).not.toContain("middle note");
  });

  it("cascade-deletes ChoiceHub and Condition containers with nested beats and splices A -> C", () => {
    const raw = [
      "~ start",
      "\tNarrator: Line A.",
      "\t- Option 1",
      "\t\tNarrator: Nested 1.",
      "\t- Option 2",
      "\t\tNarrator: Nested 2.",
      "\tif StoryState.has_key:",
      "\t\tNarrator: Branch 1.",
      "\telse:",
      "\t\tNarrator: Branch 2.",
      "\tNarrator: Line C.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const [lineA, hub, cond, lineC] = file.sections[0]!.body;

    const afterHub = deleteNodeSafely(file, hub!.uid);
    expect(afterHub.deleted).toBe(true);
    expect(afterHub.deletedKind).toBe("choice_hub");
    expect(afterHub.nestedBeatsDeleted).toBe(2);

    const afterCond = deleteNodeSafely(afterHub.file, cond!.uid);
    expect(afterCond.deleted).toBe(true);
    expect(afterCond.deletedKind).toBe("condition");
    expect(afterCond.nestedBeatsDeleted).toBe(2);

    expect(
      afterCond.file.edges.some(
        (e) => e.sourceUid === lineA!.uid && e.targetUid === lineC!.uid
      )
    ).toBe(true);

    const graph = buildCanvasGraph(afterCond.file);
    const groupedCard = graph.nodes.find((n) => n.id === lineA!.uid);
    expect(groupedCard?.data.beats?.map((b) => b.uid)).toEqual([
      lineA!.uid,
      lineC!.uid,
    ]);

    const emitted = emitDialogueFile(afterCond.file);
    expect(emitted).not.toContain("Nested 1.");
    expect(emitted).not.toContain("Branch 1.");
    expect(emitted).toContain("Line A.");
    expect(emitted).toContain("Line C.");
  });

  it("deletes a single choice option or elif/else branch while keeping siblings dirty: false", () => {
    const raw = [
      "~ start",
      "\t- Keep A",
      "\t\tNarrator: Sibling A.",
      "\t- Drop B",
      "\t\tNarrator: Dropped B.",
      "\tif StoryState.flag_a:",
      "\t\tNarrator: Cond A.",
      "\telif StoryState.flag_b:",
      "\t\tNarrator: Cond B.",
      "\telse:",
      "\t\tNarrator: Cond Else.",
      "",
    ].join("\n");
    const file = parse(raw);
    const hub = file.sections[0]!.body[0] as ChoiceHubNode;
    const cond = file.sections[0]!.body[1] as ConditionNode;

    const afterOpt = deleteChoiceOptionSafely(file, hub.uid, hub.options[1]!.uid);
    expect(afterOpt.deleted).toBe(true);
    expect(afterOpt.nestedBeatsDeleted).toBe(1);
    const nextHub = afterOpt.file.sections[0]!.body[0] as ChoiceHubNode;
    expect(nextHub.options).toHaveLength(1);
    expect(nextHub.options[0]!.span.dirty).toBe(false);
    expect(nextHub.options[0]!.body[0]!.span.dirty).toBe(false);

    const afterBranch = deleteConditionBranchSafely(afterOpt.file, cond.uid, 1);
    expect(afterBranch.deleted).toBe(true);
    const nextCond = afterBranch.file.sections[0]!.body[1] as ConditionNode;
    expect(nextCond.branches.map((b) => b.branchKind)).toEqual(["if", "else"]);
    expect(nextCond.branches[0]!.span.dirty).toBe(false);
    expect(nextCond.branches[1]!.span.dirty).toBe(false);
  });

  it("deletes a portal without deleting its target section", () => {
    const raw = [
      "~ start",
      "\tNarrator: Before.",
      "\t=> after_section_1",
      "~ after_section_1",
      "\tNarrator: Target body.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const portal = file.sections[0]!.body[1]!;

    const res = deleteNodeSafely(file, portal.uid);
    expect(res.deleted).toBe(true);
    expect(res.deletedKind).toBe("portal_jump");
    expect(res.file.sections.map((s) => s.title)).toEqual([
      "start",
      "after_section_1",
    ]);
    expect(emitDialogueFile(res.file)).toContain("Target body.");
    expect(findDanglingPortals(res.file)).toHaveLength(0);
  });

  it("deletes non-start section whole-block and flags dangling portals", () => {
    const raw = [
      "~ start",
      "\tNarrator: Intro.",
      "\t=> after_section_1",
      "~ after_section_1",
      "\tNarrator: Owned by section 1.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const targetSection = file.sections[1]!;

    const res = deleteNodeSafely(file, `title_${targetSection.uid}`);
    expect(res.deleted).toBe(true);
    expect(res.deletedKind).toBe("section");
    expect(res.file.sections.map((s) => s.title)).toEqual(["start"]);

    const emitted = emitDialogueFile(res.file);
    expect(emitted).not.toContain("~ after_section_1");
    expect(emitted).not.toContain("Owned by section 1.");

    const dangling = findDanglingPortals(res.file);
    expect(dangling).toHaveLength(1);
    expect(dangling[0]!.targetTitle).toBe("after_section_1");
  });

  it("keeps parent option/condition intact when deleting the sole beat inside a branch", () => {
    const raw = [
      "~ start",
      "\t- Only Option",
      "\t\tNarrator: Sole nested line.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const hub = file.sections[0]!.body[0] as ChoiceHubNode;
    const soleBeat = hub.options[0]!.body[0]!;

    const res = deleteNodeSafely(file, soleBeat.uid);
    expect(res.deleted).toBe(true);
    const nextHub = res.file.sections[0]!.body[0] as ChoiceHubNode;
    expect(nextHub.options).toHaveLength(1);
    expect(nextHub.options[0]!.body).toHaveLength(0);

    const reEmitted = emitDialogueFile(res.file);
    expect(reEmitted).toContain("- Only Option");
    const reparsed = parse(reEmitted);
    expect(reparsed.sections[0]!.body[0]!.kind).toBe("choice_hub");
  });
});
