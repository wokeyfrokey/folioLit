import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { useStudioTheme, type StudioTheme } from "../theme/ThemeProvider";
import { AccentMenu } from "./AccentMenu";
import { BranchMenu } from "./BranchMenu";
import { ChangesPopover, type TeleportTarget } from "./ChangesPopover";
import type { WorkspaceChangesIndex } from "../utils/workspace-changes";
import type { BranchInfo } from "@core/ports/repository-driver.port";
import { TAP_DETENT, SPRING_TACTILE, prefersReducedMotion } from "../ui/motion-tokens";
import { useViewportMode } from "../hooks/useViewportMode";
import { useStudioOverlay } from "../hooks/useStudioOverlay";
import { BottomSheet } from "../ui/BottomSheet";

export interface TopBarProps {
  repoSlug: string;
  activeFileName?: string | null;
  activeContextLabel?: string | null;
  branch: string;
  isSandbox: boolean;
  editedCount: number;
  changesIndex?: WorkspaceChangesIndex;
  onTeleportToTarget?: (target: TeleportTarget) => void;
  onRevertFile?: (fileId: string) => void;
  /** Atomic Discard-All + local draft status, forwarded to ChangesPopover. */
  onRevertAll?: () => void;
  revertAllTargetLabel?: string;
  draftStatus?: "clean" | "saving" | "saved" | "error";
  draftSavedAt?: number | null;
  onSaveDraftNow?: () => void;
  viewMode: "diagram" | "debug" | "split" | "map" | "formulas";
  /** On `#/files`, show no workspace tab as active while keeping them clickable. */
  filesActive?: boolean;
  onChangeViewMode: (mode: "diagram" | "debug" | "split" | "map" | "formulas") => void;
  onSelectWorkspace?: (ws: "script" | "map" | "thoughts") => void;
  onOpenTresPreview?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSidebar: () => void;
  onRefreshApi: () => void;
  onOpenFeatures?: () => void;
  // — GitHub branch/sync clarity (all no-ops hidden in Sandbox mode) —
  defaultBranch: string;
  branches: BranchInfo[];
  branchesLoading: boolean;
  branchesError: string | null;
  /** True when the remote head of the tracked branch moved past our baseline. */
  remoteAhead: boolean;
  /** Any branch switch / create / pull network operation is in flight. */
  syncBusy: boolean;
  onListBranches: () => void;
  onSwitchBranch: (branch: string) => void;
  onCreateBranch: (name: string) => void;
  onPullLatest: () => void;
  /** Fold remote commits into the local drafts (CST 3-way) instead of discarding. */
  onMergePull: () => void;
  onDisconnect?: () => void;
  /**
   * Optional dedicated sign-out (POST /auth/logout + disconnect). When
   * omitted, the Disconnect button (data-testid `mss-sign-out`) is expected
   * to perform the full cookie sign-out itself.
   */
  onSignOut?: () => void;
  onPublishClick: () => void;
}

const THEME_LABELS: Record<StudioTheme, string> = {
  "daylight-paper": "Daylight",
  "warm-cream": "Cream",
  "soft-slate": "Slate",
};

const EMPTY_CHANGES_INDEX: WorkspaceChangesIndex = {
  editedFileCount: 0,
  totalAdded: 0,
  totalRemoved: 0,
  files: [],
};

const CTRL_H = "min-h-[40px] sm:h-8 sm:min-h-0";

function ClusterDivider({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`mx-0.5 hidden h-5 w-px shrink-0 md:block ${className ?? ""}`}
      style={{ background: "var(--mss-pane-divider)" }}
    />
  );
}

