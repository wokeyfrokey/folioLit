import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import type { PushBatchResult } from "@core/ports/repository-driver.port";
import { DEFAULT_FOLDER_ID } from "@core/ast/folder-model";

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
 * Number of files whose live draft differs from the last synced baseline. This
 * drives the `↑ Publish to GitHub (N)` badge.
 */
export function countEditedFiles(
  project: NarrativeProjectAST,
  dialect: DialectDriver
): number {
  return Object.values(project.files).filter((file) => {
    if (file.pendingDelete) {
      return true;
    }
    const baseline = file.baselineText;
    if (baseline === undefined) {
      return file.dirty;
    }
    return dialect.emitNonDestructiveFile(file, project) !== baseline;
  }).length;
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
 * commit instead of the pre-publish revision.
 */
export function applyPublishedBaseline(
  project: NarrativeProjectAST,
  dialect: DialectDriver,
  result: Pick<PushBatchResult, "newCommitSha" | "committedPaths">
): NarrativeProjectAST {
  const committed = new Set(result.committedPaths.map(normalizePath));
  const drafts = collectDraftTexts(project, dialect);
  const files: Record<string, ScriptFileAST> = {};

  for (const [fileId, file] of Object.entries(project.files)) {
    const text = drafts[fileId] ?? "";
    if (committed.size > 0 && !committed.has(normalizePath(file.repoPath))) {
      files[fileId] = file;
      continue;
    }
    const reparsed = dialect.parseFile({
      fileId,
      folderId: file.folderId || DEFAULT_FOLDER_ID,
      folderSlug: folderSlugFor(file, project),
      fileName: file.fileName,
      repoPath: file.repoPath,
      baseBlobSha: file.baseBlobSha,
      rawText: text,
    });
    files[fileId] = {
      ...reparsed,
      baselineText: text,
      baseBlobSha: file.baseBlobSha,
      dirty: false,
    };
  }

  return {
    ...project,
    baseCommitSha: result.newCommitSha || project.baseCommitSha,
    files,
  };
}
