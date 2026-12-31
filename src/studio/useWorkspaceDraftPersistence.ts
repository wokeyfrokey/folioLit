import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import {
  WORKSPACE_DRAFT_VERSION,
  hasDraftChanges,
  revertWorkspaceToBaseline,
  snapshotWorkspace,
  type WorkspaceDraftRecord,
} from "@core/workspace-draft";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import {
  deleteWorkspaceDraft,
  isDraftStorageAvailable,
  loadWorkspaceDraft,
  saveWorkspaceDraft,
  saveWorkspaceDraftBackup,
  saveWorkspaceDraftImmediately,
  warmWorkspaceDraftStore,
} from "@drivers/storage/workspace-draft-db";
import { flushLiveDraftsSync } from "./hooks/flushLiveDraftsSync";
import type { ChangeNotificationInput } from "./notifications/useChangeNotifications";

export type DraftStatus = "clean" | "saving" | "saved" | "error";

/** Debounce for background autosave; explicit Ctrl/Cmd+S flushes immediately. */
const AUTOSAVE_DEBOUNCE_MS = 600;

export interface WorkspaceDraftPersistenceApi {
  draftStatus: DraftStatus;
  lastSavedAt: number | null;
  /** True while the per-scope IndexedDB hydration read is still pending. */
  isHydratingDraft: boolean;
  /** Flush the pending debounce right now (manual save button / Ctrl+S). */
  saveDraftNow: () => void;
  /**
   * Remove a persisted draft + reset status (after push / discard-all).
   * Defaults to the active scope; pass an explicit scopeKey when the active
   * one has already moved on (e.g. deleting the OLD branch's draft during a
   * confirmed Discard & Switch).
   */
  clearDraft: (scopeKey?: string) => void;
  storageAvailable: boolean;
}

export interface WorkspaceDraftPersistenceOptions {
  project: NarrativeProjectAST | null;
  /** `buildDraftScopeKey(...)` / `"local-sandbox"` for the active workspace. */
  scopeKey: string | null;
  /** True while the workspace has uncommitted changes. */
  isDirty: boolean;
  dialect: DialectDriver;
  notify: (input: ChangeNotificationInput) => void;
  /** Applies the stored working snapshot back into app state after refresh. */
  onHydrateDraft: (draft: WorkspaceDraftRecord) => void;
}

function relativeSavedAgo(savedAt: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - savedAt) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/**
 * Autosave + hydration glue between the pure draft model and IndexedDB.
 * Owns: 600ms debounced writes while dirty, immediate flush on Ctrl/Cmd+S,
 * tab-hide/pagehide, draft removal once the workspace turns clean, and the
 * one-load-per-scope refresh hydration with a non-blocking restore toast.
 */
