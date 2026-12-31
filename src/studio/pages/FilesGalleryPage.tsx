/**
 * Full-page Story Writer's File System (`#/files`).
 *
 * Reads/mutates the exact same workspace tree as `FolderSidebar` (project
 * files/folders, publish-baseline dirty ids, and the shared
 * create/rename/move/delete callbacks), so `.folionote`, `.foliomap` portals,
 * `thought_formulas.folioformula` dialogue paths, and push tracking stay in
 * sync automatically.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  LayoutGrid,
  List as ListIcon,
  Map as MapIcon,
  MoreHorizontal,
  Search,
  Sparkles,
  Tag,
  Users,
  X,
} from "lucide-react";
import {
  DEFAULT_FOLDER_ID,
  enforceDialogueExtension,
  folderDeleteImpact,
  validateScriptFileName,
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
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (
    folderId: string,
    mode: "move-to-default" | "delete-files"
  ) => void;
  onCreateFile: (folderId: string, fileName: string) => void;
  onRenameFile: (fileId: string, name: string) => void;
  onDeleteFile: (fileId: string) => void;
  onMoveFile: (fileId: string, targetFolderId: string) => void;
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
type GallerySort = "name" | "unpublished";
type MenuState =
  | { kind: "file"; id: string; left: number; top: number }
  | { kind: "folder"; id: string; left: number; top: number }
  | { kind: "map"; id: string; left: number; top: number }
  | { kind: "question"; id: string; left: number; top: number }
  | null;
type CreateKind = "file" | "folder" | "map" | "question";
type CreateState = { kind: CreateKind; value: string; error: string | null } | null;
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

function initialGalleryView(): GalleryViewMode {
  try {
    const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (saved === "list" || saved === "grid") return saved;
  } catch {
    /* ignore storage errors */
  }
  return "grid";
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
  const [sort, setSort] = useState<GallerySort>("name");
  const [viewMode, setViewMode] = useState<GalleryViewMode>(initialGalleryView);
  const [menu, setMenu] = useState<MenuState>(null);
  const [createState, setCreateState] = useState<CreateState>(null);
  const [renameState, setRenameState] = useState<RenameState>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [moveFile, setMoveFile] = useState<ScriptFileAST | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);

  const metaCacheRef = useRef(new Map<string, ScriptCardMeta>());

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
    if (!moveFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMoveFile(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [moveFile]);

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

  const liveFiles = useMemo(
    () => Object.values(files).filter((f) => !f.pendingDelete),
    [files]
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
      if (!normalizedQuery) {
        return effectiveFolderId ? file.folderId === effectiveFolderId : true;
      }
      const meta = metaByFileId.get(file.fileId);
      const folderName = folderNameById.get(file.folderId) ?? "";
      return (
        file.fileName.toLowerCase().includes(normalizedQuery) ||
        folderName.toLowerCase().includes(normalizedQuery) ||
        (meta?.previewSnippet.toLowerCase().includes(normalizedQuery) ?? false)
      );
    });
    return matched.slice().sort((a, b) => {
      if (sort === "unpublished") {
        const da = dirtyFileIds.has(a.fileId) ? 0 : 1;
        const db = dirtyFileIds.has(b.fileId) ? 0 : 1;
        if (da !== db) return da - db;
      }
      return a.fileName.localeCompare(b.fileName);
    });
  }, [
    liveFiles,
    normalizedQuery,
    effectiveFolderId,
    metaByFileId,
    folderNameById,
    sort,
    dirtyFileIds,
  ]);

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
    setCurrentFolderId(null);
    setMenu(null);
    setCreateState(null);
  };

  const showFolderTiles =
    domain === "scripts" &&
    effectiveFolderId === null &&
    normalizedQuery === "" &&
    orderedFolders.length > 0;
  const showFolderPill =
    effectiveFolderId === null || normalizedQuery !== "";

  const openCreate = (kind: CreateKind) => {
    setMenu(null);
    setCreateState({ kind, value: "", error: null });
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
    if (createState.kind === "folder") {
      if (!value) {
        setCreateState({ ...createState, error: "Folder name can't be empty." });
        return;
      }
      if (
        folders.some(
          (f) => f.name.trim().toLowerCase() === value.toLowerCase()
        )
      ) {
        setCreateState({
          ...createState,
          error: `Folder "${value}" already exists.`,
        });
        return;
      }
      onCreateFolder(value);
      setCreateState(null);
      return;
    }
    const targetFolderId = effectiveFolderId ?? defaultFolderId;
    const taken = liveFiles
      .filter((f) => f.folderId === targetFolderId)
      .map((f) => f.fileName);
    const error = validateScriptFileName(value, taken);
    if (error) {
      setCreateState({ ...createState, error });
      return;
    }
    onCreateFile(targetFolderId, enforceDialogueExtension(value));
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
      if (
        folders.some(
          (f) =>
            f.id !== renameState.folder.id &&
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

  const menuPositionFor = (
    anchor: HTMLElement,
    itemCount: number
  ): { left: number; top: number } => {
    const MENU_WIDTH = 176;
    const itemHeight = 40;
    const menuHeight = itemCount * itemHeight + 12;
    const rect = anchor.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)
    );
    const top = Math.max(
      8,
      Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8)
    );
    return { left, top };
  };

  const openFileMenu = useCallback((fileId: string, anchor: HTMLElement) => {
    setMenu((prev) =>
      prev && prev.kind === "file" && prev.id === fileId
        ? null
        : { kind: "file", id: fileId, ...menuPositionFor(anchor, 4) }
    );
  }, []);

  const openFolderMenu = useCallback((folderId: string, anchor: HTMLElement) => {
    setMenu((prev) =>
      prev && prev.kind === "folder" && prev.id === folderId
        ? null
        : { kind: "folder", id: folderId, ...menuPositionFor(anchor, 2) }
    );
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

  const handleMoveFileTo = (fileId: string, targetFolderId: string) => {
    onMoveFile(fileId, targetFolderId);
    setMoveFile(null);
    setMenu(null);
  };

  const renderFileMenu = (file: ScriptFileAST) => {
    if (!menu || menu.kind !== "file" || menu.id !== file.fileId) return null;
    return (
      <div
        data-gallery-menu="true"
        data-testid="mss-gallery-file-menu"
        role="menu"
        aria-label={`Actions for ${file.fileName}`}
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
        {[
          {
            id: "open",
            label: "Open",
            testId: "mss-gallery-file-open",
            onClick: () => {
              setMenu(null);
              onOpenScript(file.fileId);
            },
          },
          {
            id: "rename",
            label: "Rename",
            testId: "mss-gallery-file-rename",
            onClick: () => openRename({ kind: "file", file }),
          },
          {
            id: "move",
            label: "Move to Folder...",
            testId: "mss-gallery-file-move",
            onClick: () => {
              setMenu(null);
              setMoveFile(file);
            },
          },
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
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            data-testid={item.testId}
            onClick={item.onClick}
            className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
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
    const isDefault = folder.id === DEFAULT_FOLDER_ID || folder.isDefault;
    return (
      <div
        data-gallery-menu="true"
        data-testid="mss-gallery-folder-menu"
        role="menu"
        aria-label={`Actions for folder ${folder.name}`}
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
          data-testid="mss-gallery-folder-rename"
          onClick={() => openRename({ kind: "folder", folder })}
          className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
        >
          Rename folder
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
            className="flex min-h-[40px] items-center rounded-md px-2.5 text-left text-xs font-medium hover:opacity-80"
            style={{ color: "#E11D48" }}
          >
            Delete folder
          </button>
        )}
      </div>
    );
  };

  const renderScriptCard = (file: ScriptFileAST) => {
    const meta = metaByFileId.get(file.fileId);
    const links = linksByFileId.get(file.fileId);
    const { base, extension } = splitScriptFileName(file.fileName);
    const isDirty = dirtyFileIds.has(file.fileId);
    const isActive = activeFileId === file.fileId;
    const folderName = folderNameById.get(file.folderId) ?? "Default";
    const speakers = meta?.speakers ?? [];
    return (
      <article
        key={file.fileId}
        data-testid="mss-gallery-script-card"
        data-file-id={file.fileId}
        data-dirty={isDirty ? "true" : "false"}
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          if ((e.target as HTMLElement).closest("button")) {
            e.preventDefault();
            return;
          }
          setDialogueDragPayload(e.dataTransfer, {
            fileId: file.fileId,
            repoPath: file.repoPath,
            fileName: file.fileName,
          });
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => onOpenScript(file.fileId)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (!(e.target as HTMLElement).closest("button")) {
              onOpenScript(file.fileId);
            }
          }
        }}
        className="relative flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border p-3 text-left shadow-sm transition-shadow hover:shadow-md"
        style={{
          borderColor: isActive ? "var(--mss-cta)" : "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink)",
          outline: "none",
        }}
      >
        <div className="flex items-start justify-between gap-2">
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
    const folderName = folderNameById.get(file.folderId) ?? "Default";
    const speakers = meta?.speakers ?? [];
    const lineCount = meta?.lineCount ?? 0;
    return (
      <div
        key={file.fileId}
        data-testid="mss-gallery-script-row"
        data-file-id={file.fileId}
        data-dirty={isDirty ? "true" : "false"}
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          if ((e.target as HTMLElement).closest("button")) {
            e.preventDefault();
            return;
          }
          setDialogueDragPayload(e.dataTransfer, {
            fileId: file.fileId,
            repoPath: file.repoPath,
            fileName: file.fileName,
          });
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => onOpenScript(file.fileId)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (!(e.target as HTMLElement).closest("button")) {
              onOpenScript(file.fileId);
            }
          }
        }}
        className="relative grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t px-3 py-2 text-xs hover:opacity-95 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1.5fr)_auto_auto]"
        style={{
          borderColor: "var(--mss-border)",
          background: isActive
            ? "var(--mss-pill-portal-bg)"
            : "var(--mss-card-bg)",
          color: isActive ? "var(--mss-pill-portal-ink)" : "var(--mss-ink)",
        }}
      >
        <div className="flex min-w-0 items-start gap-2">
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
      style={{
        background: "var(--mss-canvas-bg)",
        color: "var(--mss-ink)",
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
                }}
                className="rounded px-1.5 py-0.5 font-semibold hover:opacity-75"
                style={{
                  color:
                    domain !== "scripts" || effectiveFolderId === null
                      ? "var(--mss-cta)"
                      : "var(--mss-ink-muted)",
                }}
              >
                {domain === "scripts"
                  ? "All Files"
                  : domain === "maps"
                    ? "All Maps"
                    : "All Thoughts"}
              </button>
              {currentFolder && (
                <>
                  <ChevronRight
                    className="h-3 w-3 shrink-0 opacity-50"
                    aria-hidden="true"
                  />
                  <span
                    data-testid="mss-files-breadcrumb-folder"
                    aria-current="page"
                    className="truncate rounded px-1.5 py-0.5 font-semibold"
                    style={{ color: "var(--mss-cta)" }}
                  >
                    {folderDisplayName(currentFolder)}
                  </span>
                </>
              )}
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
              <option value="unpublished">Unpublished First</option>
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
                    effectiveFolderId
                      ? folderNameById.get(effectiveFolderId) ?? "Default"
                      : folderNameById.get(defaultFolderId) ?? "Default"
                  }`
                : createState.kind === "folder"
                  ? "New folder"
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
                        ? "ScriptName (.dialogue)"
                        : createState.kind === "folder"
                          ? "Folder name"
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
              {orderedFolders.map((folder) => {
                const count = countFolderScripts(files, folder.id);
                const isDefault =
                  folder.id === DEFAULT_FOLDER_ID || folder.isDefault;
                const dragOver = dragOverFolderId === folder.id;
                return (
                  <div
                    key={folder.id}
                    data-testid="mss-gallery-folder-card"
                    data-folder-id={folder.id}
                    data-folder-slug={isDefault ? "__default__" : folder.slug}
                    role="button"
                    tabIndex={0}
                    draggable={false}
                    onClick={() => {
                      setCurrentFolderId(folder.id);
                      setQuery("");
                      setMenu(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (!(e.target as HTMLElement).closest("button")) {
                          setCurrentFolderId(folder.id);
                          setQuery("");
                        }
                      }
                    }}
                    onDragOver={(e) => {
                      if (
                        Array.from(e.dataTransfer.types).includes(
                          "application/mss-file-id"
                        )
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
                    onDrop={(e) => {
                      const dragged = e.dataTransfer.getData(
                        "application/mss-file-id"
                      );
                      setDragOverFolderId(null);
                      if (!dragged) return;
                      e.preventDefault();
                      onMoveFile(dragged, folder.id);
                    }}
                    className="relative flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left shadow-sm transition-shadow hover:shadow-md"
                    style={{
                      borderColor: dragOver
                        ? "var(--mss-cta)"
                        : "var(--mss-border)",
                      background: dragOver
                        ? "var(--accent-soft)"
                        : "var(--mss-card-bg)",
                      color: "var(--mss-ink)",
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Folder
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                        style={{ color: "var(--mss-cta)" }}
                      />
                      <div className="min-w-0">
                        <div
                          className="truncate text-xs font-semibold"
                          title={folderDisplayName(folder)}
                        >
                          {folderDisplayName(folder)}
                        </div>
                        <div
                          className="text-[10px]"
                          style={{ color: "var(--mss-ink-muted)" }}
                        >
                          {count} script{count === 1 ? "" : "s"}
                        </div>
                      </div>
                    </div>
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
                  ? ` · ${folderDisplayName(currentFolder)}`
                  : ""}
            </h2>
            {effectiveFolderId && !normalizedQuery && (
              <button
                type="button"
                onClick={() => setCurrentFolderId(null)}
                className="text-[11px] font-medium underline opacity-75 hover:opacity-100"
              >
                All Files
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
      {moveFile && (
        <div
          data-testid="mss-gallery-move-backdrop"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(15, 23, 42, 0.5)" }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMoveFile(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Move ${moveFile.fileName} to folder`}
            data-testid="mss-gallery-move-dialog"
            className="flex max-h-[80vh] w-full max-w-sm flex-col rounded-2xl border p-4 shadow-xl"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold">
              Move “{moveFile.fileName}” to folder
            </h3>
            <div className="mt-3 flex flex-col gap-1 overflow-y-auto">
              {orderedFolders.filter((f) => f.id !== moveFile.folderId).length ===
              0 ? (
                <p className="py-4 text-center text-xs opacity-70">
                  No other folders yet — create one first.
                </p>
              ) : (
                orderedFolders
                  .filter((f) => f.id !== moveFile.folderId)
                  .map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      data-testid="mss-gallery-move-folder-option"
                      data-folder-id={folder.id}
                      onClick={() =>
                        handleMoveFileTo(moveFile.fileId, folder.id)
                      }
                      className="flex min-h-[44px] items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium hover:opacity-85"
                      style={{ borderColor: "var(--mss-border)" }}
                    >
                      <Folder
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                        style={{ color: "var(--mss-cta)" }}
                      />
                      <span className="truncate">
                        {folderDisplayName(folder)}
                      </span>
                    </button>
                  ))
              )}
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                data-testid="mss-gallery-move-cancel"
                onClick={() => setMoveFile(null)}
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
      )}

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
