import { useCallback, useEffect, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  deleteCustomFolder,
  renameCustomFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import { driverRegistry } from "@core/registry/driver-registry";
import { ThemeProvider } from "./studio/theme/ThemeProvider";
import { ConnectRepoModal } from "./studio/onboarding/ConnectRepoModal";
import { TopBar } from "./studio/topbar/TopBar";
import { FolderSidebar } from "./studio/sidebar/FolderSidebar";
import { WhiteboardCanvas } from "./studio/whiteboard/WhiteboardCanvas";
import { ScriptSheetDrawer } from "./studio/screenplay/ScriptSheetDrawer";

export function App() {
  const [project, setProject] = useState<NarrativeProjectAST | null>(null);
  const [schema, setSchema] = useState<ProjectSchema | null>(null);
  const [isSandbox, setIsSandbox] = useState(false);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sheetSectionTitle, setSheetSectionTitle] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"diagram" | "debug" | "split">("diagram");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOpenScriptSheet = useCallback((title: string) => {
    setSheetSectionTitle(title);
    setSheetOpen(true);
    if (typeof window !== "undefined" && window.innerWidth < 1440) {
      setSidebarOpen(false);
    }
  }, []);

  const handleUpdateLineText = useCallback(
    (beatUid: string, newText: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;

      const updatedSections = file.sections.map((sec) => ({
        ...sec,
        body: sec.body.map((b) =>
          b.uid === beatUid && b.kind === "dialogue_line"
            ? {
                ...b,
                text: newText,
                span: { ...b.span, dirty: true },
              }
            : b
        ),
      }));

      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: { ...file, sections: updatedSections },
        },
      });
    },
    [project, activeFileId]
  );

  const activeFile =
    project && activeFileId ? (project.files[activeFileId] ?? null) : null;

  return (
    <ThemeProvider>
      <ReactFlowProvider>
        <div
          className="flex h-screen w-screen flex-col overflow-hidden"
          style={{
            background: "var(--mss-canvas-bg)",
            color: "var(--mss-ink)",
          }}
        >
          <ConnectRepoModal
            isOpen={!project}
            onConnected={(payload) => {
              setProject(payload.project);
              setSchema(payload.schema);
              setIsSandbox(payload.isSandbox);
              const firstId = Object.keys(payload.project.files)[0] ?? null;
              setActiveFileId(firstId);
            }}
          />

          {project && schema && (
            <>
              <TopBar
                repoSlug={project.repoSlug}
                branch={project.branch}
                isSandbox={isSandbox}
                editedCount={0}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                onToggleSidebar={() => setSidebarOpen((p) => !p)}
                onRefreshApi={() => undefined}
                onPublishClick={() => undefined}
              />

              <div className="flex min-h-0 flex-1 overflow-hidden">
                <FolderSidebar
                  isOpen={sidebarOpen}
                  folders={project.folders}
                  files={project.files}
                  activeFileId={activeFileId}
                  schema={schema}
                  onSelectFile={setActiveFileId}
                  onCreateFolder={(name) =>
                    setProject((p) => (p ? createCustomFolder(p, name) : p))
                  }
                  onRenameFolder={(id, name) =>
                    setProject((p) => (p ? renameCustomFolder(p, id, name) : p))
                  }
                  onDeleteFolder={(id, mode) =>
                    setProject((p) => (p ? deleteCustomFolder(p, id, mode) : p))
                  }
                  onCreateFile={(folderId, fileName) => {
                    const dialect = driverRegistry.getActiveDialect();
                    const fileId = `file_${Date.now()}`;
                    const folder = project.folders.find((f) => f.id === folderId);
                    const folderSlug =
                      folder && !folder.isDefault ? folder.slug : "";
                    const repoPath = folderSlug
                      ? `${project.targetDialogueDir}/${folderSlug}/${fileName}`
                      : `${project.targetDialogueDir}/${fileName}`;
                    const newFile = dialect.parseFile({
                      fileId,
                      folderId: folder?.id ?? DEFAULT_FOLDER_ID,
                      folderSlug,
                      fileName,
                      repoPath,
                      baseBlobSha: null,
                      rawText: "~ start\nNarrator: New scene.\n=> END\n",
                    });
                    setProject({
                      ...project,
                      files: { ...project.files, [fileId]: newFile },
                    });
                    setActiveFileId(fileId);
                  }}
                />

                <WhiteboardCanvas
                  activeFile={activeFile}
                  reflectedFunctions={schema.apiContract?.functions ?? []}
                  onOpenScriptSheet={handleOpenScriptSheet}
                  onQuickInsert={() => undefined}
                  onTestStoryLogic={() => setViewMode("debug")}
                />

                <ScriptSheetDrawer
                  isOpen={sheetOpen}
                  file={activeFile}
                  sectionTitle={sheetSectionTitle}
                  schema={schema}
                  onClose={() => setSheetOpen(false)}
                  onUpdateLineText={handleUpdateLineText}
                />
              </div>
            </>
          )}
        </div>
      </ReactFlowProvider>
    </ThemeProvider>
  );
}

export default App;
