/**
 * Pure helpers for the File System Gallery (`#/files`). Kept outside React so
 * preview extraction, filename splitting, and link lookup are unit-testable.
 */
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import {
  getDescendantFolderIds,
  isDefaultFolder,
  isGitKeepFileName,
  normalizeParentFolderId,
  type ScriptFolder,
} from "@core/ast/folder-model";
import { stripBBCode } from "@drivers/dialects/godot-nathan-hoad/bbcode-utils";

export interface ScriptNameParts {
  base: string;
  extension: string;
}

/** Splits `Gab's Old Diary (Week1).dialogue` into readable base + suffix. */
export function splitScriptFileName(fileName: string): ScriptNameParts {
  if (/\.dialogue$/i.test(fileName)) {
    const base = fileName.slice(0, -".dialogue".length);
    if (base.trim() !== "") {
      return { base, extension: fileName.slice(base.length) };
    }
  }
  return { base: fileName, extension: "" };
}

export interface ScriptCardMeta {
  previewSnippet: string;
  lineCount: number;
  beatCount: number;
  speakers: string[];
}

/**
 * Extracts the writer-facing card metadata from a parsed script: BBCode-free
 * first dialogue lines, dialogue-line count, total beat count and speakers.
 */
export function extractScriptCardMeta(
  file: Pick<ScriptFileAST, "sections">,
  maxPreviewLines = 3
): ScriptCardMeta {
  const speakers: string[] = [];
  const seenSpeakers = new Set<string>();
  const previewLines: string[] = [];
  let lineCount = 0;
  let beatCount = 0;

  const walk = (beats: readonly BeatNode[]): void => {
    for (const beat of beats) {
      beatCount += 1;
      if (beat.kind === "dialogue_line") {
        lineCount += 1;
        const speaker = beat.speaker.trim();
        if (speaker && !seenSpeakers.has(speaker.toLowerCase())) {
          seenSpeakers.add(speaker.toLowerCase());
          speakers.push(speaker);
        }
        if (previewLines.length < maxPreviewLines) {
          const raw = [beat.text, ...beat.continuationLines].join(" ");
          const clean = stripBBCode(raw).replace(/\s+/g, " ").trim();
          if (clean) previewLines.push(clean);
        }
      } else if (beat.kind === "choice_hub") {
        for (const option of beat.options) walk(option.body);
      } else if (beat.kind === "condition") {
        for (const branch of beat.branches) walk(branch.body);
      }
    }
  };

  for (const section of file.sections) walk(section.body);
  return {
    previewSnippet: previewLines.join(" "),
    lineCount,
    beatCount,
    speakers,
  };
}

export interface ScriptLinkInfo {
  mapCount: number;
  formulaCount: number;
  total: number;
}

/** Counts Story Map portals and Thought Connection rows pointing at `repoPath`. */
export function scriptLinkInfo(
  project: {
    folioMaps?: Record<
      string,
      { nodes: readonly { type: string; data: unknown }[] }
    >;
    thoughtFormulas?: {
      questions: readonly {
        combinations: readonly { dialoguePath: string }[];
      }[];
    };
  },
  repoPath: string
): ScriptLinkInfo {
  const target = repoPath.replace(/\\/g, "/").trim();
  if (!target) return { mapCount: 0, formulaCount: 0, total: 0 };
  let mapCount = 0;
  for (const doc of Object.values(project.folioMaps ?? {})) {
    const linked = doc.nodes.some((node) => {
      if (node.type !== "dialogueFile" && node.type !== "dialogueFolder") {
        return false;
      }
      const data = node.data as { path?: unknown };
      return (
        typeof data.path === "string" &&
        data.path.replace(/\\/g, "/").trim() === target
      );
    });
    if (linked) mapCount += 1;
  }
  let formulaCount = 0;
  for (const q of project.thoughtFormulas?.questions ?? []) {
    for (const row of q.combinations) {
      if (row.dialoguePath.replace(/\\/g, "/").trim() === target) {
        formulaCount += 1;
      }
    }
  }
  return { mapCount, formulaCount, total: mapCount + formulaCount };
}

export interface StoryMapRef {
  path: string;
  title: string;
}

/** Lists Story Maps with a `dialogueFile` portal pointing at `repoPath`. */
export function storyMapRefsForScript(
  project: {
    folioMaps?: Record<
      string,
      {
        title?: string;
        nodes: readonly { type: string; data: unknown }[];
      }
    >;
  },
  repoPath: string
): StoryMapRef[] {
  const target = repoPath.replace(/\\/g, "/").trim();
  if (!target) return [];
  const refs: StoryMapRef[] = [];
  for (const [path, doc] of Object.entries(project.folioMaps ?? {})) {
    const linked = doc.nodes.some((node) => {
      if (node.type !== "dialogueFile") return false;
      const data = node.data as { path?: unknown };
      return (
        typeof data.path === "string" &&
        data.path.replace(/\\/g, "/").trim() === target
      );
    });
    if (linked) {
      refs.push({ path, title: doc.title?.trim() || path.split("/").pop() || path });
    }
  }
  return refs.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Counts non-pending-deleted scripts inside one folder. When `folders` is
 * supplied the count is recursive across the folder's nested descendants.
 */
export function countFolderScripts(
  files: Readonly<
    Record<
      string,
      Pick<ScriptFileAST, "folderId" | "pendingDelete"> & { fileName?: string }
    >
  >,
  folderId: string,
  folders?: readonly ScriptFolder[]
): number {
  const scope = folders
    ? getDescendantFolderIds(folders, folderId)
    : new Set([folderId]);
  let count = 0;
  for (const file of Object.values(files)) {
    if (
      scope.has(file.folderId) &&
      !file.pendingDelete &&
      !(file.fileName && isGitKeepFileName(file.fileName))
    ) {
      count += 1;
    }
  }
  return count;
}

export function countFolderChildren(
  folders: readonly ScriptFolder[],
  parentFolderId: string | null
): { folderCount: number; scriptCount: number; folders: ScriptFolder[] } {
  const parent = normalizeParentFolderId(parentFolderId);
  const children = folders
    .filter(
      (f) => !isDefaultFolder(f) && normalizeParentFolderId(f.parentId) === parent
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return { folderCount: children.length, scriptCount: 0, folders: children };
}

/** Human-readable nested folder path (`Week 1 / Jas`). */
export function folderPathLabel(
  folders: readonly ScriptFolder[],
  folderId: string | null | undefined
): string {
  if (!folderId || folderId === "__default__") return "Default";
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(folderId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    parts.unshift(current.name);
    const parentId = normalizeParentFolderId(current.parentId);
    current = parentId ? byId.get(parentId) : undefined;
  }
  return parts.length > 0 ? parts.join(" / ") : "Default";
}

/** Display name for a folder (Default folder is always labelled "Default"). */
export function folderDisplayName(folder: {
  id: string;
  name: string;
  isDefault?: boolean;
}): string {
  return folder.id === "__default__" || folder.isDefault ? "Default" : folder.name;
}
