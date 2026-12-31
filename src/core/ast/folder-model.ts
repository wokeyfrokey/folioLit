import { z } from "zod";
import { withScriptRef } from "../folionote";
import {
  dropRefsInFolioMap,
  renameRefInFolioMap,
  type FolioMapDocument,
} from "../foliomap";
import {
  removeDialogueRefInFormulas,
  renameDialogueRefInFormulas,
} from "../thought-formulas";
import type { NarrativeProjectAST, ScriptFileAST } from "./narrative-ast";

export const DEFAULT_FOLDER_ID = "__default__" as const;
export const DEFAULT_FOLDER_NAME = "Default" as const;

function mapProjectFolioMaps(
  maps: Record<string, FolioMapDocument> | undefined,
  transform: (doc: FolioMapDocument) => FolioMapDocument
): Record<string, FolioMapDocument> | undefined {
  if (!maps || Object.keys(maps).length === 0) return maps;
  let changed = false;
  const next: Record<string, FolioMapDocument> = {};
  for (const [path, doc] of Object.entries(maps)) {
    const updated = transform(doc);
    if (updated !== doc) changed = true;
    next[path] = updated;
  }
  return changed ? next : maps;
}

export const ScriptFolderSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string(),
  isDefault: z.boolean(),
  isImmutable: z.boolean(),
  order: z.number().int().min(0),
  hasGitkeep: z.boolean().optional(),
  /** Parent custom folder id; `null`/undefined means the dialogue root. */
  parentId: z.string().nullable().optional(),
});

export interface ScriptFolder {
  id: string;
  name: string;
  /** Full repo-relative folder path below `targetDialogueDir` (e.g. `Week 1/Jas`). */
  slug: string;
  isDefault: boolean;
  isImmutable: boolean;
  order: number;
  hasGitkeep?: boolean;
  /** Parent custom folder id; `null`/undefined means the dialogue root. */
  parentId?: string | null;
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

/** True for the immutable singleton Default folder. */
export function isDefaultFolder(folder: Pick<ScriptFolder, "id" | "isDefault">): boolean {
  return folder.id === DEFAULT_FOLDER_ID || folder.isDefault === true;
}

/**
 * Canonicalizes a parent folder id. The Default folder is the root container,
 * so `DEFAULT_FOLDER_ID` maps to `null` (top-level custom folders).
 */
export function normalizeParentFolderId(
  parentId?: string | null
): string | null {
  if (!parentId || parentId === DEFAULT_FOLDER_ID) return null;
  return parentId;
}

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
    parentId: null,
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
      parentId: normalizeParentFolderId(f.parentId),
      isDefault: false,
      isImmutable: false,
      order: idx + 1,
    }));

  const ids = new Set(customFolders.map((f) => f.id));
  const normalized = customFolders.map((f) =>
    f.parentId && (!ids.has(f.parentId) || f.parentId === f.id)
      ? { ...f, parentId: null }
      : f
  );

  return [createDefaultFolder(), ...normalized];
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

/** Direct child folders of `parentFolderId` (`null` / Default = root). */
export function getChildFolders(
  folders: readonly ScriptFolder[],
  parentFolderId?: string | null
): ScriptFolder[] {
  const parent = normalizeParentFolderId(parentFolderId);
  return folders.filter(
    (f) => !isDefaultFolder(f) && normalizeParentFolderId(f.parentId) === parent
  );
}

/** Ancestor folders from top-level down to the direct parent (excludes `folderId`). */
export function getFolderAncestors(
  folders: readonly ScriptFolder[],
  folderId: string
): ScriptFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: ScriptFolder[] = [];
  const seen = new Set<string>();
  let current = byId.get(folderId);
  if (!current) return chain;
  let parentId = normalizeParentFolderId(current.parentId);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent || isDefaultFolder(parent)) break;
    chain.unshift(parent);
    parentId = normalizeParentFolderId(parent.parentId);
  }
  return chain;
}

/** Full folder chain from top-level down to and including `folderId`. */
export function getFolderTrail(
  folders: readonly ScriptFolder[],
  folderId: string | null | undefined
): ScriptFolder[] {
  if (!folderId || folderId === DEFAULT_FOLDER_ID) return [];
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return [];
  return [...getFolderAncestors(folders, folderId), folder];
}

/** `folderId` plus every descendant folder id (cycle-safe). */
export function getDescendantFolderIds(
  folders: readonly ScriptFolder[],
  folderId: string
): Set<string> {
  const result = new Set<string>([folderId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (isDefaultFolder(folder) || result.has(folder.id)) continue;
      const parent = normalizeParentFolderId(folder.parentId);
      if (parent && result.has(parent)) {
        result.add(folder.id);
        changed = true;
      }
    }
  }
  return result;
}

export function getFolderDepth(
  folders: readonly ScriptFolder[],
  folderId: string
): number {
  return getFolderAncestors(folders, folderId).length;
}

/**
 * Maps a ScriptFolder to its target repository directory path.
 * Default maps directly to `targetDialogueDir`; custom folders map to
 * `targetDialogueDir/<slug>`, where `slug` is the full nested path.
 */
