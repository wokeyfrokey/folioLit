import { getNoteFilePath, serializeFolioNoteFile, withScriptRef } from "@core/folionote";
import {
  getCastFilePath,
  serializeCharacterRegistry,
} from "@core/characters";
import { serializeFolioMap } from "@core/foliomap";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { RepoFileUpsert, RepoMutation } from "@core/ports/repository-driver.port";

/**
 * The single source of truth for what a push actually changes on GitHub:
 * live drafts (upserts), soft-deleted scripts (deletes with sidecars),
 * renames (old-path cleanup incl. stale `.folionote`), and dirty
 * `.folionote` sidecar files. Pure + deterministic ordering so unit tests,
 * PublishModal, and change counts never disagree.
 */

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function existedOnRemote(file: ScriptFileAST): boolean {
  return file.baseBlobSha !== null && file.baseBlobSha !== undefined;
}

/**
 * Sidecar paths (`.dialogue.uid` / `.dialogue.import`) we can prove exist in
 * the synced repo snapshot. With no cached metadata map we fall back to the
 * standard Godot 4.7 pair — every `.dialogue` file gets a `.uid`.
 */
function knownSidecarPaths(_file: ScriptFileAST): string[] {
  const candidates = [`${_file.repoPath}.uid`, `${_file.repoPath}.import`];
  return candidates;
}

function filterKnownSidecars(
  project: NarrativeProjectAST,
  paths: string[]
): string[] {
  if (!project.metadataFiles) return paths;
  const known = new Set(Object.keys(project.metadataFiles).map(normalizePath));
  return paths.filter((p) => known.has(normalizePath(p)));
}

export interface PushMutationPlan {
  mutations: RepoMutation[];
  /** Script fileIds the push removes outright (post-push project cleanup). */
  deletedFileIds: string[];
  /** fileIds whose pending rename is resolved by this push. */
  renamedFileIds: string[];
  /** fileIds whose note sidecar is published (baseline rebasing). */
  notedFileIds: string[];
  /** True when the push creates/updates/deletes `characters.foliocast`. */
  castChanged: boolean;
  /** Repo paths of `.foliomap` files this push creates/updates/deletes. */
  mapPaths: string[];
}

