import { describe, expect, it } from "vitest";
import * as coreBeatMutations from "@core/beat-mutations";
import * as studioBeatMutations from "@studio/whiteboard/beat-mutations";
import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  createDefaultFolder,
  deleteCustomFolder,
  deleteScriptFile,
  moveFileToFolder,
  renameCustomFolder,
  renameScriptFile,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { createEmptyFolioMap } from "@core/foliomap";
import { FOLIONOTE_FORMAT_VERSION, getNoteFilePath } from "@core/folionote";
import { addCharacter, emptyCharacterRegistry } from "@core/characters";
import { createGodotNathanHoadDriver } from "@drivers/dialects/godot-nathan-hoad";
import { applyPublishedBaseline, countEditedFiles } from "@studio/topbar/publish-baseline";
import { FolioMapHistoryEngine } from "@studio/hooks/useFolioMapHistory";
import { formatGitHubSyncError } from "@studio/utils/github-error-copy";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";

const driver = createGodotNathanHoadDriver();

function buildSampleProject(): NarrativeProjectAST {
  const raw = [
    "~ start",
    "Gab: [wave amp=25 freq=5]Hey there![/wave]",
    "Mina: Ready for the expedition?",
    "- Let's go!",
    "\tGab: Onward!",
    "\t=> next_scene",
    "- Wait a minute",
    "\t=> END",
    "",
    "~ next_scene",
    "Mina: Here we are.",
    "=> END",
    "",
  ].join("\n");

  const defaultFolder = createDefaultFolder();
  const parsed = driver.parseFile({
    fileId: "file_intro",
    folderId: DEFAULT_FOLDER_ID,
    folderSlug: "",
    fileName: "intro.dialogue",
    repoPath: "dialogue/intro.dialogue",
    baseBlobSha: "blob_intro_v1",
    rawText: raw,
  });

  const fileWithNotes: ScriptFileAST = {
    ...parsed,
    baselineText: raw,
    dirty: false,
    folioNotes: {
      version: FOLIONOTE_FORMAT_VERSION,
      scriptRef: "dialogue/intro.dialogue",
      notes: [
        {
          id: "note_1",
          x: 100,
          y: 200,
          text: "Double-check Mina's tone here",
          color: "yellow",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    },
  };

  let registry = emptyCharacterRegistry();
  const gabRes = addCharacter(registry, "Gab");
  if (gabRes.ok) registry = gabRes.registry;
  const minaRes = addCharacter(registry, "Mina");
  if (minaRes.ok) registry = minaRes.registry;

  const mapDoc = createEmptyFolioMap("Main Arc");
  mapDoc.nodes = [
    {
      id: "portal_intro",
      type: "dialogueFile",
      position: { x: 100, y: 100 },
      data: { label: "intro.dialogue", path: "dialogue/intro.dialogue" },
    },
    {
      id: "note_arc",
      type: "note",
      position: { x: 400, y: 100 },
      data: { text: "Act 1 beats" },
    },
  ];
  mapDoc.edges = [
    { id: "e1", source: "portal_intro", target: "note_arc", label: "leads" },
  ];

  return {
    projectId: "proj_hardening",
    repoSlug: "studio/game",
    branch: "main",
    baseCommitSha: "commit_base_1",
    targetDialogueDir: "dialogue",
    folders: [defaultFolder],
    files: { [fileWithNotes.fileId]: fileWithNotes },
    characterRegistry: registry,
    folioMaps: { "story.foliomap": mapDoc },
    folioMapsBaseline: {},
  };
}

describe("Phase 1 Hardening — Single Source of Truth, Sidecars, Sync Safety & Scale", () => {
  it("keeps src/core/beat-mutations.ts as the sole canonical implementation (studio module is pure re-export)", () => {
    const coreKeys = Object.keys(coreBeatMutations).sort();
    const studioKeys = Object.keys(studioBeatMutations).sort();
    expect(studioKeys).toEqual(coreKeys);

    for (const key of coreKeys) {
      expect(
        (studioBeatMutations as Record<string, unknown>)[key]
      ).toBe((coreBeatMutations as Record<string, unknown>)[key]);
    }
  });

  it("emits byte-identical .dialogue text with zero sidecar pollution (.folionote, .foliocast, .foliomap)", () => {
    const project = buildSampleProject();
    const file = project.files["file_intro"]!;
    const emitted = driver.emitNonDestructiveFile(file, project);

    expect(emitted).toBe(file.baselineText);
    expect(emitted).not.toContain("folionote");
    expect(emitted).not.toContain("foliocast");
    expect(emitted).not.toContain("foliomap");
    expect(emitted).not.toContain("Double-check Mina");
    expect(emitted).toContain("[wave amp=25 freq=5]Hey there![/wave]");
  });

  it("atomically updates .folionote scriptRef and .foliomap portals across rename, move, folder rename, and delete", () => {
    let project = buildSampleProject();

    // 1. Rename file -> updates repoPath, folioNotes.scriptRef, and story.foliomap portal node
    project = renameScriptFile(project, "file_intro", "prologue");
    expect(project.files["file_intro"]!.repoPath).toBe("dialogue/prologue.dialogue");
    expect(project.files["file_intro"]!.folioNotes?.scriptRef).toBe(
      "dialogue/prologue.dialogue"
    );
    const portalAfterRename = project.folioMaps!["story.foliomap"]!.nodes.find(
      (n) => n.id === "portal_intro"
    );
    expect(portalAfterRename).toBeDefined();
    expect((portalAfterRename!.data as { path: string; label: string }).path).toBe(
      "dialogue/prologue.dialogue"
    );
    expect((portalAfterRename!.data as { path: string; label: string }).label).toBe(
      "prologue.dialogue"
    );

    // 2. Create folder + move file -> updates .folionote & .foliomap refs
    project = createCustomFolder(project, "Act 1", "folder_act1");
    project = moveFileToFolder(project, "file_intro", "folder_act1");
    expect(project.files["file_intro"]!.repoPath).toBe(
      "dialogue/Act 1/prologue.dialogue"
    );
    expect(project.files["file_intro"]!.folioNotes?.scriptRef).toBe(
      "dialogue/Act 1/prologue.dialogue"
    );
    expect(
      (
        project.folioMaps!["story.foliomap"]!.nodes.find(
          (n) => n.id === "portal_intro"
        )!.data as { path: string }
      ).path
    ).toBe("dialogue/Act 1/prologue.dialogue");

    // 3. Rename custom folder -> updates nested script .folionote & .foliomap refs
    project = renameCustomFolder(project, "folder_act1", "Chapter 1");
    expect(project.files["file_intro"]!.repoPath).toBe(
      "dialogue/Chapter 1/prologue.dialogue"
    );
    expect(project.files["file_intro"]!.folioNotes?.scriptRef).toBe(
      "dialogue/Chapter 1/prologue.dialogue"
    );
    expect(
      (
        project.folioMaps!["story.foliomap"]!.nodes.find(
          (n) => n.id === "portal_intro"
        )!.data as { path: string }
      ).path
    ).toBe("dialogue/Chapter 1/prologue.dialogue");

    // 4. Delete custom folder (move-to-default) -> re-anchors refs to dialogue/prologue.dialogue
    const movedProject = deleteCustomFolder(
      project,
      "folder_act1",
      "move-to-default"
    );
    expect(movedProject.files["file_intro"]!.repoPath).toBe(
      "dialogue/prologue.dialogue"
    );
    expect(movedProject.files["file_intro"]!.folioNotes?.scriptRef).toBe(
      "dialogue/prologue.dialogue"
    );
    expect(
      (
        movedProject.folioMaps!["story.foliomap"]!.nodes.find(
          (n) => n.id === "portal_intro"
        )!.data as { path: string }
      ).path
    ).toBe("dialogue/prologue.dialogue");

    // 5. Delete file -> drops portal node & connected edge cleanly without crashing
    const deletedProject = deleteScriptFile(movedProject, "file_intro");
    expect(deletedProject.files["file_intro"]!.pendingDelete).toBe(true);
    expect(
      deletedProject.folioMaps!["story.foliomap"]!.nodes.some(
        (n) => n.id === "portal_intro"
      )
    ).toBe(false);
    expect(deletedProject.folioMaps!["story.foliomap"]!.edges).toHaveLength(0);
    // Unrelated note survives
    expect(
      deletedProject.folioMaps!["story.foliomap"]!.nodes.some(
        (n) => n.id === "note_arc"
      )
    ).toBe(true);

    // 6. Delete custom folder (delete-files) -> cleans up map portals for deleted scripts
    const folderDeleted = deleteCustomFolder(
      project,
      "folder_act1",
      "delete-files"
    );
    expect(folderDeleted.files["file_intro"]!.pendingDelete).toBe(true);
    expect(
      folderDeleted.folioMaps!["story.foliomap"]!.nodes.some(
        (n) => n.id === "portal_intro"
      )
    ).toBe(false);
  });

  it("rebases .folionote-only publishes cleanly in applyPublishedBaseline", () => {
    const project = buildSampleProject();
    // Script itself is untouched, only folioNotes differs from undefined baseline
    expect(countEditedFiles(project, driver)).toBe(1);

    const notePath = getNoteFilePath("dialogue/intro.dialogue");
    const rebased = applyPublishedBaseline(project, driver, {
      newCommitSha: "commit_note_push",
      committedPaths: [notePath],
      deletedPaths: [],
    });

    expect(rebased.baseCommitSha).toBe("commit_note_push");
    expect(rebased.files["file_intro"]!.folioNotesBaseline).toBeTruthy();
    expect(countEditedFiles(rebased, driver)).toBe(0);
  });

  it("isolates FolioMapHistoryEngine per map with zero cross-map leakage", () => {
    const engine = new FolioMapHistoryEngine();
    const mapA0 = createEmptyFolioMap("Map A");
    const mapA1 = {
      ...mapA0,
      nodes: [
        {
          id: "n1",
          type: "note" as const,
          position: { x: 10, y: 20 },
          data: { text: "Idea 1" },
        },
      ],
    };
    const mapB0 = createEmptyFolioMap("Map B");

    engine.record("a.foliomap", mapA0);
    expect(engine.canUndo("a.foliomap")).toBe(true);
    expect(engine.canUndo("b.foliomap")).toBe(false);

    // Undo on B is a no-op and never touches A
    expect(engine.undo("b.foliomap", mapB0)).toBeNull();
    expect(engine.canUndo("a.foliomap")).toBe(true);

    // Undo and redo on A round-trip cleanly
    const restored = engine.undo("a.foliomap", mapA1);
    expect(restored?.nodes).toHaveLength(0);
    expect(engine.canRedo("a.foliomap")).toBe(true);

    const reapplied = engine.redo("a.foliomap", restored!);
    expect(reapplied?.nodes).toHaveLength(1);
    expect((reapplied!.nodes[0]!.data as { text: string }).text).toBe("Idea 1");

    // Clear removes map stack cleanly
    engine.clear("a.foliomap");
    expect(engine.canUndo("a.foliomap")).toBe(false);
    expect(engine.canRedo("a.foliomap")).toBe(false);
  });

  it("formats expired token, non-fast-forward, offline, rate-limit, and merge-conflict errors into plain-English recovery steps", () => {
    const authErr = new Error("401 Bad credentials");
    authErr.name = "GitHubAuthExpiredError";
    const expired = formatGitHubSyncError(authErr, "push");
    expect(expired.category).toBe("auth_expired");
    expect(expired.message).toMatch(/session expired/i);
    expect(expired.message).toMatch(/Reconnect/i);

    const nonFf = formatGitHubSyncError(
      new Error("Update is not a fast forward"),
      "push"
    );
    expect(nonFf.category).toBe("non_fast_forward");
    expect(nonFf.message).toMatch(/Pull latest/i);
    expect(nonFf.message).toMatch(/nothing was overwritten/i);

    const offline = formatGitHubSyncError(
      new TypeError("Failed to fetch"),
      "push"
    );
    expect(offline.category).toBe("offline");
    expect(offline.message).toMatch(/offline/i);
    expect(offline.message).toMatch(/local drafts are safe/i);

    const rate = formatGitHubSyncError(
      new Error("429 API rate limit exceeded"),
      "pull"
    );
    expect(rate.category).toBe("rate_limit");
    expect(rate.message).toMatch(/rate limit/i);

    const conflictErr = new Error("Conflict in intro.dialogue");
    conflictErr.name = "MergeConflictError";
    const conflict = formatGitHubSyncError(conflictErr, "merge");
    expect(conflict.category).toBe("merge_conflict");
    expect(conflict.message).toMatch(/Merge conflict/i);
  });

  it("parses, lays out, and losslessly round-trips a 120+ node multi-section script quickly", () => {
    const lines: string[] = [];
    const sections = 12;
    for (let s = 0; s < sections; s += 1) {
      lines.push(`~ scene_${s}`);
      lines.push(`Gab: Opening beat for scene ${s}.`);
      lines.push(`do AudioManager.play_sfx("cue_${s}")`);
      lines.push(`Mina: Follow-up line for scene ${s}.`);
      lines.push(`- Take path A (${s})`);
      lines.push(`\tGab: Path A chosen in ${s}.`);
      lines.push(`\tdo StoryState.set_flag("a_${s}", true)`);
      lines.push(`- Take path B (${s})`);
      lines.push(`\tMina: Path B chosen in ${s}.`);
      lines.push(`if StoryState.has_key_${s}:`);
      lines.push(`\tGab: Key unlocked in ${s}!`);
      lines.push(`else:`);
      lines.push(`\tMina: Still locked in ${s}.`);
      if (s < sections - 1) {
        lines.push(`=> scene_${s + 1}`);
      } else {
        lines.push("=> END");
      }
      lines.push("");
    }
    const raw = lines.join("\n");

    const t0 = performance.now();
    const parsed = driver.parseFile({
      fileId: "file_large",
      folderId: DEFAULT_FOLDER_ID,
      folderSlug: "",
      fileName: "large_arc.dialogue",
      repoPath: "dialogue/large_arc.dialogue",
      baseBlobSha: "blob_large",
      rawText: raw,
    });
    const graph = buildCanvasGraph(parsed);
    const emitted = driver.emitNonDestructiveFile(parsed);
    const elapsedMs = performance.now() - t0;

    expect(graph.nodes.length).toBeGreaterThanOrEqual(100);
    expect(graph.edges.length).toBeGreaterThanOrEqual(80);
    expect(emitted).toBe(raw);
    expect(elapsedMs).toBeLessThan(1000);
  });
});
