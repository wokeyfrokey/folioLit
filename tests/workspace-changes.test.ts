import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { driverRegistry } from "@core/registry/driver-registry";
import { registerGodotNathanHoadDialect } from "@drivers/dialects/godot-nathan-hoad";
import { createSandboxProject } from "@studio/onboarding/sandbox-fixture";
import {
  appendChoiceOption,
  updateBeatText,
} from "@studio/whiteboard/beat-mutations";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";
import { createEmptyFolioMap, serializeFolioMap, type FolioMapDocument } from "@core/foliomap";
import { buildWorkspaceChangesIndex } from "@studio/utils/workspace-changes";

registerGodotNathanHoadDialect(undefined, true);
const dialect = driverRegistry.getActiveDialect();

describe("Workspace-wide change indexer", () => {
  it("returns 0 entries when project is null or all workspace files match baseline", () => {
    expect(buildWorkspaceChangesIndex(null, dialect)).toEqual({
      editedFileCount: 0,
      totalAdded: 0,
      totalRemoved: 0,
      files: [],
    });

    const project = createSandboxProject();
    const index = buildWorkspaceChangesIndex(project, dialect);
    expect(index.editedFileCount).toBe(0);
    expect(index.totalAdded).toBe(0);
    expect(index.totalRemoved).toBe(0);
    expect(index.files).toEqual([]);
  });

  it("indexes edits across multiple files in different folders with section, line, beatUid, and diff previews", () => {
    const project = createSandboxProject();
    const intro = project.files["sandbox_intro"];
    const morning = project.files["sandbox_w1_bell"];
    expect(intro).toBeDefined();
    expect(morning).toBeDefined();
    if (!intro || !morning) return;

    // Append a choice option in Intro.dialogue (Resources/Dialogue Scripts)
    const introHub = buildCanvasGraph(intro).nodes.find(
      (n) => n.type === "choice_hub"
    );
    expect(introHub).toBeDefined();
    if (!introHub) return;
    const editedIntro = appendChoiceOption(intro, introHub.id);

    // Edit a dialogue line in MorningBell.dialogue (Resources/Dialogue Scripts/WEEK 1 DIALOGUE)
    const morningBeat = morning.sections[0]?.body.find(
      (b) => b.kind === "dialogue_line"
    );
    expect(morningBeat).toBeDefined();
    if (!morningBeat) return;
    const editedMorning = updateBeatText(
      morning,
      morningBeat.uid,
      "The morning bell rings across the courtyard."
    );

    const dirtyProject = {
      ...project,
      files: {
        ...project.files,
        sandbox_intro: editedIntro,
        sandbox_w1_bell: editedMorning,
      },
    };

    const index = buildWorkspaceChangesIndex(dirtyProject, dialect);
    expect(index.editedFileCount).toBe(2);
    expect(index.totalAdded).toBeGreaterThanOrEqual(2);
    expect(index.totalRemoved).toBeGreaterThanOrEqual(1);

    const introEntry = index.files.find(
      (f) => f.repoPath === "Resources/Dialogue Scripts/Intro.dialogue"
    );
    expect(introEntry).toBeDefined();
    expect(introEntry?.fileName).toBe("Intro.dialogue");
    expect(introEntry?.folderPath).toBe("Resources/Dialogue Scripts");
    expect(introEntry?.addedCount).toBeGreaterThanOrEqual(1);
    expect(introEntry?.changes.length).toBeGreaterThanOrEqual(1);

    const introChange = introEntry?.changes[0];
    expect(introChange?.sectionTitle).toBeTruthy();
    expect(introChange?.lineNumber).toBeGreaterThan(0);
    expect(introChange?.addedLine).toContain("New Option");

    const morningEntry = index.files.find(
      (f) =>
        f.repoPath ===
        "Resources/Dialogue Scripts/WEEK 1 DIALOGUE/MorningBell.dialogue"
    );
    expect(morningEntry).toBeDefined();
    expect(morningEntry?.fileName).toBe("MorningBell.dialogue");
    expect(morningEntry?.folderPath).toBe(
      "Resources/Dialogue Scripts/WEEK 1 DIALOGUE"
    );
    expect(morningEntry?.addedCount).toBeGreaterThanOrEqual(1);
    expect(morningEntry?.removedCount).toBeGreaterThanOrEqual(1);
    expect(morningEntry?.changes[0]?.sectionTitle).toBe(
      morning.sections[0]?.title ?? null
    );
    expect(morningEntry?.changes[0]?.lineNumber).toBeGreaterThan(0);
    expect(morningEntry?.changes[0]?.beatUid).toBe(morningBeat.uid);
    expect(morningEntry?.changes[0]?.summary).toBe("Edited line");
    expect(morningEntry?.changes[0]?.addedLine).toContain(
      "The morning bell rings across the courtyard."
    );
    expect(morningEntry?.changes[0]?.removedLine).toBeTruthy();
  });

  it("reports blank new Normal Story Maps, Week Templates, collapse toggles, title/mode edits, and row-handle wires", () => {
    const project = createSandboxProject();
    const blankMap = createEmptyFolioMap("Blank Notes", "agnostic");
    const weekMap = createEmptyFolioMap("Week 1", "week_flow");

    const createdIndex = buildWorkspaceChangesIndex(
      {
        ...project,
        folioMaps: {
          "Resources/Dialogue Scripts/blank-notes.foliomap": blankMap,
          "Resources/Dialogue Scripts/week-1.foliomap": weekMap,
        },
        folioMapsBaseline: {},
      },
      dialect
    );

    const blankEntry = createdIndex.files.find(
      (f) => f.fileId === "map:Resources/Dialogue Scripts/blank-notes.foliomap"
    );
    expect(blankEntry).toBeDefined();
    expect(blankEntry?.changes[0]?.summary).toBe("Created Story Map");
    expect(blankEntry?.revertDisabled).toBe(false);

    const weekEntry = createdIndex.files.find(
      (f) => f.fileId === "map:Resources/Dialogue Scripts/week-1.foliomap"
    );
    expect(weekEntry).toBeDefined();
    expect(weekEntry?.changes.length).toBe(9); // 5 starter nodes + 4 starter wires
    expect(weekEntry?.revertDisabled).toBe(false);

    const baseBeatMap: FolioMapDocument = {
      version: 1,
      title: "Week 1",
      mode: "week_flow",
      nodes: [
        {
          id: "b1",
          type: "questionBeat",
          position: { x: 64, y: 320 },
          data: { questionId: "hru" },
        },
        {
          id: "g1",
          type: "milestone",
          position: { x: 512, y: 48 },
          data: { label: "Gab Done", gate: "gab" },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "b1",
          target: "g1",
          sourceHandle: "row:c1",
          targetHandle: "left",
        },
      ],
    };
    const mutatedBeatMap: FolioMapDocument = {
      ...baseBeatMap,
      title: "Week One",
      nodes: [
        {
          ...baseBeatMap.nodes[0]!,
          data: { questionId: "hru", collapsed: true },
        },
        baseBeatMap.nodes[1]!,
      ],
      edges: [
        {
          ...baseBeatMap.edges[0]!,
          label: "if calm",
          isLoopBack: true,
          role: "loop_back",
        },
        {
          id: "e2",
          source: "b1",
          target: "g1",
          sourceHandle: "row:c2",
          targetHandle: "left",
        },
      ],
    };
    const editedIndex = buildWorkspaceChangesIndex(
      {
        ...project,
        folioMaps: { "story.foliomap": mutatedBeatMap },
        folioMapsBaseline: { "story.foliomap": serializeFolioMap(baseBeatMap) },
      },
      dialect
    );
    const storyEntry = editedIndex.files.find(
      (f) => f.fileId === "map:story.foliomap"
    );
    expect(storyEntry).toBeDefined();
    expect(storyEntry?.changes.some((c) => c.summary === "Renamed map title")).toBe(true);
    const collapseChange = storyEntry?.changes.find(
      (c) => c.summary === "Collapsed question beat"
    );
    expect(collapseChange?.removedLine).toContain("expanded");
    expect(collapseChange?.addedLine).toContain("collapsed");
    const editedEdge = storyEntry?.changes.find(
      (c) => c.summary === "Edited connection"
    );
    expect(editedEdge?.removedLine).toContain("[row:c1]");
    expect(editedEdge?.addedLine).toContain("[row:c1]");
    expect(editedEdge?.addedLine).toContain("[loop]");
    const addedEdge = storyEntry?.changes.find(
      (c) => c.summary === "Linked map nodes"
    );
    expect(addedEdge?.addedLine).toContain("[row:c2]");
  });

  it("respects hexagonal isolation (no @xyflow/react, react, or localStorage)", () => {
    const source = readFileSync(
      resolve(__dirname, "../src/studio/utils/workspace-changes.ts"),
      "utf8"
    );
    expect(source).not.toMatch(/@xyflow\/react/);
    expect(source).not.toMatch(/from\s+["']react["']/);
    expect(source).not.toMatch(/localStorage/);
  });
});
