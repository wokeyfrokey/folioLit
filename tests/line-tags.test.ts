import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER_ID } from "@core/ast/folder-model";
import type { BeatNode, NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { addBeatTag, removeBeatTag, updateBeatTag } from "@core/beat-mutations";
import {
  addTagPreset,
  addTagType,
  buildWorkspaceTagInventory,
  createDefaultLineTagsDocument,
  deleteTagPreset,
  deleteTagType,
  extractDialogueTagsByFile,
  formatLineTag,
  getLineTagsFilePath,
  isLineTagsPath,
  normalizeTagTypeKey,
  parseLineTag,
  parseLineTags,
  removeTagAcrossScripts,
  renameTagAcrossScripts,
  renameTagTypeAcrossScripts,
  sanitizeTagValue,
  serializeLineTags,
  stripTagTypeAcrossScripts,
  tagEntryToRaw,
  rawToTagParts,
  updateTagPreset,
  updateTagType,
  validateTagTypeKey,
  type LineTagsDocument,
} from "@core/line-tags";
import { driverRegistry } from "@core/registry/driver-registry";
import { createEmptyThoughtFormulas } from "@core/thought-formulas";
import { registerGodotNathanHoadDialect } from "@drivers/dialects/godot-nathan-hoad";
import { assertPathInScope } from "@drivers/repositories/github-octokit/push";
import { applyPublishedBaseline } from "@studio/topbar/publish-baseline";
import { buildWorkspaceChangesIndex } from "@studio/utils/workspace-changes";
import {
  buildWorkspacePushPlan,
  projectLineTagsPending,
} from "@studio/utils/push-mutations";
import { buildProjectLineTags } from "@studio/utils/workspace-pull";

registerGodotNathanHoadDialect(undefined, true);
const dialect = driverRegistry.getActiveDialect();

const TAGS_PATH = "src/data/dialogue/tags.foliotags";

function parseScript(rawText: string, repoPath = "src/data/dialogue/scene.dialogue"): ScriptFileAST {
  const fileName = repoPath.split("/").pop() ?? repoPath;
  return dialect.parseFile({
    fileId: repoPath,
    folderId: DEFAULT_FOLDER_ID,
    folderSlug: "",
    fileName,
    repoPath,
    baseBlobSha: "sha_base",
    rawText,
  });
}

function makeProject(overrides: Partial<NarrativeProjectAST> = {}): NarrativeProjectAST {
  return {
    projectId: "proj",
    repoSlug: "owner/repo",
    branch: "main",
    baseCommitSha: "sha_0",
    targetDialogueDir: "src/data/dialogue",
    folders: [{ id: DEFAULT_FOLDER_ID, name: "Root", slug: "", isDefault: true, isImmutable: true, order: 0 }],
    files: {},
    metadataFiles: {},
    ...overrides,
  };
}

function firstDialogueLine(file: ScriptFileAST): Extract<BeatNode, { kind: "dialogue_line" }> {
  const hit = file.sections
    .flatMap((s) => s.body)
    .find((b): b is Extract<BeatNode, { kind: "dialogue_line" }> => b.kind === "dialogue_line");
  if (!hit) throw new Error("Expected a dialogue_line beat");
  return hit;
}

describe("line-tags core domain (`tags.foliotags`)", () => {
  it("detects tags.foliotags paths and formats repo paths cleanly", () => {
    expect(isLineTagsPath("tags.foliotags")).toBe(true);
    expect(isLineTagsPath("src/data/dialogue/tags.foliotags")).toBe(true);
    expect(isLineTagsPath("src\\data\\TAGS.FOLIOTAGS")).toBe(true);
    expect(isLineTagsPath("src/data/dialogue/intro.dialogue")).toBe(false);

    expect(getLineTagsFilePath("")).toBe("tags.foliotags");
    expect(getLineTagsFilePath("/src/data/dialogue/")).toBe(
      "src/data/dialogue/tags.foliotags"
    );
  });

  it("round-trips deterministically (2-space JSON + trailing newline) and falls back on corrupt JSON", () => {
    const def = createDefaultLineTagsDocument();
    expect(def.types.map((t) => t.key)).toEqual([
      "keyword",
      "expression",
      "sfx",
      "portrait",
      "anim",
    ]);

    const serialized = serializeLineTags(def);
    expect(serialized.endsWith("\n")).toBe(true);
    expect(serialized).toContain('  "version": 1,');
    expect(parseLineTags(serialized)).toEqual(def);
    expect(serializeLineTags(parseLineTags(serialized))).toBe(serialized);

    // Missing / blank / corrupt / non-object JSON fall back to starter 5 types.
    expect(parseLineTags(undefined)).toEqual(def);
    expect(parseLineTags("   ")).toEqual(def);
    expect(parseLineTags("{not json")).toEqual(def);
    expect(parseLineTags("[]")).toEqual(def);
  });

  it("normalizes, validates, parses, and formats structured and plain tags", () => {
    expect(normalizeTagTypeKey(" Camera_1 ")).toBe("camera_1");
    expect(normalizeTagTypeKey("bad key")).toBeNull();
    expect(normalizeTagTypeKey("bad:key")).toBeNull();

    expect(validateTagTypeKey("", ["keyword"])).toBeTruthy();
    expect(validateTagTypeKey("bad key", ["keyword"])).toBeTruthy();
    expect(validateTagTypeKey("Keyword", ["keyword"])).toBeTruthy();
    expect(validateTagTypeKey("Keyword", ["keyword"], "keyword")).toBeNull();
    expect(validateTagTypeKey("camera", ["keyword"])).toBeNull();

    expect(sanitizeTagValue("  Smirk  ")).toBe("Smirk");
    expect(sanitizeTagValue("")).toBeNull();
    expect(sanitizeTagValue("bad:val")).toBeNull();
    expect(sanitizeTagValue("bad[val]")).toBeNull();
    expect(sanitizeTagValue("bad#val")).toBeNull();

    expect(parseLineTag("[#expression:Smirk]")).toEqual({
      typeKey: "expression",
      value: "Smirk",
      raw: "expression:Smirk",
    });
    expect(parseLineTag("#Smirk")).toEqual({
      typeKey: null,
      value: "Smirk",
      raw: "Smirk",
    });
    expect(formatLineTag("Camera", "pan_left")).toBe("camera:pan_left");
    expect(formatLineTag(null, "Smirk")).toBe("Smirk");
    expect(tagEntryToRaw({ key: "keyword", value: "advise" })).toBe("keyword:advise");
    expect(tagEntryToRaw({ key: "Smirk", value: "" })).toBe("Smirk");
    expect(rawToTagParts("keyword:advise")).toEqual({ key: "keyword", value: "advise" });
    expect(rawToTagParts("Smirk")).toEqual({ key: "Smirk", value: "" });
  });

  it("performs pure CRUD for tag types and presets with cascade options", () => {
    let doc: LineTagsDocument = createDefaultLineTagsDocument();

    const addedType = addTagType(doc, {
      key: "camera",
      label: "Camera",
      color: "sky",
      description: "Camera moves",
    });
    expect(addedType.error).toBeNull();
    expect(addedType.type?.key).toBe("camera");
    doc = addedType.doc;

    const dupType = addTagType(doc, { key: "Camera", label: "Dup" });
    expect(dupType.error).toBeTruthy();

    const addedPreset = addTagPreset(doc, {
      typeKey: "camera",
      value: "pan",
      description: "Slow pan",
    });
    expect(addedPreset.error).toBeNull();
    doc = addedPreset.doc;

    // Renaming a tag type cascades its typeKey onto presets.
    const renamed = updateTagType(doc, addedType.type!.id, { key: "cam" });
    expect(renamed.error).toBeNull();
    expect(renamed.oldKey).toBe("camera");
    expect(renamed.newKey).toBe("cam");
    expect(renamed.doc.tags[0]?.typeKey).toBe("cam");
    doc = renamed.doc;

    // Updating a preset value works and rejects duplicates.
    const presetUpdated = updateTagPreset(doc, addedPreset.preset!.id, {
      value: "dolly",
    });
    expect(presetUpdated.error).toBeNull();
    expect(presetUpdated.oldRaw).toBe("cam:pan");
    expect(presetUpdated.newRaw).toBe("cam:dolly");
    doc = presetUpdated.doc;

    // deleteTagType with removePresets: false preserves presets.
    const keptPresets = deleteTagType(doc, addedType.type!.id, {
      removePresets: false,
    });
    expect(keptPresets.removed?.key).toBe("cam");
    expect(keptPresets.doc.tags).toHaveLength(1);

    // deleteTagType with removePresets: true removes matching presets.
    const droppedPresets = deleteTagType(doc, addedType.type!.id, {
      removePresets: true,
    });
    expect(droppedPresets.doc.tags).toHaveLength(0);

    const removedPreset = deleteTagPreset(doc, addedPreset.preset!.id);
    expect(removedPreset.removed?.value).toBe("dolly");
    expect(removedPreset.doc.tags).toHaveLength(0);
  });

  it("builds live workspace tag inventory (skips #id, flags unregistered, injects keyword Thought IDs)", () => {
    const doc = addTagPreset(createDefaultLineTagsDocument(), {
      typeKey: "sfx",
      value: "door_slam",
    }).doc;

    const scriptA = parseScript(
      [
        "~ start",
        "Jas: Hello there! [#id:line_1] [#Smirk] [#camera:pan] [#sfx:door_slam]",
        "Parent: [wave]Careful[/wave] [#keyword:warm]",
        "=> END",
        "",
      ].join("\n"),
      "src/data/dialogue/a.dialogue"
    );
    const scriptB = parseScript(
      [
        "~ start",
        "Jas: Again! [#camera:pan] [#id:line_2]",
        "=> END",
        "",
      ].join("\n"),
      "src/data/dialogue/b.dialogue"
    );

    const formulas = createEmptyThoughtFormulas();
    formulas.thoughts.push(
      { thought_id: "advise", thought_name: "Advise", tags: ["Keyword"] },
      { thought_id: "clarify", thought_name: "Clarify", tags: ["Keyword"] }
    );

    const byFile = extractDialogueTagsByFile([scriptA, scriptB]);
    const inventory = buildWorkspaceTagInventory(doc, byFile, formulas);

    // #id tags are internal Dialogue Manager ids and must never appear.
    expect(inventory.tags.some((t) => t.typeKey === "id")).toBe(false);

    const cameraStat = inventory.types.find((t) => t.key === "camera");
    expect(cameraStat).toMatchObject({
      isUnregistered: true,
      occurrenceCount: 2,
      scriptCount: 2,
    });

    const cameraEntry = inventory.tags.find((t) => t.raw === "camera:pan");
    expect(cameraEntry?.status).toBe("unregistered_type");
    expect(cameraEntry?.occurrenceCount).toBe(2);

    const sfxEntry = inventory.tags.find((t) => t.raw === "sfx:door_slam");
    expect(sfxEntry?.status).toBe("canonical");
    expect(sfxEntry?.occurrenceCount).toBe(1);

    const smirkEntry = inventory.tags.find((t) => t.raw === "Smirk");
    expect(smirkEntry?.status).toBe("in_scripts");
    expect(smirkEntry?.typeKey).toBeNull();

    expect(inventory.suggestionsByType.keyword).toEqual([
      "advise",
      "clarify",
      "warm",
    ]);
    expect(inventory.plainSuggestions).toEqual(["Smirk"]);
  });

  it("round-trips structured and multi-value tags cleanly through CST parse -> emit -> lint", () => {
    const raw = [
      "~ start",
      "Parent: Think about it. [#keyword:advise] [#keyword:clarify] [#expression:Smirk] [#Smirk]",
      "=> END",
      "",
    ].join("\n");
    const parsed = parseScript(raw);
    const emitted = dialect.emitNonDestructiveFile(parsed);
    expect(emitted).toBe(raw);
    const project = makeProject({ files: { [parsed.fileId]: parsed } });
    const diagnostics = dialect.lintWorkspace(project, {
      schemaVersion: "1.0.0",
      targetDialogueDir: "src/data/dialogue",
      maxLineLength: 180,
      excludedMethods: [],
      characters: [],
    });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("cascades tag renames and strips via CST without touching prose, BBCode, comments, or indentation", () => {
    const rawA = [
      "~ start",
      "\t# camera:pan stays untouched in comments",
      "\tParent: I mentioned camera:pan and [wave]Smirk[/wave] out loud. [#camera:pan] [#Smirk]",
      "\t- Choose path [#camera:tilt]",
      "\t\tJas: Nice shot. [#camera:pan]",
      "\t=> END",
      "",
    ].join("\n");

    const renamedType = renameTagTypeAcrossScripts(
      { "a.dialogue": rawA },
      "camera",
      "shot",
      dialect
    );
    expect(renamedType["a.dialogue"]).toContain("# camera:pan stays untouched in comments");
    expect(renamedType["a.dialogue"]).toContain("I mentioned camera:pan and [wave]Smirk[/wave] out loud.");
    expect(renamedType["a.dialogue"]).toContain("[#shot:pan]");
    expect(renamedType["a.dialogue"]).toContain("\t- Choose path [#shot:tilt]");
    expect(renamedType["a.dialogue"]).not.toContain("[#camera:pan]");

    const upgraded = renameTagAcrossScripts(
      renamedType,
      "Smirk",
      "expression:Smirk",
      dialect
    );
    expect(upgraded["a.dialogue"]).toContain("[wave]Smirk[/wave] out loud.");
    expect(upgraded["a.dialogue"]).toContain("[#expression:Smirk]");
    expect(upgraded["a.dialogue"]).not.toContain("[#Smirk]");

    const removedOne = removeTagAcrossScripts(upgraded, "shot:tilt", dialect);
    expect(removedOne["a.dialogue"]).toContain("\t- Choose path");
    expect(removedOne["a.dialogue"]).not.toContain("[#shot:tilt]");
    expect(removedOne["a.dialogue"]).toContain("[#shot:pan]");

    const stripped = stripTagTypeAcrossScripts(removedOne, "shot", dialect);
    expect(stripped["a.dialogue"]).toContain("# camera:pan stays untouched in comments");
    expect(stripped["a.dialogue"]).not.toContain("[#shot:pan]");
    expect(stripped["a.dialogue"]).toContain("[#expression:Smirk]");
  });

  it("supports multi-value same-key tags in addBeatTag, removeBeatTag, and updateBeatTag", () => {
    let file = parseScript("~ start\nParent: Listen. [#keyword:advise]\n=> END\n");
    const uid = firstDialogueLine(file).uid;

    // Duplicate (same key & value case-insensitively) is ignored.
    const dup = addBeatTag(file, uid, "keyword", "ADVISE");
    expect(dup).toBe(file);

    // Same key with different value is allowed.
    file = addBeatTag(file, uid, "keyword", "clarify");
    expect(firstDialogueLine(file).tags.map((t) => tagEntryToRaw(t))).toEqual([
      "keyword:advise",
      "keyword:clarify",
    ]);

    // Removing with value removes ONLY that value.
    file = removeBeatTag(file, uid, "keyword", "advise");
    expect(firstDialogueLine(file).tags.map((t) => tagEntryToRaw(t))).toEqual([
      "keyword:clarify",
    ]);

    // Updating recategorizes in place.
    file = updateBeatTag(file, uid, "keyword", "clarify", "expression", "Smirk");
    expect(firstDialogueLine(file).tags.map((t) => tagEntryToRaw(t))).toEqual([
      "expression:Smirk",
    ]);

    // Legacy removeBeatTag omitting value still removes by key.
    file = removeBeatTag(file, uid, "expression");
    expect(firstDialogueLine(file).tags).toEqual([]);
  });

  it("wires tags.foliotags cleanly into diff index, push plan, baseline rebase, and scope checks", () => {
    expect(assertPathInScope("tags.foliotags", "src/data/dialogue")).toBe("tags.foliotags");
    expect(assertPathInScope(TAGS_PATH, "src/data/dialogue")).toBe(TAGS_PATH);

    // Default unedited doc with no baseline is NOT dirty.
    const defaultProj = makeProject({ lineTags: createDefaultLineTagsDocument() });
    expect(projectLineTagsPending(defaultProj)).toBe(false);
    expect(
      buildWorkspaceChangesIndex(defaultProj, dialect).files.some(
        (f) => f.fileId === "line-tags"
      )
    ).toBe(false);
    expect(buildWorkspacePushPlan(defaultProj, {}).lineTagsChanged).toBe(false);

    // Adding a custom type marks tags.foliotags dirty and emits an upsert.
    const withCam = addTagType(createDefaultLineTagsDocument(), {
      key: "camera",
      label: "Camera",
    }).doc;
    const dirtyProj = makeProject({ lineTags: withCam });
    expect(projectLineTagsPending(dirtyProj)).toBe(true);
    const plan = buildWorkspacePushPlan(dirtyProj, {});
    expect(plan.lineTagsChanged).toBe(true);
    expect(
      plan.mutations.find((m) => m.kind === "upsert" && m.repoPath === TAGS_PATH)
    ).toEqual({
      kind: "upsert",
      repoPath: TAGS_PATH,
      content: serializeLineTags(withCam),
    });

    const changeEntry = buildWorkspaceChangesIndex(dirtyProj, dialect).files.find(
      (f) => f.fileId === "line-tags"
    );
    expect(changeEntry?.fileName).toBe("tags.foliotags");
    expect(changeEntry?.revertDisabled).toBe(false);
    expect(changeEntry?.changes.some((c) => c.summary.includes("camera:"))).toBe(true);

    // Publishing advances lineTagsBaseline → clean again.
    const published = applyPublishedBaseline(dirtyProj, dialect, {
      newCommitSha: "sha_1",
      committedPaths: [TAGS_PATH],
      deletedPaths: [],
    });
    expect(projectLineTagsPending(published)).toBe(false);
    expect(published.lineTagsBaseline).toBe(serializeLineTags(withCam));

    // Hydrating from pulled blob produces clean state.
    const hydrated = buildProjectLineTags({ lineTags: serializeLineTags(withCam) });
    expect(projectLineTagsPending(makeProject(hydrated))).toBe(false);

    // Clearing lineTags when a baseline existed emits a delete.
    const deletedProj = makeProject({
      lineTags: undefined,
      lineTagsBaseline: serializeLineTags(withCam),
    });
    expect(projectLineTagsPending(deletedProj)).toBe(true);
    const delPlan = buildWorkspacePushPlan(deletedProj, {});
    expect(delPlan.lineTagsChanged).toBe(true);
    expect(
      delPlan.mutations.find((m) => m.kind === "delete" && m.repoPath === TAGS_PATH)
    ).toBeDefined();
  });
});
