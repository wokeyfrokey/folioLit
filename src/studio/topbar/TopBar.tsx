import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { useStudioTheme, type StudioTheme } from "../theme/ThemeProvider";
import { AccentMenu } from "./AccentMenu";
import { BranchMenu } from "./BranchMenu";
import { ChangesPopover, type TeleportTarget } from "./ChangesPopover";
import type { WorkspaceChangesIndex } from "../utils/workspace-changes";
import type { BranchInfo } from "@core/ports/repository-driver.port";
import { TAP_DETENT, SPRING_TACTILE } from "../ui/motion-tokens";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

export interface TopBarProps {
  repoSlug: string;
  activeFileName?: string | null;
  branch: string;
  isSandbox: boolean;
  editedCount: number;
  changesIndex?: WorkspaceChangesIndex;
  onTeleportToTarget?: (target: TeleportTarget) => void;
  onRevertFile?: (fileId: string) => void;
  viewMode: "diagram" | "debug" | "split" | "map";
  onChangeViewMode: (mode: "diagram" | "debug" | "split" | "map") => void;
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

/**
 * Single-row layout contract for every interactive control in the bar:
 * exact 32px height on desktop, ≥40px touch targets below `sm`, and NEVER
 * wrapping label text (the repo title truncates instead — see the left cluster).
 */
const CTRL_H = "min-h-[40px] sm:h-8 sm:min-h-0";

/** Hairline seam between conceptual clusters (never shrinks or wraps). */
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
  branch,
  isSandbox,
  editedCount,
  changesIndex,
  onTeleportToTarget,
  onRevertFile,
  viewMode,
  onChangeViewMode,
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
  const [changesOpen, setChangesOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [pullConfirmOpen, setPullConfirmOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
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
  }, [changesOpen, branchOpen, pullConfirmOpen, overflowOpen, isMobile]);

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
      <div className="flex items-center justify-between gap-2 pb-1 border-b" style={{ borderColor: "var(--mss-border)" }}>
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

      {/* Debug Diff view toggle (hidden from primary bar on phones & tablets) */}
      <button
        type="button"
        data-testid="mss-overflow-debug-toggle"
        onClick={() => {
          onChangeViewMode(viewMode === "debug" ? "diagram" : "debug");
          setOverflowOpen(false);
        }}
        className="flex min-h-[40px] w-full items-center justify-between rounded-lg border px-3 py-2 text-left font-medium"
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

