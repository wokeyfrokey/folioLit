/**
 * Post-v3.2.2 deep-hunt regressions: locally created file revert/discard,
 * cross-consumer rename/move cascades, shared delete-impact summaries, and
 * sidecar-only `branch_links`/safe `.tres` pruning invariants.
 */
import { describe, expect, it } from "vitest";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ThoughtFormulasDocument } from "@core/thought-formulas";
import {
  DEFAULT_FOLDER_ID,
  isLocallyCreatedScript,
  moveFileToFolder,
  renameCustomFolder,
  renameScriptFile,
} from "@core/ast/folder-model";
import { emptyFolioNoteFile } from "@core/folionote";
import { serializeFolioMap, type FolioMapDocument } from "@core/foliomap";
import { revertWorkspaceToBaseline } from "@core/workspace-draft";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import {
  getFileDeletionImpact,
  getFolderDeletionImpact,
} from "@studio/utils/deletion-impact";
import { createEmptyQuestionCanvas } from "@core/thought-formulas";

const DIR = "Dialogue";

function makeFile(
  id: string,
  fileName: string,
  folderId: string = DEFAULT_FOLDER_ID,
  extra: Record<string, unknown> = {}
): ScriptFileAST {
  const folderSlug = folderId === DEFAULT_FOLDER_ID ? "" : "Week1";
  // (folderId intentionally accepts any folder id string)
  const repoPath = `${DIR}/${folderSlug ? `${folderSlug}/` : ""}${fileName}`;
  return {
    fileId: id,
    folderId,
    fileName,
    repoPath,
    baseBlobSha: `blob-${id}`,
    sections: [],
    baselineText: `text:${id}`,
    ...extra,
  } as unknown as ScriptFileAST;
}

const fakeDialect = {
  parseFile: (input: {
    fileId: string;
    folderId: string;
    folderSlug: string;
    fileName: string;
    repoPath: string;
    baseBlobSha?: string;
    rawText: string;
  }) => ({
    fileId: input.fileId,
    folderId: input.folderId,
    fileName: input.fileName,
    repoPath: input.repoPath,
    baseBlobSha: input.baseBlobSha,
    sections: [{ title: `reparsed:${input.rawText}` }],
    baselineText: input.rawText,
  }),
} as unknown as DialectDriver;

function makeProject(overrides: Record<string, unknown> = {}): NarrativeProjectAST {
  const intro = makeFile("f_intro", "Intro.dialogue", DEFAULT_FOLDER_ID, {
    folioNotes: {
      ...emptyFolioNoteFile(`${DIR}/Intro.dialogue`),
      notes: [{ id: "n1", text: "remember" }],
    },
    folioNotesBaseline: "{}",
  });
  const bell = makeFile("f_bell", "Bell.dialogue", "week1");
  return {
    projectId: "p1",
    repoSlug: "acme/story",
    branch: "main",
    baseCommitSha: "abc123",
    targetDialogueDir: DIR,
    folders: [
      {
        id: DEFAULT_FOLDER_ID,
        name: "Default",
        slug: "",
        isDefault: true,
        isImmutable: true,
        order: 0,
      },
      {
        id: "week1",
        name: "Week1",
        slug: "Week1",
        isDefault: false,
        isImmutable: false,
        order: 1,
      },
    ],
    files: {
      f_intro: intro,
      f_bell: bell,
    },
    ...overrides,
  } as unknown as NarrativeProjectAST;
}

