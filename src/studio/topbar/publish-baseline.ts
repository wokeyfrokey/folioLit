import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import type { PushBatchResult } from "@core/ports/repository-driver.port";
import { DEFAULT_FOLDER_ID } from "@core/ast/folder-model";
import {
  getNoteFilePath,
  serializeFolioNoteFile,
  withScriptRef,
} from "@core/folionote";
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
    if (committed.size > 0 && !committed.has(path) && !deleted.has(path)) {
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
  };
}
