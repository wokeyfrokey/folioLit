import type {
  BeatNode,
  NarrativeProjectAST,
  ScriptFileAST,
  SemanticUid,
} from "@core/ast/narrative-ast";
import type { SourceSpan } from "@core/ast/source-span";
import {
  diffLineTexts,
  groupLineHunks,
  splitDiffLines,
  type LineDiffHunk,
  type LineDiffRow,
} from "@core/diff/line-diff";
import {
  emptyFolioNoteFile,
  getNoteFilePath,
  serializeFolioNoteFile,
  withScriptRef,
} from "@core/folionote";
import {
  getCastFilePath,
  parseCharacterRegistry,
  serializeCharacterRegistry,
} from "@core/characters";
import {
  LINE_TAGS_FILE_NAME,
  createDefaultLineTagsDocument,
  formatLineTag,
  getLineTagsFilePath,
  parseLineTags,
  serializeLineTags,
} from "@core/line-tags";
import {
  isWeekFlowRowHandle,
  parseFolioMap,
  serializeFolioMap,
  type FolioMapEdge,
  type FolioMapNode,
} from "@core/foliomap";
import {
  THOUGHT_FORMULAS_PATH,
  computeTresDeletions,
  emitAllTresFiles,
} from "@core/thought-formulas";
import { projectThoughtFormulasPending } from "./push-mutations";
import type { DialectDriver } from "@core/ports/dialect-driver.port";

/** Safe human-readable descriptor for every `.foliomap` node type. */
function describeFolioMapNode(
  node: FolioMapNode
): { kind: string; label: string } {
  const data = node.data as unknown as Record<string, unknown>;
  const str = (value: unknown): string =>
    typeof value === "string" ? value : "";
  switch (node.type) {
    case "note":
      return { kind: "note", label: str(data.text) };
    case "dialogueFile":
    case "dialogueFolder":
      return { kind: "portal", label: str(data.label) || str(data.path) };
    case "milestone":
      return {
        kind: "milestone",
        label: `milestone "${
          str(data.label) || str(data.gate) || "Milestone"
        }"`,
      };
    case "hub":
      return { kind: "hub", label: `hub "${str(data.label) || "Hub"}"` };
    case "questionBeat":
      return {
        kind: "question beat",
        label: `question beat "${str(data.questionId)}"`,
      };
    case "comboOutcome":
      return {
        kind: "combo outcome",
        label: `combo outcome "${str(data.questionId)}/${str(data.rowId)}"`,
      };
    default:
      return { kind: "node", label: "" };
  }
}

export interface WorkspaceChangeEntry {
  /** Stable key for React rendering & selection. */
  id: string;
  fileId: string;
  repoPath: string;
  /** Nearest `~ section` title above the edit, or null if in preamble. */
  sectionTitle: string | null;
  /** 1-based line number in the live draft `.dialogue`. */
  lineNumber: number;
  /** Resolved CST beat/section UID if determinable, else null. */
  beatUid: SemanticUid | null;
  /** Human-readable change summary (e.g. "Edited line", "Added dialogue"). */
  summary: string;
  /** Compact single-line preview of removed text, if any. */
  removedLine: string | null;
  /** Compact single-line preview of added text, if any. */
  addedLine: string | null;
}

export interface WorkspaceEditedFile {
  fileId: string;
  repoPath: string;
  fileName: string;
  folderPath: string;
  addedCount: number;
  removedCount: number;
  pendingDelete: boolean;
  changes: WorkspaceChangeEntry[];
  /** Synthetic entries (e.g. the cast file) have no per-file revert action. */
  revertDisabled?: boolean;
  /** Optional compact status badge rendered next to the filename (e.g. emits N .tres). */
  badgeText?: string;
}

export interface WorkspaceChangesIndex {
  editedFileCount: number;
  totalAdded: number;
  totalRemoved: number;
  files: WorkspaceEditedFile[];
}

interface FlatBeatRef {
  uid: SemanticUid;
  kind: BeatNode["kind"] | "title_section";
  sectionTitle: string | null;
  span: SourceSpan;
  beat: BeatNode | null;
}

function extractFolderPath(repoPath: string): string {
  const normalized = repoPath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash > 0 ? normalized.slice(0, lastSlash) : "";
}

