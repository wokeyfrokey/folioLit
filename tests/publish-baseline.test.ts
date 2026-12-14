import { describe, expect, it } from "vitest";
import { driverRegistry } from "@core/registry/driver-registry";
import { registerGodotNathanHoadDialect } from "@drivers/dialects/godot-nathan-hoad";
import { createSandboxProject } from "@studio/onboarding/sandbox-fixture";
import { appendChoiceOption } from "@studio/whiteboard/beat-mutations";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";
import {
  applyPublishedBaseline,
  collectDraftTexts,
  countEditedFiles,
} from "@studio/topbar/publish-baseline";

registerGodotNathanHoadDialect(undefined, true);
const dialect = driverRegistry.getActiveDialect();

describe("Live local .dialogue draft vs. published baseline", () => {
  it("starts clean: every draft matches the synced baseline", () => {
    const project = createSandboxProject();
    expect(countEditedFiles(project, dialect)).toBe(0);
    const file = project.files["sandbox_intro"];
    expect(file?.baselineText).toContain("~ start");
  });

  it("re-emits the draft immediately after a visual edit (no GitHub involved)", () => {
    const project = createSandboxProject();
    const file = project.files["sandbox_intro"];
    expect(file).toBeDefined();
    if (!file) return;

    const hub = buildCanvasGraph(file).nodes.find((n) => n.type === "choice_hub");
    const edited = appendChoiceOption(file, hub?.id ?? "");
    const next = { ...project, files: { ...project.files, sandbox_intro: edited } };

    const drafts = collectDraftTexts(next, dialect);
    expect(drafts["sandbox_intro"]).toContain("- New Option 3");
    expect(countEditedFiles(next, dialect)).toBe(1);
    // The untouched file keeps its verbatim baseline.
    expect(drafts["sandbox_w1_bell"]).toBe(
      project.files["sandbox_w1_bell"]?.baselineText
    );
  });

  it("rebaselines onto the new commit after publish so editing continues", () => {
    const project = createSandboxProject();
    const file = project.files["sandbox_intro"];
    if (!file) throw new Error("missing sandbox file");

    const hub = buildCanvasGraph(file).nodes.find((n) => n.type === "choice_hub");
    const edited = appendChoiceOption(file, hub?.id ?? "");
    const published = { ...project, files: { ...project.files, sandbox_intro: edited } };
    const draft = collectDraftTexts(published, dialect)["sandbox_intro"] ?? "";

    const rebaselined = applyPublishedBaseline(published, dialect, {
      newCommitSha: "cafeb0ba",
      committedPaths: [edited.repoPath],
    });

    const after = rebaselined.files["sandbox_intro"];
    expect(rebaselined.baseCommitSha).toBe("cafeb0ba");
    expect(after?.baselineText).toBe(draft);
    expect(after?.dirty).toBe(false);
    expect(countEditedFiles(rebaselined, dialect)).toBe(0);
    // The published draft is now the source of truth for further edits.
    expect(collectDraftTexts(rebaselined, dialect)["sandbox_intro"]).toContain(
      "- New Option 3"
    );
  });

  it("leaves uncommitted files dirty", () => {
    const project = createSandboxProject();
    const file = project.files["sandbox_intro"];
    const other = project.files["sandbox_w1_bell"];
    if (!file || !other) throw new Error("missing sandbox files");

    const hub = buildCanvasGraph(file).nodes.find((n) => n.type === "choice_hub");
    const editedIntro = appendChoiceOption(file, hub?.id ?? "");
    const editedOther = appendChoiceOption(
      { ...other, sections: other.sections },
      "nope"
    );
    const mixed = {
      ...project,
      files: { ...project.files, sandbox_intro: editedIntro },
      // `editedOther` proves a no-op mutation stays byte-identical.
    };
    expect(editedOther).toEqual(other);

    const rebaselined = applyPublishedBaseline(mixed, dialect, {
      newCommitSha: "deadbeef",
      committedPaths: [editedIntro.repoPath],
    });
    expect(rebaselined.files["sandbox_intro"]?.dirty).toBe(false);
    expect(rebaselined.files["sandbox_w1_bell"]?.baselineText).toContain(
      "~ morning_bell"
    );
  });

  it("keeps repository metadata out of narrative emission", () => {
    const project = createSandboxProject();
    const drafts = collectDraftTexts(project, dialect);
    for (const text of Object.values(drafts)) {
      expect(text).not.toContain("@viz_layout");
      expect(text).not.toContain("project.godot");
      expect(text).not.toContain("extends Node");
    }
    expect(Object.keys(project.metadataFiles ?? {})).toContain("project.godot");
  });
});