export function resolveFolderRepoPath(
  targetDialogueDir: string,
  folder: ScriptFolder
): string {
  const base = normalizeRepoDir(targetDialogueDir);
  if (isDefaultFolder(folder) || folder.slug === "") {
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

function siblingFolderNameTaken(
  folders: readonly ScriptFolder[],
  parentFolderId: string | null,
  name: string,
  excludeId?: string
): boolean {
  const target = name.trim().toLowerCase();
  return folders.some(
    (f) =>
      !isDefaultFolder(f) &&
      f.id !== excludeId &&
      normalizeParentFolderId(f.parentId) === parentFolderId &&
      f.name.trim().toLowerCase() === target
  );
}

function uniqueFolderId(
  folders: readonly ScriptFolder[],
  baseName: string
): string {
  const stem =
    baseName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "folder";
  const existing = new Set(folders.map((f) => f.id));
  let candidate = `folder_${stem}_${folders.length}`;
  let n = 1;
  while (existing.has(candidate)) {
    candidate = `folder_${stem}_${folders.length + n}`;
    n += 1;
  }
  return candidate;
}

export interface EnsureFolderPathOptions {
  /** Optional explicit id for the final newly-created folder. */
  id?: string;
}

export interface EnsureFolderPathResult {
  project: NarrativeProjectAST;
  /** Deepest folder of the requested path. */
  folder: ScriptFolder;
  /** Ids of folders created by this call (empty when all already existed). */
  createdIds: string[];
}

/**
 * Ensures every folder segment in `path` (slash string or array) exists below
 * `parentFolderId`, reusing existing siblings case-insensitively. Pure.
 */
export function ensureFolderPath(
  project: NarrativeProjectAST,
  pathOrSegments: string | readonly string[],
  parentFolderId: string | null = null,
  options: EnsureFolderPathOptions = {}
): EnsureFolderPathResult {
  const ensured = ensureDefaultFolder(project);
  const folders = [...ensured.folders];
  const rawSegments =
    typeof pathOrSegments === "string"
      ? pathOrSegments
          .trim()
          .replace(/^\/+|\/+$/g, "")
          .split("/")
      : pathOrSegments.slice();

  if (rawSegments.length === 0) {
    throw new FolderValidationError("Folder name can't be empty.");
  }
  const segments = rawSegments.map((raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new FolderValidationError("Folder name can't be empty.");
    }
    return sanitizeFolderSlug(trimmed);
  });

  const canonicalParent = normalizeParentFolderId(parentFolderId);
  let currentParent: ScriptFolder | null = null;
  if (canonicalParent) {
    const found = folders.find((f) => f.id === canonicalParent);
    if (!found || isDefaultFolder(found)) {
      throw new FolderValidationError(
        `Parent folder "${parentFolderId}" not found.`
      );
    }
    currentParent = found;
  }

  const createdIds: string[] = [];
  let finalFolder: ScriptFolder | null = null;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    const parentId: string | null = currentParent ? currentParent.id : null;
    const existing = folders.find(
      (f) =>
        !isDefaultFolder(f) &&
        normalizeParentFolderId(f.parentId) === parentId &&
        f.name.trim().toLowerCase() === segment.toLowerCase()
    );
    if (existing) {
      currentParent = existing;
      finalFolder = existing;
      continue;
    }

    const isFinal = i === segments.length - 1;
    let id: string;
    if (isFinal && options.id) {
      if (folders.some((f) => f.id === options.id)) {
        throw new FolderValidationError(
          `Folder id "${options.id}" already exists.`
        );
      }
      id = options.id;
    } else {
      id = uniqueFolderId(folders, segment);
    }
    const slug = currentParent
      ? `${currentParent.slug}/${segment}`
      : segment;
    const newFolder: ScriptFolder = {
      id,
      name: segment,
      slug,
      isDefault: false,
      isImmutable: false,
      order: folders.length,
      hasGitkeep: true,
      parentId,
    };
    folders.push(newFolder);
    createdIds.push(id);
    currentParent = newFolder;
    finalFolder = newFolder;
  }

  if (!finalFolder) {
    throw new FolderValidationError("Folder name can't be empty.");
  }

  return {
    project: {
      ...ensured,
      folders: ensureDefaultFolder(folders),
    },
    folder: finalFolder,
    createdIds,
  };
}

/**
 * Creates a folder (or a GitHub-style slash path `a/b/c`) **inside**
 * `parentFolderId`. Missing intermediate parents are created automatically.
 */
export function createFolder(
  project: NarrativeProjectAST,
  nameOrPath: string,
  parentFolderId: string | null = null,
  options: EnsureFolderPathOptions = {}
): NarrativeProjectAST {
  const trimmedPath = nameOrPath.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmedPath) {
    throw new FolderValidationError("Folder name can't be empty.");
  }
  const segments = trimmedPath.split("/");
  const leafRaw = segments[segments.length - 1]?.trim() ?? "";
  if (!leafRaw) {
    throw new FolderValidationError("Folder name can't be empty.");
  }
  for (const seg of segments) {
    if (!seg.trim()) {
      throw new FolderValidationError("Folder name can't be empty.");
    }
  }
  const leafSlug = sanitizeFolderSlug(leafRaw);
  const result = ensureFolderPath(project, segments, parentFolderId, options);
  if (result.createdIds.length === 0) {
    throw new FolderValidationError(`Folder "${leafSlug}" already exists.`);
  }
  return result.project;
}

