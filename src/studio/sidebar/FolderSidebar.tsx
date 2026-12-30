import { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus2, FileText, FolderPlus, LayoutGrid } from "lucide-react";
import {
  DEFAULT_FOLDER_ID,
  DIALOGUE_EXTENSION,
  folderDeleteImpact,
  validateScriptFileName,
  type ScriptFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import {
  characterNameTaken,
  emptyCharacterRegistry,
  getCastFilePath,
  normalizeCharacterName,
  type CharacterRegistryFile,
} from "@core/characters";
import { SidebarConfirmDialog } from "./SidebarConfirmDialog";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";
import { setDialogueDragPayload } from "../utils/dialogue-drag";

function splitDialogueName(fileName: string): { base: string; extension: string } {
  if (/\.dialogue$/i.test(fileName)) {
    const base = fileName.slice(0, -".dialogue".length);
    if (base.trim() !== "") {
      return { base, extension: fileName.slice(base.length) };
    }
  }
  return { base: fileName, extension: "" };
}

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
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, newName: string) => void;
  onDeleteFolder: (folderId: string, mode: "move-to-default" | "delete-files") => void;
  onCreateFile: (folderId: string, fileName: string) => void;
  onRenameFile: (fileId: string, newName: string) => void;
  onDeleteFile: (fileId: string) => void;
  onMoveFile?: (fileId: string, targetFolderId: string) => void;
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
  /**
   * Story maps (`.foliomap`, v3.0.0 Narrative Architecture). Empty/undefined
   * until the workspace has at least one map.
   */
  folioMaps?: Array<{ path: string; title: string; dirty: boolean; nodes: number }>;
  activeMapPath?: string | null;
  onOpenMap?: (path: string) => void;
  /** Create a new map from a human name (slugified by App). */
  onCreateMap?: (name: string) => void;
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
  | { kind: "cast"; id: string; name: string; usages: number }
  | { kind: "cast-rename"; id: string; from: string; to: string; usages: number }
  | { kind: "map"; path: string; title: string; nodes: number }
  | { kind: "question"; questionId: string; questionName: string; recipeCount: number }
  | null;

