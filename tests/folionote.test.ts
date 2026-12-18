import { describe, expect, it } from "vitest";
import {
  emptyFolioNoteFile,
  getNoteFilePath,
  getScriptPathFromNote,
  parseFolioNoteFile,
  serializeFolioNoteFile,
  withScriptRef,
} from "@core/folionote";
import { buildWorkspacePushPlan } from "@studio/utils/push-mutations";
import { renameScriptFile, deleteScriptFile } from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { createDefaultFolder } from "@core/ast/folder-model";

const DIR = "Resources/Dialogue Scripts";
const PATH = `${DIR}/Intro.dialogue`;

describe("getNoteFilePath", () => {
  it("swaps the .dialogue extension for .folionote in the same folder", () => {
    expect(getNoteFilePath(PATH)).toBe(`${DIR}/Intro.folionote`);
    expect(getNoteFilePath("a/b/lower.dialogue")).toBe("a/b/lower.folionote");
    expect(getNoteFilePath("a/b/x.DIALOGUE")).toBe("a/b/x.folionote");
  });

  it("appends for non-dialogue paths instead of corrupting them", () => {
    expect(getNoteFilePath("notes/todo")).toBe("notes/todo.folionote");
  });

  it("normalises Windows separators", () => {
    expect(getNoteFilePath("Resources\\Intro.dialogue")).toBe(
      "Resources/Intro.folionote"
    );
  });

  it("round-trips back to the script path", () => {
    expect(getScriptPathFromNote(getNoteFilePath(PATH))).toBe(PATH);
    expect(getScriptPathFromNote(PATH)).toBeNull();
  });
});

describe("serialize / parse round-trip", () => {
  const file = {
    version: 1,
    scriptRef: PATH,
    notes: [
      { id: "n1", x: 12.4, y: -30, text: "Watch the foreshadow here", color: "pink", updatedAt: "2026-12-01T10:00:00.000Z" },
      { id: "n2", x: 0, y: 0, text: 'Quotes "and" newlines\nstay intact' },
    ],
  };

  it("survives a JSON round-trip with every field intact", () => {
    const parsed = parseFolioNoteFile(serializeFolioNoteFile(file), PATH);
    expect(parsed).toEqual({
      version: 1,
      scriptRef: PATH,
      notes: [
        { id: "n1", x: 12.4, y: -30, text: "Watch the foreshadow here", color: "pink", updatedAt: "2026-12-01T10:00:00.000Z" },
        { id: "n2", x: 0, y: 0, text: 'Quotes "and" newlines\nstay intact' },
      ],
    });
  });

  it("is deterministic: same input → byte-identical output (no Git churn)", () => {
    const a = serializeFolioNoteFile(parseFolioNoteFile(serializeFolioNoteFile(file), PATH));
    const b = serializeFolioNoteFile(parseFolioNoteFile(serializeFolioNoteFile(file), PATH));
    expect(a).toBe(b);
  });

  it("pretty-prints with 2-space indent and trailing newline", () => {
    const raw = serializeFolioNoteFile(emptyFolioNoteFile(PATH));
    expect(raw).toContain('\n  "notes": []');
    expect(raw.endsWith("\n")).toBe(true);
  });
});

describe("parseFolioNoteFile (corrupt-safe)", () => {
  it("falls back to an empty file for missing or garbage input", () => {
    for (const raw of [null, undefined, "", "   ", "{oops", "[1,2]", '"str"', "42"]) {
      expect(parseFolioNoteFile(raw as string | null | undefined, PATH)).toEqual({
        version: 1,
        scriptRef: PATH,
        notes: [],
      });
    }
  });

  it("keeps valid notes and skips malformed siblings", () => {
    const raw = JSON.stringify({
      version: 1,
      scriptRef: PATH,
      notes: [
        { id: "ok1", x: 1, y: 2, text: "fine" },
        { id: 99, x: 1, y: 2, text: "bad id" },
        { id: "ok2", x: "NaN", y: null, text: "coerced pos" },
        null,
        "nope",
      ],
    });
    const parsed = parseFolioNoteFile(raw, PATH);
    expect(parsed.notes).toEqual([
      { id: "ok1", x: 1, y: 2, text: "fine" },
      { id: "ok2", x: 0, y: 0, text: "coerced pos" },
    ]);
  });

  it("repairs a missing or blank scriptRef with the fallback", () => {
    expect(
      parseFolioNoteFile(JSON.stringify({ notes: [] }), PATH).scriptRef
    ).toBe(PATH);
    expect(
      parseFolioNoteFile(JSON.stringify({ scriptRef: "", notes: [] }), PATH).scriptRef
    ).toBe(PATH);
  });
});

