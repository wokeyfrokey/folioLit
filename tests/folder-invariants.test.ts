import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER_ID,
  ImmutableFolderError,
  computeGitKeepPaths,
  createCustomFolder,
  createDefaultFolder,
  deleteCustomFolder,
  duplicateFolder,
  ensureDefaultFolder,
  moveFileToFolder,
  renameCustomFolder,
  resolveRepoFilePath,
  sanitizeFolderSlug,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-parser";
import { emitDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-emitter";

function makeFile(
  fileId: string,
  fileName: string,
  folderId: string = DEFAULT_FOLDER_ID,
  folderSlug = ""
): ScriptFileAST {
  const repoPath = folderSlug
    ? `Resources/Dialogue Scripts/${folderSlug}/${fileName}`
    : `Resources/Dialogue Scripts/${fileName}`;
  return parseDialogueFile({
    fileId,
    folderId,
    folderSlug,
    fileName,
    repoPath,
    baseBlobSha: null,
    rawText: "~ start\nNarrator: Hello.\n=> END\n",
  });
}

function makeProject(files: Record<string, ScriptFileAST> = {}): NarrativeProjectAST {
  return {
    projectId: "proj-1",
    repoSlug: "wokeyfrokey/folioLit",
    branch: "main",
    baseCommitSha: null,
    targetDialogueDir: "Resources/Dialogue Scripts",
    folders: [createDefaultFolder()],
    files,
  };
}

describe("Folder Invariants (T-DIR-01..08)", () => {
  it("T-DIR-01: __default__ is always created at order 0 and is immutable", () => {
    const ensured = ensureDefaultFolder([]);
    expect(ensured).toHaveLength(1);
    expect(ensured[0]?.id).toBe(DEFAULT_FOLDER_ID);
    expect(ensured[0]?.order).toBe(0);
    expect(ensured[0]?.isDefault).toBe(true);
    expect(ensured[0]?.isImmutable).toBe(true);

    const project = makeProject();
    expect(() => renameCustomFolder(project, DEFAULT_FOLDER_ID, "Renamed")).toThrow(
      ImmutableFolderError
    );
    expect(() => deleteCustomFolder(project, DEFAULT_FOLDER_ID, "move-to-default")).toThrow(
      ImmutableFolderError
    );
    expect(() =>
      duplicateFolder(project.folders, DEFAULT_FOLDER_ID, "dup", "Copy")
    ).toThrow(ImmutableFolderError);
  });

  it("T-DIR-02: Default folder files map directly to targetDialogueDir without /Default/", () => {
    const file = makeFile("f1", "Intro.dialogue");
    const project = makeProject({ f1: file });
    expect(resolveRepoFilePath(project, file)).toBe(
      "Resources/Dialogue Scripts/Intro.dialogue"
    );
  });

  it("T-DIR-03: Custom folders WEEK 1..5 DIALOGUE map to targetDialogueDir/<slug>/<file>", () => {
    let project = makeProject();
    project = createCustomFolder(project, "WEEK 1 DIALOGUE", "w1");
    project = createCustomFolder(project, "WEEK 5 DIALOGUE", "w5");

    const f1 = makeFile("f1", "Day1.dialogue", "w1", "WEEK 1 DIALOGUE");
    const f5 = makeFile("f5", "Day5.dialogue", "w5", "WEEK 5 DIALOGUE");
    project = { ...project, files: { f1, f5 } };

    expect(resolveRepoFilePath(project, f1)).toBe(
      "Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Day1.dialogue"
    );
    expect(resolveRepoFilePath(project, f5)).toBe(
      "Resources/Dialogue Scripts/WEEK 5 DIALOGUE/Day5.dialogue"
    );
  });

  it("T-DIR-04: deleteCustomFolder('move-to-default') moves child files to __default__ with zero data loss", () => {
    let project = makeProject();
    project = createCustomFolder(project, "WEEK 1 DIALOGUE", "w1");
    const f1 = makeFile("f1", "Day1.dialogue", "w1", "WEEK 1 DIALOGUE");
    project = { ...project, files: { f1 } };

    const afterDelete = deleteCustomFolder(project, "w1", "move-to-default");
    expect(afterDelete.folders.some((f) => f.id === "w1")).toBe(false);
    expect(afterDelete.files["f1"]?.folderId).toBe(DEFAULT_FOLDER_ID);
    expect(afterDelete.files["f1"]?.repoPath).toBe(
      "Resources/Dialogue Scripts/Day1.dialogue"
    );
  });

  it("T-DIR-05: computeGitKeepPaths emits .gitkeep for empty custom folders and omits once populated", () => {
    let project = makeProject();
    project = createCustomFolder(project, "WEEK 2 DIALOGUE", "w2");
    expect(computeGitKeepPaths(project)).toEqual([
      "Resources/Dialogue Scripts/WEEK 2 DIALOGUE/.gitkeep",
    ]);

    const f2 = makeFile("f2", "Scene.dialogue", DEFAULT_FOLDER_ID, "");
    project = { ...project, files: { f2 } };
    project = moveFileToFolder(project, "f2", "w2");

    expect(computeGitKeepPaths(project)).toEqual([]);
  });

  it("T-DIR-06: cross-folder duplicate filenames auto-inject unique import ... as alias", () => {
    let project = makeProject();
    project = createCustomFolder(project, "WEEK 1 DIALOGUE", "w1");
    project = createCustomFolder(project, "WEEK 2 DIALOGUE", "w2");

    const f1 = parseDialogueFile({
      fileId: "f1",
      folderId: "w1",
      folderSlug: "WEEK 1 DIALOGUE",
      fileName: "Common.dialogue",
      repoPath: "Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Common.dialogue",
      baseBlobSha: null,
      rawText: "~ hub\nNarrator: From week 1.\n=> END\n",
    });

    const f2 = parseDialogueFile({
      fileId: "f2",
      folderId: "w2",
      folderSlug: "WEEK 2 DIALOGUE",
      fileName: "Common.dialogue",
      repoPath: "Resources/Dialogue Scripts/WEEK 2 DIALOGUE/Common.dialogue",
      baseBlobSha: null,
      rawText: "~ start\nNarrator: Jumping.\n=> END\n",
    });

    // Mark a portal jump to f1 in f2
    const section = f2.sections[0];
    if (section) {
      section.body.push({
        uid: "f2::start::portal::0",
        kind: "portal_jump",
        targetRaw: "Common/hub",
        targetTitle: "hub",
        targetFile: "Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Common.dialogue",
        span: {
          startLine: 2,
          endLine: 2,
          rawText: "=> END",
          dirty: true,
          indentUnit: "\t",
          lineEnding: "LF",
        },
      });
    }

    project = { ...project, files: { f1, f2 } };
    const emitted = emitDialogueFile(f2, project);
    expect(emitted).toContain('import "res://Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Common.dialogue" as ');
  });

  it("T-DIR-07: sanitizeFolderSlug strips OS-unsafe characters and trailing dots", () => {
    expect(sanitizeFolderSlug('Week 1: <Test>*?"|..')).toBe("Week 1 Test");
    expect(sanitizeFolderSlug("..hidden..")).toBe("hidden");
  });

  it("T-DIR-08: renameCustomFolder updates folder slug and child file repoPaths", () => {
    let project = makeProject();
    project = createCustomFolder(project, "WEEK 1 DIALOGUE", "w1");
    const f1 = makeFile("f1", "Day1.dialogue", "w1", "WEEK 1 DIALOGUE");
    project = { ...project, files: { f1 } };

    const renamed = renameCustomFolder(project, "w1", "WEEK 1 REVISED");
    expect(renamed.files["f1"]?.repoPath).toBe(
      "Resources/Dialogue Scripts/WEEK 1 REVISED/Day1.dialogue"
    );
  });
});
