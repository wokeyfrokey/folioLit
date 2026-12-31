/**
 * Pure impact summaries shown in the file/folder delete confirmation dialogs.
 * Shared by the Sidebar (`FolderSidebar`) and the `#/files` gallery so both
 * surfaces list every downstream consumer before a destructive delete:
 * `.folionote` sticky notes, Story Map portals, Thought Connection combo rows,
 * and `branch_links` continuation keys.
 */
import {
  getDescendantFolderIds,
  resolveFolderRepoPath,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { findQuestionsReferencingDialogue } from "@core/thought-formulas";

export interface DeletionMapRef {
  path: string;
  title: string;
}

export interface DeletionFormulaRef {
  question_id: string;
  question_name: string;
  count: number;
}

export interface DeletionImpact {
  /** Live `.dialogue` files that would be removed. */
  fileCount: number;
  mapRefs: DeletionMapRef[];
  formulaRefs: DeletionFormulaRef[];
  /** Normalized `.dialogue` paths referenced as keys in `branch_links`. */
  branchLinkPaths: string[];
  noteCount: number;
  /** True when any affected file has sticky notes or a `.folionote` sidecar. */
  hasNoteSidecar: boolean;
}

function normalizePath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function emptyImpact(): DeletionImpact {
  return {
    fileCount: 0,
    mapRefs: [],
    formulaRefs: [],
    branchLinkPaths: [],
    noteCount: 0,
    hasNoteSidecar: false,
  };
}

function buildImpact(
  project: NarrativeProjectAST,
  files: readonly ScriptFileAST[],
  folderPaths?: readonly string[]
): DeletionImpact {
  if (files.length === 0 && (!folderPaths || folderPaths.length === 0)) {
    return emptyImpact();
  }
  const filePaths = new Set(
    files.map((file) => normalizePath(file.repoPath)).filter(Boolean)
  );
  const normalizedFolderPaths = new Set(
    (folderPaths ?? []).map(normalizePath).filter(Boolean)
  );

  const mapRefs: DeletionMapRef[] = [];
  for (const [path, doc] of Object.entries(project.folioMaps ?? {})) {
    const linked = doc.nodes.some((node) => {
      if (node.type !== "dialogueFile" && node.type !== "dialogueFolder") {
        return false;
      }
      const data = node.data as { path?: unknown };
      if (typeof data.path !== "string") return false;
      const nodePath = normalizePath(data.path);
      if (node.type === "dialogueFile") return filePaths.has(nodePath);
      return normalizedFolderPaths.has(nodePath);
    });
    if (linked) {
      mapRefs.push({
        path,
        title: doc.title?.trim() || path.split("/").pop() || path,
      });
    }
  }
  mapRefs.sort((a, b) => a.path.localeCompare(b.path));

  const formulaById = new Map<string, DeletionFormulaRef>();
  for (const repoPath of filePaths) {
    for (const ref of findQuestionsReferencingDialogue(
      project.thoughtFormulas,
      repoPath
    )) {
      const existing = formulaById.get(ref.question_id);
      if (existing) {
        existing.count += ref.count;
      } else {
        formulaById.set(ref.question_id, { ...ref });
      }
    }
  }
  const formulaRefs = Array.from(formulaById.values());

  const links = project.thoughtFormulas?.branch_links ?? {};
  const branchLinkPaths = Array.from(
    new Set(
      Object.keys(links)
        .map(normalizePath)
        .filter((path) => path !== "" && filePaths.has(path))
    )
  ).sort();

  let noteCount = 0;
  let hasNoteSidecar = false;
  for (const file of files) {
    const count = file.folioNotes?.notes.length ?? 0;
    noteCount += count;
    if (count > 0 || file.folioNotesBaseline !== undefined) {
      hasNoteSidecar = true;
    }
  }

  return {
    fileCount: files.length,
    mapRefs,
    formulaRefs,
    branchLinkPaths,
    noteCount,
    hasNoteSidecar,
  };
}

/** Impact of deleting one live `.dialogue` file. */
export function getFileDeletionImpact(
  project: NarrativeProjectAST,
  file: Pick<ScriptFileAST, "repoPath">
): DeletionImpact {
  const live =
    Object.values(project.files).find(
      (entry) => entry.repoPath === file.repoPath && !entry.pendingDelete
    ) ?? null;
  return buildImpact(project, live ? [live] : []);
}

/** Impact of deleting a folder with `delete-files` (all live children). */
export function getFolderDeletionImpact(
  project: NarrativeProjectAST,
  folderId: string
): DeletionImpact {
  const folder = project.folders.find((entry) => entry.id === folderId);
  if (!folder) return emptyImpact();
  const subtree = getDescendantFolderIds(project.folders, folderId);
  const files = Object.values(project.files).filter(
    (file) => subtree.has(file.folderId) && !file.pendingDelete
  );
  const folderPaths = project.folders
    .filter((entry) => subtree.has(entry.id))
    .map((entry) => resolveFolderRepoPath(project.targetDialogueDir, entry));
  return buildImpact(project, files, folderPaths);
}
