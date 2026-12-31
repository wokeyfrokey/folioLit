import { describe, expect, it } from "vitest";
import { driverRegistry } from "@core/registry/driver-registry";
import { registerGodotNathanHoadDialect } from "@drivers/dialects/godot-nathan-hoad";
import { createSandboxProject } from "@studio/onboarding/sandbox-fixture";
import { buildWorkspaceChangesIndex } from "@studio/utils/workspace-changes";
import {
  buildWorkspacePushPlan,
  projectFolioMapsPending,
} from "@studio/utils/push-mutations";
import {
  createEmptyFolioMap,
  serializeFolioMap,
  type FolioMapDocument,
} from "@core/foliomap";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";

registerGodotNathanHoadDialect(undefined, true);
const dialect = driverRegistry.getActiveDialect();

const MAP_PATH = "Resources/Dialogue Scripts/story.foliomap";

function docWith(overrides: Partial<FolioMapDocument> = {}): FolioMapDocument {
  return {
    ...createEmptyFolioMap("Story Map"),
    nodes: [
      {
        id: "node_note_1",
        type: "note",
        position: { x: 40, y: 40 },
        data: { text: "Act 2 turns on the betrayal" },
      },
      {
        id: "node_file_1",
        type: "dialogueFile",
        position: { x: 320, y: 40 },
        data: { label: "Intro.dialogue", path: "Resources/Dialogue Scripts/Intro.dialogue" },
      },
    ],
    edges: [
      {
        id: "edge_1",
        source: "node_note_1",
        target: "node_file_1",
        label: "foreshadows",
      },
    ],
    ...overrides,
  };
}

function projectWithMap(doc: FolioMapDocument, baseline?: string): NarrativeProjectAST {
  const base = createSandboxProject();
  return {
    ...base,
    folioMaps: { [MAP_PATH]: doc },
    ...(baseline !== undefined ? { folioMapsBaseline: { [MAP_PATH]: baseline } } : {}),
  };
}

describe("story maps in the workspace changes index", () => {
  it("FM-S01: a fresh unsynced map produces one synthetic entry with node/edge adds", () => {
    const index = buildWorkspaceChangesIndex(projectWithMap(docWith()), dialect);
    const entry = index.files.find((f) => f.fileId === `map:${MAP_PATH}`);
    expect(entry).toBeDefined();
    expect(entry!.fileName).toBe("story.foliomap");
    expect(entry!.revertDisabled).toBe(false);
    expect(entry!.addedCount).toBe(3); // 2 nodes + 1 edge
    expect(entry!.removedCount).toBe(0);
    expect(entry!.changes.every((c) => c.repoPath === MAP_PATH)).toBe(true);
    expect(index.editedFileCount).toBeGreaterThan(0);
  });

  it("FM-S02: a map byte-identical to its baseline contributes no entry", () => {
    const doc = docWith();
    const index = buildWorkspaceChangesIndex(
      projectWithMap(doc, serializeFolioMap(doc)),
      dialect
    );
    expect(index.files.some((f) => f.fileId.startsWith("map:"))).toBe(false);
  });

  it("FM-S03: node edits, moves and removals surface as typed change rows", () => {
    const baselineDoc = docWith();
    const edited: FolioMapDocument = {
      ...baselineDoc,
      nodes: [
        {
          ...baselineDoc.nodes[0]!,
          data: { text: "Act 2 turns on the CONFESSION" },
        },
        {
          ...baselineDoc.nodes[1]!,
          position: { x: 999, y: 40 },
        },
      ],
    };
    const index = buildWorkspaceChangesIndex(
      projectWithMap(edited, serializeFolioMap(baselineDoc)),
      dialect
    );
    const entry = index.files.find((f) => f.fileId === `map:${MAP_PATH}`)!;
    const summaries = entry.changes.map((c) => c.summary);
    expect(summaries).toContain("Edited map node");
    expect(summaries).toContain("Moved map node");
    expect(entry.addedCount).toBe(1);
    expect(entry.removedCount).toBe(0); // a move is neither add nor remove
  });

  it("FM-S04: removing nodes and their edges counts as deletions", () => {
    const baselineDoc = docWith();
    const trimmed: FolioMapDocument = {
      ...baselineDoc,
      nodes: [baselineDoc.nodes[0]!],
      edges: [],
    };
    const index = buildWorkspaceChangesIndex(
      projectWithMap(trimmed, serializeFolioMap(baselineDoc)),
      dialect
    );
    const entry = index.files.find((f) => f.fileId === `map:${MAP_PATH}`)!;
    expect(entry.removedCount).toBe(2); // 1 node + 1 edge
    expect(entry.changes.map((c) => c.summary)).toContain("Removed map node");
    expect(entry.changes.map((c) => c.summary)).toContain("Unlinked map nodes");
  });

  it("FM-S09: Week Flow nodes (milestone, hub, questionBeat, comboOutcome) surface accurate labels across add/collapse/remove without crashing", () => {
    const position = { x: 0, y: 0 };
    const baseline: FolioMapDocument = {
      ...createEmptyFolioMap("Week Flow"),
      nodes: [
        {
          id: "b_old",
          type: "questionBeat",
          position,
          data: { questionId: "q_old" },
        },
        {
          id: "b_col",
          type: "questionBeat",
          position,
          data: { questionId: "q_col" },
        },
        {
          id: "c_old",
          type: "comboOutcome",
          position,
          data: { questionId: "q_old", rowId: "r_old" },
        },
      ],
      edges: [],
    };
    const live: FolioMapDocument = {
      ...createEmptyFolioMap("Week Flow"),
      nodes: [
        {
          id: "m1",
          type: "milestone",
          position,
          data: { label: "Gab Done", gate: "gab" },
        },
        {
          id: "h1",
          type: "hub",
          position,
          data: { label: "Not done" },
        },
        {
          id: "b_new",
          type: "questionBeat",
          position,
          data: { questionId: "q_new" },
        },
        {
          id: "c_new",
          type: "comboOutcome",
          position,
          data: { questionId: "q_new", rowId: "r_new" },
        },
        {
          id: "b_col",
          type: "questionBeat",
          position,
          data: { questionId: "q_col", collapsed: true },
        },
      ],
      edges: [],
    };
    const index = buildWorkspaceChangesIndex(
      projectWithMap(live, serializeFolioMap(baseline)),
      dialect
    );
    const entry = index.files.find((f) => f.fileId === `map:${MAP_PATH}`)!;
    expect(entry).toBeDefined();
    expect(entry.revertDisabled).toBe(false);
    const summaries = entry.changes.map((c) => c.summary);
    expect(summaries).toContain("Added milestone to map");
    expect(summaries).toContain("Added hub to map");
    expect(summaries).toContain("Added question beat to map");
    expect(summaries).toContain("Added combo outcome to map");
    expect(summaries).toContain("Collapsed question beat");
    expect(summaries).toContain("Removed map node");
    // Multiple add/edit rows in one map must have unique React keys.
    const changeIds = entry.changes.map((c) => c.id);
    expect(new Set(changeIds).size).toBe(changeIds.length);
    const addedLines = entry.changes
      .filter((c) => c.summary.startsWith("Added "))
      .map((c) => c.addedLine);
    expect(addedLines).toContain('milestone "Gab Done"');
    expect(addedLines).toContain('hub "Not done"');
    expect(addedLines).toContain('question beat "q_new"');
    expect(addedLines).toContain('combo outcome "q_new/r_new"');
    const edit = entry.changes.find((c) => c.summary === "Collapsed question beat")!;
    expect(edit.removedLine).toBe('question beat "q_col" (expanded)');
    expect(edit.addedLine).toBe('question beat "q_col" (collapsed)');
    const removedLines = entry.changes
      .filter((c) => c.summary === "Removed map node")
      .map((c) => c.removedLine);
    expect(removedLines).toContain('question beat "q_old"');
    expect(removedLines).toContain('combo outcome "q_old/r_old"');
    expect(entry.addedCount).toBe(5); // 4 adds + 1 edit
    expect(entry.removedCount).toBe(2);
  });

  it("FM-S05: maps never disturb the cast/script entries around them", () => {
    const clean = createSandboxProject();
    const before = buildWorkspaceChangesIndex(clean, dialect);
    const after = buildWorkspaceChangesIndex(
      { ...clean, folioMaps: { [MAP_PATH]: docWith() } },
      dialect
    );
    const strip = (files: typeof before.files) =>
      files.filter((f) => !f.fileId.startsWith("map:"));
    expect(strip(after.files)).toEqual(strip(before.files));
  });
});

