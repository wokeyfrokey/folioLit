import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_FOLDER_ID,
  DIALOGUE_EXTENSION,
  folderDeleteImpact,
  validateScriptFileName,
  type ScriptFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import { SidebarConfirmDialog } from "./SidebarConfirmDialog";

export interface FolderSidebarProps {
  isOpen: boolean;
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
}

type ConfirmState =
  | { kind: "file"; fileId: string; fileName: string }
  | { kind: "folder"; folderId: string; folderName: string; fileCount: number }
  | null;

export function FolderSidebar({
  isOpen,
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
}: FolderSidebarProps) {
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

  if (!isOpen) {
    return null;
  }

  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 flex h-full w-[240px] shrink-0 flex-col border-r shadow-xl md:static md:z-auto md:shadow-none"
      style={{
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
      }}
    >
      <div className="border-b p-2.5" style={{ borderColor: "var(--mss-border)" }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter scripts (Cmd/Ctrl + K)..."
          className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          style={{
            background: "var(--mss-canvas-bg)",
            borderColor: "var(--mss-border)",
          }}
        />
        <div className="mt-1.5 flex items-center gap-1.5">
          <button
            type="button"
            data-testid="mss-new-file-btn"
            onClick={() => {
              setCreating("file");
              setCreateValue("");
              setCreateError(null);
            }}
            className="flex-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
            style={{ borderColor: "var(--mss-border)" }}
          >
            ＋ New File
          </button>
          <button
            type="button"
            data-testid="mss-new-folder-btn"
            onClick={() => {
              setCreating("folder");
              setCreateValue("");
              setCreateError(null);
            }}
            className="flex-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-opacity hover:opacity-75"
            style={{ borderColor: "var(--mss-border)" }}
          >
            ＋ New Folder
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
              className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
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

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {folders.map((folder) => {
          const folderFiles = filteredFiles.filter((f) => f.folderId === folder.id);
          const isDefault = folder.id === DEFAULT_FOLDER_ID || folder.isDefault;

          return (
            <div
              key={folder.id}
              className="space-y-1"
              data-testid="mss-folder-row"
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
                <span className="truncate">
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
                            className="w-full rounded border px-1.5 py-0.5 text-xs outline-none"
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
                              e.dataTransfer.setData(
                                "application/mss-file-id",
                                file.fileId
                              );
                            }}
                            onClick={() => onSelectFile(file.fileId)}
                            className="flex min-w-0 items-center gap-1 rounded-md px-2 py-1 text-left"
                            style={
                              isActive
                                ? { fontWeight: 600, color: "inherit" }
                                : { color: "inherit" }
                            }
                          >
                            <span className="truncate">{file.fileName}</span>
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
                          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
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
                                })
                              }
                              className="rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                            >
                              🗑
                            </button>
                          </div>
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

      <div
        className="border-t p-2 space-y-1.5"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              const name = `WEEK ${folders.length} DIALOGUE`;
              onCreateFolder(name);
            }}
            className="flex-1 rounded-lg border px-2 py-1 text-xs font-medium"
            style={{ borderColor: "var(--mss-border)" }}
          >
            + Folder
          </button>
          <button
            type="button"
            onClick={() =>
              onCreateFile(
                DEFAULT_FOLDER_ID,
                `Script_${Object.keys(files).length + 1}.dialogue`
              )
            }
            className="flex-1 rounded-lg border px-2 py-1 text-xs font-medium"
            style={{ borderColor: "var(--mss-border)" }}
          >
            + Script
          </button>
        </div>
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

      {confirm?.kind === "file" && (
        <SidebarConfirmDialog
          title={`Delete "${confirm.fileName}"?`}
          body={
            <>
              <p>
                This removes the script from your workspace. All beats, sections
                and links inside it go with it.
              </p>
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
    </aside>
  );
}
