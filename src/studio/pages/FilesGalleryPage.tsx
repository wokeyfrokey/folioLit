/**
 * Full-page Story Writer's File System (`#/files`).
 *
 * Reads/mutates the exact same workspace tree as `FolderSidebar` (project
 * files/folders, publish-baseline dirty ids, and the shared
 * create/rename/move/delete callbacks), so `.folionote`, `.foliomap` portals,
 * `thought_formulas.folioformula` dialogue paths, and push tracking stay in
 * sync automatically.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { diffLines } from "diff";
import {
  ArrowLeft,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  GitCompare,
  LayoutGrid,
  List as ListIcon,
  Map as MapIcon,
  MoreHorizontal,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Tag,
  Users,
  X,
} from "lucide-react";
import {
  DEFAULT_FOLDER_ID,
  createFolder,
  enforceDialogueExtension,
  folderDeleteImpact,
  getChildFolders,
  getDescendantFolderIds,
  getDirtyFolderIds,
  getFileGitStatus,
  getFolderTrail,
  isDefaultFolder,
  normalizeParentFolderId,
  resolveFolderRepoPath,
  validateScriptFileName,
  validateScriptPathInput,
  type ScriptFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { CharacterRegistryFile } from "@core/characters";
import type { FolioMapDocument, FolioMapMode } from "@core/foliomap";
import {
  getFileDeletionImpact,
  getFolderDeletionImpact,
} from "../utils/deletion-impact";
import { CastRegistryModal } from "../cast/CastRegistryModal";
import { MapCreateControl } from "../foliomap/MapCreateControl";
import { SidebarConfirmDialog } from "../sidebar/SidebarConfirmDialog";
import { setDialogueDragPayload } from "../utils/dialogue-drag";
import {
  countFolderScripts,
  extractScriptCardMeta,
  folderDisplayName,
  folderPathLabel,
  scriptLinkInfo,
  splitScriptFileName,
  type ScriptCardMeta,
  type ScriptLinkInfo,
} from "./files-gallery-utils";

export interface FilesGalleryPageProps {
  project: NarrativeProjectAST;
  folders: readonly ScriptFolder[];
  files: Record<string, ScriptFileAST>;
  activeFileId: string | null;
  draftTexts: Readonly<Record<string, string>>;
  dirtyFileIds: ReadonlySet<string>;
  onOpenScript: (fileId: string) => void;
  onBack: () => void;
  onCreateFolder: (name: string, parentFolderId?: string | null) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (
    folderId: string,
    mode: "move-to-default" | "delete-files"
  ) => void;
  onCreateFile: (folderId: string, fileName: string) => void;
  onRenameFile: (fileId: string, name: string) => void;
  onDeleteFile: (fileId: string) => void;
  onMoveFile: (fileId: string, targetFolderId: string | null) => void;
  onMoveFolder?: (folderId: string, targetParentFolderId: string | null) => void;
  onDuplicateFile?: (fileId: string) => void;
  onRevertFile?: (fileId: string) => void;
  /** Imports a `.dialogue` dropped from the OS into `folderId`. */
  onImportFile?: (folderId: string, fileName: string, rawText: string) => void;
  characterRegistry?: CharacterRegistryFile;
  onCastAdd: (name: string) => void;
  onCastRename: (id: string, newName: string, updateScripts: boolean) => void;
  onCastDelete: (id: string) => void;
  onCastUpdate: (id: string, patch: { token_child_id?: string | null }) => void;
  castUsage: (name: string) => number;
  lineTagsCount?: number;
  onOpenTagsModal?: () => void;
  folioMaps: Array<{
    path: string;
    title: string;
    dirty: boolean;
    nodes: number;
  }>;
  activeMapPath: string | null;
  onOpenMap: (path: string) => void;
  onCreateMap: (name: string, mode: FolioMapMode) => void;
  onRenameMap: (path: string, newTitle: string) => void;
  onDeleteMap: (path: string) => void;
  thoughtFormulasQuestions: Array<{
    question_id: string;
    question_name: string;
    recipeCount: number;
    warningCount: number;
  }>;
  activeQuestionId: string | null;
  onOpenQuestion: (questionId: string) => void;
  onCreateQuestion: (name: string) => void;
  onRenameQuestion: (questionId: string, newName: string) => void;
  onDeleteQuestion: (questionId: string) => void;
  /** `branch_links` paths whose Next Question targets a Question being deleted. */
  getQuestionBranchLinkPaths?: (questionId: string) => string[];
  /** True when a `.dialogue` file is registered in `branch_links`. */
  isBranchLinkedFile?: (repoPath: string) => boolean;
  onOpenTagBank: () => void;
}

type GalleryDomain = "scripts" | "maps" | "thoughts";
type GalleryViewMode = "grid" | "list";
type GallerySort = "name" | "name-desc" | "unpublished" | "lines";
type GalleryFilter = "all" | "unpublished" | "linked" | "orphans";
type MenuState =
  | { kind: "file"; id: string; left: number; top: number }
  | { kind: "folder"; id: string; left: number; top: number }
  | { kind: "map"; id: string; left: number; top: number }
  | { kind: "question"; id: string; left: number; top: number }
  | null;
type CreateKind = "file" | "folder" | "map" | "question";
type CreateState = {
  kind: CreateKind;
  value: string;
  error: string | null;
  /** Folder explicitly targeted by a folder context-menu action. */
  parentFolderId?: string | null;
} | null;
type MoveDialogState =
  | { kind: "file"; file: ScriptFileAST }
  | { kind: "folder"; folder: ScriptFolder }
  | { kind: "bulk"; fileIds: string[]; folderIds: string[] }
  | null;
type LastSelected =
  | { kind: "file"; id: string }
  | { kind: "folder"; id: string }
  | null;
type RenameState =
  | { kind: "file"; file: ScriptFileAST }
  | { kind: "folder"; folder: ScriptFolder }
  | { kind: "map"; path: string; title: string }
  | { kind: "question"; questionId: string; name: string }
  | null;
type DeleteConfirmState =
  | { kind: "file"; file: ScriptFileAST }
  | { kind: "folder"; folder: ScriptFolder }
  | { kind: "map"; path: string; title: string; nodes: number }
  | { kind: "question"; questionId: string; name: string; recipeCount: number }
  | null;

const GALLERY_DOMAINS: ReadonlyArray<{
  id: GalleryDomain;
  label: string;
}> = [
  { id: "scripts", label: "Scripts" },
  { id: "maps", label: "Maps" },
  { id: "thoughts", label: "Thoughts" },
];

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

const VIEW_STORAGE_KEY = "foliolit.filesGalleryView";
const STARS_STORAGE_KEY = "foliolit.filesGalleryStars";

function initialGalleryView(): GalleryViewMode {
  try {
    const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (saved === "list" || saved === "grid") return saved;
  } catch {
    /* ignore storage errors */
  }
  return "grid";
}

function initialStars(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STARS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === "string"));
    }
  } catch {
    /* ignore storage errors */
  }
  return new Set();
}

