/**
 * `.workspace-draft` — refresh-safe local persistence model for the UNCOMMITTED
 * working tree. 100% pure: no React, no DOM, no IndexedDB. The studio hook
 * (`src/studio/useWorkspaceDraftPersistence.ts`) debounces and the storage
 * driver (`src/drivers/storage/workspace-draft-db.ts`) writes; this module owns
 * the record shape, validation, dirty comparison, and the atomic
 * revert-to-HEAD projection shared by Draft-restore and Discard-All.
 */
import type { NarrativeProjectAST, ScriptFileAST } from "./ast/narrative-ast";
import { DEFAULT_FOLDER_ID, isLocallyCreatedScript } from "./ast/folder-model";
import { parseCharacterRegistry } from "./characters";
import { parseFolioMap, type FolioMapDocument } from "./foliomap";
import type { DialectDriver } from "./ports/dialect-driver.port";
import { parseLineTags } from "./line-tags";
import { parseThoughtFormulas } from "./thought-formulas";

export const WORKSPACE_DRAFT_VERSION = 1 as const;
export const LOCAL_SANDBOX_SCOPE_KEY = "local-sandbox";

/**
 * Drafts are keyed per connected repo + branch so Branch A's unpublished work
 * can never leak onto Branch B; the offline sandbox owns one shared key.
 */
export function buildDraftScopeKey(
  repoSlug?: string | null,
  branch?: string | null
): string {
  if (!repoSlug || !branch) return LOCAL_SANDBOX_SCOPE_KEY;
  return `repo:${repoSlug}::${branch}`;
}

/**
 * The complete serializable workspace surface: every field of
 * `NarrativeProjectAST` (scripts + `.folionote` sidecars ride inside `files`,
 * plus cast/tags/maps/formulas and their verbatim baseline JSON, so modified,
 * created, and `pendingDelete` files are all covered).
 */
export type WorkspaceFileSnapshot = Pick<
  NarrativeProjectAST,
  | "projectId"
  | "repoSlug"
  | "branch"
  | "baseCommitSha"
  | "targetDialogueDir"
  | "folders"
  | "files"
  | "metadataFiles"
  | "characterRegistry"
  | "characterRegistryBaseline"
  | "lineTags"
  | "lineTagsBaseline"
  | "folioMaps"
  | "folioMapsBaseline"
  | "thoughtFormulas"
  | "thoughtFormulasBaseline"
  | "thoughtFormulasParseError"
  | "existingTresMeta"
>;

export interface WorkspaceDraftRecord {
  version: 1;
  scopeKey: string;
  repoSlug: string | null;
  branch: string | null;
  /** HEAD the draft was based on; compared against remote drift on reconnect. */
  baseCommitSha: string | null;
  /** Epoch ms of the write — display only, never part of the dirty compare. */
  savedAt: number;
  /** Clean pulled HEAD workspace snapshot (matches `publish-baseline` state). */
  baseline: WorkspaceFileSnapshot;
  /** Current uncommitted working snapshot (modified + created + deleted). */
  working: WorkspaceFileSnapshot;
}

function deepClone<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

/** Detached snapshot of every persisted workspace field (immune to later edits). */
export function snapshotWorkspace(
  project: NarrativeProjectAST
): WorkspaceFileSnapshot {
  return deepClone({
    projectId: project.projectId,
    repoSlug: project.repoSlug,
    branch: project.branch,
    baseCommitSha: project.baseCommitSha,
    targetDialogueDir: project.targetDialogueDir,
    folders: project.folders,
    files: project.files,
    metadataFiles: project.metadataFiles,
    characterRegistry: project.characterRegistry,
    characterRegistryBaseline: project.characterRegistryBaseline,
    lineTags: project.lineTags,
    lineTagsBaseline: project.lineTagsBaseline,
    folioMaps: project.folioMaps,
    folioMapsBaseline: project.folioMapsBaseline,
    thoughtFormulas: project.thoughtFormulas,
    thoughtFormulasBaseline: project.thoughtFormulasBaseline,
    thoughtFormulasParseError: project.thoughtFormulasParseError,
    existingTresMeta: project.existingTresMeta,
  });
}

/**
 * A working snapshot is a whole project — hydration needs no extra fields.
 * Legacy IndexedDB drafts written before the Thought `tags` → `categories`
 * rename still carry `canonical_tags` / `thought.tags`; re-parse the embedded
 * document so the restored project always has the current shape.
 */
