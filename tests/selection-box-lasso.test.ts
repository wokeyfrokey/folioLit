import { describe, expect, it } from "vitest";
import {
  batchDeleteNodesSafely,
  batchDetachNodesSafely,
  cloneNodesForStaging,
} from "@core/beat-mutations";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import { DriverRegistry } from "@core/registry/driver-registry";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import {
  findNodesInLasso,
  isLassoSignificant,
  isPointInPolygon,
} from "@studio/whiteboard/lasso-geometry";

const registry = new DriverRegistry();
registerGodotNathanHoadDialect(registry, true);

function parse(raw: string, fileName = "Selection.dialogue"): ScriptFileAST {
  return parseDialogueFile({
    fileId: "file-sel",
    folderId: "__default__",
    folderSlug: "",
    fileName,
    repoPath: `Resources/Dialogue Scripts/${fileName}`,
    baseBlobSha: null,
    rawText: raw,
  });
}

describe("Lasso geometry & batch selection operations", () => {
  it("lasso-geometry selects enclosed/intersecting nodes, excludes outside nodes, and ignores jitter", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 300 },
      { x: 0, y: 300 },
    ];
    expect(isPointInPolygon({ x: 150, y: 150 }, square)).toBe(true);
    expect(isPointInPolygon({ x: 450, y: 150 }, square)).toBe(false);

    // Small click jitter (< 8px) is ignored
    expect(
      isLassoSignificant([
        { x: 10, y: 10 },
        { x: 12, y: 11 },
        { x: 11, y: 12 },
      ])
    ).toBe(false);

    const nodes = [
      { id: "inside", position: { x: 40, y: 40 }, width: 120, height: 80 },
      { id: "outside", position: { x: 500, y: 500 }, width: 120, height: 80 },
    ];
    expect(findNodesInLasso(nodes, square)).toEqual(["inside"]);
  });

  it("batchDeleteNodesSafely & batchDetachNodesSafely protect ~ start, splice A -> C, and preserve untouched dirty: false", () => {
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

    const delRes = batchDeleteNodesSafely(file, [
      `title_${startSec.uid}`,
      fnB!.uid,
    ]);
    expect(delRes.skippedProtectedStart).toBe(true);
    expect(delRes.deletedCount).toBe(1);
    expect(delRes.file.sections[0]!.title).toBe("start");
    expect(delRes.file.sections[0]!.body[0]!.span.dirty).toBe(false);
    expect(
      delRes.file.edges.some(
        (e) => e.sourceUid === lineA!.uid && e.targetUid === lineC!.uid
      )
    ).toBe(true);

    const detachRes = batchDetachNodesSafely(file, [
      `title_${startSec.uid}`,
      fnB!.uid,
    ]);
    expect(detachRes.skippedProtectedStart).toBe(true);
    expect(detachRes.detachedItems).toHaveLength(1);
    expect(detachRes.detachedItems[0]!.targetUid).toBe(fnB!.uid);
    expect(detachRes.file.sections[0]!.title).toBe("start");
    expect(emitDialogueFile(detachRes.file)).not.toContain("add_tokens");
  });

  it("cloneNodesForStaging creates fresh UIDs without mutating file (dirty: false)", () => {
    const raw = [
      "~ start",
      "\tNarrator: Line A.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const lineA = file.sections[0]!.body[0]!;
    const cloned = cloneNodesForStaging(file, [lineA.uid]);

    expect(cloned).toHaveLength(1);
    expect(cloned[0]!.beats[0]!.uid).not.toBe(lineA.uid);
    expect(file.dirty).toBe(false);
  });
});