      {isMobile && !isSandbox && (
        <button
          type="button"
          disabled={syncBusy}
          onClick={() => {
            setOverflowOpen(false);
            requestPull();
          }}
          data-testid="mss-pull-latest"
          className="flex min-h-[40px] w-full items-center justify-between rounded-lg border px-3 py-2 text-left font-medium disabled:opacity-50"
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

      {/* Appearance */}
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
            className="mss-pill min-h-[34px] cursor-pointer border px-2.5 text-xs outline-none"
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

      {onOpenFeatures && (
        <button
          type="button"
          data-testid="mss-features-page-toggle"
          onClick={() => {
            setOverflowOpen(false);
            onOpenFeatures();
          }}
          className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ★ Features &amp; Guide
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          setOverflowOpen(false);
          onRefreshApi();
        }}
        className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium"
        style={{ borderColor: "var(--mss-border)" }}
      >
        ↻ Refresh Godot API
      </button>

      {!isSandbox && (
        <button
          type="button"
          onClick={() => {
            void globalThis.navigator?.clipboard?.writeText(window.location.href);
            setOverflowOpen(false);
          }}
          className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left font-medium"
          style={{ borderColor: "var(--mss-border)" }}
        >
          🔗 Copy Writer Invite Link
        </button>
      )}

      {onDisconnect && (
        <button
          type="button"
          data-testid="mss-sign-out"
          onClick={() => {
            setOverflowOpen(false);
            (onSignOut ?? onDisconnect)();
          }}
          className="flex min-h-[40px] w-full items-center gap-2 rounded-lg border border-rose-300 px-3 py-2 text-left font-semibold text-rose-600"
        >
          Disconnect Repository
        </button>
      )}
    </div>
  );

  if (isMobile) {
    const pillTitle = activeFileName
      ? activeFileName.replace(/\.dialogue$/i, "")
      : repoSlug;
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

        {/* Active File / Branch pill */}
        <button
          type="button"
          data-testid={isSandbox ? "mss-mobile-file-pill" : "mss-branch-pill"}
          onClick={() => {
            if (!isSandbox) {
              setBranchOpen((v) => !v);
              if (!branchOpen) onListBranches();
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
              className="shrink-0 truncate max-w-[76px] rounded px-1.5 py-0.5 font-mono text-[10px]"
              style={{
                background: "var(--accent-soft)",
                color: "var(--mss-cta)",
              }}
            >
              {branch}
            </span>
          )}
        </button>

        {/* Push/Pull status dot → Changes Bottom Sheet */}
        <m.button
          type="button"
          data-testid="mss-changes-pill"
          aria-expanded={changesOpen}
          aria-haspopup="dialog"
          aria-label={syncStatusHint}
          onClick={() => setChangesOpen((v) => !v)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill relative flex h-10 min-w-[40px] shrink-0 items-center justify-center gap-1 border px-2 text-xs font-semibold"
          style={{
            borderColor:
              editedCount > 0 || remoteAhead ? "var(--mss-cta)" : "var(--mss-border)",
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
          }}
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

        {/* Compact Push trigger */}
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
          className="mss-pill inline-flex h-10 shrink-0 items-center gap-1 px-2.5 text-xs font-semibold shadow-sm"
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
          }}
        >
          ↑ Push
        </m.button>

        {/* Overflow menu trigger */}
        <button
          type="button"
          data-testid="mss-topbar-overflow"
          aria-label="More options"
          aria-expanded={overflowOpen}
          onClick={() => setOverflowOpen((v) => !v)}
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
                  className="min-h-[40px] rounded-lg border px-3 py-1.5 font-medium"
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
                    className="mss-pill min-h-[40px] border px-3 py-1.5 font-semibold"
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
                  className="min-h-[40px] rounded-lg border border-rose-400 px-3 py-1.5 font-semibold text-rose-700"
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

  return (
    <header
      className="mss-frosted relative z-30 flex min-h-[52px] shrink-0 flex-wrap items-center gap-2 border-b px-2.5 py-1.5 sm:h-12 sm:flex-nowrap sm:gap-0 sm:px-3 sm:py-0"
      style={{
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
      }}
    >
      {/* ══ LEFT — workspace identity, git context, sync actions ══
          Desktop: single row (`flex-1 + min-w-0 + truncate` on the title —
          when space runs short the repo name shrinks, never a pill).
          Below sm the header wraps and controls grow to 40px touch targets. */}
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle Folders"
          title="Toggle Folders (Cmd/Ctrl + B)"
          className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border text-sm sm:h-8 sm:min-h-0 sm:min-w-0"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ☰
        </button>
        <span className="min-w-0 truncate text-sm font-semibold tracking-tight">
          {repoSlug}
        </span>

        {!isSandbox && (
          <>
            <ClusterDivider />

            {/* Branch & status context cluster: WHERE + WHAT is pending. */}
            <div ref={branchWrapRef} className="relative inline-flex shrink-0">
              <m.button
                type="button"
                data-testid="mss-branch-pill"
                aria-expanded={branchOpen}
                aria-haspopup="menu"
                aria-label={`Branch ${branch} — switch or create a branch`}
                title={branch === defaultBranch ? `${branch} · default branch` : branch}
                onClick={() => {
                  setBranchOpen((v) => !v);
                  if (!branchOpen) onListBranches();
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
                <span className="max-w-[160px] truncate font-mono">{branch}</span>
                {branch === defaultBranch && (
                  <span
                    className="hidden rounded px-1 py-0.5 text-[9px] font-semibold lg:inline"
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

        {/* Status badge: plain-language sync state (or local-drafts state in
            Sandbox — it is the changes inspector, not a network control);
            click → per-file changes. */}
        <div ref={changesWrapRef} className="relative hidden shrink-0 md:inline-flex">
              <m.button
                type="button"
                data-testid="mss-changes-pill"
                aria-expanded={changesOpen}
                aria-haspopup="dialog"
                aria-label={
                  editedCount > 0
                    ? `${editedCount} unpublished ${editedCount === 1 ? "change" : "changes"} — inspect them`
                    : remoteAhead
                      ? `Remote branch has newer commits — inspect changes`
                      : `${branch}: everything published — inspect changes`
                }
                onClick={() => setChangesOpen((v) => !v)}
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
                    onClose={() => setChangesOpen(false)}
                  />
                )}
              </AnimatePresence>
            </div>

        {isSandbox && (
          <span
            className={`mss-pill hidden ${CTRL_H} shrink-0 items-center whitespace-nowrap px-2.5 text-xs font-medium xl:inline-flex`}
            style={{
              background: "var(--mss-pill-condition-bg)",
              color: "var(--mss-pill-condition-ink)",
            }}
          >
            Sandbox Mode (Local Only)
          </span>
        )}

        <ClusterDivider />

        {/* Git sync cluster: read remote (Pull) then publish (Push = primary). */}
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
              className={`mss-pill inline-flex ${CTRL_H} items-center gap-1.5 whitespace-nowrap border px-2.5 text-xs font-medium disabled:opacity-50`}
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
                /* Full target visible from xl up; below it the pill shrinks
                   to "↓ Pull" while the aria-label keeps the complete name.
                   (textContent always carries "Pull from <branch>" for the
                   CLARITY specs.) */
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

      {/* ══ CENTER — editing & view modes (segmented, joined) ══ */}
      <div className="flex shrink-0 items-center gap-1.5">
        {/* Undo/Redo share one segmented shell: they are one concept pair. */}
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
            className="flex min-h-[40px] w-10 items-center justify-center border-r text-xs disabled:cursor-not-allowed disabled:opacity-40 sm:h-full sm:min-h-0 sm:w-8"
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
            className="flex min-h-[40px] w-10 items-center justify-center text-xs disabled:cursor-not-allowed disabled:opacity-40 sm:h-full sm:min-h-0 sm:w-8"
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

        <div
          className={`mss-pill flex ${CTRL_H} shrink-0 items-center border p-0.5 text-xs`}
          style={{ borderColor: "var(--mss-border)" }}
        >
          {(isTablet
            ? (["diagram", "split", "map"] as const)
            : (["diagram", "split", "debug", "map"] as const)
          ).map((mode) => (
            <m.button
              key={mode}
              type="button"
              onClick={() => onChangeViewMode(mode)}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill min-h-[40px] whitespace-nowrap px-3 text-xs capitalize sm:h-full sm:min-h-0 sm:px-2.5"
              style={
                viewMode === mode
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              {mode}
            </m.button>
          ))}
        </div>
      </div>

      {/* ══ RIGHT — utilities, appearance, session ══ */}
      {isTablet ? (
        <div ref={overflowWrapRef} className="relative ml-1.5 flex shrink-0 items-center">
          <button
            type="button"
            data-testid="mss-topbar-overflow"
            aria-label="More options"
            aria-expanded={overflowOpen}
            onClick={() => setOverflowOpen((v) => !v)}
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
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          {/* Info / utility pair. Short labels; full meaning stays in tooltips. */}
          {onOpenFeatures && (
            <m.button
              type="button"
              onClick={onOpenFeatures}
              data-testid="mss-features-page-toggle"
              aria-label="Open Features & Guide"
              title="Features & Guide"
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className={`mss-pill hidden ${CTRL_H} shrink-0 items-center whitespace-nowrap border px-2.5 text-xs font-medium sm:inline-flex`}
              style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
            >
              ★ Guide
            </m.button>
          )}
          <button
            type="button"
            onClick={onRefreshApi}
            aria-label="Refresh API"
            title="Re-read the Godot project's scripts & flags from GitHub"
            className={`hidden ${CTRL_H} shrink-0 items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium sm:inline-flex`}
            style={{ borderColor: "var(--mss-border)" }}
          >
            ↻ Refresh API
          </button>

          <ClusterDivider />

          {/* Appearance pair: same height, same pill language. */}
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

          <ClusterDivider className="lg:block" />

          {/* Session pair: share access / leave. Full wording in aria + title. */}
          {!isSandbox && (
            <button
              type="button"
              onClick={() => {
                void globalThis.navigator?.clipboard?.writeText(window.location.href);
              }}
              aria-label="Copy Writer Invite Link"
              title="Copy a writer invite link for this workspace URL"
              className={`hidden ${CTRL_H} shrink-0 items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium lg:inline-flex`}
              style={{ borderColor: "var(--mss-border)" }}
            >
              🔗 Invite
            </button>
          )}
          {onDisconnect && (
            <button
              type="button"
              onClick={onSignOut ?? onDisconnect}
              aria-label="Disconnect Repository"
              title="Disconnect this GitHub repository from the studio"
              data-testid="mss-sign-out"
              className={`hidden ${CTRL_H} shrink-0 items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium sm:inline-flex`}
              style={{ borderColor: "var(--mss-border)" }}
            >
              Disconnect
            </button>
          )}
        </div>
      )}
    </header>
  );
}