/**
 * Creates a new custom folder in the project with an NFC-normalized, OS-safe slug.
 * Preserves the legacy third-argument meaning (`folderId`) unless that id is an
 * existing folder, in which case it is treated as the parent folder id.
 */
export function createCustomFolder(
  project: NarrativeProjectAST,
  name: string,
  folderIdOrParentId?: string | null,
  maybeParentFolderId?: string | null
): NarrativeProjectAST {
  if (folderIdOrParentId === null) {
    return createFolder(project, name, null);
  }
  if (maybeParentFolderId !== undefined) {
    return createFolder(project, name, maybeParentFolderId, {
      id: folderIdOrParentId ?? undefined,
    });
  }
  const ensured = ensureDefaultFolder(project);
  const looksLikeExistingFolder =
    typeof folderIdOrParentId === "string" &&
    ensured.folders.some((f) => f.id === folderIdOrParentId);
  if (looksLikeExistingFolder) {
    return createFolder(ensured, name, folderIdOrParentId);
  }
  return createFolder(ensured, name, null, {
    id: folderIdOrParentId ?? undefined,
  });
}

/**
 * Renames a custom folder. Rejects any attempt to rename the Default folder,
 * validates sibling collisions, and rewrites descendant folder slugs.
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
  if (!target) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  if (isDefaultFolder(target)) {
    throw new ImmutableFolderError("rename");
  }

  const slug = sanitizeFolderSlug(newName);
  const parentId = normalizeParentFolderId(target.parentId);
  if (siblingFolderNameTaken(folders, parentId, slug, folderId)) {
    throw new FolderValidationError(`Folder "${slug}" already exists.`);
  }

  const parent = parentId
    ? folders.find((f) => f.id === parentId && !isDefaultFolder(f)) ?? null
    : null;
  const oldSlug = target.slug || target.name;
  const newSlug = parent ? `${parent.slug}/${slug}` : slug;
  const subtree = getDescendantFolderIds(folders, folderId);

  return ensureDefaultFolder(
    folders.map((f) => {
      if (f.id === folderId) {
        return { ...f, name: slug, slug: newSlug };
      }
      if (subtree.has(f.id)) {
        if (f.slug === oldSlug) return { ...f, slug: newSlug };
        if (f.slug.startsWith(`${oldSlug}/`)) {
          return { ...f, slug: `${newSlug}${f.slug.slice(oldSlug.length)}` };
        }
      }
      return f;
    })
  );
}

/**
 * Deletes a custom folder and all of its nested descendant folders.
 * Rejects any attempt to delete the Default folder.
 */
export function deleteFolder(
  folders: readonly ScriptFolder[],
  folderId: string
): ScriptFolder[] {
  if (folderId === DEFAULT_FOLDER_ID) {
    throw new ImmutableFolderError("delete");
  }
  const target = folders.find((f) => f.id === folderId);
  if (!target) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  if (isDefaultFolder(target)) {
    throw new ImmutableFolderError("delete");
  }
  const subtree = getDescendantFolderIds(folders, folderId);
  return ensureDefaultFolder(folders.filter((f) => !subtree.has(f.id)));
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
  if (isDefaultFolder(target)) {
    throw new ImmutableFolderError("duplicate");
  }

  const slug = sanitizeFolderSlug(newName);
  const parentId = normalizeParentFolderId(target.parentId);
  const parent = parentId
    ? folders.find((f) => f.id === parentId && !isDefaultFolder(f)) ?? null
    : null;
  const fullSlug = parent ? `${parent.slug}/${slug}` : slug;
  const copy: ScriptFolder = {
    id: newId,
    name: slug,
    slug: fullSlug,
    isDefault: false,
    isImmutable: false,
    order: folders.length,
    hasGitkeep: true,
    parentId,
  };
  return ensureDefaultFolder([...folders, copy]);
}

/**
 * Renames a custom folder in the project and atomically cascades every
 * descendant file, folder slug, `.folionote`, `.foliomap`, and
 * `thought_formulas.folioformula` path reference.
 */
