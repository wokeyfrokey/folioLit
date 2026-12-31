import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_FOLDER_ID,
  createDefaultFolder,
  createFolder,
  deleteCustomFolder,
  deleteScriptFile,
  duplicateFile,
  enforceDialogueExtension,
  ensureFolderPath,
  isLocallyCreatedScript,
  moveFileToFolder,
  moveFolder,
  renameCustomFolder,
  renameScriptFile,
  resolveScriptFileRepoPath,
  validateScriptFileName,
} from "@core/ast/folder-model";
import type { FolioNoteFile } from "@core/folionote";
import {
  addCharacter,
  countSpeakerUsage,
  emptyCharacterRegistry,
  normalizeCharacterName,
  parseCharacterRegistry,
  removeCharacter,
  renameCharacter,
  replaceSpeakerInFile,
  updateCharacter,
  type CharacterConstant,
} from "@core/characters";
import type {
  BeatNode,
  NarrativeProjectAST,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import {
  appendEndToSection,
  batchDeleteNodesSafely,
  batchDetachNodesSafely,
  cloneNodesForStaging,
  detachNodeSafely,
  insertBeatsAtAnchor,
} from "@core/beat-mutations";
import type { LintDiagnostic, ProjectSchema } from "@core/ast/schema-contract";
import type {
  BranchInfo,
  RepositorySession,
} from "@core/ports/repository-driver.port";
import { isAuthExpiredError } from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import { mergeProjectThreeWay } from "@core/merge/three-way-cst-merge";
import {
  requestCookieLogout,
  setCookieSessionActive,
} from "@drivers/repositories/github-octokit/session";
import { isStagedNodeId, type StagedNode } from "./studio/types/staged-nodes";
import { ThemeProvider } from "./studio/theme/ThemeProvider";
import { ConnectRepoModal } from "./studio/onboarding/ConnectRepoModal";
import { TopBar } from "./studio/topbar/TopBar";
import { MobileBottomNav } from "./studio/topbar/MobileBottomNav";
import { FolderSidebar } from "./studio/sidebar/FolderSidebar";
import type { TeleportRequest as WhiteboardTeleportRequest } from "./studio/whiteboard/WhiteboardCanvas";
import { ScriptSheetDrawer } from "./studio/screenplay/ScriptSheetDrawer";
import {
  useBeatMutations,
  type MutationNotificationEvent,
  type MutationRecordOptions,
} from "./studio/whiteboard/useBeatMutations";
import { useScriptHistory } from "./studio/hooks/useScriptHistory";
import { useFolioMapHistory } from "./studio/hooks/useFolioMapHistory";
import { useViewportMode } from "./studio/hooks/useViewportMode";
import { StudioOverlayProvider, useStudioOverlay } from "./studio/hooks/useStudioOverlay";
import { flushLiveDraftsSync } from "./studio/hooks/flushLiveDraftsSync";
import { PageViewportProvider } from "./studio/navigation/PageViewportContext";
import { useStudioRoute, type StudioPage } from "./studio/navigation/useStudioRoute";
import { MobileWorkspaceSubHeader } from "./studio/navigation/WorkspaceSubHeader";
import { ScriptPage } from "./studio/pages/ScriptPage";
import { StoryMapPage } from "./studio/pages/StoryMapPage";
import { ThoughtConnectionsPage } from "./studio/pages/ThoughtConnectionsPage";
import { FilesGalleryPage } from "./studio/pages/FilesGalleryPage";
import { buildConditionHints } from "@core/reflection/condition-hints";
import {
  applyPublishedBaseline,
  collectDraftTexts,
} from "./studio/topbar/publish-baseline";
import { buildWorkspaceChangesIndex } from "./studio/utils/workspace-changes";
import { buildFilesFromPull, buildProjectCast, buildProjectFolioMaps, buildProjectLineTags, buildProjectThoughtFormulas } from "./studio/utils/workspace-pull";
import { projectCastPending, projectFolioMapsPending, projectLineTagsPending, projectThoughtFormulasPending } from "./studio/utils/push-mutations";
import {
  LOCAL_SANDBOX_SCOPE_KEY,
  buildDraftScopeKey,
  projectFromSnapshot,
  revertWorkspaceToBaseline,
  type WorkspaceDraftRecord,
} from "@core/workspace-draft";
import { useWorkspaceDraftPersistence } from "./studio/useWorkspaceDraftPersistence";
import {
  addTagPreset,
  addTagType,
  buildWorkspaceTagInventory,
  createDefaultLineTagsDocument,
  deleteTagPreset,
  deleteTagType,
  extractDialogueTagsByFile,
  formatLineTag,
  parseLineTag,
  parseLineTags,
  removeTagInFile,
  renameTagInFile,
  renameTagTypeInFile,
  stripTagTypeInFile,
  updateTagPreset,
  updateTagType,
  type LineTagType,
} from "@core/line-tags";
import { TagsManagerModal } from "./studio/tags/TagsManagerModal";
import { formatGitHubSyncError } from "./studio/utils/github-error-copy";
import {
  createEmptyFolioMap,
  parseFolioMap,
  renameQuestionRefInFolioMap,
  serializeFolioMap,
  validateFolioMapName,
  type FolioMapDocument,
  type FolioMapMode,
} from "@core/foliomap";
import {
  countQuestionIncomingBranchLinks,
  createEmptyQuestionCanvas,
  createEmptyThoughtFormulas,
  findQuestionsReferencingDialogue,
  isValidFormulaId,
  lintThoughtFormulas,
  parseThoughtFormulas,
  renameQuestionSpeaker,
  setBranchNextQuestion,
  slugifyFormulaId,
  syncKeywordTagsToThoughts,
  type ThoughtFormulasDocument,
} from "@core/thought-formulas";
import { useThoughtFormulasHistory } from "./studio/recipes/useThoughtFormulasHistory";
import type { CastSpeakerOption } from "./studio/recipes/FormulaActionsContext";
import { isEditableTarget } from "./studio/utils/is-editable-target";
import type { TeleportTarget } from "./studio/topbar/ChangesPopover";
import { FeaturesTutorialPage } from "./studio/guide/FeaturesTutorialPage";
import { SimulatorDrawer } from "./studio/simulator/SimulatorDrawer";
import { PublishModal } from "./studio/topbar/PublishModal";
import { useChangeNotifications } from "./studio/notifications/useChangeNotifications";
import { m } from "motion/react";
import { prefersReducedMotion } from "./studio/ui/motion-tokens";
import {
  ChangeToastStack,
  type TeleportRequest,
} from "./studio/notifications/ChangeToastStack";

/** Estimates the 1-based line number of a beat in the compiled `.dialogue` text. */
function estimateBeatLineNumber(
  file: ScriptFileAST,
  beatUid?: string
): number | undefined {
  const dialect = driverRegistry.getActiveDialect();
  const lines = dialect.emitNonDestructiveFile(file).split(/\r?\n/);
  if (!beatUid) {
    return lines.length > 0 ? 1 : undefined;
  }
  const titleMatch = /^title_(.+)$/.exec(beatUid);
  if (titleMatch) {
    const sec = file.sections.find((s) => s.uid === titleMatch[1]);
    if (sec) {
      const idx = lines.findIndex((l) => l.trim().startsWith(`~ ${sec.title}`));
      return idx >= 0 ? idx + 1 : 1;
    }
  }
  let needle = "";
  const findBeat = (nodes: readonly BeatNode[]): boolean => {
    for (const n of nodes) {
      if (n.uid === beatUid) {
        if (!n.span.dirty && n.span.startLine > 0) {
          needle = `__LINE__:${n.span.startLine}`;
          return true;
        }
        if (n.kind === "dialogue_line") {
          needle = n.text.trim() || n.speaker;
        } else if (n.kind === "function_call") {
          needle = n.rawExpression.trim();
        } else if (n.kind === "portal_jump") {
          needle = `=> ${n.targetRaw}`;
        } else if (n.kind === "comment_trivia") {
          needle = `#${n.text}`;
        } else if (n.kind === "condition") {
          needle = n.branches[0]?.conditionExpr || "if ";
        } else if (n.kind === "choice_hub") {
          needle = n.options[0]?.text || "-";
        } else if (n.kind === "end_terminal") {
          needle = "=> END";
        }
        return true;
      }
      if (n.kind === "choice_hub") {
        for (const opt of n.options) {
          if (findBeat(opt.body)) return true;
        }
      } else if (n.kind === "condition") {
        for (const br of n.branches) {
          if (findBeat(br.body)) return true;
        }
      }
    }
    return false;
  };
  for (const sec of file.sections) {
    if (findBeat(sec.body)) break;
  }
  if (needle.startsWith("__LINE__:")) {
    return Number(needle.slice("__LINE__:".length)) || 1;
  }
  if (needle) {
    const idx = lines.findIndex((l) => l.includes(needle));
    if (idx >= 0) return idx + 1;
  }
  return 1;
}

/** Folder slug a file currently lives in (needed when re-parsing on revert). */
function fileFolderSlug(
  project: NarrativeProjectAST,
  file: ScriptFileAST
): string {
  const folder = project.folders.find((entry) => entry.id === file.folderId);
  return folder && !folder.isDefault ? folder.slug : "";
}

interface BeatSignature {
  uid: string;
  sig: string;
}

/** Flattens every beat (incl. choice / condition nested bodies) in source order. */
function collectBeatSignatures(
  beats: readonly BeatNode[],
  out: BeatSignature[] = []
): BeatSignature[] {
  for (const beat of beats) {
    out.push({
      uid: beat.uid,
      // Spans shift on every edit; strip them recursively before comparing.
      sig: JSON.stringify(beat, (key, value) =>
        key === "span" ? undefined : value
      ),
    });
    if (beat.kind === "choice_hub") {
      for (const option of beat.options) {
        collectBeatSignatures(option.body, out);
      }
    } else if (beat.kind === "condition") {
      for (const branch of beat.branches) {
        collectBeatSignatures(branch.body, out);
      }
    }
  }
  return out;
}

/**
 * Finds the beat touched by a history step: the first beat whose uid or
 * content differs between `before` and `after`, preferring a beat that still
 * exists after the step so the canvas can ring its card.
 */
function findAffectedBeatUid(
  before: ScriptFileAST,
  after: ScriptFileAST
): string | null {
  const flat = (file: ScriptFileAST): BeatSignature[] => {
    const out: BeatSignature[] = [];
    for (const section of file.sections) {
      out.push({
        uid: section.uid,
        sig: JSON.stringify(
          { title: section.title, body: undefined },
          (_key, value) => value
        ),
      });
      collectBeatSignatures(section.body, out);
    }
    collectBeatSignatures(file.preamble, out);
    return out;
  };
  const oldList = flat(before);
  const newList = flat(after);
  const len = Math.max(oldList.length, newList.length);
  for (let i = 0; i < len; i += 1) {
    const prev = oldList[i];
    const next = newList[i];
    if (!prev || !next || prev.uid !== next.uid || prev.sig !== next.sig) {
      // Prefer a beat that still exists after the step so the canvas can ring
      // its card; when an undo removed the appended beat, fall back to the
      // surviving neighbour that hosted it.
      const surviving = next ?? newList[i - 1] ?? newList[0];
      if (surviving) {
        return surviving.uid;
      }
      if (prev) {
        return prev.uid;
      }
      return null;
    }
  }
  return newList[newList.length - 1]?.uid ?? null;
}

export function App() {
  return (
    <StudioOverlayProvider>
      <PageViewportProvider>
        <AppInner />
      </PageViewportProvider>
    </StudioOverlayProvider>
  );
}

function AppInner() {
  const [project, setProject] = useState<NarrativeProjectAST | null>(null);
  const [schema, setSchema] = useState<ProjectSchema | null>(null);
  const [isSandbox, setIsSandbox] = useState(false);
  const [session, setSession] = useState<RepositorySession | null>(null);
  /**
   * Bumped whenever the GitHub auth realm changes so `ConnectRepoModal`
   * remounts with fresh session state (disconnect / sign-out must not reopen
   * on a stale repo picker, and sign-in must be re-hydrated).
   */
  const [authEpoch, setAuthEpoch] = useState(0);
  /** Non-destructive “session expired” banner (audit item 19). */
  const [authExpiredNotice, setAuthExpiredNotice] = useState(false);
  const { isMobile, isTablet } = useViewportMode();
  const isCompact = isMobile || isTablet;
  const { activeOverlay, openOverlay, closeOverlay } = useStudioOverlay();
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  /** Opt-in Focus / Declutter mode (Thought Connections): collapses the Left
   *  Sidebar, Right Words & Categories panel and Bottom Live Mix Tester in one
   *  click. Underlying open states are left untouched, so toggling Focus off
   *  restores exactly the writer's previous panel layout. */
  const [focusMode, setFocusMode] = useState(false);
  const [sheetSectionTitle, setSheetSectionTitle] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [desktopSimulatorOpen, setDesktopSimulatorOpen] = useState(false);
  const [simulatorStartTitle, setSimulatorStartTitle] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [tagsModalOpen, setTagsModalOpen] = useState(false);
  const [tresRequestNonce, setTresRequestNonce] = useState(0);
  const [branchProtected, setBranchProtected] = useState(false);
  // — GitHub branch/sync clarity state (branch picker + drift + pull/switch) —
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [remoteAhead, setRemoteAhead] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [viewMode, setViewMode] = useState<
    "diagram" | "debug" | "split" | "map" | "formulas"
  >("diagram");
  const { page: routePage, direction: routeDirection, navigate: navigateRoute } =
    useStudioRoute(Boolean(project && schema));
  const activePage: StudioPage =
    routePage === "files"
      ? "files"
      : viewMode === "map"
        ? "map"
        : viewMode === "formulas"
          ? "thoughts"
          : "script";
  const lastAppliedRouteRef = useRef<StudioPage>("script");
  const lastScriptViewModeRef = useRef<"diagram" | "split" | "debug">("diagram");
  useEffect(() => {
    if (viewMode === "diagram" || viewMode === "split" || viewMode === "debug") {
      lastScriptViewModeRef.current = viewMode;
    }
  }, [viewMode]);
  useEffect(() => {
    if (isMobile && viewMode === "split") {
      setViewMode("diagram");
    }
  }, [isMobile, viewMode]);

  const sidebarOpen = focusMode
    ? false
    : isCompact
      ? activeOverlay === "sidebar"
      : desktopSidebarOpen;
  const setSidebarOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      if (focusMode) {
        // Any explicit sidebar interaction (TopBar Folders toggle, map focus
        // jump, …) exits Focus mode and opens the sidebar.
        setFocusMode(false);
        if (isCompact) openOverlay("sidebar");
        else setDesktopSidebarOpen(true);
        return;
      }
      if (isCompact) {
        const current = activeOverlay === "sidebar";
        const resolved = typeof next === "function" ? next(current) : next;
        if (resolved) openOverlay("sidebar");
        else closeOverlay("sidebar");
        return;
      }
      setDesktopSidebarOpen(next);
    },
    [focusMode, isCompact, activeOverlay, openOverlay, closeOverlay]
  );

  // Focus mode belongs to the Thoughts workspace: leaving it restores the
  // previous panel layout; on compact viewports it dismisses open sheets.
  useEffect(() => {
    if (focusMode && viewMode !== "formulas") {
      setFocusMode(false);
      return;
    }
    if (focusMode && isCompact) {
      closeOverlay();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusMode, viewMode]);

  const simulatorOpen = isCompact
    ? activeOverlay === "simulator" && viewMode !== "formulas"
    : desktopSimulatorOpen;
  const setSimulatorOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      if (isCompact) {
        const current = activeOverlay === "simulator" && viewMode !== "formulas";
        const resolved = typeof next === "function" ? next(current) : next;
        if (resolved) openOverlay("simulator");
        else closeOverlay("simulator");
        return;
      }
      setDesktopSimulatorOpen(next);
    },
    [isCompact, activeOverlay, viewMode, openOverlay, closeOverlay]
  );
  const [activeMapPathRaw, setActiveMapPathRaw] = useState<string | null>(null);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [tagBankRequestNonce, setTagBankRequestNonce] = useState(0);
  const [previewWidthPx, setPreviewWidthPx] = useState(460);
  const [isResizingPreview, setIsResizingPreview] = useState(false);
  /** Beat touched by Undo/Redo or notification teleport; nonce replays the arrival ring. */
  const [arrivalBeat, setArrivalBeat] = useState<{
    uid: string;
    nonce: number;
    centerCamera?: boolean;
  } | null>(null);
  const [focusDebugLine, setFocusDebugLine] = useState<{
    lineNumber: number;
    nonce: number;
  } | null>(null);
  const pendingTeleportRef = useRef<TeleportRequest | null>(null);

  const {
    notifications,
    notify,
    pause: pauseNotification,
    resume: resumeNotification,
    dismiss: dismissNotification,
  } = useChangeNotifications();

  // Audit item 28: an UNDOABLE toast acts on the file that was active when it
  // was created; once the active file changes, its Undo button would replay
  // against a different script's history. Dismiss exactly those. Informational
  // /teleport toasts (cross-file jump targets) survive on purpose.
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const lastToastFileRef = useRef<string | null>(activeFileId);
  useEffect(() => {
    if (lastToastFileRef.current === activeFileId) return;
    lastToastFileRef.current = activeFileId;
    for (const n of notificationsRef.current) {
      if (n.undoable) dismissNotification(n.id);
    }
  }, [activeFileId, dismissNotification]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        // Skip when a text owner (input/textarea/select/contenteditable/
        // combobox/dialog) holds focus: Ctrl/Cmd+B is a real editing chord
        // inside contentEditable surfaces, it must not steal a sidebar toggle.
        if (isEditableTarget(e.target)) {
          return;
        }
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Cmd/Ctrl+K focuses the active filter/search input: the #/files gallery
  // search when on the File System route, otherwise the sidebar script filter.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "k") return;
      if (isEditableTarget(e.target)) return;
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [data-testid="mss-bbcode-popover"]'
        )
      ) {
        return;
      }
      const testId =
        routePage === "files" ? "mss-files-search" : "mss-sidebar-filter";
      const input = document.querySelector<HTMLInputElement>(
        `[data-testid="${testId}"]`
      );
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.select?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [routePage]);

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
  const [stagedNodesByFile, setStagedNodesByFile] = useState<
    Record<string, StagedNode[]>
  >({});
  const liveStagedRef = useRef<Record<string, StagedNode[]>>({});
  liveStagedRef.current = stagedNodesByFile;
  const [manualPositionsByFile, setManualPositionsByFile] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});
  const activeManualPositions = activeFileId
    ? (manualPositionsByFile[activeFileId] ?? {})
    : {};
  const liveManualPositionsRef = useRef<
    Readonly<Record<string, { x: number; y: number }>>
  >({});
  liveManualPositionsRef.current = activeManualPositions;
  // Render-stamped live project so event handlers (file revert) can read a
  // specific file's current AST without closing over a stale `project` value,
  // keeping `recordSnapshot` out of the `setProject` updater (StrictMode-safe).
  const projectRef = useRef<NarrativeProjectAST | null>(null);
  projectRef.current = project;

  const totalStagedCount = useMemo(
    () =>
      Object.values(stagedNodesByFile).reduce(
        (sum, list) => sum + list.length,
        0
      ),
    [stagedNodesByFile]
  );

  const {
    recordSnapshot,
    undoSnapshot,
    redoSnapshot,
    clear: clearScriptHistory,
    clearAll: clearAllScriptHistory,
    canUndo: canUndoScript,
    canRedo: canRedoScript,
  } = useScriptHistory(activeFileId);

  const folioMapList = useMemo(
    () => Object.keys(project?.folioMaps ?? {}).sort(),
    [project]
  );
  const activeMapPath =
    activeMapPathRaw && project?.folioMaps?.[activeMapPathRaw]
      ? activeMapPathRaw
      : folioMapList[0] ?? null;
  const activeMapPathRef = useRef<string | null>(null);
  activeMapPathRef.current = activeMapPath;

  const {
    record: recordMapSnapshot,
    undo: undoMapSnapshot,
    redo: redoMapSnapshot,
    clear: clearMapHistory,
    clearAll: clearAllMapHistory,
    depth: mapHistoryDepth,
    canUndo: canUndoMap,
    canRedo: canRedoMap,
  } = useFolioMapHistory(activeMapPath);

  /** One composite undo entry pairing a `.foliomap` step with the
   *  `thought_formulas.branch_links` write it came from, so a single map
   *  Ctrl+Z/Ctrl+Shift+Z reverts/reapplies BOTH stores together. */
  const branchLinkPairRef = useRef<{
    path: string;
    mapBefore: FolioMapDocument;
    mapNext: FolioMapDocument;
    formulasBefore: ThoughtFormulasDocument;
    formulasNext: ThoughtFormulasDocument;
    mapPastDepth: number;
  } | null>(null);
  const branchLinkRedoRef = useRef<{
    path: string;
    mapBefore: FolioMapDocument;
    mapNext: FolioMapDocument;
    formulasBefore: ThoughtFormulasDocument;
    formulasNext: ThoughtFormulasDocument;
    futureDepth: number;
  } | null>(null);

  const {
    record: recordFormulasSnapshot,
    undo: undoFormulasSnapshot,
    redo: redoFormulasSnapshot,
    clear: clearAllFormulasHistory,
    canUndo: canUndoFormulas,
    canRedo: canRedoFormulas,
  } = useThoughtFormulasHistory();

  const clearAllHistory = useCallback(() => {
    clearAllScriptHistory();
    clearAllMapHistory();
    clearAllFormulasHistory();
  }, [clearAllScriptHistory, clearAllMapHistory, clearAllFormulasHistory]);

  /**
   * Tear the studio view down after auth ends (local sign-out or a cross-tab
   * broadcast). Deliberately does NOT call the Worker logout — the caller owns
   * that — so a tab reacting to a sibling's sign-out never re-clears cookies.
   */
  const endStudioSession = useCallback(() => {
    setCookieSessionActive(false);
    setAuthEpoch((e) => e + 1);
    setProject(null);
    setSchema(null);
    setSession(null);
    setActiveFileId(null);
    setSheetOpen(false);
    setSimulatorOpen(false);
    setPublishOpen(false);
    setAuthExpiredNotice(false);
    lastAppliedRouteRef.current = "script";
    setViewMode("diagram");
    clearAllHistory();
  }, [clearAllHistory]);

  // Cross-tab auth sync (audit item 40): the HttpOnly session cookie is shared
  // by every tab on this origin, so signing in or out in one tab must not
  // leave the others showing a stale (unusable) studio.
  const authChannelRef = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("mss-auth-sync");
    authChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string } | null;
      if (msg?.type === "signed-out") {
        endStudioSession();
      } else if (msg?.type === "signed-in") {
        setCookieSessionActive(true);
        setAuthEpoch((e) => e + 1);
      }
    };
    return () => {
      channel.close();
      authChannelRef.current = null;
    };
  }, [endStudioSession]);

  const broadcastAuth = useCallback((type: "signed-in" | "signed-out") => {
    authChannelRef.current?.postMessage({ type });
  }, []);

  const mutateActiveFile = useCallback(
    (
      updater: (file: ScriptFileAST) => ScriptFileAST,
      record?: MutationRecordOptions
    ) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) return;
      const next = updater(before);
      if (next === before) return;
      const staged = liveStagedRef.current[activeFileId] ?? [];
      recordSnapshot(
        activeFileId,
        {
          ast: before,
          stagedNodes: staged,
          manualPositions: liveManualPositionsRef.current,
        },
        record
      );
      setProject((prev) => {
        if (!prev || !prev.files[activeFileId]) return prev;
        return { ...prev, files: { ...prev.files, [activeFileId]: next } };
      });
    },
    [activeFileId, recordSnapshot]
  );

  const handleMutationNotify = useCallback(
    (event: MutationNotificationEvent) => {
      const lineNumber = estimateBeatLineNumber(event.file, event.beatUid);
      notify({
        kind: event.kind,
        title: event.title,
        ...(event.detail !== undefined ? { detail: event.detail } : {}),
        ...(event.undoable !== undefined ? { undoable: event.undoable } : {}),
        ...(event.coalesceKey !== undefined
          ? { coalesceKey: event.coalesceKey }
          : {}),
        ...(event.debounceMs !== undefined
          ? { debounceMs: event.debounceMs }
          : {}),
        target: {
          repoPath: event.file.repoPath,
          ...(event.beatUid ? { beatUid: event.beatUid } : {}),
          ...(lineNumber !== undefined ? { lineNumber } : {}),
        },
      });
    },
    [notify]
  );

  const teleportToTarget = useCallback(
    (req: TeleportRequest) => {
      if (req.openView) {
        lastAppliedRouteRef.current = "script";
        navigateRoute("script");
        setViewMode((prev) => {
          if (req.openView === "split" || req.openView === "debug") {
            return prev === "diagram" || prev === "map" || prev === "formulas"
              ? req.openView
              : prev;
          }
          return "diagram";
        });
      } else if (viewMode === "map" || viewMode === "formulas") {
        lastAppliedRouteRef.current = "script";
        navigateRoute("script");
        setViewMode("diagram");
      }
      if (req.lineNumber != null) {
        setFocusDebugLine({ lineNumber: req.lineNumber, nonce: Date.now() });
      }
      const targetFile = project
        ? Object.values(project.files).find((f) => f.repoPath === req.repoPath)
        : undefined;
      if (!targetFile) return;

      const resolveUid = (f: ScriptFileAST): string | null => {
        if (req.beatUid) return req.beatUid;
        if (req.sectionTitle) {
          const sec = f.sections.find((s) => s.title === req.sectionTitle);
          if (sec) return `title_${sec.uid}`;
        }
        const firstSec = f.sections[0];
        return firstSec ? `title_${firstSec.uid}` : null;
      };

      if (targetFile.fileId !== activeFileId) {
        pendingTeleportRef.current = req;
        setActiveFileId(targetFile.fileId);
        return;
      }

      const uid = resolveUid(targetFile);
      if (uid) {
        setArrivalBeat({ uid, nonce: Date.now(), centerCamera: true });
      }
    },
    [project, activeFileId, viewMode, navigateRoute]
  );

  useEffect(() => {
    const req = pendingTeleportRef.current;
    if (!req || !project || !activeFileId) return;
    const current = project.files[activeFileId];
    if (!current || current.repoPath !== req.repoPath) return;
    pendingTeleportRef.current = null;

    if (req.lineNumber != null) {
      setFocusDebugLine({ lineNumber: req.lineNumber, nonce: Date.now() });
    }
    const uid =
      req.beatUid ??
      (req.sectionTitle
        ? (() => {
            const sec = current.sections.find(
              (s) => s.title === req.sectionTitle
            );
            return sec ? `title_${sec.uid}` : null;
          })()
        : null) ??
      (current.sections[0] ? `title_${current.sections[0].uid}` : null);
    if (uid) {
      requestAnimationFrame(() => {
        setArrivalBeat({ uid, nonce: Date.now(), centerCamera: true });
      });
    }
  }, [project, activeFileId]);

  /** One memoized action object replaces the old wall of handle* callbacks. */
  const beatActions = useBeatMutations(
    mutateActiveFile,
    schema,
    handleMutationNotify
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

  const conditionHints = useMemo(
    () => buildConditionHints(schema),
    [schema]
  );

  /* ---- Workspace cast (`characters.foliocast`) ----
   * Registry edits are PROJECT state, not beat history: they never snapshot a
   * file, and the push plan diffs the whole JSON against its sync baseline.
   * Only the optional "rename … + update scripts" leg touches dialogue text,
   * and it snapshots each file it rewrites so Ctrl+Z restores them. */
  const registerCharacter = useCallback(
    (rawName: string): CharacterConstant | null => {
      const source = projectRef.current;
      if (!source) return null;
      const result = addCharacter(
        source.characterRegistry ?? emptyCharacterRegistry(),
        rawName
      );
      if (!result.ok) return null;
      setProject((p) => (p ? { ...p, characterRegistry: result.registry } : p));
      return result.character;
    },
    []
  );
  const handleCastUpdate = useCallback(
    (id: string, patch: { token_child_id?: string | null }) => {
      const source = projectRef.current;
      if (!source) return;
      const prev = source.characterRegistry ?? emptyCharacterRegistry();
      const next = updateCharacter(prev, id, patch);
      setProject((p) => (p ? { ...p, characterRegistry: next } : p));
    },
    []
  );
  /** Canonical `characters.foliocast` entries for Thought Connections' ASKED BY
   *  dropdown, the Live Pair Tester prompt pill, and speaker linting. */
  const castSpeakerOptions = useMemo<readonly CastSpeakerOption[]>(() => {
    const chars = project?.characterRegistry?.characters ?? [];
    return chars.map((c) => {
      const opt: CastSpeakerOption = { name: c.name };
      if (c.color) opt.color = c.color;
      opt.tokenChildId = c.token_child_id ?? null;
      return opt;
    });
  }, [project?.characterRegistry]);
  const castSpeakerNames = useMemo(
    () => castSpeakerOptions.map((c) => c.name),
    [castSpeakerOptions]
  );
  const castTokenEntries = useMemo(
    () =>
      (project?.characterRegistry?.characters ?? []).map((c) => ({
        name: c.name,
        token_child_id: c.token_child_id ?? null,
      })),
    [project?.characterRegistry]
  );

  const handleCastRename = useCallback(
    (id: string, rawName: string, updateScripts: boolean) => {
      const source = projectRef.current;
      if (!source) return;
      const prevRegistry = source.characterRegistry ?? emptyCharacterRegistry();
      const target = prevRegistry.characters.find((c) => c.id === id);
      const nextRegistry = renameCharacter(prevRegistry, id, rawName);
      if (!target || nextRegistry === null) return;
      const newName = normalizeCharacterName(rawName);
      // Cascade the cast rename into `thought_formulas.folioformula` Question
      // `asked_by` fields (and thereby mark the sidecar dirty in Changes).
      const nextFormulas = source.thoughtFormulas
        ? renameQuestionSpeaker(source.thoughtFormulas, target.name, newName)
        : source.thoughtFormulas;
      const formulasChanged = nextFormulas !== source.thoughtFormulas;
      if (!updateScripts) {
        setProject((p) =>
          p
            ? {
                ...p,
                characterRegistry: nextRegistry,
                ...(formulasChanged ? { thoughtFormulas: nextFormulas } : {}),
              }
            : p
        );
        return;
      }
      const files = { ...source.files };
      for (const [fileId, file] of Object.entries(files)) {
        const updated = replaceSpeakerInFile(file, target.name, newName);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
      }
      setProject((p) =>
        p
          ? {
              ...p,
              characterRegistry: nextRegistry,
              files,
              ...(formulasChanged ? { thoughtFormulas: nextFormulas } : {}),
            }
          : p
      );
    },
    [recordSnapshot]
  );
  const handleCastDelete = useCallback((id: string) => {
    const source = projectRef.current;
    if (!source?.characterRegistry) return;
    const next = removeCharacter(source.characterRegistry, id);
    setProject((p) => (p ? { ...p, characterRegistry: next } : p));
  }, []);
  const handleCastUsage = useCallback((name: string) => {
    const source = projectRef.current;
    if (!source) return 0;
    const liveFiles = Object.values(source.files).filter((f) => !f.pendingDelete);
    return countSpeakerUsage(liveFiles, name);
  }, []);

  /* ---- Structured dialogue tags (`tags.foliotags`) ----
   * Tag type & preset edits are repo-global project state diffed against
   * `lineTagsBaseline`. Only explicit script-cascade actions rewrite
   * `.dialogue` AST nodes, snapshotting each affected file so Ctrl+Z undoes them. */
  const effectiveLineTags = useMemo(
    () => project?.lineTags ?? createDefaultLineTagsDocument(),
    [project?.lineTags]
  );
  const workspaceTagInventory = useMemo(() => {
    const byFile = project ? extractDialogueTagsByFile(project.files) : {};
    return buildWorkspaceTagInventory(
      effectiveLineTags,
      byFile,
      project?.thoughtFormulas ?? null
    );
  }, [effectiveLineTags, project?.files, project?.thoughtFormulas]);

  /* All `keyword:` values from `tags.foliotags` presets + live script scans.
   * Intentionally excludes `thoughtFormulas` from the dependency list so
   * deleting a synced Thought does not immediately re-add it on the same
   * project state; only script/tag loads or edits re-trigger the sync. */
  const keywordTagValues = useMemo(() => {
    const values: string[] = [];
    for (const preset of effectiveLineTags.tags) {
      if ((preset.typeKey ?? "").trim().toLowerCase() === "keyword") {
        values.push(preset.value);
      }
    }
    const byFile = project ? extractDialogueTagsByFile(project.files) : {};
    for (const occurrences of Object.values(byFile)) {
      for (const occ of occurrences) {
        const parsed = parseLineTag(occ.rawTag);
        if (
          (parsed.typeKey ?? "").trim().toLowerCase() === "keyword" &&
          parsed.value.trim()
        ) {
          values.push(parsed.value);
        }
      }
    }
    return values;
  }, [effectiveLineTags, project?.files]);

  // Auto-sync `keyword:` tags into Words & Categories as Thoughts. No-op when
  // every keyword is already represented (same doc reference → no state churn).
  useEffect(() => {
    if (keywordTagValues.length === 0) return;
    setProject((prev) => {
      if (!prev || prev.thoughtFormulasParseError) return prev;
      const base = prev.thoughtFormulas ?? createEmptyThoughtFormulas();
      const next = syncKeywordTagsToThoughts(base, keywordTagValues);
      if (next === base) return prev;
      return { ...prev, thoughtFormulas: next };
    });
  }, [keywordTagValues]);

  const handleAddTagType = useCallback(
    (input: { key: string; label: string; color?: string; description?: string }) => {
      const source = projectRef.current;
      if (!source) return { type: null, error: "No workspace loaded." };
      const prev = source.lineTags ?? createDefaultLineTagsDocument();
      const res = addTagType(prev, input);
      if (res.error || !res.type) return { type: null, error: res.error };
      setProject((p) => (p ? { ...p, lineTags: res.doc } : p));
      return { type: res.type, error: null };
    },
    []
  );
  const handleRegisterTagType = useCallback(
    (input: { key: string; label: string; color?: string; description?: string }): LineTagType | null => {
      return handleAddTagType(input).type;
    },
    [handleAddTagType]
  );
  const handleUpdateTagType = useCallback(
    (
      id: string,
      patch: { key?: string; label?: string; color?: string; description?: string },
      cascadeScripts: boolean
    ): string | null => {
      const source = projectRef.current;
      if (!source) return "No workspace loaded.";
      const prev = source.lineTags ?? createDefaultLineTagsDocument();
      const res = updateTagType(prev, id, patch);
      if (res.error) return res.error;
      const keyRenamed = Boolean(res.oldKey && res.newKey && res.oldKey !== res.newKey);
      if (!cascadeScripts || !keyRenamed) {
        setProject((p) => (p ? { ...p, lineTags: res.doc } : p));
        return null;
      }
      const files = { ...source.files };
      for (const [fileId, file] of Object.entries(files)) {
        if (file.pendingDelete) continue;
        const updated = renameTagTypeInFile(file, res.oldKey!, res.newKey!);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
      }
      setProject((p) => (p ? { ...p, lineTags: res.doc, files } : p));
      return null;
    },
    [recordSnapshot]
  );
  const handleDeleteTagType = useCallback(
    (id: string, stripFromScripts: boolean) => {
      const source = projectRef.current;
      if (!source) return;
      const prev = source.lineTags ?? createDefaultLineTagsDocument();
      const res = deleteTagType(prev, id, { removePresets: stripFromScripts });
      if (!res.removed) return;
      if (!stripFromScripts) {
        setProject((p) => (p ? { ...p, lineTags: res.doc } : p));
        return;
      }
      const files = { ...source.files };
      for (const [fileId, file] of Object.entries(files)) {
        if (file.pendingDelete) continue;
        const updated = stripTagTypeInFile(file, res.removed.key);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
      }
      setProject((p) => (p ? { ...p, lineTags: res.doc, files } : p));
    },
    [recordSnapshot]
  );
  const handleAddTagPreset = useCallback(
    (input: { typeKey: string | null; value: string; description?: string }): string | null => {
      const source = projectRef.current;
      if (!source) return "No workspace loaded.";
      const prev = source.lineTags ?? createDefaultLineTagsDocument();
      const res = addTagPreset(prev, input);
      if (res.error) return res.error;
      setProject((p) => (p ? { ...p, lineTags: res.doc } : p));
      return null;
    },
    []
  );
  const handleUpdateTagPreset = useCallback(
    (
      id: string,
      patch: { typeKey?: string | null; value?: string; description?: string },
      cascadeScripts: boolean
    ): string | null => {
      const source = projectRef.current;
      if (!source) return "No workspace loaded.";
      const prev = source.lineTags ?? createDefaultLineTagsDocument();
      const res = updateTagPreset(prev, id, patch);
      if (res.error) return res.error;
      const rawChanged = Boolean(res.oldRaw && res.newRaw && res.oldRaw !== res.newRaw);
      if (!cascadeScripts || !rawChanged) {
        setProject((p) => (p ? { ...p, lineTags: res.doc } : p));
        return null;
      }
      const files = { ...source.files };
      for (const [fileId, file] of Object.entries(files)) {
        if (file.pendingDelete) continue;
        const updated = renameTagInFile(file, res.oldRaw!, res.newRaw!);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
      }
      setProject((p) => (p ? { ...p, lineTags: res.doc, files } : p));
      return null;
    },
    [recordSnapshot]
  );
  const handleDeleteTagPreset = useCallback(
    (id: string, stripRaw: string | null, stripFromScripts: boolean) => {
      const source = projectRef.current;
      if (!source) return;
      const prev = source.lineTags ?? createDefaultLineTagsDocument();
      const res = deleteTagPreset(prev, id);
      const nextDoc = res.removed ? res.doc : prev;
      const rawToStrip =
        stripRaw ??
        (res.removed ? formatLineTag(res.removed.typeKey, res.removed.value) : null);
      if (!stripFromScripts || !rawToStrip) {
        if (res.removed) setProject((p) => (p ? { ...p, lineTags: nextDoc } : p));
        return;
      }
      const files = { ...source.files };
      for (const [fileId, file] of Object.entries(files)) {
        if (file.pendingDelete) continue;
        const updated = removeTagInFile(file, rawToStrip);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
      }
      setProject((p) => (p ? { ...p, lineTags: nextDoc, files } : p));
    },
    [recordSnapshot]
  );
  const handleRenameScriptTag = useCallback(
    (oldRaw: string, newRaw: string) => {
      const source = projectRef.current;
      if (!source || oldRaw === newRaw) return;
      const files = { ...source.files };
      let changed = false;
      for (const [fileId, file] of Object.entries(files)) {
        if (file.pendingDelete) continue;
        const updated = renameTagInFile(file, oldRaw, newRaw);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
        changed = true;
      }
      if (changed) setProject((p) => (p ? { ...p, files } : p));
    },
    [recordSnapshot]
  );
  const handleRemoveScriptTag = useCallback(
    (rawTag: string) => {
      const source = projectRef.current;
      if (!source) return;
      const files = { ...source.files };
      let changed = false;
      for (const [fileId, file] of Object.entries(files)) {
        if (file.pendingDelete) continue;
        const updated = removeTagInFile(file, rawTag);
        if (updated === file) continue;
        recordSnapshot(fileId, {
          ast: file,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        files[fileId] = updated;
        changed = true;
      }
      if (changed) setProject((p) => (p ? { ...p, files } : p));
    },
    [recordSnapshot]
  );

  /* ---- Story maps (`.foliomap`) — v3.0.0 Narrative Architecture ----
   * Maps keep their own per-map undo/redo history (`useFolioMapHistory`),
   * strictly isolated from script beat history (`useScriptHistory`). */
  const ensureFolioMap = useCallback((): string => {
    const source = projectRef.current;
    if (!source) return "";
    const current = activeMapPathRef.current;
    if (current && source.folioMaps?.[current]) {
      setActiveMapPathRaw(current);
      return current;
    }
    const existing = Object.keys(source.folioMaps ?? {});
    if (existing.length > 0) {
      const first = existing.sort()[0]!;
      setActiveMapPathRaw(first);
      return first;
    }
    const rootDir = source.targetDialogueDir.replace(/\/+$/, "");
    const path = rootDir ? `${rootDir}/story.foliomap` : "story.foliomap";
    const doc = createEmptyFolioMap("Story Map", "agnostic");
    setProject((p) =>
      p ? { ...p, folioMaps: { ...(p.folioMaps ?? {}), [path]: doc } } : p
    );
    setActiveMapPathRaw(path);
    return path;
  }, []);

  useEffect(() => {
    if (!project || !schema) return;
    if (routePage === lastAppliedRouteRef.current) return;
    lastAppliedRouteRef.current = routePage;
    if (routePage === "files") return;
    if (isCompact) closeOverlay();
    if (routePage === "script") {
      const target = lastScriptViewModeRef.current;
      setViewMode(isMobile && target === "split" ? "diagram" : target);
    } else if (routePage === "map") {
      ensureFolioMap();
      setViewMode("map");
    } else if (routePage === "thoughts") {
      setViewMode("formulas");
    }
  }, [project, schema, routePage, isCompact, isMobile, closeOverlay, ensureFolioMap]);

  const handleMapChange = useCallback(
    (next: FolioMapDocument) => {
      const source = projectRef.current;
      const path = activeMapPathRef.current;
      if (!source || !path) return;
      const before = source.folioMaps?.[path];
      if (!before || before === next) return;
      // Coalesce rapid title or note typing while treating structural edits
      // (node/edge adds, deletes, moves) as discrete undo steps.
      let coalesceKey: string | null = null;
      if (
        before.nodes.length === next.nodes.length &&
        before.edges.length === next.edges.length
      ) {
        if (before.title !== next.title) {
          coalesceKey = `map:title:${path}`;
        } else {
          const editedNote = next.nodes.find((n, idx) => {
            const prev = before.nodes[idx];
            return (
              prev &&
              prev.id === n.id &&
              n.type === "note" &&
              prev.type === "note" &&
              prev.position.x === n.position.x &&
              prev.position.y === n.position.y &&
              (prev.data as { text: string }).text !==
                (n.data as { text: string }).text
            );
          });
          if (editedNote) {
            coalesceKey = `map:note:${editedNote.id}`;
          }
        }
      }
      recordMapSnapshot(path, before, { coalesceKey });
      setProject((p) => {
        if (!p) return p;
        return { ...p, folioMaps: { ...(p.folioMaps ?? {}), [path]: next } };
      });
    },
    [recordMapSnapshot]
  );

  /** Question-id rename cascade: rewrite Week Flow references in every map. */
  const handleQuestionIdRename = useCallback(
    (oldQuestionId: string, newQuestionId: string) => {
      const source = projectRef.current;
      if (!source?.folioMaps || oldQuestionId === newQuestionId) return;
      let touched = false;
      const nextMaps: Record<string, FolioMapDocument> = {};
      for (const [path, mapDoc] of Object.entries(source.folioMaps)) {
        const next = renameQuestionRefInFolioMap(
          mapDoc,
          oldQuestionId,
          newQuestionId
        );
        if (next !== mapDoc) {
          touched = true;
          recordMapSnapshot(path, mapDoc);
          nextMaps[path] = next;
        } else {
          nextMaps[path] = mapDoc;
        }
      }
      if (!touched) return;
      setProject((p) => (p ? { ...p, folioMaps: nextMaps } : p));
    },
    [recordMapSnapshot]
  );

  const handleMapUndo = useCallback(() => {
    flushLiveDraftsSync();
    const source = projectRef.current;
    const path = activeMapPathRef.current;
    if (!source || !path) return;
    const current = source.folioMaps?.[path];
    if (!current) return;
    const currentFormulas =
      source.thoughtFormulas ?? createEmptyThoughtFormulas();
    const pair = branchLinkPairRef.current;
    if (
      pair &&
      pair.path === path &&
      pair.mapNext === current &&
      pair.formulasNext === currentFormulas &&
      mapHistoryDepth(path).past === pair.mapPastDepth
    ) {
      // Paired branch_links step: revert the map AND the sidecar at once.
      branchLinkPairRef.current = null;
      undoMapSnapshot(path, current);
      const futureDepth = mapHistoryDepth(path).future;
      branchLinkRedoRef.current = { ...pair, futureDepth };
      undoFormulasSnapshot(currentFormulas);
      setProject((p) =>
        p
          ? {
              ...p,
              folioMaps: { ...(p.folioMaps ?? {}), [path]: pair.mapBefore },
              thoughtFormulas: pair.formulasBefore,
            }
          : p
      );
      return;
    }
    branchLinkRedoRef.current = null;
    const restored = undoMapSnapshot(path, current);
    if (!restored) return;
    setProject((p) =>
      p ? { ...p, folioMaps: { ...(p.folioMaps ?? {}), [path]: restored } } : p
    );
  }, [undoMapSnapshot, undoFormulasSnapshot, mapHistoryDepth]);

  const handleMapRedo = useCallback(() => {
    flushLiveDraftsSync();
    const source = projectRef.current;
    const path = activeMapPathRef.current;
    if (!source || !path) return;
    const current = source.folioMaps?.[path];
    if (!current) return;
    const currentFormulas =
      source.thoughtFormulas ?? createEmptyThoughtFormulas();
    const pair = branchLinkRedoRef.current;
    if (
      pair &&
      pair.path === path &&
      pair.mapBefore === current &&
      pair.formulasBefore === currentFormulas &&
      mapHistoryDepth(path).future === pair.futureDepth
    ) {
      // Paired branch_links step: re-apply the map AND the sidecar at once.
      branchLinkRedoRef.current = null;
      redoMapSnapshot(path, current);
      redoFormulasSnapshot(currentFormulas);
      setProject((p) =>
        p
          ? {
              ...p,
              folioMaps: { ...(p.folioMaps ?? {}), [path]: pair.mapNext },
              thoughtFormulas: pair.formulasNext,
            }
          : p
      );
      return;
    }
    const reapplied = redoMapSnapshot(path, current);
    if (!reapplied) return;
    setProject((p) =>
      p ? { ...p, folioMaps: { ...(p.folioMaps ?? {}), [path]: reapplied } } : p
    );
  }, [redoMapSnapshot, redoFormulasSnapshot, mapHistoryDepth]);

  const handleCreateMap = useCallback(
    (rawName: string, mode: FolioMapMode = "agnostic") => {
      const source = projectRef.current;
      if (!source) return;
      const existingNames = Object.entries(source.folioMaps ?? {}).flatMap(
        ([p, d]) => [d.title, p.split("/").pop() ?? p]
      );
      const check = validateFolioMapName(rawName, existingNames);
      if (!check.stem || check.error) return;
      const rootDir = source.targetDialogueDir.replace(/\/+$/, "");
      const path = rootDir ? `${rootDir}/${check.fileName}` : check.fileName;
      if (source.folioMaps?.[path]) return;
      const nextMode: FolioMapMode =
        mode === "week_flow" ? "week_flow" : "agnostic";
      setProject((p) =>
        p
          ? {
              ...p,
              folioMaps: {
                ...(p.folioMaps ?? {}),
                [path]: createEmptyFolioMap(check.stem, nextMode),
              },
            }
          : p
      );
      setActiveMapPathRaw(path);
      // Choosing a map type confirms creation immediately and opens the new map.
      lastAppliedRouteRef.current = "map";
      setViewMode("map");
      navigateRoute("map");
    },
    [navigateRoute]
  );

  const handleRenameMap = useCallback(
    (path: string, rawTitle: string) => {
      const title = rawTitle.trim();
      if (!title) return;
      setProject((p) => {
        const current = p?.folioMaps?.[path];
        if (!p || !current || current.title === title) return p;
        return {
          ...p,
          folioMaps: {
            ...(p.folioMaps ?? {}),
            [path]: { ...current, title },
          },
        };
      });
    },
    []
  );

  const handleDeleteMap = useCallback(
    (path: string) => {
      const source = projectRef.current;
      if (!source?.folioMaps?.[path]) return;
      clearMapHistory(path);
      const rest = { ...source.folioMaps };
      delete rest[path];
      const restBase = { ...(source.folioMapsBaseline ?? {}) };
      delete restBase[path];
      setProject((p) =>
        p
          ? {
              ...p,
              folioMaps: rest,
              folioMapsBaseline:
                Object.keys(restBase).length > 0 ? restBase : undefined,
            }
          : p
      );
      // Deleting the map you're standing on: fall back to the next one, or
      // leave Map view entirely when the workspace runs out of maps.
      if (activeMapPathRef.current === path) {
        const survivors = Object.keys(rest).sort();
        if (survivors.length === 0) {
          setActiveMapPathRaw(null);
          lastScriptViewModeRef.current = "diagram";
          lastAppliedRouteRef.current = "script";
          setViewMode("diagram");
          navigateRoute("script");
        } else {
          setActiveMapPathRaw(survivors[0]!);
        }
      }
    },
    [clearMapHistory, navigateRoute]
  );

  /** Sync `.foliomap` portal refs across all maps after a rename/delete. */

  const openScriptFromMap = useCallback(
    (repoPath: string) => {
      flushLiveDraftsSync();
      const source = projectRef.current;
      if (!source) return;
      const hit = Object.values(source.files).find(
        (f) => !f.pendingDelete && f.repoPath === repoPath
      );
      if (!hit) return;
      setActiveFileId(hit.fileId);
      lastScriptViewModeRef.current = "diagram";
      lastAppliedRouteRef.current = "script";
      setViewMode("diagram");
      navigateRoute("script");
    },
    [navigateRoute]
  );

  const handlePlayDialogueBranch = useCallback((repoPath: string) => {
    flushLiveDraftsSync();
    const source = projectRef.current;
    if (!source) return;
    const clean = repoPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/\/+/g, "/")
      .replace(/^\/+/, "")
      .replace(/^(\.\/)+/, "");
    const hit = Object.values(source.files).find(
      (f) =>
        !f.pendingDelete &&
        f.repoPath
          .trim()
          .replace(/\\/g, "/")
          .replace(/\/+/g, "/")
          .replace(/^\/+/, "")
          .replace(/^(\.\/)+/, "") === clean
    );
    if (!hit) return;
    setActiveFileId(hit.fileId);
    setSimulatorStartTitle("start");
    setSimulatorOpen(true);
  }, []);

  /* Portal validity + folder focus for the map canvas. */
  const mapKnownFiles = useMemo(() => {
    const s = new Set<string>();
    for (const f of Object.values(project?.files ?? {})) {
      if (!f.pendingDelete) s.add(f.repoPath);
    }
    return s;
  }, [project]);
  const mapKnownFolders = useMemo(() => {
    const dir = (project?.targetDialogueDir ?? "").replace(/\/+$/, "");
    const s = new Set<string>([dir]);
    for (const f of project?.folders ?? []) {
      if (f.slug) s.add(`${dir}/${f.slug}`);
    }
    return s;
  }, [project]);
  const [folderFocus, setFolderFocus] = useState<{
    path: string;
    nonce: number;
  } | null>(null);
  const focusFolderFromMap = useCallback(
    (path: string) => {
      flushLiveDraftsSync();
      setSidebarOpen(true);
      setFolderFocus((prev) => ({ path, nonce: (prev?.nonce ?? 0) + 1 }));
      lastScriptViewModeRef.current = "diagram";
      lastAppliedRouteRef.current = "script";
      setViewMode("diagram");
      navigateRoute("script");
    },
    [setSidebarOpen, navigateRoute]
  );

  /* Thought Connections (`thought_formulas.folioformula`) handlers. */
  const handleFormulasChange = useCallback(
    (next: ThoughtFormulasDocument, opts?: { coalesceKey?: string }) => {
      const current = projectRef.current?.thoughtFormulas ?? createEmptyThoughtFormulas();
      recordFormulasSnapshot(current, opts);
      setProject((prev) => (prev ? { ...prev, thoughtFormulas: next } : prev));
    },
    [recordFormulasSnapshot]
  );

  /**
   * Two-way `branch_links` sync from Story Map wiring: writes
   * `branch_links[dialoguePath].next_question_id` (single source of truth)
   * and records ONE map undo step (plus an optional paired `.foliomap`
   * mutation) so a single map Ctrl+Z reverts both stores.
   */
  const handleSetBranchLinkNextQuestion = useCallback(
    (
      dialoguePath: string,
      nextQuestionId: string | null,
      mapNext?: FolioMapDocument
    ) => {
      const source = projectRef.current;
      const path = activeMapPathRef.current;
      if (!source || !path) return;
      const mapBefore = source.folioMaps?.[path];
      if (!mapBefore) return;
      const formulasBefore =
        source.thoughtFormulas ?? createEmptyThoughtFormulas();
      const formulasNext = setBranchNextQuestion(
        formulasBefore,
        dialoguePath,
        nextQuestionId
      );
      const nextMap = mapNext ?? mapBefore;
      if (formulasNext === formulasBefore && nextMap === mapBefore) return;
      recordMapSnapshot(path, mapBefore);
      const mapPastDepth = mapHistoryDepth(path).past;
      branchLinkPairRef.current = {
        path,
        mapBefore,
        mapNext: nextMap,
        formulasBefore,
        formulasNext,
        mapPastDepth,
      };
      branchLinkRedoRef.current = null;
      recordFormulasSnapshot(formulasBefore);
      setProject((p) =>
        p
          ? {
              ...p,
              folioMaps: { ...(p.folioMaps ?? {}), [path]: nextMap },
              thoughtFormulas: formulasNext,
            }
          : p
      );
    },
    [recordMapSnapshot, recordFormulasSnapshot, mapHistoryDepth]
  );

  const handleFormulasUndo = useCallback(() => {
    flushLiveDraftsSync();
    const current =
      projectRef.current?.thoughtFormulas ?? createEmptyThoughtFormulas();
    const restored = undoFormulasSnapshot(current);
    if (!restored) return;
    setProject((prev) => (prev ? { ...prev, thoughtFormulas: restored } : prev));
  }, [undoFormulasSnapshot]);

  const handleFormulasRedo = useCallback(() => {
    flushLiveDraftsSync();
    const current =
      projectRef.current?.thoughtFormulas ?? createEmptyThoughtFormulas();
    const reapplied = redoFormulasSnapshot(current);
    if (!reapplied) return;
    setProject((prev) => (prev ? { ...prev, thoughtFormulas: reapplied } : prev));
  }, [redoFormulasSnapshot]);

  const ensureThoughtFormulas = useCallback((): ThoughtFormulasDocument => {
    return projectRef.current?.thoughtFormulas ?? createEmptyThoughtFormulas();
  }, []);

  const handleCreateQuestion = useCallback(
    (name: string) => {
      flushLiveDraftsSync();
      if (projectRef.current?.thoughtFormulasParseError) {
        lastAppliedRouteRef.current = "thoughts";
        setViewMode("formulas");
        navigateRoute("thoughts");
        return;
      }
      const doc = ensureThoughtFormulas();
      const baseSlug = slugifyFormulaId(name) || `question_${doc.questions.length + 1}`;
      const existing = new Set(doc.questions.map((q) => q.question_id.toLowerCase()));
      let qId = isValidFormulaId(baseSlug) ? baseSlug : `question_${doc.questions.length + 1}`;
      let suffix = 2;
      while (existing.has(qId.toLowerCase())) {
        qId = `${baseSlug}_${suffix}`;
        suffix += 1;
      }
      const next: ThoughtFormulasDocument = {
        ...doc,
        questions: [
          ...doc.questions,
          {
            question_id: qId,
            question_name: name.trim(),
            question_text: "",
            combinations: [],
            canvas: createEmptyQuestionCanvas(),
          },
        ],
      };
      handleFormulasChange(next);
      setActiveQuestionId(qId);
      lastAppliedRouteRef.current = "thoughts";
      setViewMode("formulas");
      navigateRoute("thoughts");
    },
    [ensureThoughtFormulas, handleFormulasChange, navigateRoute]
  );

  const handleResetCorruptFormulas = useCallback(() => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            thoughtFormulas: createEmptyThoughtFormulas(),
            thoughtFormulasParseError: undefined,
          }
        : prev
    );
  }, []);

  const handleRenameQuestion = useCallback(
    (questionId: string, newName: string) => {
      flushLiveDraftsSync();
      const doc = projectRef.current?.thoughtFormulas;
      if (!doc) return;
      handleFormulasChange({
        ...doc,
        questions: doc.questions.map((q) =>
          q.question_id === questionId ? { ...q, question_name: newName } : q
        ),
      });
    },
    [handleFormulasChange]
  );

  const handleDeleteQuestion = useCallback(
    (questionId: string) => {
      flushLiveDraftsSync();
      const doc = projectRef.current?.thoughtFormulas;
      if (!doc) return;
      const nextQuestions = doc.questions.filter((q) => q.question_id !== questionId);
      handleFormulasChange({ ...doc, questions: nextQuestions });
      setActiveQuestionId((prev) =>
        prev === questionId ? (nextQuestions[0]?.question_id ?? null) : prev
      );
      if (nextQuestions.length === 0 && viewMode === "formulas") {
        lastScriptViewModeRef.current = "diagram";
        lastAppliedRouteRef.current = "script";
        setViewMode("diagram");
        navigateRoute("script");
      }
    },
    [handleFormulasChange, viewMode, navigateRoute]
  );

  const dialoguePathsMissingStart = useMemo(() => {
    const missing = new Set<string>();
    for (const f of Object.values(project?.files ?? {})) {
      if (f.pendingDelete) continue;
      if (!f.sections.some((s) => s.title.trim() === "start")) {
        missing.add(f.repoPath);
      }
    }
    return missing;
  }, [project?.files]);

  /**
   * Live local drafts: every visual edit re-emits the `.dialogue` view here, so
   * Split mode and the `.dialogue` drawer always show the newest uncommitted
   * text without touching GitHub.
   */
  const draftTexts = useMemo(() => {
    if (!project) return {};
    return collectDraftTexts(project, driverRegistry.getActiveDialect());
  }, [project]);
  /** Live `.dialogue` text keyed by normalized repo path (token-sync linter). */
  const dialogueContentsByPath = useMemo(() => {
    const map: Record<string, string> = {};
    if (!project) return map;
    for (const f of Object.values(project.files)) {
      if (f.pendingDelete) continue;
      const text = draftTexts[f.fileId] ?? f.baselineText;
      if (typeof text === "string") {
        const key = f.repoPath.replace(/\\/g, "/");
        map[key] = text;
      }
    }
    return map;
  }, [project, draftTexts]);

  const thoughtFormulasQuestions = useMemo(() => {
    const doc = project?.thoughtFormulas;
    if (!doc) return [];
    const diags = lintThoughtFormulas(doc, mapKnownFiles, {
      dialoguePathsMissingStart,
      knownSpeakers: castSpeakerNames,
      castEntries: castTokenEntries,
      dialogueContentsByPath,
    });
    const warningsByQ = new Map<string, number>();
    for (const d of diags) {
      if (d.questionId) {
        warningsByQ.set(d.questionId, (warningsByQ.get(d.questionId) ?? 0) + 1);
      }
    }
    return doc.questions.map((q) => ({
      question_id: q.question_id,
      question_name: q.question_name,
      recipeCount: q.combinations.length,
      warningCount: warningsByQ.get(q.question_id) ?? 0,
    }));
  }, [
    project?.thoughtFormulas,
    mapKnownFiles,
    dialoguePathsMissingStart,
    castSpeakerNames,
    castTokenEntries,
    dialogueContentsByPath,
  ]);

  const getDialogueFormulaRefs = useCallback(
    (repoPath: string) => {
      const doc = projectRef.current?.thoughtFormulas;
      if (!doc) return [];
      return findQuestionsReferencingDialogue(doc, repoPath);
    },
    []
  );

  const activeFile =
    project && activeFileId ? (project.files[activeFileId] ?? null) : null;
  liveFileRef.current = activeFile;

  const activeStagedNodes: readonly StagedNode[] = activeFileId
    ? (stagedNodesByFile[activeFileId] ?? [])
    : [];

  const handleUndo = useCallback(() => {
    flushLiveDraftsSync();
    const current = liveFileRef.current;
    if (!activeFileId || !current) return;
    const currentStaged = liveStagedRef.current[activeFileId] ?? [];
    const restored = undoSnapshot(activeFileId, {
      ast: current,
      stagedNodes: currentStaged,
      manualPositions: liveManualPositionsRef.current,
    });
    if (!restored) return;
    const affected = findAffectedBeatUid(current, restored.ast);
    if (affected) {
      setArrivalBeat((prev) => ({ uid: affected, nonce: (prev?.nonce ?? 0) + 1 }));
    }
    setProject((prev) => {
      if (!prev || !prev.files[activeFileId]) return prev;
      return { ...prev, files: { ...prev.files, [activeFileId]: restored.ast } };
    });
    setStagedNodesByFile((prev) => ({
      ...prev,
      [activeFileId]: [...restored.stagedNodes],
    }));
    if (restored.manualPositions !== undefined) {
      setManualPositionsByFile((prev) => ({
        ...prev,
        [activeFileId]: { ...restored.manualPositions },
      }));
    }
  }, [activeFileId, undoSnapshot]);

  const handleRedo = useCallback(() => {
    flushLiveDraftsSync();
    const current = liveFileRef.current;
    if (!activeFileId || !current) return;
    const currentStaged = liveStagedRef.current[activeFileId] ?? [];
    const reapplied = redoSnapshot(activeFileId, {
      ast: current,
      stagedNodes: currentStaged,
      manualPositions: liveManualPositionsRef.current,
    });
    if (!reapplied) return;
    const affected = findAffectedBeatUid(current, reapplied.ast);
    if (affected) {
      setArrivalBeat((prev) => ({ uid: affected, nonce: (prev?.nonce ?? 0) + 1 }));
    }
    setProject((prev) => {
      if (!prev || !prev.files[activeFileId]) return prev;
      return { ...prev, files: { ...prev.files, [activeFileId]: reapplied.ast } };
    });
    setStagedNodesByFile((prev) => ({
      ...prev,
      [activeFileId]: [...reapplied.stagedNodes],
    }));
    if (reapplied.manualPositions !== undefined) {
      setManualPositionsByFile((prev) => ({
        ...prev,
        [activeFileId]: { ...reapplied.manualPositions },
      }));
    }
  }, [activeFileId, redoSnapshot]);

  const handleDetachNode = useCallback(
    (targetUid: string, position: { x: number; y: number }) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) return;
      const result = detachNodeSafely(before, targetUid);
      if (!result.detached || result.beats.length === 0) return;
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
      const newStaged: StagedNode = {
        id: `staged_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        position,
        beats: result.beats,
        ...(result.sourceLabel ? { sourceLabel: result.sourceLabel } : {}),
      };
      setProject((prev) => {
        if (!prev || !prev.files[activeFileId]) return prev;
        return { ...prev, files: { ...prev.files, [activeFileId]: result.file } };
      });
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: [...(prev[activeFileId] ?? []), newStaged],
      }));
      notify({
        kind: "staged",
        title: "Detached to staging",
        detail: result.sourceLabel,
        undoable: true,
        target: { repoPath: before.repoPath },
      });
    },
    [activeFileId, recordSnapshot, notify]
  );

  const handlePromoteStagedNode = useCallback(
    (
      stagedId: string,
      anchor: { sourceBeatUid: string; sourceHandle?: string | null }
    ) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) return;
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      const target = currentStaged.find((s) => s.id === stagedId);
      if (!target) return;
      const nextAst = insertBeatsAtAnchor(before, {
        sourceBeatUid: anchor.sourceBeatUid,
        sourceHandle: anchor.sourceHandle ?? null,
        beats: target.beats,
      });
      if (nextAst === before) return;
      recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
      setProject((prev) => {
        if (!prev || !prev.files[activeFileId]) return prev;
        return { ...prev, files: { ...prev.files, [activeFileId]: nextAst } };
      });
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: (prev[activeFileId] ?? []).filter((s) => s.id !== stagedId),
      }));
      notify({
        kind: "created",
        title: "Promoted staged card",
        detail: target.sourceLabel,
        target: {
          repoPath: nextAst.repoPath,
          beatUid: target.beats[0]?.uid,
          lineNumber: estimateBeatLineNumber(nextAst, target.beats[0]?.uid),
        },
      });
    },
    [activeFileId, recordSnapshot, notify]
  );

  const handleUpdateStagedNode = useCallback(
    (stagedId: string, beats: BeatNode[]) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) return;
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      recordSnapshot(
        activeFileId,
        { ast: before, stagedNodes: currentStaged },
        { coalesceKey: `staged:${stagedId}` }
      );
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: (prev[activeFileId] ?? []).map((s) =>
          s.id === stagedId ? { ...s, beats } : s
        ),
      }));
    },
    [activeFileId, recordSnapshot]
  );

  const handleRemoveStagedNode = useCallback(
    (stagedId: string) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) return;
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: (prev[activeFileId] ?? []).filter((s) => s.id !== stagedId),
      }));
    },
    [activeFileId, recordSnapshot]
  );

  const handleClearStagedNodes = useCallback(() => {
    const before = liveFileRef.current;
    if (!activeFileId || !before) return;
    const currentStaged = liveStagedRef.current[activeFileId] ?? [];
    if (currentStaged.length === 0) return;
    recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
    setStagedNodesByFile((prev) => ({ ...prev, [activeFileId]: [] }));
  }, [activeFileId, recordSnapshot]);

  const handleMoveStagedNode = useCallback(
    (stagedId: string, position: { x: number; y: number }) => {
      if (!activeFileId) return;
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: (prev[activeFileId] ?? []).map((s) =>
          s.id === stagedId ? { ...s, position } : s
        ),
      }));
    },
    [activeFileId]
  );

  const handleUpdateManualPositions = useCallback(
    (updates: Record<string, { x: number; y: number }>) => {
      if (!activeFileId) return;
      setManualPositionsByFile((prev) => ({
        ...prev,
        [activeFileId]: {
          ...(prev[activeFileId] ?? {}),
          ...updates,
        },
      }));
    },
    [activeFileId]
  );

  const handleClearManualPositions = useCallback(() => {
    if (!activeFileId) return;
    setManualPositionsByFile((prev) => ({
      ...prev,
      [activeFileId]: {},
    }));
  }, [activeFileId]);

  const handlePruneManualPositions = useCallback(
    (staleNodeIds: readonly string[]) => {
      if (!activeFileId) return;
      const stale = new Set(staleNodeIds);
      setManualPositionsByFile((prev) => {
        const current = prev[activeFileId];
        if (!current) return prev;
        const next = Object.fromEntries(
          Object.entries(current).filter(([id]) => !stale.has(id))
        );
        if (Object.keys(next).length === Object.keys(current).length) {
          return prev;
        }
        return { ...prev, [activeFileId]: next };
      });
    },
    [activeFileId]
  );

  const handleBatchDuplicate = useCallback(
    (
      selected: readonly { id: string; position: { x: number; y: number } }[]
    ): string[] => {
      const before = liveFileRef.current;
      if (!activeFileId || !before || selected.length === 0) return [];
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      const posById = new Map(selected.map((s) => [s.id, s.position]));

      const spawned: StagedNode[] = [];
      let seq = 0;

      // Clone any selected staged nodes directly in memory.
      for (const item of selected) {
        if (!isStagedNodeId(item.id)) continue;
        const existing = currentStaged.find((s) => s.id === item.id);
        if (!existing) continue;
        seq += 1;
        spawned.push({
          id: `staged_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 5)}`,
          position: { x: item.position.x + 48, y: item.position.y + 48 },
          beats: existing.beats.map((b) => ({ ...b })),
          ...(existing.sourceLabel ? { sourceLabel: existing.sourceLabel } : {}),
        });
      }

      // Clone selected CST nodes without touching `before` (0 edited).
      const cstIds = selected
        .map((s) => s.id)
        .filter((id) => !isStagedNodeId(id));
      const clonedCst = cloneNodesForStaging(before, cstIds);
      for (const item of clonedCst) {
        seq += 1;
        const basePos = posById.get(item.targetUid) ?? { x: 120, y: 120 };
        spawned.push({
          id: `staged_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 5)}`,
          position: { x: basePos.x + 48, y: basePos.y + 48 },
          beats: item.beats,
          ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
        });
      }

      if (spawned.length === 0) return [];
      recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: [...(prev[activeFileId] ?? []), ...spawned],
      }));
      return spawned.map((s) => s.id);
    },
    [activeFileId, recordSnapshot]
  );

  const handleBatchDetach = useCallback(
    (
      selected: readonly { id: string; position: { x: number; y: number } }[]
    ): { detachedCount: number; skippedProtectedStart: boolean } => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) {
        return { detachedCount: 0, skippedProtectedStart: false };
      }
      const cstIds = selected
        .map((s) => s.id)
        .filter((id) => !isStagedNodeId(id));
      if (cstIds.length === 0) {
        return { detachedCount: 0, skippedProtectedStart: false };
      }
      const res = batchDetachNodesSafely(before, cstIds);
      if (res.detachedItems.length === 0) {
        return {
          detachedCount: 0,
          skippedProtectedStart: res.skippedProtectedStart,
        };
      }
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      const posById = new Map(selected.map((s) => [s.id, s.position]));
      const spawned: StagedNode[] = res.detachedItems.map((item, idx) => {
        const pos = posById.get(item.targetUid) ?? { x: 120, y: 120 };
        return {
          id: `staged_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
          position: { x: pos.x + 24, y: pos.y + 24 },
          beats: item.beats,
          ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
        };
      });
      recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
      setProject((prev) => {
        if (!prev || !prev.files[activeFileId]) return prev;
        return { ...prev, files: { ...prev.files, [activeFileId]: res.file } };
      });
      setStagedNodesByFile((prev) => ({
        ...prev,
        [activeFileId]: [...(prev[activeFileId] ?? []), ...spawned],
      }));
      return {
        detachedCount: spawned.length,
        skippedProtectedStart: res.skippedProtectedStart,
      };
    },
    [activeFileId, recordSnapshot]
  );

  const handleBatchDelete = useCallback(
    (
      selectedIds: readonly string[]
    ): {
      deletedCount: number;
      nestedBeatsDeleted: number;
      skippedProtectedStart: boolean;
    } => {
      const before = liveFileRef.current;
      if (!activeFileId || !before) {
        return {
          deletedCount: 0,
          nestedBeatsDeleted: 0,
          skippedProtectedStart: false,
        };
      }
      const currentStaged = liveStagedRef.current[activeFileId] ?? [];
      const stagedIds = new Set(selectedIds.filter(isStagedNodeId));
      const cstIds = selectedIds.filter((id) => !isStagedNodeId(id));

      const res = batchDeleteNodesSafely(before, cstIds);
      const removedStagedCount = currentStaged.filter((s) =>
        stagedIds.has(s.id)
      ).length;

      if (removedStagedCount === 0 && res.deletedCount === 0) {
        return {
          deletedCount: 0,
          nestedBeatsDeleted: 0,
          skippedProtectedStart: res.skippedProtectedStart,
        };
      }

      recordSnapshot(activeFileId, { ast: before, stagedNodes: currentStaged });
      if (res.deletedCount > 0) {
        setProject((prev) => {
          if (!prev || !prev.files[activeFileId]) return prev;
          return { ...prev, files: { ...prev.files, [activeFileId]: res.file } };
        });
      }
      if (removedStagedCount > 0) {
        setStagedNodesByFile((prev) => ({
          ...prev,
          [activeFileId]: (prev[activeFileId] ?? []).filter(
            (s) => !stagedIds.has(s.id)
          ),
        }));
      }
      const totalDeleted = res.deletedCount + removedStagedCount;
      notify({
        kind: "deleted",
        title: `Deleted ${totalDeleted} ${totalDeleted === 1 ? "node" : "nodes"}`,
        undoable: true,
        target: { repoPath: before.repoPath },
      });
      return {
        deletedCount: totalDeleted,
        nestedBeatsDeleted: res.nestedBeatsDeleted,
        skippedProtectedStart: res.skippedProtectedStart,
      };
    },
    [activeFileId, recordSnapshot, notify]
  );

  const canUndo =
    viewMode === "formulas"
      ? canUndoFormulas
      : viewMode === "map"
        ? canUndoMap
        : canUndoScript;
  const canRedo =
    viewMode === "formulas"
      ? canRedoFormulas
      : viewMode === "map"
        ? canRedoMap
        : canRedoScript;
  const handleActiveUndo =
    viewMode === "formulas"
      ? handleFormulasUndo
      : viewMode === "map"
        ? handleMapUndo
        : handleUndo;
  const handleActiveRedo =
    viewMode === "formulas"
      ? handleFormulasRedo
      : viewMode === "map"
        ? handleMapRedo
        : handleRedo;

  const handleActiveQuestionIdChange = useCallback((questionId: string) => {
    flushLiveDraftsSync();
    setActiveQuestionId(questionId);
  }, []);

  const handleSelectWorkspace = useCallback(
    (ws: "script" | "map" | "thoughts") => {
      flushLiveDraftsSync();
      if (isCompact) closeOverlay();
      lastAppliedRouteRef.current = ws;
      if (ws === "script") {
        const target = lastScriptViewModeRef.current;
        setViewMode(isMobile && target === "split" ? "diagram" : target);
      } else if (ws === "map") {
        ensureFolioMap();
        setViewMode("map");
      } else {
        setViewMode("formulas");
      }
      navigateRoute(ws);
    },
    [isCompact, isMobile, closeOverlay, ensureFolioMap, navigateRoute]
  );

  const handleOpenTagBank = useCallback(() => {
    flushLiveDraftsSync();
    setFocusMode(false);
    if (isCompact) closeOverlay();
    lastAppliedRouteRef.current = "thoughts";
    setViewMode("formulas");
    navigateRoute("thoughts");
    setTagBankRequestNonce((n) => n + 1);
  }, [isCompact, closeOverlay, navigateRoute]);

  const handleOpenFilesGallery = useCallback(() => {
    flushLiveDraftsSync();
    lastAppliedRouteRef.current = "files";
    navigateRoute("files");
    if (isCompact) closeOverlay();
  }, [navigateRoute, isCompact, closeOverlay]);

  const handleExitFilesGallery = useCallback(() => {
    const targetRoute: StudioPage =
      viewMode === "map"
        ? "map"
        : viewMode === "formulas"
          ? "thoughts"
          : "script";
    lastAppliedRouteRef.current = targetRoute;
    navigateRoute(targetRoute, { replace: true });
    if (isCompact) closeOverlay();
  }, [viewMode, navigateRoute, isCompact, closeOverlay]);

  const handleOpenScriptFromGallery = useCallback(
    (fileId: string) => {
      flushLiveDraftsSync();
      setActiveFileId(fileId);
      const target = lastScriptViewModeRef.current;
      setViewMode(isMobile && target === "split" ? "diagram" : target);
      lastAppliedRouteRef.current = "script";
      navigateRoute("script");
      if (isCompact) closeOverlay();
    },
    [isMobile, isCompact, closeOverlay, navigateRoute]
  );

  const handleSelectFileFromSidebar = useCallback(
    (fileId: string) => {
      flushLiveDraftsSync();
      setActiveFileId(fileId);
      // Clicking a script row from ANY workspace (map/thoughts/files) jumps
      // straight to `#/script`; already-on-script clicks only select the file
      // so split/debug sub-modes stay intact. Sidebar pill switching remains
      // independent so files can still be dragged onto a map/thought canvas.
      const onScriptRoute =
        routePage === "script" &&
        viewMode !== "map" &&
        viewMode !== "formulas";
      if (!onScriptRoute) {
        const target = lastScriptViewModeRef.current;
        setViewMode(isMobile && target === "split" ? "diagram" : target);
        lastAppliedRouteRef.current = "script";
        navigateRoute("script");
        if (isCompact) closeOverlay();
      }
    },
    [routePage, viewMode, isMobile, isCompact, closeOverlay, navigateRoute]
  );

  const activeContextLabel = useMemo(() => {
    if (routePage === "files") return "File System";
    if (viewMode === "formulas") {
      const qs = project?.thoughtFormulas?.questions ?? [];
      const activeQ =
        (activeQuestionId ? qs.find((q) => q.question_id === activeQuestionId) : null) ??
        qs[0] ??
        null;
      return activeQ ? activeQ.question_name || activeQ.question_id : "Thoughts";
    }
    if (viewMode === "map") {
      const mapDoc = activeMapPath ? project?.folioMaps?.[activeMapPath] : null;
      return mapDoc?.title || activeMapPath?.split("/").pop() || "Story Map";
    }
    return activeFile?.fileName ? activeFile.fileName.replace(/\.dialogue$/i, "") : null;
  }, [routePage, viewMode, project?.thoughtFormulas?.questions, activeQuestionId, activeMapPath, project?.folioMaps, activeFile?.fileName]);

  /**
   * Global undo chords. The inline editors are React-controlled and bound to
   * the CST, so native browser undo (which only knows the textarea's own
   * buffer) is intercepted everywhere — including inside inputs — and replaced
   * by the coalesced history for the ACTIVE view (`.foliomap` in Map view,
   * `thought_formulas.folioformula` in Formulas view, active `.dialogue` script
   * in Diagram/Split/Debug). Never leaks across views.
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !project || publishOpen || featuresOpen || tagsModalOpen) return;
      if ((viewMode === "map" || viewMode === "formulas" || routePage === "files") && isEditableTarget(e.target)) return;
      const key = e.key.toLowerCase();
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = (key === "z" && e.shiftKey) || key === "y";
      if (!isUndo && !isRedo) return;
      e.preventDefault();
      if (isUndo) handleActiveUndo();
      else handleActiveRedo();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [project, publishOpen, featuresOpen, tagsModalOpen, viewMode, routePage, handleActiveUndo, handleActiveRedo]);

  // Perf note: the whole-workspace passes below (CST diff index + dialect
  // lint) are O(all files). They MUST read the live project: warning chips and
  // change highlights feed the exact boxes the layout engine measures — any
  // deferred snapshot lands one commit after the Rearranger commits spacing
  // and yields phantom overlaps (MN-03 regression, bisected 2026-12-18).
  // Typing cadence is already capped by the 160 ms inline-edit debounce.
  const changesIndex = useMemo(
    () =>
      buildWorkspaceChangesIndex(
        project,
        driverRegistry.getActiveDialect()
      ),
    [project]
  );
  const editedCount = changesIndex.editedFileCount;
  const galleryDirtyFileIds = useMemo(
    () => new Set(changesIndex.files.map((f) => f.fileId)),
    [changesIndex]
  );

  // ---- Local draft autosave (IndexedDB, scoped per `repo::branch`) ----------
  const draftDialect = useMemo(() => driverRegistry.getActiveDialect(), []);
  const draftScopeKey = useMemo(
    () =>
      !project
        ? null
        : isSandbox
          ? LOCAL_SANDBOX_SCOPE_KEY
          : buildDraftScopeKey(project.repoSlug, project.branch),
    [project, isSandbox]
  );
  const handleHydrateDraft = useCallback((draft: WorkspaceDraftRecord) => {
    const restored = projectFromSnapshot(draft.working);
    setProject(restored);
    // Selections must survive: active script/map may be gone from the draft.
    setActiveFileId((prev) => {
      const file = prev ? restored.files[prev] : undefined;
      if (file && !file.pendingDelete) return prev;
      return (
        Object.values(restored.files)
          .filter((f) => !f.pendingDelete)
          .sort((a, b) => a.repoPath.localeCompare(b.repoPath))[0]?.fileId ??
        null
      );
    });
    setActiveMapPathRaw((prev) =>
      prev && restored.folioMaps?.[prev]
        ? prev
        : Object.keys(restored.folioMaps ?? {})[0] ?? null
    );
  }, []);
  const {
    draftStatus,
    lastSavedAt,
    saveDraftNow,
    clearDraft,
    storageAvailable: draftStorageAvailable,
  } = useWorkspaceDraftPersistence({
    project,
    scopeKey: draftScopeKey,
    isDirty: editedCount > 0,
    dialect: draftDialect,
    notify,
    onHydrateDraft: handleHydrateDraft,
  });

  // Unload warning only when something genuinely can't be recovered: staged
  // canvas nodes are not part of the draft, and file edits are unsafe while
  // the draft store is erroring or unavailable. Otherwise refresh is silent.
  const draftFlushSafe = draftStorageAvailable && draftStatus !== "error";
  useEffect(() => {
    const needsGuard =
      totalStagedCount > 0 || (editedCount > 0 && !draftFlushSafe);
    if (!needsGuard) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [totalStagedCount, editedCount, draftFlushSafe]);

  const diagnostics = useMemo(() => {
    // LIVE project (see note above): chip content feeds layout measurement.
    if (!project || !schema) return [];
    return driverRegistry.getActiveDialect().lintWorkspace(project, schema);
  }, [project, schema]);

  const teleportNonceRef = useRef(0);
  const [teleportRequest, setTeleportRequest] =
    useState<WhiteboardTeleportRequest | null>(null);

  // Story Map → Thought Connections teleport for a `branch_links` picker.
  const branchLinkNonceRef = useRef(0);
  const [branchLinkFocus, setBranchLinkFocus] = useState<{
    dialoguePath: string;
    nonce: number;
  } | null>(null);

  const handleTeleportToTarget = useCallback(
    (target: TeleportTarget) => {
      if (!project) return;
      const normalize = (p: string) =>
        p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      const wanted = normalize(target.repoPath);
      const match = Object.values(project.files).find(
        (f) => normalize(f.repoPath) === wanted
      );
      if (!match) return;
      setActiveFileId(match.fileId);
      if (
        routePage === "files" ||
        viewMode === "debug" ||
        viewMode === "map" ||
        viewMode === "formulas"
      ) {
        lastScriptViewModeRef.current = "diagram";
        lastAppliedRouteRef.current = "script";
        setViewMode("diagram");
        navigateRoute("script");
      }
      teleportNonceRef.current += 1;
      setTeleportRequest({
        fileId: match.fileId,
        beatUid: target.beatUid,
        sectionTitle: target.sectionTitle,
        lineNumber: target.lineNumber,
        nonce: teleportNonceRef.current,
      });
    },
    [project, viewMode, routePage, navigateRoute]
  );

  /** Read-only Story Map teleport: open Thought Connections focused on the
   *  `.dialogue` path's Next Question (`branch_links`) picker. */
  const handleOpenBranchLink = useCallback(
    (dialoguePath: string) => {
      const norm = dialoguePath
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .replace(/^(\.\/)+/, "")
        .replace(/\/+$/, "");
      if (!norm) return;
      flushLiveDraftsSync();
      const formulas = projectRef.current?.thoughtFormulas;
      const owner = formulas?.questions.find((q) =>
        q.combinations.some(
          (r) =>
            r.dialoguePath
              .trim()
              .replace(/\\/g, "/")
              .replace(/^\/+/, "")
              .replace(/^(\.\/)+/, "")
              .replace(/\/+$/, "") === norm
        )
      );
      if (owner) setActiveQuestionId(owner.question_id);
      branchLinkNonceRef.current += 1;
      setBranchLinkFocus({
        dialoguePath: norm,
        nonce: branchLinkNonceRef.current,
      });
      lastAppliedRouteRef.current = "thoughts";
      setViewMode("formulas");
      navigateRoute("thoughts");
    },
    [navigateRoute]
  );

  /** `branch_links` paths whose Next Question targets a Question being deleted. */
  const getQuestionBranchLinkPaths = useCallback(
    (questionId: string) =>
      countQuestionIncomingBranchLinks(
        projectRef.current?.thoughtFormulas,
        questionId
      ),
    []
  );

  /** True when a `.dialogue` file is registered as a branch continuation. */
  const isBranchLinkedFile = useCallback((repoPath: string) => {
    const links = projectRef.current?.thoughtFormulas?.branch_links;
    if (!links) return false;
    const norm = repoPath
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/^(\.\/)+/, "")
      .replace(/\/+$/, "");
    return Boolean(links[norm]?.next_question_id);
  }, []);

  const handleJumpToTagOccurrence = useCallback(
    (occ: { filePath: string; beatUid: string; sectionTitle: string | null; lineNumber: number }) => {
      setTagsModalOpen(false);
      handleTeleportToTarget({
        repoPath: occ.filePath,
        beatUid: occ.beatUid,
        sectionTitle: occ.sectionTitle,
        lineNumber: occ.lineNumber,
      });
    },
    [handleTeleportToTarget]
  );

  const handleRevertFile = useCallback(
    (fileId: string) => {
      const source = projectRef.current;
      if (fileId === "thought-formulas") {
        if (!source?.thoughtFormulas) return;
        recordFormulasSnapshot(source.thoughtFormulas);
        const restored = source.thoughtFormulasBaseline
          ? parseThoughtFormulas(source.thoughtFormulasBaseline)
          : undefined;
        setProject((prev) =>
          prev ? { ...prev, thoughtFormulas: restored } : prev
        );
        // Re-select a surviving baseline question (or clear the stale id) so
        // the workspace never points at a question the revert just removed.
        const restoredQuestions = restored?.questions ?? [];
        setActiveQuestionId((prev) =>
          prev && restoredQuestions.some((q) => q.question_id === prev)
            ? prev
            : restoredQuestions[0]?.question_id ?? null
        );
        if (restoredQuestions.length === 0 && viewMode === "formulas") {
          lastScriptViewModeRef.current = "diagram";
          lastAppliedRouteRef.current = "script";
          setViewMode("diagram");
          navigateRoute("script");
        }
        return;
      }
      // Workspace cast (`characters.foliocast`) parity revert: restore the
      // synced registry from `characterRegistryBaseline`; a never-published
      // cast file reverts to "no registry" (empty registries are not tracked).
      if (fileId === "cast") {
        const baseline = source?.characterRegistryBaseline;
        if (baseline === undefined) {
          if (!source?.characterRegistry) return;
          setProject((p) => (p ? { ...p, characterRegistry: undefined } : p));
          return;
        }
        const restored = parseCharacterRegistry(baseline);
        setProject((p) => (p ? { ...p, characterRegistry: restored } : p));
        return;
      }
      // Structured line tags (`tags.foliotags`) parity revert.
      if (fileId === "line-tags") {
        const baseline = source?.lineTagsBaseline;
        if (baseline === undefined) {
          if (!source?.lineTags) return;
          setProject((p) => (p ? { ...p, lineTags: undefined } : p));
          return;
        }
        const restored = parseLineTags(baseline);
        setProject((p) => (p ? { ...p, lineTags: restored } : p));
        return;
      }
      // Story map (`*.foliomap`) revert parity: restore the synced baseline
      // map; a never-published map is removed (equivalent to discarding it).
      if (fileId.startsWith("map:")) {
        const mapPath = fileId.slice("map:".length);
        const baseline = source?.folioMapsBaseline?.[mapPath];
        clearMapHistory(mapPath);
        if (baseline === undefined) {
          if (!source?.folioMaps?.[mapPath]) return;
          const survivors = Object.keys(source.folioMaps)
            .filter((p) => p !== mapPath)
            .sort();
          setProject((prev) => {
            if (!prev?.folioMaps?.[mapPath]) return prev;
            const rest = { ...prev.folioMaps };
            delete rest[mapPath];
            return { ...prev, folioMaps: rest };
          });
          setActiveMapPathRaw((cur) =>
            cur === null || cur === mapPath ? (survivors[0] ?? null) : cur
          );
          if (survivors.length === 0 && viewMode === "map") {
            lastScriptViewModeRef.current = "diagram";
            lastAppliedRouteRef.current = "script";
            setViewMode("diagram");
            navigateRoute("script");
          }
          return;
        }
        const restored = parseFolioMap(baseline, mapPath);
        setProject((prev) =>
          prev
            ? {
                ...prev,
                folioMaps: { ...(prev.folioMaps ?? {}), [mapPath]: restored },
              }
            : prev
        );
        return;
      }
      const target = source?.files[fileId];
      if (!target) return;

      // "Undo delete" / pending-delete Revert: keep the file exactly as it was
      // before deletion (preserving any unsynced edits) and simply clear the
      // pendingDelete flag. Re-parsing `baselineText` here used to wipe local
      // edits — and for a newly created file (`baselineText: ""`) emptied it.
      if (target.pendingDelete) {
        recordSnapshot(fileId, {
          ast: target,
          stagedNodes: liveStagedRef.current[fileId] ?? [],
        });
        setProject((prev) => {
          const current = prev?.files[fileId];
          if (!prev || !current) return prev ?? null;
          return {
            ...prev,
            files: {
              ...prev.files,
              [fileId]: { ...current, pendingDelete: false },
            },
          };
        });
        return;
      }

      // A freshly created, still-local `.dialogue` file (baseline "") has no
      // synced baseline to revert to: discard it outright and re-select a
      // surviving script so the canvas never strands on a blank ghost file.
      if (isLocallyCreatedScript(target) || target.baselineText === undefined) {
        setProject((prev) => {
          if (!prev?.files[fileId]) return prev;
          const rest = { ...prev.files };
          delete rest[fileId];
          return { ...prev, files: rest };
        });
        setStagedNodesByFile((prev) => {
          if (!(fileId in prev)) return prev;
          const rest = { ...prev };
          delete rest[fileId];
          return rest;
        });
        setManualPositionsByFile((prev) => {
          if (!(fileId in prev)) return prev;
          const rest = { ...prev };
          delete rest[fileId];
          return rest;
        });
        clearScriptHistory(fileId);
        setActiveFileId((current) => {
          if (current !== fileId) return current;
          const survivors = Object.values(source.files)
            .filter((f) => f.fileId !== fileId && !f.pendingDelete)
            .sort((a, b) => a.repoPath.localeCompare(b.repoPath));
          return survivors[0]?.fileId ?? null;
        });
        return;
      }
      // Revert is now RECOVERABLE instead of history-wiping: push the
      // pre-revert {ast, stagedNodes} onto this file's stack as a discrete
      // (non-coalesced) step BEFORE rewriting to the synced baseline, so an
      // accidental click can be undone with Ctrl/Cmd+Z. The earlier edit
      // snapshots stay valid — the file still holds that edited AST until this
      // very moment, so the chain is continuous rather than orphaned.
      recordSnapshot(fileId, {
        ast: target,
        stagedNodes: liveStagedRef.current[fileId] ?? [],
      });
      setProject((prev) => {
        if (!prev) return prev;
        const current = prev.files[fileId];
        if (!current || current.baselineText === undefined) {
          return prev;
        }
        const rebased = driverRegistry.getActiveDialect().parseFile({
          fileId,
          folderId: current.folderId || DEFAULT_FOLDER_ID,
          folderSlug: fileFolderSlug(prev, current),
          fileName: current.fileName,
          repoPath: current.repoPath,
          baseBlobSha: current.baseBlobSha,
          rawText: current.baselineText,
        });
        return {
          ...prev,
          files: {
            ...prev.files,
            [fileId]: {
              ...rebased,
              baselineText: current.baselineText,
              // Reverting a soft-deleted script is "undo delete".
              pendingDelete: false,
            },
          },
        };
      });
    },
    [
      recordSnapshot,
      recordFormulasSnapshot,
      clearScriptHistory,
      viewMode,
      navigateRoute,
    ]
  );

  /**
   * Atomic Discard-All (ChangesPopover): one state rewrite restores every
   * tracked file + sidecar from the synced HEAD baseline, resets all undo/redo
   * stacks so reverted edits can't be re-done, and wipes the branch's local
   * IndexedDB draft.
   */
  const handleRevertAllToHead = useCallback(() => {
    const source = projectRef.current;
    if (!source) return;
    const reverted = revertWorkspaceToBaseline(
      source,
      driverRegistry.getActiveDialect()
    );
    clearAllHistory();
    setProject(reverted);
    setActiveFileId((prev) =>
      prev && reverted.files[prev]
        ? prev
        : Object.keys(reverted.files)[0] ?? null
    );
    setActiveMapPathRaw((prev) =>
      prev && reverted.folioMaps?.[prev]
        ? prev
        : Object.keys(reverted.folioMaps ?? {})[0] ?? null
    );
    if (viewMode === "map" && !reverted.folioMaps) {
      lastScriptViewModeRef.current = "diagram";
      lastAppliedRouteRef.current = "script";
      setViewMode("diagram");
      navigateRoute("script");
    }
    clearDraft();
    const shortSha = reverted.baseCommitSha?.slice(0, 7);
    notify({
      kind: "info",
      title: shortSha
        ? `Reverted all changes to ${reverted.branch} @ ${shortSha}`
        : "Reverted all changes to baseline",
      detail:
        "Every uncommitted script, map, cast, tag, and formula is back at HEAD.",
    });
  }, [clearAllHistory, clearDraft, notify, viewMode, navigateRoute]);

  /**
   * Sidebar file management. Renames keep the file open (the fileId never
   * changes; only fileName/repoPath move); deletes ride the `pendingDelete`
   * contract so ChangesPopover + push stay honest, with a graceful canvas
   * fallback when the active script is the one removed.
   */
  const handleRenameFile = useCallback((fileId: string, newName: string) => {
    setProject((p) => {
      if (!p) return p;
      try {
        return renameScriptFile(p, fileId, newName);
      } catch {
        // Sidebar validates first; a race (e.g. same name twice fast) no-ops.
        return p;
      }
    });
  }, []);

  const handleDeleteFile = useCallback(
    (fileId: string) => {
      let next: NarrativeProjectAST | null = null;
      setProject((p) => {
        if (!p) return p;
        try {
          next = deleteScriptFile(p, fileId);
          return next;
        } catch {
          return p;
        }
      });
      setActiveFileId((current) => {
        if (current !== fileId) return current;
        const survivors = Object.values(next?.files ?? {})
          .filter((f) => !f.pendingDelete)
          .sort((a, b) => a.repoPath.localeCompare(b.repoPath));
        return survivors[0]?.fileId ?? null;
      });
    },
    []
  );

  const handleDeleteFolder = useCallback(
    (folderId: string, mode: "move-to-default" | "delete-files") => {
      let next: NarrativeProjectAST | null = null;
      setProject((p) => {
        if (!p) return p;
        try {
          next = deleteCustomFolder(p, folderId, mode);
          return next;
        } catch {
          return p;
        }
      });
      if (mode !== "delete-files") return;
      setActiveFileId((current) => {
        if (!current) return current;
        const state = next ?? projectRef.current;
        if (!state) return current;
        const active = state.files[current];
        // Active file died with the folder → jump to the next live script.
        if (!active || active.pendingDelete) {
          const survivors = Object.values(state.files)
            .filter((f) => !f.pendingDelete)
            .sort((a, b) => a.repoPath.localeCompare(b.repoPath));
          return survivors[0]?.fileId ?? null;
        }
        return current;
      });
    },
    []
  );

  const handleCreateFolder = useCallback(
    (name: string, parentFolderId?: string | null) => {
      setProject((p) => {
        if (!p) return p;
        try {
          return createFolder(p, name, parentFolderId ?? null);
        } catch {
          return p;
        }
      });
    },
    []
  );

  const handleRenameFolder = useCallback((id: string, name: string) => {
    setProject((p) => {
      if (!p) return p;
      try {
        return renameCustomFolder(p, id, name);
      } catch {
        return p;
      }
    });
  }, []);

  const handleMoveFile = useCallback(
    (fileId: string, targetFolderId: string | null) => {
      setProject((p) => {
        if (!p) return p;
        try {
          return moveFileToFolder(p, fileId, targetFolderId);
        } catch {
          // Stale/malformed drag payload or folder vanished mid-drag: keep state.
          return p;
        }
      });
    },
    []
  );

  const handleMoveFolder = useCallback(
    (folderId: string, targetParentFolderId: string | null) => {
      setProject((p) => {
        if (!p) return p;
        try {
          return moveFolder(p, folderId, targetParentFolderId);
        } catch {
          return p;
        }
      });
    },
    []
  );

  const handleDuplicateFile = useCallback((fileId: string) => {
    setProject((p) => {
      if (!p) return p;
      try {
        return duplicateFile(p, fileId);
      } catch {
        return p;
      }
    });
  }, []);

  /**
   * Creates a new `.dialogue` file inside `folderId`. Accepts GitHub-style
   * slash paths (`week_1/jas/intro.dialogue`) by ensuring every missing
   * intermediate folder first, then placing the script in the deepest folder.
   */
  const handleCreateFile = useCallback((folderId: string, fileName: string) => {
    const source = projectRef.current;
    if (!source) return;
    const dialect = driverRegistry.getActiveDialect();

    let working = source;
    let targetFolderId = folderId || DEFAULT_FOLDER_ID;
    let leafName = fileName.trim();
    const cleanedInput = leafName.replace(/^\/+|\/+$/g, "");
    if (cleanedInput.includes("/")) {
      const segments = cleanedInput.split("/");
      const leaf = segments.pop()?.trim() ?? "";
      if (!leaf) return;
      try {
        const ensured = ensureFolderPath(
          working,
          segments,
          folderId || DEFAULT_FOLDER_ID
        );
        working = ensured.project;
        targetFolderId = ensured.folder.id;
      } catch {
        return;
      }
      leafName = leaf;
    }
    const finalName = enforceDialogueExtension(leafName);
    const folder =
      working.folders.find((f) => f.id === targetFolderId) ??
      working.folders.find((f) => f.isDefault || f.id === DEFAULT_FOLDER_ID) ??
      createDefaultFolder();
    const taken = Object.values(working.files)
      .filter((f) => f.folderId === folder.id && !f.pendingDelete)
      .map((f) => f.fileName);
    if (validateScriptFileName(finalName, taken)) return;

    const folderSlug = folder.isDefault ? "" : folder.slug;
    const repoPath = resolveScriptFileRepoPath(
      working.targetDialogueDir,
      folder,
      finalName
    );
    let fileId = `file_${Date.now()}`;
    let suffix = 1;
    while (working.files[fileId]) {
      fileId = `file_${Date.now()}_${suffix++}`;
    }
    const newFile = dialect.parseFile({
      fileId,
      folderId: folder.id,
      folderSlug,
      fileName: finalName,
      repoPath,
      baseBlobSha: null,
      rawText: "~ start\n\tNarrator: New scene.\n\t=> END\n",
      baselineText: "",
    });
    const next: NarrativeProjectAST = {
      ...working,
      files: { ...working.files, [fileId]: newFile },
    };
    setProject((prev) => (prev ? next : prev));
    setActiveFileId(fileId);
  }, []);

  /** Imports a `.dialogue` dropped from the OS into an explicit folder. */
  const handleImportFile = useCallback(
    (folderId: string, fileName: string, rawText: string) => {
      const dialect = driverRegistry.getActiveDialect();
      const finalName = enforceDialogueExtension(fileName.trim());
      setProject((prev) => {
        if (!prev) return prev;
        const folder =
          prev.folders.find((f) => f.id === folderId) ??
          prev.folders.find((f) => f.isDefault || f.id === DEFAULT_FOLDER_ID) ??
          createDefaultFolder();
        const taken = Object.values(prev.files)
          .filter((f) => f.folderId === folder.id && !f.pendingDelete)
          .map((f) => f.fileName);
        if (validateScriptFileName(finalName, taken)) return prev;
        const folderSlug = folder.isDefault ? "" : folder.slug;
        const repoPath = resolveScriptFileRepoPath(
          prev.targetDialogueDir,
          folder,
          finalName
        );
        let fileId = `file_${Date.now()}`;
        let suffix = 1;
        while (prev.files[fileId]) {
          fileId = `file_${Date.now()}_${suffix++}`;
        }
        const newFile = dialect.parseFile({
          fileId,
          folderId: folder.id,
          folderSlug,
          fileName: finalName,
          repoPath,
          baseBlobSha: null,
          rawText,
          baselineText: "",
        });
        return { ...prev, files: { ...prev.files, [fileId]: newFile } };
      });
    },
    []
  );

  /** Sticky-note edits from the whiteboard persist onto the script record. */
  const handleFolioNotesChange = useCallback(
    (fileId: string, notes: FolioNoteFile) => {
      setProject((p) => {
        if (!p) return p;
        const current = p.files[fileId];
        if (!current) return p;
        return {
          ...p,
          files: { ...p.files, [fileId]: { ...current, folioNotes: notes } },
        };
      });
    },
    []
  );

  // ── GitHub branch & sync clarity ───────────────────────────────────────────
  // All network work funnels through the repository driver port (the octokit
  // driver owns auth + endpoints); these handlers only sequence state so the
  // TopBar can always state WHICH branch is active and WHAT is pending.

  const plainGitHubError = (err: unknown): string =>
    formatGitHubSyncError(err, "pull").message;

  const refreshBranches = useCallback(async () => {
    if (!session) return;
    setBranchesLoading(true);
    setBranchesError(null);
    try {
      const list = await driverRegistry.getActiveRepository().listBranches(session);
      setBranches(list);
    } catch (err) {
      if (isAuthExpiredError(err)) {
        setBranchesError("GitHub session expired — reconnect, then reopen the branch picker.");
        setAuthExpiredNotice(true);
      } else {
        setBranchesError(`Could not load branches: ${plainGitHubError(err)}`);
      }
    } finally {
      setBranchesLoading(false);
    }
  }, [session]);

  const checkDrift = useCallback(async () => {
    const source = projectRef.current;
    if (!session || !source?.baseCommitSha) {
      setRemoteAhead(false);
      return;
    }
    try {
      const status = await driverRegistry
        .getActiveRepository()
        .checkUpstreamDrift(session, source.baseCommitSha);
      setRemoteAhead(status.hasDrift);
    } catch {
      // Drift probing is advisory: never block or nag on a failed check.
      setRemoteAhead(false);
    }
  }, [session]);

  useEffect(() => {
    if (!session) {
      setBranches([]);
      setRemoteAhead(false);
      return;
    }
    void refreshBranches();
    void checkDrift();
  }, [session, refreshBranches, checkDrift]);

  // Re-probe after anything that moves either side of the baseline.
  useEffect(() => {
    if (!session) return;
    void checkDrift();
  }, [session, project?.branch, project?.baseCommitSha, checkDrift]);

  // Light background poll so “Remote updates available” appears while a
  // writer leaves the tab open for a long session.
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => void checkDrift(), 90_000);
    return () => window.clearInterval(timer);
  }, [session, checkDrift]);

  /** Re-pull the tracked branch. Local drafts are DISCARDED (UI guards it). */
  const handlePullLatest = useCallback(async () => {
    const source = projectRef.current;
    if (!session || !source) return;
    setSyncBusy(true);
    try {
      const driver = driverRegistry.getActiveRepository();
      const pulled = await driver.pullWorkspace(session, source.targetDialogueDir);
      const files = buildFilesFromPull(driverRegistry.getActiveDialect(), pulled);
      const alreadyUpToDate = pulled.baseCommitSha === source.baseCommitSha;
      clearAllHistory();
      setProject((prev) =>
        prev
          ? {
              ...prev,
              baseCommitSha: pulled.baseCommitSha,
              targetDialogueDir: pulled.targetDialogueDir,
              folders: pulled.folders,
              files,
              metadataFiles: pulled.metadataFiles,
              ...buildProjectCast(pulled),
              ...(pulled.lineTags !== undefined
                ? buildProjectLineTags(pulled)
                : { lineTags: undefined, lineTagsBaseline: undefined }),
              ...buildProjectFolioMaps(pulled),
              ...buildProjectThoughtFormulas(pulled),
            }
          : prev
      );
      setSchema((prev) =>
        prev ? { ...prev, targetDialogueDir: pulled.targetDialogueDir } : prev
      );
      setRemoteAhead(false);
      // Clean pull replaced the workspace with HEAD — drop any saved draft for
      // this scope explicitly instead of relying on the clean-effect timing.
      clearDraft();
      notify({
        kind: "info",
        title: alreadyUpToDate
          ? `Already up to date with ${session.branch}`
          : `Pulled latest from ${session.branch}`,
        detail: alreadyUpToDate
          ? "No new commits on the remote."
          : `${pulled.files.length} file(s) refreshed from GitHub.`,
      });
    } catch (err) {
      if (isAuthExpiredError(err)) {
        setAuthExpiredNotice(true);
        notify({
          kind: "warning",
          title: "Pull failed — GitHub session expired",
          detail: "Nothing was changed locally. Reconnect, then try again.",
        });
      } else {
        notify({
          kind: "warning",
          title: `Pull from ${session.branch} failed`,
          detail: `${plainGitHubError(err)} · your workspace is unchanged.`,
        });
      }
    } finally {
      setSyncBusy(false);
    }
  }, [session, clearAllHistory, clearDraft, notify]);

  /**
   * Pull that KEEPS unpublished drafts: re-parses each file's synced baseline,
   * then folds GitHub's newest commits into the live drafts with the tested
   * CST-aware 3-way merger. Any true line conflict aborts the write entirely
   * — the workspace is never half-merged.
   */
  const handleMergePull = useCallback(async () => {
    const source = projectRef.current;
    if (!session || !source) return;
    setSyncBusy(true);
    try {
      const driver = driverRegistry.getActiveRepository();
      const dialect = driverRegistry.getActiveDialect();
      const pulled = await driver.pullWorkspace(session, source.targetDialogueDir);
      const remoteFiles = buildFilesFromPull(dialect, pulled);
      const baseFiles: NarrativeProjectAST["files"] = {};
      const slugById = new Map(source.folders.map((f) => [f.id, f.slug]));
      for (const [id, file] of Object.entries(source.files)) {
        if (file.baselineText === undefined) continue; // locally created: no base
        baseFiles[id] = dialect.parseFile({
          fileId: id,
          folderId: file.folderId,
          folderSlug: slugById.get(file.folderId) ?? "",
          fileName: file.fileName,
          repoPath: file.repoPath,
          baseBlobSha: file.baseBlobSha,
          rawText: file.baselineText,
        });
      }
      const merge = mergeProjectThreeWay(
        { ...source, files: baseFiles },
        { ...source, files: remoteFiles, baseCommitSha: pulled.baseCommitSha },
        source
      );
      if (merge.conflicts.length > 0) {
        const where = merge.conflicts
          .slice(0, 3)
          .map((c) => c.filePath.split("/").pop() ?? c.filePath)
          .join(", ");
        notify({
          kind: "warning",
          title: `Merge stopped — ${merge.conflicts.length} conflicting line${
            merge.conflicts.length === 1 ? "" : "s"
          }`,
          detail: `Nothing was changed locally. Both you and GitHub edited: ${where}${
            merge.conflicts.length > 3 ? "…" : ""
          }. Push your version, or use “Discard & Pull”.`,
        });
        return;
      }
      clearAllHistory();
      setProject((prev) =>
        prev
          ? {
              ...prev,
              baseCommitSha: pulled.baseCommitSha,
              targetDialogueDir: pulled.targetDialogueDir,
              folders: pulled.folders,
              metadataFiles: pulled.metadataFiles,
              files: merge.mergedFiles,
              // Cast merge is last-writer-wins: remote replaces the local
              // registry unless the local cast still has unpublished edits.
              ...(projectCastPending(prev) ? {} : buildProjectCast(pulled)),
              // Structured line tags follow the identical guard.
              ...(projectLineTagsPending(prev)
                ? {}
                : pulled.lineTags !== undefined
                  ? buildProjectLineTags(pulled)
                  : { lineTags: undefined, lineTagsBaseline: undefined }),
              // Story maps follow the identical guard.
              ...(projectFolioMapsPending(prev)
                ? {}
                : buildProjectFolioMaps(pulled)),
              // Thought formulas follow the identical guard.
              ...(projectThoughtFormulasPending(prev)
                ? {}
                : buildProjectThoughtFormulas(pulled)),
            }
          : prev
      );
      setSchema((prev) =>
        prev ? { ...prev, targetDialogueDir: pulled.targetDialogueDir } : prev
      );
      setRemoteAhead(false);
      notify({
        kind: "info",
        title: `Merged ${session.branch} — your ${editedCount} local ${
          editedCount === 1 ? "edit" : "edits"
        } kept`,
        detail:
          merge.autoRebasedPaths.length > 0
            ? `${merge.autoRebasedPaths.length} upstream change${
                merge.autoRebasedPaths.length === 1 ? "" : "s"
              } folded in · nothing lost.`
            : "Remote had no new content for your files.",
      });
    } catch (err) {
      if (isAuthExpiredError(err)) {
        setAuthExpiredNotice(true);
        notify({
          kind: "warning",
          title: "Merge failed — GitHub session expired",
          detail: "Nothing was changed locally. Reconnect, then try again.",
        });
      } else {
        notify({
          kind: "warning",
          title: "Merge & Pull failed",
          detail: `${plainGitHubError(err)} · your workspace is unchanged.`,
        });
      }
    } finally {
      setSyncBusy(false);
    }
  }, [session, editedCount, clearAllHistory, notify]);

  /** Switch the whole workspace to another remote branch (re-pull). */
  const handleSwitchBranch = useCallback(
    async (branchName: string) => {
      const source = projectRef.current;
      if (!session || !source || branchName === source.branch) return;
      const previousBranch = source.branch;
      // The switch pull replaces the whole workspace; capture whether that
      // discards local edits so the OLD branch's saved draft is deleted with
      // them (BranchMenu already made the user confirm "Discard & Switch").
      const hadLocalChanges =
        buildWorkspaceChangesIndex(source, driverRegistry.getActiveDialect())
          .editedFileCount > 0;
      setSyncBusy(true);
      try {
        const driver = driverRegistry.getActiveRepository();
        const nextSession: RepositorySession = { ...session, branch: branchName };
        const pulled = await driver.pullWorkspace(
          nextSession,
          source.targetDialogueDir
        );
        const files = buildFilesFromPull(driverRegistry.getActiveDialect(), pulled);
        clearAllHistory();
        setProject((prev) =>
          prev
            ? {
                ...prev,
                branch: branchName,
                baseCommitSha: pulled.baseCommitSha,
                targetDialogueDir: pulled.targetDialogueDir,
                folders: pulled.folders,
                files,
                metadataFiles: pulled.metadataFiles,
                ...buildProjectCast(pulled),
                ...(pulled.lineTags !== undefined
                  ? buildProjectLineTags(pulled)
                  : { lineTags: undefined, lineTagsBaseline: undefined }),
                ...buildProjectFolioMaps(pulled),
                ...buildProjectThoughtFormulas(pulled),
              }
            : prev
        );
        setSchema((prev) =>
          prev ? { ...prev, targetDialogueDir: pulled.targetDialogueDir } : prev
        );
        setSession(nextSession);
        setRemoteAhead(false);
        setActiveFileId((prev) => (prev && files[prev] ? prev : Object.keys(files)[0] ?? null));
        if (hadLocalChanges) {
          // Deleted by the confirmed Discard & Switch: a later return to the
          // old branch must not resurrect edits the user chose to throw away.
          clearDraft(
            isSandbox
              ? LOCAL_SANDBOX_SCOPE_KEY
              : buildDraftScopeKey(source.repoSlug, previousBranch)
          );
        }
        const params = new URLSearchParams(window.location.search);
        params.set("branch", branchName);
        if (pulled.targetDialogueDir) {
          params.set("dir", pulled.targetDialogueDir);
        } else {
          params.delete("dir");
        }
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}?${params.toString()}${window.location.hash}`
        );
        notify({
          kind: "info",
          title: `Switched to branch ${branchName}`,
          detail: `${pulled.files.length} file(s) pulled from ${session.owner}/${session.repo}.`,
        });
      } catch (err) {
        if (isAuthExpiredError(err)) {
          setAuthExpiredNotice(true);
          notify({
            kind: "warning",
            title: "Branch switch failed — GitHub session expired",
            detail: `Still on ${previousBranch}. Reconnect and try again.`,
          });
        } else {
          notify({
            kind: "warning",
            title: `Could not switch to ${branchName}`,
            detail: `${plainGitHubError(err)} · you stayed on ${previousBranch}.`,
          });
        }
      } finally {
        setSyncBusy(false);
      }
    },
    [session, clearAllHistory, clearDraft, isSandbox, notify]
  );

  /**
   * Create a remote branch from the CURRENT one and retarget the studio at it.
   * No re-pull happens: the new ref points at the same commit the workspace is
   * already baselined on, so unpublished drafts literally “come with you”.
   */
  const handleCreateBranch = useCallback(
    async (name: string) => {
      const source = projectRef.current;
      if (!session || !source) return;
      const baseBranch = source.branch;
      setSyncBusy(true);
      try {
        const driver = driverRegistry.getActiveRepository();
        const info = await driver.createBranch(session, name, baseBranch);
        setProject((prev) => (prev ? { ...prev, branch: info.name } : prev));
        setSession({ ...session, branch: info.name });
        setBranches((prev) =>
          prev.some((b) => b.name === info.name) ? prev : [...prev, info]
        );
        const params = new URLSearchParams(window.location.search);
        params.set("branch", info.name);
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}?${params.toString()}${window.location.hash}`
        );
        notify({
          kind: "info",
          title: `Created & switched to ${info.name}`,
          detail: `Started from ${baseBranch} · your unpublished changes came with you.`,
        });
      } catch (err) {
        if (isAuthExpiredError(err)) {
          setAuthExpiredNotice(true);
          notify({
            kind: "warning",
            title: "Could not create branch — GitHub session expired",
            detail: `Reconnect, then reopen the branch picker.`,
          });
        } else {
          notify({
            kind: "warning",
            title: `Could not create ${name}`,
            detail: `${plainGitHubError(err)} · you stayed on ${baseBranch}.`,
          });
        }
      } finally {
        setSyncBusy(false);
      }
    },
    [session, notify]
  );

  const defaultBranch =
    branches.find((b) => b.isDefault)?.name ?? project?.branch ?? "main";

  /**
   * Applies a linter quick-fix. Currently DM103 (implicit fall-through) → appends
   * a `=> END` to the offending section. The diagnostic carries the section uid in
   * `nodeUid`, so the fix runs through the same undoable snapshot path as every
   * other whiteboard mutation.
   */
  const handleQuickFix = useCallback(
    (diagnostic: LintDiagnostic) => {
      const before = liveFileRef.current;
      if (!activeFileId || !before || !diagnostic.nodeUid) return;
      let next = before;
      if (diagnostic.code === "DM103") {
        next = appendEndToSection(before, diagnostic.nodeUid);
      }
      if (next === before) return;
      recordSnapshot(activeFileId, {
        ast: before,
        stagedNodes: liveStagedRef.current[activeFileId] ?? [],
      });
      setProject((prev) => {
        if (!prev || !prev.files[activeFileId]) return prev;
        return { ...prev, files: { ...prev.files, [activeFileId]: next } };
      });
      notify({
        kind: "created",
        title: "Added `=> END`",
        undoable: true,
        target: { repoPath: before.repoPath },
      });
    },
    [activeFileId, recordSnapshot, notify]
  );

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
            key={authEpoch}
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
                  `${window.location.pathname}?${params.toString()}${window.location.hash}`
                );
              }
              const firstId = Object.keys(payload.project.files)[0] ?? null;
              setActiveFileId(firstId);
              if (!payload.isSandbox && payload.session) {
                broadcastAuth("signed-in");
              }
            }}
          />

          {project && schema && (
            <>
              <TopBar
                repoSlug={project.repoSlug}
                activeFileName={activeFile?.fileName ?? null}
                activeContextLabel={activeContextLabel}
                branch={project.branch}
                isSandbox={isSandbox}
                editedCount={editedCount}
                changesIndex={changesIndex}
                onTeleportToTarget={handleTeleportToTarget}
                onRevertFile={handleRevertFile}
                onRevertAll={handleRevertAllToHead}
                revertAllTargetLabel={
                  isSandbox
                    ? "local baseline"
                    : `${project.branch}${
                        project.baseCommitSha
                          ? ` @ ${project.baseCommitSha.slice(0, 7)}`
                          : " HEAD"
                      }`
                }
                draftStatus={draftStatus}
                draftSavedAt={lastSavedAt}
                onSaveDraftNow={saveDraftNow}
                viewMode={viewMode}
                filesActive={activePage === "files"}
                onChangeViewMode={(mode) => {
                  if (mode === "map") {
                    ensureFolioMap();
                    lastAppliedRouteRef.current = "map";
                    setViewMode("map");
                    navigateRoute("map");
                  } else if (mode === "formulas") {
                    lastAppliedRouteRef.current = "thoughts";
                    setViewMode("formulas");
                    navigateRoute("thoughts");
                  } else {
                    lastScriptViewModeRef.current = mode;
                    lastAppliedRouteRef.current = "script";
                    setViewMode(mode);
                    navigateRoute("script");
                  }
                }}
                onSelectWorkspace={handleSelectWorkspace}
                onOpenTresPreview={() => {
                  if (isCompact) openOverlay("tres");
                  else setTresRequestNonce((n) => n + 1);
                }}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={handleActiveUndo}
                onRedo={handleActiveRedo}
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
                onOpenFeatures={() => setFeaturesOpen(true)}
                defaultBranch={defaultBranch}
                branches={branches}
                branchesLoading={branchesLoading}
                branchesError={branchesError}
                remoteAhead={remoteAhead}
                syncBusy={syncBusy}
                onListBranches={() => {
                  void refreshBranches();
                  void checkDrift();
                }}
                onSwitchBranch={(target) => void handleSwitchBranch(target)}
                onCreateBranch={(name) => void handleCreateBranch(name)}
                onPullLatest={() => void handlePullLatest()}
                onMergePull={() => void handleMergePull()}
                onPublishClick={() => {
                  flushLiveDraftsSync();
                  setPublishOpen(true);
                }}
                onDisconnect={() => {
                  // Audit item 27: disconnecting wipes the in-memory project;
                  // never destroy unsaved drafts without asking first.
                  if (editedCount > 0 && !window.confirm(
                    `Disconnect now? ${editedCount} file(s) have unpublished draft edits that will be lost.`
                  )) {
                    return;
                  }
                  // Also expire the Worker cookie session so a page reload
                  // cannot silently re-hydrate an intentionally ended auth.
                  void requestCookieLogout();
                  endStudioSession();
                  broadcastAuth("signed-out");
                }}
                onSignOut={() => {
                  if (editedCount > 0 && !window.confirm(
                    `Sign out now? ${editedCount} file(s) have unpublished draft edits that will be lost.`
                  )) {
                    return;
                  }
                  void requestCookieLogout();
                  endStudioSession();
                  broadcastAuth("signed-out");
                }}
              />

              {/* Audit item 19: an expired GitHub session must NEVER tear the
                  studio down — drafts live in memory only until publish. */}
              {authExpiredNotice && (
                <div
                  role="alert"
                  data-testid="mss-auth-expired-banner"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950"
                >
                  <span>
                    Your GitHub session expired. Nothing was pushed — every
                    draft is still safe here. Reconnect to publish again.
                  </span>
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.location.assign("/auth/login")}
                      className="mss-pill px-3 py-1 font-semibold"
                    >
                      Reconnect
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthExpiredNotice(false)}
                      className="rounded px-2 py-1 underline opacity-70 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </span>
                </div>
              )}

              {isMobile && activePage !== "files" && (
                <MobileWorkspaceSubHeader
                  activePage={activePage}
                  hasActiveQuestion={
                    (project.thoughtFormulas?.questions?.length ?? 0) > 0
                  }
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onUndo={handleActiveUndo}
                  onRedo={handleActiveRedo}
                />
              )}

              <div className="relative flex min-h-0 flex-1 overflow-hidden">
                <FolderSidebar
                  isOpen={sidebarOpen}
                  onClose={() => setSidebarOpen(false)}
                  folders={project.folders}
                  files={project.files}
                  project={project}
                  activeFileId={activeFileId}
                  schema={schema}
                  githubConnected={!!session}
                  filesRouteActive={activePage === "files"}
                  onOpenFileSystem={handleOpenFilesGallery}
                  onSelectFile={handleSelectFileFromSidebar}
                  characterRegistry={project.characterRegistry}
                  onCastAdd={(name) => {
                    registerCharacter(name);
                  }}
                  onCastRename={handleCastRename}
                  onCastDelete={handleCastDelete}
                  onCastUpdate={handleCastUpdate}
                  castUsage={handleCastUsage}
                  lineTagsCount={effectiveLineTags.types.length}
                  onOpenTagsModal={() => setTagsModalOpen(true)}
                  folioMaps={folioMapList.map((path) => ({
                    path,
                    title: project.folioMaps?.[path]?.title ?? path,
                    nodes: project.folioMaps?.[path]?.nodes.length ?? 0,
                    dirty:
                      serializeFolioMap(project.folioMaps?.[path]!) !==
                      project.folioMapsBaseline?.[path],
                  }))}
                  activeMapPath={activeMapPath}
                  onOpenMap={(path) => {
                    flushLiveDraftsSync();
                    setActiveMapPathRaw(path);
                    lastAppliedRouteRef.current = "map";
                    setViewMode("map");
                    navigateRoute("map");
                  }}
                  onCreateMap={handleCreateMap}
                  onRenameMap={handleRenameMap}
                  onDeleteMap={handleDeleteMap}
                  folderFocus={folderFocus}
                  thoughtFormulasQuestions={thoughtFormulasQuestions}
                  activeQuestionId={activeQuestionId}
                  onOpenQuestion={(qId) => {
                    handleActiveQuestionIdChange(qId);
                    lastAppliedRouteRef.current = "thoughts";
                    setViewMode("formulas");
                    navigateRoute("thoughts");
                  }}
                  onCreateQuestion={handleCreateQuestion}
                  onRenameQuestion={handleRenameQuestion}
                  onDeleteQuestion={handleDeleteQuestion}
                  getQuestionBranchLinkPaths={getQuestionBranchLinkPaths}
                  isBranchLinkedFile={isBranchLinkedFile}
                  onOpenTagBank={handleOpenTagBank}
                  getDialogueFormulaRefs={getDialogueFormulaRefs}
                  onCreateFolder={handleCreateFolder}
                  onRenameFolder={handleRenameFolder}
                  onDeleteFolder={handleDeleteFolder}
                  onRenameFile={handleRenameFile}
                  onDeleteFile={handleDeleteFile}
                  onMoveFile={handleMoveFile}
                  onMoveFolder={handleMoveFolder}
                  onCreateFile={handleCreateFile}
                />

                <m.div
                  key={activePage}
                  data-testid={`mss-page-${activePage}`}
                  initial={
                    prefersReducedMotion()
                      ? false
                      : { opacity: 0, x: routeDirection * 10 }
                  }
                  animate={{ opacity: 1, x: 0 }}
                  transition={{
                    duration: prefersReducedMotion() ? 0 : 0.15,
                    ease: "easeOut",
                  }}
                  className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                >
                  {activePage === "files" && (
                    <FilesGalleryPage
                      project={project}
                      folders={project.folders}
                      files={project.files}
                      activeFileId={activeFileId}
                      draftTexts={draftTexts}
                      dirtyFileIds={galleryDirtyFileIds}
                      onOpenScript={handleOpenScriptFromGallery}
                      onBack={handleExitFilesGallery}
                      onCreateFolder={handleCreateFolder}
                      onRenameFolder={handleRenameFolder}
                      onDeleteFolder={handleDeleteFolder}
                      onCreateFile={handleCreateFile}
                      onRenameFile={handleRenameFile}
                      onDeleteFile={handleDeleteFile}
                      onMoveFile={handleMoveFile}
                      onMoveFolder={handleMoveFolder}
                      onDuplicateFile={handleDuplicateFile}
                      onRevertFile={handleRevertFile}
                      onImportFile={handleImportFile}
                      characterRegistry={project.characterRegistry}
                      onCastAdd={(name) => {
                        registerCharacter(name);
                      }}
                      onCastRename={handleCastRename}
                      onCastDelete={handleCastDelete}
                      onCastUpdate={handleCastUpdate}
                      castUsage={handleCastUsage}
                      lineTagsCount={effectiveLineTags.types.length}
                      onOpenTagsModal={() => setTagsModalOpen(true)}
                      folioMaps={folioMapList.map((path) => ({
                        path,
                        title: project.folioMaps?.[path]?.title ?? path,
                        nodes: project.folioMaps?.[path]?.nodes.length ?? 0,
                        dirty:
                          serializeFolioMap(project.folioMaps?.[path]!) !==
                          project.folioMapsBaseline?.[path],
                      }))}
                      activeMapPath={activeMapPath}
                      onOpenMap={(path) => {
                        flushLiveDraftsSync();
                        setActiveMapPathRaw(path);
                        lastAppliedRouteRef.current = "map";
                        setViewMode("map");
                        navigateRoute("map");
                      }}
                      onCreateMap={handleCreateMap}
                      onRenameMap={handleRenameMap}
                      onDeleteMap={handleDeleteMap}
                      thoughtFormulasQuestions={thoughtFormulasQuestions}
                      activeQuestionId={activeQuestionId}
                      onOpenQuestion={(qId) => {
                        handleActiveQuestionIdChange(qId);
                        lastAppliedRouteRef.current = "thoughts";
                        setViewMode("formulas");
                        navigateRoute("thoughts");
                      }}
                      onCreateQuestion={handleCreateQuestion}
                      onRenameQuestion={handleRenameQuestion}
                      onDeleteQuestion={handleDeleteQuestion}
                      getQuestionBranchLinkPaths={getQuestionBranchLinkPaths}
                      isBranchLinkedFile={isBranchLinkedFile}
                      onOpenTagBank={handleOpenTagBank}
                    />
                  )}

                  {activePage === "script" && (
                    <ScriptPage
                      viewMode={
                        viewMode === "split" || viewMode === "debug"
                          ? viewMode
                          : "diagram"
                      }
                      onChangeViewMode={(mode) => {
                        lastScriptViewModeRef.current = mode;
                        lastAppliedRouteRef.current = "script";
                        setViewMode(mode);
                        navigateRoute("script");
                      }}
                      isMobile={isMobile}
                      isTablet={isTablet}
                      previewWidthPx={previewWidthPx}
                      onPreviewWidthChange={setPreviewWidthPx}
                      isResizingPreview={isResizingPreview}
                      onResizingPreviewChange={setIsResizingPreview}
                      whiteboardProps={{
                        activeFile,
                        onFolioNotesChange: handleFolioNotesChange,
                        reflectedFunctions: schema.apiContract?.functions ?? [],
                        stateSingletons: schema.apiContract?.singletons ?? [],
                        beatActions,
                        conditionHints,
                        knownSpeakers,
                        characterRegistry: project.characterRegistry,
                        registerCharacter,
                        knownExpressions,
                        lineTagsDoc: effectiveLineTags,
                        tagInventory: workspaceTagInventory,
                        registerTagType: handleRegisterTagType,
                        onOpenTagsManager: () => setTagsModalOpen(true),
                        onOpenScriptSheet: handleOpenScriptSheet,
                        onJumpPortal: handleJumpPortal,
                        onTestStoryLogic: () => setSimulatorOpen((p) => !p),
                        onUndo: handleUndo,
                        onRedo: handleRedo,
                        canUndo,
                        canRedo,
                        stagedNodes: activeStagedNodes,
                        manualPositions: activeManualPositions,
                        onPruneManualPositions: handlePruneManualPositions,
                        onUpdateManualPositions: handleUpdateManualPositions,
                        onClearManualPositions: handleClearManualPositions,
                        onDetachNode: handleDetachNode,
                        onPromoteStagedNode: handlePromoteStagedNode,
                        onUpdateStagedNode: handleUpdateStagedNode,
                        onRemoveStagedNode: handleRemoveStagedNode,
                        onClearStagedNodes: handleClearStagedNodes,
                        onMoveStagedNode: handleMoveStagedNode,
                        onBatchDuplicate: handleBatchDuplicate,
                        onBatchDetach: handleBatchDetach,
                        onBatchDelete: handleBatchDelete,
                        arrivalBeat,
                        teleportRequest,
                      }}
                      debugProps={{
                        file: activeFile,
                        baseRawText:
                          activeFile?.baselineText ??
                          draftTexts[activeFile?.fileId ?? ""] ??
                          "",
                        compiledRawText: activeFile
                          ? draftTexts[activeFile.fileId] ?? ""
                          : "",
                        diagnostics,
                        focusLine: focusDebugLine,
                        onRevertFile: handleRevertFile,
                        onQuickFix: handleQuickFix,
                      }}
                    />
                  )}

                  {activePage === "map" &&
                    activeMapPath &&
                    project.folioMaps?.[activeMapPath] && (
                      <StoryMapPage
                        mapProps={{
                          mapPath: activeMapPath,
                          doc: project.folioMaps[activeMapPath],
                          knownFiles: mapKnownFiles,
                          knownFolders: mapKnownFolders,
                          formulas: project.thoughtFormulas,
                          castEntries: castTokenEntries,
                          onOpenQuestion: (qId) => {
                            handleActiveQuestionIdChange(qId);
                            lastAppliedRouteRef.current = "thoughts";
                            setViewMode("formulas");
                            navigateRoute("thoughts");
                          },
                          onOpenBranchLink: handleOpenBranchLink,
                          onSetBranchLinkNextQuestion:
                            handleSetBranchLinkNextQuestion,
                          onChange: handleMapChange,
                          onOpenScript: openScriptFromMap,
                          onFocusFolder: focusFolderFromMap,
                          onUndo: handleMapUndo,
                          onRedo: handleMapRedo,
                          canUndo: canUndoMap,
                          canRedo: canRedoMap,
                        }}
                      />
                    )}

                  {activePage === "thoughts" && (
                    <ThoughtConnectionsPage
                      doc={project.thoughtFormulas ?? createEmptyThoughtFormulas()}
                      activeQuestionId={activeQuestionId}
                      knownDialoguePaths={mapKnownFiles}
                      dialoguePathsMissingStart={dialoguePathsMissingStart}
                      castSpeakers={castSpeakerOptions}
                      dialogueContentsByPath={dialogueContentsByPath}
                      focusMode={focusMode}
                      onFocusModeChange={setFocusMode}
                      existingTresMeta={project.existingTresMeta}
                      parseError={project.thoughtFormulasParseError}
                      onResetParseError={handleResetCorruptFormulas}
                      onChange={handleFormulasChange}
                      onActiveQuestionIdChange={handleActiveQuestionIdChange}
                      onQuestionIdRename={handleQuestionIdRename}
                      onCreateQuestion={handleCreateQuestion}
                      onOpenScript={openScriptFromMap}
                      onPlayDialogueBranch={handlePlayDialogueBranch}
                      onUndo={handleFormulasUndo}
                      onRedo={handleFormulasRedo}
                      canUndo={canUndoFormulas}
                      canRedo={canRedoFormulas}
                      externalTresRequest={tresRequestNonce}
                      openWordsRequest={tagBankRequestNonce}
                      branchLinkFocus={branchLinkFocus}
                    />
                  )}
                </m.div>

                <SimulatorDrawer
                  isOpen={simulatorOpen}
                  file={activeFile}
                  apiContract={schema.apiContract}
                  startTitle={simulatorStartTitle ?? undefined}
                  onClose={() => {
                    setSimulatorOpen(false);
                    setSimulatorStartTitle(null);
                  }}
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

              {isMobile && (
                <MobileBottomNav
                  activePage={activePage}
                  onSelectPage={(page) => {
                    if (page !== "files") handleSelectWorkspace(page);
                  }}
                />
              )}

              <PublishModal
                isOpen={publishOpen}
                project={project}
                schema={schema}
                isSandbox={isSandbox}
                branchProtected={branchProtected}
                session={session}
                totalStagedCount={totalStagedCount}
                onAuthExpired={() => setAuthExpiredNotice(true)}
                onClose={() => setPublishOpen(false)}
                onPublished={(result) => {
                  setAuthExpiredNotice(false);
                  setRemoteAhead(false);
                  notify({
                    kind: "info",
                    title: result.pullRequestUrl
                      ? `PR opened from ${result.branch ?? project.branch} · commit ${result.newCommitSha.slice(0, 7)}`
                      : `Pushed to ${result.branch ?? project.branch} · commit ${result.newCommitSha.slice(0, 7)}`,
                    detail: `${result.committedPaths.length} file(s) committed${
                      result.pullRequestUrl ? ` · ${result.pullRequestUrl}` : ""
                    }`,
                  });
                  // The published AST is the new baseline; old undo steps would
                  // resurrect already-committed drafts against it.
                  clearAllHistory();
                  // GitHub now holds everything — the local draft is obsolete.
                  clearDraft();
                  setProject((prev) => {
                    if (!prev) return prev;
                    return applyPublishedBaseline(
                      prev,
                      driverRegistry.getActiveDialect(),
                      result
                    );
                  });
                }}
                onMergeCompleted={(result) => {
                  setProject((prev) => {
                    // Only advance the recorded base when the merge landed on the
                    // branch the studio is actually tracking.
                    if (!prev || result.baseBranch !== prev.branch) return prev;
                    if (!result.mergeCommitSha) return prev;
                    return { ...prev, baseCommitSha: result.mergeCommitSha };
                  });
                  void checkDrift();
                }}
              />

              <FeaturesTutorialPage
                open={featuresOpen}
                onClose={() => setFeaturesOpen(false)}
              />

              <TagsManagerModal
                open={tagsModalOpen}
                onClose={() => setTagsModalOpen(false)}
                project={project}
                lineTagsDoc={effectiveLineTags}
                inventory={workspaceTagInventory}
                onAddTagType={handleAddTagType}
                onUpdateTagType={handleUpdateTagType}
                onDeleteTagType={handleDeleteTagType}
                onAddTagPreset={handleAddTagPreset}
                onUpdateTagPreset={handleUpdateTagPreset}
                onDeleteTagPreset={handleDeleteTagPreset}
                onRenameScriptTag={handleRenameScriptTag}
                onRemoveScriptTag={handleRemoveScriptTag}
                onJumpToOccurrence={handleJumpToTagOccurrence}
              />
            </>
          )}
        <ChangeToastStack
          notifications={notifications}
          onTeleport={teleportToTarget}
          onUndo={handleUndo}
          onDismiss={dismissNotification}
          onPause={pauseNotification}
          onResume={resumeNotification}
        />
      </div>
    </ThemeProvider>
  );
}

export default App;
