import { z } from "zod";
import type { NarrativeProjectAST, ScriptFileAST } from "./narrative-ast";

export const DEFAULT_FOLDER_ID = "__default__" as const;
export const DEFAULT_FOLDER_NAME = "Default" as const;

export const ScriptFolderSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string(),
  isDefault: z.boolean(),
  isImmutable: z.boolean(),
  order: z.number().int().min(0),
  hasGitkeep: z.boolean().optional(),
});

export interface ScriptFolder {
  id: string;
  name: string;
  slug: string;
  isDefault: boolean;
  isImmutable: boolean;
  order: number;
  hasGitkeep?: boolean;
}

export class ImmutableFolderError extends Error {
  constructor(action: "rename" | "delete" | "duplicate") {
    super(
      `Cannot ${action} the immutable singleton Default folder (${DEFAULT_FOLDER_ID}).`
    );
    this.name = "ImmutableFolderError";
  }
}

export class FolderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FolderValidationError";
  }
}

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

/**
 * Creates the canonical indestructible singleton Default folder.
 */
export function createDefaultFolder(): ScriptFolder {
  return {
    id: DEFAULT_FOLDER_ID,
    name: DEFAULT_FOLDER_NAME,
    slug: "",
    isDefault: true,
    isImmutable: true,
    order: 0,
  };
}

/**
 * Ensures the singleton Default folder exists at index 0 with immutable flags,
 * and strips any duplicate or rogue default-marked entries.
 */
export function ensureDefaultFolder(
  folders: readonly ScriptFolder[]
): ScriptFolder[];
export function ensureDefaultFolder(
  project: NarrativeProjectAST
): NarrativeProjectAST;
export function ensureDefaultFolder(
  input: readonly ScriptFolder[] | NarrativeProjectAST
): ScriptFolder[] | NarrativeProjectAST {
  if (!Array.isArray(input)) {
    const project = input as NarrativeProjectAST;
    return {
      ...project,
      folders: ensureDefaultFolder(project.folders),
    };
  }

  const customFolders = input
    .filter((f) => f.id !== DEFAULT_FOLDER_ID && !f.isDefault)
    .map((f, idx) => ({
      ...f,
      isDefault: false,
      isImmutable: false,
      order: idx + 1,
    }));

  return [createDefaultFolder(), ...customFolders];
}

/**
 * Normalizes a custom folder name into an NFC-normalized, OS-safe directory slug.
 */
export function sanitizeFolderSlug(rawName: string): string {
  const nfc = rawName.normalize("NFC");
  // Strip control characters and OS-forbidden path characters
  let cleaned = nfc
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Strip trailing dots/spaces (invalid on Windows) and leading dots
  cleaned = cleaned.replace(/^\.+/, "").replace(/[. ]+$/, "");

  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new FolderValidationError(
      "Folder name must contain at least one valid character."
    );
  }

  const upperBase = cleaned.split(".")[0]?.toUpperCase() ?? "";
  if (WINDOWS_RESERVED_NAMES.has(upperBase)) {
    throw new FolderValidationError(
      `Folder name "${cleaned}" is a reserved operating system name.`
    );
  }

  return cleaned;
}

/**
 * Strips leading/trailing slashes from a repository directory path.
 */