function isNonSyntheticSpan(span: SourceSpan): boolean {
  return span.rawText !== "" || span.startLine > 0 || span.endLine > 0;
}

function flattenFileBeats(file: ScriptFileAST): FlatBeatRef[] {
  const refs: FlatBeatRef[] = [];

  const visitBeats = (
    beats: readonly BeatNode[],
    sectionTitle: string | null
  ): void => {
    for (const beat of beats) {
      if (beat.span.deleted) {
        continue;
      }
      refs.push({
        uid: beat.uid,
        kind: beat.kind,
        sectionTitle,
        span: beat.span,
        beat,
      });
      if (beat.kind === "choice_hub") {
        for (const option of beat.options) {
          visitBeats(option.body, sectionTitle);
        }
      } else if (beat.kind === "condition") {
        for (const branch of beat.branches) {
          visitBeats(branch.body, sectionTitle);
        }
      }
    }
  };

  visitBeats(file.preamble, null);
  for (const section of file.sections) {
    refs.push({
      uid: section.uid,
      kind: "title_section",
      sectionTitle: section.title,
      span: section.span,
      beat: null,
    });
    visitBeats(section.body, section.title);
  }

  return refs;
}

/**
 * Finds the nearest `~ section` header above (or on) `draftLineNumber` (1-based).
 */