export function renameCustomFolder(
  project: NarrativeProjectAST,
  folderId: string,
  newName: string
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const previousFolder = ensured.folders.find((f) => f.id === folderId);
  if (!previousFolder) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  const subtree = getDescendantFolderIds(ensured.folders, folderId);
  const updatedFolders = renameFolder(ensured.folders, folderId, newName);
  const renamedFolder = updatedFolders.find((f) => f.id === folderId);
  if (!renamedFolder) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  const folderById = new Map(updatedFolders.map((f) => [f.id, f]));

  const oldFolderPath = resolveFolderRepoPath(
    ensured.targetDialogueDir,
    previousFolder
  );
  const newFolderPath = resolveFolderRepoPath(
    ensured.targetDialogueDir,
    renamedFolder
  );

  const updatedFiles: Record<string, ScriptFileAST> = {};
  const movedPaths: Array<{ oldPath: string; newPath: string; fileName: string }> =
    [];
  for (const [fileId, file] of Object.entries(ensured.files)) {
    if (!subtree.has(file.folderId)) {
      updatedFiles[fileId] = file;
      continue;
    }
    const nextFolder = folderById.get(file.folderId) ?? renamedFolder;
    const nextPath = resolveScriptFileRepoPath(
      ensured.targetDialogueDir,
      nextFolder,
      file.fileName
    );
    if (nextPath !== file.repoPath) {
      movedPaths.push({
        oldPath: file.repoPath,
        newPath: nextPath,
        fileName: file.fileName,
      });
    }
    updatedFiles[fileId] = {
      ...file,
      repoPath: nextPath,
      ...(file.folioNotes
        ? { folioNotes: withScriptRef(file.folioNotes, nextPath) }
        : {}),
      renamedFromPath:
        nextPath !== file.repoPath
          ? file.renamedFromPath ?? file.repoPath
          : file.renamedFromPath,
    };
  }

  const folioMaps =
    oldFolderPath && oldFolderPath !== newFolderPath
      ? mapProjectFolioMaps(ensured.folioMaps, (doc) =>
          renameRefInFolioMap(
            doc,
            oldFolderPath,
            newFolderPath,
            renamedFolder.name
          )
        )
      : ensured.folioMaps;
  let thoughtFormulas = ensured.thoughtFormulas;
  if (thoughtFormulas && movedPaths.length > 0) {
    for (const moved of movedPaths) {
      thoughtFormulas = renameDialogueRefInFormulas(
        thoughtFormulas,
        moved.oldPath,
        moved.newPath
      );
    }
  }

  return {
    ...ensured,
    folders: updatedFolders,
    files: updatedFiles,
    ...(folioMaps !== undefined ? { folioMaps } : {}),
    ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
  };
}

/**
 * Deletes a custom folder (and any nested descendants) from the project.
 * In "move-to-default" mode, descendant files are reassigned to __default__
 * with zero data loss. In "delete-files" mode, remote-backed children flip to
 * the `pendingDelete` contract while local-only children are dropped.
 */
export function deleteCustomFolder(
  project: NarrativeProjectAST,
  folderId: string,
  mode: "move-to-default" | "delete-files" = "move-to-default"
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const deletedFolder = ensured.folders.find((f) => f.id === folderId);
  if (!deletedFolder) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  const subtree = getDescendantFolderIds(ensured.folders, folderId);
  const updatedFolders = deleteFolder(ensured.folders, folderId);
  const defaultFolder = updatedFolders[0] ?? createDefaultFolder();

  const movedPaths: Array<{ oldPath: string; newPath: string; fileName: string }> =
    [];
  const deletedPaths: string[] = [];
  const updatedFiles: Record<string, ScriptFileAST> = {};
  for (const [fileId, file] of Object.entries(ensured.files)) {
    if (!subtree.has(file.folderId)) {
      updatedFiles[fileId] = file;
      continue;
    }
    if (mode === "move-to-default") {
      const nextPath = resolveScriptFileRepoPath(
        ensured.targetDialogueDir,
        defaultFolder,
        file.fileName
      );
      if (nextPath !== file.repoPath) {
        movedPaths.push({
          oldPath: file.repoPath,
          newPath: nextPath,
          fileName: file.fileName,
        });
      }
      updatedFiles[fileId] = {
        ...file,
        folderId: DEFAULT_FOLDER_ID,
        repoPath: nextPath,
        ...(file.folioNotes
          ? { folioNotes: withScriptRef(file.folioNotes, nextPath) }
          : {}),
        renamedFromPath:
          nextPath !== file.repoPath
            ? file.renamedFromPath ?? file.repoPath
            : file.renamedFromPath,
      };
    } else if (existsOnRemote(file)) {
      // Keep the record so the push builder can emit the GitHub delete.
      deletedPaths.push(file.repoPath);
      updatedFiles[fileId] = { ...file, pendingDelete: true };
    } else {
      deletedPaths.push(file.repoPath);
      // Local-only files in "delete-files" mode: dropped outright.
    }
  }

  const deadFolderPath = resolveFolderRepoPath(
    ensured.targetDialogueDir,
    deletedFolder
  );
  let folioMaps = ensured.folioMaps;
  if (folioMaps && Object.keys(folioMaps).length > 0) {
    folioMaps = mapProjectFolioMaps(folioMaps, (doc) => {
      let next = doc;
      for (const moved of movedPaths) {
        next = renameRefInFolioMap(
          next,
          moved.oldPath,
          moved.newPath,
          moved.fileName
        );
      }
      if (mode === "delete-files") {
        for (const deletedPath of deletedPaths) {
          next = dropRefsInFolioMap(next, deletedPath, false);
        }
      }
      return dropRefsInFolioMap(next, deadFolderPath, true);
    });
  }

  let thoughtFormulas = ensured.thoughtFormulas;
  if (thoughtFormulas) {
    for (const moved of movedPaths) {
      thoughtFormulas = renameDialogueRefInFormulas(
        thoughtFormulas,
        moved.oldPath,
        moved.newPath
      );
    }
    for (const deletedPath of deletedPaths) {
      thoughtFormulas = removeDialogueRefInFormulas(
        thoughtFormulas,
        deletedPath
      );
    }
  }

  return {
    ...ensured,
    folders: updatedFolders,
    files: updatedFiles,
    ...(folioMaps !== undefined ? { folioMaps } : {}),
    ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
  };
}