function normalizeRepoDir(dir: string): string {
  return dir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/**
 * Maps a ScriptFolder to its target repository directory path.
 * Default maps directly to `targetDialogueDir`; custom folders map to `targetDialogueDir/<slug>`.
 */
export function resolveFolderRepoPath(
  targetDialogueDir: string,
  folder: ScriptFolder
): string {
  const base = normalizeRepoDir(targetDialogueDir);
  if (folder.id === DEFAULT_FOLDER_ID || folder.isDefault || folder.slug === "") {
    return base;
  }
  return base ? `${base}/${folder.slug}` : folder.slug;
}

/**
 * Maps a script file inside a folder to its full repository path.
 */
export function resolveScriptFileRepoPath(
  targetDialogueDir: string,
  folder: ScriptFolder,
  fileName: string
): string {
  const folderPath = resolveFolderRepoPath(targetDialogueDir, folder);
  const cleanFile = fileName.replace(/^\/+/, "");
  return folderPath ? `${folderPath}/${cleanFile}` : cleanFile;
}

/**
 * Renames a custom folder. Rejects any attempt to rename the Default folder.
 */
export function renameFolder(
  folders: readonly ScriptFolder[],
  folderId: string,
  newName: string
): ScriptFolder[] {
  if (folderId === DEFAULT_FOLDER_ID) {
    throw new ImmutableFolderError("rename");
  }
  const target = folders.find((f) => f.id === folderId);
  if (target?.isDefault || target?.isImmutable) {
    throw new ImmutableFolderError("rename");
  }

  const slug = sanitizeFolderSlug(newName);
  return ensureDefaultFolder(
    folders.map((f) =>
      f.id === folderId ? { ...f, name: slug, slug } : f
    )
  );
}

/**
 * Deletes a custom folder. Rejects any attempt to delete the Default folder.
 */
export function deleteFolder(
  folders: readonly ScriptFolder[],
  folderId: string
): ScriptFolder[] {
  if (folderId === DEFAULT_FOLDER_ID) {
    throw new ImmutableFolderError("delete");
  }
  const target = folders.find((f) => f.id === folderId);
  if (target?.isDefault || target?.isImmutable) {
    throw new ImmutableFolderError("delete");
  }

  return ensureDefaultFolder(folders.filter((f) => f.id !== folderId));
}

/**
 * Rejects duplicating the singleton Default folder.
 */
export function duplicateFolder(
  folders: readonly ScriptFolder[],
  folderId: string,
  newId: string,
  newName: string
): ScriptFolder[] {
  if (folderId === DEFAULT_FOLDER_ID) {
    throw new ImmutableFolderError("duplicate");
  }
  const target = folders.find((f) => f.id === folderId);
  if (!target) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  if (target.isDefault || target.isImmutable) {
    throw new ImmutableFolderError("duplicate");
  }

  const slug = sanitizeFolderSlug(newName);
  const copy: ScriptFolder = {
    id: newId,
    name: slug,
    slug,
    isDefault: false,
    isImmutable: false,
    order: folders.length,
    hasGitkeep: true,
  };
  return ensureDefaultFolder([...folders, copy]);
}

/**
 * Creates a new custom folder in the project with an NFC-normalized, OS-safe slug.
 */
export function createCustomFolder(
  project: NarrativeProjectAST,
  name: string,
  folderId?: string
): NarrativeProjectAST {
  const slug = sanitizeFolderSlug(name);
  const ensured = ensureDefaultFolder(project);
  const duplicate = ensured.folders.some(
    (f) => !f.isDefault && f.slug.toLowerCase() === slug.toLowerCase()
  );
  if (duplicate) {
    throw new FolderValidationError(`Folder "${slug}" already exists.`);
  }

  const id =
    folderId ??
    `folder_${slug.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${ensured.folders.length}`;
  const newFolder: ScriptFolder = {
    id,
    name: slug,
    slug,
    isDefault: false,
    isImmutable: false,
    order: ensured.folders.length,
    hasGitkeep: true,
  };

  return {
    ...ensured,
    folders: ensureDefaultFolder([...ensured.folders, newFolder]),
  };
}

/**
 * Renames a custom folder in the project and updates child file repoPaths.
 * Throws ImmutableFolderError if targeting the Default folder.
 */
export function renameCustomFolder(
  project: NarrativeProjectAST,
  folderId: string,
  newName: string
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const updatedFolders = renameFolder(ensured.folders, folderId, newName);
  const renamedFolder = updatedFolders.find((f) => f.id === folderId);
  if (!renamedFolder) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }

  const updatedFiles: Record<string, ScriptFileAST> = {};
  for (const [fileId, file] of Object.entries(ensured.files)) {
    if (file.folderId === folderId) {
      const nextPath = resolveScriptFileRepoPath(
        ensured.targetDialogueDir,
        renamedFolder,
        file.fileName
      );
      updatedFiles[fileId] = {
        ...file,
        repoPath: nextPath,
        // Folder rename moved the file's remote location: track the origin so
        // the next push renames on GitHub instead of duplicating.
        renamedFromPath:
          nextPath !== file.repoPath
            ? file.renamedFromPath ?? file.repoPath
            : file.renamedFromPath,
      };
    } else {
      updatedFiles[fileId] = file;
    }
  }

  return {
    ...ensured,
    folders: updatedFolders,
    files: updatedFiles,
  };
}

/**
 * Deletes a custom folder from the project.
 * Throws ImmutableFolderError if targeting the Default folder.
 * In "move-to-default" mode, child files are reassigned to __default__ with zero data loss.
 * In "delete-files" mode, remote-backed children flip to the `pendingDelete`
 * contract (so the next push really deletes them) while local-only children are
 * dropped immediately — no silent remote ghosts.
 */
