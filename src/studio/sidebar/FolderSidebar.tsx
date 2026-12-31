import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FileText,
  FolderPlus,
  LayoutGrid,
  Map as MapIcon,
  Sparkles,
  Tag,
  Users,
} from "lucide-react";
import {
  DEFAULT_FOLDER_ID,
  DIALOGUE_EXTENSION,
  createFolder,
  folderDeleteImpact,
  isDefaultFolder,
  normalizeParentFolderId,
  resolveFolderRepoPath,
  validateScriptFileName,
  validateScriptPathInput,
  type ScriptFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import type { CharacterRegistryFile } from "@core/characters";
import type { FolioMapDocument, FolioMapMode } from "@core/foliomap";
import { SidebarConfirmDialog } from "./SidebarConfirmDialog";
import { CastRegistryModal } from "../cast/CastRegistryModal";
import { MapCreateControl } from "../foliomap/MapCreateControl";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";
import { setDialogueDragPayload } from "../utils/dialogue-drag";
import { getFileDeletionImpact, getFolderDeletionImpact } from "../utils/deletion-impact";

function splitDialogueName(fileName: string): { base: string; extension: string } {
  if (/\.dialogue$/i.test(fileName)) {
    const base = fileName.slice(0, -".dialogue".length);
    if (base.trim() !== "") {
      return { base, extension: fileName.slice(base.length) };
    }
  }
  return { base: fileName, extension: "" };
}

function countMapQuestions(doc: FolioMapDocument | undefined): number {
  if (!doc) return 0;
  const ids = new Set<string>();
  for (const node of doc.nodes) {
    if (node.type !== "questionBeat" && node.type !== "comboOutcome") continue;
    const qid = (node.data as { questionId?: string }).questionId;
    if (qid) ids.add(qid);
  }
  return ids.size;
}

const PILL_ORDER = ["scripts", "maps", "thoughts"] as const;
type SidebarPill = (typeof PILL_ORDER)[number];
const PILL_LABELS: Record<SidebarPill, string> = {
  scripts: "Scripts",
  maps: "Maps",
  thoughts: "Thoughts",
};

export interface FolderSidebarProps {
  isOpen: boolean;
  onClose?: () => void;
  folders: readonly ScriptFolder[];
  files: Record<string, ScriptFileAST>;
  /** Needed for folder delete-impact counts; folders live on the project. */
  project: NarrativeProjectAST;
  activeFileId: string | null;
  schema: ProjectSchema;
  /** Drives the honest "will hit the branch on next push" modal copy. */
  githubConnected?: boolean;
  onSelectFile: (fileId: string) => void;
  onCreateFolder: (name: string, parentFolderId?: string | null) => void;
  onRenameFolder: (folderId: string, newName: string) => void;
  onDeleteFolder: (folderId: string, mode: "move-to-default" | "delete-files") => void;
  onCreateFile: (folderId: string, fileName: string) => void;
  onRenameFile: (fileId: string, newName: string) => void;
  onDeleteFile: (fileId: string) => void;
  onMoveFile?: (fileId: string, targetFolderId: string | null) => void;
  onMoveFolder?: (folderId: string, targetParentFolderId: string | null) => void;
  /** Workspace cast (`characters.foliocast`); undefined = cast unsupported. */
  characterRegistry?: CharacterRegistryFile;
  onCastAdd: (name: string) => void;
  /**
   * Renames the cast entry; `updateScripts` additionally rewrites every
   * matching dialogue-line speaker across the workspace (undoable per file).
   */
  onCastRename: (id: string, newName: string, updateScripts: boolean) => void;
  onCastDelete: (id: string) => void;
  /** Update a cast entry's StoryState token child mapping (`"gab"`/`"jas"`/null). */
  onCastUpdate: (id: string, patch: { token_child_id?: string | null }) => void;
  /** Dialogue lines across all scripts currently using this speaker name. */
  castUsage: (name: string) => number;
  /** Number of registered structured tag types (`tags.foliotags`). */
  lineTagsCount?: number;
  /** Opens the shared workspace Tags Manager modal. */
  onOpenTagsModal?: () => void;
  /**
   * Story maps (`.foliomap`, v3.0.0 Narrative Architecture). Empty/undefined
   * until the workspace has at least one map.
   */
  folioMaps?: Array<{ path: string; title: string; dirty: boolean; nodes: number }>;
  activeMapPath?: string | null;
  onOpenMap?: (path: string) => void;
  /** Create a new map from a human name + explicit template mode. */
  onCreateMap?: (name: string, mode: FolioMapMode) => void;
  /** Renames a map's display title (path stays stable for refs/diffs). */
  onRenameMap?: (path: string, newTitle: string) => void;
  onDeleteMap?: (path: string) => void;
  /**
   * Set when a map's folder portal asks to reveal a folder here: path is the
   * repo folder path, nonce re-fires the effect for repeat focuses.
   */
  folderFocus?: { path: string; nonce: number } | null;
  /** Thought Connections questions from `thought_formulas.folioformula`. */
  thoughtFormulasQuestions?: Array<{
    question_id: string;
    question_name: string;
    recipeCount: number;
    warningCount: number;
  }>;
  activeQuestionId?: string | null;
  onOpenQuestion?: (questionId: string) => void;
  onCreateQuestion?: (name: string) => void;
  onRenameQuestion?: (questionId: string, newName: string) => void;
  onDeleteQuestion?: (questionId: string) => void;
  /** `branch_links` paths whose Next Question targets a Question being deleted. */
  getQuestionBranchLinkPaths?: (questionId: string) => string[];
  /** True when a `.dialogue` file is registered in `branch_links`. */
  isBranchLinkedFile?: (repoPath: string) => boolean;
  /** Opens `#/thoughts` with the Words & Categories bank visible. */
  onOpenTagBank?: () => void;
  getDialogueFormulaRefs?: (
    repoPath: string
  ) => Array<{ question_id: string; question_name: string; count: number }>;
  /** True while the full-page File System (`#/files`) route is showing. */
  filesRouteActive?: boolean;
  /** Navigates to `#/files`; the sidebar closes itself as a drawer on compact. */
  onOpenFileSystem?: () => void;
}

type ConfirmState =
  | { kind: "file"; fileId: string; fileName: string; repoPath: string }
  | { kind: "folder"; folderId: string; folderName: string; fileCount: number }
  | { kind: "map"; path: string; title: string; nodes: number }
  | { kind: "question"; questionId: string; questionName: string; recipeCount: number }
  | null;

type RowActionSheetState =
  | { kind: "file"; file: ScriptFileAST }
  | { kind: "folder"; folder: ScriptFolder }
  | { kind: "question"; questionId: string; questionName: string; recipeCount: number }
  | { kind: "map"; path: string; title: string; nodes: number }
  | null;

export function FolderSidebar({
  isOpen,
  onClose,
  folders,
  files,
  project,
  activeFileId,
  schema,
  onSelectFile,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onMoveFile,
  onMoveFolder,
  characterRegistry,
  onCastAdd,
  onCastRename,
  onCastDelete,
  onCastUpdate,
  castUsage,
  lineTagsCount,
  onOpenTagsModal,
  folioMaps,
  activeMapPath,
  onOpenMap,
  onCreateMap,
  onRenameMap,
  onDeleteMap,
  folderFocus,
  thoughtFormulasQuestions,
  activeQuestionId,
  onOpenQuestion,
  onCreateQuestion,
  onRenameQuestion,
  onDeleteQuestion,
  getQuestionBranchLinkPaths,
  isBranchLinkedFile,
  onOpenTagBank,
  getDialogueFormulaRefs,
  filesRouteActive = false,
  onOpenFileSystem,
}: FolderSidebarProps) {
  const { isMobile, isTablet } = useViewportMode();
  const isDrawer = isMobile || isTablet;
  const [activePill, setActivePill] = useState<SidebarPill>("scripts");
  const [rowActionSheet, setRowActionSheet] = useState<RowActionSheetState>(null);
  const [search, setSearch] = useState("");
  const [showApiModal, setShowApiModal] = useState(false);
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  /** Set on row dragstart so a drag that ends with a synthetic click never
   *  triggers the click-to-jump workspace navigation. */
  const suppressRowClickRef = useRef(false);
  const beginRowDrag = () => {
    suppressRowClickRef.current = true;
  };
  const endRowDrag = () => {
    window.setTimeout(() => {
      suppressRowClickRef.current = false;
    }, 0);
  };
  /* Header create flow: null | "file" | "folder" inline input rows. */
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  /** Undefined = active context; string/null = explicit target from a folder action. */
  const [createParentId, setCreateParentId] = useState<string | null | undefined>(
    undefined
  );
  const createInputRef = useRef<HTMLInputElement | null>(null);
  /** Folder selected in the sidebar tree (drives header create context). */
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  /** Collapsed folders in the nested sidebar tree (defaults to expanded). */
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(
    () => new Set()
  );

  /* Thought Connections create/rename state. */
  const [formulaCreating, setFormulaCreating] = useState(false);
  const [formulaDraft, setFormulaDraft] = useState("");
  const [formulaRenamingId, setFormulaRenamingId] = useState<string | null>(null);
  const [formulaRenameDraft, setFormulaRenameDraft] = useState("");

  /* Story Maps create/rename state + folder-reveal focus. */
  const [mapCreating, setMapCreating] = useState(false);
  const [mapRenamingPath, setMapRenamingPath] = useState<string | null>(null);
  const [mapRenameDraft, setMapRenameDraft] = useState("");
  const [highlightedFolder, setHighlightedFolder] = useState<string | null>(null);
  const folderListRef = useRef<HTMLElement | null>(null);
  const dialogueDir = (project?.targetDialogueDir ?? "dialogue").replace(/\/+$/, "");

  useEffect(() => {
    if (!folderFocus) return;
    setActivePill("scripts");
    const normPath = folderFocus.path
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    const lastSegment = normPath.slice(normPath.lastIndexOf("/") + 1);
    const match =
      folders.find((f) => {
        if (isDefaultFolder(f)) return false;
        return (
          resolveFolderRepoPath(project.targetDialogueDir, f) === normPath ||
          f.slug === normPath ||
          f.name === lastSegment ||
          f.slug === lastSegment
        );
      }) ?? null;
    const key = match ? match.id : DEFAULT_FOLDER_ID;
    const el =
      folderListRef.current?.querySelector<HTMLElement>(
        `[data-folder-id="${CSS.escape(key)}"]`
      ) ??
      folderListRef.current?.querySelector<HTMLElement>(
        `[data-folder-slug="${CSS.escape(match?.slug ?? "__default__")}"]`
      );
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedFolder(key);
      const t = setTimeout(() => setHighlightedFolder(null), 1600);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderFocus?.nonce]);

  useEffect(() => {
    if (creating && createInputRef.current) {
      createInputRef.current.focus();
    }
  }, [creating]);

  const defaultFolderId =
    folders.find((f) => f.id === DEFAULT_FOLDER_ID || f.isDefault)?.id ??
    DEFAULT_FOLDER_ID;
  const activeFileFolderId = activeFileId
    ? files[activeFileId]?.folderId ?? null
    : null;
  const contextFolderId =
    selectedFolderId ?? activeFileFolderId ?? defaultFolderId;
  const contextParentFolderId = normalizeParentFolderId(contextFolderId);

  const cancelCreate = () => {
    setCreating(null);
    setCreateValue("");
    setCreateError(null);
    setCreateParentId(undefined);
  };

  const cancelMapCreate = () => {
    setMapCreating(false);
  };

  const cancelFormulaCreate = () => {
    setFormulaCreating(false);
    setFormulaDraft("");
  };

  const commitCreate = () => {
    const value = createValue.trim();
    if (creating === "folder") {
      if (!value) {
        setCreateError("Folder name can't be empty.");
        return;
      }
      const parentForFolder =
        createParentId !== undefined
          ? normalizeParentFolderId(createParentId)
          : contextParentFolderId;
      try {
        createFolder(project, value, parentForFolder);
      } catch (err) {
        setCreateError(
          err instanceof Error ? err.message : "Invalid folder name."
        );
        return;
      }
      onCreateFolder(value, parentForFolder);
      cancelCreate();
      return;
    }
    if (creating === "file") {
      const targetFolderId =
        createParentId !== undefined
          ? createParentId ?? defaultFolderId
          : contextFolderId;
      const error = validateScriptPathInput(value, project, targetFolderId);
      if (error) {
        setCreateError(error);
        return;
      }
      onCreateFile(targetFolderId, value);
      cancelCreate();
    }
  };

  const submitFormulaCreate = () => {
    const clean = formulaDraft.trim();
    if (!clean) return;
    onCreateQuestion?.(clean);
    cancelFormulaCreate();
    if (isDrawer) onClose?.();
  };

  const liveFiles = useMemo(
    () =>
      Object.values(files).filter(
        (f) => !f.pendingDelete && f.fileName.toLowerCase() !== ".gitkeep"
      ),
    [files]
  );
  const normalizedQuery = search.trim().toLowerCase();

  const filteredFiles = useMemo(() => {
    // Pending soft-deletes leave the tree; the ChangesPopover owns their review.
    return liveFiles.filter((f) =>
      normalizedQuery
        ? f.fileName.toLowerCase().includes(normalizedQuery)
        : true
    );
  }, [liveFiles, normalizedQuery]);

  const folderById = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders]
  );

  const childFoldersByParent = useMemo(() => {
    const map = new Map<string | null, ScriptFolder[]>();
    for (const folder of folders) {
      if (isDefaultFolder(folder)) continue;
      const parent = normalizeParentFolderId(folder.parentId);
      const arr = map.get(parent) ?? [];
      arr.push(folder);
      map.set(parent, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    }
    return map;
  }, [folders]);

  const matchingFolderIds = useMemo(() => {
    if (!normalizedQuery) return null;
    const set = new Set<string>();
    const addChain = (folderId: string | null | undefined) => {
      let current = normalizeParentFolderId(folderId);
      const seen = new Set<string>();
      while (current && !seen.has(current)) {
        seen.add(current);
        set.add(current);
        current = normalizeParentFolderId(folderById.get(current)?.parentId);
      }
    };
    for (const folder of folders) {
      if (
        !isDefaultFolder(folder) &&
        folder.name.toLowerCase().includes(normalizedQuery)
      ) {
        addChain(folder.id);
      }
    }
    for (const file of filteredFiles) {
      if (file.folderId !== DEFAULT_FOLDER_ID) addChain(file.folderId);
    }
    return set;
  }, [normalizedQuery, folders, filteredFiles, folderById]);

  const hasScriptMatches = normalizedQuery
    ? filteredFiles.length > 0 ||
      (matchingFolderIds !== null && matchingFolderIds.size > 0)
    : liveFiles.length > 0 || folders.length > 1;

  const filteredMaps = useMemo(() => {
    const maps = folioMaps ?? [];
    if (!normalizedQuery) return maps;
    return maps.filter((m) => {
      const fileName = m.path.split("/").pop() ?? m.path;
      return (
        m.title.toLowerCase().includes(normalizedQuery) ||
        fileName.toLowerCase().includes(normalizedQuery) ||
        m.path.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [folioMaps, normalizedQuery]);

  const existingMapNames = useMemo(
    () =>
      (folioMaps ?? []).flatMap((m) => [
        m.title,
        (m.path.split("/").pop() ?? m.path).replace(/\.foliomap$/i, ""),
      ]),
    [folioMaps]
  );

  const filteredQuestions = useMemo(() => {
    const questions = thoughtFormulasQuestions ?? [];
    if (!normalizedQuery) return questions;
    return questions.filter(
      (q) =>
        q.question_name.toLowerCase().includes(normalizedQuery) ||
        q.question_id.toLowerCase().includes(normalizedQuery)
    );
  }, [thoughtFormulasQuestions, normalizedQuery]);

  const scriptCount = liveFiles.length;
  const mapCount = folioMaps?.length ?? 0;
  const thoughtCount = thoughtFormulasQuestions?.length ?? 0;
  const castCount = characterRegistry?.characters.length ?? 0;
  const pillCounts: Record<SidebarPill, number> = {
    scripts: scriptCount,
    maps: mapCount,
    thoughts: thoughtCount,
  };

  const selectPill = (pill: SidebarPill) => {
    setActivePill(pill);
    setSearch("");
    cancelCreate();
    cancelMapCreate();
    cancelFormulaCreate();
  };

  const filterPlaceholder =
    activePill === "scripts"
      ? "Filter scripts (Cmd/Ctrl + K)..."
      : activePill === "maps"
        ? "Filter maps (Cmd/Ctrl + K)..."
        : "Filter questions (Cmd/Ctrl + K)...";
  const filterAriaLabel =
    activePill === "scripts"
      ? "Filter scripts"
      : activePill === "maps"
        ? "Filter maps"
        : "Filter questions";

  /** Sibling names inside the folder the renamed file lives in. */
  const takenNamesFor = (file: ScriptFileAST): string[] =>
    Object.values(files)
      .filter(
        (f) =>
          f.folderId === file.folderId &&
          f.fileId !== file.fileId &&
          !f.pendingDelete
      )
      .map((f) => f.fileName);

  const startRename = (file: ScriptFileAST) => {
    setRenamingFileId(file.fileId);
    setRenameValue(
      file.fileName.toLowerCase().endsWith(DIALOGUE_EXTENSION)
        ? file.fileName.slice(0, -DIALOGUE_EXTENSION.length)
        : file.fileName
    );
    setRenameError(null);
    setActivePill("scripts");
  };

  useEffect(() => {
    if (renamingFileId && renameInputRef.current) {
      const input = renameInputRef.current;
      input.focus();
      // Select the base name (excluding .dialogue) so typing replaces it.
      input.setSelectionRange(0, input.value.length);
    }
  }, [renamingFileId]);

  const commitRename = (file: ScriptFileAST) => {
    const error = validateScriptFileName(
      renameValue,
      takenNamesFor(file),
      file.fileName
    );
    if (error) {
      setRenameError(error);
      return;
    }
    onRenameFile(file.fileId, renameValue);
    setRenamingFileId(null);
    setRenameError(null);
  };

  const cancelRename = () => {
    setRenamingFileId(null);
    setRenameError(null);
  };

  const commitMapRename = (path: string, currentTitle: string) => {
    const clean = mapRenameDraft.trim();
    setMapRenamingPath(null);
    if (clean && clean !== currentTitle) onRenameMap?.(path, clean);
  };

  const handlePickFile = (fileId: string) => {
    if (suppressRowClickRef.current) return;
    onSelectFile(fileId);
    if (isDrawer) onClose?.();
  };

  const handlePickMap = (path: string) => {
    if (suppressRowClickRef.current) return;
    onOpenMap?.(path);
    if (isDrawer) onClose?.();
  };

  const handlePickQuestion = (questionId: string) => {
    if (suppressRowClickRef.current) return;
    onOpenQuestion?.(questionId);
    if (isDrawer) onClose?.();
  };

  const handleOpenTagBank = () => {
    if (onOpenTagBank) {
      onOpenTagBank();
      if (isDrawer) onClose?.();
      return;
    }
    const target =
      activeQuestionId ?? thoughtFormulasQuestions?.[0]?.question_id ?? null;
    if (target) {
      onOpenQuestion?.(target);
      if (isDrawer) onClose?.();
    }
  };

  if (!isOpen) {
    return null;
  }

  const activeIndex = PILL_ORDER.indexOf(activePill);
  const prevPill = PILL_ORDER[(activeIndex + PILL_ORDER.length - 1) % PILL_ORDER.length]!;
  const nextPill = PILL_ORDER[(activeIndex + 1) % PILL_ORDER.length]!;
  const toggleFolderCollapsed = (folderId: string) => {
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const renderFileRow = (file: ScriptFileAST) => {
    const isActive = file.fileId === activeFileId;
    const isRenaming = renamingFileId === file.fileId;
    const { base, extension } = splitDialogueName(file.fileName);
    return (
      <div
        key={file.fileId}
        data-testid="mss-file-row"
        data-file-id={file.fileId}
        className="group flex w-full items-start justify-between gap-0.5 rounded-lg pr-0.5 text-xs"
        style={
          isActive
            ? {
                background: "var(--mss-pill-portal-bg)",
                color: "var(--mss-pill-portal-ink)",
              }
            : { color: "var(--mss-ink)" }
        }
      >
        {isRenaming ? (
          <div className="min-w-0 flex-1 py-1">
            <input
              ref={renameInputRef}
              type="text"
              value={renameValue}
              data-testid="mss-file-rename-input"
              aria-label="New file name"
              aria-invalid={renameError ? true : undefined}
              onChange={(e) => {
                setRenameValue(e.target.value);
                if (renameError) setRenameError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitRename(file);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelRename();
                }
              }}
              onBlur={() => {
                if (renamingFileId === file.fileId && !renameError) {
                  commitRename(file);
                }
              }}
              className="w-full rounded border px-1.5 py-0.5 text-[16px] outline-none sm:text-xs"
              style={{
                background: "var(--mss-canvas-bg)",
                borderColor: renameError ? "#E11D48" : "var(--mss-border)",
              }}
            />
            {renameError && (
              <p
                data-testid="mss-rename-error"
                className="mt-0.5 px-0.5 text-[10px] leading-snug"
                style={{ color: "#E11D48" }}
              >
                {renameError}
              </p>
            )}
          </div>
        ) : (
          <>
            <button
              type="button"
              draggable
              onDragStart={(e) => {
                beginRowDrag();
                setDialogueDragPayload(e.dataTransfer, {
                  fileId: file.fileId,
                  repoPath: file.repoPath,
                  fileName: file.fileName,
                });
              }}
              onDragEnd={endRowDrag}
              onClick={() => handlePickFile(file.fileId)}
              title={file.fileName}
              className="flex min-h-[36px] min-w-0 flex-1 items-start gap-1.5 rounded-lg px-1.5 py-1 text-left sm:min-h-[32px]"
              style={
                isActive ? { fontWeight: 600, color: "inherit" } : { color: "inherit" }
              }
            >
              <FileText
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
                style={{
                  color: isActive ? "var(--mss-cta)" : "var(--mss-ink-muted)",
                }}
              />
              <span className="min-w-0 flex-1 break-words text-[11.5px] leading-snug line-clamp-2">
                {base}
                {extension && (
                  <span
                    className={
                      isActive
                        ? "ml-1 inline-block rounded px-1 align-middle text-[9px] font-semibold"
                        : "ml-1 inline-block align-middle text-[9px] opacity-50"
                    }
                    style={
                      isActive
                        ? {
                            background: "var(--mss-cta)",
                            color: "var(--mss-cta-ink)",
                          }
                        : undefined
                    }
                  >
                    {extension}
                  </span>
                )}
              </span>
              {file.renamedFromPath && (
                <span
                  title="Renamed — push to update GitHub"
                  aria-label="renamed"
                  className="mt-0.5 shrink-0 text-[9px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  ↦
                </span>
              )}
              {file.folioNotes && file.folioNotes.notes.length > 0 && (
                <span
                  title={`${file.folioNotes.notes.length} sticky note(s)`}
                  aria-label={`${file.folioNotes.notes.length} sticky notes`}
                  className="mt-0.5 shrink-0 text-[9px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  🗒{file.folioNotes.notes.length}
                </span>
              )}
            </button>
            <div className="mss-hover-only-actions flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <button
                type="button"
                title="Rename File"
                aria-label={`Rename ${file.fileName}`}
                data-testid="mss-file-rename-btn"
                onClick={() => startRename(file)}
                className="rounded px-1 text-[10px] hover:opacity-75"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                ✎
              </button>
              <button
                type="button"
                title="Delete File"
                aria-label={`Delete ${file.fileName}`}
                data-testid="mss-file-delete-btn"
                onClick={() =>
                  setConfirm({
                    kind: "file",
                    fileId: file.fileId,
                    fileName: file.fileName,
                    repoPath: file.repoPath,
                  })
                }
                className="rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
              >
                🗑
              </button>
            </div>
            <button
              type="button"
              title={`Actions for ${file.fileName}`}
              aria-label={`More actions for ${file.fileName}`}
              data-testid="mss-file-more-btn"
              onClick={() => setRowActionSheet({ kind: "file", file })}
              className="mss-touch-more-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sm font-bold"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              ⋯
            </button>
          </>
        )}
      </div>
    );
  };

  const renderFolderBlock = (folder: ScriptFolder, depth: number) => {
    const isDefault = isDefaultFolder(folder);
    if (
      normalizedQuery &&
      !isDefault &&
      matchingFolderIds &&
      !matchingFolderIds.has(folder.id)
    ) {
      return null;
    }
    const folderKey = isDefault ? "__default__" : folder.slug;
    const folderRepoPath = isDefault
      ? dialogueDir
      : resolveFolderRepoPath(project.targetDialogueDir, folder);
    const collapsed = collapsedFolderIds.has(folder.id);
    const folderMatchesQuery =
      normalizedQuery !== "" &&
      folder.name.toLowerCase().includes(normalizedQuery);
    const baseFiles = isDefault
      ? liveFiles.filter((f) => f.folderId === DEFAULT_FOLDER_ID)
      : liveFiles.filter((f) => f.folderId === folder.id);
    const folderFiles = normalizedQuery
      ? folderMatchesQuery || (isDefault && matchingFolderIds?.has(DEFAULT_FOLDER_ID))
        ? baseFiles
        : baseFiles.filter((f) =>
            f.fileName.toLowerCase().includes(normalizedQuery)
          )
      : baseFiles;
    const childFolders = isDefault
      ? []
      : childFoldersByParent.get(folder.id) ?? [];
    const isFocused =
      folder.id === contextFolderId || folder.id === activeFileFolderId;
    const isHighlighted = highlightedFolder === folder.id;
    const childDepth = depth + 1;

    return (
      <div
        key={folder.id}
        className="space-y-0.5"
        data-testid="mss-folder-row"
        data-folder-id={folder.id}
        data-folder-slug={folderKey}
        data-folder-path={folderRepoPath}
        style={{ marginLeft: `${depth * 12}px` }}
        onContextMenu={(e) => {
          if (isDefault) return;
          e.preventDefault();
          e.stopPropagation();
          setRowActionSheet({ kind: "folder", folder });
        }}
      >
        <div
          className="group flex items-center justify-between gap-1 rounded-md px-1 py-1 text-xs font-semibold"
          style={{
            background: isHighlighted
              ? "color-mix(in srgb, var(--mss-cta) 18%, transparent)"
              : isFocused
                ? "color-mix(in srgb, var(--mss-cta) 10%, transparent)"
                : undefined,
            outline: isHighlighted ? "1px solid var(--mss-cta)" : undefined,
            borderLeft:
              depth > 0
                ? "1px solid color-mix(in srgb, var(--mss-border) 80%, transparent)"
                : undefined,
          }}
          onDragOver={(e) => {
            const types = Array.from(e.dataTransfer.types);
            if (
              types.includes("application/mss-file-id") ||
              types.includes("application/mss-folder-id")
            ) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (
                types.includes("application/mss-folder-id") &&
                !collapsedFolderIds.has(folder.id)
              ) {
                /* already expanded */
              } else if (
                types.includes("application/mss-folder-id") &&
                collapsedFolderIds.has(folder.id)
              ) {
                setCollapsedFolderIds((prev) => {
                  if (!prev.has(folder.id)) return prev;
                  const next = new Set(prev);
                  next.delete(folder.id);
                  return next;
                });
              }
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const draggedFolderId =
              e.dataTransfer.getData("application/mss-folder-id");
            if (draggedFolderId) {
              if (draggedFolderId !== folder.id) {
                onMoveFolder?.(
                  draggedFolderId,
                  isDefault ? null : folder.id
                );
              }
              return;
            }
            const draggedFileId = e.dataTransfer.getData(
              "application/mss-file-id"
            );
            if (draggedFileId) {
              onMoveFile?.(draggedFileId, folder.id);
            }
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            <button
              type="button"
              aria-label={`${collapsed ? "Expand" : "Collapse"} folder ${folder.name}`}
              aria-expanded={!collapsed}
              data-testid="mss-folder-toggle"
              onClick={(e) => {
                e.stopPropagation();
                toggleFolderCollapsed(folder.id);
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:opacity-75"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <ChevronRight
                className="h-3 w-3 transition-transform"
                style={{
                  transform: collapsed ? "rotate(0deg)" : "rotate(90deg)",
                }}
                aria-hidden="true"
              />
            </button>
            <span
              draggable
              title="Drag onto the story map to create a folder portal"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedFolderId(folder.id);
              }}
              onDragStart={(e) => {
                beginRowDrag();
                if (!isDefault) {
                  e.dataTransfer.setData(
                    "application/mss-folder-id",
                    folder.id
                  );
                  e.dataTransfer.setData("application/mss-drag-kind", "folder");
                }
                e.dataTransfer.setData(
                  "application/x-foliolit-scriptref",
                  JSON.stringify({
                    path: folderRepoPath,
                    kind: "folder",
                    label: isDefault ? "Default" : folder.name,
                  })
                );
              }}
              onDragEnd={endRowDrag}
              className="min-w-0 flex-1 cursor-pointer truncate rounded px-0.5"
            >
              {isDefault ? "📁 Default" : `📂 ${folder.name}`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isDefault && (
              <button
                type="button"
                title="New subfolder"
                aria-label={`New folder inside ${folder.name}`}
                data-testid="mss-folder-new-subfolder-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setActivePill("scripts");
                  setCreateParentId(folder.id);
                  setCreating("folder");
                  setCreateValue("");
                  setCreateError(null);
                }}
                className="rounded px-1 text-[10px] hover:opacity-75"
              >
                ▣+
              </button>
            )}
            <button
              type="button"
              title="New .dialogue File"
              aria-label={`New .dialogue file in ${folder.name}`}
              onClick={() => {
                const name = `NewScript_${Object.keys(files).length + 1}.dialogue`;
                onCreateFile(folder.id, name);
              }}
              className="rounded px-1 hover:opacity-75"
            >
              +
            </button>
            {!isDefault && (
              <>
                <span className="mss-hover-only-actions flex items-center gap-1">
                  <button
                    type="button"
                    title="Rename Folder"
                    aria-label={`Rename folder ${folder.name}`}
                    onClick={() => {
                      const next = globalThis.prompt?.(
                        "Rename folder:",
                        folder.name
                      );
                      if (next) onRenameFolder(folder.id, next);
                    }}
                    className="rounded px-1 text-[10px] hover:opacity-75"
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    title="Delete Folder"
                    aria-label={`Delete folder ${folder.name}`}
                    data-testid="mss-folder-delete-btn"
                    onClick={() => {
                      const impact = folderDeleteImpact(project, folder.id);
                      setConfirm({
                        kind: "folder",
                        folderId: folder.id,
                        folderName: folder.name,
                        fileCount: impact.fileCount,
                      });
                    }}
                    className="rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                  >
                    🗑
                  </button>
                </span>
                <button
                  type="button"
                  title={`Actions for ${folder.name}`}
                  aria-label={`Actions for folder ${folder.name}`}
                  data-testid="mss-folder-more-btn"
                  onClick={() => setRowActionSheet({ kind: "folder", folder })}
                  className="mss-touch-more-btn flex h-8 w-8 items-center justify-center rounded-md text-sm font-bold"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  ⋯
                </button>
              </>
            )}
          </div>
        </div>

        {!collapsed && folderFiles.length > 0 && (
          <div
            className="space-y-0.5"
            style={{ paddingLeft: depth > 0 ? "8px" : "2px" }}
          >
            {folderFiles.map(renderFileRow)}
          </div>
        )}
        {!collapsed && childFolders.length > 0 && (
          <div className="space-y-0.5">
            {childFolders.map((child) =>
              renderFolderBlock(child, childDepth)
            )}
          </div>
        )}
      </div>
    );
  };

  const renderScriptTree = () => {
    const defaultFolder =
      folders.find((f) => isDefaultFolder(f)) ?? {
        id: DEFAULT_FOLDER_ID,
        name: "Default",
        slug: "",
        isDefault: true,
        isImmutable: true,
        order: 0,
        parentId: null,
      };
    const rootFolders = childFoldersByParent.get(null) ?? [];
    return (
      <>
        {renderFolderBlock(defaultFolder, 0)}
        {rootFolders.map((folder) => renderFolderBlock(folder, 0))}
      </>
    );
  };



  return (
    <>
      {isDrawer && (
        <div
          data-testid="mss-sidebar-backdrop"
          onClick={() => onClose?.()}
          className="fixed inset-0 z-30"
          style={{ background: "rgba(15, 23, 42, 0.42)", backdropFilter: "blur(2px)" }}
        />
      )}
      <aside
        data-testid="mss-folder-sidebar"
        data-drawer={isDrawer ? "true" : "false"}
        className={
          isMobile
            ? "fixed inset-y-0 left-0 z-40 flex h-[100dvh] w-full max-w-[320px] shrink-0 flex-col border-r shadow-2xl"
            : isTablet
              ? "fixed inset-y-0 left-0 z-40 flex h-[100dvh] w-[280px] shrink-0 flex-col border-r shadow-2xl"
              : "static z-auto flex h-full w-[272px] shrink-0 flex-col border-r shadow-none"
        }
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-pane-divider)",
          color: "var(--mss-ink)",
        }}
      >
        {isDrawer && (
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
            style={{ borderColor: "var(--mss-border)" }}
          >
            <span className="text-xs font-semibold">Workspace</span>
            <button
              type="button"
              aria-label="Close sidebar"
              data-testid="mss-sidebar-close"
              onClick={() => onClose?.()}
              className="mss-touch-target flex h-9 w-9 items-center justify-center rounded-lg border text-sm"
              style={{ borderColor: "var(--mss-border)" }}
            >
              ×
            </button>
          </div>
        )}

        {/* Header + 3-pill segmented switcher + contextual filter/actions */}
        <div
          className="shrink-0 space-y-2 border-b p-2.5"
          style={{ borderColor: "var(--mss-border)" }}
        >
          <button
            type="button"
            data-testid="mss-open-file-system"
            aria-current={filesRouteActive ? "page" : undefined}
            title="Open the full-page File System gallery"
            onClick={() => {
              onOpenFileSystem?.();
              if (isDrawer) onClose?.();
            }}
            className="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
            style={
              filesRouteActive
                ? {
                    background: "var(--mss-cta)",
                    borderColor: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                  }
                : {
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink)",
                  }
            }
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">File System</span>
            </span>
            <span aria-hidden="true" className="shrink-0 text-[10px]">
              ↗
            </span>
          </button>

          <div
            role="tablist"
            aria-label="Workspace sections"
            data-testid="mss-sidebar-pills"
            className="grid grid-cols-3 gap-1 rounded-xl border p-0.5"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-canvas-bg)",
            }}
          >
            {PILL_ORDER.map((pill) => {
              const active = activePill === pill;
              return (
                <button
                  key={pill}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`mss-sidebar-pill-${pill}`}
                  onClick={() => selectPill(pill)}
                  className="mss-pill min-h-[32px] min-w-0 truncate px-1 py-1 text-[11px] font-semibold transition-colors"
                  style={
                    active
                      ? {
                          background: "var(--mss-surface-elevated)",
                          color: "var(--mss-cta)",
                          border: "1px solid var(--mss-border)",
                        }
                      : {
                          color: "var(--mss-ink-muted)",
                          border: "1px solid transparent",
                        }
                  }
                >
                  {PILL_LABELS[pill]} ({pillCounts[pill]})
                </button>
              );
            })}
          </div>

          <div className="relative">
            <input
              type="search"
              data-testid="mss-sidebar-filter"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={filterPlaceholder}
              aria-label={filterAriaLabel}
              className="w-full rounded-lg border px-2.5 py-1.5 text-[16px] outline-none sm:text-xs"
              style={{
                background: "var(--mss-canvas-bg)",
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            />
          </div>

          {activePill === "scripts" && (
            <>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="mss-new-file-btn"
                  aria-label="+ Script"
                  onClick={() => {
                    setCreateParentId(undefined);
                    setCreating("file");
                    setCreateValue("");
                    setCreateError(null);
                  }}
                  className="inline-flex min-h-[32px] flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <FilePlus2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  + Script
                </button>
                <button
                  type="button"
                  data-testid="mss-new-folder-btn"
                  aria-label="+ Folder"
                  onClick={() => {
                    setCreateParentId(undefined);
                    setCreating("folder");
                    setCreateValue("");
                    setCreateError(null);
                  }}
                  className="inline-flex min-h-[32px] flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <FolderPlus className="h-3 w-3 shrink-0" aria-hidden="true" />
                  + Folder
                </button>
              </div>
              {creating && (
                <div>
                  <input
                    ref={createInputRef}
                    type="text"
                    value={createValue}
                    data-testid={`mss-new-${creating}-input`}
                    aria-label={creating === "file" ? "New file name" : "New folder name"}
                    placeholder={
                      creating === "file"
                        ? "Script or path (week_1/jas/intro.dialogue)"
                        : "Folder or path (week_1/jas)"
                    }
                    onChange={(e) => {
                      setCreateValue(e.target.value);
                      if (createError) setCreateError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitCreate();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        cancelCreate();
                      }
                    }}
                    onBlur={cancelCreate}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-[16px] outline-none sm:text-xs"
                    style={{
                      background: "var(--mss-canvas-bg)",
                      borderColor: createError ? "#E11D48" : "var(--mss-border)",
                    }}
                  />
                  {createError && (
                    <p
                      data-testid="mss-create-error"
                      className="mt-0.5 px-0.5 text-[10px] leading-snug"
                      style={{ color: "#E11D48" }}
                    >
                      {createError}
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {activePill === "maps" && (
            <>
              <button
                type="button"
                data-testid="mss-map-create"
                onClick={() => {
                  if (mapCreating) cancelMapCreate();
                  else setMapCreating(true);
                }}
                aria-expanded={mapCreating}
                className="inline-flex min-h-[32px] w-full items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-opacity hover:opacity-75"
                style={{
                  borderColor: "var(--mss-cta)",
                  color: "var(--mss-cta)",
                }}
              >
                + New Map
              </button>
              {mapCreating && (
                <MapCreateControl
                  existingNames={existingMapNames}
                  onCreate={(name, mode) => {
                    onCreateMap?.(name, mode);
                    if (isDrawer) onClose?.();
                  }}
                  onCancel={cancelMapCreate}
                />
              )}
            </>
          )}

          {activePill === "thoughts" && (
            <>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="mss-tag-bank-btn"
                  onClick={handleOpenTagBank}
                  className="inline-flex min-h-[32px] flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  Tag Bank
                </button>
                <button
                  type="button"
                  data-testid="mss-formula-create"
                  aria-label="+ Question"
                  onClick={() => {
                    setFormulaCreating(true);
                    setFormulaDraft("");
                  }}
                  className="inline-flex min-h-[32px] flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  + Question
                </button>
              </div>
              {formulaCreating && (
                <input
                  autoFocus
                  data-testid="mss-formula-name-input"
                  aria-label="New question name"
                  value={formulaDraft}
                  onChange={(e) => setFormulaDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      submitFormulaCreate();
                    }
                    if (e.key === "Escape") cancelFormulaCreate();
                  }}
                  onBlur={cancelFormulaCreate}
                  placeholder="How Are You?"
                  className="w-full rounded-lg border px-2.5 py-1.5 text-[16px] outline-none sm:text-xs"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                  }}
                />
              )}
            </>
          )}
        </div>

        {/* Single full-height horizontal carousel track */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-hidden">
            <div
              data-testid="mss-sidebar-carousel-track"
              className="flex h-full w-[300%] transition-transform duration-200 ease-out"
              style={{ transform: `translateX(-${activeIndex * 33.333333}%)` }}
            >
              {/* Slide 1 — Scripts */}
              <nav
                ref={folderListRef}
                aria-label="Scripts"
                aria-hidden={activePill !== "scripts"}
                data-testid="mss-sidebar-slide-scripts"
                className={`h-full min-h-0 w-1/3 shrink-0 space-y-2 overflow-y-auto px-2 py-2 ${
                  activePill !== "scripts" ? "pointer-events-none select-none" : ""
                }`}
              >
                {!hasScriptMatches ? (
                  <div
                    data-testid="mss-sidebar-scripts-empty"
                    className="rounded-xl border border-dashed px-3 py-6 text-center text-[11px]"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }}
                  >
                    {normalizedQuery ? (
                      <>
                        <p>No scripts match “{search.trim()}”.</p>
                        <button
                          type="button"
                          onClick={() => setSearch("")}
                          className="mt-2 underline hover:opacity-75"
                        >
                          Clear filter
                        </button>
                      </>
                    ) : (
                      <p>No scripts yet.</p>
                    )}
                  </div>
                ) : (
                  renderScriptTree()
                )}
              </nav>

              {/* Slide 2 — Maps */}
              <nav
                aria-label="Story Maps"
                aria-hidden={activePill !== "maps"}
                data-testid="mss-sidebar-slide-maps"
                className={`h-full min-h-0 w-1/3 shrink-0 space-y-1.5 overflow-y-auto px-2 py-2 ${
                  activePill !== "maps" ? "pointer-events-none select-none" : ""
                }`}
              >
                {filteredMaps.length === 0 ? (
                  <div
                    data-testid="mss-sidebar-maps-empty"
                    className="rounded-xl border border-dashed px-3 py-6 text-center text-[11px]"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }}
                  >
                    {normalizedQuery ? (
                      <>
                        <p>No maps match “{search.trim()}”.</p>
                        <button
                          type="button"
                          onClick={() => setSearch("")}
                          className="mt-2 underline hover:opacity-75"
                        >
                          Clear filter
                        </button>
                      </>
                    ) : (
                      <p>No story maps yet. Use + New Map above to create one.</p>
                    )}
                  </div>
                ) : (
                  filteredMaps.map((m) => {
                    const fileName = m.path.split("/").pop() ?? m.path;
                    const isActive = m.path === activeMapPath;
                    const doc = project.folioMaps?.[m.path];
                    const modeLabel =
                      doc?.mode === "week_flow" ? "Week Flow" : "Notes";
                    const questionCount = countMapQuestions(doc);
                    const title = m.title || fileName;
                    const isRenaming = mapRenamingPath === m.path;
                    return (
                      <div
                        key={m.path}
                        data-testid="mss-map-row"
                        className="group rounded-lg px-1 py-0.5 text-xs"
                        style={{
                          background: isActive
                            ? "color-mix(in srgb, var(--mss-cta) 12%, transparent)"
                            : undefined,
                        }}
                      >
                        {isRenaming ? (
                          <input
                            autoFocus
                            aria-label={`Rename map ${title}`}
                            data-testid="mss-map-rename-input"
                            value={mapRenameDraft}
                            onChange={(e) => setMapRenameDraft(e.target.value)}
                            onBlur={() => commitMapRename(m.path, title)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commitMapRename(m.path, title);
                              }
                              if (e.key === "Escape") setMapRenamingPath(null);
                            }}
                            className="w-full rounded border px-2 py-1.5 text-[16px] outline-none sm:text-xs"
                            style={{
                              background: "var(--mss-canvas-bg)",
                              borderColor: "var(--mss-cta)",
                            }}
                          />
                        ) : (
                          <div className="flex items-start gap-1">
                            <button
                              type="button"
                              data-testid="mss-map-open"
                              onClick={() => handlePickMap(m.path)}
                              className="flex min-h-[44px] min-w-0 flex-1 items-start gap-1.5 rounded-md px-1.5 py-1 text-left md:min-h-[36px]"
                              title={`${m.path}${m.dirty ? " (unsynced changes)" : ""}`}
                            >
                              <MapIcon
                                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                                style={{ color: "var(--mss-cta)" }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block break-words font-medium leading-snug">
                                  {title}
                                </span>
                                <span
                                  className="mt-1 flex flex-wrap items-center gap-1 text-[9px] leading-tight"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  <span
                                    data-testid="mss-map-mode-badge"
                                    className="rounded border px-1 py-0.5 font-semibold"
                                    style={{ borderColor: "var(--mss-border)" }}
                                  >
                                    {modeLabel}
                                  </span>
                                  <span className="tabular-nums">
                                    {m.nodes} node{m.nodes === 1 ? "" : "s"}
                                    {questionCount > 0
                                      ? ` · ${questionCount} question${
                                          questionCount === 1 ? "" : "s"
                                        }`
                                      : ""}
                                  </span>
                                  {m.dirty && (
                                    <span
                                      data-testid="mss-map-dirty-dot"
                                      aria-label="unsynced map changes"
                                      title="Unsynced map changes"
                                      className="inline-block h-1.5 w-1.5 rounded-full"
                                      style={{
                                        background:
                                          "var(--mss-warning, #d97706)",
                                      }}
                                    />
                                  )}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              title="Delete story map"
                              aria-label={`Delete story map ${title}`}
                              data-testid="mss-map-delete"
                              onClick={() =>
                                setConfirm({
                                  kind: "map",
                                  path: m.path,
                                  title,
                                  nodes: m.nodes,
                                })
                              }
                              className="mss-hover-only-actions mt-1 shrink-0 rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                            >
                              🗑
                            </button>
                            <button
                              type="button"
                              data-testid="mss-map-more-btn"
                              aria-label={`Actions for story map ${title}`}
                              onClick={() =>
                                setRowActionSheet({
                                  kind: "map",
                                  path: m.path,
                                  title,
                                  nodes: m.nodes,
                                })
                              }
                              className="mss-touch-more-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
                              style={{ color: "var(--mss-ink-muted)" }}
                            >
                              ⋯
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </nav>

              {/* Slide 3 — Thoughts */}
              <nav
                aria-label="Thought Connections"
                aria-hidden={activePill !== "thoughts"}
                data-testid="mss-sidebar-slide-thoughts"
                className={`h-full min-h-0 w-1/3 shrink-0 space-y-1 overflow-y-auto px-2 py-2 ${
                  activePill !== "thoughts" ? "pointer-events-none select-none" : ""
                }`}
              >
                {filteredQuestions.length === 0 ? (
                  <div
                    data-testid="mss-sidebar-thoughts-empty"
                    className="rounded-xl border border-dashed px-3 py-6 text-center text-[11px]"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }}
                  >
                    {normalizedQuery ? (
                      <>
                        <p>No questions match “{search.trim()}”.</p>
                        <button
                          type="button"
                          onClick={() => setSearch("")}
                          className="mt-2 underline hover:opacity-75"
                        >
                          Clear filter
                        </button>
                      </>
                    ) : (
                      <p>
                        No Thought Connections yet. Use + Question above to
                        create one.
                      </p>
                    )}
                  </div>
                ) : (
                  filteredQuestions.map((q) => {
                    const isActive = q.question_id === activeQuestionId;
                    const isRenaming = formulaRenamingId === q.question_id;
                    const displayTitle = q.question_name || q.question_id;
                    return (
                      <div
                        key={q.question_id}
                        data-testid="mss-formula-question-row"
                        className="group flex items-start gap-1 rounded-lg px-1 py-0.5 text-xs"
                        style={{
                          background: isActive
                            ? "color-mix(in srgb, var(--mss-cta) 12%, transparent)"
                            : undefined,
                        }}
                      >
                        {isRenaming ? (
                          <input
                            autoFocus
                            aria-label={`Rename ${q.question_name}`}
                            value={formulaRenameDraft}
                            onChange={(e) => setFormulaRenameDraft(e.target.value)}
                            onBlur={() => {
                              const clean = formulaRenameDraft.trim();
                              setFormulaRenamingId(null);
                              if (clean && clean !== q.question_name) {
                                onRenameQuestion?.(q.question_id, clean);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                              if (e.key === "Escape") setFormulaRenamingId(null);
                            }}
                            className="min-w-0 flex-1 rounded border px-2 py-1 text-[16px] outline-none sm:text-xs"
                            style={{
                              background: "var(--mss-canvas-bg)",
                              borderColor: "var(--mss-cta)",
                            }}
                          />
                        ) : (
                          <>
                            <button
                              type="button"
                              data-testid="mss-formula-question-open"
                              onClick={() => handlePickQuestion(q.question_id)}
                              className="flex min-h-[44px] min-w-0 flex-1 items-start gap-1.5 rounded-md px-1.5 py-1 text-left md:min-h-[36px]"
                              title={`${q.question_id} (${q.recipeCount} mixes${
                                q.warningCount > 0
                                  ? `, ${q.warningCount} warning${
                                      q.warningCount === 1 ? "" : "s"
                                    } — Unresolved Thought Connection or dialogue warning`
                                  : ""
                              })`}
                            >
                              <Sparkles
                                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                                style={{ color: "var(--mss-cta)" }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block break-words font-medium leading-snug">
                                  {displayTitle}
                                </span>
                                <span
                                  className="mt-0.5 flex items-center gap-1.5 text-[9px]"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  <span className="tabular-nums">
                                    {q.recipeCount} mix
                                    {q.recipeCount === 1 ? "" : "es"}
                                  </span>
                                  {q.warningCount > 0 && (
                                    <span
                                      data-testid="mss-formula-warning-dot"
                                      title={`${q.warningCount} warning${
                                        q.warningCount === 1 ? "" : "s"
                                      } — Unresolved Thought Connection or dialogue warning`}
                                      aria-label={`${q.warningCount} formula warning${
                                        q.warningCount === 1 ? "" : "s"
                                      } — Unresolved Thought Connection or dialogue warning`}
                                      className="inline-block h-1.5 w-1.5 rounded-full"
                                      style={{
                                        background:
                                          "var(--mss-warning, #d97706)",
                                      }}
                                    />
                                  )}
                                </span>
                              </span>
                            </button>
                            <span className="mss-hover-only-actions mt-1 flex items-center gap-0.5">
                              {onRenameQuestion && (
                                <button
                                  type="button"
                                  title="Rename question"
                                  aria-label={`Rename ${q.question_name}`}
                                  onClick={() => {
                                    setFormulaRenamingId(q.question_id);
                                    setFormulaRenameDraft(q.question_name);
                                  }}
                                  className="mss-hover-reveal rounded px-1 text-[10px] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:opacity-75"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  ✎
                                </button>
                              )}
                              {onDeleteQuestion && (
                                <button
                                  type="button"
                                  title="Delete question"
                                  aria-label={`Delete ${q.question_name}`}
                                  data-testid="mss-formula-question-delete"
                                  onClick={() =>
                                    setConfirm({
                                      kind: "question",
                                      questionId: q.question_id,
                                      questionName: displayTitle,
                                      recipeCount: q.recipeCount,
                                    })
                                  }
                                  className="rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                                >
                                  🗑
                                </button>
                              )}
                            </span>
                            {(onRenameQuestion || onDeleteQuestion) && (
                              <button
                                type="button"
                                data-testid="mss-formula-more-btn"
                                aria-label={`Actions for question ${displayTitle}`}
                                onClick={() =>
                                  setRowActionSheet({
                                    kind: "question",
                                    questionId: q.question_id,
                                    questionName: displayTitle,
                                    recipeCount: q.recipeCount,
                                  })
                                }
                                className="mss-touch-more-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
                                style={{ color: "var(--mss-ink-muted)" }}
                              >
                                ⋯
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </nav>
            </div>
          </div>

          {/* Carousel edge affordance bar */}
          <div
            data-testid="mss-sidebar-carousel-affordance"
            className="flex shrink-0 items-center justify-between gap-1 border-t px-1.5 py-1.5"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            <button
              type="button"
              data-testid="mss-sidebar-carousel-prev"
              aria-label={`Previous section: ${PILL_LABELS[prevPill]}`}
              onClick={() => selectPill(prevPill)}
              className="inline-flex min-h-[28px] min-w-0 items-center gap-0.5 rounded px-1 text-[10px] font-medium hover:opacity-75"
            >
              <ChevronLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{PILL_LABELS[prevPill]}</span>
            </button>
            <div
              className="flex shrink-0 items-center gap-1"
              role="group"
              aria-label="Carousel position"
            >
              {PILL_ORDER.map((pill) => {
                const active = activePill === pill;
                return (
                  <button
                    key={pill}
                    type="button"
                    data-testid={`mss-sidebar-carousel-dot-${pill}`}
                    aria-label={`Show ${PILL_LABELS[pill]}`}
                    aria-current={active ? "true" : undefined}
                    onClick={() => selectPill(pill)}
                    className={`rounded-full transition-all ${
                      active ? "h-1.5 w-4" : "h-1.5 w-1.5"
                    }`}
                    style={{
                      background: active
                        ? "var(--mss-cta)"
                        : "color-mix(in srgb, var(--mss-ink-muted) 35%, transparent)",
                    }}
                  />
                );
              })}
            </div>
            <button
              type="button"
              data-testid="mss-sidebar-carousel-next"
              aria-label={`Next section: ${PILL_LABELS[nextPill]}`}
              onClick={() => selectPill(nextPill)}
              className="inline-flex min-h-[28px] min-w-0 items-center gap-0.5 rounded px-1 text-[10px] font-medium hover:opacity-75"
            >
              <span className="truncate">{PILL_LABELS[nextPill]}</span>
              <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Pinned footer actions: Cast + Tags side-by-side above API & Schema */}
        <div
          className="flex shrink-0 flex-col gap-1.5 border-t p-2"
          style={{ borderColor: "var(--mss-border)" }}
        >
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="mss-open-cast-modal"
              onClick={() => setCastModalOpen(true)}
              className="mss-touch-target inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border px-2 text-xs font-semibold transition-opacity hover:opacity-80"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Cast ({castCount})
            </button>
            <button
              type="button"
              data-testid="mss-open-tags-modal"
              onClick={() => onOpenTagsModal?.()}
              className="mss-touch-target inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border px-2 text-xs font-semibold transition-opacity hover:opacity-80"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              <Tag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Tags ({lineTagsCount ?? 5})
            </button>
          </div>
          <button
            type="button"
            data-testid="mss-open-api-schema"
            onClick={() => setShowApiModal(true)}
            className="mss-touch-target inline-flex min-h-[32px] w-full items-center justify-center rounded-lg border px-2 text-xs font-medium transition-opacity hover:opacity-80"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            API &amp; Schema
          </button>
        </div>

        {showApiModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: "rgba(15, 23, 42, 0.45)" }}
          >
            <div
              className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-2xl border p-5 shadow-xl"
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
              }}
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  Read-Only Godot API &amp; Portrait Schema
                </h3>
                <button
                  type="button"
                  onClick={() => setShowApiModal(false)}
                  className="text-xs underline"
                >
                  Close
                </button>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <p className="font-semibold mb-1">Reflected Functions</p>
                  <ul className="space-y-1">
                    {(schema.apiContract?.functions ?? []).map((fn) => (
                      <li
                        key={`${fn.singleton}.${fn.name}`}
                        className="rounded border px-2 py-1"
                        style={{ borderColor: "var(--mss-border)" }}
                      >
                        <code>
                          {fn.singleton}.{fn.name}(
                          {fn.params.map((p) => `${p.name}: ${p.type}`).join(", ")})
                        </code>{" "}
                        <span style={{ color: "var(--mss-ink-muted)" }}>
                          — {fn.docComment || fn.role}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-semibold mb-1">Known Flags</p>
                  <div className="flex flex-wrap gap-1">
                    {(schema.apiContract?.knownFlags ?? []).map((flag) => (
                      <span
                        key={flag}
                        className="mss-pill px-2 py-0.5"
                        style={{
                          background: "var(--mss-pill-pos-bg)",
                          color: "var(--mss-pill-pos-ink)",
                        }}
                      >
                        {flag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {confirm?.kind === "file" && (() => {
          const affected = getDialogueFormulaRefs?.(confirm.repoPath) ?? [];
          const impact = getFileDeletionImpact(project, {
            repoPath: confirm.repoPath,
          });
          return (
            <SidebarConfirmDialog
              title={`Delete "${confirm.fileName}"?`}
              body={
                <>
                  <p>
                    This removes the script from your workspace. All beats, sections
                    and links inside it go with it.
                  </p>
                  {impact.hasNoteSidecar && (
                    <p
                      data-testid="mss-file-delete-notes-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      {impact.noteCount > 0
                        ? `Also deletes ${impact.noteCount} sticky note${
                            impact.noteCount === 1 ? "" : "s"
                          } in the file's .folionote sidecar.`
                        : "Also removes this file's .folionote sidecar."}
                    </p>
                  )}
                  {impact.mapRefs.length > 0 && (
                    <p
                      data-testid="mss-file-delete-map-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      Referenced in{" "}
                      <strong>
                        {impact.mapRefs.length} Story Map
                        {impact.mapRefs.length === 1 ? "" : "s"}
                      </strong>
                      :{" "}
                      {impact.mapRefs
                        .map((m) =>
                          m.title && m.title !== m.path
                            ? `${m.title} (${m.path})`
                            : m.path
                        )
                        .join(", ")}
                      . Deleting leaves a missing portal in those maps.
                    </p>
                  )}
                  {affected.length > 0 && (
                    <p
                      data-testid="mss-file-delete-formula-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      Referenced in{" "}
                      <strong>
                        {affected.length} Thought Connection question
                        {affected.length === 1 ? "" : "s"}
                      </strong>
                      :{" "}
                      {affected
                        .map((q) => `${q.question_name || q.question_id} (${q.count})`)
                        .join(", ")}
                      . Deleting will mark those links as Missing.
                    </p>
                  )}
                  {(impact.branchLinkPaths.length > 0 ||
                    isBranchLinkedFile?.(confirm.repoPath)) && (
                    <p
                      data-testid="mss-file-delete-branch-link-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#e11d48",
                        background: "var(--mss-pill-neg-bg)",
                        color: "var(--mss-pill-neg-ink)",
                      }}
                    >
                      This file is a <strong>branch continuation</strong> in{" "}
                      <code>branch_links</code>. Deleting it leaves a broken
                      branch link until you clear or re-point it in Thought
                      Connections.
                    </p>
                  )}
                  <p style={{ color: "var(--mss-ink-muted)" }}>
                    You can undo until you push. On your next push, GitHub will
                    delete the file from the branch for everyone.
                  </p>
                </>
              }
              confirmLabel="Delete file"
              onCancel={() => setConfirm(null)}
              onConfirm={() => {
                onDeleteFile(confirm.fileId);
                setConfirm(null);
              }}
            />
          );
        })()}

        {confirm?.kind === "question" && (
          <SidebarConfirmDialog
            title={`Delete question "${confirm.questionName}"?`}
            body={
              <>
                <p>
                  This removes <code>{confirm.questionId}</code> and its{" "}
                  <strong>
                    {confirm.recipeCount} mix
                    {confirm.recipeCount === 1 ? "" : "es"}
                  </strong>{" "}
                  from <code>thought_formulas.folioformula</code>.
                </p>
                {(() => {
                  const linked =
                    getQuestionBranchLinkPaths?.(confirm.questionId) ?? [];
                  if (linked.length === 0) return null;
                  return (
                    <p
                      data-testid="mss-question-delete-branch-links"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#e11d48",
                        background: "var(--mss-pill-neg-bg)",
                        color: "var(--mss-pill-neg-ink)",
                      }}
                    >
                      <strong>
                        {linked.length} branch link
                        {linked.length === 1 ? "" : "s"}
                      </strong>{" "}
                      in <code>branch_links</code> point here (
                      {linked.join(", ")}). They stay flagged as broken until
                      you reassign or Clear to END in Thought Connections.
                    </p>
                  );
                })()}
                <p style={{ color: "var(--mss-ink-muted)" }}>
                  Referenced <code>.dialogue</code> scripts are never deleted. You
                  can undo with Ctrl/Cmd+Z.
                </p>
              </>
            }
            confirmLabel="Delete question"
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              onDeleteQuestion?.(confirm.questionId);
              setConfirm(null);
            }}
          />
        )}

        {confirm?.kind === "folder" && (() => {
          const impact = getFolderDeletionImpact(project, confirm.folderId);
          return (
            <SidebarConfirmDialog
              title={`Delete folder "${confirm.folderName}"?`}
              body={
                <>
                  <p>
                    {confirm.fileCount === 0
                      ? "This folder is empty."
                      : `This will delete ${confirm.fileCount} .dialogue file${
                          confirm.fileCount === 1 ? "" : "s"
                        } inside ${confirm.folderName}/.`}
                  </p>
                  {impact.hasNoteSidecar && (
                    <p
                      data-testid="mss-folder-delete-notes-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      {impact.noteCount > 0
                        ? `${impact.noteCount} sticky note${
                            impact.noteCount === 1 ? "" : "s"
                          } inside ${confirm.folderName}/ live in .folionote sidecars and will be removed too.`
                        : `This folder's files include .folionote sidecars that will be removed too.`}
                    </p>
                  )}
                  {impact.mapRefs.length > 0 && (
                    <p
                      data-testid="mss-folder-delete-map-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      Referenced in{" "}
                      <strong>
                        {impact.mapRefs.length} Story Map
                        {impact.mapRefs.length === 1 ? "" : "s"}
                      </strong>
                      :{" "}
                      {impact.mapRefs
                        .map((m) =>
                          m.title && m.title !== m.path
                            ? `${m.title} (${m.path})`
                            : m.path
                        )
                        .join(", ")}
                      . Deleting removes those portal references.
                    </p>
                  )}
                  {impact.formulaRefs.length > 0 && (
                    <p
                      data-testid="mss-folder-delete-formula-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      Referenced in{" "}
                      <strong>
                        {impact.formulaRefs.length} Thought Connection question
                        {impact.formulaRefs.length === 1 ? "" : "s"}
                      </strong>
                      :{" "}
                      {impact.formulaRefs
                        .map(
                          (q) =>
                            `${q.question_name || q.question_id} (${q.count})`
                        )
                        .join(", ")}
                      . Deleting will mark those combo rows as Missing.
                    </p>
                  )}
                  {impact.branchLinkPaths.length > 0 && (
                    <p
                      data-testid="mss-folder-delete-branch-link-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#e11d48",
                        background: "var(--mss-pill-neg-bg)",
                        color: "var(--mss-pill-neg-ink)",
                      }}
                    >
                      {impact.branchLinkPaths.length} file
                      {impact.branchLinkPaths.length === 1 ? "" : "s"} in{" "}
                      <code>{confirm.folderName}/</code> are{" "}
                      <strong>branch continuations</strong> in{" "}
                      <code>branch_links</code> ({impact.branchLinkPaths.join(", ")}
                      ). Deleting leaves broken branch links until you clear or
                      re-point them in Thought Connections.
                    </p>
                  )}
                  <p style={{ color: "var(--mss-ink-muted)" }}>
                    Files leave your workspace right away; deletions are applied to
                    the GitHub branch on the next push.
                  </p>
                </>
              }
              confirmLabel={
                confirm.fileCount === 0
                  ? "Delete folder"
                  : "Delete folder & contents"
              }
              onCancel={() => setConfirm(null)}
              onConfirm={() => {
                onDeleteFolder(confirm.folderId, "delete-files");
                setConfirm(null);
              }}
              secondaryLabel={
                confirm.fileCount === 0 ? undefined : "Move files to Default"
              }
              onSecondary={
                confirm.fileCount === 0
                  ? undefined
                  : () => {
                      onDeleteFolder(confirm.folderId, "move-to-default");
                      setConfirm(null);
                    }
              }
            />
          );
        })()}

        {confirm?.kind === "map" && (
          <SidebarConfirmDialog
            title={`Delete story map "${confirm.title}"?`}
            body={
              <>
                <p>
                  The {confirm.nodes} node{confirm.nodes === 1 ? "" : "s"} on
                  this planning map are removed. Your scripts, folders and
                  sticky notes are NOT touched.
                </p>
                <p style={{ color: "var(--mss-ink-muted)" }}>
                  On your next push, GitHub deletes {confirm.path}. Script text
                  is never affected — only the planning canvas goes away.
                </p>
              </>
            }
            confirmLabel="Delete map"
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              onDeleteMap?.(confirm.path);
              setConfirm(null);
            }}
          />
        )}

        {rowActionSheet && (
          <BottomSheet
            ariaLabel={
              rowActionSheet.kind === "file"
                ? `Actions for ${rowActionSheet.file.fileName}`
                : rowActionSheet.kind === "folder"
                  ? `Actions for folder ${rowActionSheet.folder.name}`
                  : rowActionSheet.kind === "question"
                    ? `Actions for question ${rowActionSheet.questionName}`
                    : `Actions for story map ${rowActionSheet.title}`
            }
            testId="mss-row-action-sheet"
            onClose={() => setRowActionSheet(null)}
          >
            <div className="flex flex-col gap-2 p-4 text-sm">
              <div
                className="truncate pb-1 text-xs font-semibold"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                {rowActionSheet.kind === "file"
                  ? rowActionSheet.file.fileName
                  : rowActionSheet.kind === "folder"
                    ? rowActionSheet.folder.name
                    : rowActionSheet.kind === "question"
                      ? rowActionSheet.questionName
                      : rowActionSheet.title}
              </div>
              {rowActionSheet.kind === "folder" && (
                <>
                  <button
                    type="button"
                    data-testid="mss-action-sheet-new-folder"
                    onClick={() => {
                      const target = rowActionSheet;
                      setRowActionSheet(null);
                      setActivePill("scripts");
                      setCreateParentId(target.folder.id);
                      setCreating("folder");
                      setCreateValue("");
                      setCreateError(null);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border px-3.5 py-2 text-left font-medium"
                    style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
                  >
                    ⊞ New Folder inside
                  </button>
                  <button
                    type="button"
                    data-testid="mss-action-sheet-new-script"
                    onClick={() => {
                      const target = rowActionSheet;
                      setRowActionSheet(null);
                      setActivePill("scripts");
                      setCreateParentId(target.folder.id);
                      setCreating("file");
                      setCreateValue("");
                      setCreateError(null);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border px-3.5 py-2 text-left font-medium"
                    style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
                  >
                    ＋ New Script inside
                  </button>
                </>
              )}
              <button
                type="button"
                data-testid="mss-action-sheet-rename"
                onClick={() => {
                  const target = rowActionSheet;
                  setRowActionSheet(null);
                  if (target.kind === "file") {
                    startRename(target.file);
                  } else if (target.kind === "folder") {
                    const next = globalThis.prompt?.(
                      "Rename folder:",
                      target.folder.name
                    );
                    if (next) onRenameFolder(target.folder.id, next);
                  } else if (target.kind === "question") {
                    setFormulaRenamingId(target.questionId);
                    setFormulaRenameDraft(target.questionName);
                    setActivePill("thoughts");
                  } else if (target.kind === "map") {
                    setMapRenamingPath(target.path);
                    setMapRenameDraft(target.title);
                    setActivePill("maps");
                  }
                }}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border px-3.5 py-2 text-left font-medium"
                style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
              >
                ✎ Rename
              </button>
              <button
                type="button"
                data-testid="mss-action-sheet-delete"
                onClick={() => {
                  const target = rowActionSheet;
                  setRowActionSheet(null);
                  if (target.kind === "file") {
                    setConfirm({
                      kind: "file",
                      fileId: target.file.fileId,
                      fileName: target.file.fileName,
                      repoPath: target.file.repoPath,
                    });
                  } else if (target.kind === "folder") {
                    const impact = folderDeleteImpact(project, target.folder.id);
                    setConfirm({
                      kind: "folder",
                      folderId: target.folder.id,
                      folderName: target.folder.name,
                      fileCount: impact.fileCount,
                    });
                  } else if (target.kind === "question") {
                    setConfirm({
                      kind: "question",
                      questionId: target.questionId,
                      questionName: target.questionName,
                      recipeCount: target.recipeCount,
                    });
                  } else {
                    setConfirm({
                      kind: "map",
                      path: target.path,
                      title: target.title,
                      nodes: target.nodes,
                    });
                  }
                }}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-rose-300 px-3.5 py-2 text-left font-semibold text-rose-600"
              >
                🗑 Delete
              </button>
            </div>
          </BottomSheet>
        )}

        <CastRegistryModal
          open={castModalOpen}
          onClose={() => setCastModalOpen(false)}
          project={project}
          characterRegistry={characterRegistry}
          onCastAdd={onCastAdd}
          onCastRename={onCastRename}
          onCastDelete={onCastDelete}
          onCastUpdate={onCastUpdate}
          castUsage={castUsage}
        />
      </aside>
    </>
  );
}