/**
 * Moves a `.dialogue` file into any folder (or root/Default when
 * `targetFolderId` is `null` or `__default__`), cascading all references.
 */
export function moveFileToFolder(
  project: NarrativeProjectAST,
  fileId: string,
  targetFolderId: string | null
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const file = ensured.files[fileId];
  if (!file) {
    throw new FolderValidationError(`File "${fileId}" not found.`);
  }
  const canonicalTarget = normalizeParentFolderId(targetFolderId);
  const targetFolder = canonicalTarget
    ? ensured.folders.find((f) => f.id === canonicalTarget)
    : ensured.folders.find((f) => isDefaultFolder(f)) ?? createDefaultFolder();
  if (!targetFolder) {
    throw new FolderValidationError(`Folder "${targetFolderId}" not found.`);
  }
  const targetFolderIdResolved = isDefaultFolder(targetFolder)
    ? DEFAULT_FOLDER_ID
    : targetFolder.id;
  if (file.folderId === targetFolderIdResolved) {
    return ensured;
  }

  const collision = Object.values(ensured.files).some(
    (sibling) =>
      sibling.fileId !== fileId &&
      !sibling.pendingDelete &&
      sibling.folderId === targetFolderIdResolved &&
      sibling.fileName.toLowerCase() === file.fileName.toLowerCase()
  );
  if (collision) {
    throw new FolderValidationError(
      `"${file.fileName}" already exists in this folder.`
    );
  }

  const nextPath = resolveScriptFileRepoPath(
    ensured.targetDialogueDir,
    targetFolder,
    file.fileName
  );
  const updatedFile: ScriptFileAST = {
    ...file,
    folderId: targetFolderIdResolved,
    repoPath: nextPath,
    ...(file.folioNotes
      ? { folioNotes: withScriptRef(file.folioNotes, nextPath) }
      : {}),
  };
  if (updatedFile.repoPath !== file.repoPath) {
    // Any path change is an unpublished rename/move against HEAD; remember the
    // origin so push renames remotely and publish-baseline marks it dirty.
    updatedFile.renamedFromPath = file.renamedFromPath ?? file.repoPath;
  }

  const folioMaps =
    nextPath !== file.repoPath
      ? mapProjectFolioMaps(ensured.folioMaps, (doc) =>
          renameRefInFolioMap(doc, file.repoPath, nextPath, file.fileName)
        )
      : ensured.folioMaps;
  const thoughtFormulas =
    ensured.thoughtFormulas && nextPath !== file.repoPath
      ? renameDialogueRefInFormulas(ensured.thoughtFormulas, file.repoPath, nextPath)
      : ensured.thoughtFormulas;

  return {
    ...ensured,
    files: {
      ...ensured.files,
      [fileId]: updatedFile,
    },
    ...(folioMaps !== undefined ? { folioMaps } : {}),
    ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
  };
}

/** Alias for `moveFileToFolder` (Google Drive-style API name). */
export function moveFile(
  project: NarrativeProjectAST,
  fileId: string,
  targetFolderId: string | null
): NarrativeProjectAST {
  return moveFileToFolder(project, fileId, targetFolderId);
}

/**
 * Moves a folder (and its whole subtree) under `targetParentFolderId`.
 * Root is represented by `null` or `DEFAULT_FOLDER_ID`. Rejects cycles and
 * sibling name collisions, and atomically cascades file/folder paths.
 */
