import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import type { PushBatchResult } from "@core/ports/repository-driver.port";
import { DEFAULT_FOLDER_ID } from "@core/ast/folder-model";
import {
  getNoteFilePath,
  serializeFolioNoteFile,
  withScriptRef,
} from "@core/folionote";
import { getCastFilePath, serializeCharacterRegistry } from "@core/characters";
import { getLineTagsFilePath, serializeLineTags } from "@core/line-tags";
import { serializeFolioMap } from "@core/foliomap";
import {
  DEFAULT_FORMULA_EXPORT_SETTINGS,
  THOUGHT_FORMULAS_PATH,
  serializeThoughtFormulas,
  type ExistingTresMetadata,
} from "@core/thought-formulas";
import { fileHasPendingRemoteChange } from "../utils/push-mutations";

/**
 * Draft/baseline bookkeeping that keeps the local `.dialogue` view live while
 * GitHub stays an explicit, opt-in commit action.
 */

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/** Folder slug a repoPath lives in (relative to the dialogue root). */
function folderSlugFor(file: ScriptFileAST, project: NarrativeProjectAST): string {
  const folder = project.folders.find((entry) => entry.id === file.folderId);
  return folder && !folder.isDefault ? folder.slug : "";
}

/**
 * Number of files whose live state differs from what GitHub last saw —
 * content edits, sidebar renames, pending deletions, and `.folionote`
 * sidecar changes. This drives the `↑ Publish to GitHub (N)` badge.
 */
export function countEditedFiles(
  project: NarrativeProjectAST,
  dialect: DialectDriver
): number {
  return Object.values(project.files).filter((file) =>
    fileHasPendingRemoteChange(file, dialect.emitNonDestructiveFile(file, project))
  ).length;
}

/** Live draft text of every file, keyed by fileId (never leaves the machine). */
export function collectDraftTexts(
  project: NarrativeProjectAST,
  dialect: DialectDriver
): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const [fileId, file] of Object.entries(project.files)) {
    drafts[fileId] = dialect.emitNonDestructiveFile(file, project);
  }
  return drafts;
}

/**
 * Rebases the workspace onto the commit that was just published: the committed
 * text becomes the new verbatim baseline (spans re-anchored, dirty flags
 * cleared) and `baseCommitSha` advances, so the writer keeps editing the latest
 * commit instead of the pre-publish revision. Scripts whose deletion shipped are
 * dropped from the project, renames resolve (the re-parse drops
 * `renamedFromPath`), and `.folionote` baselines re-sync to GitHub's new state.
 */
export function applyPublishedBaseline(
  project: NarrativeProjectAST,
  dialect: DialectDriver,
  result: Pick<PushBatchResult, "newCommitSha" | "committedPaths"> & {
    deletedPaths?: string[];
  }
): NarrativeProjectAST {
  const committed = new Set(result.committedPaths.map(normalizePath));
  const deleted = new Set((result.deletedPaths ?? []).map(normalizePath));
  const drafts = collectDraftTexts(project, dialect);
  const files: Record<string, ScriptFileAST> = {};

  for (const [fileId, file] of Object.entries(project.files)) {
    const path = normalizePath(file.repoPath);
    const notePath = normalizePath(getNoteFilePath(file.repoPath));

    // A pushed soft-delete leaves the workspace for good.
    if (file.pendingDelete && deleted.has(path)) {
      continue;
    }
    if (
      committed.size > 0 &&
      !committed.has(path) &&
      !deleted.has(path) &&
      !committed.has(notePath) &&
      !deleted.has(notePath)
    ) {
      files[fileId] = file;
      continue;
    }
    const text = drafts[fileId] ?? "";
    const reparsed = dialect.parseFile({
      fileId,
      folderId: file.folderId || DEFAULT_FOLDER_ID,
      folderSlug: folderSlugFor(file, project),
      fileName: file.fileName,
      repoPath: file.repoPath,
      baseBlobSha: file.baseBlobSha,
      rawText: text,
    });
    const publishedNotes =
      file.folioNotes && file.folioNotes.notes.length > 0
        ? withScriptRef(file.folioNotes, file.repoPath)
        : undefined;
    files[fileId] = {
      ...reparsed,
      baselineText: text,
      baseBlobSha: file.baseBlobSha,
      dirty: false,
      ...(publishedNotes
        ? {
            folioNotes: publishedNotes,
            folioNotesBaseline: serializeFolioNoteFile(publishedNotes),
          }
        : {}),
      ...(deleted.has(notePath) ? { folioNotesBaseline: undefined } : {}),
    };
  }

  return {
    ...project,
    baseCommitSha: result.newCommitSha || project.baseCommitSha,
    files,
    ...rebasePublishedCast(project, committed, deleted),
    ...rebasePublishedLineTags(project, committed, deleted),
    ...rebasePublishedMaps(project, committed, deleted),
    ...rebasePublishedFormulas(project, committed, deleted),
  };
}