export function projectFromSnapshot(
  snapshot: WorkspaceFileSnapshot
): NarrativeProjectAST {
  const project = snapshot as NarrativeProjectAST;
  if (!project.thoughtFormulas) return project;
  try {
    return {
      ...project,
      thoughtFormulas: parseThoughtFormulas(
        JSON.stringify(project.thoughtFormulas)
      ),
    };
  } catch {
    return project;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isStringRecord(value: unknown, allowUndefined: boolean): boolean {
  if (value === undefined) return allowUndefined;
  if (!isPlainObject(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "string");
}

function isKnownSnapshot(value: unknown): value is WorkspaceFileSnapshot {
  if (!isPlainObject(value)) return false;
  if (typeof value.projectId !== "string") return false;
  if (typeof value.repoSlug !== "string" || typeof value.branch !== "string") {
    return false;
  }
  if (typeof value.targetDialogueDir !== "string") return false;
  if (value.baseCommitSha !== null && typeof value.baseCommitSha !== "string") {
    return false;
  }
  if (!Array.isArray(value.folders) || !isPlainObject(value.files)) return false;
  for (const file of Object.values(value.files)) {
    if (!isPlainObject(file)) return false;
    if (typeof file.fileId !== "string" || typeof file.repoPath !== "string") {
      return false;
    }
    if (!isOptionalString(file.baselineText)) return false;
    if (!isOptionalString(file.folioNotesBaseline)) return false;
  }
  if (
    !isStringRecord(value.folioMapsBaseline, true) ||
    !isOptionalString(value.characterRegistryBaseline) ||
    !isOptionalString(value.lineTagsBaseline) ||
    !isOptionalString(value.thoughtFormulasBaseline) ||
    !isOptionalString(value.thoughtFormulasParseError) ||
    !Array.isArray(value.folders)
  ) {
    return false;
  }
  return true;
}

/** Safe structural validation for untrusted persisted payloads; never throws. */
export function validateWorkspaceDraft(
  raw: unknown
): WorkspaceDraftRecord | null {
  try {
    if (!isPlainObject(raw)) return null;
    if (raw.version !== WORKSPACE_DRAFT_VERSION) return null;
    if (typeof raw.scopeKey !== "string" || raw.scopeKey.length === 0) {
      return null;
    }
    if (raw.repoSlug !== null && typeof raw.repoSlug !== "string") return null;
    if (raw.branch !== null && typeof raw.branch !== "string") return null;
    if (
      raw.baseCommitSha !== null &&
      typeof raw.baseCommitSha !== "string"
    ) {
      return null;
    }
    if (
      typeof raw.savedAt !== "number" ||
      !Number.isFinite(raw.savedAt) ||
      raw.savedAt <= 0
    ) {
      return null;
    }
    if (!isKnownSnapshot(raw.baseline) || !isKnownSnapshot(raw.working)) {
      return null;
    }
    return raw as unknown as WorkspaceDraftRecord;
  } catch {
    return null;
  }
}

/** Deterministic key-sorted JSON so `savedAt`/key-order noise can't fake dirt. */
function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const body = keys
    .map(
      (key) =>
        (value as Record<string, unknown>)[key] === undefined
          ? null
          : `${JSON.stringify(key)}:${canonicalJson(
              (value as Record<string, unknown>)[key]
            )}`
    )
    .filter((entry) => entry !== null)
    .join(",");
  return `{${body}}`;
}

/**
 * Compare-ready snapshot: the revert pass normalizes `pendingDelete` to an
 * explicit `false`, while a clean pulled project may omit the key — normalize
 * it away so a never-touched workspace can't look dirty.
 */
function canonicalSnapshot(snapshot: WorkspaceFileSnapshot): string {
  const files: Record<string, unknown> = {};
  for (const [fileId, file] of Object.entries(snapshot.files)) {
    files[fileId] = {
      ...file,
      pendingDelete: file.pendingDelete === true ? true : undefined,
    };
  }
  return canonicalJson({ ...snapshot, files });
}

/** True when the working snapshot diverges from the clean HEAD baseline. */
export function hasDraftChanges(draft: WorkspaceDraftRecord): boolean {
  return canonicalSnapshot(draft.working) !== canonicalSnapshot(draft.baseline);
}

/**
 * Atomic Discard-All projection: rebuilds the whole workspace from the synced
 * baseline pointers — re-parsing every `.dialogue` from `baselineText` (same
 * parity as the per-file Revert), dropping never-published scripts, restoring
 * soft-deleted ones, discarding unpreserved `*.foliomap`s, and re-parsing the
 * cast/tags/formulas sidecars. Undo/redo stack resets stay at the studio layer.
 */
export function revertWorkspaceToBaseline(
  project: NarrativeProjectAST,
  dialect: DialectDriver
): NarrativeProjectAST {
  const files: Record<string, ScriptFileAST> = {};
  for (const [fileId, file] of Object.entries(project.files)) {
    // Created after HEAD with no baseline text → discarding means removing it.
    if (file.baselineText === undefined || isLocallyCreatedScript(file)) continue;
    const folder = project.folders.find((entry) => entry.id === file.folderId);
    const rebased = dialect.parseFile({
      fileId,
      folderId: file.folderId || DEFAULT_FOLDER_ID,
      folderSlug: folder && !folder.isDefault ? folder.slug : "",
      fileName: file.fileName,
      repoPath: file.repoPath,
      baseBlobSha: file.baseBlobSha,
      rawText: file.baselineText,
    });
    files[fileId] = {
      ...rebased,
      baselineText: file.baselineText,
      // Reverting a soft-deleted script is "undo delete".
      pendingDelete: false,
    };
  }
  const folioMaps: Record<string, FolioMapDocument> = {};
  for (const [mapPath, baselineJson] of Object.entries(
    project.folioMapsBaseline ?? {}
  )) {
    folioMaps[mapPath] = parseFolioMap(baselineJson, mapPath);
  }
  return {
    ...project,
    files,
    ...(Object.keys(folioMaps).length > 0 ? { folioMaps } : { folioMaps: undefined }),
    characterRegistry:
      project.characterRegistryBaseline !== undefined
        ? parseCharacterRegistry(project.characterRegistryBaseline)
        : undefined,
    lineTags:
      project.lineTagsBaseline !== undefined
        ? parseLineTags(project.lineTagsBaseline)
        : undefined,
    thoughtFormulas:
      project.thoughtFormulasBaseline !== undefined
        ? parseThoughtFormulas(project.thoughtFormulasBaseline)
        : undefined,
    thoughtFormulasParseError: undefined,
  };
}
