import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import {
  batchDeleteNodesSafely,
  batchDetachNodesSafely,
  cloneNodesForStaging,
  detachNodeSafely,
  insertBeatsAtAnchor,
} from "@core/beat-mutations";
import type { LintDiagnostic, ProjectSchema } from "@core/ast/schema-contract";
import type { RepositorySession } from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import {
  requestCookieLogout,
  setCookieSessionActive,
} from "@drivers/repositories/github-octokit/session";
import { isStagedNodeId, type StagedNode } from "./studio/types/staged-nodes";
import { ThemeProvider } from "./studio/theme/ThemeProvider";
import { ConnectRepoModal } from "./studio/onboarding/ConnectRepoModal";
import { TopBar } from "./studio/topbar/TopBar";
import { FolderSidebar } from "./studio/sidebar/FolderSidebar";
import {
  WhiteboardCanvas,
  type TeleportRequest as WhiteboardTeleportRequest,
} from "./studio/whiteboard/WhiteboardCanvas";
import { appendEndToSection } from "./studio/whiteboard/beat-mutations";
import { ScriptSheetDrawer } from "./studio/screenplay/ScriptSheetDrawer";
import {
  useBeatMutations,
  type MutationNotificationEvent,
  type MutationRecordOptions,
} from "./studio/whiteboard/useBeatMutations";
import { useScriptHistory } from "./studio/hooks/useScriptHistory";
import { buildConditionHints } from "@core/reflection/condition-hints";
import {
  applyPublishedBaseline,
  collectDraftTexts,
} from "./studio/topbar/publish-baseline";
import { buildWorkspaceChangesIndex } from "./studio/utils/workspace-changes";
import { isEditableTarget } from "./studio/utils/is-editable-target";
import type { TeleportTarget } from "./studio/topbar/ChangesPopover";
import { DebugDiffWorkspace } from "./studio/debug/DebugDiffWorkspace";
import { FeaturesTutorialPage } from "./studio/guide/FeaturesTutorialPage";
import { SimulatorDrawer } from "./studio/simulator/SimulatorDrawer";
import { PublishModal } from "./studio/topbar/PublishModal";
import { useChangeNotifications } from "./studio/notifications/useChangeNotifications";
import { AnimatePresence, m } from "motion/react";
import { SPRING_GENTLE } from "./studio/ui/motion-tokens";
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
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [sheetSectionTitle, setSheetSectionTitle] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [branchProtected, setBranchProtected] = useState(false);
  const [viewMode, setViewMode] = useState<"diagram" | "debug" | "split">("diagram");
  const [previewWidthPx, setPreviewWidthPx] = useState(460);
  const [isResizingPreview, setIsResizingPreview] = useState(false);
  const previewDragRef = useRef<{ startX: number; startWidth: number } | null>(null);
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
    clearAll: clearAllHistory,
    canUndo,
    canRedo,
  } = useScriptHistory(activeFileId);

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
      recordSnapshot(activeFileId, { ast: before, stagedNodes: staged }, record);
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
        setViewMode((prev) => {
          if (req.openView === "split" || req.openView === "debug") {
            return prev === "diagram" ? req.openView : prev;
          }
          return prev === "debug" ? "diagram" : prev;
        });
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
    [project, activeFileId]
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

  const activeFile =
    project && activeFileId ? (project.files[activeFileId] ?? null) : null;
  liveFileRef.current = activeFile;

  const activeStagedNodes: readonly StagedNode[] = activeFileId
    ? (stagedNodesByFile[activeFileId] ?? [])
    : [];

  const handleUndo = useCallback(() => {
    const current = liveFileRef.current;
    if (!activeFileId || !current) return;
    const currentStaged = liveStagedRef.current[activeFileId] ?? [];
    const restored = undoSnapshot(activeFileId, {
      ast: current,
      stagedNodes: currentStaged,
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
  }, [activeFileId, undoSnapshot]);

  const handleRedo = useCallback(() => {
    const current = liveFileRef.current;
    if (!activeFileId || !current) return;
    const currentStaged = liveStagedRef.current[activeFileId] ?? [];
    const reapplied = redoSnapshot(activeFileId, {
      ast: current,
      stagedNodes: currentStaged,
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

  const [manualPositionsByFile, setManualPositionsByFile] = useState<
    Record<string, Record<string, { x: number; y: number }>>
  >({});

  const activeManualPositions = activeFileId
    ? (manualPositionsByFile[activeFileId] ?? {})
    : {};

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
      if (!(e.metaKey || e.ctrlKey) || !project || publishOpen || featuresOpen) return;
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
  }, [project, publishOpen, featuresOpen, handleUndo, handleRedo]);

  /**
   * Live local drafts: every visual edit re-emits the `.dialogue` view here, so
   * Split mode and the `.dialogue` drawer always show the newest uncommitted
   * text without touching GitHub.
   */
  const draftTexts = useMemo(() => {
    if (!project) return {};
    return collectDraftTexts(project, driverRegistry.getActiveDialect());
  }, [project]);
  const changesIndex = useMemo(
    () => buildWorkspaceChangesIndex(project, driverRegistry.getActiveDialect()),
    [project]
  );
  const editedCount = changesIndex.editedFileCount;

  useEffect(() => {
    if (totalStagedCount <= 0 && editedCount <= 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [totalStagedCount, editedCount]);
  const diagnostics = useMemo(() => {
    if (!project || !schema) return [];
    return driverRegistry.getActiveDialect().lintWorkspace(project, schema);
  }, [project, schema]);

  const teleportNonceRef = useRef(0);
  const [teleportRequest, setTeleportRequest] =
    useState<WhiteboardTeleportRequest | null>(null);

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
      if (viewMode === "debug") {
        setViewMode("diagram");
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
    [project, viewMode]
  );

  const handleRevertFile = useCallback(
    (fileId: string) => {
      const source = projectRef.current;
      const target = source?.files[fileId];
      if (!target || target.baselineText === undefined) {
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
            [fileId]: { ...rebased, baselineText: current.baselineText },
          },
        };
      });
    },
    [recordSnapshot]
  );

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
                  `${window.location.pathname}?${params.toString()}`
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
                branch={project.branch}
                isSandbox={isSandbox}
                editedCount={editedCount}
                changesIndex={changesIndex}
                onTeleportToTarget={handleTeleportToTarget}
                onRevertFile={handleRevertFile}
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
                onOpenFeatures={() => setFeaturesOpen(true)}
                onPublishClick={() => setPublishOpen(true)}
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
                    stagedNodes={activeStagedNodes}
                    manualPositions={activeManualPositions}
                    onPruneManualPositions={handlePruneManualPositions}
                    onUpdateManualPositions={handleUpdateManualPositions}
                    onClearManualPositions={handleClearManualPositions}
                    onDetachNode={handleDetachNode}
                    onPromoteStagedNode={handlePromoteStagedNode}
                    onUpdateStagedNode={handleUpdateStagedNode}
                    onRemoveStagedNode={handleRemoveStagedNode}
                    onClearStagedNodes={handleClearStagedNodes}
                    onMoveStagedNode={handleMoveStagedNode}
                    onBatchDuplicate={handleBatchDuplicate}
                    onBatchDetach={handleBatchDetach}
                    onBatchDelete={handleBatchDelete}
                    arrivalBeat={arrivalBeat}
                    teleportRequest={teleportRequest}
                  />
                )}

                <AnimatePresence initial={false}>
                  {viewMode === "split" && (
                    <m.div
                      key="split-preview-pane"
                      data-testid="mss-preview-pane"
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: previewWidthPx, opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      transition={isResizingPreview ? { duration: 0 } : SPRING_GENTLE}
                      className="relative flex h-full shrink-0 overflow-hidden"
                      style={{
                        borderLeft: "1.5px solid var(--mss-pane-divider)",
                      }}
                    >
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize dialogue preview pane"
                        data-testid="mss-preview-resize-handle"
                        title="Drag to resize · Double-click to reset"
                        onDoubleClick={() => setPreviewWidthPx(460)}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          try {
                            e.currentTarget.setPointerCapture(e.pointerId);
                          } catch {
                            /* ignore synthetic pointer capture errors */
                          }
                          const startX = e.clientX;
                          const startWidth = previewWidthPx;
                          previewDragRef.current = { startX, startWidth };
                          setIsResizingPreview(true);

                          const onMove = (ev: PointerEvent) => {
                            const delta = startX - ev.clientX;
                            const maxW = Math.max(
                              320,
                              Math.min(900, window.innerWidth - 360)
                            );
                            const next = Math.max(
                              320,
                              Math.min(maxW, startWidth + delta)
                            );
                            setPreviewWidthPx(next);
                          };
                          const onUp = () => {
                            previewDragRef.current = null;
                            setIsResizingPreview(false);
                            window.removeEventListener("pointermove", onMove);
                            window.removeEventListener("pointerup", onUp);
                            window.removeEventListener("pointercancel", onUp);
                          };
                          window.addEventListener("pointermove", onMove);
                          window.addEventListener("pointerup", onUp);
                          window.addEventListener("pointercancel", onUp);
                        }}
                        className="group absolute inset-y-0 left-0 z-20 flex w-2 cursor-col-resize touch-none select-none items-center justify-start"
                      >
                        <span
                          className={`h-full w-[2px] transition-colors ${
                            isResizingPreview
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100"
                          }`}
                          style={{ background: "var(--mss-cta)" }}
                        />
                      </div>

                      <DebugDiffWorkspace
                        file={activeFile}
                        baseRawText={
                          activeFile?.baselineText ??
                          draftTexts[activeFile?.fileId ?? ""] ??
                          ""
                        }
                        compiledRawText={
                          activeFile ? draftTexts[activeFile.fileId] ?? "" : ""
                        }
                        diagnostics={diagnostics}
                        focusLine={focusDebugLine}
                        onJumpToLine={() => setViewMode("diagram")}
                        onRevertFile={handleRevertFile}
                        onQuickFix={handleQuickFix}
                        onCollapseToDiagram={() => setViewMode("diagram")}
                      />
                    </m.div>
                  )}
                </AnimatePresence>

                {viewMode === "debug" && (
                  <DebugDiffWorkspace
                    file={activeFile}
                    baseRawText={activeFile?.baselineText ?? draftTexts[activeFile?.fileId ?? ""] ?? ""}
                    compiledRawText={
                      activeFile ? draftTexts[activeFile.fileId] ?? "" : ""
                    }
                    diagnostics={diagnostics}
                    focusLine={focusDebugLine}
                    onJumpToLine={() => setViewMode("diagram")}
                    onRevertFile={handleRevertFile}
                    onQuickFix={handleQuickFix}
                    onCollapseToDiagram={() => setViewMode("diagram")}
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
                totalStagedCount={totalStagedCount}
                onAuthExpired={() => setAuthExpiredNotice(true)}
                onClose={() => setPublishOpen(false)}
                onPublished={(result) => {
                  setAuthExpiredNotice(false);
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

              <FeaturesTutorialPage
                open={featuresOpen}
                onClose={() => setFeaturesOpen(false)}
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