function findNearestSectionTitle(
  draftLines: readonly string[],
  draftLineNumber: number
): string | null {
  const startIdx = Math.min(
    Math.max(0, draftLineNumber - 1),
    draftLines.length - 1
  );
  for (let i = startIdx; i >= 0; i -= 1) {
    const line = draftLines[i] ?? "";
    const match = /^\s*~\s+(.+?)\s*$/.exec(line);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return null;
}

function beatMatchesLineText(beat: BeatNode, lineText: string): boolean {
  const trimmed = lineText.trim();
  if (!trimmed) return false;
  switch (beat.kind) {
    case "dialogue_line":
      return trimmed.includes(beat.text) || (beat.speaker !== "" && trimmed.startsWith(`${beat.speaker}:`));
    case "portal_jump":
      return trimmed.includes(beat.targetRaw);
    case "function_call":
      return trimmed.includes(beat.callee);
    case "condition":
      return (
        trimmed.startsWith("if ") ||
        trimmed.startsWith("elif ") ||
        trimmed === "else:" ||
        trimmed.startsWith("%")
      );
    case "choice_hub":
      return beat.options.some((opt) => opt.text && trimmed.includes(opt.text));
    case "end_terminal":
      return trimmed.startsWith("=> END");
    default:
      return false;
  }
}

function resolveBeatRefForHunk(
  refs: readonly FlatBeatRef[],
  sectionTitle: string | null,
  oldLineNumber: number | null,
  newLineNumber: number,
  addedLines: readonly string[]
): FlatBeatRef | null {
  // 1. Prefer an exact non-synthetic SourceSpan match (prefer innermost beat over container/section).
  const candidateZeroLines: number[] = [];
  if (oldLineNumber !== null && oldLineNumber > 0) {
    candidateZeroLines.push(oldLineNumber - 1);
  }
  if (newLineNumber > 0) {
    candidateZeroLines.push(newLineNumber - 1);
  }

  for (const zeroLine of candidateZeroLines) {
    let best: FlatBeatRef | null = null;
    for (const ref of refs) {
      if (!isNonSyntheticSpan(ref.span)) continue;
      if (zeroLine >= ref.span.startLine && zeroLine <= ref.span.endLine) {
        // Prefer leaf beats over title_section or container beats (tighter span).
        if (
          !best ||
          (best.kind === "title_section" && ref.kind !== "title_section") ||
          ref.span.endLine - ref.span.startLine <=
            best.span.endLine - best.span.startLine
        ) {
          best = ref;
        }
      }
    }
    if (best) {
      return best;
    }
  }

  // 2. Fallback for newly inserted synthetic beats (span 0..0): match dirty beats in same section.
  const primaryAdded = addedLines.find((l) => l.trim() !== "") ?? "";
  if (primaryAdded) {
    for (const ref of refs) {
      if (ref.sectionTitle !== sectionTitle || !ref.beat) continue;
      if (ref.span.dirty && beatMatchesLineText(ref.beat, primaryAdded)) {
        return ref;
      }
    }
  }

  // 3. Last resort: if we know the sectionTitle, resolve to the section header itself.
  if (sectionTitle) {
    const sectionRef = refs.find(
      (ref) => ref.kind === "title_section" && ref.sectionTitle === sectionTitle
    );
    if (sectionRef) {
      return sectionRef;
    }
  }

  return null;
}

function summarizeHunk(
  addedLines: readonly string[],
  removedLines: readonly string[],
  matchedRef: FlatBeatRef | null
): string {
  const firstAdded = addedLines.find((l) => l.trim() !== "")?.trim() ?? "";
  const firstRemoved = removedLines.find((l) => l.trim() !== "")?.trim() ?? "";
  const kind = matchedRef?.kind ?? null;

  if (removedLines.length > 0 && addedLines.length > 0) {
    if (kind === "portal_jump" || firstAdded.startsWith("=> ")) {
      return "Rewired jump";
    }
    if (
      kind === "condition" ||
      /^(if|elif|else:|%)/.test(firstAdded)
    ) {
      return "Edited condition";
    }
    if (kind === "function_call" || firstAdded.startsWith("do ")) {
      return "Edited function";
    }
    if (kind === "choice_hub" || firstAdded.startsWith("- ")) {
      return "Edited choice";
    }
    return "Edited line";
  }

  if (addedLines.length > 0) {
    if (firstAdded.startsWith("~ ")) {
      return "Added section";
    }
    if (kind === "portal_jump" || firstAdded.startsWith("=> ")) {
      return "Added jump";
    }
    if (
      kind === "condition" ||
      /^(if|elif|else:|%)/.test(firstAdded)
    ) {
      return "Added condition";
    }
    if (kind === "function_call" || firstAdded.startsWith("do ")) {
      return "Added function";
    }
    if (kind === "choice_hub" || firstAdded.startsWith("- ")) {
      return "Added choice";
    }
    return "Added dialogue";
  }

  if (firstRemoved.startsWith("~ ")) {
    return "Removed section";
  }
  if (firstRemoved.startsWith("=> ")) {
    return "Removed jump";
  }
  if (/^(if|elif|else:|%)/.test(firstRemoved)) {
    return "Removed condition";
  }
  return "Removed line";
}

function pickPreviewLine(lines: readonly string[]): string | null {
  if (lines.length === 0) return null;
  const nonEmpty = lines.find((line) => line.trim() !== "");
  return (nonEmpty ?? lines[0] ?? "").trim();
}

/**
 * Computes the nearest 1-based draft line number for each hunk, including pure
 * deletion hunks whose own rows have `newLineNumber === null`.
 */
function resolveDraftLineForHunk(
  hunk: LineDiffHunk,
  allRows: readonly LineDiffRow[],
  draftLineCount: number
): number {
  const direct = hunk.rows.find((r) => r.newLineNumber !== null)?.newLineNumber;
  if (direct !== null && direct !== undefined) {
    return direct;
  }
  const firstRow = hunk.rows[0];
  const idx = firstRow ? allRows.indexOf(firstRow) : -1;
  if (idx >= 0) {
    for (let i = idx - 1; i >= 0; i -= 1) {
      const candidate = allRows[i]?.newLineNumber;
      if (candidate !== null && candidate !== undefined) {
        return Math.min(Math.max(1, draftLineCount), candidate + 1);
      }
    }
  }
  return 1;
}

/**
 * Pure, single-source-of-truth indexer of all local edits across the entire
 * workspace (live CST / emitted draft vs. synced baseline).
 */
export function buildWorkspaceChangesIndex(
  project: NarrativeProjectAST | null,
  dialect: DialectDriver
): WorkspaceChangesIndex {
  if (!project) {
    return {
      editedFileCount: 0,
      totalAdded: 0,
      totalRemoved: 0,
      files: [],
    };
  }

  const editedFiles: WorkspaceEditedFile[] = [];
  let totalAdded = 0;
  let totalRemoved = 0;

  const sortedFiles = Object.values(project.files).sort((a, b) =>
    a.repoPath.localeCompare(b.repoPath)
  );

  for (const file of sortedFiles) {
    if (file.pendingDelete) {
      const baselineLines = splitDiffLines(file.baselineText ?? "");
      const removedCount = baselineLines.length;
      totalRemoved += removedCount;
      editedFiles.push({
        fileId: file.fileId,
        repoPath: file.repoPath,
        fileName: file.fileName,
        folderPath: extractFolderPath(file.repoPath),
        addedCount: 0,
        removedCount,
        pendingDelete: true,
        changes: [
          {
            id: `${file.fileId}::pending_delete`,
            fileId: file.fileId,
            repoPath: file.repoPath,
            sectionTitle: null,
            lineNumber: 1,
            beatUid: null,
            summary: "Deleted script",
            removedLine: pickPreviewLine(baselineLines),
            addedLine: null,
          },
        ],
      });
      continue;
    }

    const draftText = dialect.emitNonDestructiveFile(file, project);
    const baselineText =
      file.baselineText !== undefined
        ? file.baselineText
        : file.dirty
          ? ""
          : draftText;

    const diff = diffLineTexts(baselineText, draftText);
    const renamed = !!file.renamedFromPath;
    const notesPublishedPath = file.repoPath;
    const notesDirty =
      (file.folioNotes !== undefined && file.folioNotes.notes.length > 0) ||
      file.folioNotesBaseline !== undefined
        ? serializeFolioNoteFile(
            withScriptRef(
              file.folioNotes ?? emptyFolioNoteFile(notesPublishedPath),
              notesPublishedPath
            )
          ) !== file.folioNotesBaseline
        : false;

    if (diff.unchanged && !renamed && !notesDirty) {
      continue;
    }

    const draftLines = splitDiffLines(draftText);
    const hunks = groupLineHunks(diff, 0);
    const beatRefs = flattenFileBeats(file);

    const changes: WorkspaceChangeEntry[] = [];
    if (renamed) {
      changes.push({
        id: `${file.fileId}::renamed`,
        fileId: file.fileId,
        repoPath: file.repoPath,
        sectionTitle: null,
        lineNumber: 1,
        beatUid: null,
        summary: `Renamed from ${file.renamedFromPath!.split("/").pop() ?? file.renamedFromPath}`,
        removedLine: file.renamedFromPath ?? null,
        addedLine: file.repoPath,
      });
    }
    if (notesDirty) {
      const count = file.folioNotes?.notes.length ?? 0;
      changes.push({
        id: `${file.fileId}::notes`,
        fileId: file.fileId,
        repoPath: getNoteFilePath(file.repoPath),
        sectionTitle: null,
        lineNumber: 1,
        beatUid: null,
        summary:
          count === 0
            ? "Removed sticky notes"
            : `Updated ${count} sticky note${count === 1 ? "" : "s"}`,
        removedLine: null,
        addedLine: null,
      });
    }

    const hunkChanges = hunks.map((hunk) => {
      const addedLines = hunk.rows
        .filter((r) => r.kind === "add")
        .map((r) => r.content);
      const removedLines = hunk.rows
        .filter((r) => r.kind === "remove")
        .map((r) => r.content);

      const lineNumber = resolveDraftLineForHunk(
        hunk,
        diff.rows,
        draftLines.length
      );
      const oldLineNumber =
        hunk.rows.find((r) => r.oldLineNumber !== null)?.oldLineNumber ?? null;

      const sectionTitle = findNearestSectionTitle(draftLines, lineNumber);
      const matchedRef = resolveBeatRefForHunk(
        beatRefs,
        sectionTitle,
        oldLineNumber,
        lineNumber,
        addedLines
      );

      return {
        id: `${file.fileId}::${hunk.id}`,
        fileId: file.fileId,
        repoPath: file.repoPath,
        sectionTitle,
        lineNumber,
        beatUid: matchedRef?.uid ?? null,
        summary: summarizeHunk(addedLines, removedLines, matchedRef),
        removedLine: pickPreviewLine(removedLines),
        addedLine: pickPreviewLine(addedLines),
      };
    });
    changes.push(...hunkChanges);

    totalAdded += diff.additions;
    totalRemoved += diff.deletions;

    editedFiles.push({
      fileId: file.fileId,
      repoPath: file.repoPath,
      fileName: file.fileName,
      folderPath: extractFolderPath(file.repoPath),
      addedCount: diff.additions,
      removedCount: diff.deletions,
      pendingDelete: false,
      changes,
    });
  }

  // --- Workspace cast (`characters.foliocast`) synthetic entry ---
  const castPath = getCastFilePath(project.targetDialogueDir);
  const liveCast = project.characterRegistry;
  const liveSerialized =
    liveCast && liveCast.characters.length > 0
      ? serializeCharacterRegistry(liveCast)
      : null;
  const castDirty =
    liveSerialized !== project.characterRegistryBaseline &&
    (liveSerialized !== null || project.characterRegistryBaseline !== undefined);
  if (castDirty) {
    const baseCast = parseCharacterRegistry(project.characterRegistryBaseline);
    const liveList = liveCast?.characters ?? [];
    const baseNames = new Set(baseCast.characters.map((c) => c.name.toLowerCase()));
    const renamedIds = new Set(
      liveList
        .filter((c) => {
          const prev = baseCast.characters.find((b) => b.id === c.id);
          return prev !== undefined && prev.name !== c.name;
        })
        .map((c) => c.id)
    );
    const castChanges: WorkspaceChangeEntry[] = [];
    for (const c of liveList) {
      const prev = baseCast.characters.find((b) => b.id === c.id);
      if (prev && prev.name !== c.name) {
        castChanges.push({
          id: `cast::rename-${c.id}`,
          fileId: "cast",
          repoPath: castPath,
          sectionTitle: null,
          lineNumber: 1,
          beatUid: null,
          summary: `Renamed character ${prev.name} → ${c.name}`,
          removedLine: prev.name,
          addedLine: c.name,
        });
      } else if (!baseNames.has(c.name.toLowerCase()) && !renamedIds.has(c.id)) {
        castChanges.push({
          id: `cast::add-${c.id}`,
          fileId: "cast",
          repoPath: castPath,
          sectionTitle: null,
          lineNumber: 1,
          beatUid: null,
          summary: `Added character ${c.name}`,
          removedLine: null,
          addedLine: c.name,
        });
      }
    }
    for (const c of baseCast.characters) {
      const kept = liveList.some(
        (l) => l.id === c.id || l.name.toLowerCase() === c.name.toLowerCase()
      );
      if (!kept && !renamedIds.has(c.id)) {
        castChanges.push({
          id: `cast::remove-${c.id}`,
          fileId: "cast",
          repoPath: castPath,
          sectionTitle: null,
          lineNumber: 1,
          beatUid: null,
          summary: `Removed character ${c.name}`,
          removedLine: c.name,
          addedLine: null,
        });
      }
    }
    if (castChanges.length > 0) {
      const addedCount = castChanges.filter(
        (c) => !c.summary.startsWith("Removed")
      ).length;
      const removedCount = castChanges.filter((c) =>
        c.summary.startsWith("Removed")
      ).length;
      totalAdded += addedCount;
      totalRemoved += removedCount;
      editedFiles.push({
        fileId: "cast",
        repoPath: castPath,
        fileName: "characters.foliocast",
        folderPath: extractFolderPath(castPath),
        addedCount,
        removedCount,
        pendingDelete: liveSerialized === null,
        changes: castChanges,
        revertDisabled: false,
      });
    }
  }

  // --- Repo-global structured dialogue tags (`tags.foliotags`) synthetic entry ---
  const tagsPath = getLineTagsFilePath(project.targetDialogueDir);
  const liveTags = project.lineTags;
  const liveTagsSerialized = liveTags ? serializeLineTags(liveTags) : null;
  const defaultTagsSerialized = serializeLineTags(
    createDefaultLineTagsDocument()
  );
  const tagsPending =
    project.lineTagsBaseline === undefined
      ? liveTagsSerialized !== null &&
        liveTagsSerialized !== defaultTagsSerialized
      : liveTagsSerialized !== project.lineTagsBaseline;
  if (tagsPending) {
    const baseTags = project.lineTagsBaseline
      ? parseLineTags(project.lineTagsBaseline)
      : createDefaultLineTagsDocument();
    const liveDoc = liveTags ?? createDefaultLineTagsDocument();
    const tagChanges: WorkspaceChangeEntry[] = [];
    const baseTypes = new Map(baseTags.types.map((t) => [t.id, t]));
    const liveTypes = new Map(liveDoc.types.map((t) => [t.id, t]));
    for (const t of liveDoc.types) {
      const prev = baseTypes.get(t.id);
      if (!prev) {
        tagChanges.push({
          id: `line-tags::add-type-${t.id}`,
          fileId: "line-tags",
          repoPath: tagsPath,
          sectionTitle: "Tag Types",
          lineNumber: 1,
          beatUid: null,
          summary: `Added tag type ${t.key}:`,
          removedLine: null,
          addedLine: `${t.label} (${t.key}:)`,
        });
      } else if (
        prev.key !== t.key ||
        prev.label !== t.label ||
        (prev.color ?? "") !== (t.color ?? "") ||
        (prev.description ?? "") !== (t.description ?? "")
      ) {
        tagChanges.push({
          id: `line-tags::edit-type-${t.id}`,
          fileId: "line-tags",
          repoPath: tagsPath,
          sectionTitle: "Tag Types",
          lineNumber: 1,
          beatUid: null,
          summary: `Edited tag type ${t.key}:`,
          removedLine: `${prev.label} (${prev.key}:)`,
          addedLine: `${t.label} (${t.key}:)`,
        });
      }
    }
    for (const prev of baseTags.types) {
      if (!liveTypes.has(prev.id)) {
        tagChanges.push({
          id: `line-tags::remove-type-${prev.id}`,
          fileId: "line-tags",
          repoPath: tagsPath,
          sectionTitle: "Tag Types",
          lineNumber: 1,
          beatUid: null,
          summary: `Removed tag type ${prev.key}:`,
          removedLine: `${prev.label} (${prev.key}:)`,
          addedLine: null,
        });
      }
    }

    const basePresets = new Map(baseTags.tags.map((p) => [p.id, p]));
    const livePresets = new Map(liveDoc.tags.map((p) => [p.id, p]));
    for (const p of liveDoc.tags) {
      const prev = basePresets.get(p.id);
      const formatted = formatLineTag(p.typeKey, p.value) ?? p.value;
      if (!prev) {
        tagChanges.push({
          id: `line-tags::add-preset-${p.id}`,
          fileId: "line-tags",
          repoPath: tagsPath,
          sectionTitle: "Canonical Tags",
          lineNumber: 1,
          beatUid: null,
          summary: `Added tag preset`,
          removedLine: null,
          addedLine: `[#${formatted}]`,
        });
      } else if (
        prev.typeKey !== p.typeKey ||
        prev.value !== p.value ||
        (prev.description ?? "") !== (p.description ?? "")
      ) {
        const prevFmt = formatLineTag(prev.typeKey, prev.value) ?? prev.value;
        tagChanges.push({
          id: `line-tags::edit-preset-${p.id}`,
          fileId: "line-tags",
          repoPath: tagsPath,
          sectionTitle: "Canonical Tags",
          lineNumber: 1,
          beatUid: null,
          summary: `Edited tag preset`,
          removedLine: `[#${prevFmt}]`,
          addedLine: `[#${formatted}]`,
        });
      }
    }
    for (const prev of baseTags.tags) {
      if (!livePresets.has(prev.id)) {
        const prevFmt = formatLineTag(prev.typeKey, prev.value) ?? prev.value;
        tagChanges.push({
          id: `line-tags::remove-preset-${prev.id}`,
          fileId: "line-tags",
          repoPath: tagsPath,
          sectionTitle: "Canonical Tags",
          lineNumber: 1,
          beatUid: null,
          summary: `Removed tag preset`,
          removedLine: `[#${prevFmt}]`,
          addedLine: null,
        });
      }
    }
    if (tagChanges.length === 0 && liveTagsSerialized !== null) {
      tagChanges.push({
        id: "line-tags::init",
        fileId: "line-tags",
        repoPath: tagsPath,
        sectionTitle: null,
        lineNumber: 1,
        beatUid: null,
        summary: "Saved tags.foliotags",
        removedLine: null,
        addedLine: `${liveDoc.types.length} tag types`,
      });
    }
    if (tagChanges.length > 0) {
      const addedCount = tagChanges.filter((c) => c.addedLine !== null).length;
      const removedCount = tagChanges.filter(
        (c) => c.removedLine !== null && c.addedLine === null
      ).length;
      totalAdded += addedCount;
      totalRemoved += removedCount;
      editedFiles.push({
        fileId: "line-tags",
        repoPath: tagsPath,
        fileName: LINE_TAGS_FILE_NAME,
        folderPath: extractFolderPath(tagsPath),
        addedCount,
        removedCount,
        pendingDelete: liveTagsSerialized === null,
        changes: tagChanges,
        revertDisabled: false,
      });
    }
  }

  // --- Story maps (`.foliomap`) synthetic entries ---
  for (const [path, doc] of Object.entries(project.folioMaps ?? {})) {
    const rawBaseline = project.folioMapsBaseline?.[path];
    const liveSerialized = serializeFolioMap(doc);
    if (liveSerialized === rawBaseline) continue;
    const baseDoc = parseFolioMap(rawBaseline, path);
    const baseNodes = new Map(baseDoc.nodes.map((n) => [n.id, n]));
    const liveNodeIds = new Set(doc.nodes.map((n) => n.id));
    const mapChanges: WorkspaceChangeEntry[] = [];
    let mapAdded = 0;
    let mapRemoved = 0;
    let mapChangeSeq = 0;
    const brief = (s: string | null | undefined) => {
      if (typeof s !== "string") return "";
      return s.length > 40
        ? `${s.slice(0, 37)}…`
        : s.replace(/\s+/g, " ").trim();
    };
    const describeEdge = (edge: FolioMapEdge): string => {
      const parts: string[] = [];
      if (edge.label) parts.push(brief(edge.label));
      if (isWeekFlowRowHandle(edge.sourceHandle)) {
        parts.push(`[${edge.sourceHandle}]`);
      }
      if (edge.isLoopBack === true || edge.role === "loop_back") {
        parts.push("[loop]");
      }
      return parts.length > 0 ? parts.join(" ") : "connection";
    };
    const push = (kind: string, text: string, removed: string | null, added: string | null) => {
      if (added !== null) mapAdded += 1;
      else mapRemoved += 1;
      mapChanges.push({
        id: `map:${path}::${kind}-${mapChangeSeq++}`,
        fileId: `map:${path}`,
        repoPath: path,
        sectionTitle: doc.title,
        lineNumber: 1,
        beatUid: null,
        summary: text,
        removedLine: removed,
        addedLine: added,
      });
    };
    if (rawBaseline !== undefined) {
      if (baseDoc.title !== doc.title) {
        push("title", "Renamed map title", brief(baseDoc.title), brief(doc.title));
      }
      const prevMode = baseDoc.mode ?? "agnostic";
      const nextMode = doc.mode ?? "agnostic";
      if (prevMode !== nextMode) {
        push("mode", "Changed map mode", prevMode, nextMode);
      }
    }
    for (const node of doc.nodes) {
      const prev = baseNodes.get(node.id);
      const desc = describeFolioMapNode(node);
      if (!prev) {
        push("add", `Added ${desc.kind} to map`, null, brief(desc.label));
        continue;
      }
      const prevDesc = describeFolioMapNode(prev);
      const moved =
        prev.position.x !== node.position.x || prev.position.y !== node.position.y;
      const mutated = JSON.stringify(prev.data) !== JSON.stringify(node.data);
      if (mutated) {
        if (node.type === "questionBeat" && prev.type === "questionBeat") {
          const prevData = prev.data as { questionId?: string; collapsed?: boolean };
          const nextData = node.data as { questionId?: string; collapsed?: boolean };
          const wasCollapsed = Boolean(prevData.collapsed);
          const isCollapsed = Boolean(nextData.collapsed);
          if (prevData.questionId === nextData.questionId && wasCollapsed !== isCollapsed) {
            push(
              "collapse",
              isCollapsed ? "Collapsed question beat" : "Expanded question beat",
              `${brief(prevDesc.label)} (${wasCollapsed ? "collapsed" : "expanded"})`,
              `${brief(desc.label)} (${isCollapsed ? "collapsed" : "expanded"})`
            );
            continue;
          }
        }
        push("edit", `Edited map node`, brief(prevDesc.label), brief(desc.label));
      } else if (moved) {
        mapChanges.push({
          id: `map:${path}::move-${node.id}`,
          fileId: `map:${path}`,
          repoPath: path,
          sectionTitle: doc.title,
          lineNumber: 1,
          beatUid: null,
          summary: `Moved map node`,
          removedLine: null,
          addedLine: null,
        });
      }
    }
    for (const [id, prev] of baseNodes) {
      if (!liveNodeIds.has(id)) {
        push("remove", `Removed map node`, brief(describeFolioMapNode(prev).label), null);
      }
    }
    const baseEdges = new Map(baseDoc.edges.map((e) => [e.id, e]));
    const liveEdgeIds = new Set(doc.edges.map((e) => e.id));
    for (const e of doc.edges) {
      const prev = baseEdges.get(e.id);
      if (!prev) {
        push("edge", `Linked map nodes`, null, describeEdge(e));
        continue;
      }
      if (
        (prev.label ?? "") !== (e.label ?? "") ||
        (prev.sourceHandle ?? "") !== (e.sourceHandle ?? "") ||
        (prev.targetHandle ?? "") !== (e.targetHandle ?? "") ||
        Boolean(prev.isLoopBack) !== Boolean(e.isLoopBack) ||
        (prev.role ?? "") !== (e.role ?? "")
      ) {
        push("edge-edit", "Edited connection", describeEdge(prev), describeEdge(e));
      }
    }
    for (const e of baseDoc.edges) {
      if (!liveEdgeIds.has(e.id)) {
        push("edge", "Unlinked map nodes", describeEdge(e), null);
      }
    }
    if (rawBaseline === undefined && mapChanges.length === 0) {
      const fileName = path.split("/").pop() ?? path;
      push(
        "create",
        doc.mode === "week_flow" ? "Created Week Template" : "Created Story Map",
        null,
        brief(doc.title || fileName)
      );
    }
    if (mapChanges.length > 0) {
      totalAdded += mapAdded;
      totalRemoved += mapRemoved;
      editedFiles.push({
        fileId: `map:${path}`,
        repoPath: path,
        fileName: path.split("/").pop() ?? path,
        folderPath: extractFolderPath(path),
        addedCount: mapAdded,
        removedCount: mapRemoved,
        pendingDelete: false,
        changes: mapChanges,
        // Revert restores the synced baseline map (same parity as cast /
        // thought_formulas); per-map canvas undo history stays separate.
        revertDisabled: false,
      });
    }
  }

  // --- Thought Connections (`thought_formulas.folioformula`) synthetic entry ---
  if (projectThoughtFormulasPending(project) && project.thoughtFormulas) {
    const doc = project.thoughtFormulas;
    const emitted = emitAllTresFiles(doc, project.existingTresMeta);
    const deletions = computeTresDeletions(
      new Set(emitted.map((f) => f.repoPath)),
      project.existingTresMeta,
      doc.export_settings.dataRootDir
    );
    const totalCount = emitted.length;
    const formulaChanges: WorkspaceChangeEntry[] = [
      {
        id: "thought-formulas::summary",
        fileId: "thought-formulas",
        repoPath: THOUGHT_FORMULAS_PATH,
        sectionTitle: null,
        lineNumber: 1,
        beatUid: null,
        summary: `Updated Thought Connections (${doc.thoughts.length} thought${doc.thoughts.length === 1 ? "" : "s"}, ${doc.questions.length} question${doc.questions.length === 1 ? "" : "s"})`,
        removedLine: null,
        addedLine:
          deletions.length > 0
            ? `emits ${totalCount} .tres, prunes ${deletions.length} stale`
            : `emits ${totalCount} .tres on push`,
      },
    ];
    totalAdded += totalCount;
    totalRemoved += deletions.length;
    editedFiles.push({
      fileId: "thought-formulas",
      repoPath: THOUGHT_FORMULAS_PATH,
      fileName: THOUGHT_FORMULAS_PATH,
      folderPath: "",
      addedCount: totalCount,
      removedCount: deletions.length,
      pendingDelete: false,
      changes: formulaChanges,
      revertDisabled: false,
      badgeText: `emits ${totalCount} .tres on push`,
    });
  }

  return {
    editedFileCount: editedFiles.length,
    totalAdded,
    totalRemoved,
    files: editedFiles,
  };
}
