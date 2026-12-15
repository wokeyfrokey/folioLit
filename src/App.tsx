import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  deleteCustomFolder,
  moveFileToFolder,
  renameCustomFolder,
} from "@core/ast/folder-model";
import type {
  NarrativeProjectAST,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import type { RepositorySession } from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import { ThemeProvider } from "./studio/theme/ThemeProvider";
import { ConnectRepoModal } from "./studio/onboarding/ConnectRepoModal";
import { TopBar } from "./studio/topbar/TopBar";
import { FolderSidebar } from "./studio/sidebar/FolderSidebar";
import { WhiteboardCanvas } from "./studio/whiteboard/WhiteboardCanvas";
import { ScriptSheetDrawer } from "./studio/screenplay/ScriptSheetDrawer";
import { useBeatMutations, type MutationRecordOptions } from "./studio/whiteboard/useBeatMutations";
import { useScriptHistory } from "./studio/hooks/useScriptHistory";
import { buildConditionHints } from "@core/reflection/condition-hints";
import {
  applyPublishedBaseline,
  collectDraftTexts,
  countEditedFiles,
} from "./studio/topbar/publish-baseline";
import { DebugDiffWorkspace } from "./studio/debug/DebugDiffWorkspace";
import { SimulatorDrawer } from "./studio/simulator/SimulatorDrawer";
import { PublishModal } from "./studio/topbar/PublishModal";

/** Folder slug a file currently lives in (needed when re-parsing on revert). */
function fileFolderSlug(
  project: NarrativeProjectAST,
  file: ScriptFileAST
): string {
  const folder = project.folders.find((entry) => entry.id === file.folderId);
  return folder && !folder.isDefault ? folder.slug : "";
}

export function App() {
  const [project, setProject] = useState<NarrativeProjectAST | null>(null);
  const [schema, setSchema] = useState<ProjectSchema | null>(null);
  const [isSandbox, setIsSandbox] = useState(false);
  const [session, setSession] = useState<RepositorySession | null>(null);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [sheetSectionTitle, setSheetSectionTitle] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [branchProtected, setBranchProtected] = useState(false);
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

  /** Clicking a `=> section` portal pill opens that section's script sheet. */
  const handleJumpPortal = useCallback(
    (targetRaw: string) => {
      const title = targetRaw.split("/").pop()?.replace(/^~\s*/, "").trim();
      if (title) handleOpenScriptSheet(title);
    },
    [handleOpenScriptSheet]
  );

  /**
   * The single project-state gatekeeper. Every beat edit from the whiteboard or
   * the script sheet arrives here as a pure file updater. The updater is run
   * eagerly against the render-stamped live file so the history layer can
   * snapshot the pre-edit AST (and skip no-op edits entirely), while
   * `setProject((prev) => ...)` keeps React from ever applying a stale project.
   * An unchanged file keeps React from re-rendering the canvas at all, and the
   * new AST immediately re-emits the local `.dialogue` draft (Split / Diff /
   * Script Sheet) without any GitHub write.
   */
  const liveFileRef = useRef<ScriptFileAST | null>(null);
  const {
    record: recordHistory,
    undo: undoStep,
    redo: redoStep,
    clear: clearFileHistory,
    clearAll: clearAllHistory,
    canUndo,
    canRedo,
  } = useScriptHistory(activeFileId);

  const mutateActiveFile = useCallback(
    (
      updater: (file: ScriptFileAST) => ScriptFileAST,
      record?: MutationRecordOptions
    ) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) return;
      const next = updater(before);
      if (next === before) return;
      recordHistory(activeFileId, before, record);
      setProject((prev) => {
        if (!prev || !prev.files[activeFileId]) return prev;
        return { ...prev, files: { ...prev.files, [activeFileId]: next } };
      });
    },
    // recordHistory's identity is stable; only file switches reshape the gate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeFileId, recordHistory]
  );

  /** One memoized action object replaces the old wall of handle* callbacks. */
  const beatActions = useBeatMutations(mutateActiveFile, schema);
  /** Combobox sources for the inline speaker + expression editors. */
  const knownSpeakers = useMemo(
    () => (schema ? schema.characters.map((c) => c.speaker) : []),
    [schema]
  );
  const knownExpressions = useMemo(() => {
    if (!schema) return [];
    return [...new Set(schema.characters.flatMap((c) => c.allowedExpressions))];
  }, [schema]);

  const conditionHints = useMemo(
    () => buildConditionHints(schema),
    [schema]
  );

  const activeFile =
    project && activeFileId ? (project.files[activeFileId] ?? null) : null;
  // Render-stamp: every user event runs after commit, so the gatekeeper and
  // undo/redo handlers always see the freshest AST through this ref.
  liveFileRef.current = activeFile;

  const handleUndo = useCallback(() => {
    const current = liveFileRef.current;
    if (!activeFileId || !current) return;
    const restored = undoStep(activeFileId, current);
    if (!restored) return;
    setProject((prev) => {
      if (!prev || !prev.files[activeFileId]) return prev;
      return { ...prev, files: { ...prev.files, [activeFileId]: restored } };
    });
  }, [activeFileId, undoStep]);

  const handleRedo = useCallback(() => {
    const current = liveFileRef.current;
    if (!activeFileId || !current) return;
    const reapplied = redoStep(activeFileId, current);
    if (!reapplied) return;
    setProject((prev) => {
      if (!prev || !prev.files[activeFileId]) return prev;
      return { ...prev, files: { ...prev.files, [activeFileId]: reapplied } };
    });
  }, [activeFileId, redoStep]);

  /**
   * Global undo chords. The inline editors are React-controlled and bound to
   * the CST, so native browser undo (which only knows the textarea's own
   * buffer) is intercepted everywhere — including inside inputs — and replaced
   * by the coalesced AST history. Registered on the CAPTURE phase because the
   * inline editors' `isolateKey` stops keydown propagation before it ever
   * reaches a bubble listener. Suppressed while a modal owns the screen:
   * ConnectRepoModal is exactly the `!project` state, PublishModal is tracked.
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !project || publishOpen) return;
      const key = e.key.toLowerCase();
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = (key === "z" && e.shiftKey) || key === "y";
      if (!isUndo && !isRedo) return;
      e.preventDefault();
      if (isUndo) handleUndo();
      else handleRedo();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [project, publishOpen, handleUndo, handleRedo]);

  /**
   * Live local drafts: every visual edit re-emits the `.dialogue` view here, so
   * Split mode and the `.dialogue` drawer always show the newest uncommitted
   * text without touching GitHub.
   */
  const draftTexts = useMemo(() => {
    if (!project) return {};
    return collectDraftTexts(project, driverRegistry.getActiveDialect());
  }, [project]);
  const editedCount = useMemo(() => {
    if (!project) return 0;
    return countEditedFiles(project, driverRegistry.getActiveDialect());
  }, [project]);
  const diagnostics = useMemo(() => {
    if (!project || !schema) return [];
    return driverRegistry.getActiveDialect().lintWorkspace(project, schema);
  }, [project, schema]);

  return (
    <ThemeProvider>
      <div
        className="flex h-[100dvh] w-screen flex-col overflow-hidden"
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
              setBranchProtected(payload.branchProtected);
              setSession(payload.session ?? null);
              if (!payload.isSandbox) {
                const params = new URLSearchParams(window.location.search);
                params.set("repo", payload.project.repoSlug);
                params.set("branch", payload.project.branch);
                params.set("dir", payload.project.targetDialogueDir);
                window.history.replaceState(
                  null,
                  "",
                  `${window.location.pathname}?${params.toString()}`
                );
              }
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
                editedCount={editedCount}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onToggleSidebar={() => setSidebarOpen((p) => !p)}
                onRefreshApi={() => {
                  void (async () => {
                    const dialect = driverRegistry.getActiveDialect();
                    const repoFiles = new Map<string, string>();
                    for (const [path, content] of Object.entries(
                      project.metadataFiles ?? {}
                    )) {
                      repoFiles.set(path, content);
                    }
                    for (const f of Object.values(project.files)) {
                      repoFiles.set(f.repoPath, draftTexts[f.fileId] ?? "");
                    }
                    const apiContract = await dialect.reflectApi(repoFiles, schema);
                    setSchema((prev) => (prev ? { ...prev, apiContract } : prev));
                  })();
                }}
                onPublishClick={() => setPublishOpen(true)}
                onDisconnect={() => {
                  setProject(null);
                  setSchema(null);
                  setSession(null);
                  setActiveFileId(null);
                  setSheetOpen(false);
                  setSimulatorOpen(false);
                  setPublishOpen(false);
                  clearAllHistory();
                }}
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
                  onMoveFile={(fileId, targetFolderId) =>
                    setProject((p) =>
                      p ? moveFileToFolder(p, fileId, targetFolderId) : p
                    )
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
                      // Tab-indented body: this dialect scopes beats to a `~ title`
                      // by indentation, so unindented lines would land in the file
                      // preamble and the canvas would spawn a header with nothing
                      // under it.
                      rawText: "~ start\n\tNarrator: New scene.\n\t=> END\n",
                      baselineText: "",
                    });
                    setProject({
                      ...project,
                      files: { ...project.files, [fileId]: newFile },
                    });
                    setActiveFileId(fileId);
                  }}
                />

                {(viewMode === "diagram" || viewMode === "split") && (
                  <WhiteboardCanvas
                    activeFile={activeFile}
                    reflectedFunctions={schema.apiContract?.functions ?? []}
                    stateSingletons={schema.apiContract?.singletons ?? []}
                    beatActions={beatActions}
                    conditionHints={conditionHints}
                    knownSpeakers={knownSpeakers}
                    knownExpressions={knownExpressions}
                    onOpenScriptSheet={handleOpenScriptSheet}
                    onJumpPortal={handleJumpPortal}
                    onTestStoryLogic={() => setSimulatorOpen((p) => !p)}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                    canUndo={canUndo}
                    canRedo={canRedo}
                  />
                )}

                {(viewMode === "debug" || viewMode === "split") && (
                  <DebugDiffWorkspace
                    file={activeFile}
                    baseRawText={activeFile?.baselineText ?? draftTexts[activeFile?.fileId ?? ""] ?? ""}
                    compiledRawText={
                      activeFile ? draftTexts[activeFile.fileId] ?? "" : ""
                    }
                    diagnostics={diagnostics}
                    onJumpToLine={() => setViewMode("diagram")}
                    onRevertFile={(fileId) => {
                      // Reverting rewrites the file outside the gatekeeper, so
                      // the old snapshots no longer describe the edit chain.
                      clearFileHistory(fileId);
                      setProject((prev) => {
                        if (!prev) return prev;
                        const target = prev.files[fileId];
                        if (!target || target.baselineText === undefined) {
                          return prev;
                        }
                        const rebased = driverRegistry
                          .getActiveDialect()
                          .parseFile({
                            fileId,
                            folderId: target.folderId || DEFAULT_FOLDER_ID,
                            folderSlug: fileFolderSlug(prev, target),
                            fileName: target.fileName,
                            repoPath: target.repoPath,
                            baseBlobSha: target.baseBlobSha,
                            rawText: target.baselineText,
                          });
                        return {
                          ...prev,
                          files: {
                            ...prev.files,
                            [fileId]: { ...rebased, baselineText: target.baselineText },
                          },
                        };
                       });
                    }}
                  />
                )}

                <SimulatorDrawer
                  isOpen={simulatorOpen}
                  file={activeFile}
                  apiContract={schema.apiContract}
                  onClose={() => setSimulatorOpen(false)}
                />

                <ScriptSheetDrawer
                  isOpen={sheetOpen}
                  file={activeFile}
                  sectionTitle={sheetSectionTitle}
                  schema={schema}
                  onClose={() => setSheetOpen(false)}
                  onUpdateLineText={beatActions.updateLineText}
                  onInsertSlashBeat={beatActions.insertSlashBeat}
                  onRevertBeat={beatActions.revertBeat}
                />
              </div>

              <PublishModal
                isOpen={publishOpen}
                project={project}
                schema={schema}
                isSandbox={isSandbox}
                branchProtected={branchProtected}
                session={session}
                onClose={() => setPublishOpen(false)}
                onPublished={(result) => {
                  // The published AST is the new baseline; old undo steps would
                  // resurrect already-committed drafts against it.
                  clearAllHistory();
                  setProject((prev) => {
                    if (!prev) return prev;
                    return applyPublishedBaseline(
                      prev,
                      driverRegistry.getActiveDialect(),
                      result
                    );
                  });
                }}
                onMergeCompleted={(result) =>
                  setProject((prev) => {
                    // Only advance the recorded base when the merge landed on the
                    // branch the studio is actually tracking.
                    if (!prev || result.baseBranch !== prev.branch) return prev;
                    if (!result.mergeCommitSha) return prev;
                    return { ...prev, baseCommitSha: result.mergeCommitSha };
                  })
                }
              />
            </>
          )}
      </div>
    </ThemeProvider>
  );
}

export default App;