export function moveFolder(
  project: NarrativeProjectAST,
  folderId: string,
  targetParentFolderId: string | null
): NarrativeProjectAST {
  if (folderId === DEFAULT_FOLDER_ID) {
    throw new ImmutableFolderError("rename");
  }
  const ensured = ensureDefaultFolder(project);
  const folder = ensured.folders.find((f) => f.id === folderId);
  if (!folder) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }
  if (isDefaultFolder(folder)) {
    throw new ImmutableFolderError("rename");
  }
  const canonicalTargetParent = normalizeParentFolderId(targetParentFolderId);
  const targetParent = canonicalTargetParent
    ? ensured.folders.find(
        (f) => f.id === canonicalTargetParent && !isDefaultFolder(f)
      ) ?? null
    : null;
  if (canonicalTargetParent && !targetParent) {
    throw new FolderValidationError(
      `Target folder "${targetParentFolderId}" not found.`
    );
  }

  const subtree = getDescendantFolderIds(ensured.folders, folderId);
  if (targetParent && subtree.has(targetParent.id)) {
    throw new FolderValidationError(
      "Cannot move a folder into itself or one of its descendants."
    );
  }
  const currentParent = normalizeParentFolderId(folder.parentId);
  if (currentParent === (targetParent ? targetParent.id : null)) {
    return ensured;
  }
  if (
    siblingFolderNameTaken(
      ensured.folders,
      targetParent ? targetParent.id : null,
      folder.name,
      folderId
    )
  ) {
    throw new FolderValidationError(
      `Folder "${folder.name}" already exists in this folder.`
    );
  }

  const oldSlug = folder.slug || folder.name;
  const newSlug = targetParent
    ? `${targetParent.slug}/${folder.name}`
    : folder.name;
  const updatedFolders = ensureDefaultFolder(
    ensured.folders.map((f) => {
      if (f.id === folderId) {
        return {
          ...f,
          parentId: targetParent ? targetParent.id : null,
          slug: newSlug,
        };
      }
      if (subtree.has(f.id)) {
        if (f.slug === oldSlug) return { ...f, slug: newSlug };
        if (f.slug.startsWith(`${oldSlug}/`)) {
          return { ...f, slug: `${newSlug}${f.slug.slice(oldSlug.length)}` };
        }
      }
      return f;
    })
  );
  const folderById = new Map(updatedFolders.map((f) => [f.id, f]));
  const movedRoot = folderById.get(folderId);
  if (!movedRoot) {
    throw new FolderValidationError(`Folder "${folderId}" not found.`);
  }

  const oldFolderPath = resolveFolderRepoPath(
    ensured.targetDialogueDir,
    folder
  );
  const newFolderPath = resolveFolderRepoPath(
    ensured.targetDialogueDir,
    movedRoot
  );

  const updatedFiles: Record<string, ScriptFileAST> = {};
  const movedPaths: Array<{ oldPath: string; newPath: string; fileName: string }> =
    [];
  for (const [fileId, file] of Object.entries(ensured.files)) {
    if (!subtree.has(file.folderId)) {
      updatedFiles[fileId] = file;
      continue;
    }
    const nextFolder = folderById.get(file.folderId) ?? movedRoot;
    const nextPath = resolveScriptFileRepoPath(
      ensured.targetDialogueDir,
      nextFolder,
      file.fileName
    );
    if (nextPath !== file.repoPath) {
      movedPaths.push({
        oldPath: file.repoPath,
        newPath: nextPath,
        fileName: file.fileName,
      });
    }
    updatedFiles[fileId] = {
      ...file,
      repoPath: nextPath,
      ...(file.folioNotes
        ? { folioNotes: withScriptRef(file.folioNotes, nextPath) }
        : {}),
      renamedFromPath:
        nextPath !== file.repoPath
          ? file.renamedFromPath ?? file.repoPath
          : file.renamedFromPath,
    };
  }

  const folioMaps = mapProjectFolioMaps(ensured.folioMaps, (doc) =>
    renameRefInFolioMap(
      doc,
      oldFolderPath,
      newFolderPath,
      movedRoot.name
    )
  );
  let thoughtFormulas = ensured.thoughtFormulas;
  if (thoughtFormulas) {
    for (const moved of movedPaths) {
      thoughtFormulas = renameDialogueRefInFormulas(
        thoughtFormulas,
        moved.oldPath,
        moved.newPath
      );
    }
  }

  return {
    ...ensured,
    folders: updatedFolders,
    files: updatedFiles,
    ...(folioMaps !== undefined ? { folioMaps } : {}),
    ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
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
 * Computes `<folder>/.../.gitkeep` paths for empty user-created folders.
 * A folder is considered empty when no live script exists anywhere in its
 * subtree. `.gitkeep` is never represented as a user-facing script.
 */
export function computeGitKeepPaths(
  project: NarrativeProjectAST,
  targetDialogueDir: string = project.targetDialogueDir
): string[] {
  const ensured = ensureDefaultFolder(project);
  const liveFiles = Object.values(ensured.files).filter(
    (f) => !f.pendingDelete && !isGitKeepFileName(f.fileName)
  );
  const populatedFolderIds = new Set(liveFiles.map((f) => f.folderId));

  const gitKeepPaths: string[] = [];
  for (const folder of ensured.folders) {
    if (isDefaultFolder(folder)) continue;
    const subtree = getDescendantFolderIds(ensured.folders, folder.id);
    const hasScriptInSubtree = Array.from(subtree).some((id) =>
      populatedFolderIds.has(id)
    );
    if (!hasScriptInSubtree) {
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

/**
 * True for a script created in this browser session that has never been
 * published (created with an explicit `baselineText: ""` and no blob sha yet).
 */
export function isLocallyCreatedScript(
  file: Pick<ScriptFileAST, "baseBlobSha" | "baselineText">
): boolean {
  return (
    (file.baseBlobSha === null || file.baseBlobSha === undefined) &&
    file.baselineText === ""
  );
}

/** Characters forbidden in file names by Windows/GitHub path rules + control chars. */
const INVALID_FILE_NAME_CHARS = /[\u0000-\u001f<>:"/\\|?*]/;

export const DIALOGUE_EXTENSION = ".dialogue";

/** True for hidden Git placeholder files that must never appear in UI lists. */
export function isGitKeepFileName(fileName: string): boolean {
  return fileName.replace(/\\/g, "/").split("/").pop()?.toLowerCase() === ".gitkeep";
}

export function isGitKeepPath(path: string): boolean {
  return isGitKeepFileName(path);
}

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
 * `renameScriptFile` as the authoritative guard.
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
 * Validates a GitHub-style slash path typed into `+ New Script`
 * (`week_1/jas/intro.dialogue`): each folder segment must be safe and the
 * leaf must be a valid `.dialogue` name within its final folder.
 */
export function validateScriptPathInput(
  candidate: string,
  project: NarrativeProjectAST,
  parentFolderId: string | null = null
): string | null {
  const trimmed = candidate.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "File name can't be empty.";
  const segments = trimmed.split("/");
  const leaf = segments[segments.length - 1]?.trim() ?? "";
  if (!leaf) return "File name can't be empty.";
  for (const raw of segments.slice(0, -1)) {
    const seg = raw.trim();
    if (!seg) return "Folder name can't be empty.";
    try {
      sanitizeFolderSlug(seg);
    } catch (err) {
      return err instanceof Error ? err.message : "Invalid folder name.";
    }
  }
  // Walk existing folders to determine the target sibling file names.
  const ensured = ensureDefaultFolder(project);
  let currentParent = normalizeParentFolderId(parentFolderId);
  for (const raw of segments.slice(0, -1)) {
    const seg = raw.trim().toLowerCase();
    const found = ensured.folders.find(
      (f) =>
        !isDefaultFolder(f) &&
        normalizeParentFolderId(f.parentId) === currentParent &&
        f.name.trim().toLowerCase() === seg
    );
    if (!found) return null;
    currentParent = found.id;
  }
  const targetFolderId = currentParent ?? DEFAULT_FOLDER_ID;
  const taken = Object.values(ensured.files)
    .filter((f) => f.folderId === targetFolderId && !f.pendingDelete)
    .map((f) => f.fileName);
  return validateScriptFileName(leaf, taken);
}

/**
 * Renames a `.dialogue` file in place, recomputing its repo path through the
 * folder model (single source of truth).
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

  const folioMaps =
    repoPath !== file.repoPath
      ? mapProjectFolioMaps(ensured.folioMaps, (doc) =>
          renameRefInFolioMap(doc, file.repoPath, repoPath, fileName)
        )
      : ensured.folioMaps;
  const thoughtFormulas =
    ensured.thoughtFormulas && repoPath !== file.repoPath
      ? renameDialogueRefInFormulas(ensured.thoughtFormulas, file.repoPath, repoPath)
      : ensured.thoughtFormulas;

  return {
    ...ensured,
    files: {
      ...ensured.files,
      [fileId]: {
        ...file,
        fileName,
        repoPath,
        ...(file.folioNotes
          ? { folioNotes: withScriptRef(file.folioNotes, repoPath) }
          : {}),
        renamedFromPath: nextRenamedFrom,
      },
    },
    ...(folioMaps !== undefined ? { folioMaps } : {}),
    ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
  };
}

function nextCopyFileName(fileName: string, taken: readonly string[]): string {
  const hasExt = /\.dialogue$/i.test(fileName);
  const base = hasExt ? fileName.slice(0, -DIALOGUE_EXTENSION.length) : fileName;
  const ext = hasExt ? fileName.slice(base.length) : "";
  const takenLower = new Set(taken.map((name) => name.toLowerCase()));
  let candidate = `${base}_copy${ext}`;
  let n = 2;
  while (takenLower.has(candidate.toLowerCase())) {
    candidate = `${base}_copy_${n}${ext}`;
    n += 1;
  }
  return candidate;
}

export interface DuplicateFileOptions {
  /** Clone `.folionote` sticky notes onto the copy (default true). */
  includeNotes?: boolean;
  /** Optional explicit file name for the copy (`.dialogue` enforced). */
  newFileName?: string;
}

/**
 * Clones a `.dialogue` (and optionally its `.folionote`) into the same folder
 * with a collision-safe `_copy` suffix. The clone is local-only/unpublished.
 */
export function duplicateFile(
  project: NarrativeProjectAST,
  fileId: string,
  newFileIdOrOptions?: string | DuplicateFileOptions,
  maybeOptions?: DuplicateFileOptions
): NarrativeProjectAST {
  const ensured = ensureDefaultFolder(project);
  const file = ensured.files[fileId];
  if (!file) {
    throw new FolderValidationError(`File "${fileId}" not found.`);
  }
  let explicitId: string | undefined;
  let options: DuplicateFileOptions;
  if (typeof newFileIdOrOptions === "string") {
    explicitId = newFileIdOrOptions;
    options = maybeOptions ?? {};
  } else {
    options = newFileIdOrOptions ?? {};
  }
  if (explicitId && ensured.files[explicitId]) {
    throw new FolderValidationError(`File id "${explicitId}" already exists.`);
  }
  const folder =
    ensured.folders.find((f) => f.id === file.folderId) ??
    createDefaultFolder();
  const siblingNames = Object.values(ensured.files)
    .filter((f) => f.folderId === file.folderId && !f.pendingDelete)
    .map((f) => f.fileName);
  const fileName = options.newFileName
    ? enforceDialogueExtension(options.newFileName)
    : nextCopyFileName(file.fileName, siblingNames);
  const nameError = validateScriptFileName(fileName, siblingNames);
  if (nameError) {
    throw new FolderValidationError(nameError);
  }
  const repoPath = resolveScriptFileRepoPath(
    ensured.targetDialogueDir,
    folder,
    fileName
  );
  const includeNotes = options.includeNotes !== false;
  let copyId = explicitId;
  if (!copyId) {
    let n = 1;
    copyId = `${fileId}_copy_${n}`;
    while (ensured.files[copyId]) {
      n += 1;
      copyId = `${fileId}_copy_${n}`;
    }
  }
  const notes =
    includeNotes && file.folioNotes
      ? { ...withScriptRef(file.folioNotes, repoPath) }
      : undefined;
  const copy: ScriptFileAST = {
    ...file,
    fileId: copyId,
    fileName,
    repoPath,
    baseBlobSha: null,
    baselineText: "",
    dirty: true,
    pendingDelete: false,
    renamedFromPath: undefined,
    folioNotesBaseline: undefined,
    ...(notes ? { folioNotes: notes } : { folioNotes: undefined }),
  };
  if (!includeNotes) {
    delete copy.folioNotes;
  }
  return {
    ...ensured,
    files: {
      ...ensured.files,
      [copyId]: copy,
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
  const folioMaps = mapProjectFolioMaps(ensured.folioMaps, (doc) =>
    dropRefsInFolioMap(doc, file.repoPath, false)
  );
  const thoughtFormulas = ensured.thoughtFormulas
    ? removeDialogueRefInFormulas(ensured.thoughtFormulas, file.repoPath)
    : ensured.thoughtFormulas;
  return {
    ...ensured,
    files: { ...ensured.files, [fileId]: { ...file, pendingDelete: true } },
    ...(folioMaps !== undefined ? { folioMaps } : {}),
    ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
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
 * Impact summary for the delete-folder warning modal: counts every LIVE
 * `.dialogue` child across the folder's recursive subtree.
 */
export function folderDeleteImpact(
  project: NarrativeProjectAST,
  folderId: string
): { fileCount: number; empty: boolean } {
  const subtree = getDescendantFolderIds(
    ensureDefaultFolder(project).folders,
    folderId
  );
  const fileCount = Object.values(project.files).filter(
    (f) => subtree.has(f.folderId) && !f.pendingDelete
  ).length;
  return { fileCount, empty: fileCount === 0 };
}

/* ── Git status + folder rollups ────────────────────────────────────────── */

export type GitFileStatus = "A" | "M" | "R";

export interface GitStatusFileLike {
  fileId?: string;
  repoPath?: string;
  folderId?: string;
  fileName?: string;
  baseBlobSha?: string | null;
  baselineText?: string;
  dirty?: boolean;
  pendingDelete?: boolean;
  renamedFromPath?: string;
}

/**
 * Derives the GitHub-style single-letter status against HEAD:
 * `R` renamed/moved, `A` added/never-published, `M` modified, `null` clean.
 */
export function getFileGitStatus(
  file: GitStatusFileLike,
  isDirty?: boolean
): GitFileStatus | null {
  if (file.pendingDelete) return null;
  if (
    file.renamedFromPath &&
    (file.repoPath === undefined || file.renamedFromPath !== file.repoPath)
  ) {
    return "R";
  }
  const locallyCreated =
    (file.baseBlobSha === null || file.baseBlobSha === undefined) &&
    (file.baselineText === "" || file.baselineText === undefined);
  const dirty =
    isDirty ??
    (file.dirty === true || locallyCreated || Boolean(file.renamedFromPath));
  if (!dirty) return null;
  if (file.baseBlobSha === null || file.baseBlobSha === undefined || locallyCreated) {
    return "A";
  }
  return "M";
}

/**
 * Rolls dirty/status-bearing descendant files up to every ancestor folder.
 * Returns the set of folder ids that should show an unpublished indicator.
 */
export function getDirtyFolderIds(
  folders: readonly ScriptFolder[],
  files: Readonly<Record<string, GitStatusFileLike>>,
  dirtyFileIds?: ReadonlySet<string>
): Set<string> {
  const ensuredFolders = ensureDefaultFolder(folders);
  const byId = new Map(ensuredFolders.map((f) => [f.id, f]));
  const dirtyFolderIds = new Set<string>();

  for (const [fileId, file] of Object.entries(files)) {
    if (file.pendingDelete) continue;
    if (dirtyFileIds && dirtyFileIds.size > 0) {
      if (!dirtyFileIds.has(fileId)) continue;
    } else if (dirtyFileIds && dirtyFileIds.size === 0) {
      continue;
    } else if (getFileGitStatus(file) === null) {
      continue;
    }
    let folderId: string | null = file.folderId ?? null;
    const seen = new Set<string>();
    while (folderId && !seen.has(folderId)) {
      seen.add(folderId);
      dirtyFolderIds.add(folderId);
      const folder = byId.get(folderId);
      if (!folder) break;
      const parentId = normalizeParentFolderId(folder.parentId);
      if (!parentId) break;
      folderId = parentId;
    }
  }
  return dirtyFolderIds;
}

/** Alias for `getDirtyFolderIds` for callers using rollup terminology. */
export function computeFolderDirtyRollup(
  folders: readonly ScriptFolder[],
  files: Readonly<Record<string, GitStatusFileLike>>,
  dirtyFileIds?: ReadonlySet<string>
): Set<string> {
  return getDirtyFolderIds(folders, files, dirtyFileIds);
}

/** Alias for `getDirtyFolderIds` (ancestor rollup wording). */
export function rollupGitStatusToAncestors(
  folders: readonly ScriptFolder[],
  files: Readonly<Record<string, GitStatusFileLike>>,
  dirtyFileIds?: ReadonlySet<string>
): Set<string> {
  return getDirtyFolderIds(folders, files, dirtyFileIds);
}