export function useWorkspaceDraftPersistence({
  project,
  scopeKey,
  isDirty,
  dialect,
  notify,
  onHydrateDraft,
}: WorkspaceDraftPersistenceOptions): WorkspaceDraftPersistenceApi {
  const [draftStatus, setDraftStatus] = useState<DraftStatus>("clean");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  // Gates autosave writes while the initial per-scope hydration read is still
  // pending, so a boot-time dirty transition can never clobber a saved draft.
  const [isHydratingDraft, setIsHydratingDraft] = useState(false);
  const storageAvailable = useMemo(() => isDraftStorageAvailable(), []);

  useEffect(() => {
    if (storageAvailable) warmWorkspaceDraftStore();
  }, [storageAvailable]);

  const timerRef = useRef<number | null>(null);
  const draftExistsRef = useRef(false);
  const hydratedScopeRef = useRef<string | null>(null);
  /** Invalidates in-flight saves on clear/scope switch; sequence guards races. */
  const saveEpochRef = useRef(0);
  const saveSeqRef = useRef(0);
  const lastScopeRef = useRef<string | null>(scopeKey);

  // Latest-value refs so stable callbacks never read stale closures.
  const projectRef = useRef(project);
  projectRef.current = project;
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  const dialectRef = useRef(dialect);
  dialectRef.current = dialect;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const hydrateRef = useRef(onHydrateDraft);
  hydrateRef.current = onHydrateDraft;
  const hydratingRef = useRef(false);
  hydratingRef.current = isHydratingDraft;

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const buildDraftRecord = useCallback(
    (source: NonNullable<typeof projectRef.current>, scope: string): WorkspaceDraftRecord => ({
      version: WORKSPACE_DRAFT_VERSION,
      scopeKey: scope,
      repoSlug: source.repoSlug || null,
      branch: source.branch || null,
      baseCommitSha: source.baseCommitSha,
      savedAt: Date.now(),
      baseline: snapshotWorkspace(
        revertWorkspaceToBaseline(source, dialectRef.current)
      ),
      working: snapshotWorkspace(source),
    }),
    []
  );

  const performSave = useCallback(async () => {
    const source = projectRef.current;
    const scope = scopeRef.current;
    if (!source || !scope) return;
    const epoch = saveEpochRef.current;
    const seq = ++saveSeqRef.current;
    try {
      const record = buildDraftRecord(source, scope);
      setDraftStatus("saving");
      const result = await saveWorkspaceDraft(record);
      // A discard / scope switch / newer save happened while this write was in
      // flight — ignore the stale completion so it can never resurrect status.
      if (epoch !== saveEpochRef.current || seq !== saveSeqRef.current) return;
      if (result.ok) {
        if (scopeRef.current !== scope) return;
        // Workspace turned clean while the write was in flight: remove the
        // just-written record instead of leaving a ghost draft behind.
        if (!dirtyRef.current) {
          draftExistsRef.current = false;
          setLastSavedAt(null);
          setDraftStatus("clean");
          void deleteWorkspaceDraft(scope);
          return;
        }
        draftExistsRef.current = true;
        setLastSavedAt(record.savedAt);
        setDraftStatus("saved");
      } else {
        setDraftStatus("error");
      }
    } catch {
      if (epoch === saveEpochRef.current && seq === saveSeqRef.current) {
        setDraftStatus("error");
      }
    }
  }, [buildDraftRecord]);

  const saveDraftNow = useCallback(() => {
    if (hydratingRef.current) return;
    // Commit any debounced live draft and force the resulting project render
    // before reading projectRef.current/dirtyRef below.
    flushLiveDraftsSync();
    cancelTimer();
    if (!dirtyRef.current) return;
    void performSave();
  }, [cancelTimer, performSave]);

  /**
   * Unload-safe flush: starts the IndexedDB transaction synchronously on the
   * warm connection when possible, so a quick edit + reload still persists.
   */
  const saveDraftOnHide = useCallback(() => {
    if (hydratingRef.current) return;
    // Flush pending live drafts synchronously so the unload-safe snapshot below
    // includes the last few keystrokes.
    flushLiveDraftsSync();
    const source = projectRef.current;
    const scope = scopeRef.current;
    if (!source || !scope || !dirtyRef.current) return;
    cancelTimer();
    const record = buildDraftRecord(source, scope);
    // localStorage shadow is synchronous and survives navigation; the IDB
    // transaction may be aborted as the page unloads.
    const backedUp = saveWorkspaceDraftBackup(record);
    const started = saveWorkspaceDraftImmediately(record);
    if (started || backedUp) {
      // Supersede any in-flight debounced write/status.
      saveEpochRef.current += 1;
      saveSeqRef.current += 1;
      draftExistsRef.current = true;
      setLastSavedAt(record.savedAt);
      setDraftStatus("saved");
    } else {
      void performSave();
    }
  }, [buildDraftRecord, cancelTimer, performSave]);

  const clearDraft = useCallback((targetScope?: string) => {
    cancelTimer();
    saveEpochRef.current += 1;
    const scope = targetScope ?? scopeRef.current;
    draftExistsRef.current = false;
    setDraftStatus("clean");
    setLastSavedAt(null);
    if (scope) void deleteWorkspaceDraft(scope);
  }, [cancelTimer]);

  // Each scope owns its own draft status. Reset the UI/flag state the moment
  // the scope changes so Branch A's "saved" badge/flag can never leak onto
  // Branch B (and a pending save from the old scope is invalidated).
  useEffect(() => {
    if (lastScopeRef.current === scopeKey) return;
    lastScopeRef.current = scopeKey;
    cancelTimer();
    saveEpochRef.current += 1;
    draftExistsRef.current = false;
    setDraftStatus("clean");
    setLastSavedAt(null);
  }, [scopeKey, cancelTimer]);

  // Debounced autosave while dirty; once clean, delete the stored draft so a
  // fully undone/reverted workspace never leaves a stale restore behind.
  // Suspended while the scope's hydration read is pending (isHydratingDraft):
  // writing boot-time state would clobber the very draft being loaded, and
  // the effect re-runs the moment hydration settles.
  useEffect(() => {
    if (
      !project ||
      !scopeKey ||
      isHydratingDraft ||
      // Close the one-render gap before the hydration effect claims the scope
      // (a slow IndexedDB read must never let autosave clobber the saved draft).
      hydratedScopeRef.current !== scopeKey
    ) {
      return;
    }
    if (!isDirty) {
      if (draftExistsRef.current) {
        draftExistsRef.current = false;
        void deleteWorkspaceDraft(scopeKey);
        setDraftStatus("clean");
      }
      return;
    }
    const timer = window.setTimeout(() => {
      timerRef.current = null;
      void performSave();
    }, AUTOSAVE_DEBOUNCE_MS);
    timerRef.current = timer;
    return () => {
      if (timerRef.current === timer) {
        window.clearTimeout(timer);
        timerRef.current = null;
      }
    };
  }, [project, scopeKey, isDirty, isHydratingDraft, performSave]);

  // Hydrate at most once per scope (fresh connect, refresh, branch switch).
  // While the read is pending, every IndexedDB write path stays suspended.
  // Crucially the effect keys on `hasProject` (not the project identity): the
  // post-connect project object changes constantly (route-driven ensureFolioMap,
  // schema patches, …) and cancelling the in-flight read on any of those would
  // silently drop the saved draft, since the one-shot ref is already claimed.
  const hasProject = project !== null;
  useEffect(() => {
    if (!scopeKey) {
      hydratedScopeRef.current = null;
      setIsHydratingDraft(false);
      return;
    }
    if (!hasProject || hydratedScopeRef.current === scopeKey) return;
    hydratedScopeRef.current = scopeKey;
    let cancelled = false;
    setIsHydratingDraft(true);
    void (async () => {
      try {
        const draft = await loadWorkspaceDraft(scopeKey);
        if (cancelled) return;
        if (!draft || !hasDraftChanges(draft)) {
          if (draft) void deleteWorkspaceDraft(scopeKey);
          return;
        }
        draftExistsRef.current = true;
        setLastSavedAt(draft.savedAt);
        setDraftStatus("saved");
        hydrateRef.current(draft);
        notifyRef.current({
          kind: "info",
          title: "Restored uncommitted local draft",
          detail: `Saved ${relativeSavedAgo(draft.savedAt)} in this browser — still not pushed to GitHub.`,
        });
      } finally {
        if (!cancelled) setIsHydratingDraft(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scopeKey, hasProject]);

  // Ctrl/Cmd+S: never let the browser "Save Page" dialog steal a writer's
  // reflex; flush the draft immediately, even from inside inputs.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveDraftNow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveDraftNow]);

  // Flush a pending debounced write before the tab can be frozen or closed.
  useEffect(() => {
    // Flush even before the debounce timer was scheduled (very fast edit →
    // reload) so no dirty edit is ever missed by pagehide/visibilitychange.
    const flush = () => saveDraftOnHide();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    };
  }, [saveDraftOnHide]);

  return {
    draftStatus,
    lastSavedAt,
    isHydratingDraft,
    saveDraftNow,
    clearDraft,
    storageAvailable,
  };
}