function makeFormulas(): ThoughtFormulasDocument {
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
            dialoguePath: `${DIR}/Intro.dialogue`,
            summary: "",
            slotA: null,
            slotB: null,
            token_delta: null,
          },
          {
            id: "r2",
            dialoguePath: `${DIR}/Week1/Bell.dialogue`,
            summary: "",
            slotA: null,
            slotB: null,
            token_delta: null,
          },
        ],
        canvas: createEmptyQuestionCanvas(),
      },
      {
        question_id: "q2",
        question_name: "Q Two",
        question_text: "",
        combinations: [
          {
            id: "r3",
            dialoguePath: `${DIR}/Intro.dialogue`,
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
      [`${DIR}/Intro.dialogue`]: { next_question_id: "q2" },
      [`${DIR}/Week1/Bell.dialogue`]: { next_question_id: "q1" },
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

describe("post-v3.2.2 deep hunt regressions", () => {
  it("treats only local `baselineText: ''` scripts without a blob as locally created", () => {
    expect(
      isLocallyCreatedScript({ baseBlobSha: null, baselineText: "" })
    ).toBe(true);
    expect(
      isLocallyCreatedScript({ baseBlobSha: null, baselineText: "~ start" })
    ).toBe(false);
    // Pulled genuinely-empty remote file is not locally created.
    expect(
      isLocallyCreatedScript({ baseBlobSha: "sha", baselineText: "" })
    ).toBe(false);
    expect(
      isLocallyCreatedScript({
        baseBlobSha: undefined as unknown as null,
        baselineText: "x",
      })
    ).toBe(false);
  });

  it("discard-all drops a newly created baseline-'' file but keeps a synced empty file", () => {
    const syncedEmpty = makeFile("f_empty", "Empty.dialogue", DEFAULT_FOLDER_ID, {
      baseBlobSha: "blob-empty",
      baselineText: "",
    });
    const created = makeFile("f_new", "Fresh.dialogue", DEFAULT_FOLDER_ID, {
      baseBlobSha: null,
      baselineText: "",
      sections: [{ title: "local work" }],
    });
    const project = makeProject({
      files: { ...makeProject().files, f_empty: syncedEmpty, f_new: created },
    });
    const reverted = revertWorkspaceToBaseline(project, fakeDialect);
    expect(reverted.files.f_new).toBeUndefined();
    expect(reverted.files.f_empty).toBeDefined();
    expect(reverted.files.f_empty!.baselineText).toBe("");
  });

  it("rename file / move file / rename folder cascade notes, maps, formulas and branch_links", () => {
    const map: FolioMapDocument = {
      version: 1,
      title: "Plan",
      nodes: [
        {
          id: "portal",
          type: "dialogueFile",
          position: { x: 0, y: 0 },
          data: {
            label: "Intro.dialogue",
            path: `${DIR}/Intro.dialogue`,
          },
        },
        {
          id: "folderPortal",
          type: "dialogueFolder",
          position: { x: 200, y: 0 },
          data: { label: "Week1", path: `${DIR}/Week1` },
        },
        {
          id: "beat",
          type: "questionBeat",
          position: { x: 400, y: 0 },
          data: { questionId: "q1", collapsed: false },
        },
      ],
      edges: [],
    };
    const project = makeProject({
      folioMaps: { "plan.foliomap": map },
      folioMapsBaseline: { "plan.foliomap": serializeFolioMap(map) },
      thoughtFormulas: makeFormulas(),
    });

    // 1. Rename file → every consumer updates.
    const renamed = renameScriptFile(project, "f_intro", "Prologue");
    const newPath = `${DIR}/Prologue.dialogue`;
    expect(renamed.files.f_intro!.repoPath).toBe(newPath);
    expect(renamed.files.f_intro!.folioNotes!.scriptRef).toBe(newPath);
    const renamedMapNode = renamed.folioMaps!["plan.foliomap"]!.nodes.find(
      (n) => n.id === "portal"
    )!;
    expect((renamedMapNode.data as { path: string }).path).toBe(newPath);
    expect(
      renamed.thoughtFormulas!.questions[0]!.combinations[0]!.dialoguePath
    ).toBe(newPath);
    expect(
      renamed.thoughtFormulas!.questions[1]!.combinations[0]!.dialoguePath
    ).toBe(newPath);
    expect(renamed.thoughtFormulas!.branch_links?.[newPath]).toEqual({
      next_question_id: "q2",
    });
    expect(renamed.thoughtFormulas!.branch_links?.[`${DIR}/Intro.dialogue`]).toBeUndefined();

    // 2. Move file into Week1 → same cascade to the folder path.
    const moved = moveFileToFolder(project, "f_intro", "week1");
    const movedPath = `${DIR}/Week1/Intro.dialogue`;
    expect(moved.files.f_intro!.folderId).toBe("week1");
    expect(moved.files.f_intro!.repoPath).toBe(movedPath);
    expect(moved.files.f_intro!.folioNotes!.scriptRef).toBe(movedPath);
    const movedNode = moved.folioMaps!["plan.foliomap"]!.nodes.find(
      (n) => n.id === "portal"
    )!;
    expect((movedNode.data as { path: string }).path).toBe(movedPath);
    expect(
      moved.thoughtFormulas!.questions[0]!.combinations[0]!.dialoguePath
    ).toBe(movedPath);
    expect(moved.thoughtFormulas!.branch_links?.[movedPath]).toEqual({
      next_question_id: "q2",
    });

    // 3. Rename folder containing Bell → child path, map folder+file portal,
    //    formula rows and branch_links all cascade.
    const folderRenamed = renameCustomFolder(project, "week1", "Week One");
    const oldBell = `${DIR}/Week1/Bell.dialogue`;
    const newBell = `${DIR}/Week One/Bell.dialogue`;
    expect(folderRenamed.files.f_bell!.repoPath).toBe(newBell);
    expect(folderRenamed.thoughtFormulas!.questions[0]!.combinations[1]!.dialoguePath).toBe(
      newBell
    );
    expect(folderRenamed.thoughtFormulas!.branch_links?.[newBell]).toEqual({
      next_question_id: "q1",
    });
    expect(folderRenamed.thoughtFormulas!.branch_links?.[oldBell]).toBeUndefined();
    const folderNode = folderRenamed.folioMaps!["plan.foliomap"]!.nodes.find(
      (n) => n.id === "folderPortal"
    )!;
    expect((folderNode.data as { path: string }).path).toBe(
      `${DIR}/Week One`
    );
  });

  it("delete-impact summary lists notes, Story Map portals, combo rows and branch_links", () => {
    const pendingNotes = makeFile("f_gone", "Gone.dialogue", "week1", {
      pendingDelete: true,
      folioNotes: {
        ...emptyFolioNoteFile(`${DIR}/Week1/Gone.dialogue`),
        notes: [{ id: "n2", text: "old" }],
      },
    });
    const intro = makeFile("f_intro", "Intro.dialogue", DEFAULT_FOLDER_ID, {
      folioNotes: {
        ...emptyFolioNoteFile(`${DIR}/Intro.dialogue`),
        notes: [{ id: "n1", text: "one" }, { id: "n2", text: "two" }],
      },
      folioNotesBaseline: "{}",
    });
    const bell = makeFile("f_bell", "Bell.dialogue", "week1");
    const map: FolioMapDocument = {
      version: 1,
      title: "Act Map",
      nodes: [
        {
          id: "p1",
          type: "dialogueFile",
          position: { x: 0, y: 0 },
          data: { label: "Intro.dialogue", path: `${DIR}/Intro.dialogue` },
        },
        {
          id: "f1",
          type: "dialogueFolder",
          position: { x: 0, y: 80 },
          data: { label: "Week1", path: `${DIR}/Week1` },
        },
      ],
      edges: [],
    };
    const project = makeProject({
      files: { f_intro: intro, f_bell: bell, f_gone: pendingNotes },
      folioMaps: { "act.foliomap": map },
      thoughtFormulas: makeFormulas(),
    });

    const fileImpact = getFileDeletionImpact(project, {
      repoPath: `${DIR}/Intro.dialogue`,
    });
    expect(fileImpact.fileCount).toBe(1);
    expect(fileImpact.noteCount).toBe(2);
    expect(fileImpact.hasNoteSidecar).toBe(true);
    expect(fileImpact.mapRefs.map((m) => m.title)).toEqual(["Act Map"]);
    expect(fileImpact.formulaRefs).toEqual([
      { question_id: "q1", question_name: "Q One", count: 1 },
      { question_id: "q2", question_name: "Q Two", count: 1 },
    ]);
    expect(fileImpact.branchLinkPaths).toEqual([`${DIR}/Intro.dialogue`]);

    const folderImpact = getFolderDeletionImpact(project, "week1");
    expect(folderImpact.fileCount).toBe(1); // pendingDelete excluded
    expect(folderImpact.noteCount).toBe(0);
    expect(folderImpact.hasNoteSidecar).toBe(false);
    expect(folderImpact.mapRefs.map((m) => m.title)).toEqual(["Act Map"]);
    expect(folderImpact.formulaRefs).toEqual([
      { question_id: "q1", question_name: "Q One", count: 1 },
    ]);
    expect(folderImpact.branchLinkPaths).toEqual([`${DIR}/Week1/Bell.dialogue`]);
  });
});