type RowActionSheetState =
  | { kind: "file"; file: ScriptFileAST }
  | { kind: "folder"; folder: ScriptFolder }
  | { kind: "cast"; id: string; name: string; usages: number }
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
  characterRegistry,
  onCastAdd,
  onCastRename,
  onCastDelete,
  onCastUpdate,
  castUsage,
  folioMaps,
  activeMapPath,
  onOpenMap,
  onCreateMap,
  onDeleteMap,
  folderFocus,
  thoughtFormulasQuestions,
  activeQuestionId,
  onOpenQuestion,
  onCreateQuestion,
  onRenameQuestion,
  onDeleteQuestion,
  getDialogueFormulaRefs,
  filesRouteActive = false,
  onOpenFileSystem,
}: FolderSidebarProps) {
  const { isMobile, isTablet } = useViewportMode();
  const isDrawer = isMobile || isTablet;
  const [mobileSegment, setMobileSegment] = useState<"files" | "cast" | "thoughts" | "maps">("files");
  const [rowActionSheet, setRowActionSheet] = useState<RowActionSheetState>(null);
  const [search, setSearch] = useState("");
  const [showApiModal, setShowApiModal] = useState(false);
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  /* Header create flow: null | "file" | "folder" inline input rows. */
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);
  /* Characters section (workspace cast) state. */
  const [castOpen, setCastOpen] = useState(false);
  const [castDraft, setCastDraft] = useState("");
  const [castError, setCastError] = useState<string | null>(null);
  const [castRenamingId, setCastRenamingId] = useState<string | null>(null);

  /* Thought Connections section (`thought_formulas.folioformula`) state. */
  const [formulasOpen, setFormulasOpen] = useState(true);
  const [formulaCreating, setFormulaCreating] = useState(false);
  const [formulaDraft, setFormulaDraft] = useState("");
  const [formulaRenamingId, setFormulaRenamingId] = useState<string | null>(null);
  const [formulaRenameDraft, setFormulaRenameDraft] = useState("");

  /* Story Maps section (`.foliomap`) state + folder-reveal focus. */
  const [mapsOpen, setMapsOpen] = useState(true);
  const [mapCreating, setMapCreating] = useState(false);
  const [mapDraft, setMapDraft] = useState("");
  const [mapError, setMapError] = useState<string | null>(null);
  const [highlightedFolder, setHighlightedFolder] = useState<string | null>(null);
  const folderListRef = useRef<HTMLDivElement | null>(null);
  const dialogueDir = (project?.targetDialogueDir ?? "dialogue").replace(/\/+$/, "");
  useEffect(() => {
    if (!folderFocus) return;
    const slug = folderFocus.path.slice(folderFocus.path.lastIndexOf("/") + 1);
    const isDirect = !folderFocus.path.includes("/");
    const key = isDirect ? "__default__" : slug;
    const el = folderListRef.current?.querySelector<HTMLElement>(
      `[data-folder-slug="${CSS.escape(key)}"]`
    );
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedFolder(key);
      const t = setTimeout(() => setHighlightedFolder(null), 1600);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderFocus?.nonce]);
  const [castRenameValue, setCastRenameValue] = useState("");

  useEffect(() => {
    if (creating && createInputRef.current) {
      createInputRef.current.focus();
    }
  }, [creating]);

  const cancelCreate = () => {
    setCreating(null);
    setCreateValue("");
    setCreateError(null);
  };

  /* ---- Characters (workspace cast `characters.foliocast`) ---- */
  const castFile = characterRegistry ?? emptyCharacterRegistry();
  const castRepoPath = getCastFilePath(project.targetDialogueDir);
  const submitCastAdd = () => {
    const name = normalizeCharacterName(castDraft);
    if (name === "") {
      setCastError("Name can't be empty.");
      return;
    }
    if (characterNameTaken(castFile, name)) {
      setCastError(`${name} is already in the cast.`);
      return;
    }
    onCastAdd(name);
    setCastDraft("");
    setCastError(null);
  };
  const finishCastRename = (id: string, fromName: string) => {
    const to = normalizeCharacterName(castRenameValue);
    setCastRenamingId(null);
    if (to === "" || to === fromName) return;
    if (characterNameTaken(castFile, to, id)) {
      setCastError(`${to} is already in the cast.`);
      return;
    }
    const usages = castUsage(fromName);
    if (usages > 0) {
      // Scripts reference speakers by text — ask before rewiring them.
      setConfirm({ kind: "cast-rename", id, from: fromName, to, usages });
    } else {
      onCastRename(id, to, false);
    }
  };

  const commitCreate = () => {
    const value = createValue.trim();
    if (creating === "folder") {
      if (!value) {
        setCreateError("Folder name can't be empty.");
        return;
      }
      if (
        folders.some(
          (f) => f.name.trim().toLowerCase() === value.toLowerCase()
        )
      ) {
        setCreateError(`Folder "${value}" already exists.`);
        return;
      }
      onCreateFolder(value);
      cancelCreate();
      return;
    }
    if (creating === "file") {
      const defaultFolderId =
        folders.find((f) => f.id === DEFAULT_FOLDER_ID || f.isDefault)?.id ??
        DEFAULT_FOLDER_ID;
      const taken = Object.values(files)
        .filter(
          (f) => f.folderId === defaultFolderId && !f.pendingDelete
        )
        .map((f) => f.fileName);
      const error = validateScriptFileName(value, taken);
      if (error) {
        setCreateError(error);
        return;
      }
      onCreateFile(
        defaultFolderId,
        value.toLowerCase().endsWith(DIALOGUE_EXTENSION)
          ? value
          : `${value}${DIALOGUE_EXTENSION}`
      );
      cancelCreate();
    }
  };

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Pending soft-deletes leave the tree; the ChangesPopover owns their review.
    return Object.values(files)
      .filter((f) => !f.pendingDelete)
      .filter((f) => (q ? f.fileName.toLowerCase().includes(q) : true));
  }, [files, search]);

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

  const handlePickFile = (fileId: string) => {
    onSelectFile(fileId);
    if (isDrawer) onClose?.();
  };

  const handlePickMap = (path: string) => {
    onOpenMap?.(path);
    if (isDrawer) onClose?.();
  };

  if (!isOpen) {
    return null;
  }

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
          ? "fixed inset-y-0 left-0 z-40 flex h-[100dvh] w-[min(86vw,320px)] shrink-0 flex-col border-r shadow-2xl"
          : isTablet
            ? "fixed inset-y-0 left-0 z-40 flex h-[100dvh] w-[280px] shrink-0 flex-col border-r shadow-2xl"
            : "static z-auto flex h-full w-[240px] shrink-0 flex-col border-r shadow-none"
      }
      style={{
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
      }}
    >
      {isDrawer && (
        <div
          className="flex items-center justify-between gap-2 border-b px-3 py-2"
          style={{ borderColor: "var(--mss-border)" }}
        >
          <span className="text-xs font-semibold">Workspace</span>
          <button
            type="button"
            aria-label="Close sidebar"
            data-testid="mss-sidebar-close"
            onClick={() => onClose?.()}
            className="flex h-8 w-8 items-center justify-center rounded-lg border text-sm"
            style={{ borderColor: "var(--mss-border)" }}
          >
            ×
          </button>
        </div>
      )}

      {isMobile && (
        <div
          className="grid grid-cols-4 gap-1 border-b p-2"
          style={{ borderColor: "var(--mss-border)" }}
          role="tablist"
          aria-label="Sidebar sections"
        >
          {(
            [
              { id: "files", label: "Files", testId: "mss-sidebar-segment-files" },
              {
                id: "cast",
                label: `Cast`,
                testId: "mss-sidebar-segment-cast",
              },
              {
                id: "thoughts",
                label: "Thoughts",
                testId: "mss-sidebar-segment-thoughts",
              },
              {
                id: "maps",
                label: "Maps",
                testId: "mss-sidebar-segment-maps",
              },
            ] as const
          ).map((tab) => {
            const active = mobileSegment === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={tab.testId}
                onClick={() => setMobileSegment(tab.id)}
                className="mss-pill min-h-[40px] px-1 text-[11px] font-semibold whitespace-nowrap truncate"
                style={
                  active
                    ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                    : { color: "var(--mss-ink-muted)" }
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {(!isMobile || mobileSegment === "files") && (
      <div className="border-b p-2.5 space-y-2" style={{ borderColor: "var(--mss-border)" }}>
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
        <input
          type="search"
          data-testid="mss-sidebar-filter"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter scripts (Cmd/Ctrl + K)..."
          aria-label="Filter scripts"
          className="w-full rounded-lg border px-2.5 py-1.5 text-[16px] outline-none sm:text-xs"
          style={{
            background: "var(--mss-canvas-bg)",
            borderColor: "var(--mss-border)",
          }}
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="mss-new-file-btn"
            aria-label="+ Script"
            onClick={() => {
              setCreating("file");
              setCreateValue("");
              setCreateError(null);
            }}
            className="inline-flex min-h-[30px] flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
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
              setCreating("folder");
              setCreateValue("");
              setCreateError(null);
            }}
            className="inline-flex min-h-[30px] flex-1 items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
            style={{ borderColor: "var(--mss-border)" }}
          >
            <FolderPlus className="h-3 w-3 shrink-0" aria-hidden="true" />
            + Folder
          </button>
        </div>
        {creating && (
          <div className="mt-1.5">
            <input
              ref={createInputRef}
              type="text"
              value={createValue}
              data-testid={`mss-new-${creating}-input`}
              aria-label={creating === "file" ? "New file name" : "New folder name"}
              placeholder={
                creating === "file" ? "ScriptName (.dialogue)" : "Folder name"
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
      </div>
      )}

      {(!isMobile || mobileSegment === "files") && (
      <div
        ref={folderListRef}
        className="flex-1 overflow-y-auto p-2 space-y-2"
      >
        {folders.map((folder) => {
          const folderFiles = filteredFiles.filter((f) => f.folderId === folder.id);
          const isDefault = folder.id === DEFAULT_FOLDER_ID || folder.isDefault;
          const folderKey = isDefault ? "__default__" : folder.slug;
          const folderRepoPath = isDefault ? dialogueDir : `${dialogueDir}/${folder.slug}`;

          return (
            <div
              key={folder.id}
              className="space-y-1"
              data-testid="mss-folder-row"
              data-folder-slug={folderKey}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("application/mss-file-id")) {
                  e.preventDefault();
                }
              }}
              onDrop={(e) => {
                const draggedFileId = e.dataTransfer.getData("application/mss-file-id");
                if (draggedFileId) {
                  e.preventDefault();
                  onMoveFile?.(draggedFileId, folder.id);
                }
              }}
            >
              <div className="group flex items-center justify-between px-1.5 py-1 text-xs font-semibold">
                <span
                  draggable
                  title="Drag onto the story map to create a folder portal"
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-foliolit-scriptref",
                      JSON.stringify({
                        path: folderRepoPath,
                        kind: "folder",
                        label: isDefault ? "Default" : folder.name,
                      })
                    );
                  }}
                  className="truncate rounded px-0.5"
                  style={
                    highlightedFolder === folderKey
                      ? {
                          background:
                            "color-mix(in srgb, var(--mss-cta) 18%, transparent)",
                          outline: "1px solid var(--mss-cta)",
                        }
                      : undefined
                  }
                >
                  {isDefault ? "📁 Default" : `📂 ${folder.name}`}
                </span>
                <div className="flex items-center gap-1">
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
                            const next = globalThis.prompt?.("Rename folder:", folder.name);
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

              <div className="space-y-0.5 pl-2">
                {folderFiles.map((file) => {
                  const isActive = file.fileId === activeFileId;
                  const isRenaming = renamingFileId === file.fileId;
                  return (
                    <div
                      key={file.fileId}
                      data-testid="mss-file-row"
                      className="group flex w-full items-center justify-between rounded-md pr-1 text-xs"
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
                              borderColor: renameError
                                ? "#E11D48"
                                : "var(--mss-border)",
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
                              setDialogueDragPayload(e.dataTransfer, {
                                fileId: file.fileId,
                                repoPath: file.repoPath,
                                fileName: file.fileName,
                              });
                            }}
                            onClick={() => handlePickFile(file.fileId)}
                            title={file.fileName}
                            className="flex min-h-[32px] min-w-0 flex-1 items-center gap-1 rounded-md px-2 py-0.5 text-left sm:min-h-0"
                            style={
                              isActive
                                ? { fontWeight: 600, color: "inherit" }
                                : { color: "inherit" }
                            }
                          >
                            <span className="min-w-0 flex-1 truncate">
                              {splitDialogueName(file.fileName).base}
                            </span>
                            {splitDialogueName(file.fileName).extension && (
                              <span
                                className="shrink-0 text-[9px] opacity-55"
                                aria-hidden="true"
                              >
                                {splitDialogueName(file.fileName).extension}
                              </span>
                            )}
                            {file.renamedFromPath && (
                              <span
                                title="Renamed — push to update GitHub"
                                aria-label="renamed"
                                className="shrink-0 text-[9px]"
                                style={{ color: "var(--mss-ink-muted)" }}
                              >
                                ↦
                              </span>
                            )}
                            {file.folioNotes && file.folioNotes.notes.length > 0 && (
                              <span
                                title={`${file.folioNotes.notes.length} sticky note(s)`}
                                aria-label={`${file.folioNotes.notes.length} sticky notes`}
                                className="shrink-0 text-[9px]"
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
                            className="mss-touch-more-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            ⋯
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Characters: workspace-wide speaker cast, stored in `characters.foliocast`. */}
      {(!isMobile || mobileSegment === "cast") && (
      <div
        className={isMobile ? "flex flex-1 flex-col overflow-y-auto pt-2" : "border-t"}
        style={{ borderColor: "var(--mss-border)" }}
      >
        {!isMobile && (
        <button
          type="button"
          aria-expanded={castOpen}
          data-testid="mss-cast-toggle"
          onClick={() => setCastOpen((v) => !v)}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          <span
            aria-hidden
            className={`inline-block text-[9px] transition-transform duration-150 ${
              castOpen ? "rotate-90" : ""
            }`}
          >
            ▶
          </span>
          Characters
          <span
            data-testid="mss-cast-repo-indicator"
            title={`Stored in repo: ${castRepoPath} — pushed with your branch for teammates`}
            aria-label={`Stored in repo: ${castRepoPath}`}
            className="inline-flex items-center opacity-60"
          >
            <FileText className="h-3 w-3" aria-hidden="true" />
          </span>
          <span
            className="ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none"
            style={{
              background: "color-mix(in srgb, var(--mss-ink-muted) 14%, transparent)",
            }}
          >
            {castFile.characters.length}
          </span>
        </button>
        )}
        {(castOpen || isMobile) && (
          <div className="px-3 pb-2">
            <p
              data-testid="mss-cast-repo-caption"
              title={`Stored in repo: ${castRepoPath} — pushed with your branch for teammates`}
              className="mb-1.5 flex items-center gap-1 truncate text-[10px]"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <FileText className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Repo file: <code className="font-mono">{castRepoPath}</code>
              </span>
            </p>
            <div className="flex gap-1.5">
              <input
                type="text"
                spellCheck={false}
                aria-label="New character name"
                data-testid="mss-cast-new-name"
                placeholder="+ New character name"
                value={castDraft}
                onChange={(e) => {
                  setCastDraft(e.target.value);
                  setCastError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitCastAdd();
                  if (e.key === "Escape") {
                    setCastDraft("");
                    setCastError(null);
                  }
                }}
                className="min-w-0 flex-1 rounded-lg border bg-transparent px-2 py-1 text-xs outline-none focus:border-current"
                style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
              />
              <button
                type="button"
                data-testid="mss-cast-add"
                disabled={castDraft.trim() === ""}
                onClick={submitCastAdd}
                className="rounded-lg border px-2 py-1 text-xs font-semibold disabled:opacity-40"
                style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
              >
                Add
              </button>
            </div>
            {castError && (
              <p
                data-testid="mss-cast-error"
                className="mt-1 text-[10px]"
                style={{ color: "#E11D48" }}
              >
                {castError}
              </p>
            )}
            <ul data-testid="mss-cast-list" className="mt-1.5 space-y-0.5">
              {castFile.characters.length === 0 && (
                <li className="py-1 text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
                  No cast yet — recurring speakers added here land in
                  characters.foliocast on the next push.
                </li>
              )}
              {castFile.characters.map((c) => {
                const usages = castUsage(c.name);
                return (
                  <li
                    key={c.id}
                    data-testid="mss-cast-entry"
                    className="group/cast flex items-center gap-1.5 rounded px-1 py-0.5 text-xs"
                    style={{ color: "var(--mss-ink)" }}
                  >
                    {c.color && (
                      <span
                        aria-hidden
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: c.color }}
                      />
                    )}
                    {castRenamingId === c.id ? (
                      <input
                        type="text"
                        autoFocus
                        spellCheck={false}
                        aria-label={`Rename ${c.name}`}
                        data-testid="mss-cast-rename-input"
                        value={castRenameValue}
                        onChange={(e) => setCastRenameValue(e.target.value)}
                        onBlur={() => finishCastRename(c.id, c.name)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") finishCastRename(c.id, c.name);
                          if (e.key === "Escape") setCastRenamingId(null);
                        }}
                        className="min-w-0 flex-1 rounded border bg-transparent px-1 py-0.5 text-xs outline-none"
                        style={{ borderColor: "var(--mss-border)" }}
                      />
                    ) : (
                      <>
                        <span className="truncate font-medium">{c.name}</span>
                        {usages > 0 && (
                          <span
                            className="shrink-0 text-[9px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                            title={`${usages} dialogue line${
                              usages === 1 ? "" : "s"
                            } use this speaker`}
                          >
                            {usages}×
                          </span>
                        )}
                        <select
                          data-testid="mss-cast-child-select"
                          aria-label={`StoryState child for ${c.name}`}
                          title="StoryState Child ID (relationship token track)"
                          value={c.token_child_id ?? ""}
                          onChange={(e) => {
                            const next = e.target.value;
                            onCastUpdate(c.id, {
                              token_child_id: next === "" ? null : next,
                            });
                          }}
                          onMouseDown={(e) => e.stopPropagation()}
                          className="shrink-0 rounded border bg-transparent px-1 py-0.5 text-[10px] outline-none focus:border-[var(--mss-cta)]"
                          style={{
                            borderColor: "var(--mss-border)",
                            color: c.token_child_id
                              ? "var(--mss-ink)"
                              : "var(--mss-ink-muted)",
                          }}
                        >
                          <option value="">None</option>
                          <option value="gab">Gab</option>
                          <option value="jas">Jas</option>
                          {c.token_child_id &&
                            c.token_child_id !== "gab" &&
                            c.token_child_id !== "jas" && (
                              <option value={c.token_child_id}>
                                {c.token_child_id} (unknown)
                              </option>
                            )}
                        </select>
                        <span className="mss-hover-only-actions ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/cast:opacity-100 group-focus-within/cast:opacity-100">
                          <button
                            type="button"
                            title="Rename character"
                            aria-label={`Rename ${c.name}`}
                            data-testid="mss-cast-rename-btn"
                            onClick={() => {
                              setCastRenamingId(c.id);
                              setCastRenameValue(c.name);
                              setCastError(null);
                            }}
                            className="rounded px-1 text-[10px] hover:opacity-75"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            title="Delete from cast"
                            aria-label={`Delete ${c.name} from cast`}
                            data-testid="mss-cast-delete"
                            onClick={() =>
                              setConfirm({
                                kind: "cast",
                                id: c.id,
                                name: c.name,
                                usages,
                              })
                            }
                            className="rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                          >
                            🗑
                          </button>
                        </span>
                        <button
                          type="button"
                          title={`Actions for ${c.name}`}
                          aria-label={`More actions for ${c.name}`}
                          data-testid="mss-cast-more-btn"
                          onClick={() =>
                            setRowActionSheet({
                              kind: "cast",
                              id: c.id,
                              name: c.name,
                              usages,
                            })
                          }
                          className="mss-touch-more-btn ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
                          style={{ color: "var(--mss-ink-muted)" }}
                        >
                          ⋯
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      )}

      {/* Thought Connections: `thought_formulas.folioformula` word-mixing engine. */}
      {(!isMobile || mobileSegment === "thoughts") &&
      ((thoughtFormulasQuestions && thoughtFormulasQuestions.length > 0) ||
        onCreateQuestion) ? (
        <div
          data-testid="mss-formula-sidebar-section"
          className={isMobile ? "flex flex-1 flex-col overflow-y-auto pt-2" : "border-t"}
          style={{ borderColor: "var(--mss-border)" }}
        >
          {!isMobile && (
          <button
            type="button"
            aria-expanded={formulasOpen}
            data-testid="mss-formula-toggle"
            onClick={() => setFormulasOpen((o) => !o)}
            className="flex w-full items-center justify-between px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <span className="flex items-center gap-1.5">
              <span>Thought Connections</span>
              <span
                className="mss-pill px-1.5 py-0 text-[9px] font-bold"
                style={{
                  background: "var(--accent-soft)",
                  color: "var(--mss-cta)",
                }}
              >
                {thoughtFormulasQuestions?.length ?? 0}
              </span>
            </span>
            <span aria-hidden>{formulasOpen ? "▾" : "▸"}</span>
          </button>
          )}
          {(formulasOpen || isMobile) && (
            <div className="px-2 pb-1.5 space-y-1">
              {thoughtFormulasQuestions?.map((q) => {
                const isActive = q.question_id === activeQuestionId;
                const isRenaming = formulaRenamingId === q.question_id;
                return (
                  <div
                    key={q.question_id}
                    data-testid="mss-formula-question-row"
                    className="group flex items-center gap-1 rounded px-1.5 py-1 text-xs"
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
                        className="min-w-0 flex-1 rounded border px-1 py-0.5 text-xs outline-none"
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
                          onClick={() => {
                            onOpenQuestion?.(q.question_id);
                            if (isDrawer) onClose?.();
                          }}
                          className="min-w-0 flex-1 truncate text-left font-medium min-h-[36px] md:min-h-0"
                          title={`${q.question_id} (${q.recipeCount} mixes${
                            q.warningCount > 0
                              ? `, ${q.warningCount} warning${
                                  q.warningCount === 1 ? "" : "s"
                                } — Unresolved Thought Connection or dialogue warning`
                              : ""
                          })`}
                        >
                          {q.question_name || q.question_id}
                          {q.warningCount > 0 && (
                            <span
                              data-testid="mss-formula-warning-dot"
                              title="Unresolved Thought Connection or dialogue warning"
                              aria-label={`${q.warningCount} formula warning${
                                q.warningCount === 1 ? "" : "s"
                              } — Unresolved Thought Connection or dialogue warning`}
                              className="ml-1 inline-block h-1.5 w-1.5 rounded-full align-middle"
                              style={{ background: "var(--mss-warning, #d97706)" }}
                            />
                          )}
                        </button>
                        <span className="mss-hover-only-actions flex items-center gap-0.5">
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
                                  questionName: q.question_name || q.question_id,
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
                            aria-label={`Actions for question ${q.question_name || q.question_id}`}
                            onClick={() =>
                              setRowActionSheet({
                                kind: "question",
                                questionId: q.question_id,
                                questionName: q.question_name || q.question_id,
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
              })}
              {formulaCreating ? (
                <input
                  autoFocus
                  data-testid="mss-formula-name-input"
                  aria-label="New question name"
                  value={formulaDraft}
                  onChange={(e) => setFormulaDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const clean = formulaDraft.trim();
                      if (!clean) return;
                      onCreateQuestion?.(clean);
                      setFormulaCreating(false);
                      setFormulaDraft("");
                      if (isDrawer) onClose?.();
                    }
                    if (e.key === "Escape") {
                      setFormulaCreating(false);
                      setFormulaDraft("");
                    }
                  }}
                  onBlur={() => {
                    setFormulaCreating(false);
                    setFormulaDraft("");
                  }}
                  placeholder="How Are You?"
                  className="w-full rounded border px-1.5 py-0.5 text-xs outline-none"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                  }}
                />
              ) : (
                <button
                  type="button"
                  data-testid="mss-formula-create"
                  onClick={() => {
                    setFormulaCreating(true);
                    setFormulaDraft("");
                  }}
                  className="w-full rounded border border-dashed px-1.5 py-1 text-[11px] font-medium"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  + New Question
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* Story Maps: `.foliomap` planning canvases (v3.0.0). */}
      {(!isMobile || mobileSegment === "maps") &&
      ((folioMaps && folioMaps.length > 0) || onCreateMap) ? (
        <div
          className={isMobile ? "flex flex-1 flex-col overflow-y-auto pt-2" : "border-t"}
          style={{ borderColor: "var(--mss-border)" }}
        >
          {!isMobile && (
          <button
            type="button"
            aria-expanded={mapsOpen}
            data-testid="mss-map-toggle"
            onClick={() => setMapsOpen((o) => !o)}
            className="flex w-full items-center justify-between px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <span className="flex items-center gap-1.5">
              <span>Story Maps</span>
              <span
                className="mss-pill px-1.5 py-0 text-[9px] font-bold"
                style={{
                  background: "var(--accent-soft)",
                  color: "var(--mss-cta)",
                }}
              >
                {folioMaps?.length ?? 0}
              </span>
            </span>
            <span aria-hidden>{mapsOpen ? "▾" : "▸"}</span>
          </button>
          )}
          {(mapsOpen || isMobile) && (
            <div className="px-2 pb-1.5 space-y-1">
              {folioMaps?.map((m) => {
                const fileName = m.path.split("/").pop() ?? m.path;
                const isActive = m.path === activeMapPath;
                return (
                  <div
                    key={m.path}
                    data-testid="mss-map-row"
                    className="group flex items-center gap-1 rounded px-1.5 py-1 text-xs"
                    style={{
                      background: isActive
                        ? "color-mix(in srgb, var(--mss-cta) 12%, transparent)"
                        : undefined,
                    }}
                  >
                    <button
                      type="button"
                      data-testid="mss-map-open"
                      onClick={() => handlePickMap(m.path)}
                      className="min-w-0 flex-1 truncate text-left font-medium min-h-[36px] md:min-h-0"
                      title={`${m.path}${m.dirty ? " (unsynced changes)" : ""}`}
                    >
                      🗺️ {m.title || fileName}
                      {m.dirty && (
                        <span
                          data-testid="mss-map-dirty-dot"
                          aria-label="unsynced map changes"
                          className="ml-1 inline-block h-1.5 w-1.5 rounded-full align-middle"
                          style={{ background: "var(--mss-warning, #d97706)" }}
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      title="Delete story map"
                      aria-label={`Delete story map ${m.title || fileName}`}
                      data-testid="mss-map-delete"
                      onClick={() =>
                        setConfirm({
                          kind: "map",
                          path: m.path,
                          title: m.title || fileName,
                          nodes: m.nodes,
                        })
                      }
                      className="mss-hover-only-actions rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                    >
                      🗑
                    </button>
                    <button
                      type="button"
                      data-testid="mss-map-more-btn"
                      aria-label={`Actions for story map ${m.title || fileName}`}
                      onClick={() =>
                        setRowActionSheet({
                          kind: "map",
                          path: m.path,
                          title: m.title || fileName,
                          nodes: m.nodes,
                        })
                      }
                      className="mss-touch-more-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
                      style={{ color: "var(--mss-ink-muted)" }}
                    >
                      ⋯
                    </button>
                  </div>
                );
              })}
              {mapCreating ? (
                <div>
                  <input
                    autoFocus
                    data-testid="mss-map-name-input"
                    aria-label="New story map name"
                    value={mapDraft}
                    onChange={(e) => {
                      setMapDraft(e.target.value);
                      setMapError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        const clean = mapDraft.trim();
                        if (!clean) return;
                        if (/^[^/\\:*?"<>|.]+$/.test(clean) === false) {
                          setMapError("Use letters, numbers, spaces or - only.");
                          return;
                        }
                        onCreateMap?.(clean);
                        setMapCreating(false);
                        setMapDraft("");
                      }
                      if (e.key === "Escape") {
                        setMapCreating(false);
                        setMapError(null);
                      }
                    }}
                    placeholder="act-2 (no extension)"
                    className="w-full rounded border px-1.5 py-0.5 text-xs outline-none"
                    style={{
                      background: "var(--mss-canvas-bg)",
                      borderColor: mapError ? "#E11D48" : "var(--mss-border)",
                    }}
                  />
                  {mapError && (
                    <p
                      data-testid="mss-map-create-error"
                      className="mt-0.5 px-0.5 text-[10px] leading-snug"
                      style={{ color: "#E11D48" }}
                    >
                      {mapError}
                    </p>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="mss-map-create"
                  onClick={() => {
                    setMapCreating(true);
                    setMapDraft("");
                    setMapError(null);
                  }}
                  className="w-full rounded border border-dashed px-1.5 py-1 text-[11px] font-medium"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  + New map
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}

      <div
        className="border-t p-2"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <button
          type="button"
          onClick={() => setShowApiModal(true)}
          className="w-full rounded-lg border px-2 py-1 text-xs font-medium"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          Godot API & Schema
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
                Read-Only Godot API & Portrait Schema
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
        return (
          <SidebarConfirmDialog
            title={`Delete "${confirm.fileName}"?`}
            body={
              <>
                <p>
                  This removes the script from your workspace. All beats, sections
                  and links inside it go with it.
                </p>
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

      {confirm?.kind === "folder" && (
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
      )}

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

      {confirm?.kind === "cast" && (
        <SidebarConfirmDialog
          title={`Delete "${confirm.name}" from the cast?`}
          body={
            <>
              <p>
                The character is removed from characters.foliocast, so the
                speaker dropdown will no longer suggest it.
              </p>
              <p>
                {confirm.usages > 0
                  ? `${confirm.usages} dialogue line${
                      confirm.usages === 1 ? "" : "s"
                    } in your scripts still ${
                      confirm.usages === 1 ? "uses" : "use"
                    } this speaker name — that text stays exactly as written.`
                  : "No script lines use this speaker right now."}
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                Script text is never touched. On your next push, GitHub updates
                the cast file.
              </p>
            </>
          }
          confirmLabel="Delete character"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onCastDelete(confirm.id);
            setConfirm(null);
          }}
        />
      )}

      {confirm?.kind === "cast-rename" && (
        <SidebarConfirmDialog
          title={`Rename "${confirm.from}" → "${confirm.to}"?`}
          body={
            <>
              <p>
                The cast entry is always renamed. You can also rewrite the
                speaker label on the {confirm.usages} dialogue line
                {confirm.usages === 1 ? "" : "s"} that currently use
                “{confirm.from}”.
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                Updating scripts rewrites the matching lines right away; Ctrl+Z
                restores each affected file.
              </p>
            </>
          }
          confirmLabel={`Rename in cast + ${confirm.usages} line${
            confirm.usages === 1 ? "" : "s"
          }`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onCastRename(confirm.id, confirm.to, true);
            setConfirm(null);
          }}
          secondaryLabel="Cast entry only"
          onSecondary={() => {
            onCastRename(confirm.id, confirm.to, false);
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
                  : rowActionSheet.kind === "map"
                    ? `Actions for story map ${rowActionSheet.title}`
                    : `Actions for ${rowActionSheet.name}`
          }
          testId="mss-row-action-sheet"
          onClose={() => setRowActionSheet(null)}
        >
          <div className="flex flex-col gap-2 p-4 text-sm">
            <div className="truncate pb-1 text-xs font-semibold" style={{ color: "var(--mss-ink-muted)" }}>
              {rowActionSheet.kind === "file"
                ? rowActionSheet.file.fileName
                : rowActionSheet.kind === "folder"
                  ? rowActionSheet.folder.name
                  : rowActionSheet.kind === "question"
                    ? rowActionSheet.questionName
                    : rowActionSheet.kind === "map"
                      ? rowActionSheet.title
                      : rowActionSheet.name}
            </div>
            {rowActionSheet.kind !== "map" && (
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
                  } else if (target.kind === "cast") {
                    setCastRenamingId(target.id);
                    setCastRenameValue(target.name);
                    setCastError(null);
                  }
                }}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border px-3.5 py-2 text-left font-medium"
                style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
              >
                ✎ Rename
              </button>
            )}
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
                } else if (target.kind === "map") {
                  setConfirm({
                    kind: "map",
                    path: target.path,
                    title: target.title,
                    nodes: target.nodes,
                  });
                } else {
                  setConfirm({
                    kind: "cast",
                    id: target.id,
                    name: target.name,
                    usages: target.usages,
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
    </aside>
    </>
  );
}
