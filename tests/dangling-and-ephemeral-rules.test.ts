import { describe, expect, it } from "vitest";
import {
  createMissingSection,
  detachNodeSafely,
  findDanglingPortals,
  findUnreachableSections,
  insertBeatsAtAnchor,
} from "@core/beat-mutations";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import { DriverRegistry } from "@core/registry/driver-registry";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import { ScriptHistoryEngine } from "@studio/hooks/useScriptHistory";
import { isStagedNodeId, type StagedNode } from "@studio/types/staged-nodes";

const registry = new DriverRegistry();
registerGodotNathanHoadDialect(registry, true);

function parse(raw: string, fileName = "Ephemeral.dialogue"): ScriptFileAST {
  return parseDialogueFile({
    fileId: "file-ephemeral",
    folderId: "__default__",
    folderSlug: "",
    fileName,
    repoPath: `Resources/Dialogue Scripts/${fileName}`,
    baseBlobSha: null,
    rawText: raw,
  });
}

describe("Dangling CST diagnostics & Ephemeral staged nodes", () => {
  it("findUnreachableSections excludes ~ start and treats unreferenced sections as info-only", () => {
    const raw = [
      "~ start",
      "\tNarrator: Entry.",
      "\t=> linked",
      "~ linked",
      "\tNarrator: Referenced.",
      "~ gdscript_callback",
      "\tNarrator: Only called from GDScript.",
      "",
    ].join("\n");
    const file = parse(raw);
    const unreachable = findUnreachableSections(file);
    expect(unreachable.map((s) => s.title)).toEqual(["gdscript_callback"]);
  });

  it("createMissingSection appends ~ <target> and clears findDanglingPortals", () => {
    const raw = [
      "~ start",
      "\tNarrator: Jump ahead.",
      "\t=> missing_scene",
      "",
    ].join("\n");
    const file = parse(raw);
    expect(findDanglingPortals(file).map((d) => d.targetTitle)).toEqual([
      "missing_scene",
    ]);

    const fixed = createMissingSection(file, "missing_scene");
    expect(fixed.sections.map((s) => s.title)).toEqual([
      "start",
      "missing_scene",
    ]);
    expect(findDanglingPortals(fixed)).toHaveLength(0);
    expect(emitDialogueFile(fixed)).toContain("~ missing_scene");
  });

  it("detaches B from A -> B -> C (splices A -> C) and blocks detaching ~ start", () => {
    const raw = [
      "~ start",
      "\tNarrator: Line A.",
      "\tdo StoryState.add_tokens(1)",
      "\tNarrator: Line C.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const startSec = file.sections[0]!;
    const [lineA, fnB, lineC] = startSec.body;

    const startAttempt = detachNodeSafely(file, `title_${startSec.uid}`);
    expect(startAttempt.protectedStart).toBe(true);
    expect(startAttempt.detached).toBe(false);
    expect(startAttempt.file).toBe(file);
    expect(startAttempt.file.dirty).toBe(false);

    const detached = detachNodeSafely(file, fnB!.uid);
    expect(detached.detached).toBe(true);
    expect(detached.beats).toHaveLength(1);
    expect(detached.beats[0]!.kind).toBe("function_call");
    expect(
      detached.file.edges.some(
        (e) => e.sourceUid === lineA!.uid && e.targetUid === lineC!.uid
      )
    ).toBe(true);
    expect(emitDialogueFile(detached.file)).not.toContain("add_tokens");
  });

  it("promotes staged beats into Dialogue, ChoiceHub option, and Condition branch, and reverses in 1 Undo snapshot", () => {
    const raw = [
      "~ start",
      "\tNarrator: Anchor.",
      "\t- Option 1",
      "\t\t=> END",
      "\tif StoryState.has_key:",
      "\t\t=> END",
      "\telse:",
      "\t\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const [anchor, hub, cond] = file.sections[0]!.body;

    const detachedAnchor = detachNodeSafely(file, anchor!.uid);
    const stagedBeat = detachedAnchor.beats[0]!;

    // 1) Promote after Dialogue / into ChoiceHub option-0 / into Condition branch-1 (else)
    const afterDialogue = insertBeatsAtAnchor(file, {
      sourceBeatUid: anchor!.uid,
      beats: [stagedBeat],
    });
    expect(afterDialogue.sections[0]!.body).toHaveLength(4);

    const afterChoice = insertBeatsAtAnchor(file, {
      sourceBeatUid: hub!.uid,
      sourceHandle: "option-0",
      beats: [stagedBeat],
    });
    const emittedChoice = emitDialogueFile(afterChoice);
    expect(emittedChoice).toContain("\t- Option 1\n\t\t=> END\n\t\tNarrator: Anchor.");

    const afterCond = insertBeatsAtAnchor(file, {
      sourceBeatUid: cond!.uid,
      sourceHandle: "branch-1",
      beats: [stagedBeat],
    });
    const emittedCond = emitDialogueFile(afterCond);
    expect(emittedCond).toContain("\telse:\n\t\t=> END\n\t\tNarrator: Anchor.");

    // Atomic { ast, stagedNodes } Undo/Redo
    const history = new ScriptHistoryEngine();
    const stagedList: StagedNode[] = [
      { id: "staged_1", position: { x: 100, y: 100 }, beats: [stagedBeat] },
    ];
    history.recordSnapshot(file.fileId, { ast: file, stagedNodes: stagedList });

    const undone = history.undoSnapshot(file.fileId, {
      ast: afterChoice,
      stagedNodes: [],
    });
    expect(undone).not.toBeNull();
    expect(undone!.ast).toBe(file);
    expect(undone!.stagedNodes).toEqual(stagedList);
  });

  it("blocks ephemeral-to-ephemeral connections via isStagedNodeId guard", () => {
    expect(isStagedNodeId("staged_123")).toBe(true);
    expect(isStagedNodeId("file-1::dialogue_line::0")).toBe(false);
  });
});
