import { z } from "zod";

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
): ScriptFolder[] {
  const customFolders = folders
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