describe("rename / delete lifecycle sync (push plan)", () => {
  function projectWithNotes(): NarrativeProjectAST {
    const parsed = {
      fileId: PATH,
      folderId: "__default__",
      fileName: "Intro.dialogue",
      repoPath: PATH,
      baseBlobSha: "blob_1",
      baselineText: "~ start\n=> END\n",
      dirty: false,
      sections: [],
      rootBeats: [],
      byUid: {},
      lineEnding: "LF",
      indentStyle: "space",
      indentSize: 4,
    } as unknown as ScriptFileAST;
    return {
      projectId: "p",
      repoSlug: "a/b",
      branch: "main",
      baseCommitSha: null,
      targetDialogueDir: DIR,
      folders: [createDefaultFolder()],
      files: {
        [PATH]: {
          ...parsed,
          folioNotes: {
            version: 1,
            scriptRef: PATH,
            notes: [{ id: "n1", x: 5, y: 5, text: "hello" }],
          },
          folioNotesBaseline: serializeFolioNoteFile({
            version: 1,
            scriptRef: PATH,
            notes: [{ id: "n1", x: 5, y: 5, text: "hello" }],
          }),
        },
      },
    };
  }

  it("rename keeps the note payload and re-points scriptRef via withScriptRef", () => {
    const project = projectWithNotes();
    const renamed = renameScriptFile(project, PATH, "Prologue");
    const file = renamed.files[PATH]!;
    expect(file.renamedFromPath).toBe(PATH);
    // Re-pointing the sidecar is what the push builder does at emit time.
    expect(withScriptRef(file.folioNotes!, file.repoPath).scriptRef).toBe(
      `${DIR}/Prologue.dialogue`
    );
    expect(getNoteFilePath(file.repoPath)).toBe(`${DIR}/Prologue.folionote`);
  });

  it("renaming publishes an upsert at the new sidecar path + deletes the old one", () => {
    const renamed = renameScriptFile(projectWithNotes(), PATH, "Prologue");
    const plan = buildWorkspacePushPlan(renamed, {
      [`${DIR}/Prologue.dialogue`]: "~ start\n=> END\n",
    });
    const kinds = plan.mutations.map((m) => `${m.kind}:${m.repoPath}`);
    expect(kinds).toContain(`upsert:${DIR}/Prologue.folionote`);
    expect(kinds).toContain(`delete:${DIR}/Intro.folionote`);
  });

  it("deleting a script deletes its sidecar in the same push", () => {
    const project = projectWithNotes();
    const after = deleteScriptFile(project, PATH);
    const plan = buildWorkspacePushPlan(after, {});
    const kinds = plan.mutations.map((m) => `${m.kind}:${m.repoPath}`);
    expect(kinds).toContain(`delete:${PATH}`);
    expect(kinds).toContain(`delete:${DIR}/Intro.folionote`);
  });

  it("editing note text dirty-tracks: only changed notes produce an upsert", () => {
    const project = projectWithNotes();
    const file = project.files[PATH]!;
    const edited: NarrativeProjectAST = {
      ...project,
      files: {
        ...project.files,
        [PATH]: {
          ...file,
          folioNotes: { ...file.folioNotes!, notes: [{ id: "n1", x: 9, y: 9, text: "moved" }] },
        },
      },
    };
    const plan = buildWorkspacePushPlan(edited, { [PATH]: "~ start\n=> END\n" });
    const noteUpserts = plan.mutations.filter(
      (m) => m.kind === "upsert" && m.repoPath.endsWith(".folionote")
    );
    expect(noteUpserts).toHaveLength(1);
    expect((noteUpserts[0] as { content: string }).content).toContain('"x": 9');
  });

  it("removing the last note pushes a sidecar delete", () => {
    const project = projectWithNotes();
    const file = project.files[PATH]!;
    const emptied: NarrativeProjectAST = {
      ...project,
      files: {
        ...project.files,
        [PATH]: { ...file, folioNotes: emptyFolioNoteFile(PATH) },
      },
    };
    const plan = buildWorkspacePushPlan(emptied, { [PATH]: "~ start\n=> END\n" });
    expect(
      plan.mutations.some(
        (m) => m.kind === "delete" && m.repoPath === `${DIR}/Intro.folionote`
      )
    ).toBe(true);
  });
});