function rebasePublishedFormulas(
  project: NarrativeProjectAST,
  committed: Set<string>,
  deleted: Set<string>
): {
  thoughtFormulasBaseline?: string;
  existingTresMeta?: NarrativeProjectAST["existingTresMeta"];
} {
  const out: {
    thoughtFormulasBaseline?: string;
    existingTresMeta?: NarrativeProjectAST["existingTresMeta"];
  } = {};
  const formulaPath = normalizePath(THOUGHT_FORMULAS_PATH);
  if (committed.has(formulaPath) && project.thoughtFormulas) {
    out.thoughtFormulasBaseline = serializeThoughtFormulas(
      project.thoughtFormulas
    );
  }
  if (committed.has(formulaPath) || project.existingTresMeta) {
    const nextMeta: Record<string, ExistingTresMetadata> = {
      ...(project.existingTresMeta ?? {}),
    };
    let touched = false;
    for (const delPath of deleted) {
      if (delPath.toLowerCase().endsWith(".tres") && delPath in nextMeta) {
        delete nextMeta[delPath];
        touched = true;
      }
    }
    const dataRoot = normalizePath(
      project.thoughtFormulas?.export_settings.dataRootDir ??
        DEFAULT_FORMULA_EXPORT_SETTINGS.dataRootDir
    );
    const prefix = dataRoot ? `${dataRoot.toLowerCase()}/` : "";
    for (const cPath of committed) {
      if (
        cPath.toLowerCase().endsWith(".tres") &&
        (!prefix || cPath.toLowerCase().startsWith(prefix))
      ) {
        const prev = nextMeta[cPath];
        nextMeta[cPath] = {
          ...(prev?.existingUid ? { existingUid: prev.existingUid } : {}),
          isFolioLitGenerated: true,
        };
        touched = true;
      }
    }
    if (touched || committed.has(formulaPath)) {
      out.existingTresMeta = nextMeta;
    }
  }
  return out;
}

/**
 * Advance story-map baselines once GitHub has the new JSON: each published
 * map's live document becomes the synced state; a published removal drops
 * both entries for that path.
 */
function rebasePublishedMaps(
  project: NarrativeProjectAST,
  committed: Set<string>,
  deleted: Set<string>
): {
  folioMaps?: Record<string, import("@core/foliomap").FolioMapDocument>;
  folioMapsBaseline?: Record<string, string>;
} {
  const live = project.folioMaps;
  const base = project.folioMapsBaseline;
  if (!live && !base) return {};
  const nextMaps: Record<string, import("@core/foliomap").FolioMapDocument> = {};
  const nextBase: Record<string, string> = {};
  let touched = false;
  for (const [path, doc] of Object.entries(live ?? {})) {
    const p = normalizePath(path);
    if (deleted.has(p)) {
      touched = true;
      continue;
    }
    if (committed.has(p)) {
      touched = true;
      nextMaps[path] = doc;
      nextBase[path] = serializeFolioMap(doc);
      continue;
    }
    nextMaps[path] = doc;
    if (base?.[path] !== undefined) nextBase[path] = base[path];
  }
  if (!touched) return {};
  return {
    ...(Object.keys(nextMaps).length > 0 ? { folioMaps: nextMaps } : {}),
    ...(Object.keys(nextBase).length > 0 ? { folioMapsBaseline: nextBase } : {}),
  };
}

/**
 * Advances the cast baseline once GitHub has the new JSON: the live registry
 * becomes the synced state; a published removal clears both fields.
 */
function rebasePublishedCast(
  project: NarrativeProjectAST,
  committed: Set<string>,
  deleted: Set<string>
): { characterRegistry?: import("@core/characters").CharacterRegistryFile; characterRegistryBaseline?: string } {
  const castPath = normalizePath(getCastFilePath(project.targetDialogueDir));
  if (deleted.has(castPath)) {
    // The cast file was removed on GitHub — drop both local sync fields.
    return { characterRegistry: undefined, characterRegistryBaseline: undefined };
  }
  if (!committed.has(castPath) || !project.characterRegistry) return {};
  const published =
    project.characterRegistry.characters.length > 0
      ? project.characterRegistry
      : undefined;
  return {
    ...(published ? { characterRegistry: published } : {}),
    characterRegistryBaseline: published
      ? serializeCharacterRegistry(published)
      : undefined,
  };
}

/**
 * Advances the structured line-tags baseline (`tags.foliotags`) once GitHub
 * has the new JSON; a published removal drops both sync fields.
 */
function rebasePublishedLineTags(
  project: NarrativeProjectAST,
  committed: Set<string>,
  deleted: Set<string>
): { lineTags?: import("@core/line-tags").LineTagsDocument; lineTagsBaseline?: string } {
  const tagsPath = normalizePath(getLineTagsFilePath(project.targetDialogueDir));
  if (deleted.has(tagsPath)) {
    return { lineTags: undefined, lineTagsBaseline: undefined };
  }
  if (!committed.has(tagsPath) || !project.lineTags) return {};
  return {
    lineTags: project.lineTags,
    lineTagsBaseline: serializeLineTags(project.lineTags),
  };
}
