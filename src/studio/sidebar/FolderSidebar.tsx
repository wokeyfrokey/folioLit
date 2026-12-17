import { useMemo, useState } from "react";
import { DEFAULT_FOLDER_ID, type ScriptFolder } from "@core/ast/folder-model";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";

export interface FolderSidebarProps {
  isOpen: boolean;
  folders: readonly ScriptFolder[];
  files: Record<string, ScriptFileAST>;
  activeFileId: string | null;
  schema: ProjectSchema;
  onSelectFile: (fileId: string) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, newName: string) => void;
  onDeleteFolder: (folderId: string, mode: "move-to-default" | "delete-files") => void;
  onCreateFile: (folderId: string, fileName: string) => void;
  onMoveFile?: (fileId: string, targetFolderId: string) => void;
}

export function FolderSidebar({
  isOpen,
  folders,
  files,
  activeFileId,
  schema,
  onSelectFile,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCreateFile,
  onMoveFile,
}: FolderSidebarProps) {
  const [search, setSearch] = useState("");
  const [showApiModal, setShowApiModal] = useState(false);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(files).filter((f) =>
      q ? f.fileName.toLowerCase().includes(q) : true
    );
  }, [files, search]);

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
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {folders.map((folder) => {
          const folderFiles = filteredFiles.filter((f) => f.folderId === folder.id);
          const isDefault = folder.id === DEFAULT_FOLDER_ID || folder.isDefault;

          return (
            <div
              key={folder.id}
              className="space-y-1"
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
              <div className="flex items-center justify-between px-1.5 py-1 text-xs font-semibold">
                <span className="truncate">
                  {isDefault ? "📁 Default" : `📂 ${folder.name}`}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="New .dialogue File"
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
                        title="Delete Folder (Move files to Default)"
                        onClick={() => onDeleteFolder(folder.id, "move-to-default")}
                        className="rounded px-1 text-[10px] text-rose-500 hover:opacity-75"
                      >
                        ✕
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="space-y-0.5 pl-2">
                {folderFiles.map((file) => {
                  const isActive = file.fileId === activeFileId;
                  return (
                    <button
                      key={file.fileId}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("application/mss-file-id", file.fileId);
                      }}
                      onClick={() => onSelectFile(file.fileId)}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs"
                      style={
                        isActive
                          ? {
                              background: "var(--mss-pill-portal-bg)",
                              color: "var(--mss-pill-portal-ink)",
                              fontWeight: 600,
                            }
                          : { color: "var(--mss-ink)" }
                      }
                    >
                      <span className="truncate">{file.fileName}</span>
                    </button>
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
    </aside>
  );
}
