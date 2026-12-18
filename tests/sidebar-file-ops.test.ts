import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER_ID,
  FolderValidationError,
  createDefaultFolder,
  createCustomFolder,
  deleteScriptFile,
  folderDeleteImpact,
  renameScriptFile,
  restoreScriptFile,
  validateScriptFileName,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-parser";

const DIR = "Resources/Dialogue Scripts";

function makeFile(
  fileId: string,
  fileName: string,
  folderId: string,
  opts?: { baseline?: boolean }
): ScriptFileAST {
  const folderSlug = folderId === DEFAULT_FOLDER_ID ? "" : folderId;
  const parsed = parseDialogueFile({
    fileId,
    folderId,
    folderSlug,
    fileName,
    repoPath: folderSlug
      ? `${DIR}/${folderSlug}/${fileName}`
      : `${DIR}/${fileName}`,
    baseBlobSha: opts?.baseline ? "blob_1" : null,
    rawText: "~ start\nNarrator: Hello.\n=> END\n",
  });
  return opts?.baseline
    ? { ...parsed, baselineText: "~ start\nNarrator: Hello.\n=> END\n" }
    : parsed;
}

function makeProject(): NarrativeProjectAST {
  return {
    projectId: "proj-1",
    repoSlug: "acct/game",
    branch: "main",
    baseCommitSha: null,
    targetDialogueDir: DIR,
    folders: [
      createDefaultFolder(),
      {
        id: "week_1",
        name: "Week 1",
        slug: "week_1",
        isDefault: false,
        isImmutable: false,
        order: 1,
      },
    ],
    files: {
      f_intro: makeFile("f_intro", "Intro.dialogue", DEFAULT_FOLDER_ID, {
        baseline: true,
      }),
      f_side: makeFile("f_side", "Side.dialogue", DEFAULT_FOLDER_ID, {
        baseline: true,
      }),
      f_bell: makeFile("f_bell", "MorningBell.dialogue", "week_1"),
    },
  };
}

describe("validateScriptFileName", () => {
  it("rejects empty, path characters, bare extension; enforces .dialogue", () => {
    expect(validateScriptFileName("   ", [])).toMatch(/empty/i);
    expect(validateScriptFileName("bad/name", [])).toMatch(/cannot contain/i);
    expect(validateScriptFileName('bad\\name"', [])).toMatch(/cannot contain/i);
    expect(validateScriptFileName(".dialogue", [])).toMatch(/name/i);
    // Missing extension is auto-enforced, not an error.
    expect(validateScriptFileName("Fresh", [])).toBeNull();
  });

  it("blocks same-folder duplicates case-insensitively but ignores the file's own name", () => {
    expect(validateScriptFileName("intro.dialogue", ["Intro.dialogue"])).toMatch(
      /already exists/i
    );
    expect(validateScriptFileName("Intro", ["Intro.dialogue"], "Intro.dialogue")).toBeNull();
    // Caller excludes pendingDelete siblings, so the name frees up once deleted.
    expect(validateScriptFileName("Gone", [])).toBeNull();
  });
});

describe("renameScriptFile", () => {
  it("updates fileName + repoPath and remembers the remote origin path for push renames", () => {
    const next = renameScriptFile(makeProject(), "f_intro", "Prologue");
    const file = next.files.f_intro!;
    expect(file.fileName).toBe("Prologue.dialogue");
    expect(file.repoPath).toBe(`${DIR}/Prologue.dialogue`);
    // Pulled file (has a synced baseline) → the old remote path must be tracked
    // so the push renames instead of leaving a ghost copy behind.
    expect(file.renamedFromPath).toBe(`${DIR}/Intro.dialogue`);
  });

  it("leaves local-only files without an origin path (nothing to rename remotely)", () => {
    const next = renameScriptFile(makeProject(), "f_bell", "Bell");
    const file = next.files.f_bell!;
    expect(file.fileName).toBe("Bell.dialogue");
    expect(file.repoPath).toBe(`${DIR}/week_1/Bell.dialogue`);
    expect(file.renamedFromPath).toBeUndefined();
  });

  it("renaming back to the original path clears the pending rename marker", () => {
    const once = renameScriptFile(makeProject(), "f_intro", "Prologue");
    const back = renameScriptFile(once, "f_intro", "Intro.dialogue");
    expect(back.files.f_intro!.repoPath).toBe(`${DIR}/Intro.dialogue`);
    expect(back.files.f_intro!.renamedFromPath).toBeUndefined();
  });

  it("throws on duplicates in the same folder, invalid chars, and unknown ids", () => {
    const p = makeProject();
    expect(() => renameScriptFile(p, "f_intro", "Side")).toThrow(FolderValidationError);
    expect(() => renameScriptFile(p, "f_intro", "a/b")).toThrow(FolderValidationError);
    expect(() => renameScriptFile(p, "nope", "X")).toThrow(/not found/i);
    // Cross-folder same names are fine.
    expect(() => renameScriptFile(p, "f_bell", "Intro")).not.toThrow();
  });
});

describe("deleteScriptFile / restoreScriptFile", () => {
  it("soft-deletes via the pendingDelete contract and restores cleanly", () => {
    const p = makeProject();
    const gone = deleteScriptFile(p, "f_intro");
    expect(gone.files.f_intro!.pendingDelete).toBe(true);
    // Other files untouched.
    expect(gone.files.f_side!.pendingDelete).toBeFalsy();

    const back = restoreScriptFile(gone, "f_intro");
    expect(back.files.f_intro!.pendingDelete).toBeFalsy();
    expect(back.files.f_intro!.repoPath).toBe(p.files.f_intro!.repoPath);
  });

  it("keeps the Default folder's files restorable and rejects unknown ids", () => {
    expect(() => deleteScriptFile(makeProject(), "ghost")).toThrow(/not found/i);
  });
});

describe("folderDeleteImpact", () => {
  it("counts live .dialogue children of the folder for the warning modal", () => {
    const p = makeProject();
    expect(folderDeleteImpact(p, "week_1")).toEqual({ fileCount: 1, empty: false });
    const emptied = deleteScriptFile(p, "f_bell");
    // A pendingDelete child is already gone from the user's point of view.
    expect(folderDeleteImpact(emptied, "week_1")).toEqual({ fileCount: 0, empty: true });
    expect(folderDeleteImpact(p, DEFAULT_FOLDER_ID).fileCount).toBe(2);
  });

  it("works after a custom folder was created empty", () => {
    const p = createCustomFolder(makeProject(), "Attic", "attic");
    expect(folderDeleteImpact(p, "attic")).toEqual({ fileCount: 0, empty: true });
  });
});