export function deleteCustomFolder(
  project: NarrativeProjectAST,
  folderId: string,
  mode: "move-to-default" | "delete-files" = "move-to-default"
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const updatedFolders = deleteFolder(ensured.folders, folderId);
  const defaultFolder = updatedFolders[0] ?? createDefaultFolder();

  const updatedFiles: Record<string, ScriptFileAST> = {};
  for (const [fileId, file] of Object.entries(ensured.files)) {
    if (file.folderId === folderId) {
      if (mode === "move-to-default") {
        const nextPath = resolveScriptFileRepoPath(
          ensured.targetDialogueDir,
          defaultFolder,
          file.fileName
        );
        updatedFiles[fileId] = {
          ...file,
          folderId: DEFAULT_FOLDER_ID,
          repoPath: nextPath,
          renamedFromPath:
            nextPath !== file.repoPath ? file.renamedFromPath ?? file.repoPath : file.renamedFromPath,
        };
      } else if (existsOnRemote(file)) {
        // Keep the record so the push builder can emit the GitHub delete.
        updatedFiles[fileId] = { ...file, pendingDelete: true };
      }
      // Local-only files in "delete-files" mode: dropped outright.
    } else {
      updatedFiles[fileId] = file;
    }
  }

  return {
    ...ensured,
    folders: updatedFolders,
    files: updatedFiles,
  };
}

/**
 * Moves a .dialogue file cleanly between Default and custom folders.
 */
export function moveFileToFolder(
  project: NarrativeProjectAST,
  fileId: string,
  targetFolderId: string
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const file = ensured.files[fileId];
  if (!file) {
    throw new FolderValidationError(`File "${fileId}" not found.`);
  }
  const targetFolder = ensured.folders.find((f) => f.id === targetFolderId);
  if (!targetFolder) {
    throw new FolderValidationError(`Folder "${targetFolderId}" not found.`);
  }

  const updatedFile: ScriptFileAST = {
    ...file,
    folderId: targetFolder.id,
    repoPath: resolveScriptFileRepoPath(
      ensured.targetDialogueDir,
      targetFolder,
      file.fileName
    ),
  };
  if (updatedFile.repoPath !== file.repoPath && existsOnRemote(file)) {
    // Dragging a synced script between folders is a remote move: remember the
    // origin so the next push cleans the old path off GitHub.
    updatedFile.renamedFromPath = file.renamedFromPath ?? file.repoPath;
  }

  return {
    ...ensured,
    files: {
      ...ensured.files,
      [fileId]: updatedFile,
    },
  };
}

/**
 * Resolves the repository path for a ScriptFileAST within a project.
 * Default folder files map directly to `<targetDialogueDir>/<fileName>`.
 */
export function resolveRepoFilePath(
  project: NarrativeProjectAST,
  file: ScriptFileAST,
  targetDialogueDir: string = project.targetDialogueDir
): string {
  const folder =
    project.folders.find((f) => f.id === file.folderId) ??
    createDefaultFolder();
  return resolveScriptFileRepoPath(targetDialogueDir, folder, file.fileName);
}

/**
 * Computes `<targetDialogueDir>/<slug>/.gitkeep` paths for empty custom folders.
 * Omits `.gitkeep` once a folder contains >= 1 script file.
 */
export function computeGitKeepPaths(
  project: NarrativeProjectAST,
  targetDialogueDir: string = project.targetDialogueDir
): string[] {
  const ensured = ensureDefaultFolder(project);
  const populatedFolderIds = new Set(
    Object.values(ensured.files).map((f) => f.folderId)
  );

  const gitKeepPaths: string[] = [];
  for (const folder of ensured.folders) {
    if (folder.isDefault || folder.id === DEFAULT_FOLDER_ID) {
      continue;
    }
    if (!populatedFolderIds.has(folder.id)) {
      const folderPath = resolveFolderRepoPath(targetDialogueDir, folder);
      gitKeepPaths.push(`${folderPath}/.gitkeep`);
    }
  }
  return gitKeepPaths;
}

/* ── Sidebar file management (rename / soft-delete / impact counts) ─────── */

/**
 * True when the file corresponds to something on the synced remote (it was
 * pulled, or previously pushed). Such files must keep their origin path
 * visible to the push builder when renamed/moved/soft-deleted; purely local
 * files (e.g. sandbox drafts) can be renamed or dropped with zero remote
 * consequence.
 */
function existsOnRemote(file: ScriptFileAST): boolean {
  return file.baseBlobSha !== null && file.baseBlobSha !== undefined;
}

/** Characters forbidden in file names by Windows/GitHub path rules + control chars. */
const INVALID_FILE_NAME_CHARS = /[\u0000-\u001f<>:"/\\|?*]/;

export const DIALOGUE_EXTENSION = ".dialogue";

/**
 * Normalizes a user-entered file name to always end in `.dialogue`
 * (case-insensitively), e.g. "Prologue" -> "Prologue.dialogue".
 */
export function enforceDialogueExtension(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.toLowerCase().endsWith(DIALOGUE_EXTENSION)) {
    return trimmed;
  }
  // A trailing dot-something that isn't an extension (e.g. "draft.") keeps the
  // base and still gains `.dialogue`.
  return `${trimmed}${DIALOGUE_EXTENSION}`;
}

