import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  deleteCustomFolder,
  moveFileToFolder,
  renameCustomFolder,
} from "@core/ast/folder-model";
import type {
  BeatNode,
  NarrativeProjectAST,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedFunction } from "@core/ast/schema-contract";
import type { RepositorySession } from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import { ThemeProvider } from "./studio/theme/ThemeProvider";
import { ConnectRepoModal } from "./studio/onboarding/ConnectRepoModal";
import { TopBar } from "./studio/topbar/TopBar";
import { FolderSidebar } from "./studio/sidebar/FolderSidebar";
import { WhiteboardCanvas } from "./studio/whiteboard/WhiteboardCanvas";
import { ScriptSheetDrawer } from "./studio/screenplay/ScriptSheetDrawer";
import type { QuickInsertKind } from "./studio/whiteboard/nodes/CustomNodes";
import {
  addBeatTag,
  appendChoiceOption,
  appendConditionBranch,
  editChoiceOptionText,
  editCommentText,
  editDialogueBeat,
  editPortalTarget,
  findBeatInFile,
  insertBeatAfter,
  removeBeatTag,
  removeConditionBranch,
  revertBeat,
  setBeatExpression,
  updateBeatText,
  updateBranchCondition,
  updateFunctionCall,
} from "./studio/whiteboard/beat-mutations";
import { buildConditionHints } from "@core/reflection/condition-hints";
import { parseCallExpression, splitTopLevelArgs } from "@core/reflection/typed-params";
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

  /** Counts existing beats of a kind (nested included) for deterministic uids. */
  const countBeatsOfKind = (file: ScriptFileAST, kind: string): number => {
    let total = 0;
    const walk = (nodes: readonly BeatNode[]): void => {
      for (const node of nodes) {
        if (node.kind === kind) total += 1;
        if (node.kind === "choice_hub") {
          for (const option of node.options) walk(option.body);
        } else if (node.kind === "condition") {
          for (const branch of node.branches) walk(branch.body);
        }
      }
    };
    walk(file.preamble);
    for (const section of file.sections) walk(section.body);
    return total;
  };

  const handleUpdateLineText = useCallback(
    (beatUid: string, newText: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;

      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: updateBeatText(file, beatUid, newText),
        },
      });
    },
    [project, activeFileId]
  );

  /**
   * Runs one pure beat mutation against the open file. Returning the same object
   * when nothing changed keeps React from re-rendering the whole canvas, and the
   * new AST immediately re-emits the local `.dialogue` draft (Split / Diff /
   * Script Sheet) without any GitHub write.
   */
  const patchActiveFile = useCallback(
    (mutate: (file: ScriptFileAST) => ScriptFileAST) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      const next = mutate(file);
      if (next === file) return;
      setProject({
        ...project,
        files: { ...project.files, [activeFileId]: next },
      });
    },
    [project, activeFileId]
  );

  const handleEditDialogue = useCallback(
    (beatUid: string, patch: { speaker?: string; text?: string }) =>
      patchActiveFile((file) => editDialogueBeat(file, beatUid, patch)),
    [patchActiveFile]
  );
  const handleEditExpression = useCallback(
    (beatUid: string, expression: string) =>
      patchActiveFile((file) => setBeatExpression(file, beatUid, expression)),
    [patchActiveFile]
  );
  const handleAddBeatTag = useCallback(
    (beatUid: string, key: string, value: string) =>
      patchActiveFile((file) => addBeatTag(file, beatUid, key, value)),
    [patchActiveFile]
  );
  const handleRemoveBeatTag = useCallback(
    (beatUid: string, tagKey: string) =>
      patchActiveFile((file) => removeBeatTag(file, beatUid, tagKey)),
    [patchActiveFile]
  );
  const handleEditChoiceOption = useCallback(
    (hubUid: string, optionUid: string, text: string) =>
      patchActiveFile((file) =>
        editChoiceOptionText(file, hubUid, optionUid, text)
      ),
    [patchActiveFile]
  );
  const handleEditPortalTarget = useCallback(
    (beatUid: string, targetRaw: string) =>
      patchActiveFile((file) => editPortalTarget(file, beatUid, targetRaw)),
    [patchActiveFile]
  );
  const handleEditComment = useCallback(
    (beatUid: string, text: string) =>
      patchActiveFile((file) => editCommentText(file, beatUid, text)),
    [patchActiveFile]
  );

  /** Combobox sources for the inline speaker + expression editors. */
  const knownSpeakers = useMemo(
    () => (schema ? schema.characters.map((c) => c.speaker) : []),
    [schema]
  );
  const knownExpressions = useMemo(() => {
    if (!schema) return [];
    return [...new Set(schema.characters.flatMap((c) => c.allowedExpressions))];
  }, [schema]);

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
        indentUnit: file.indentUnit,
        lineEnding: file.lineEnding,
      });

      const sourceBeat = findBeatInFile(file, sourceNodeId);
      const prevSpeaker =
        sourceBeat?.kind === "dialogue_line" ? sourceBeat.speaker : undefined;
      const nextSpeaker =
        speakers.find((s) => s !== prevSpeaker) ?? prevSpeaker ?? "Narrator";

      const uid = `${file.fileId}::${kind}::${countBeatsOfKind(file, kind)}`;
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
          options: [0, 1].map((index) => ({
            uid: `${uid}::option::${index}`,
            text: `Option ${index + 1}`,
            tags: [],
            guardExpr: "",
            inlineJumpTarget: null,
            body: [],
            span: makeSpan(`- Option ${index + 1}`),
          })),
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
      } else if (kind === "portal_jump") {
        const targetTitle =
          file.sections[1]?.title ?? file.sections[0]?.title ?? "start";
        newBeat = {
          uid,
          kind: "portal_jump",
          targetRaw: targetTitle,
          targetTitle,
          span: makeSpan(`=> ${targetTitle}`),
        };
      } else {
        newBeat = {
          uid,
          kind: "end_terminal",
          hardStop: false,
          span: makeSpan("=> END"),
        };
      }

      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: insertBeatAfter(file, sourceNodeId, newBeat),
        },
      });
    },
    [project, activeFileId, schema]
  );

  /** `+` on a choice row: appends a 3rd/4th option with its own `option-<n>` handle. */
  const handleAddChoiceOption = useCallback(
    (hubNodeId: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: appendChoiceOption(file, hubNodeId),
        },
      });
    },
    [project, activeFileId]
  );

  /** `+` on a condition gate: appends an `elif` branch with its own `branch-<n>` handle. */
  const handleAddConditionBranch = useCallback(
    (conditionNodeId: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: appendConditionBranch(file, conditionNodeId),
        },
      });
    },
    [project, activeFileId]
  );

  /** `+ Elif` / `+ Else` on a condition card. */
  const handleAddConditionBranchOfType = useCallback(
    (conditionNodeId: string, keyword: "elif" | "else") => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: appendConditionBranch(file, conditionNodeId, keyword),
        },
      });
    },
    [project, activeFileId]
  );

  /** `×` on a branch row: drops the branch and its body, renumbering handles. */
  const handleRemoveConditionBranch = useCallback(
    (conditionNodeId: string, branchIndex: number) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: removeConditionBranch(file, conditionNodeId, branchIndex),
        },
      });
    },
    [project, activeFileId]
  );

  /** Inline edit of a branch's GDScript condition expression. */
  const handleEditConditionBranch = useCallback(
    (conditionNodeId: string, branchIndex: number, expr: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: updateBranchCondition(
            file,
            conditionNodeId,
            branchIndex,
            expr
          ),
        },
      });
    },
    [project, activeFileId]
  );

  const conditionHints = useMemo(
    () => buildConditionHints(schema),
    [schema]
  );

  const handleSpliceFunction = useCallback(
    (
      sourceNodeId: string,
      fn: ReflectedFunction,
      callExpression?: string,
      position: "before" | "after" = "after"
    ) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;

      const callee = `${fn.singleton}.${fn.name}`;
      // The configurator supplies a fully-typed call; a bare drop falls back to
      // reflected defaults. Either way the argument list is split on top-level
      // commas only, so `"a, b"` and `[1, 2]` survive as single arguments.
      const callExpr = callExpression?.trim() || `${callee}()`;
      const inner = callExpr.slice(callExpr.indexOf("(") + 1, callExpr.lastIndexOf(")"));
      const args = inner.trim() === "" ? [] : splitTopLevelArgs(inner);

      const newBeat: BeatNode = {
        uid: `${file.fileId}::function_call::${countBeatsOfKind(file, "function_call")}`,
        kind: "function_call",
        callee,
        args,
        rawExpression: `do ${callee}(${args.join(", ")})`,
        isSetMutation: false,
        span: {
          startLine: 0,
          endLine: 0,
          rawText: `do ${callee}(${args.join(", ")})`,
          dirty: true,
          indentUnit: file.indentUnit,
          lineEnding: file.lineEnding,
        },
      };

      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: insertBeatAfter(file, sourceNodeId, newBeat, position),
        },
      });
    },
    [project, activeFileId]
  );

  /** Re-applies a configured call expression to an existing function beat. */
  const handleReplaceFunctionCall = useCallback(
    (beatUid: string, callExpression: string) => {
      if (!project || !activeFileId) return;
      const file = project.files[activeFileId];
      if (!file) return;
      const parsed = parseCallExpression(callExpression);
      if (!parsed) return;
      const callee = parsed.owner ? `${parsed.owner}.${parsed.name}` : parsed.name;
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: updateFunctionCall(file, beatUid, callee, parsed.args),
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
      setProject({
        ...project,
        files: {
          ...project.files,
          [activeFileId]: revertBeat(file, beatUid),
        },
      });
    },
    [project, activeFileId]
  );

  const activeFile =
    project && activeFileId ? (project.files[activeFileId] ?? null) : null;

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
                    onOpenScriptSheet={handleOpenScriptSheet}
                    onQuickInsert={handleQuickInsert}
                    onSpliceFunction={handleSpliceFunction}
                    onAddChoiceOption={handleAddChoiceOption}
                    onAddConditionBranch={handleAddConditionBranch}
                    onAddConditionBranchOfType={handleAddConditionBranchOfType}
                    onRemoveConditionBranch={handleRemoveConditionBranch}
                    onEditConditionBranch={handleEditConditionBranch}
                    conditionHints={conditionHints}
                    onReplaceFunction={handleReplaceFunctionCall}
                    onJumpPortal={handleJumpPortal}
                    onEditDialogue={handleEditDialogue}
                    onEditExpression={handleEditExpression}
                    onAddBeatTag={handleAddBeatTag}
                    onRemoveBeatTag={handleRemoveBeatTag}
                    onEditChoiceOption={handleEditChoiceOption}
                    onEditPortalTarget={handleEditPortalTarget}
                    onEditComment={handleEditComment}
                    knownSpeakers={knownSpeakers}
                    knownExpressions={knownExpressions}
                    onTestStoryLogic={() => setSimulatorOpen((p) => !p)}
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
                    onRevertFile={(fileId) =>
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
                      })
                    }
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
                session={session}
                onClose={() => setPublishOpen(false)}
                onPublished={(result) =>
                  setProject((prev) => {
                    if (!prev) return prev;
                    return applyPublishedBaseline(
                      prev,
                      driverRegistry.getActiveDialect(),
                      result
                    );
                  })
                }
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