export function TopBar({
  repoSlug,
  activeFileName,
  activeContextLabel,
  branch,
  isSandbox,
  editedCount,
  changesIndex,
  onTeleportToTarget,
  onRevertFile,
  onRevertAll,
  revertAllTargetLabel,
  draftStatus,
  draftSavedAt,
  onSaveDraftNow,
  viewMode,
  filesActive = false,
  onChangeViewMode,
  onSelectWorkspace,
  onOpenTresPreview,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleSidebar,
  onRefreshApi,
  onOpenFeatures,
  defaultBranch,
  branches,
  branchesLoading,
  branchesError,
  remoteAhead,
  syncBusy,
  onListBranches,
  onSwitchBranch,
  onCreateBranch,
  onPullLatest,
  onMergePull,
  onDisconnect,
  onSignOut,
  onPublishClick,
}: TopBarProps) {
  const { theme, setTheme } = useStudioTheme();
  const { isMobile, isTablet } = useViewportMode();
  const isCompact = isMobile || isTablet;
  const { activeOverlay, openOverlay, closeOverlay } = useStudioOverlay();

  const [localChangesOpen, setLocalChangesOpen] = useState(false);
  const [localBranchOpen, setLocalBranchOpen] = useState(false);
  const [localOverflowOpen, setLocalOverflowOpen] = useState(false);
  const [pullConfirmOpen, setPullConfirmOpen] = useState(false);

  const changesOpen = isCompact ? activeOverlay === "changes" : localChangesOpen;
  const branchOpen = isCompact ? activeOverlay === "branch" : localBranchOpen;
  const overflowOpen = isCompact ? activeOverlay === "more" : localOverflowOpen;

  const setChangesOpen = (next: boolean) => {
    if (isCompact) {
      if (next) openOverlay("changes");
      else closeOverlay("changes");
    } else {
      setLocalChangesOpen(next);
      if (next) {
        setLocalBranchOpen(false);
        setLocalOverflowOpen(false);
      }
    }
  };
  const setBranchOpen = (next: boolean) => {
    if (isCompact) {
      if (next) openOverlay("branch");
      else closeOverlay("branch");
    } else {
      setLocalBranchOpen(next);
      if (next) {
        setLocalChangesOpen(false);
        setLocalOverflowOpen(false);
      }
    }
  };
  const setOverflowOpen = (next: boolean) => {
    if (isCompact) {
      if (next) openOverlay("more");
      else closeOverlay("more");
    } else {
      setLocalOverflowOpen(next);
      if (next) {
        setLocalChangesOpen(false);
        setLocalBranchOpen(false);
      }
    }
  };

  const changesWrapRef = useRef<HTMLDivElement | null>(null);
  const branchWrapRef = useRef<HTMLDivElement | null>(null);
  const pullWrapRef = useRef<HTMLDivElement | null>(null);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!changesOpen && !branchOpen && !pullConfirmOpen && !overflowOpen) {
      return;
    }
    const onDocMouseDown = (e: MouseEvent) => {
      const node = e.target as Node;
      if (!isMobile && changesOpen && !changesWrapRef.current?.contains(node)) {
        setChangesOpen(false);
      }
      if (!isMobile && branchOpen && !branchWrapRef.current?.contains(node)) {
        setBranchOpen(false);
      }
      if (pullConfirmOpen && !pullWrapRef.current?.contains(node)) {
        setPullConfirmOpen(false);
      }
      if (!isMobile && overflowOpen && !overflowWrapRef.current?.contains(node)) {
        setOverflowOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setChangesOpen(false);
        setBranchOpen(false);
        setPullConfirmOpen(false);
        setOverflowOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  });

  const activeWorkspace: "script" | "map" | "thoughts" =
    viewMode === "map"
      ? "map"
      : viewMode === "formulas"
        ? "thoughts"
        : "script";

  const handleWorkspaceClick = (ws: "script" | "map" | "thoughts") => {
    if (onSelectWorkspace) {
      onSelectWorkspace(ws);
      return;
    }
    if (ws === "script") onChangeViewMode("diagram");
    else if (ws === "map") onChangeViewMode("map");
    else onChangeViewMode("formulas");
  };

  const syncStatusLabel =
    editedCount > 0
      ? `${editedCount} unpublished`
      : remoteAhead
        ? "Remote updates available"
        : "Up to date ✓";
  const syncStatusHint =
    editedCount > 0
      ? `${editedCount} unpublished ${editedCount === 1 ? "change" : "changes"} — click to inspect every one`
      : remoteAhead
        ? "GitHub has newer commits on this branch — click to inspect"
        : `${branch}: every local change is published — click to inspect`;

  const requestPull = () => {
    if (editedCount > 0) {
      setPullConfirmOpen((v) => !v);
      return;
    }
    onPullLatest();
  };

  const overflowItems = (
    <div className="flex flex-col gap-2 p-3 text-xs">
      <div
        className="flex items-center justify-between gap-2 border-b pb-1.5"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <span className="font-semibold" style={{ color: "var(--mss-ink)" }}>
          Studio Menu
        </span>
        <button
          type="button"
          onClick={() => setOverflowOpen(false)}
          className="rounded px-2 py-1 text-xs opacity-70 hover:opacity-100"
        >
          Close
        </button>
      </div>

      {/* Debug Diff view toggle (inside overflow on compact viewports) */}
      {isCompact && (
        <button
          type="button"
          data-testid="mss-overflow-debug-toggle"
          onClick={() => {
            onChangeViewMode(viewMode === "debug" ? "diagram" : "debug");
            setOverflowOpen(false);
          }}
          className="flex min-h-[44px] w-full items-center justify-between rounded-lg border px-3 py-2 text-left font-medium"
          style={{
            borderColor: viewMode === "debug" ? "var(--mss-cta)" : "var(--mss-border)",
            background: viewMode === "debug" ? "var(--accent-soft)" : "transparent",
            color: viewMode === "debug" ? "var(--mss-cta)" : "var(--mss-ink)",
          }}
        >
          <span>Debug Diff View</span>
          <span className="text-[11px] opacity-75">
            {viewMode === "debug" ? "Active" : "Off"}
          </span>
        </button>
      )}

      {viewMode === "formulas" && onOpenTresPreview && (
        <button
          type="button"
          data-testid="mss-overflow-tres-btn"
          onClick={() => {
            setOverflowOpen(false);
            onOpenTresPreview();
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium"
          style={{ borderColor: "var(--mss-border)" }}
        >
          .tres Preview &amp; Export Settings
        </button>
      )}

      {isMobile && !isSandbox && (
        <button
          type="button"
          disabled={syncBusy}
          onClick={() => {
            setOverflowOpen(false);
            requestPull();
          }}
          data-testid="mss-pull-latest"
          className="flex min-h-[44px] w-full items-center justify-between rounded-lg border px-3 py-2 text-left font-medium disabled:opacity-50"
          style={{
            borderColor: remoteAhead ? "var(--mss-cta)" : "var(--mss-border)",
            color: remoteAhead ? "var(--mss-cta)" : "var(--mss-ink)",
          }}
        >
          <span>↓ {remoteAhead ? "Pull latest updates" : `Pull from ${branch}`}</span>
          {remoteAhead && (
            <span className="text-[10px] font-semibold">Updates ready</span>
          )}
        </button>
      )}

      {/* Appearance (in overflow on mobile & tablet) */}
      {isCompact && (
        <div
          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
          style={{ borderColor: "var(--mss-border)" }}
        >
          <span className="font-medium">Theme</span>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as StudioTheme)}
              className="mss-pill min-h-[36px] cursor-pointer border px-2.5 text-xs outline-none"
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              {(Object.keys(THEME_LABELS) as StudioTheme[]).map((t) => (
                <option key={t} value={t}>
                  {THEME_LABELS[t]}
                </option>
              ))}
            </select>
            <AccentMenu />
          </div>
        </div>
      )}

      {onOpenFeatures && (
        <button
          type="button"
          data-testid="mss-features-page-toggle"
          aria-label="Open Features & Guide"
          onClick={() => {
            setOverflowOpen(false);
            onOpenFeatures();
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium sm:min-h-[36px]"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ★ Features &amp; Guide
        </button>
      )}

      <button
        type="button"
        aria-label="Refresh API"
        onClick={() => {
          setOverflowOpen(false);
          onRefreshApi();
        }}
        className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium sm:min-h-[36px]"
        style={{ borderColor: "var(--mss-border)" }}
      >
        ↻ Refresh API
      </button>

      {!isSandbox && (
        <button
          type="button"
          aria-label="Copy Writer Invite Link"
          onClick={() => {
            void globalThis.navigator?.clipboard?.writeText(window.location.href);
            setOverflowOpen(false);
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium sm:min-h-[36px]"
          style={{ borderColor: "var(--mss-border)" }}
        >
          🔗 Copy Writer Invite Link
        </button>
      )}

      {onDisconnect && (
        <button
          type="button"
          data-testid="mss-sign-out"
          aria-label="Disconnect Repository"
          onClick={() => {
            setOverflowOpen(false);
            (onSignOut ?? onDisconnect)();
          }}
          className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-rose-300 px-3 py-2 text-left font-semibold text-rose-600 sm:min-h-[36px]"
        >
          Disconnect Repository
        </button>
      )}
    </div>
  );

  /* ══ Smartphone (< 768px) — Minimal 48px Top Header ══ */
  if (isMobile) {
    const pillTitle =
      activeContextLabel ||
      (activeFileName ? activeFileName.replace(/\.dialogue$/i, "") : repoSlug);
    return (
      <header
        data-testid="mss-mobile-topbar"
        className="mss-frosted relative z-30 flex h-12 shrink-0 items-center gap-1.5 border-b px-2"
        style={{
          borderColor: "var(--mss-pane-divider)",
          color: "var(--mss-ink)",
        }}
      >
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle Folders"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-base"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ☰
        </button>

        {/* Active Context / Branch pill */}
        <button
          type="button"
          data-testid={isSandbox ? "mss-mobile-file-pill" : "mss-branch-pill"}
          onClick={() => {
            if (!isSandbox) {
              const next = !branchOpen;
              setBranchOpen(next);
              if (next) onListBranches();
            } else {
              onToggleSidebar();
            }
          }}
          className="mss-pill flex h-10 min-w-0 flex-1 items-center gap-1.5 border px-2.5 text-left text-xs font-medium"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
          }}
        >
          <span className="min-w-0 flex-1 truncate font-semibold">{pillTitle}</span>
          {!isSandbox && (
            <span
              className="max-w-[72px] shrink-0 truncate rounded px-1.5 py-0.5 font-mono text-[10px]"
              style={{
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
              }}
            >
              {branch}
            </span>
          )}
        </button>

        {/* Unified Sync Split-Pill: [● N | ↑ Push] */}
        <div
          data-testid="mss-mobile-sync-split"
          className="mss-pill flex h-10 shrink-0 items-stretch overflow-hidden border shadow-sm"
          style={{
            borderColor:
              editedCount > 0 || remoteAhead ? "var(--mss-cta)" : "var(--mss-border)",
            background: "var(--mss-card-bg)",
          }}
        >
          <m.button
            type="button"
            data-testid="mss-changes-pill"
            aria-expanded={changesOpen}
            aria-haspopup="dialog"
            aria-label={syncStatusHint}
            onClick={() => setChangesOpen(!changesOpen)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center gap-1 px-2 text-xs font-semibold"
            style={{ color: "var(--mss-ink)" }}
          >
            <span
              aria-hidden
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{
                background:
                  editedCount > 0
                    ? "var(--mss-cta)"
                    : remoteAhead
                      ? "#d97706"
                      : "#10b981",
              }}
            />
            {editedCount > 0 && <span className="tabular-nums">{editedCount}</span>}
          </m.button>
          <span
            aria-hidden
            className="w-px shrink-0 self-stretch"
            style={{ background: "var(--mss-border)" }}
          />
          <m.button
            type="button"
            onClick={onPublishClick}
            data-testid="mss-publish-button"
            aria-label={
              isSandbox
                ? `Push ${editedCount} file(s) to ${branch} (disabled in Sandbox)`
                : `Push ${editedCount} file(s) to ${branch} on GitHub`
            }
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="inline-flex min-h-[40px] min-w-[40px] items-center gap-1 px-2.5 text-xs font-semibold"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
            }}
          >
            ↑ Push
          </m.button>
        </div>

        {/* Overflow menu trigger */}
        <button
          type="button"
          data-testid="mss-topbar-overflow"
          aria-label="More options"
          aria-expanded={overflowOpen}
          onClick={() => setOverflowOpen(!overflowOpen)}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-base font-bold"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ⋯
        </button>

        {branchOpen && !isSandbox && (
          <BranchMenu
            currentBranch={branch}
            defaultBranch={defaultBranch}
            branches={branches}
            loading={branchesLoading}
            error={branchesError}
            dirtyCount={editedCount}
            busy={syncBusy}
            canSwitch
            onRefresh={onListBranches}
            onSwitch={(target) => {
              setBranchOpen(false);
              onSwitchBranch(target);
            }}
            onCreate={(name) => {
              setBranchOpen(false);
              onCreateBranch(name);
            }}
            onClose={() => setBranchOpen(false)}
          />
        )}

        {changesOpen && (
          <ChangesPopover
            branch={branch}
            changesIndex={changesIndex ?? EMPTY_CHANGES_INDEX}
            onTeleportToTarget={(target) => onTeleportToTarget?.(target)}
            onRevertFile={onRevertFile}
            onRevertAll={onRevertAll}
            revertAllTargetLabel={revertAllTargetLabel}
            draftStatus={draftStatus}
            draftSavedAt={draftSavedAt}
            onSaveDraftNow={onSaveDraftNow}
            onClose={() => setChangesOpen(false)}
          />
        )}

        {overflowOpen && (
          <BottomSheet
            ariaLabel="Studio menu"
            testId="mss-topbar-overflow-menu"
            onClose={() => setOverflowOpen(false)}
          >
            {overflowItems}
          </BottomSheet>
        )}

        {pullConfirmOpen && (
          <BottomSheet
            ariaLabel={`Discard local changes and pull ${branch}?`}
            testId="mss-pull-confirm"
            onClose={() => setPullConfirmOpen(false)}
          >
            <div className="space-y-3 p-4 text-xs">
              <p className="font-semibold">
                Pull {branch} with {editedCount} unpublished{" "}
                {editedCount === 1 ? "change" : "changes"}?
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                Pulling replaces local drafts with GitHub&apos;s latest files.
                {remoteAhead
                  ? " Merge & Pull folds remote commits into your drafts without losing them."
                  : " Push first to keep them, or discard and pull."}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPullConfirmOpen(false)}
                  data-testid="mss-pull-confirm-cancel"
                  className="min-h-[44px] rounded-lg border px-3 py-1.5 font-medium"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  Cancel
                </button>
                {remoteAhead && (
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={() => {
                      setPullConfirmOpen(false);
                      onMergePull();
                    }}
                    data-testid="mss-pull-confirm-merge"
                    className="mss-pill min-h-[44px] border px-3 py-1.5 font-semibold"
                    style={{
                      borderColor: "var(--mss-cta)",
                      background: "var(--accent-soft)",
                      color: "var(--mss-cta)",
                    }}
                  >
                    Merge &amp; Pull
                  </button>
                )}
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={() => {
                    setPullConfirmOpen(false);
                    onPullLatest();
                  }}
                  data-testid="mss-pull-confirm-discard"
                  className="min-h-[44px] rounded-lg border border-rose-400 px-3 py-1.5 font-semibold text-rose-700"
                >
                  Discard &amp; Pull
                </button>
              </div>
            </div>
          </BottomSheet>
        )}
      </header>
    );
  }

  /* ══ Desktop (>= 1024px) & Tablet (768px – 1023px) — Single-Row Consolidated TopBar ══ */
  return (
    <header
      className="mss-frosted relative z-30 flex h-12 shrink-0 flex-nowrap items-center gap-1.5 border-b px-3"
      style={{
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
      }}
    >
      {/* ══ Cluster 1 — Context & GitHub ══ */}
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle Folders"
          title="Toggle Folders (Cmd/Ctrl + B)"
          className={`flex ${CTRL_H} w-8 shrink-0 items-center justify-center rounded-lg border text-sm`}
          style={{ borderColor: "var(--mss-border)" }}
        >
          ☰
        </button>
        <span
          className="min-w-0 truncate text-sm font-semibold tracking-tight"
          title={repoSlug}
        >
          {repoSlug}
        </span>

        {isSandbox && (
          <span
            className="mss-pill hidden shrink-0 whitespace-nowrap border px-2 py-0.5 text-[11px] font-medium md:inline-flex"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-surface-elevated)",
              color: "var(--mss-ink-muted)",
            }}
          >
            Sandbox Mode (Local Only)
          </span>
        )}

        {!isSandbox && (
          <>
            <ClusterDivider />
            <div ref={branchWrapRef} className="relative inline-flex shrink-0">
              <m.button
                type="button"
                data-testid="mss-branch-pill"
                aria-expanded={branchOpen}
                aria-haspopup="menu"
                aria-label={`Branch ${branch} — switch or create a branch`}
                title={branch === defaultBranch ? `${branch} · default branch` : branch}
                onClick={() => {
                  const next = !branchOpen;
                  setBranchOpen(next);
                  if (next) onListBranches();
                }}
                whileTap={TAP_DETENT}
                transition={SPRING_TACTILE}
                className={`mss-pill inline-flex ${CTRL_H} items-center gap-1.5 whitespace-nowrap border px-2.5 text-xs font-medium`}
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink)",
                  background: "var(--mss-card-bg)",
                }}
              >
                <svg
                  aria-hidden
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="6" y1="3" x2="6" y2="15" />
                  <circle cx="18" cy="6" r="3" />
                  <circle cx="6" cy="18" r="3" />
                  <path d="M18 9a9 9 0 0 1-9 9" />
                </svg>
                <span className="max-w-[140px] truncate font-mono">{branch}</span>
                {branch === defaultBranch && (
                  <span
                    className="hidden rounded px-1 py-0.5 text-[9px] font-semibold xl:inline"
                    style={{
                      background: "var(--mss-pill-condition-bg)",
                      color: "var(--mss-pill-condition-ink)",
                    }}
                  >
                    default
                  </span>
                )}
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                  className={`transition-transform duration-150 ${branchOpen ? "rotate-180" : ""}`}
                >
                  <path
                    d="M3 4.5 6 7.5 9 4.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </m.button>
              <AnimatePresence>
                {branchOpen && (
                  <BranchMenu
                    currentBranch={branch}
                    defaultBranch={defaultBranch}
                    branches={branches}
                    loading={branchesLoading}
                    error={branchesError}
                    dirtyCount={editedCount}
                    busy={syncBusy}
                    canSwitch
                    onRefresh={onListBranches}
                    onSwitch={(target) => {
                      setBranchOpen(false);
                      onSwitchBranch(target);
                    }}
                    onCreate={(name) => {
                      setBranchOpen(false);
                      onCreateBranch(name);
                    }}
                    onClose={() => setBranchOpen(false)}
                  />
                )}
              </AnimatePresence>
            </div>
          </>
        )}

        <div ref={changesWrapRef} className="relative inline-flex shrink-0">
          <m.button
            type="button"
            data-testid="mss-changes-pill"
            aria-expanded={changesOpen}
            aria-haspopup="dialog"
            aria-label={
              editedCount > 0
                ? `${editedCount} unpublished ${editedCount === 1 ? "change" : "changes"} — inspect them`
                : remoteAhead
                  ? "Remote branch has newer commits — inspect changes"
                  : `${branch}: everything published — inspect changes`
            }
            onClick={() => setChangesOpen(!changesOpen)}
            title={syncStatusHint}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className={`mss-pill inline-flex ${CTRL_H} items-center gap-1.5 whitespace-nowrap border px-2.5 text-xs font-medium transition-colors`}
            style={{
              borderColor:
                editedCount > 0 || remoteAhead
                  ? "var(--mss-cta)"
                  : "var(--mss-border)",
              color: editedCount > 0 ? "var(--mss-ink)" : "var(--mss-ink-muted)",
              background: "var(--mss-card-bg)",
            }}
          >
            <span>{syncStatusLabel}</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
              className={`transition-transform duration-150 ${changesOpen ? "rotate-180" : ""}`}
            >
              <path
                d="M3 4.5 6 7.5 9 4.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </m.button>

          <AnimatePresence>
            {changesOpen && (
              <ChangesPopover
                branch={branch}
                changesIndex={changesIndex ?? EMPTY_CHANGES_INDEX}
                onTeleportToTarget={(target) => onTeleportToTarget?.(target)}
                onRevertFile={onRevertFile}
                onRevertAll={onRevertAll}
                revertAllTargetLabel={revertAllTargetLabel}
                draftStatus={draftStatus}
                draftSavedAt={draftSavedAt}
                onSaveDraftNow={onSaveDraftNow}
                onClose={() => setChangesOpen(false)}
              />
            )}
          </AnimatePresence>
        </div>

        <ClusterDivider />

        {!isSandbox && (
          <div ref={pullWrapRef} className="relative shrink-0">
            <m.button
              type="button"
              onClick={requestPull}
              disabled={syncBusy}
              aria-label={`Pull latest from ${branch}`}
              title={`Downloads the newest commits of ${repoSlug}/${branch} into this workspace`}
              data-testid="mss-pull-latest"
              whileTap={syncBusy ? undefined : TAP_DETENT}
              transition={SPRING_TACTILE}
              className={`mss-pill inline-flex ${CTRL_H} items-center gap-1 whitespace-nowrap border px-2.5 text-xs font-medium disabled:opacity-50`}
              style={{
                borderColor: remoteAhead ? "var(--mss-cta)" : "var(--mss-border)",
                color: remoteAhead ? "var(--mss-cta)" : "var(--mss-ink)",
                background: remoteAhead ? "var(--accent-soft)" : "transparent",
              }}
            >
              ↓{" "}
              {syncBusy ? (
                "Syncing…"
              ) : remoteAhead ? (
                "Pull latest"
              ) : (
                <>
                  Pull <span className="hidden xl:inline">from {branch}</span>
                </>
              )}
            </m.button>

            {pullConfirmOpen && (
              <div
                role="alertdialog"
                aria-label={`Discard local changes and pull ${branch}?`}
                data-testid="mss-pull-confirm"
                className="absolute left-0 top-full z-50 mt-1.5 w-[300px] max-w-[calc(100vw-24px)] rounded-xl border p-3 text-[11px] shadow-xl"
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-card-bg)",
                  color: "var(--mss-ink)",
                }}
              >
                <p className="font-semibold">
                  Pull {branch} with {editedCount} unpublished{" "}
                  {editedCount === 1 ? "change" : "changes"}?
                </p>
                <p className="mt-1 leading-relaxed" style={{ color: "var(--mss-ink-muted)" }}>
                  Pulling replaces the local drafts with GitHub&apos;s latest files.
                  {remoteAhead
                    ? ` GitHub also has new commits on ${branch}.`
                    : ""}{" "}
                  {remoteAhead
                    ? "Merge & Pull folds those commits into your drafts without losing them."
                    : "Push first to keep them, or discard and pull."}
                </p>
                <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPullConfirmOpen(false)}
                    data-testid="mss-pull-confirm-cancel"
                    className="whitespace-nowrap rounded border px-2.5 py-1 font-medium"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    Cancel
                  </button>
                  {remoteAhead && (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => {
                        setPullConfirmOpen(false);
                        onMergePull();
                      }}
                      data-testid="mss-pull-confirm-merge"
                      className="mss-pill whitespace-nowrap rounded border px-2.5 py-1 font-semibold disabled:opacity-50"
                      style={{
                        borderColor: "var(--mss-cta)",
                        background: "var(--accent-soft)",
                        color: "var(--mss-cta)",
                      }}
                    >
                      Merge &amp; Pull
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={() => {
                      setPullConfirmOpen(false);
                      onPullLatest();
                    }}
                    data-testid="mss-pull-confirm-discard"
                    className="whitespace-nowrap rounded border border-rose-400 px-2.5 py-1 font-semibold text-rose-700 disabled:opacity-50"
                  >
                    Discard &amp; Pull
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <m.button
          type="button"
          onClick={onPublishClick}
          data-testid="mss-publish-button"
          aria-label={
            isSandbox
              ? `Push ${editedCount} file(s) to ${branch} (disabled in Sandbox)`
              : `Push ${editedCount} file(s) to ${branch} on GitHub`
          }
          title={
            isSandbox
              ? "Sandbox drafts stay local — connect GitHub to push"
              : `Upload your local drafts to ${repoSlug} · branch ${branch}`
          }
          whileTap={TAP_DETENT}
          whileHover={{ scale: 1.02 }}
          transition={SPRING_TACTILE}
          className={`mss-pill inline-flex ${CTRL_H} shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-xs font-semibold shadow-sm`}
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
          }}
        >
          {editedCount > 0 && (
            <span
              aria-hidden
              data-testid="mss-dirty-dot"
              className="mss-dirty-dot inline-block h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: "var(--mss-cta-ink)" }}
            />
          )}
          <span className="inline xl:hidden">↑ Push {editedCount}</span>
          <span className="hidden xl:inline">
            ↑ Push {editedCount} file{editedCount === 1 ? "" : "s"} to {branch}
          </span>
        </m.button>
      </div>

      {/* ══ Cluster 2 — Isolated History (Undo/Redo) ══ */}
      <ClusterDivider />
      <div
        className={`flex ${CTRL_H} shrink-0 items-center overflow-hidden rounded-lg border`}
        style={{ borderColor: "var(--mss-border)" }}
      >
        <m.button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          data-testid="mss-undo"
          whileTap={canUndo ? TAP_DETENT : undefined}
          transition={SPRING_TACTILE}
          className="flex h-full w-8 items-center justify-center border-r text-xs disabled:cursor-not-allowed disabled:opacity-40"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />
          </svg>
        </m.button>
        <m.button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          data-testid="mss-redo"
          whileTap={canRedo ? TAP_DETENT : undefined}
          transition={SPRING_TACTILE}
          className="flex h-full w-8 items-center justify-center text-xs disabled:cursor-not-allowed disabled:opacity-40"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13" />
          </svg>
        </m.button>
      </div>

      {/* ══ Cluster 3 — Primary Workspace Switcher (Script | Map | Thoughts) ══ */}
      <ClusterDivider />
      <div
        data-testid="mss-workspace-switcher"
        className={`mss-pill flex ${CTRL_H} shrink-0 items-center border p-0.5 text-xs`}
        style={{ borderColor: "var(--mss-border)" }}
      >
        {(["script", "map", "thoughts"] as const).map((ws) => {
          const active = !filesActive && activeWorkspace === ws;
          const reduced = prefersReducedMotion();
          return (
            <m.button
              key={ws}
              type="button"
              data-testid={`mss-workspace-${ws}`}
              aria-pressed={active}
              onClick={() => handleWorkspaceClick(ws)}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill relative h-full whitespace-nowrap px-2.5 text-xs font-medium capitalize"
              style={{
                color: active ? "var(--mss-cta-ink)" : "var(--mss-ink-muted)",
              }}
            >
              {active && (
                <m.span
                  layoutId={reduced ? undefined : "mss-desktop-workspace-pill"}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 440, damping: 36 }
                  }
                  aria-hidden="true"
                  className="mss-pill pointer-events-none absolute inset-0"
                  style={{ background: "var(--mss-cta)" }}
                />
              )}
              <span className="relative z-10">{ws}</span>
            </m.button>
          );
        })}
      </div>

      {/* ══ Cluster 4 — Utility (Theme/Accent on Desktop + Overflow ⋯) ══ */}
      <ClusterDivider />
      <div className="flex shrink-0 items-center gap-1">
        {!isTablet && (
          <>
            <select
              aria-label="Theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as StudioTheme)}
              className={`mss-pill ${CTRL_H} shrink-0 cursor-pointer whitespace-nowrap border px-2.5 text-xs outline-none`}
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              {(Object.keys(THEME_LABELS) as StudioTheme[]).map((t) => (
                <option key={t} value={t}>
                  {THEME_LABELS[t]}
                </option>
              ))}
            </select>
            <AccentMenu />
          </>
        )}

        <div ref={overflowWrapRef} className="relative flex shrink-0 items-center">
          <button
            type="button"
            data-testid="mss-topbar-overflow"
            aria-label="More options"
            aria-expanded={overflowOpen}
            onClick={() => setOverflowOpen(!overflowOpen)}
            className={`flex ${CTRL_H} w-9 items-center justify-center rounded-lg border text-base font-bold`}
            style={{ borderColor: "var(--mss-border)" }}
          >
            ⋯
          </button>
          {overflowOpen && (
            <div
              role="dialog"
              aria-label="Studio menu"
              data-testid="mss-topbar-overflow-menu"
              className="mss-frosted absolute right-0 top-full z-50 mt-1.5 w-[280px] max-w-[calc(100vw-24px)] rounded-xl border shadow-xl"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-card-bg)",
                color: "var(--mss-ink)",
              }}
            >
              {overflowItems}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
