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
