import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER_ID,
  FolderValidationError,
  createDefaultFolder,
  createFolder,
  deleteCustomFolder,
  duplicateFile,
  ensureDefaultFolder,
  ensureFolderPath,
  getDirtyFolderIds,
  getFileGitStatus,
  getFolderAncestors,
  getFolderTrail,
  moveFileToFolder,
  moveFolder,
  renameCustomFolder,
  resolveFolderRepoPath,
  resolveRepoFilePath,
  type ScriptFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { emptyFolioNoteFile } from "@core/folionote";
import { serializeFolioMap, type FolioMapDocument } from "@core/foliomap";
import {
  createEmptyQuestionCanvas,
  type ThoughtFormulasDocument,
} from "@core/thought-formulas";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-parser";

const DIR = "Resources/Dialogue Scripts";

function folderBySlug(
  folders: readonly ScriptFolder[],
  slug: string
): ScriptFolder {
  const found = folders.find((f) => f.slug === slug);
  if (!found) {
    throw new Error(
      `Folder ${slug} not found in [${folders.map((f) => f.slug).join(", ")}]`
    );
  }
  return found;
}

function makeFile(
  fileId: string,
  fileName: string,
  folder: ScriptFolder,
  opts?: { baseline?: boolean; notes?: boolean }
): ScriptFileAST {
  const folderSlug = folder.isDefault ? "" : folder.slug;
  const repoPath = folderSlug
    ? `${DIR}/${folderSlug}/${fileName}`
    : `${DIR}/${fileName}`;
  const parsed = parseDialogueFile({
    fileId,
    folderId: folder.id,
    folderSlug,
    fileName,
    repoPath,
    baseBlobSha: opts?.baseline ? "blob_1" : null,
    rawText: "~ start\nNarrator: Hello.\n=> END\n",
  });
  return opts?.baseline
    ? { ...parsed, baselineText: "~ start\nNarrator: Hello.\n=> END\n" }
    : parsed;
}

function makeProject(): NarrativeProjectAST {
  return {
    projectId: "proj-folder-model",
    repoSlug: "acct/game",
    branch: "main",
    baseCommitSha: "abc123",
    targetDialogueDir: DIR,
    folders: [createDefaultFolder()],
    files: {},
  };
}

function makeFormulas(
  paths: { filePath: string; folderPath: string }
): ThoughtFormulasDocument {
  return {
    schema_version: 1,
    canonical_categories: [],
    thoughts: [],
    questions: [
      {
        question_id: "q1",
        question_name: "Q One",
        question_text: "",
        combinations: [
          {
            id: "r1",
            dialoguePath: paths.filePath,
            summary: "",
            slotA: null,
            slotB: null,
            token_delta: null,
          },
        ],
        canvas: createEmptyQuestionCanvas(),
      },
    ],
    branch_links: {
      [paths.filePath]: { next_question_id: "q1" },
      [paths.folderPath]: { next_question_id: "q1" },
    },
    export_settings: {
      dataRootDir: "Data/Thoughts",
      namespace: "FolioLit",
      emitThoughts: true,
      emitQuestions: true,
      emitQuestionReferences: true,
    },
  } as unknown as ThoughtFormulasDocument;
}

function makeMap(filePath: string, folderPath: string): FolioMapDocument {
  return {
    version: 1,
    title: "Plan",
    nodes: [
      {
        id: "file-portal",
        type: "dialogueFile",
        position: { x: 0, y: 0 },
        data: { label: "Intro.dialogue", path: filePath },
      },
      {
        id: "folder-portal",
        type: "dialogueFolder",
        position: { x: 200, y: 0 },
        data: { label: "Jas", path: folderPath },
      },
    ],
    edges: [],
  };
}