export function buildWorkspacePushPlan(
  project: NarrativeProjectAST,
  drafts: Record<string, string>
): PushMutationPlan {
  const mutations: RepoMutation[] = [];
  const deletedFileIds: string[] = [];
  const renamedFileIds: string[] = [];
  const notedFileIds: string[] = [];

  const files = Object.values(project.files).sort((a, b) =>
    a.repoPath.localeCompare(b.repoPath)
  );

  for (const file of files) {
    const notePath = getNoteFilePath(file.repoPath);

    if (file.pendingDelete) {
      mutations.push({
        kind: "delete",
        repoPath: file.repoPath,
        sidecarPaths: filterKnownSidecars(project, knownSidecarPaths(file)),
      });
      // The sidecar dies with its script.
      if (file.folioNotesBaseline !== undefined || project.metadataFiles?.[notePath] !== undefined) {
        mutations.push({ kind: "delete", repoPath: notePath });
      }
      deletedFileIds.push(file.fileId);
      continue;
    }

    const upsert: RepoFileUpsert = {
      kind: "upsert",
      repoPath: file.repoPath,
      content: drafts[file.fileId] ?? "",
    };
    if (file.renamedFromPath && existedOnRemote(file)) {
      upsert.oldRepoPath = file.renamedFromPath;
      renamedFileIds.push(file.fileId);
      // The driver only moves the uid when it can prove it exists; always
      // remove the stale pre-rename note sidecar explicitly.
      const oldNotePath = getNoteFilePath(file.renamedFromPath);
      const hadRemoteNote =
        file.folioNotesBaseline !== undefined ||
        project.metadataFiles?.[oldNotePath] !== undefined;
      if (hadRemoteNote && oldNotePath !== notePath) {
        mutations.push({ kind: "delete", repoPath: oldNotePath });
      }
    }
    mutations.push(upsert);

    // .folionote sidecar: upsert when the live notes differ from the synced
    // baseline; delete when the last note was removed from a synced file.
    const hasNotes = !!file.folioNotes && file.folioNotes.notes.length > 0;
    const serialized = hasNotes
      ? serializeFolioNoteFile(
          withScriptRef(file.folioNotes!, file.repoPath)
        )
      : null;
    if (hasNotes && serialized !== file.folioNotesBaseline) {
      mutations.push({ kind: "upsert", repoPath: notePath, content: serialized! });
      notedFileIds.push(file.fileId);
    } else if (!hasNotes && file.folioNotesBaseline !== undefined) {
      mutations.push({ kind: "delete", repoPath: notePath });
      notedFileIds.push(file.fileId);
    }
  }

  // Workspace-wide cast file: upsert when it drifts from the synced baseline,
  // delete when the last character was removed from a repo that had one.
  const castPath = getCastFilePath(project.targetDialogueDir);
  const castSerialized =
    project.characterRegistry && project.characterRegistry.characters.length > 0
      ? serializeCharacterRegistry(project.characterRegistry)
      : null;
  let castChanged = false;
  if (castSerialized && castSerialized !== project.characterRegistryBaseline) {
    mutations.push({ kind: "upsert", repoPath: castPath, content: castSerialized });
    castChanged = true;
  } else if (!castSerialized && project.characterRegistryBaseline !== undefined) {
    mutations.push({ kind: "delete", repoPath: castPath });
    castChanged = true;
  }

  // Story maps (`.foliomap`): per-path upsert when live serialization drifts
  // from the synced baseline; delete when the map was removed in-app.
  const mapPaths: string[] = [];
  const liveMaps = project.folioMaps ?? {};
  const baselines = project.folioMapsBaseline ?? {};
  for (const path of new Set([...Object.keys(liveMaps), ...Object.keys(baselines)])) {
    const doc = liveMaps[path];
    const serialized = doc ? serializeFolioMap(doc) : null;
    const baseline = baselines[path];
    if (serialized !== null && serialized !== baseline) {
      mutations.push({ kind: "upsert", repoPath: path, content: serialized });
      mapPaths.push(path);
    } else if (serialized === null && baseline !== undefined) {
      mutations.push({ kind: "delete", repoPath: path });
      mapPaths.push(path);
    }
  }

  return { mutations, deletedFileIds, renamedFileIds, notedFileIds, castChanged, mapPaths };
}

/** True when any story map differs from what GitHub last saw. */
export function projectFolioMapsPending(
  project: NarrativeProjectAST
): boolean {
  const liveMaps = project.folioMaps ?? {};
  const baselines = project.folioMapsBaseline ?? {};
  for (const path of new Set([...Object.keys(liveMaps), ...Object.keys(baselines)])) {
    const doc = liveMaps[path];
    const serialized = doc ? serializeFolioMap(doc) : null;
    if (serialized !== baselines[path]) return true;
  }
  return false;
}

/** True when the cast registry differs from what GitHub last saw. */
export function projectCastPending(project: NarrativeProjectAST): boolean {
  const serialized =
    project.characterRegistry && project.characterRegistry.characters.length > 0
      ? serializeCharacterRegistry(project.characterRegistry)
      : null;
  return Boolean(
    (serialized && serialized !== project.characterRegistryBaseline) ||
      (!serialized && project.characterRegistryBaseline !== undefined)
  );
}

/**
 * Files whose publish state is "unpublished": content edits (existing rule)
 * plus renames, pending deletes, and dirty note sidecars.
 */
export function fileHasPendingRemoteChange(
  file: ScriptFileAST,
  draftText: string
): boolean {
  if (file.pendingDelete || file.renamedFromPath !== undefined) return true;
  if (file.folioNotesBaseline !== undefined && !file.folioNotes) return true;
  if (file.folioNotes) {
    const serialized = serializeFolioNoteFile(
      withScriptRef(file.folioNotes, file.repoPath)
    );
    if (serialized !== file.folioNotesBaseline) return true;
  }
  if (file.baselineText === undefined) return file.dirty;
  return draftText !== file.baselineText;
}
