import { useCallback, useEffect, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  deleteCustomFolder,
  moveFileToFolder,
  renameCustomFolder,
} from "@core/ast/folder-model";
import type { BeatNode, NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedFunction } from "@core/ast/schema-contract";
import { driverRegistry } from "@core/registry/driver-registry";
import { ThemeProvider } from "./studio/theme/ThemeProvider";
import { ConnectRepoModal } from "./studio/onboarding/ConnectRepoModal";
import { TopBar } from "./studio/topbar/TopBar";
import { FolderSidebar } from "./studio/sidebar/FolderSidebar";
import { WhiteboardCanvas } from "./studio/whiteboard/WhiteboardCanvas";
import { ScriptSheetDrawer } from "./studio/screenplay/ScriptSheetDrawer";
import type { QuickInsertKind } from "./studio/whiteboard/nodes/CustomNodes";
import { DebugDiffWorkspace } from "./studio/debug/DebugDiffWorkspace";
import { SimulatorDrawer } from "./studio/simulator/SimulatorDrawer";
import { PublishModal } from "./studio/topbar/PublishModal";

export function App() {
  const [project, setProject] = useState<NarrativeProjectAST | null>(null);
  const [schema, setSchema] = useState<ProjectSchema | null>(null);
  const [isSandbox, setIsSandbox] = useState(false);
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

  const handleQuickInsert = useCallback(
    (sourceNodeId: string, kind: QuickInsertKind) => {
      if (!project || !activeFileId || !schema) return;
      const file = project.files[activeFileId];
      if (!file) return;

      const speakers = schema.characters.map((c) => c.speaker);
      const firstVar = schema.apiContract?.variables[0];
      const firstFn = schema.apiContract?.functions[0];

      const makeSpan = (rawText: string) => ({
        startLine: 0,
        endLine: 0,
        rawText,
        dirty: true,
        indentUnit: "\t" as const,
        lineEnding: "LF" as const,
      });

      const updatedSections = file.sections.map((sec) => {
        const idx = sec.body.findIndex((b) => b.uid === sourceNodeId);
        if (idx === -1) return sec;

        const prevBeat = sec.body[idx];
        const prevSpeaker =
          prevBeat?.kind === "dialogue_line" ? prevBeat.speaker : undefined;
        const nextSpeaker =
          speakers.find((s) => s !== prevSpeaker) ?? prevSpeaker ?? "Narrator";

        const uid = `${sec.uid}::${kind}::${Date.now()}`;
        let newBeat: BeatNode;

        if (kind === "dialogue_line") {
          newBeat = {
            uid,
            kind: "dialogue_line",
            speaker: nextSpeaker,
            text: "New line...",
            continuationLines: [],
            tags: [],
            span: makeSpan(`${nextSpeaker}: New line...`),
          };
        } else if (kind === "choice_hub") {
          newBeat = {
            uid,
            kind: "choice_hub",
            options: [
              {
                uid: `${uid}::opt0`,
                text: "Option 1",
                tags: [],
                guardExpr: "",
                inlineJumpTarget: null,
                body: [],
                span: makeSpan("- Option 1"),
              },
              {
                uid: `${uid}::opt1`,
                text: "Option 2",
                tags: [],
                guardExpr: "",
                inlineJumpTarget: null,
                body: [],
                span: makeSpan("- Option 2"),
              },
            ],
            span: makeSpan("- Option 1\n- Option 2"),
          };
        } else if (kind === "condition") {
          const expr = firstVar
            ? `${firstVar.singleton}.${firstVar.name} >= 1`
            : "true";
          newBeat = {
            uid,
            kind: "condition",
            mode: "conditional",
            branches: [
              {
                branchKind: "if",
                conditionExpr: expr,
                body: [],
                span: makeSpan(`if ${expr}`),
              },
              {
                branchKind: "else",
                conditionExpr: "",
                body: [],
                span: makeSpan("else"),
              },
            ],
            span: makeSpan(`if ${expr}\n\tNarrator: ...\nelse\n\tNarrator: ...`),
          };
        } else if (kind === "function_call") {
          const args = firstFn
            ? firstFn.params.map(
                (p) => p.defaultValue ?? (p.type === "String" ? '""' : "0")
              )
            : [];
          const callee = firstFn
            ? `${firstFn.singleton}.${firstFn.name}`
            : "do_action";
          const rawExpression = `${callee}(${args.join(", ")})`;
          newBeat = {
            uid,
            kind: "function_call",
            callee,
            args,
            rawExpression,
            isSetMutation: true,
            span: makeSpan(`do ${rawExpression}`),
          };
        } else {
          newBeat = {
            uid,
            kind: "end_terminal",
            hardStop: false,
            span: makeSpan("=> END"),
          };
        }

        const nextBody = [...sec.body];
        nextBody.splice(idx + 1, 0, newBeat);
        return { ...sec, body: nextBody };
      });

      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: { ...file, sections: updatedSections },
        },
      });
    },
    [project, activeFileId, schema]
  );

  const handleSpliceFunction = useCallback(
    (sourceNodeId: string, fn: ReflectedFunction) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;

      const args = fn.params.map(
        (p) => p.defaultValue ?? (p.type === "String" ? '""' : "0")
      );
      const callee = `${fn.singleton}.${fn.name}`;
      const callExpr = `${callee}(${args.join(", ")})`;

      const updatedSections = file.sections.map((sec) => {
        const idx = sec.body.findIndex((b) => b.uid === sourceNodeId);
        const insertIdx = idx === -1 ? 0 : idx + 1;
        if (idx === -1 && `title_${sec.uid}` !== sourceNodeId) {
          return sec;
        }
        const newBeat: BeatNode = {
          uid: `${sec.uid}::fn::${Date.now()}`,
          kind: "function_call",
          callee,
          args,
          rawExpression: callExpr,
          isSetMutation: true,
          span: {
            startLine: 0,
            endLine: 0,
            rawText: `do ${callExpr}`,
            dirty: true,
            indentUnit: "\t",
            lineEnding: "LF",
          },
        };
        const nextBody = [...sec.body];
        nextBody.splice(insertIdx, 0, newBeat);
        return { ...sec, body: nextBody };
      });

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

  const handleInsertSlashBeat = useCallback(
    (sectionTitle: string, cmd: "/line" | "/choice" | "/if" | "/effect" | "/jump") => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      const sec = file.sections.find((s) => s.title === sectionTitle);
      const lastBeat = sec?.body[sec.body.length - 1];
      if (!lastBeat) return;

      const map: Record<typeof cmd, QuickInsertKind> = {
        "/line": "dialogue_line",
        "/choice": "choice_hub",
        "/if": "condition",
        "/effect": "function_call",
        "/jump": "portal_jump",
      };
      handleQuickInsert(lastBeat.uid, map[cmd]);
    },
    [project, activeFileId, handleQuickInsert]
  );

  const handleRevertBeat = useCallback(
    (beatUid: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      const updatedSections = file.sections.map((sec) => ({
        ...sec,
        body: sec.body.map((b) =>
          b.uid === beatUid
            ? {
                ...b,
                span: { ...b.span, dirty: false },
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
                editedCount={0}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                onToggleSidebar={() => setSidebarOpen((p) => !p)}
                onRefreshApi={() => {
                  void (async () => {
                    const dialect = driverRegistry.getActiveDialect();
                    const repoFiles = new Map<string, string>();
                    for (const f of Object.values(project.files)) {
                      repoFiles.set(
                        f.repoPath,
                        dialect.emitNonDestructiveFile(f, project)
                      );
                    }
                    const apiContract = await dialect.reflectApi(repoFiles, schema);
                    setSchema((prev) => (prev ? { ...prev, apiContract } : prev));
                  })();
                }}
                onPublishClick={() => setPublishOpen(true)}
                onDisconnect={() => {
                  setProject(null);
                  setSchema(null);
                  setActiveFileId(null);
                  setSheetOpen(false);
                  setSimulatorOpen(false);
                  setPublishOpen(false);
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
                      rawText: "~ start\nNarrator: New scene.\n=> END\n",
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
                    onOpenScriptSheet={handleOpenScriptSheet}
                    onQuickInsert={handleQuickInsert}
                    onSpliceFunction={handleSpliceFunction}
                    onTestStoryLogic={() => setSimulatorOpen((p) => !p)}
                  />
                )}

                {(viewMode === "debug" || viewMode === "split") && (
                  <DebugDiffWorkspace
                    file={activeFile}
                    baseRawText={
                      activeFile
                        ? driverRegistry.getActiveDialect().emitNonDestructiveFile(activeFile, project)
                        : ""
                    }
                    compiledRawText={
                      activeFile
                        ? driverRegistry.getActiveDialect().emitNonDestructiveFile(activeFile, project)
                        : ""
                    }
                    diagnostics={driverRegistry.getActiveDialect().lintWorkspace(project, schema)}
                    onJumpToLine={() => setViewMode("diagram")}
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
                  onUpdateLineText={handleUpdateLineText}
                  onInsertSlashBeat={handleInsertSlashBeat}
                  onRevertBeat={handleRevertBeat}
                />
              </div>

              <PublishModal
                isOpen={publishOpen}
                project={project}
                schema={schema}
                isSandbox={isSandbox}
                branchProtected={branchProtected}
                onClose={() => setPublishOpen(false)}
              />
            </>
          )}
        </div>
      </ReactFlowProvider>
    </ThemeProvider>
  );
}

export default App;