function richProject(): NarrativeProjectAST {
  let project = makeProject();
  project = createFolder(project, "Week 1 Dialogue", null);
  const week1 = folderBySlug(project.folders, "Week 1 Dialogue");
  project = createFolder(project, "Jas", week1.id);
  const jas = folderBySlug(project.folders, "Week 1 Dialogue/Jas");
  const file = makeFile("f_intro", "intro.dialogue", jas, { baseline: true });
  const filePath = file.repoPath;
  const folderPath = resolveFolderRepoPath(DIR, jas);
  const withNotes: ScriptFileAST = {
    ...file,
    folioNotes: {
      ...emptyFolioNoteFile(filePath),
      notes: [{ id: "n1", x: 1, y: 2, text: "remember" }],
    },
    folioNotesBaseline: "{}",
  };
  const map = makeMap(filePath, folderPath);
  return {
    ...project,
    files: { f_intro: withNotes },
    folioMaps: { "plan.foliomap": map },
    folioMapsBaseline: { "plan.foliomap": serializeFolioMap(map) },
    thoughtFormulas: makeFormulas({ filePath, folderPath }),
  };
}

describe("nested folder model", () => {
  it("creates a folder inside an existing nested folder (never at root)", () => {
    let project = makeProject();
    project = createFolder(project, "Week 1 Dialogue", null);
    const week1 = folderBySlug(project.folders, "Week 1 Dialogue");
    project = createFolder(project, "Jas", week1.id);

    const jas = folderBySlug(project.folders, "Week 1 Dialogue/Jas");
    expect(jas.name).toBe("Jas");
    expect(jas.parentId).toBe(week1.id);
    expect(project.folders.some((f) => f.parentId === null && f.name === "Jas")).toBe(
      false
    );
    expect(getFolderAncestors(project.folders, jas.id).map((f) => f.name)).toEqual([
      "Week 1 Dialogue",
    ]);
    expect(getFolderTrail(project.folders, jas.id).map((f) => f.name)).toEqual([
      "Week 1 Dialogue",
      "Jas",
    ]);
    expect(resolveFolderRepoPath(DIR, jas)).toBe(
      `${DIR}/Week 1 Dialogue/Jas`
    );
  });

  it("supports GitHub-style slash-path creation with missing intermediates", () => {
    const project = createFolder(
      makeProject(),
      "week_1/jas/opening",
      null
    );
    const week1 = folderBySlug(project.folders, "week_1");
    const jas = folderBySlug(project.folders, "week_1/jas");
    const opening = folderBySlug(project.folders, "week_1/jas/opening");
    expect(week1.parentId).toBeNull();
    expect(jas.parentId).toBe(week1.id);
    expect(opening.parentId).toBe(jas.id);

    // Re-running existing intermediate path reuses parents and rejects the leaf.
    expect(() => createFolder(project, "week_1/jas/opening", null)).toThrow(
      /already exists/i
    );
    const ensured = ensureFolderPath(project, "week_1/jas/new_child", null);
    expect(ensured.folder.slug).toBe("week_1/jas/new_child");
    expect(ensured.createdIds).toHaveLength(1);

    // Slash paths are also relative to the active parent context.
    const nested = createFolder(project, "act2/scene_1", jas.id);
    const scene = folderBySlug(nested.folders, "week_1/jas/act2/scene_1");
    expect(scene.parentId).toBe(
      folderBySlug(nested.folders, "week_1/jas/act2").id
    );
  });

  it("moves files and folders across depths, blocks cycles, and blocks sibling collisions", () => {
    let project = richProject();
    const week1 = folderBySlug(project.folders, "Week 1 Dialogue");
    const jas = folderBySlug(project.folders, "Week 1 Dialogue/Jas");
    project = createFolder(project, "Deep", jas.id);
    const deep = folderBySlug(project.folders, "Week 1 Dialogue/Jas/Deep");
    project = createFolder(project, "Other", week1.id);
    const other = folderBySlug(project.folders, "Week 1 Dialogue/Other");

    // Cycle guard: parent into its own descendant is rejected.
    expect(() => moveFolder(project, week1.id, deep.id)).toThrow(
      FolderValidationError
    );
    expect(() => moveFolder(project, jas.id, jas.id)).toThrow(
      /descendants|itself/i
    );

    // Move folder across depths: descendants' slugs + file paths cascade.
    const moved = moveFolder(project, jas.id, other.id);
    const movedJas = folderBySlug(moved.folders, "Week 1 Dialogue/Other/Jas");
    expect(movedJas.parentId).toBe(other.id);
    const movedFile = moved.files.f_intro!;
    expect(movedFile.repoPath).toBe(
      `${DIR}/Week 1 Dialogue/Other/Jas/intro.dialogue`
    );
    expect(movedFile.renamedFromPath).toBe(
      `${DIR}/Week 1 Dialogue/Jas/intro.dialogue`
    );
    expect(movedFile.folioNotes!.scriptRef).toBe(movedFile.repoPath);

    // Move file to root (null / Default).
    const rootMoved = moveFileToFolder(moved, "f_intro", null);
    expect(rootMoved.files.f_intro!.folderId).toBe(DEFAULT_FOLDER_ID);
    expect(rootMoved.files.f_intro!.repoPath).toBe(`${DIR}/intro.dialogue`);

    // Sibling name collision guard is case-insensitive.
    const withSibling = createFolder(project, "Topic", other.id);
    expect(() => createFolder(withSibling, "topic", other.id)).toThrow(
      /already exists/i
    );
    const withClash = createFolder(project, "Deep", week1.id);
    expect(() => moveFolder(withClash, deep.id, week1.id)).toThrow(
      /already exists/i
    );
    expect(() => moveFolder(withClash, jas.id, other.id)).not.toThrow();
  });

  it("recursively cascades rename/move/delete through notes, maps, formulas, and branch_links", () => {
    const project = richProject();
    const week1 = folderBySlug(project.folders, "Week 1 Dialogue");

    // Rename ancestor folder (with nested descendants).
    const renamed = renameCustomFolder(project, week1.id, "Week One");
    const renamedJas = folderBySlug(renamed.folders, "Week One/Jas");
    expect(renamedJas.parentId).toBe(week1.id);
    const oldFile = `${DIR}/Week 1 Dialogue/Jas/intro.dialogue`;
    const newFile = `${DIR}/Week One/Jas/intro.dialogue`;
    const newFolder = `${DIR}/Week One/Jas`;
    expect(renamed.files.f_intro!.repoPath).toBe(newFile);
    expect(renamed.files.f_intro!.folioNotes!.scriptRef).toBe(newFile);
    expect(renamed.files.f_intro!.renamedFromPath).toBe(oldFile);

    const mapDoc = renamed.folioMaps!["plan.foliomap"]!;
    const fileNode = mapDoc.nodes.find((n) => n.id === "file-portal")!;
    const folderNode = mapDoc.nodes.find((n) => n.id === "folder-portal")!;
    expect((fileNode.data as { path: string }).path).toBe(newFile);
    expect((folderNode.data as { path: string }).path).toBe(newFolder);
    expect(
      renamed.thoughtFormulas!.questions[0]!.combinations[0]!.dialoguePath
    ).toBe(newFile);
    expect(renamed.thoughtFormulas!.branch_links?.[newFile]).toEqual({
      next_question_id: "q1",
    });
    expect(renamed.thoughtFormulas!.branch_links?.[oldFile]).toBeUndefined();

    // Recursive delete-files removes nested descendants, reference portals,
    // formula rows, and branch_links keys.
    const deleted = deleteCustomFolder(renamed, week1.id, "delete-files");
    expect(deleted.folders.some((f) => f.id === week1.id)).toBe(false);
    expect(deleted.folders.some((f) => f.id === renamedJas.id)).toBe(false);
    expect(deleted.files.f_intro!.pendingDelete).toBe(true);
    expect(
      deleted.folioMaps!["plan.foliomap"]!.nodes.some(
        (n) => n.id === "file-portal" || n.id === "folder-portal"
      )
    ).toBe(false);
    expect(
      deleted.thoughtFormulas!.questions[0]!.combinations.some(
        (c) => c.dialoguePath === newFile
      )
    ).toBe(false);
    expect(deleted.thoughtFormulas!.branch_links?.[newFile]).toBeUndefined();

    // Move-to-default recursively relocates descendants and rewires refs.
    const moved = deleteCustomFolder(renamed, week1.id, "move-to-default");
    expect(moved.files.f_intro!.folderId).toBe(DEFAULT_FOLDER_ID);
    expect(moved.files.f_intro!.repoPath).toBe(`${DIR}/intro.dialogue`);
    expect(moved.files.f_intro!.folioNotes!.scriptRef).toBe(
      `${DIR}/intro.dialogue`
    );
    expect(
      moved.thoughtFormulas!.questions[0]!.combinations[0]!.dialoguePath
    ).toBe(`${DIR}/intro.dialogue`);
    expect(moved.thoughtFormulas!.branch_links?.[`${DIR}/intro.dialogue`]).toEqual(
      { next_question_id: "q1" }
    );
  });

  it("duplicates a .dialogue + .folionote with collision-safe copy names", () => {
    let project = richProject();
    project = duplicateFile(project, "f_intro");
    const firstCopyId = Object.keys(project.files).find((id) =>
      id.startsWith("f_intro_copy")
    )!;
    const firstCopy = project.files[firstCopyId]!;
    expect(firstCopy.fileName).toBe("intro_copy.dialogue");
    expect(firstCopy.repoPath).toBe(
      `${DIR}/Week 1 Dialogue/Jas/intro_copy.dialogue`
    );
    expect(firstCopy.baseBlobSha).toBeNull();
    expect(firstCopy.baselineText).toBe("");
    expect(firstCopy.folioNotes!.scriptRef).toBe(firstCopy.repoPath);
    expect(firstCopy.folioNotes!.notes).toHaveLength(1);

    project = duplicateFile(project, "f_intro");
    const secondCopy = Object.values(project.files).find(
      (f) => f.fileName === "intro_copy_2.dialogue"
    )!;
    expect(secondCopy).toBeTruthy();
    expect(secondCopy.repoPath).toBe(
      `${DIR}/Week 1 Dialogue/Jas/intro_copy_2.dialogue`
    );
  });

  it("computes git status badges and rolls dirty descendants up to ancestor folders", () => {
    const project = richProject();
    const week1 = folderBySlug(project.folders, "Week 1 Dialogue");
    const jas = folderBySlug(project.folders, "Week 1 Dialogue/Jas");
    const synced = project.files.f_intro!;
    expect(getFileGitStatus(synced, false)).toBeNull();
    expect(getFileGitStatus(synced, true)).toBe("M");
    expect(
      getFileGitStatus(
        { ...synced, repoPath: `${DIR}/new.dialogue`, renamedFromPath: synced.repoPath },
        true
      )
    ).toBe("R");
    expect(
      getFileGitStatus(
        { ...synced, baseBlobSha: null, baselineText: "" },
        true
      )
    ).toBe("A");

    const dirty = getDirtyFolderIds(
      ensureDefaultFolder(project.folders),
      project.files,
      new Set(["f_intro"])
    );
    expect(dirty.has(jas.id)).toBe(true);
    expect(dirty.has(week1.id)).toBe(true);
    expect(dirty.has(DEFAULT_FOLDER_ID)).toBe(false);
  });

  it("resolves script repo paths through nested folder chains", () => {
    const project = richProject();
    const file = project.files.f_intro!;
    expect(resolveRepoFilePath(project, file)).toBe(
      `${DIR}/Week 1 Dialogue/Jas/intro.dialogue`
    );
  });
});