function sortFolders(folders: readonly ScriptFolder[]): ScriptFolder[] {
  return folders.slice().sort((a, b) => {
    const aDefault = a.id === DEFAULT_FOLDER_ID || a.isDefault;
    const bDefault = b.id === DEFAULT_FOLDER_ID || b.isDefault;
    if (aDefault !== bDefault) return aDefault ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function truncatePreview(text: string, max = 180): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function FilesGalleryPage({
  project,
  folders,
  files,
  activeFileId,
  draftTexts,
  dirtyFileIds,
  onOpenScript,
  onBack,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onMoveFile,
  onMoveFolder,
  onDuplicateFile,
  onRevertFile,
  onImportFile,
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
  thoughtFormulasQuestions,
  activeQuestionId,
  onOpenQuestion,
  onCreateQuestion,
  onRenameQuestion,
  onDeleteQuestion,
  getQuestionBranchLinkPaths,
  isBranchLinkedFile,
  onOpenTagBank,
}: FilesGalleryPageProps) {
  const [domain, setDomain] = useState<GalleryDomain>("scripts");
  const [castOpen, setCastOpen] = useState(false);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<GalleryFilter>("all");
  const [sort, setSort] = useState<GallerySort>("name");
  const [viewMode, setViewMode] = useState<GalleryViewMode>(initialGalleryView);
  const [menu, setMenu] = useState<MenuState>(null);
  const [createState, setCreateState] = useState<CreateState>(null);
  const [renameState, setRenameState] = useState<RenameState>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [moveState, setMoveState] = useState<MoveDialogState>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [dragOverRoot, setDragOverRoot] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(
    () => new Set()
  );
  const [lastSelected, setLastSelected] = useState<LastSelected>(null);
  const [stars, setStars] = useState<Set<string>>(initialStars);
  const [diffFileId, setDiffFileId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const metaCacheRef = useRef(new Map<string, ScriptCardMeta>());
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 1800);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STARS_STORAGE_KEY,
        JSON.stringify(Array.from(stars))
      );
    } catch {
      /* ignore storage errors */
    }
  }, [stars]);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, viewMode);
    } catch {
      /* ignore storage errors */
    }
  }, [viewMode]);

  useEffect(() => {
    if (!menu) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-gallery-menu='true']")) return;
      setMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMenu(null);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menu]);

  useEffect(() => {
    if (!renameState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setRenameState(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [renameState]);

  useEffect(() => {
    if (!moveState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMoveState(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [moveState]);

  useEffect(() => {
    if (!diffFileId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDiffFileId(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [diffFileId]);

  const orderedFolders = useMemo(() => sortFolders(folders), [folders]);
  const defaultFolder = useMemo(
    () =>
      orderedFolders.find((f) => f.id === DEFAULT_FOLDER_ID || f.isDefault) ??
      null,
    [orderedFolders]
  );
  const defaultFolderId = defaultFolder?.id ?? DEFAULT_FOLDER_ID;
  const currentFolder =
    currentFolderId !== null
      ? orderedFolders.find((f) => f.id === currentFolderId) ?? null
      : null;
  const effectiveFolderId = currentFolder?.id ?? null;

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of orderedFolders) map.set(f.id, folderDisplayName(f));
    return map;
  }, [orderedFolders]);

  const folderPathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of orderedFolders) {
      map.set(f.id, folderPathLabel(orderedFolders, f.id));
    }
    return map;
  }, [orderedFolders]);

  const liveFiles = useMemo(
    () =>
      Object.values(files).filter(
        (f) =>
          !f.pendingDelete && f.fileName.toLowerCase() !== ".gitkeep"
      ),
    [files]
  );

  const dirtyFolderIds = useMemo(
    () => getDirtyFolderIds(orderedFolders, files, dirtyFileIds),
    [orderedFolders, files, dirtyFileIds]
  );

  // Memoized writer-card metadata keyed by (path, rawContent) so filtering
  // and view toggles never rescan unchanged scripts.
  const metaByFileId = useMemo(() => {
    const cache = metaCacheRef.current;
    const out = new Map<string, ScriptCardMeta>();
    for (const file of liveFiles) {
      const rawContent = draftTexts[file.fileId] ?? file.baselineText ?? "";
      const key = `${file.repoPath}|${rawContent}`;
      let meta = cache.get(key);
      if (!meta) {
        meta = extractScriptCardMeta(file);
        cache.set(key, meta);
      }
      out.set(file.fileId, meta);
    }
    return out;
  }, [liveFiles, draftTexts]);

  const linksByFileId = useMemo(() => {
    const out = new Map<string, ScriptLinkInfo>();
    for (const file of liveFiles) {
      out.set(file.fileId, scriptLinkInfo(project, file.repoPath));
    }
    return out;
  }, [liveFiles, project]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredFiles = useMemo(() => {
    const matched = liveFiles.filter((file) => {
      const meta = metaByFileId.get(file.fileId);
      if (normalizedQuery) {
        const folderPath = folderPathById.get(file.folderId) ?? "";
        const hit =
          file.fileName.toLowerCase().includes(normalizedQuery) ||
          folderPath.toLowerCase().includes(normalizedQuery) ||
          (meta?.previewSnippet.toLowerCase().includes(normalizedQuery) ?? false);
        if (!hit) return false;
      } else {
        // Root ("All Files") keeps the global overview; inside a folder show
        // only that folder's direct child scripts.
        if (effectiveFolderId === null) {
          /* all live scripts */
        } else if (effectiveFolderId === DEFAULT_FOLDER_ID) {
          if (file.folderId !== DEFAULT_FOLDER_ID) return false;
        } else if (file.folderId !== effectiveFolderId) {
          return false;
        }
      }
      if (filter !== "all") {
        const links = linksByFileId.get(file.fileId);
        const linked =
          (links?.total ?? 0) > 0 ||
          (isBranchLinkedFile?.(file.repoPath) ?? false);
        if (filter === "unpublished") {
          const dirty =
            dirtyFileIds.has(file.fileId) ||
            getFileGitStatus(file, dirtyFileIds.has(file.fileId)) !== null;
          if (!dirty) return false;
        } else if (filter === "linked" && !linked) {
          return false;
        } else if (filter === "orphans" && linked) {
          return false;
        }
      }
      return true;
    });
    return matched.slice().sort((a, b) => {
      if (sort === "unpublished") {
        const da = dirtyFileIds.has(a.fileId) ? 0 : 1;
        const db = dirtyFileIds.has(b.fileId) ? 0 : 1;
        if (da !== db) return da - db;
        return a.fileName.localeCompare(b.fileName);
      }
      if (sort === "lines") {
        const la = metaByFileId.get(a.fileId)?.lineCount ?? 0;
        const lb = metaByFileId.get(b.fileId)?.lineCount ?? 0;
        if (la !== lb) return lb - la;
        return a.fileName.localeCompare(b.fileName);
      }
      if (sort === "name-desc") {
        return b.fileName.localeCompare(a.fileName);
      }
      return a.fileName.localeCompare(b.fileName);
    });
  }, [
    liveFiles,
    normalizedQuery,
    effectiveFolderId,
    metaByFileId,
    folderPathById,
    sort,
    filter,
    dirtyFileIds,
    linksByFileId,
    isBranchLinkedFile,
  ]);

  /** Direct child folders for the active folder (root shows Default + top-level). */
  const visibleChildFolders = useMemo(() => {
    if (normalizedQuery) return [];
    if (effectiveFolderId === null) {
      const defaultTile = orderedFolders.find((f) => isDefaultFolder(f));
      const topLevel = getChildFolders(orderedFolders, null).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      return defaultTile ? [defaultTile, ...topLevel] : topLevel;
    }
    if (effectiveFolderId === DEFAULT_FOLDER_ID) return [];
    return getChildFolders(orderedFolders, effectiveFolderId).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [normalizedQuery, effectiveFolderId, orderedFolders]);

  const breadcrumbTrail = useMemo(
    () => getFolderTrail(orderedFolders, effectiveFolderId),
    [orderedFolders, effectiveFolderId]
  );

  const selectedCount = selectedFileIds.size + selectedFolderIds.size;

  const filteredMaps = useMemo(() => {
    const maps = folioMaps.slice().sort((a, b) => {
      const at = a.title || a.path;
      const bt = b.title || b.path;
      return at.localeCompare(bt);
    });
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
      folioMaps.flatMap((m) => [
        m.title,
        (m.path.split("/").pop() ?? m.path).replace(/\.foliomap$/i, ""),
      ]),
    [folioMaps]
  );

  const filteredQuestions = useMemo(() => {
    const questions = thoughtFormulasQuestions.slice().sort((a, b) => {
      const an = a.question_name || a.question_id;
      const bn = b.question_name || b.question_id;
      return an.localeCompare(bn);
    });
    if (!normalizedQuery) return questions;
    return questions.filter(
      (q) =>
        q.question_name.toLowerCase().includes(normalizedQuery) ||
        q.question_id.toLowerCase().includes(normalizedQuery)
    );
  }, [thoughtFormulasQuestions, normalizedQuery]);

  const domainCounts: Record<GalleryDomain, number> = {
    scripts: liveFiles.length,
    maps: folioMaps.length,
    thoughts: thoughtFormulasQuestions.length,
  };
  const castCount = characterRegistry?.characters.length ?? 0;
  const selectDomain = (next: GalleryDomain) => {
    if (next === domain) return;
    setDomain(next);
    setQuery("");
    setFilter("all");
    setCurrentFolderId(null);
    setMenu(null);
    setCreateState(null);
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
    setLastSelected(null);
  };

  const showFolderTiles =
    domain === "scripts" &&
    normalizedQuery === "" &&
    visibleChildFolders.length > 0;
  const showFolderPill =
    effectiveFolderId === null || normalizedQuery !== "";

  const openCreate = (kind: CreateKind, parentFolderId?: string | null) => {
    setMenu(null);
    setCreateState({
      kind,
      value: "",
      error: null,
      ...(parentFolderId !== undefined ? { parentFolderId } : {}),
    });
  };

  const submitCreate = () => {
    if (!createState) return;
    const value = createState.value.trim();
    // Map creation uses the shared inline confirm-dropdown control.
    if (createState.kind === "map") return;
    if (createState.kind === "question") {
      if (!value) {
        setCreateState({
          ...createState,
          error: "Question name can't be empty.",
        });
        return;
      }
      onCreateQuestion(value);
      setCreateState(null);
      return;
    }
    const targetedParent =
      createState.parentFolderId !== undefined
        ? createState.parentFolderId
        : effectiveFolderId;
    if (createState.kind === "folder") {
      if (!value) {
        setCreateState({ ...createState, error: "Folder name can't be empty." });
        return;
      }
      const parentForFolder = normalizeParentFolderId(targetedParent);
      try {
        createFolder(project, value, parentForFolder);
      } catch (err) {
        setCreateState({
          ...createState,
          error: err instanceof Error ? err.message : "Invalid folder name.",
        });
        return;
      }
      onCreateFolder(value, parentForFolder);
      setCurrentFolderId(parentForFolder);
      setCreateState(null);
      return;
    }
    const targetParent =
      createState.parentFolderId !== undefined
        ? createState.parentFolderId
        : effectiveFolderId;
    const parentForPath = targetParent ?? defaultFolderId;
    const error = validateScriptPathInput(value, project, parentForPath);
    if (error) {
      setCreateState({ ...createState, error });
      return;
    }
    onCreateFile(parentForPath, value);
    if (createState.parentFolderId !== undefined) {
      setCurrentFolderId(parentForPath);
    }
    setCreateState(null);
  };

  const openRename = (state: Exclude<RenameState, null>) => {
    setMenu(null);
    setRenameState(state);
    setRenameError(null);
    if (state.kind === "file") {
      const { base } = splitScriptFileName(state.file.fileName);
      setRenameValue(base || state.file.fileName);
    } else if (state.kind === "folder") {
      setRenameValue(state.folder.name);
    } else if (state.kind === "map") {
      setRenameValue(state.title);
    } else {
      setRenameValue(state.name);
    }
  };

  const submitRename = () => {
    if (!renameState) return;
    const value = renameValue.trim();
    if (renameState.kind === "map") {
      if (!value) {
        setRenameError("Map name can't be empty.");
        return;
      }
      if (value !== renameState.title) {
        onRenameMap(renameState.path, value);
      }
      setRenameState(null);
      return;
    }
    if (renameState.kind === "question") {
      if (!value) {
        setRenameError("Question name can't be empty.");
        return;
      }
      if (value !== renameState.name) {
        onRenameQuestion(renameState.questionId, value);
      }
      setRenameState(null);
      return;
    }
    if (renameState.kind === "folder") {
      if (!value) {
        setRenameError("Folder name can't be empty.");
        return;
      }
      const targetParent = normalizeParentFolderId(
        renameState.folder.parentId
      );
      if (
        folders.some(
          (f) =>
            f.id !== renameState.folder.id &&
            !isDefaultFolder(f) &&
            normalizeParentFolderId(f.parentId) === targetParent &&
            f.name.trim().toLowerCase() === value.toLowerCase()
        )
      ) {
        setRenameError(`Folder "${value}" already exists.`);
        return;
      }
      if (value === renameState.folder.name) {
        setRenameState(null);
        return;
      }
      onRenameFolder(renameState.folder.id, value);
      setRenameState(null);
      return;
    }
    const file = renameState.file;
    const taken = liveFiles
      .filter((f) => f.folderId === file.folderId && f.fileId !== file.fileId)
      .map((f) => f.fileName);
    const error = validateScriptFileName(value, taken, file.fileName);
    if (error) {
      setRenameError(error);
      return;
    }
    const nextName = enforceDialogueExtension(value);
    if (nextName !== file.fileName) onRenameFile(file.fileId, value);
    setRenameState(null);
  };

  const clampMenuPosition = (
    rawLeft: number,
    rawTop: number,
    itemCount: number
  ): { left: number; top: number } => {
    const MENU_WIDTH = 208;
    const itemHeight = 36;
    const menuHeight = Math.min(itemCount * itemHeight + 12, 360);
    const left = Math.max(
      8,
      Math.min(rawLeft, window.innerWidth - MENU_WIDTH - 8)
    );
    const top = Math.max(
      8,
      Math.min(rawTop, window.innerHeight - menuHeight - 8)
    );
    return { left, top };
  };

  const menuPositionFor = (
    anchor: HTMLElement,
    itemCount: number
  ): { left: number; top: number } => {
    const rect = anchor.getBoundingClientRect();
    return clampMenuPosition(rect.right - 208, rect.bottom + 4, itemCount);
  };

  const openFileMenu = useCallback((fileId: string, anchor: HTMLElement) => {
    setMenu((prev) =>
      prev && prev.kind === "file" && prev.id === fileId
        ? null
        : { kind: "file", id: fileId, ...menuPositionFor(anchor, 11) }
    );
  }, []);

  const openFolderMenu = useCallback((folderId: string, anchor: HTMLElement) => {
    setMenu((prev) =>
      prev && prev.kind === "folder" && prev.id === folderId
        ? null
        : { kind: "folder", id: folderId, ...menuPositionFor(anchor, 8) }
    );
  }, []);

  const openFileContextMenu = useCallback((fileId: string, x: number, y: number) => {
    setMenu({ kind: "file", id: fileId, ...clampMenuPosition(x, y, 11) });
  }, []);

  const openFolderContextMenu = useCallback((folderId: string, x: number, y: number) => {
    setMenu({ kind: "folder", id: folderId, ...clampMenuPosition(x, y, 8) });
  }, []);

  const openMapMenu = useCallback((path: string, anchor: HTMLElement) => {
    setMenu((prev) =>
      prev && prev.kind === "map" && prev.id === path
        ? null
        : { kind: "map", id: path, ...menuPositionFor(anchor, 2) }
    );
  }, []);

  const openQuestionMenu = useCallback(
    (questionId: string, anchor: HTMLElement) => {
      setMenu((prev) =>
        prev && prev.kind === "question" && prev.id === questionId
          ? null
          : { kind: "question", id: questionId, ...menuPositionFor(anchor, 2) }
      );
    },
    []
  );

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        }
        showToast(`Copied ${label}`);
      } catch {
        showToast(`Copy failed — select ${text}`);
      }
    },
    [showToast]
  );

  const downloadDialogue = useCallback((file: ScriptFileAST) => {
    const text = draftTexts[file.fileId] ?? file.baselineText ?? "";
    try {
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      /* ignore download errors in constrained environments */
    }
  }, [draftTexts]);

  const toggleStar = useCallback((key: string) => {
    setStars((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
    setLastSelected(null);
  }, []);

  const toggleFileSelected = (fileId: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
    setLastSelected({ kind: "file", id: fileId });
  };

  const toggleFolderSelected = (folderId: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
    setLastSelected({ kind: "folder", id: folderId });
  };

  const selectFileRange = (fileId: string) => {
    const ids = filteredFiles.map((f) => f.fileId);
    const anchorId =
      lastSelected?.kind === "file" ? lastSelected.id : fileId;
    const a = ids.indexOf(anchorId);
    const b = ids.indexOf(fileId);
    if (a < 0 || b < 0) return;
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    setSelectedFileIds(new Set(ids.slice(lo, hi + 1)));
    setLastSelected({ kind: "file", id: fileId });
  };

  const selectFolderRange = (folderId: string) => {
    const ids = visibleChildFolders.map((f) => f.id);
    const anchorId =
      lastSelected?.kind === "folder" ? lastSelected.id : folderId;
    const a = ids.indexOf(anchorId);
    const b = ids.indexOf(folderId);
    if (a < 0 || b < 0) return;
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    setSelectedFolderIds(new Set(ids.slice(lo, hi + 1)));
    setLastSelected({ kind: "folder", id: folderId });
  };

  const handleFileClick = (
    e: ReactMouseEvent,
    file: ScriptFileAST
  ) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      toggleFileSelected(file.fileId);
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      selectFileRange(file.fileId);
      return;
    }
    clearSelection();
    onOpenScript(file.fileId);
  };

  const handleFolderClick = (e: ReactMouseEvent, folder: ScriptFolder) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      toggleFolderSelected(folder.id);
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      selectFolderRange(folder.id);
      return;
    }
    clearSelection();
    setCurrentFolderId(folder.id);
    setQuery("");
    setMenu(null);
  };

  const navigateUp = useCallback(() => {
    if (effectiveFolderId === null) return;
    if (effectiveFolderId === DEFAULT_FOLDER_ID) {
      setCurrentFolderId(null);
      return;
    }
    const folder = orderedFolders.find((f) => f.id === effectiveFolderId);
    setCurrentFolderId(normalizeParentFolderId(folder?.parentId));
  }, [effectiveFolderId, orderedFolders]);

  const handleChooseMoveTarget = (targetId: string | null) => {
    if (!moveState) return;
    if (moveState.kind === "file") {
      onMoveFile(moveState.file.fileId, targetId ?? DEFAULT_FOLDER_ID);
    } else if (moveState.kind === "folder") {
      onMoveFolder?.(moveState.folder.id, targetId);
    } else {
      for (const fileId of moveState.fileIds) {
        onMoveFile(fileId, targetId ?? DEFAULT_FOLDER_ID);
      }
      for (const folderId of moveState.folderIds) {
        onMoveFolder?.(folderId, targetId);
      }
      clearSelection();
    }
    setMoveState(null);
    setMenu(null);
  };

  const readDroppedFile = async (file: File): Promise<string> => {
    if (typeof file.text === "function") return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
  };

  const importOsFiles = useCallback(
    async (targetFolderId: string, fileList: FileList | File[]) => {
      const arr = Array.from(fileList).filter((f) =>
        /\.dialogue$/i.test(f.name)
      );
      if (arr.length === 0) return;
      for (const file of arr) {
        try {
          const text = await readDroppedFile(file);
          onImportFile?.(targetFolderId, file.name, text);
        } catch {
          /* skip unreadable file */
        }
      }
      showToast(
        `Imported ${arr.length} .dialogue file${arr.length === 1 ? "" : "s"}`
      );
    },
    [onImportFile, showToast]
  );

  const handleFolderDrop = (
    e: ReactDragEvent,
    targetFolderId: string,
    targetParentIdForFolder: string | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    setDragOverRoot(false);
    const draggedFolderId =
      e.dataTransfer.getData("application/mss-folder-id");
    if (draggedFolderId) {
      if (draggedFolderId !== targetFolderId) {
        onMoveFolder?.(draggedFolderId, targetParentIdForFolder);
      }
      return;
    }
    const draggedFileId = e.dataTransfer.getData("application/mss-file-id");
    if (draggedFileId) {
      onMoveFile(draggedFileId, targetFolderId);
      return;
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void importOsFiles(targetFolderId, e.dataTransfer.files);
    }
  };

  const handleBreadcrumbDrop = (
    e: ReactDragEvent,
    targetFolderId: string | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    setDragOverRoot(false);
    const draggedFolderId =
      e.dataTransfer.getData("application/mss-folder-id");
    if (draggedFolderId) {
      onMoveFolder?.(draggedFolderId, targetFolderId);
      return;
    }
    const draggedFileId = e.dataTransfer.getData("application/mss-file-id");
    if (draggedFileId) {
      onMoveFile(draggedFileId, targetFolderId ?? DEFAULT_FOLDER_ID);
    }
  };

  const renderFileMenu = (file: ScriptFileAST) => {
    if (!menu || menu.kind !== "file" || menu.id !== file.fileId) return null;
    const isDirty =
      dirtyFileIds.has(file.fileId) ||
      getFileGitStatus(file, dirtyFileIds.has(file.fileId)) !== null;
    const items: Array<{
      id: string;
      label: string;
      testId: string;
      onClick: () => void;
      danger?: boolean;
      disabled?: boolean;
    }> = [
      {
        id: "open",
        label: "Open in Script",
        testId: "mss-gallery-file-open",
        onClick: () => {
          setMenu(null);
          onOpenScript(file.fileId);
        },
      },
      {
        id: "diff",
        label: "View Diff vs HEAD",
        testId: "mss-gallery-file-diff",
        disabled: !isDirty,
        onClick: () => {
          setMenu(null);
          setDiffFileId(file.fileId);
        },
      },
      {
        id: "rename",
        label: "Rename",
        testId: "mss-gallery-file-rename",
        onClick: () => openRename({ kind: "file", file }),
      },
      {
        id: "duplicate",
        label: "Duplicate",
        testId: "mss-gallery-file-duplicate",
        onClick: () => {
          setMenu(null);
          onDuplicateFile?.(file.fileId);
        },
      },
      {
        id: "move",
        label: "Move to…",
        testId: "mss-gallery-file-move",
        onClick: () => {
          setMenu(null);
          setMoveState({ kind: "file", file });
        },
      },
      {
        id: "copy-path",
        label: "Copy Repo Path",
        testId: "mss-gallery-file-copy-path",
        onClick: () => {
          setMenu(null);
          void copyText(file.repoPath, "repo path");
        },
      },
      {
        id: "copy-res",
        label: "Copy res:// Path",
        testId: "mss-gallery-file-copy-res",
        onClick: () => {
          setMenu(null);
          const clean = file.repoPath.replace(/^\/+/, "");
          void copyText(`res://${clean}`, "res:// path");
        },
      },
      {
        id: "download",
        label: "Download .dialogue",
        testId: "mss-gallery-file-download",
        onClick: () => {
          setMenu(null);
          downloadDialogue(file);
          showToast(`Downloaded ${file.fileName}`);
        },
      },
      ...(isDirty
        ? [
            {
              id: "revert",
              label: "Revert to HEAD",
              testId: "mss-gallery-file-revert",
              onClick: () => {
                setMenu(null);
                onRevertFile?.(file.fileId);
                showToast(`Reverted ${file.fileName} to HEAD`);
              },
            },
          ]
        : []),
      {
        id: "delete",
        label: "Delete",
        testId: "mss-gallery-file-delete",
        onClick: () => {
          setMenu(null);
          setDeleteConfirm({ kind: "file", file });
        },
        danger: true,
      },
    ];
    return (
      <div
        data-gallery-menu="true"
        data-testid="mss-gallery-file-menu"
        role="menu"
        aria-label={`Actions for ${file.fileName}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        className="fixed z-50 flex max-h-[70vh] w-52 flex-col overflow-y-auto rounded-lg border p-1 text-xs shadow-xl"
        style={{
          left: menu.left,
          top: menu.top,
          borderColor: "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            data-testid={item.testId}
            disabled={item.disabled}
            onClick={item.onClick}
            className="flex min-h-[36px] shrink-0 items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-35"
            style={{ color: item.danger ? "#E11D48" : "var(--mss-ink)" }}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  };

  const renderFolderMenu = (folder: ScriptFolder) => {
    if (!menu || menu.kind !== "folder" || menu.id !== folder.id) return null;
    const isDefault = isDefaultFolder(folder);
    const folderRepoPath = resolveFolderRepoPath(
      project.targetDialogueDir,
      folder
    );
    return (
      <div
        data-gallery-menu="true"
        data-testid="mss-gallery-folder-menu"
        role="menu"
        aria-label={`Actions for folder ${folder.name}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        className="fixed z-50 flex max-h-[70vh] w-52 flex-col overflow-y-auto rounded-lg border p-1 text-xs shadow-xl"
        style={{
          left: menu.left,
          top: menu.top,
          borderColor: "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-folder-open"
          onClick={() => {
            setMenu(null);
            setCurrentFolderId(folder.id);
            setQuery("");
          }}
          className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          Open
        </button>
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-folder-new-folder"
          onClick={() => openCreate("folder", folder.id)}
          className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          New Folder inside
        </button>
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-folder-new-script"
          onClick={() => openCreate("file", folder.id)}
          className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          New Script inside
        </button>
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-folder-rename"
          disabled={isDefault}
          onClick={() => openRename({ kind: "folder", folder })}
          className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80 disabled:opacity-35"
        >
          Rename
        </button>
        {!isDefault && (
          <button
            type="button"
            role="menuitem"
            data-testid="mss-gallery-folder-move"
            onClick={() => {
              setMenu(null);
              setMoveState({ kind: "folder", folder });
            }}
            className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
          >
            Move to…
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-folder-copy-path"
          onClick={() => {
            setMenu(null);
            void copyText(folderRepoPath, "folder path");
          }}
          className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          Copy Folder Path
        </button>
        {!isDefault && (
          <button
            type="button"
            role="menuitem"
            data-testid="mss-gallery-folder-delete"
            onClick={() => {
              setMenu(null);
              setDeleteConfirm({ kind: "folder", folder });
            }}
            className="flex min-h-[36px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
            style={{ color: "#E11D48" }}
          >
            Delete folder
          </button>
        )}
      </div>
    );
  };

  const renderGitBadge = (file: ScriptFileAST, isDirty: boolean) => {
    const status = getFileGitStatus(file, isDirty);
    if (!status) return null;
    const color =
      status === "A"
        ? "#16a34a"
        : status === "R"
          ? "#2563eb"
          : "var(--mss-warning, #d97706)";
    const bg =
      status === "A"
        ? "color-mix(in srgb, #16a34a 14%, transparent)"
        : status === "R"
          ? "color-mix(in srgb, #2563eb 14%, transparent)"
          : "color-mix(in srgb, var(--mss-warning, #d97706) 14%, transparent)";
    const title =
      status === "A"
        ? "Added — new unpublished script"
        : status === "R"
          ? "Renamed / moved — unpublished path change"
          : "Modified — unpublished changes";
    return (
      <button
        type="button"
        data-testid="mss-gallery-git-badge"
        data-status={status}
        title={title}
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setDiffFileId(file.fileId);
        }}
        className="inline-flex h-4 min-w-[16px] items-center justify-center rounded px-1 text-[9px] font-bold leading-none"
        style={{ color, background: bg, border: `1px solid ${color}` }}
      >
        {status}
      </button>
    );
  };

  const renderScriptCard = (file: ScriptFileAST) => {
    const meta = metaByFileId.get(file.fileId);
    const links = linksByFileId.get(file.fileId);
    const { base, extension } = splitScriptFileName(file.fileName);
    const isDirty = dirtyFileIds.has(file.fileId);
    const isActive = activeFileId === file.fileId;
    const isSelected = selectedFileIds.has(file.fileId);
    const isStarred = stars.has(`file:${file.fileId}`);
    const folderName = folderPathById.get(file.folderId) ?? "Default";
    const speakers = meta?.speakers ?? [];
    return (
      <article
        key={file.fileId}
        data-testid="mss-gallery-script-card"
        data-file-id={file.fileId}
        data-dirty={isDirty ? "true" : "false"}
        data-selected={isSelected ? "true" : "false"}
        role="button"
        tabIndex={0}
        draggable
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openFileContextMenu(file.fileId, e.clientX, e.clientY);
        }}
        onDragStart={(e) => {
          if ((e.target as HTMLElement).closest("button, input")) {
            e.preventDefault();
            return;
          }
          setDialogueDragPayload(e.dataTransfer, {
            fileId: file.fileId,
            repoPath: file.repoPath,
            fileName: file.fileName,
          });
          e.dataTransfer.setData("application/mss-drag-kind", "file");
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={(e) => handleFileClick(e, file)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (
              !(e.target as HTMLElement).closest("button, input")
            ) {
              onOpenScript(file.fileId);
            }
          }
        }}
        className="relative flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border p-3 text-left shadow-sm transition-shadow hover:shadow-md"
        style={{
          borderColor: isSelected
            ? "var(--mss-cta)"
            : isActive
              ? "var(--mss-cta)"
              : "var(--mss-border)",
          background: isSelected
            ? "color-mix(in srgb, var(--mss-cta) 10%, var(--mss-card-bg))"
            : "var(--mss-card-bg)",
          color: "var(--mss-ink)",
          outline: "none",
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <input
              type="checkbox"
              data-testid="mss-gallery-select-file"
              aria-label={`Select ${file.fileName}`}
              checked={isSelected}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const native = e.nativeEvent as MouseEvent;
                if (native.shiftKey) selectFileRange(file.fileId);
                else toggleFileSelected(file.fileId);
              }}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer"
              style={{ accentColor: "var(--mss-cta)" }}
            />
            <div className="min-w-0 flex-1">
              <h3
                data-testid="mss-gallery-script-title"
                title={file.fileName}
                className="break-words text-[13px] font-semibold leading-snug"
              >
                {base}
                {extension && (
                  <span
                    data-testid="mss-gallery-dialogue-badge"
                    className="mss-pill ml-1 inline-flex shrink-0 items-center border px-1.5 py-0.5 align-middle text-[9px] font-semibold opacity-70"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }}
                  >
                    {extension}
                  </span>
                )}
              </h3>
              {showFolderPill && (
                <span
                  data-testid="mss-gallery-folder-pill"
                  className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full border px-1.5 py-0.5 text-[9px] font-medium"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{folderName}</span>
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="mss-gallery-star-btn"
              aria-label={isStarred ? `Unstar ${file.fileName}` : `Star ${file.fileName}`}
              aria-pressed={isStarred}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggleStar(`file:${file.fileId}`);
              }}
              className="flex h-11 w-8 items-center justify-center rounded-lg hover:opacity-80"
              style={{ color: isStarred ? "#eab308" : "var(--mss-ink-muted)" }}
            >
              <Star
                className="h-3.5 w-3.5"
                aria-hidden="true"
                fill={isStarred ? "currentColor" : "none"}
              />
            </button>
            <button
              type="button"
              data-testid="mss-gallery-more-btn"
              aria-label={`Actions for ${file.fileName}`}
              aria-haspopup="menu"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                openFileMenu(file.fileId, e.currentTarget);
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-xs hover:opacity-80"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink-muted)",
              }}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <p
          data-testid="mss-gallery-preview"
          className="line-clamp-3 min-h-[3.6rem] text-[11px] leading-relaxed"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {meta?.previewSnippet
            ? `“${truncatePreview(meta.previewSnippet)}”`
            : "No dialogue lines yet."}
        </p>

        <div
          data-testid="mss-gallery-meta"
          className="mt-auto flex flex-wrap items-center gap-1.5 text-[10px]"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {renderGitBadge(file, isDirty)}
          {isDirty && (
            <span
              data-testid="mss-gallery-dirty-dot"
              title="Unpublished changes"
              aria-label="Unpublished changes"
              className="inline-flex items-center gap-1 font-semibold"
              style={{ color: "var(--mss-warning, #d97706)" }}
            >
              <span
                aria-hidden
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ background: "var(--mss-warning, #d97706)" }}
              />
              Unpublished
            </span>
          )}
          <span
            data-testid="mss-gallery-line-count"
            className="tabular-nums"
          >
            {meta?.lineCount ?? 0} line{(meta?.lineCount ?? 0) === 1 ? "" : "s"}
          </span>
          {speakers.slice(0, 2).map((speaker) => (
            <span
              key={speaker}
              className="mss-pill max-w-[90px] truncate border px-1.5 py-0.5 text-[9px]"
              style={{ borderColor: "var(--mss-border)" }}
              title={speaker}
            >
              {speaker}
            </span>
          ))}
          {speakers.length > 2 && <span>+{speakers.length - 2}</span>}
          {links && links.mapCount > 0 && (
            <span
              data-testid="mss-gallery-linked-map"
              className="mss-pill inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold"
              style={{
                borderColor: "var(--mss-cta)",
                color: "var(--mss-cta)",
              }}
              title={`Referenced in ${links.mapCount} Story Map${
                links.mapCount === 1 ? "" : "s"
              }`}
            >
              <MapIcon className="h-2.5 w-2.5" aria-hidden="true" />
              Story Map{links.mapCount > 1 ? ` ${links.mapCount}` : ""}
            </span>
          )}
          {links && links.formulaCount > 0 && (
            <span
              data-testid="mss-gallery-linked-thought"
              className="mss-pill inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold"
              style={{
                borderColor: "var(--mss-cta)",
                color: "var(--mss-cta)",
              }}
              title={`Referenced in ${links.formulaCount} Thought Connection row${
                links.formulaCount === 1 ? "" : "s"
              }`}
            >
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              Thought{links.formulaCount > 1 ? ` ${links.formulaCount}` : ""}
            </span>
          )}
        </div>

        {renderFileMenu(file)}
      </article>
    );
  };

  const renderScriptRow = (file: ScriptFileAST) => {
    const meta = metaByFileId.get(file.fileId);
    const links = linksByFileId.get(file.fileId);
    const { base, extension } = splitScriptFileName(file.fileName);
    const isDirty = dirtyFileIds.has(file.fileId);
    const isActive = activeFileId === file.fileId;
    const isSelected = selectedFileIds.has(file.fileId);
    const isStarred = stars.has(`file:${file.fileId}`);
    const folderName = folderPathById.get(file.folderId) ?? "Default";
    const speakers = meta?.speakers ?? [];
    const lineCount = meta?.lineCount ?? 0;
    return (
      <div
        key={file.fileId}
        data-testid="mss-gallery-script-row"
        data-file-id={file.fileId}
        data-dirty={isDirty ? "true" : "false"}
        data-selected={isSelected ? "true" : "false"}
        role="button"
        tabIndex={0}
        draggable
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openFileContextMenu(file.fileId, e.clientX, e.clientY);
        }}
        onDragStart={(e) => {
          if ((e.target as HTMLElement).closest("button, input")) {
            e.preventDefault();
            return;
          }
          setDialogueDragPayload(e.dataTransfer, {
            fileId: file.fileId,
            repoPath: file.repoPath,
            fileName: file.fileName,
          });
          e.dataTransfer.setData("application/mss-drag-kind", "file");
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={(e) => handleFileClick(e, file)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (
              !(e.target as HTMLElement).closest("button, input")
            ) {
              onOpenScript(file.fileId);
            }
          }
        }}
        className="relative grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t px-3 py-2 text-xs hover:opacity-95 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1.5fr)_auto_auto]"
        style={{
          borderColor: "var(--mss-border)",
          background: isSelected
            ? "color-mix(in srgb, var(--mss-cta) 10%, var(--mss-card-bg))"
            : isActive
              ? "var(--mss-pill-portal-bg)"
              : "var(--mss-card-bg)",
          color: isActive ? "var(--mss-pill-portal-ink)" : "var(--mss-ink)",
        }}
      >
        <div className="flex min-w-0 items-start gap-2">
          <input
            type="checkbox"
            data-testid="mss-gallery-select-file"
            aria-label={`Select ${file.fileName}`}
            checked={isSelected}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const native = e.nativeEvent as MouseEvent;
              if (native.shiftKey) selectFileRange(file.fileId);
              else toggleFileSelected(file.fileId);
            }}
            className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer"
            style={{ accentColor: "var(--mss-cta)" }}
          />
          <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
            <FileText
              data-testid="mss-gallery-list-file-icon"
              className="h-3.5 w-3.5"
              aria-hidden="true"
              style={{ color: "var(--mss-ink-muted)" }}
            />
            {isDirty && (
              <span
                data-testid="mss-gallery-list-dirty-dot"
                title="Unpublished changes"
                aria-label="Unpublished changes"
                className="absolute -right-1 -top-1 inline-block h-2 w-2 rounded-full"
                style={{ background: "var(--mss-warning, #d97706)" }}
              >
                <span className="sr-only">Unpublished changes</span>
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <span
              data-testid="mss-gallery-script-title"
              title={file.fileName}
              className="flex min-w-0 flex-wrap items-center gap-1 font-semibold"
            >
              <span className="min-w-0 truncate">{base}</span>
              {extension && (
                <span
                  data-testid="mss-gallery-dialogue-badge"
                  className="mss-pill shrink-0 border px-1.5 py-0.5 text-[9px] font-semibold opacity-70"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  {extension}
                </span>
              )}
              {renderGitBadge(file, isDirty)}
              <button
                type="button"
                data-testid="mss-gallery-star-btn"
                aria-label={isStarred ? `Unstar ${file.fileName}` : `Star ${file.fileName}`}
                aria-pressed={isStarred}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleStar(`file:${file.fileId}`);
                }}
                className="inline-flex h-5 w-5 items-center justify-center rounded hover:opacity-75"
                style={{ color: isStarred ? "#eab308" : "var(--mss-ink-muted)" }}
              >
                <Star
                  className="h-3 w-3"
                  aria-hidden="true"
                  fill={isStarred ? "currentColor" : "none"}
                />
              </button>
            </span>
            <span
              className="block truncate text-[10px] tabular-nums sm:hidden"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              {showFolderPill ? `${folderName} · ` : ""}
              {lineCount} line{lineCount === 1 ? "" : "s"}
            </span>
          </div>
        </div>
        <span
          data-testid="mss-gallery-list-folder"
          className="hidden min-w-0 items-center gap-1 truncate text-[11px] sm:flex"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {showFolderPill && (
            <>
              <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{folderName}</span>
            </>
          )}
        </span>
        <span className="hidden min-w-0 flex-wrap items-center gap-1 sm:flex">
          {speakers.length === 0 ? (
            <span
              className="text-[11px]"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              —
            </span>
          ) : (
            speakers.slice(0, 2).map((speaker) => (
              <span
                key={speaker}
                data-testid="mss-gallery-speaker-pill"
                className="mss-pill max-w-[90px] truncate border px-1.5 py-0.5 text-[9px] font-semibold"
                style={{ borderColor: "var(--mss-border)" }}
                title={speaker}
              >
                {speaker}
              </span>
            ))
          )}
          {speakers.length > 2 && (
            <span className="text-[10px]">+{speakers.length - 2}</span>
          )}
          {links && links.mapCount > 0 && (
            <span
              data-testid="mss-gallery-linked-map"
              className="mss-pill inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold"
              style={{
                borderColor: "var(--mss-cta)",
                color: "var(--mss-cta)",
              }}
              title={`Referenced in ${links.mapCount} Story Map${
                links.mapCount === 1 ? "" : "s"
              }`}
            >
              <MapIcon className="h-2.5 w-2.5" aria-hidden="true" />
              Story Map{links.mapCount > 1 ? ` ${links.mapCount}` : ""}
            </span>
          )}
          {links && links.formulaCount > 0 && (
            <span
              data-testid="mss-gallery-linked-thought"
              className="mss-pill inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold"
              style={{
                borderColor: "var(--mss-cta)",
                color: "var(--mss-cta)",
              }}
              title={`Referenced in ${links.formulaCount} Thought Connection row${
                links.formulaCount === 1 ? "" : "s"
              }`}
            >
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              Thought{links.formulaCount > 1 ? ` ${links.formulaCount}` : ""}
            </span>
          )}
        </span>
        <span
          data-testid="mss-gallery-line-count"
          className="hidden flex-col items-end whitespace-nowrap text-[10px] tabular-nums sm:flex"
        >
          <span>
            {lineCount} line{lineCount === 1 ? "" : "s"}
          </span>
          <span
            style={{
              color: isDirty
                ? "var(--mss-warning, #d97706)"
                : "var(--mss-ink-muted)",
            }}
          >
            {isDirty ? "Unpublished" : "Synced"}
          </span>
        </span>
        <button
          type="button"
          data-testid="mss-gallery-more-btn"
          aria-label={`Actions for ${file.fileName}`}
          aria-haspopup="menu"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            openFileMenu(file.fileId, e.currentTarget);
          }}
          className="flex h-11 w-11 items-center justify-center rounded-lg border text-xs hover:opacity-80"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
        {renderFileMenu(file)}
      </div>
    );
  };

  type MapEntry = FilesGalleryPageProps["folioMaps"][number];
  type QuestionEntry =
    FilesGalleryPageProps["thoughtFormulasQuestions"][number];

  const mapModeLabel = (path: string): string =>
    project.folioMaps?.[path]?.mode === "week_flow" ? "Week Flow" : "Notes";

  const renderMapMenu = (m: MapEntry) => {
    if (!menu || menu.kind !== "map" || menu.id !== m.path) return null;
    const title = m.title || m.path.split("/").pop() || m.path;
    return (
      <div
        data-gallery-menu="true"
        data-testid="mss-gallery-map-menu"
        role="menu"
        aria-label={`Actions for story map ${title}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 flex w-44 flex-col rounded-lg border p-1 text-xs shadow-xl"
        style={{
          left: menu.left,
          top: menu.top,
          borderColor: "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-map-rename"
          onClick={() => openRename({ kind: "map", path: m.path, title })}
          className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          Rename map
        </button>
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-map-delete"
          onClick={() => {
            setMenu(null);
            setDeleteConfirm({
              kind: "map",
              path: m.path,
              title,
              nodes: m.nodes,
            });
          }}
          className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
          style={{ color: "#E11D48" }}
        >
          Delete map
        </button>
      </div>
    );
  };

  const renderThoughtMenu = (q: QuestionEntry) => {
    if (!menu || menu.kind !== "question" || menu.id !== q.question_id) {
      return null;
    }
    const name = q.question_name || q.question_id;
    return (
      <div
        data-gallery-menu="true"
        data-testid="mss-gallery-thought-menu"
        role="menu"
        aria-label={`Actions for question ${name}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 flex w-44 flex-col rounded-lg border p-1 text-xs shadow-xl"
        style={{
          left: menu.left,
          top: menu.top,
          borderColor: "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-thought-rename"
          onClick={() =>
            openRename({
              kind: "question",
              questionId: q.question_id,
              name: q.question_name,
            })
          }
          className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          Rename question
        </button>
        <button
          type="button"
          role="menuitem"
          data-testid="mss-gallery-thought-delete"
          onClick={() => {
            setMenu(null);
            setDeleteConfirm({
              kind: "question",
              questionId: q.question_id,
              name,
              recipeCount: q.recipeCount,
            });
          }}
          className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
          style={{ color: "#E11D48" }}
        >
          Delete question
        </button>
      </div>
    );
  };

  const renderMapItem = (m: MapEntry, asRow: boolean) => {
    const fileName = m.path.split("/").pop() ?? m.path;
    const title = m.title || fileName;
    const modeLabel = mapModeLabel(m.path);
    const questionCount = countMapQuestions(project.folioMaps?.[m.path]);
    const isActive = activeMapPath === m.path;
    const common = (
      <>
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <MapIcon
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
            style={{ color: "var(--mss-cta)" }}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                data-testid="mss-gallery-map-mode"
                className="rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                {modeLabel}
              </span>
              {m.dirty && (
                <span
                  data-testid="mss-gallery-map-dirty-dot"
                  title="Unsynced map changes"
                  aria-label="unsynced map changes"
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ background: "var(--mss-warning, #d97706)" }}
                />
              )}
            </div>
            <div
              data-testid="mss-gallery-map-title"
              title={title}
              className="mt-1 break-words text-xs font-semibold leading-snug"
            >
              {title}
            </div>
            <div
              data-testid="mss-gallery-map-count"
              className="mt-0.5 text-[10px] tabular-nums"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              {m.nodes} node{m.nodes === 1 ? "" : "s"} · {questionCount}{" "}
              question{questionCount === 1 ? "" : "s"}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="mss-gallery-map-open"
            onClick={() => onOpenMap(m.path)}
            className="mss-touch-target inline-flex min-h-[44px] items-center rounded-lg px-3 text-xs font-semibold sm:min-h-[34px]"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
            }}
          >
            Open
          </button>
          <button
            type="button"
            data-testid="mss-gallery-map-more-btn"
            aria-label={`Actions for story map ${title}`}
            aria-haspopup="menu"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              openMapMenu(m.path, e.currentTarget);
            }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-xs hover:opacity-80"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </>
    );
    if (asRow) {
      return (
        <div
          key={m.path}
          data-testid="mss-gallery-map-row"
          data-map-path={m.path}
          className="relative flex min-w-0 flex-wrap items-center gap-2 border-b px-3 py-2 last:border-b-0"
          style={{
            borderColor: "var(--mss-border)",
            background: isActive
              ? "color-mix(in srgb, var(--mss-cta) 8%, transparent)"
              : undefined,
          }}
        >
          {common}
          {renderMapMenu(m)}
        </div>
      );
    }
    return (
      <div
        key={m.path}
        data-testid="mss-gallery-map-card"
        data-map-path={m.path}
        className="relative flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border p-3 shadow-sm"
        style={{
          borderColor: isActive ? "var(--mss-cta)" : "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        {common}
        {renderMapMenu(m)}
      </div>
    );
  };

  const renderThoughtItem = (q: QuestionEntry, asRow: boolean) => {
    const title = q.question_name || q.question_id;
    const isActive = activeQuestionId === q.question_id;
    const warningTitle = `${q.warningCount} warning${
      q.warningCount === 1 ? "" : "s"
    } — Unresolved Thought Connection or dialogue warning`;
    const common = (
      <>
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <Sparkles
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
            style={{ color: "var(--mss-cta)" }}
          />
          <div className="min-w-0 flex-1">
            <div
              data-testid="mss-gallery-thought-title"
              title={title}
              className="break-words text-xs font-semibold leading-snug"
            >
              {title}
            </div>
            <div
              className="mt-0.5 truncate font-mono text-[10px]"
              style={{ color: "var(--mss-ink-muted)" }}
              title={q.question_id}
            >
              {q.question_id}
            </div>
            <div
              className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <span
                data-testid="mss-gallery-thought-recipe-count"
                className="tabular-nums"
              >
                {q.recipeCount} recipe{q.recipeCount === 1 ? "" : "s"}
              </span>
              {q.warningCount > 0 && (
                <span
                  data-testid="mss-gallery-thought-warning-dot"
                  title={warningTitle}
                  aria-label={warningTitle}
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ background: "var(--mss-warning, #d97706)" }}
                />
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="mss-gallery-thought-open"
            onClick={() => onOpenQuestion(q.question_id)}
            className="mss-touch-target inline-flex min-h-[44px] items-center rounded-lg px-3 text-xs font-semibold sm:min-h-[34px]"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
            }}
          >
            Open
          </button>
          <button
            type="button"
            data-testid="mss-gallery-thought-more-btn"
            aria-label={`Actions for question ${title}`}
            aria-haspopup="menu"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              openQuestionMenu(q.question_id, e.currentTarget);
            }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-xs hover:opacity-80"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </>
    );
    if (asRow) {
      return (
        <div
          key={q.question_id}
          data-testid="mss-gallery-thought-row"
          data-question-id={q.question_id}
          className="relative flex min-w-0 flex-wrap items-center gap-2 border-b px-3 py-2 last:border-b-0"
          style={{
            borderColor: "var(--mss-border)",
            background: isActive
              ? "color-mix(in srgb, var(--mss-cta) 8%, transparent)"
              : undefined,
          }}
        >
          {common}
          {renderThoughtMenu(q)}
        </div>
      );
    }
    return (
      <div
        key={q.question_id}
        data-testid="mss-gallery-thought-card"
        data-question-id={q.question_id}
        className="relative flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border p-3 shadow-sm"
        style={{
          borderColor: isActive ? "var(--mss-cta)" : "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
        }}
      >
        {common}
        {renderThoughtMenu(q)}
      </div>
    );
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (domain !== "scripts") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (renameState || moveState || deleteConfirm) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedFileIds(new Set(filteredFiles.map((f) => f.fileId)));
        setSelectedFolderIds(
          new Set(
            visibleChildFolders
              .filter((f) => !isDefaultFolder(f))
              .map((f) => f.id)
          )
        );
        return;
      }
      if (e.key === "Escape") {
        if (selectedCount > 0 || menu) {
          if (!menu) e.preventDefault();
          clearSelection();
        }
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        navigateUp();
        return;
      }
      if (selectedCount !== 1) return;
      if (e.key === "F2") {
        if (selectedFileIds.size === 1 && selectedFolderIds.size === 0) {
          const id = Array.from(selectedFileIds)[0]!;
          const file = liveFiles.find((f) => f.fileId === id);
          if (file) {
            e.preventDefault();
            openRename({ kind: "file", file });
          }
        } else if (
          selectedFolderIds.size === 1 &&
          selectedFileIds.size === 0
        ) {
          const id = Array.from(selectedFolderIds)[0]!;
          const folder = orderedFolders.find((f) => f.id === id);
          if (folder && !isDefaultFolder(folder)) {
            e.preventDefault();
            openRename({ kind: "folder", folder });
          }
        }
        return;
      }
      if (e.key === "Enter") {
        if (selectedFileIds.size === 1 && selectedFolderIds.size === 0) {
          const id = Array.from(selectedFileIds)[0]!;
          if (liveFiles.some((f) => f.fileId === id)) {
            e.preventDefault();
            clearSelection();
            onOpenScript(id);
          }
        } else if (
          selectedFolderIds.size === 1 &&
          selectedFileIds.size === 0
        ) {
          const id = Array.from(selectedFolderIds)[0]!;
          if (orderedFolders.some((f) => f.id === id)) {
            e.preventDefault();
            clearSelection();
            setCurrentFolderId(id);
            setQuery("");
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    domain,
    filteredFiles,
    visibleChildFolders,
    selectedCount,
    selectedFileIds,
    selectedFolderIds,
    liveFiles,
    orderedFolders,
    selectedCount,
    menu,
    renameState,
    moveState,
    deleteConfirm,
    clearSelection,
    navigateUp,
    onOpenScript,
    openRename,
  ]);

  const fileDeleteImpact =
    deleteConfirm?.kind === "file"
      ? getFileDeletionImpact(project, {
          repoPath: deleteConfirm.file.repoPath,
        })
      : null;
  const fileDeleteRefs = fileDeleteImpact?.formulaRefs ?? [];
  const fileDeleteMapRefs = fileDeleteImpact?.mapRefs ?? [];

  return (
    <div
      data-testid="mss-files-gallery"
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      tabIndex={-1}
      onDragOver={(e) => {
        if (domain !== "scripts") return;
        if (
          e.dataTransfer.types.includes("Files") &&
          !(e.target as HTMLElement).closest(
            "[data-testid='mss-gallery-folder-card']"
          )
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDragOverRoot(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOverRoot(false);
        }
      }}
      onDrop={(e) => {
        if (domain !== "scripts") return;
        if (
          e.dataTransfer.getData("application/mss-file-id") ||
          e.dataTransfer.getData("application/mss-folder-id")
        ) {
          return;
        }
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setDragOverRoot(false);
          const targetFolder =
            effectiveFolderId && effectiveFolderId !== DEFAULT_FOLDER_ID
              ? effectiveFolderId
              : defaultFolderId;
          void importOsFiles(targetFolder, e.dataTransfer.files);
        }
      }}
      style={{
        background: "var(--mss-canvas-bg)",
        color: "var(--mss-ink)",
        outline: dragOverRoot
          ? "2px dashed var(--mss-cta)"
          : undefined,
        outlineOffset: dragOverRoot ? "-6px" : undefined,
      }}
    >
      {/* Toolbar / breadcrumbs */}
      <header
        className="shrink-0 space-y-2 border-b px-4 py-3"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-card-bg)",
        }}
      >
        {/* 3-pill domain switcher + shared Cast trigger */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="File domains"
            data-testid="mss-gallery-domains"
            className="grid min-w-0 flex-1 grid-cols-3 gap-1 rounded-xl border p-0.5 sm:max-w-[360px]"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-canvas-bg)",
            }}
          >
            {GALLERY_DOMAINS.map((d) => {
              const active = domain === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`mss-gallery-domain-${d.id}`}
                  onClick={() => selectDomain(d.id)}
                  className="mss-pill min-h-[36px] min-w-0 truncate px-1.5 py-1 text-[11px] font-semibold transition-colors"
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
                  {d.label} ({domainCounts[d.id]})
                </button>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="mss-gallery-open-cast-modal"
              onClick={() => setCastOpen(true)}
              className="mss-touch-target inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-opacity hover:opacity-80"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Cast ({castCount})
            </button>
            {onOpenTagsModal && (
              <button
                type="button"
                data-testid="mss-gallery-open-tags-modal"
                onClick={onOpenTagsModal}
                className="mss-touch-target inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-opacity hover:opacity-80"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink)",
                }}
              >
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                Tags ({lineTagsCount ?? 5})
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="mss-files-back"
              onClick={onBack}
              aria-label="Back to workspace"
              className="mss-pill inline-flex min-h-[36px] items-center gap-1 border px-2.5 text-xs font-medium"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back
            </button>
            <nav
              data-testid="mss-files-breadcrumb"
              aria-label="File system breadcrumb"
              className="flex min-w-0 flex-wrap items-center gap-1 text-xs"
            >
              <button
                type="button"
                data-testid="mss-files-breadcrumb-all"
                aria-current={
                  domain !== "scripts" || effectiveFolderId === null
                    ? "page"
                    : undefined
                }
                onClick={() => {
                  setCurrentFolderId(null);
                  setQuery("");
                  clearSelection();
                }}
                onDragOver={(e) => {
                  if (
                    domain === "scripts" &&
                    (e.dataTransfer.types.includes("application/mss-file-id") ||
                      e.dataTransfer.types.includes("application/mss-folder-id"))
                  ) {
                    e.preventDefault();
                    setDragOverRoot(true);
                  }
                }}
                onDragLeave={() => setDragOverRoot(false)}
                onDrop={(e) => {
                  if (domain === "scripts") handleBreadcrumbDrop(e, null);
                }}
                className="rounded px-1.5 py-0.5 font-semibold hover:opacity-75"
                style={{
                  color:
                    domain !== "scripts" || effectiveFolderId === null
                      ? "var(--mss-cta)"
                      : "var(--mss-ink-muted)",
                  background: dragOverRoot
                    ? "color-mix(in srgb, var(--mss-cta) 16%, transparent)"
                    : undefined,
                  outline: dragOverRoot ? "1px solid var(--mss-cta)" : undefined,
                }}
              >
                {domain === "scripts"
                  ? "All Files"
                  : domain === "maps"
                    ? "All Maps"
                    : "All Thoughts"}
              </button>
              {domain === "scripts" &&
                breadcrumbTrail.map((segment, index) => {
                  const isLast = index === breadcrumbTrail.length - 1;
                  const dropTargetParentId = isDefaultFolder(segment)
                    ? null
                    : segment.id;
                  const dragKey = `crumb:${segment.id}`;
                  const isDragOver = dragOverFolderId === dragKey;
                  return (
                    <span
                      key={segment.id}
                      className="inline-flex min-w-0 items-center gap-1"
                    >
                      <ChevronRight
                        className="h-3 w-3 shrink-0 opacity-50"
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        data-testid={
                          isLast
                            ? "mss-files-breadcrumb-folder"
                            : "mss-files-breadcrumb-ancestor"
                        }
                        aria-current={isLast ? "page" : undefined}
                        onClick={() => {
                          setCurrentFolderId(segment.id);
                          setQuery("");
                        }}
                        onDragOver={(e) => {
                          if (
                            e.dataTransfer.types.includes(
                              "application/mss-file-id"
                            ) ||
                            e.dataTransfer.types.includes(
                              "application/mss-folder-id"
                            )
                          ) {
                            e.preventDefault();
                            setDragOverFolderId(dragKey);
                          }
                        }}
                        onDragLeave={() =>
                          setDragOverFolderId((cur) =>
                            cur === dragKey ? null : cur
                          )
                        }
                        onDrop={(e) =>
                          handleBreadcrumbDrop(e, dropTargetParentId)
                        }
                        className="truncate rounded px-1.5 py-0.5 font-semibold hover:opacity-75"
                        style={{
                          color: isLast
                            ? "var(--mss-cta)"
                            : "var(--mss-ink-muted)",
                          background: isDragOver
                            ? "color-mix(in srgb, var(--mss-cta) 16%, transparent)"
                            : undefined,
                          outline: isDragOver
                            ? "1px solid var(--mss-cta)"
                            : undefined,
                        }}
                      >
                        {folderDisplayName(segment)}
                      </button>
                    </span>
                  );
                })}
            </nav>
          </div>
          <div
            className="mss-pill flex shrink-0 items-center gap-0.5 border p-0.5 text-xs"
            style={{ borderColor: "var(--mss-border)" }}
            role="group"
            aria-label="Gallery view"
          >
            <button
              type="button"
              data-testid="mss-files-view-grid"
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
              className="inline-flex min-h-[32px] items-center gap-1 rounded px-2 py-0.5 font-medium"
              style={
                viewMode === "grid"
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              Grid
            </button>
            <button
              type="button"
              data-testid="mss-files-view-list"
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
              className="inline-flex min-h-[32px] items-center gap-1 rounded px-2 py-0.5 font-medium"
              style={
                viewMode === "list"
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              <ListIcon className="h-3.5 w-3.5" aria-hidden="true" />
              List
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex min-w-0 w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 sm:flex-1"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-canvas-bg)",
            }}
          >
            <Search
              className="h-3.5 w-3.5 shrink-0 opacity-60"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="mss-files-search"
              aria-label={
                domain === "scripts"
                  ? "Search scripts"
                  : domain === "maps"
                    ? "Search story maps"
                    : "Search questions"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                domain === "scripts"
                  ? "Search scripts, folders, dialogue..."
                  : domain === "maps"
                    ? "Search story maps..."
                    : "Search questions..."
              }
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none sm:text-xs"
              style={{ color: "var(--mss-ink)" }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="rounded p-0.5 hover:opacity-70"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          {domain === "scripts" && (
            <select
              data-testid="mss-files-sort"
              aria-label="Sort scripts"
              value={sort}
              onChange={(e) => setSort(e.target.value as GallerySort)}
              className="min-h-[36px] rounded-lg border px-2 text-xs outline-none"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-card-bg)",
                color: "var(--mss-ink)",
              }}
            >
              <option value="name">Name A–Z</option>
              <option value="name-desc">Name Z–A</option>
              <option value="unpublished">Unpublished First</option>
              <option value="lines">Line Count</option>
            </select>
          )}
          {domain === "scripts" && (
            <>
              <button
                type="button"
                data-testid="mss-files-new-script"
                onClick={() => openCreate("file")}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold"
                style={{
                  borderColor: "var(--mss-cta)",
                  color: "var(--mss-cta)",
                }}
              >
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                + New Script
              </button>
              <button
                type="button"
                data-testid="mss-files-new-folder"
                onClick={() => openCreate("folder")}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink)",
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                + New Folder
              </button>
            </>
          )}
          {domain === "maps" && (
            <button
              type="button"
              data-testid="mss-files-new-map"
              onClick={() => openCreate("map")}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold"
              style={{
                borderColor: "var(--mss-cta)",
                color: "var(--mss-cta)",
              }}
            >
              <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
              + New Map
            </button>
          )}
          {domain === "thoughts" && (
            <>
              <button
                type="button"
                data-testid="mss-gallery-tag-bank"
                onClick={onOpenTagBank}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink)",
                }}
              >
                Tag Bank
              </button>
              <button
                type="button"
                data-testid="mss-files-new-question"
                onClick={() => openCreate("question")}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold"
                style={{
                  borderColor: "var(--mss-cta)",
                  color: "var(--mss-cta)",
                }}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                + New Question
              </button>
            </>
          )}
        </div>

        {domain === "scripts" && (
          <div
            role="group"
            aria-label="Script filters"
            data-testid="mss-files-filters"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                ["all", "All"],
                ["unpublished", "Unpublished"],
                ["linked", "Linked (Map / Thought)"],
                ["orphans", "Orphans"],
              ] as const
            ).map(([id, label]) => {
              const active = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`mss-files-filter-${id}`}
                  aria-pressed={active}
                  onClick={() => setFilter(id)}
                  className="mss-pill min-h-[28px] border px-2.5 py-0.5 text-[10px] font-semibold"
                  style={
                    active
                      ? {
                          background: "var(--mss-cta)",
                          borderColor: "var(--mss-cta)",
                          color: "var(--mss-cta-ink)",
                        }
                      : {
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink-muted)",
                        }
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {createState && (
          <div
            data-testid="mss-gallery-create-panel"
            className="rounded-xl border p-2.5"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-surface-elevated)",
            }}
          >
            <div className="mb-1.5 text-[11px] font-semibold">
              {createState.kind === "file"
                ? `New script in ${
                    folderPathById.get(
                      createState.parentFolderId ??
                        effectiveFolderId ??
                        defaultFolderId
                    ) ??
                    folderNameById.get(defaultFolderId) ??
                    "Default"
                  }`
                : createState.kind === "folder"
                  ? `New folder in ${
                      folderPathById.get(
                        createState.parentFolderId ??
                          effectiveFolderId ??
                          defaultFolderId
                      ) ?? "Default"
                    }`
                  : createState.kind === "map"
                    ? "New story map"
                    : "New Thought Connection question"}
            </div>
            {createState.kind === "map" ? (
              <MapCreateControl
                existingNames={existingMapNames}
                onCreate={(name, mode) => {
                  onCreateMap(name, mode);
                  setCreateState(null);
                }}
                onCancel={() => setCreateState(null)}
                testIds={{
                  input: "mss-gallery-create-input",
                  confirm: "mss-gallery-create-save",
                  menu: "mss-gallery-map-create-menu",
                  error: "mss-gallery-create-error",
                  optionAgnostic: "mss-gallery-map-create-normal",
                  optionWeekFlow: "mss-gallery-map-create-week",
                }}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    autoFocus
                    type="text"
                    data-testid="mss-gallery-create-input"
                    aria-label={
                      createState.kind === "file"
                        ? "New script name"
                        : createState.kind === "folder"
                          ? "New folder name"
                          : "New question name"
                    }
                    value={createState.value}
                    onChange={(e) =>
                      setCreateState({
                        ...createState,
                        value: e.target.value,
                        error: null,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitCreate();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setCreateState(null);
                      }
                    }}
                    placeholder={
                      createState.kind === "file"
                        ? "Script or path (week_1/jas/intro.dialogue)"
                        : createState.kind === "folder"
                          ? "Folder or path (week_1/jas)"
                          : "How Are You?"
                    }
                    className="min-w-0 flex-1 rounded-lg border bg-transparent px-2.5 py-1.5 text-[16px] outline-none sm:text-xs"
                    style={{
                      borderColor: createState.error
                        ? "#E11D48"
                        : "var(--mss-border)",
                    }}
                  />
                  <button
                    type="button"
                    data-testid="mss-gallery-create-save"
                    onClick={submitCreate}
                    className="min-h-[40px] rounded-lg px-3 text-xs font-semibold sm:min-h-[32px]"
                    style={{
                      background: "var(--mss-cta)",
                      color: "var(--mss-cta-ink)",
                    }}
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    data-testid="mss-gallery-create-cancel"
                    onClick={() => setCreateState(null)}
                    className="min-h-[40px] rounded-lg border px-3 text-xs font-medium sm:min-h-[32px]"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink-muted)",
                    }}
                  >
                    Cancel
                  </button>
                </div>
                {createState.error && (
                  <p
                    data-testid="mss-gallery-create-error"
                    className="mt-1 text-[11px]"
                    style={{ color: "#E11D48" }}
                  >
                    {createState.error}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {domain === "scripts" && (
          <>
        {domain === "scripts" && !normalizedQuery && stars.size > 0 && (
          <section
            aria-label="Starred"
            data-testid="mss-gallery-starred-strip"
            className="mb-4 flex flex-wrap items-center gap-1.5"
          >
            <span
              className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <Star className="h-3 w-3" aria-hidden="true" fill="currentColor" />
              Pinned
            </span>
            {liveFiles
              .filter((f) => stars.has(`file:${f.fileId}`))
              .slice(0, 8)
              .map((file) => (
                <button
                  key={`star-file-${file.fileId}`}
                  type="button"
                  data-testid="mss-gallery-starred-file"
                  onClick={() => onOpenScript(file.fileId)}
                  className="mss-pill inline-flex max-w-[170px] items-center gap-1 border px-2 py-0.5 text-[10px] font-medium"
                  style={{ borderColor: "var(--mss-border)" }}
                  title={`${folderPathById.get(file.folderId) ?? "Default"} / ${file.fileName}`}
                >
                  <FileText className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{file.fileName}</span>
                </button>
              ))}
            {orderedFolders
              .filter((f) => !isDefaultFolder(f) && stars.has(`folder:${f.id}`))
              .slice(0, 8)
              .map((folder) => (
                <button
                  key={`star-folder-${folder.id}`}
                  type="button"
                  data-testid="mss-gallery-starred-folder"
                  onClick={() => {
                    setCurrentFolderId(folder.id);
                    setQuery("");
                  }}
                  className="mss-pill inline-flex max-w-[170px] items-center gap-1 border px-2 py-0.5 text-[10px] font-medium"
                  style={{ borderColor: "var(--mss-border)" }}
                  title={folderPathLabel(orderedFolders, folder.id)}
                >
                  <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{folder.name}</span>
                </button>
              ))}
          </section>
        )}

        {showFolderTiles && (
          <section className="mb-5" aria-label="Folders">
            <h2
              className="mb-2 text-[10px] font-bold uppercase tracking-wider"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              Folders
            </h2>
            <div
              className="grid gap-2.5"
              style={{
                gridTemplateColumns:
                  "repeat(auto-fill, minmax(min(100%, 190px), 1fr))",
              }}
            >
              {visibleChildFolders.map((folder) => {
                const count = countFolderScripts(files, folder.id, orderedFolders);
                const childCount = getChildFolders(orderedFolders, folder.id).length;
                const isDefault = isDefaultFolder(folder);
                const dragOver = dragOverFolderId === folder.id;
                const isSelected = selectedFolderIds.has(folder.id);
                const isStarred = stars.has(`folder:${folder.id}`);
                const folderHasDirty = dirtyFolderIds.has(folder.id);
                return (
                  <div
                    key={folder.id}
                    data-testid="mss-gallery-folder-card"
                    data-folder-id={folder.id}
                    data-folder-slug={isDefault ? "__default__" : folder.slug}
                    data-selected={isSelected ? "true" : "false"}
                    role="button"
                    tabIndex={0}
                    draggable={!isDefault}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openFolderContextMenu(folder.id, e.clientX, e.clientY);
                    }}
                    onDragStart={(e) => {
                      if (isDefault) {
                        e.preventDefault();
                        return;
                      }
                      if ((e.target as HTMLElement).closest("button, input")) {
                        e.preventDefault();
                        return;
                      }
                      e.stopPropagation();
                      e.dataTransfer.setData(
                        "application/mss-folder-id",
                        folder.id
                      );
                      e.dataTransfer.setData("application/mss-drag-kind", "folder");
                      e.dataTransfer.setData(
                        "application/x-foliolit-scriptref",
                        JSON.stringify({
                          path: resolveFolderRepoPath(
                            project.targetDialogueDir,
                            folder
                          ),
                          kind: "folder",
                          label: folder.name,
                        })
                      );
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={(e) => handleFolderClick(e, folder)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (
                          !(e.target as HTMLElement).closest("button, input")
                        ) {
                          setCurrentFolderId(folder.id);
                          setQuery("");
                        }
                      }
                    }}
                    onDragOver={(e) => {
                      const types = Array.from(e.dataTransfer.types);
                      if (
                        types.includes("application/mss-file-id") ||
                        types.includes("application/mss-folder-id") ||
                        types.includes("Files")
                      ) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        setDragOverFolderId(folder.id);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        !e.currentTarget.contains(
                          e.relatedTarget as Node | null
                        )
                      ) {
                        setDragOverFolderId((cur) =>
                          cur === folder.id ? null : cur
                        );
                      }
                    }}
                    onDrop={(e) =>
                      handleFolderDrop(
                        e,
                        folder.id,
                        isDefault ? null : folder.id
                      )
                    }
                    className="relative flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left shadow-sm transition-shadow hover:shadow-md"
                    style={{
                      borderColor:
                        dragOver || isSelected
                          ? "var(--mss-cta)"
                          : "var(--mss-border)",
                      background: dragOver
                        ? "var(--accent-soft)"
                        : isSelected
                          ? "color-mix(in srgb, var(--mss-cta) 10%, var(--mss-card-bg))"
                          : "var(--mss-card-bg)",
                      color: "var(--mss-ink)",
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {!isDefault && (
                        <input
                          type="checkbox"
                          data-testid="mss-gallery-select-folder"
                          aria-label={`Select folder ${folder.name}`}
                          checked={isSelected}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const native = e.nativeEvent as MouseEvent;
                            if (native.shiftKey) selectFolderRange(folder.id);
                            else toggleFolderSelected(folder.id);
                          }}
                          className="h-3.5 w-3.5 shrink-0 cursor-pointer"
                          style={{ accentColor: "var(--mss-cta)" }}
                        />
                      )}
                      <Folder
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                        style={{ color: "var(--mss-cta)" }}
                      />
                      <div className="min-w-0">
                        <div
                          className="flex items-center gap-1 truncate text-xs font-semibold"
                          title={folderPathLabel(orderedFolders, folder.id)}
                        >
                          <span className="truncate">
                            {folderDisplayName(folder)}
                          </span>
                          {folderHasDirty && (
                            <span
                              data-testid="mss-gallery-folder-dirty-dot"
                              title="Contains unpublished changes"
                              aria-label="Contains unpublished changes"
                              className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{
                                background: "var(--mss-warning, #d97706)",
                              }}
                            />
                          )}
                        </div>
                        <div
                          className="text-[10px]"
                          style={{ color: "var(--mss-ink-muted)" }}
                        >
                          {childCount > 0
                            ? `${childCount} folder${
                                childCount === 1 ? "" : "s"
                              } · `
                            : ""}
                          {count} script{count === 1 ? "" : "s"}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        data-testid="mss-gallery-folder-star-btn"
                        aria-label={
                          isStarred
                            ? `Unstar folder ${folder.name}`
                            : `Star folder ${folder.name}`
                        }
                        aria-pressed={isStarred}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleStar(`folder:${folder.id}`);
                        }}
                        className="flex h-11 w-8 items-center justify-center rounded-lg hover:opacity-80"
                        style={{
                          color: isStarred
                            ? "#eab308"
                            : "var(--mss-ink-muted)",
                        }}
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                          fill={isStarred ? "currentColor" : "none"}
                        />
                      </button>
                      <button
                        type="button"
                        data-testid="mss-gallery-folder-more-btn"
                        aria-label={`Actions for folder ${folder.name}`}
                        aria-haspopup="menu"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          openFolderMenu(folder.id, e.currentTarget);
                        }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-xs hover:opacity-80"
                        style={{
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink-muted)",
                        }}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {renderFolderMenu(folder)}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section aria-label="Scripts">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2
              className="text-[10px] font-bold uppercase tracking-wider"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              Scripts ({filteredFiles.length})
              {normalizedQuery
                ? ` · matching “${query.trim()}”`
                : currentFolder
                  ? ` · ${folderPathLabel(orderedFolders, currentFolder.id)}`
                  : ""}
              {filter !== "all" ? ` · ${filter}` : ""}
            </h2>
            {effectiveFolderId && !normalizedQuery && (
              <button
                type="button"
                onClick={navigateUp}
                className="text-[11px] font-medium underline opacity-75 hover:opacity-100"
              >
                Up one folder
              </button>
            )}
          </div>

          {filteredFiles.length === 0 ? (
            <div
              data-testid="mss-files-empty"
              className="rounded-xl border border-dashed p-8 text-center text-xs"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink-muted)",
              }}
            >
              {normalizedQuery ? (
                <>
                  <p>No scripts match “{query.trim()}”.</p>
                  <button
                    type="button"
                    data-testid="mss-files-clear-search"
                    onClick={() => setQuery("")}
                    className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border px-3 text-xs font-semibold"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-ink)",
                    }}
                  >
                    Clear search
                  </button>
                </>
              ) : (
                <>
                  <p>
                    {currentFolder
                      ? "This folder has no scripts yet"
                      : "No scripts yet"}
                  </p>
                  <button
                    type="button"
                    data-testid="mss-files-empty-new-script"
                    onClick={() => openCreate("file")}
                    className="mt-3 inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-xs font-semibold"
                    style={{
                      background: "var(--mss-cta)",
                      color: "var(--mss-cta-ink)",
                    }}
                  >
                    <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                    + New Script
                  </button>
                </>
              )}
            </div>
          ) : viewMode === "grid" ? (
            <div
              data-testid="mss-gallery-script-grid"
              className="grid gap-3"
              style={{
                gridTemplateColumns:
                  "repeat(auto-fill, minmax(min(100%, 240px), 1fr))",
              }}
            >
              {filteredFiles.map(renderScriptCard)}
            </div>
          ) : (
            <div
              data-testid="mss-gallery-script-list"
              className="overflow-hidden rounded-xl border"
              style={{ borderColor: "var(--mss-border)" }}
            >
              <div
                className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1.5fr)_auto_auto] gap-2 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider sm:grid"
                style={{
                  background: "var(--mss-surface-elevated)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                <span>Name</span>
                <span>Folder</span>
                <span>Speakers &amp; Links</span>
                <span>Lines / Status</span>
                <span className="w-11" aria-hidden="true" />
              </div>
              {filteredFiles.map(renderScriptRow)}
            </div>
          )}
        </section>
          </>
        )}

        {domain === "maps" && (
          <section aria-label="Story Maps">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2
                className="text-[10px] font-bold uppercase tracking-wider"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Story Maps ({filteredMaps.length})
                {normalizedQuery ? ` · matching “${query.trim()}”` : ""}
              </h2>
            </div>
            {filteredMaps.length === 0 ? (
              <div
                data-testid="mss-gallery-maps-empty"
                className="rounded-xl border border-dashed p-8 text-center text-xs"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                {normalizedQuery ? (
                  <>
                    <p>No story maps match “{query.trim()}”.</p>
                    <button
                      type="button"
                      data-testid="mss-files-clear-search"
                      onClick={() => setQuery("")}
                      className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border px-3 text-xs font-semibold"
                      style={{
                        borderColor: "var(--mss-border)",
                        color: "var(--mss-ink)",
                      }}
                    >
                      Clear search
                    </button>
                  </>
                ) : (
                  <>
                    <p>No story maps yet.</p>
                    <button
                      type="button"
                      data-testid="mss-gallery-empty-new-map"
                      onClick={() => openCreate("map")}
                      className="mt-3 inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-xs font-semibold"
                      style={{
                        background: "var(--mss-cta)",
                        color: "var(--mss-cta-ink)",
                      }}
                    >
                      <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      + New Map
                    </button>
                  </>
                )}
              </div>
            ) : viewMode === "grid" ? (
              <div
                data-testid="mss-gallery-map-grid"
                className="grid gap-3"
                style={{
                  gridTemplateColumns:
                    "repeat(auto-fill, minmax(min(100%, 260px), 1fr))",
                }}
              >
                {filteredMaps.map((m) => renderMapItem(m, false))}
              </div>
            ) : (
              <div
                data-testid="mss-gallery-map-list"
                className="overflow-hidden rounded-xl border"
                style={{ borderColor: "var(--mss-border)" }}
              >
                {filteredMaps.map((m) => renderMapItem(m, true))}
              </div>
            )}
          </section>
        )}

        {domain === "thoughts" && (
          <section aria-label="Thought Connections">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2
                className="text-[10px] font-bold uppercase tracking-wider"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Thoughts ({filteredQuestions.length})
                {normalizedQuery ? ` · matching “${query.trim()}”` : ""}
              </h2>
            </div>
            {filteredQuestions.length === 0 ? (
              <div
                data-testid="mss-gallery-thoughts-empty"
                className="rounded-xl border border-dashed p-8 text-center text-xs"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                {normalizedQuery ? (
                  <>
                    <p>No questions match “{query.trim()}”.</p>
                    <button
                      type="button"
                      data-testid="mss-files-clear-search"
                      onClick={() => setQuery("")}
                      className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border px-3 text-xs font-semibold"
                      style={{
                        borderColor: "var(--mss-border)",
                        color: "var(--mss-ink)",
                      }}
                    >
                      Clear search
                    </button>
                  </>
                ) : (
                  <>
                    <p>No Thought Connections yet.</p>
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        data-testid="mss-gallery-empty-tag-bank"
                        onClick={onOpenTagBank}
                        className="inline-flex min-h-[40px] items-center rounded-lg border px-3 text-xs font-semibold"
                        style={{
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink)",
                        }}
                      >
                        Tag Bank
                      </button>
                      <button
                        type="button"
                        data-testid="mss-gallery-empty-new-question"
                        onClick={() => openCreate("question")}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-xs font-semibold"
                        style={{
                          background: "var(--mss-cta)",
                          color: "var(--mss-cta-ink)",
                        }}
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        + New Question
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : viewMode === "grid" ? (
              <div
                data-testid="mss-gallery-thought-grid"
                className="grid gap-3"
                style={{
                  gridTemplateColumns:
                    "repeat(auto-fill, minmax(min(100%, 260px), 1fr))",
                }}
              >
                {filteredQuestions.map((q) =>
                  renderThoughtItem(q, false)
                )}
              </div>
            ) : (
              <div
                data-testid="mss-gallery-thought-list"
                className="overflow-hidden rounded-xl border"
                style={{ borderColor: "var(--mss-border)" }}
              >
                {filteredQuestions.map((q) => renderThoughtItem(q, true))}
              </div>
            )}
          </section>
        )}
      </div>

      {toast && (
        <div
          data-testid="mss-gallery-toast"
          role="status"
          className="pointer-events-none fixed bottom-20 left-1/2 z-[60] -translate-x-1/2 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-lg"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-surface-elevated)",
            color: "var(--mss-ink)",
          }}
        >
          {toast}
        </div>
      )}

      {domain === "scripts" && selectedCount > 0 && (
        <div
          data-testid="mss-gallery-bulk-bar"
          role="toolbar"
          aria-label="Bulk actions"
          className="fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-24px)] flex-wrap items-center justify-center gap-1.5 rounded-2xl border px-3 py-2 text-xs shadow-xl"
          style={{
            transform: "translateX(-50%)",
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
          }}
        >
          <span
            className="px-1 font-semibold"
            style={{ color: "var(--mss-cta)" }}
          >
            {selectedCount} selected
          </span>
          <button
            type="button"
            data-testid="mss-gallery-bulk-move"
            onClick={() =>
              setMoveState({
                kind: "bulk",
                fileIds: Array.from(selectedFileIds),
                folderIds: Array.from(selectedFolderIds),
              })
            }
            className="min-h-[32px] rounded-lg border px-2.5 text-[11px] font-medium"
            style={{ borderColor: "var(--mss-border)" }}
          >
            Move to…
          </button>
          <button
            type="button"
            data-testid="mss-gallery-bulk-duplicate"
            onClick={() => {
              for (const id of selectedFileIds) onDuplicateFile?.(id);
              showToast(
                `Duplicated ${selectedFileIds.size} file${
                  selectedFileIds.size === 1 ? "" : "s"
                }`
              );
            }}
            disabled={selectedFileIds.size === 0}
            className="min-h-[32px] rounded-lg border px-2.5 text-[11px] font-medium disabled:opacity-40"
            style={{ borderColor: "var(--mss-border)" }}
          >
            Duplicate
          </button>
          <button
            type="button"
            data-testid="mss-gallery-bulk-download"
            onClick={() => {
              for (const id of selectedFileIds) {
                const file = liveFiles.find((f) => f.fileId === id);
                if (file) downloadDialogue(file);
              }
            }}
            disabled={selectedFileIds.size === 0}
            className="min-h-[32px] rounded-lg border px-2.5 text-[11px] font-medium disabled:opacity-40"
            style={{ borderColor: "var(--mss-border)" }}
          >
            Download
          </button>
          <button
            type="button"
            data-testid="mss-gallery-bulk-delete"
            onClick={() => {
              const count = selectedCount;
              for (const id of selectedFileIds) onDeleteFile(id);
              for (const id of selectedFolderIds) {
                onDeleteFolder(id, "delete-files");
              }
              clearSelection();
              showToast(`Deleted ${count} item${count === 1 ? "" : "s"}`);
            }}
            className="min-h-[32px] rounded-lg border px-2.5 text-[11px] font-semibold"
            style={{ borderColor: "#E11D48", color: "#E11D48" }}
          >
            Delete
          </button>
          <button
            type="button"
            data-testid="mss-gallery-bulk-clear"
            onClick={clearSelection}
            className="min-h-[32px] rounded-lg px-2 text-[11px] font-medium opacity-75 hover:opacity-100"
          >
            Clear (Esc)
          </button>
        </div>
      )}

      {diffFileId && (() => {
        const diffFile = liveFiles.find((f) => f.fileId === diffFileId) ?? null;
        if (!diffFile) return null;
        const baseline = diffFile.baselineText ?? "";
        const draft =
          draftTexts[diffFile.fileId] ?? diffFile.baselineText ?? "";
        const chunks = diffLines(baseline, draft);
        let added = 0;
        let removed = 0;
        for (const chunk of chunks) {
          const lines = chunk.value.split("\n").filter((l, i, arr) =>
            i < arr.length - 1 || l !== ""
          );
          if (chunk.added) added += lines.length;
          if (chunk.removed) removed += lines.length;
        }
        const status = getFileGitStatus(
          diffFile,
          dirtyFileIds.has(diffFile.fileId)
        );
        return (
          <div
            data-testid="mss-gallery-diff-backdrop"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: "rgba(15, 23, 42, 0.5)" }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDiffFileId(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Diff vs HEAD for ${diffFile.fileName}`}
              data-testid="mss-gallery-diff-dialog"
              className="flex max-h-[82vh] w-full max-w-2xl flex-col rounded-2xl border shadow-xl"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-card-bg)",
                color: "var(--mss-ink)",
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
                style={{ borderColor: "var(--mss-border)" }}
              >
                <div className="min-w-0">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold">
                    <GitCompare className="h-4 w-4" aria-hidden="true" />
                    <span className="truncate">{diffFile.fileName}</span>
                    {status && (
                      <span
                        className="rounded px-1 text-[10px] font-bold"
                        style={{
                          color: "var(--mss-cta)",
                          border: "1px solid var(--mss-cta)",
                        }}
                      >
                        {status}
                      </span>
                    )}
                  </h3>
                  <p
                    className="truncate font-mono text-[10px]"
                    style={{ color: "var(--mss-ink-muted)" }}
                    title={diffFile.repoPath}
                  >
                    {diffFile.repoPath}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <span style={{ color: "#16a34a" }}>+{added}</span>
                  <span style={{ color: "#e11d48" }}>-{removed}</span>
                </div>
              </div>
              {diffFile.renamedFromPath && (
                <p
                  className="border-b px-4 py-1.5 text-[11px]"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  Renamed/moved from{" "}
                  <code className="font-mono">{diffFile.renamedFromPath}</code>
                </p>
              )}
              <div
                data-testid="mss-gallery-diff-lines"
                className="min-h-0 flex-1 overflow-auto px-4 py-2 font-mono text-[11px] leading-relaxed"
              >
                {chunks.map((chunk, chunkIndex) => {
                  const lines = chunk.value.split("\n");
                  if (lines[lines.length - 1] === "") lines.pop();
                  return lines.map((line, lineIndex) => (
                    <div
                      key={`${chunkIndex}-${lineIndex}`}
                      className="whitespace-pre-wrap break-words rounded px-1"
                      style={
                        chunk.added
                          ? {
                              background:
                                "color-mix(in srgb, #16a34a 12%, transparent)",
                              color: "#15803d",
                            }
                          : chunk.removed
                            ? {
                                background:
                                  "color-mix(in srgb, #e11d48 12%, transparent)",
                                color: "#be123c",
                              }
                            : { color: "var(--mss-ink-muted)" }
                      }
                    >
                      <span className="mr-1 select-none opacity-70">
                        {chunk.added ? "+" : chunk.removed ? "-" : " "}
                      </span>
                      {line || " "}
                    </div>
                  ));
                })}
              </div>
              <div
                className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3"
                style={{ borderColor: "var(--mss-border)" }}
              >
                {onRevertFile && (
                  <button
                    type="button"
                    data-testid="mss-gallery-diff-revert"
                    onClick={() => {
                      onRevertFile(diffFile.fileId);
                      setDiffFileId(null);
                      showToast(`Reverted ${diffFile.fileName} to HEAD`);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border px-3 text-xs font-semibold"
                    style={{
                      borderColor: "#d97706",
                      color: "#b45309",
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Revert to HEAD
                  </button>
                )}
                <button
                  type="button"
                  data-testid="mss-gallery-diff-close"
                  onClick={() => setDiffFileId(null)}
                  className="min-h-[40px] rounded-lg px-3 text-xs font-semibold"
                  style={{
                    background: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Rename modal */}
      {renameState && (
        <div
          data-testid="mss-gallery-rename-backdrop"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(15, 23, 42, 0.5)" }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameState(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              renameState.kind === "file"
                ? `Rename ${renameState.file.fileName}`
                : renameState.kind === "folder"
                  ? `Rename folder ${renameState.folder.name}`
                  : renameState.kind === "map"
                    ? `Rename story map ${renameState.title}`
                    : `Rename question ${renameState.name}`
            }
            data-testid="mss-gallery-rename-dialog"
            className="w-full max-w-sm rounded-2xl border p-4 shadow-xl"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold">
              Rename{" "}
              {renameState.kind === "file"
                ? renameState.file.fileName
                : renameState.kind === "folder"
                  ? `folder "${renameState.folder.name}"`
                  : renameState.kind === "map"
                    ? `story map "${renameState.title}"`
                    : `question "${renameState.name}"`}
            </h3>
            <input
              autoFocus
              type="text"
              data-testid="mss-gallery-rename-input"
              aria-label={
                renameState.kind === "file"
                  ? "New file name"
                  : renameState.kind === "folder"
                    ? "New folder name"
                    : renameState.kind === "map"
                      ? "New map name"
                      : "New question name"
              }
              value={renameValue}
              onChange={(e) => {
                setRenameValue(e.target.value);
                if (renameError) setRenameError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitRename();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setRenameState(null);
                }
              }}
              className="mt-2 w-full rounded-lg border bg-transparent px-2.5 py-2 text-[16px] outline-none sm:text-xs"
              style={{
                borderColor: renameError ? "#E11D48" : "var(--mss-border)",
              }}
            />
            {renameError && (
              <p
                data-testid="mss-gallery-rename-error"
                className="mt-1 text-[11px]"
                style={{ color: "#E11D48" }}
              >
                {renameError}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-testid="mss-gallery-rename-cancel"
                onClick={() => setRenameState(null)}
                className="min-h-[44px] rounded-lg border px-3 text-xs font-medium sm:min-h-[36px]"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="mss-gallery-rename-save"
                onClick={submitRename}
                className="min-h-[44px] rounded-lg px-3 text-xs font-semibold sm:min-h-[36px]"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move-to-folder picker */}
      {moveState && (() => {
        const isSingleFile = moveState.kind === "file";
        const movingFolder = moveState.kind === "folder" ? moveState.folder : null;
        const excludedFolderIds = movingFolder
          ? getDescendantFolderIds(orderedFolders, movingFolder.id)
          : new Set<string>();
        const options: Array<{ id: string | null; label: string; sub?: string }> = [];
        if (!isSingleFile) {
          options.push({
            id: null,
            label: "All Files",
            sub: "root level",
          });
        }
        for (const folder of orderedFolders) {
          if (isSingleFile && moveState.kind === "file") {
            if (folder.id === moveState.file.folderId) continue;
          }
          if (excludedFolderIds.has(folder.id)) continue;
          options.push({
            id: folder.id,
            label: folderDisplayName(folder),
            sub:
              folderPathLabel(orderedFolders, folder.id) !==
              folderDisplayName(folder)
                ? folderPathLabel(orderedFolders, folder.id)
                : undefined,
          });
        }
        const title = isSingleFile
          ? `Move “${moveState.file.fileName}” to folder`
          : moveState.kind === "folder"
            ? `Move folder “${moveState.folder.name}” to…`
            : `Move ${moveState.fileIds.length + moveState.folderIds.length} selected item(s) to…`;
        return (
          <div
            data-testid="mss-gallery-move-backdrop"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: "rgba(15, 23, 42, 0.5)" }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setMoveState(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={title}
              data-testid="mss-gallery-move-dialog"
              className="flex max-h-[80vh] w-full max-w-sm flex-col rounded-2xl border p-4 shadow-xl"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-card-bg)",
                color: "var(--mss-ink)",
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-bold">{title}</h3>
              <div className="mt-3 flex flex-col gap-1 overflow-y-auto">
                {options.length === 0 ? (
                  <p className="py-4 text-center text-xs opacity-70">
                    No other folders yet — create one first.
                  </p>
                ) : (
                  options.map((option) => (
                    <button
                      key={option.id ?? "__root__"}
                      type="button"
                      data-testid="mss-gallery-move-folder-option"
                      data-folder-id={option.id ?? "__root__"}
                      onClick={() => handleChooseMoveTarget(option.id)}
                      className="flex min-h-[44px] items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium hover:opacity-85"
                      style={{ borderColor: "var(--mss-border)" }}
                    >
                      <Folder
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                        style={{ color: "var(--mss-cta)" }}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        <span className="block truncate">{option.label}</span>
                        {option.sub && (
                          <span
                            className="block truncate text-[10px] font-normal"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            {option.sub}
                          </span>
                        )}
                      </span>
                    </button>
                  ))
                )}
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  data-testid="mss-gallery-move-cancel"
                  onClick={() => setMoveState(null)}
                  className="min-h-[44px] rounded-lg border px-3 text-xs font-medium sm:min-h-[36px]"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Delete confirmations reuse the mandatory warning modal */}
      {deleteConfirm?.kind === "file" && (
        <SidebarConfirmDialog
          title={`Delete "${deleteConfirm.file.fileName}"?`}
          body={
            <>
              <p>
                This removes the script from your workspace. All beats, sections
                and links inside it go with it.
              </p>
              {fileDeleteImpact?.hasNoteSidecar && (
                <p
                  data-testid="mss-gallery-file-delete-notes-warning"
                  className="rounded-lg border px-2 py-1.5 text-[11px]"
                  style={{
                    borderColor: "#d97706",
                    background: "var(--mss-pill-condition-bg)",
                    color: "var(--mss-pill-condition-ink)",
                  }}
                >
                  {fileDeleteImpact.noteCount > 0
                    ? `Also deletes ${fileDeleteImpact.noteCount} sticky note${
                        fileDeleteImpact.noteCount === 1 ? "" : "s"
                      } in the file's .folionote sidecar.`
                    : "Also removes this file's .folionote sidecar."}
                </p>
              )}
              {fileDeleteMapRefs.length > 0 && (
                <p
                  data-testid="mss-gallery-file-delete-map-warning"
                  className="rounded-lg border px-2 py-1.5 text-[11px]"
                  style={{
                    borderColor: "#d97706",
                    background: "var(--mss-pill-condition-bg)",
                    color: "var(--mss-pill-condition-ink)",
                  }}
                >
                  Referenced in{" "}
                  <strong>
                    {fileDeleteMapRefs.length} Story Map
                    {fileDeleteMapRefs.length === 1 ? "" : "s"}
                  </strong>
                  :{" "}
                  {fileDeleteMapRefs
                    .map((m) =>
                      m.title && m.title !== m.path ? `${m.title} (${m.path})` : m.path
                    )
                    .join(", ")}
                  . Deleting leaves a missing portal in those maps.
                </p>
              )}
              {fileDeleteRefs.length > 0 && (
                <p
                  data-testid="mss-gallery-file-delete-formula-warning"
                  className="rounded-lg border px-2 py-1.5 text-[11px]"
                  style={{
                    borderColor: "#d97706",
                    background: "var(--mss-pill-condition-bg)",
                    color: "var(--mss-pill-condition-ink)",
                  }}
                >
                  Referenced in{" "}
                  <strong>
                    {fileDeleteRefs.length} Thought Connection question
                    {fileDeleteRefs.length === 1 ? "" : "s"}
                  </strong>
                  :{" "}
                  {fileDeleteRefs
                    .map(
                      (q) => `${q.question_name || q.question_id} (${q.count})`
                    )
                    .join(", ")}
                  . Deleting will mark those links as Missing.
                </p>
              )}
              {isBranchLinkedFile?.(deleteConfirm.file.repoPath) && (
                <p
                  data-testid="mss-gallery-file-delete-branch-link-warning"
                  className="rounded-lg border px-2 py-1.5 text-[11px]"
                  style={{
                    borderColor: "#e11d48",
                    background: "var(--mss-pill-neg-bg)",
                    color: "var(--mss-pill-neg-ink)",
                  }}
                >
                  This file is a <strong>branch continuation</strong> in{" "}
                  <code>branch_links</code>. Deleting it leaves a broken branch
                  link until you clear or re-point it in Thought Connections.
                </p>
              )}
              <p style={{ color: "var(--mss-ink-muted)" }}>
                You can undo until you push. On your next push, GitHub will
                delete the file from the branch for everyone.
              </p>
            </>
          }
          confirmLabel="Delete file"
          onCancel={() => setDeleteConfirm(null)}
          onConfirm={() => {
            onDeleteFile(deleteConfirm.file.fileId);
            setDeleteConfirm(null);
          }}
        />
      )}

      {deleteConfirm?.kind === "folder" &&
        (() => {
          const folder = deleteConfirm.folder;
          const impact = folderDeleteImpact(project, folder.id);
          const deepImpact = getFolderDeletionImpact(project, folder.id);
          return (
            <SidebarConfirmDialog
              title={`Delete folder "${folder.name}"?`}
              body={
                <>
                  <p>
                    {impact.fileCount === 0
                      ? "This folder is empty."
                      : `This will delete ${impact.fileCount} .dialogue file${
                          impact.fileCount === 1 ? "" : "s"
                        } inside ${folder.name}/.`}
                  </p>
                  {deepImpact.hasNoteSidecar && (
                    <p
                      data-testid="mss-gallery-folder-delete-notes-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      {deepImpact.noteCount > 0
                        ? `${deepImpact.noteCount} sticky note${
                            deepImpact.noteCount === 1 ? "" : "s"
                          } inside ${folder.name}/ live in .folionote sidecars and will be removed too.`
                        : `This folder's files include .folionote sidecars that will be removed too.`}
                    </p>
                  )}
                  {deepImpact.mapRefs.length > 0 && (
                    <p
                      data-testid="mss-gallery-folder-delete-map-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      Referenced in{" "}
                      <strong>
                        {deepImpact.mapRefs.length} Story Map
                        {deepImpact.mapRefs.length === 1 ? "" : "s"}
                      </strong>
                      :{" "}
                      {deepImpact.mapRefs
                        .map((m) =>
                          m.title && m.title !== m.path
                            ? `${m.title} (${m.path})`
                            : m.path
                        )
                        .join(", ")}
                      . Deleting removes those portal references.
                    </p>
                  )}
                  {deepImpact.formulaRefs.length > 0 && (
                    <p
                      data-testid="mss-gallery-folder-delete-formula-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#d97706",
                        background: "var(--mss-pill-condition-bg)",
                        color: "var(--mss-pill-condition-ink)",
                      }}
                    >
                      Referenced in{" "}
                      <strong>
                        {deepImpact.formulaRefs.length} Thought Connection question
                        {deepImpact.formulaRefs.length === 1 ? "" : "s"}
                      </strong>
                      :{" "}
                      {deepImpact.formulaRefs
                        .map(
                          (q) =>
                            `${q.question_name || q.question_id} (${q.count})`
                        )
                        .join(", ")}
                      . Deleting will mark those combo rows as Missing.
                    </p>
                  )}
                  {deepImpact.branchLinkPaths.length > 0 && (
                    <p
                      data-testid="mss-gallery-folder-delete-branch-link-warning"
                      className="rounded-lg border px-2 py-1.5 text-[11px]"
                      style={{
                        borderColor: "#e11d48",
                        background: "var(--mss-pill-neg-bg)",
                        color: "var(--mss-pill-neg-ink)",
                      }}
                    >
                      {deepImpact.branchLinkPaths.length} file
                      {deepImpact.branchLinkPaths.length === 1 ? "" : "s"} in{" "}
                      <code>{folder.name}/</code> are{" "}
                      <strong>branch continuations</strong> in{" "}
                      <code>branch_links</code> (
                      {deepImpact.branchLinkPaths.join(", ")}). Deleting leaves
                      broken branch links until you clear or re-point them in
                      Thought Connections.
                    </p>
                  )}
                  <p style={{ color: "var(--mss-ink-muted)" }}>
                    Files leave your workspace right away; deletions are applied
                    to the GitHub branch on the next push.
                  </p>
                </>
              }
              confirmLabel={
                impact.fileCount === 0
                  ? "Delete folder"
                  : "Delete folder & contents"
              }
              onCancel={() => setDeleteConfirm(null)}
              onConfirm={() => {
                onDeleteFolder(folder.id, "delete-files");
                setDeleteConfirm(null);
                setCurrentFolderId((cur) => (cur === folder.id ? null : cur));
              }}
              secondaryLabel={
                impact.fileCount === 0 ? undefined : "Move files to Default"
              }
              onSecondary={
                impact.fileCount === 0
                  ? undefined
                  : () => {
                      onDeleteFolder(folder.id, "move-to-default");
                      setDeleteConfirm(null);
                      setCurrentFolderId((cur) =>
                        cur === folder.id ? null : cur
                      );
                    }
              }
            />
          );
        })()}

      {deleteConfirm?.kind === "map" && (
        <SidebarConfirmDialog
          title={`Delete story map "${deleteConfirm.title}"?`}
          body={
            <>
              <p>
                The {deleteConfirm.nodes} node
                {deleteConfirm.nodes === 1 ? "" : "s"} on this planning map are
                removed. Your scripts, folders and sticky notes are NOT touched.
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                On your next push, GitHub deletes {deleteConfirm.path}. Script
                text is never affected — only the planning canvas goes away.
              </p>
            </>
          }
          confirmLabel="Delete map"
          onCancel={() => setDeleteConfirm(null)}
          onConfirm={() => {
            onDeleteMap(deleteConfirm.path);
            setDeleteConfirm(null);
          }}
        />
      )}

      {deleteConfirm?.kind === "question" && (
        <SidebarConfirmDialog
          title={`Delete question "${deleteConfirm.name}"?`}
          body={
            <>
              <p>
                This removes <code>{deleteConfirm.questionId}</code> and its{" "}
                <strong>
                  {deleteConfirm.recipeCount} mix
                  {deleteConfirm.recipeCount === 1 ? "" : "es"}
                </strong>{" "}
                from <code>thought_formulas.folioformula</code>.
              </p>
              {(() => {
                const linked =
                  getQuestionBranchLinkPaths?.(deleteConfirm.questionId) ?? [];
                if (linked.length === 0) return null;
                return (
                  <p
                    data-testid="mss-gallery-question-delete-branch-links"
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
                    {linked.join(", ")}). They stay flagged as broken until you
                    reassign or Clear to END in Thought Connections.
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
          onCancel={() => setDeleteConfirm(null)}
          onConfirm={() => {
            onDeleteQuestion(deleteConfirm.questionId);
            setDeleteConfirm(null);
          }}
        />
      )}

      <CastRegistryModal
        open={castOpen}
        onClose={() => setCastOpen(false)}
        project={project}
        characterRegistry={characterRegistry}
        onCastAdd={onCastAdd}
        onCastRename={onCastRename}
        onCastDelete={onCastDelete}
        onCastUpdate={onCastUpdate}
        castUsage={castUsage}
      />
    </div>
  );
}
