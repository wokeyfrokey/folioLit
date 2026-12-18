/**
 * Shared rebuild of `project.files` from a freshly pulled workspace.
 *
 * The initial connect (`ConnectRepoModal`) and the branch switch / pull-latest
 * flows all end in the same step: parse every pulled `.dialogue` blob into a
 * dialect `ScriptFileAST` keyed by repoPath. Extracted so switching branches
 * can NEVER invent a second, subtly-different hydration path.
 */
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import type { PulledWorkspace } from "@core/ports/repository-driver.port";
import { parseFolioNoteFile } from "@core/folionote";

export function buildFilesFromPull(
  dialect: DialectDriver,
  pulled: PulledWorkspace
): NarrativeProjectAST["files"] {
  const files: NarrativeProjectAST["files"] = {};
  for (const blob of pulled.files) {
    const folder = pulled.folders.find((f) => f.slug === blob.folderSlug);
    const fileId = blob.repoPath;
    const parsed = dialect.parseFile({
      fileId,
      folderId: folder?.id ?? "__default__",
      folderSlug: blob.folderSlug,
      fileName: blob.fileName,
      repoPath: blob.repoPath,
      baseBlobSha: blob.blobSha,
      rawText: blob.rawText,
    });
    // Hydrate the sticky-note sidecar if the repo ships one for this script.
    const noteRaw = pulled.folioNotes?.[blob.repoPath];
    files[fileId] =
      noteRaw !== undefined
        ? {
            ...parsed,
            folioNotes: parseFolioNoteFile(noteRaw, blob.repoPath),
            folioNotesBaseline: noteRaw,
          }
        : parsed;
  }
  return files;
}
