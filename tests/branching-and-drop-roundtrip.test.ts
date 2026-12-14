import { describe, expect, it } from "vitest";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { createDefaultFolder } from "@core/ast/folder-model";
import {
  appendConditionBranch,
  findBeatInFile,
  insertBeatAfter,
  makeSyntheticBeatUid,
  removeConditionBranch,
  updateBranchCondition,
  updateFunctionCall,
} from "@studio/whiteboard/beat-mutations";
import {
  buildCanvasGraph,
  branchHandleId,
} from "@studio/whiteboard/canvas-graph";
import { diffLineTexts } from "@core/diff/line-diff";
import {
  GODOT_NATHAN_HOAD_DIALECT_ID,
  godotNathanHoadDialectDriver,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad/index";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-parser";

registerGodotNathanHoadDialect(undefined, true);

const SOURCE = [
  "~ start",
  "\tNarrator: The kettle is still warm.",
  '\tif StoryState.has_flag("read_diary"):',
  "\t\tNarrator: You already know what she wrote.",
  "\telse:",
  "\t\tNarrator: The page stays folded.",
  "\t=> END",
  "",
].join("\n");

function parse(source: string, fileId = "f1"): ScriptFileAST {
  const folder = createDefaultFolder();
  return parseDialogueFile({
    fileId,
    folderId: folder.id,
    folderSlug: "",
    fileName: "Intro.dialogue",
    repoPath: "Resources/Dialogue Scripts/Intro.dialogue",
    baseBlobSha: null,
    rawText: source,
  });
}

function projectFor(file: ScriptFileAST): NarrativeProjectAST {
  const folder = createDefaultFolder();
  return {
    projectId: "p1",
    repoSlug: "wokeyfrokey/folioLit",
    branch: "main",
    baseCommitSha: null,
    targetDialogueDir: "Resources/Dialogue Scripts",
    folders: [folder],
    files: { [file.fileId]: file },
    activeFileId: file.fileId,
    schema: null,
  } as unknown as NarrativeProjectAST;
}

function conditionUidOf(file: ScriptFileAST): string {
  const node = file.sections
    .flatMap((s) => s.body)
    .find((beat) => beat.kind === "condition");
  if (!node) throw new Error("no condition gate parsed");
  return node.uid;
}

function emit(file: ScriptFileAST): string {
  return godotNathanHoadDialectDriver.emitNonDestructiveFile(file, projectFor(file));
}

describe("Interactive if / elif / else branching", () => {
  it("parses the real *Across the Table* gate shape", () => {
    const file = parse(SOURCE);
    const uid = conditionUidOf(file);
    const node = findBeatInFile(file, uid);
    expect(node?.kind).toBe("condition");
    expect(node?.kind === "condition" ? node.branches.map((b) => b.branchKind) : []).toEqual([
      "if",
      "else",
    ]);
  });

  it("inserts elif before the else fallthrough and keeps handles index-stable", () => {
    let file = parse(SOURCE);
    const uid = conditionUidOf(file);

    file = appendConditionBranch(file, uid, "elif", 'StoryState.get_flag("b") == true');
    file = appendConditionBranch(file, uid, "elif", 'StoryState.get_flag("c") == true');

    const node = findBeatInFile(file, uid);
    if (node?.kind !== "condition") throw new Error("expected a condition");
    expect(node.branches.map((b) => b.branchKind)).toEqual(["if", "elif", "elif", "else"]);
    // Later inserts must never hijack the wires of earlier branches.
    expect(node.branches.map((_, i) => branchHandleId(i))).toEqual([
      "branch-0",
      "branch-1",
      "branch-2",
      "branch-3",
    ]);
  });

  it("adds exactly one else via + Else", () => {
    let file = parse(SOURCE);
    const uid = conditionUidOf(file);
    file = appendConditionBranch(file, uid, "elif", "StoryState.gab >= 2");
    file = appendConditionBranch(file, uid, "else");
    file = appendConditionBranch(file, uid, "else");

    const node = findBeatInFile(file, uid);
    if (node?.kind !== "condition") throw new Error("expected a condition");
    expect(node.branches.filter((b) => b.branchKind === "else")).toHaveLength(1);
    expect(node.branches[node.branches.length - 1]?.branchKind).toBe("else");
  });

  it("rewrites a branch expression without disturbing siblings", () => {
    let file = parse(SOURCE);
    const uid = conditionUidOf(file);
    file = appendConditionBranch(file, uid, "elif", 'StoryState.has_flag("old")');
    file = updateBranchCondition(file, uid, 1, 'StoryState.get_flag("met_parent") == true');

    const node = findBeatInFile(file, uid);
    if (node?.kind !== "condition") throw new Error("expected a condition");
    expect(node.branches[1]?.conditionExpr).toBe('StoryState.get_flag("met_parent") == true');
    expect(node.branches[0]?.conditionExpr).toBe('StoryState.has_flag("read_diary")');
    expect(node.branches[0]?.span.dirty ?? false).toBe(false);
  });

  it("removes a branch, renumbers survivors, and keeps the last branch", () => {
    let file = parse(SOURCE);
    const uid = conditionUidOf(file);
    file = appendConditionBranch(file, uid, "elif", 'StoryState.has_flag("temp")');
    const branches = (findBeatInFile(file, uid) as Extract<
      ReturnType<typeof findBeatInFile>,
      { kind: "condition" } | null
    >)!.branches;
    expect(branches).toHaveLength(3);

    file = removeConditionBranch(file, uid, 1);
    const after = findBeatInFile(file, uid);
    if (after?.kind !== "condition") throw new Error("expected a condition");
    expect(after.branches.map((b) => b.branchKind)).toEqual(["if", "else"]);

    // A gate can never be emptied: the sole surviving branch is left in place.
    const stripped = removeConditionBranch(file, uid, 1);
    const oneLeft = findBeatInFile(stripped, uid);
    if (oneLeft?.kind !== "condition") throw new Error("expected a condition");
    expect(oneLeft.branches.map((b) => b.branchKind)).toEqual(["if"]);

    const untouched = removeConditionBranch(stripped, uid, 0);
    const still = findBeatInFile(untouched, uid);
    if (still?.kind !== "condition") throw new Error("expected a condition");
    expect(still.branches).toHaveLength(1);
  });

  it("rebuilds canvas edges against the renumbered handles", () => {
    let file = parse(SOURCE);
    const uid = conditionUidOf(file);
    file = appendConditionBranch(file, uid, "elif", 'StoryState.has_flag("extra")');

    const graph = buildCanvasGraph(file, { collapsedSections: new Set<string>() });
    const gate = graph.nodes.find((n) => n.id === uid);
    const handles = new Set(gate?.data.branches?.map((b) => b.handleId) ?? []);
    expect([...handles]).toEqual(["branch-0", "branch-1", "branch-2"]);

    // Only non-empty branches carry a wire, and every wire must name a live handle.
    const branchWires = graph.edges.filter(
      (e) => e.source === uid && e.sourceHandle !== undefined
    );
    expect(branchWires.length).toBeGreaterThan(0);
    for (const edge of branchWires) {
      expect(handles.has(edge.sourceHandle ?? "")).toBe(true);
    }

    file = removeConditionBranch(file, uid, 1);
    const rebuilt = buildCanvasGraph(file, { collapsedSections: new Set<string>() });
    const gateNode = rebuilt.nodes.find((n) => n.id === uid);
    const liveHandles = new Set(gateNode?.data.branches?.map((b) => b.handleId) ?? []);
    expect([...liveHandles]).toEqual(["branch-0", "branch-1"]);
    // No edge may point at a handle that no longer exists.
    for (const edge of rebuilt.edges.filter((e) => e.source === uid && e.sourceHandle)) {
      expect(liveHandles.has(edge.sourceHandle ?? "")).toBe(true);
    }
  });
});

describe("Drag-and-drop function emission + round-trip", () => {
  it("inserts a configured `do` line between beats", () => {
    const file = parse(SOURCE);
    const firstBeat = file.sections[0]?.body[0];
    if (!firstBeat) throw new Error("expected a first beat");

    const next = insertBeatAfter(
      file,
      firstBeat.uid,
      {
        uid: makeSyntheticBeatUid(file.fileId, "function_call", 0),
        kind: "function_call",
        callee: "StoryState.set_flag",
        args: ['"read_diary"', "true"],
        rawExpression: 'do StoryState.set_flag("read_diary", true)',
        isSetMutation: false,
        span: {
          startLine: 0,
          endLine: 0,
          rawText: 'do StoryState.set_flag("read_diary", true)',
          dirty: true,
          indentUnit: file.indentUnit,
          lineEnding: file.lineEnding,
        },
      },
      "after"
    );

    const emitted = emit(next);
    expect(emitted).toContain('do StoryState.set_flag("read_diary", true)');
    expect(emitted.split("\n").length).toBeGreaterThan(SOURCE.trimEnd().split("\n").length);
  });

  it("edits an existing `do` line in place instead of duplicating it", () => {
    const seeded = insertBeatAfter(parse(SOURCE), parse(SOURCE).sections[0]?.body[0]?.uid ?? "", {
      uid: "f1::function_call::0",
      kind: "function_call",
      callee: "StoryState.add_gab",
      args: ["1"],
      rawExpression: "do StoryState.add_gab(1)",
      isSetMutation: false,
      span: {
        startLine: 0,
        endLine: 0,
        rawText: "do StoryState.add_gab(1)",
        dirty: true,
        indentUnit: parse(SOURCE).indentUnit,
        lineEnding: parse(SOURCE).lineEnding,
      },
    });

    const updated = updateFunctionCall(seeded, "f1::function_call::0", "StoryState.add_gab", [
      "5",
    ]);
    const emitted = emit(updated);
    expect(emitted).toContain("do StoryState.add_gab(5)");
    expect(emitted).not.toContain("do StoryState.add_gab(1)");
    expect(
      emitted.split("\n").filter((l) => l.trim().startsWith("do StoryState.add_gab")).length
    ).toBe(1);
  });

  it("re-parses emitted text with zero lost lines and no studio chrome", () => {
    let file = parse(SOURCE);
    const uid = conditionUidOf(file);
    file = appendConditionBranch(file, uid, "elif", 'StoryState.get_flag("b") == true');
    file = updateBranchCondition(file, uid, 1, 'StoryState.get_flag("c") == true');

    const emitted = emit(file);
    // Nothing the studio knows about may leak into the game file.
    expect(emitted).not.toContain("# @viz_layout");
    expect(emitted).not.toContain("nodeUid");
    expect(emitted).not.toContain('"x":');
    expect(GODOT_NATHAN_HOAD_DIALECT_ID).toBe("godot-nathan-hoad-dm");

    const reparsed = parse(emitted, "f1");
    const roundTripped = emit(reparsed);
    const diff = diffLineTexts(emitted, roundTripped);
    expect(diff.additions).toBe(0);
    expect(diff.deletions).toBe(0);
    expect(reparsed.sections[0]?.body.some((b) => b.kind === "condition")).toBe(true);
  });

  it("preserves CRLF endings through mutation and emission", () => {
    const crlf = SOURCE.replace(/\n/g, "\r\n");
    const file = parse(crlf);
    const uid = conditionUidOf(file);
    const mutated = appendConditionBranch(file, uid, "elif", "StoryState.gab >= 3");
    const emitted = emit(mutated);
    expect(emitted).toContain("\r\n");
    expect(emitted.split("\n").filter((l) => !l.endsWith("\r"))).toEqual([""]);
  });
});