describe("story maps in the push plan", () => {
  it("FM-S06: dirty map without a baseline upserts the serialized JSON", () => {
    const doc = docWith();
    const plan = buildWorkspacePushPlan(projectWithMap(doc), {});
    const upsert = plan.mutations.find((m) => m.kind === "upsert" && m.repoPath === MAP_PATH);
    expect(upsert).toBeDefined();
    expect(upsert!.kind === "upsert" && upsert!.content).toBe(serializeFolioMap(doc));
    expect(plan.mapPaths).toContain(MAP_PATH);
  });

  it("FM-S07: synced map emits nothing; a deleted map (baseline only) emits delete", () => {
    const doc = docWith();
    const synced = projectWithMap(doc, serializeFolioMap(doc));
    expect(buildWorkspacePushPlan(synced, {}).mutations.some((m) => m.repoPath === MAP_PATH)).toBe(false);
    expect(buildWorkspacePushPlan(synced, {}).mapPaths).toEqual([]);

    const base = createSandboxProject();
    const removed: NarrativeProjectAST = {
      ...base,
      folioMaps: {},
      folioMapsBaseline: { [MAP_PATH]: serializeFolioMap(doc) },
    };
    const plan = buildWorkspacePushPlan(removed, {});
    const del = plan.mutations.find((m) => m.repoPath === MAP_PATH);
    expect(del).toEqual({ kind: "delete", repoPath: MAP_PATH });
    expect(plan.mapPaths).toEqual([MAP_PATH]);
  });

  it("FM-S08: projectFolioMapsPending mirrors the plan's dirtiness verdict", () => {
    const doc = docWith();
    expect(projectFolioMapsPending(projectWithMap(doc))).toBe(true);
    expect(projectFolioMapsPending(projectWithMap(doc, serializeFolioMap(doc)))).toBe(false);
    expect(projectFolioMapsPending(createSandboxProject())).toBe(false);
    const removed = {
      ...createSandboxProject(),
      folioMaps: {},
      folioMapsBaseline: { [MAP_PATH]: serializeFolioMap(doc) },
    };
    expect(projectFolioMapsPending(removed)).toBe(true);
  });
});