/**
 * Pure validation used by the sidebar for inline error messaging AND by
 * `renameScriptFile` as the authoritative guard. `takenNames` must already
 * exclude the editing file itself and any `pendingDelete` siblings.
 * Returns a human-readable error, or null when the name is acceptable.
 */
export function validateScriptFileName(
  candidate: string,
  takenNames: readonly string[],
  currentFileName?: string
): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) {
    return "File name can't be empty.";
  }
  const withExt = enforceDialogueExtension(trimmed);
  const base = withExt.slice(0, -DIALOGUE_EXTENSION.length).trim();
  if (!base) {
    return "Enter a file name before the .dialogue extension.";
  }
  if (INVALID_FILE_NAME_CHARS.test(trimmed) || INVALID_FILE_NAME_CHARS.test(base)) {
    return 'A file name cannot contain \\ / : * ? " < > | or control characters.';
  }
  if (WINDOWS_RESERVED_NAMES.has(base.split(".")[0]?.toUpperCase() ?? "")) {
    return `File name "${base}" is a reserved operating system name.`;
  }
  const lower = withExt.toLowerCase();
  if (
    takenNames.some(
      (name) =>
        name.toLowerCase() === lower &&
        (!currentFileName || name.toLowerCase() !== currentFileName.toLowerCase())
    )
  ) {
    return `"${withExt}" already exists in this folder.`;
  }
  return null;
}

/**
 * Renames a `.dialogue` file in place, recomputing its repo path through the
 * folder model (single source of truth). For files that exist on the remote
 * (they carry a synced baseline), the origin path is remembered in
 * `renamedFromPath` so the next push performs a real rename (sidecar `.uid`
 * move included) instead of leaving a ghost copy. Local-only files rename
 * purely offline. Throws `FolderValidationError` on invalid or duplicate names.
 */
export function renameScriptFile(
  project: NarrativeProjectAST,
  fileId: string,
  newFileName: string
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const file = ensured.files[fileId];
  if (!file) {
    throw new FolderValidationError(`File "${fileId}" not found.`);
  }
  const folder =
    ensured.folders.find((f) => f.id === file.folderId) ?? createDefaultFolder();
  const takenNames = Object.values(ensured.files)
    .filter(
      (f) => f.folderId === file.folderId && f.fileId !== fileId && !f.pendingDelete
    )
    .map((f) => f.fileName);
  const error = validateScriptFileName(newFileName, takenNames);
  if (error) {
    throw new FolderValidationError(error);
  }

  const fileName = enforceDialogueExtension(newFileName);
  const repoPath = resolveScriptFileRepoPath(
    ensured.targetDialogueDir,
    folder,
    fileName
  );
  const existsRemote = existsOnRemote(file);
  // Renaming back onto the origin path resolves the pending rename.
  const nextRenamedFrom =
    existsRemote && repoPath !== (file.renamedFromPath ?? file.repoPath)
      ? file.renamedFromPath ?? file.repoPath
      : undefined;

  return {
    ...ensured,
    files: {
      ...ensured.files,
      [fileId]: {
        ...file,
        fileName,
        repoPath,
        renamedFromPath: nextRenamedFrom,
      },
    },
  };
}

/**
 * Soft-deletes a script file: flags the existing `pendingDelete` contract so
 * the ChangesPopover can list it and the push builder can turn it into a real
 * GitHub delete (with sidecars). Undo is `restoreScriptFile` until pushed.
 */
export function deleteScriptFile(
  project: NarrativeProjectAST,
  fileId: string
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const file = ensured.files[fileId];
  if (!file) {
    throw new FolderValidationError(`File "${fileId}" not found.`);
  }
  return {
    ...ensured,
    files: { ...ensured.files, [fileId]: { ...file, pendingDelete: true } },
  };
}

/** Clears a pending soft-delete before it has been pushed. */
export function restoreScriptFile(
  project: NarrativeProjectAST,
  fileId: string
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const file = ensured.files[fileId];
  if (!file) {
    throw new FolderValidationError(`File "${fileId}" not found.`);
  }
  return {
    ...ensured,
    files: { ...ensured.files, [fileId]: { ...file, pendingDelete: false } },
  };
}

/**
 * Impact summary for the delete-folder warning modal: counts only LIVE
 * `.dialogue` children (pendingDelete files are already gone from the
 * writer's point of view). Folders are flat in this model, so there are no
 * nested subfolders to count.
 */
export function folderDeleteImpact(
  project: NarrativeProjectAST,
  folderId: string
): { fileCount: number; empty: boolean } {
  const fileCount = Object.values(project.files).filter(
    (f) => f.folderId === folderId && !f.pendingDelete
  ).length;
  return { fileCount, empty: fileCount === 0 };
}
