import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { useStudioTheme, type StudioTheme } from "../theme/ThemeProvider";
import { AccentMenu } from "./AccentMenu";
import { BranchMenu } from "./BranchMenu";
import { ChangesPopover, type TeleportTarget } from "./ChangesPopover";
import type { WorkspaceChangesIndex } from "../utils/workspace-changes";
import type { BranchInfo } from "@core/ports/repository-driver.port";
import { TAP_DETENT, SPRING_TACTILE } from "../ui/motion-tokens";

export interface TopBarProps {
  repoSlug: string;
  branch: string;
  isSandbox: boolean;
  editedCount: number;
  changesIndex?: WorkspaceChangesIndex;
  onTeleportToTarget?: (target: TeleportTarget) => void;
  onRevertFile?: (fileId: string) => void;
  viewMode: "diagram" | "debug" | "split";
  onChangeViewMode: (mode: "diagram" | "debug" | "split") => void;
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

export function TopBar({
  repoSlug,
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
  const [changesOpen, setChangesOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const [pullConfirmOpen, setPullConfirmOpen] = useState(false);
  const changesWrapRef = useRef<HTMLDivElement | null>(null);
  const branchWrapRef = useRef<HTMLDivElement | null>(null);
  const pullWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!changesOpen && !branchOpen && !pullConfirmOpen) {
      return;
    }
    const onDocMouseDown = (e: MouseEvent) => {
      const node = e.target as Node;
      if (changesOpen && !changesWrapRef.current?.contains(node)) {
        setChangesOpen(false);
      }
      if (branchOpen && !branchWrapRef.current?.contains(node)) {
        setBranchOpen(false);
      }
      if (pullConfirmOpen && !pullWrapRef.current?.contains(node)) {
        setPullConfirmOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setChangesOpen(false);
        setBranchOpen(false);
        setPullConfirmOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [changesOpen, branchOpen, pullConfirmOpen]);

  const syncStatusLabel =
    editedCount > 0
      ? `${editedCount} unpublished ${editedCount === 1 ? "change" : "changes"}`
      : remoteAhead
        ? "Remote updates available"
        : "Up to date ✓";

  const requestPull = () => {
    if (editedCount > 0) {
      setPullConfirmOpen((v) => !v);
      return;
    }
    onPullLatest();
  };

  return (
    <header
      className="mss-frosted relative z-30 flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-2.5 py-1.5 sm:flex-nowrap sm:px-3 sm:py-0"
      style={{
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle Folders"
          title="Toggle Folders (Cmd/Ctrl + B)"
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border px-2 py-1 text-xs font-medium sm:min-h-[30px] sm:min-w-[30px]"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ☰
        </button>
        <span className="truncate text-sm font-semibold tracking-tight max-w-[120px] sm:max-w-none">
          {repoSlug}
        </span>

        {/* Branch context: which branch am I editing? Click → switch/create. */}
        {!isSandbox && (
          <div ref={branchWrapRef} className="relative inline-flex">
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
              className="mss-pill inline-flex min-h-[28px] items-center gap-1.5 border px-2.5 py-0.5 text-xs font-medium"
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
        )}

        {/* Status badge: plain-language sync state; click → per-file changes. */}
        <div ref={changesWrapRef} className="relative hidden md:inline-flex">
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
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill inline-flex min-h-[28px] items-center gap-1.5 border px-2.5 py-0.5 text-xs font-medium transition-colors"
            style={{
              borderColor:
                editedCount > 0 || remoteAhead ? "var(--mss-cta)" : "var(--mss-border)",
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
            className="mss-pill hidden px-2.5 py-0.5 text-xs font-medium lg:inline-flex"
            style={{
              background: "var(--mss-pill-condition-bg)",
              color: "var(--mss-pill-condition-ink)",
            }}
          >
            Sandbox Mode (Local Only)
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {!isSandbox && (
          <div ref={pullWrapRef} className="relative">
            <m.button
              type="button"
              onClick={requestPull}
              disabled={syncBusy}
              aria-label={`Pull latest from ${branch}`}
              title={`Downloads the newest commits of ${repoSlug}/${branch} into this workspace`}
              data-testid="mss-pull-latest"
              whileTap={syncBusy ? undefined : TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill inline-flex min-h-[40px] items-center gap-1.5 border px-2.5 py-1 text-xs font-medium sm:min-h-[28px]"
              style={{
                borderColor: remoteAhead ? "var(--mss-cta)" : "var(--mss-border)",
                color: remoteAhead ? "var(--mss-cta)" : "var(--mss-ink)",
                background: remoteAhead ? "var(--accent-soft)" : "transparent",
              }}
            >
              ↓ {syncBusy ? "Syncing…" : remoteAhead ? "Pull latest" : `Pull from ${branch}`}
            </m.button>

            {pullConfirmOpen && (
              <div
                role="alertdialog"
                aria-label={`Discard local changes and pull ${branch}?`}
                data-testid="mss-pull-confirm"
                className="absolute right-0 top-full z-50 mt-1.5 w-[300px] max-w-[calc(100vw-24px)] rounded-xl border p-3 text-[11px] shadow-xl"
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
                    className="rounded border px-2.5 py-1 font-medium"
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
                      className="mss-pill rounded border px-2.5 py-1 font-semibold disabled:opacity-50"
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
                    className="rounded border border-rose-400 px-2.5 py-1 font-semibold text-rose-700 disabled:opacity-50"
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
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          data-testid="mss-undo"
          whileTap={canUndo ? TAP_DETENT : undefined}
          transition={SPRING_TACTILE}
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border px-2 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[30px] sm:min-w-[30px]"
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
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border px-2 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[30px] sm:min-w-[30px]"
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
        <div
          className="mss-pill flex items-center border p-0.5 text-xs"
          style={{ borderColor: "var(--mss-border)" }}
        >
          {(["diagram", "split", "debug"] as const).map((mode) => (
            <m.button
              key={mode}
              type="button"
              onClick={() => onChangeViewMode(mode)}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill min-h-[40px] min-w-[40px] px-2.5 py-0.5 capitalize sm:min-h-[26px] sm:min-w-0"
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

        {onOpenFeatures && (
          <m.button
            type="button"
            onClick={onOpenFeatures}
            data-testid="mss-features-page-toggle"
            aria-label="Open Features & Guide"
            title="Features & Guide"
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill hidden min-h-[40px] items-center gap-1.5 border px-2.5 py-1 text-xs font-medium sm:inline-flex sm:min-h-[28px]"
            style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
          >
            ★ Features &amp; Guide
          </m.button>
        )}

        <button
          type="button"
          onClick={onRefreshApi}
          aria-label="Refresh API"
          className="hidden min-h-[40px] rounded-lg border px-2.5 py-1 text-xs font-medium sm:inline-flex sm:min-h-[28px] sm:items-center"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ↻ Refresh API
        </button>

        <select
          aria-label="Theme"
          value={theme}
          onChange={(e) => setTheme(e.target.value as StudioTheme)}
          className="mss-pill min-h-[40px] min-w-[44px] border px-2.5 py-1 text-xs outline-none sm:min-h-[28px]"
          style={{
            background: "var(--mss-card-bg)",
            borderColor: "var(--mss-border)",
          }}
        >
          {(Object.keys(THEME_LABELS) as StudioTheme[]).map((t) => (
            <option key={t} value={t}>
              {THEME_LABELS[t]}
            </option>
          ))}
        </select>

        <AccentMenu />

        {!isSandbox && (
          <button
            type="button"
            onClick={() => {
              void globalThis.navigator?.clipboard?.writeText(window.location.href);
            }}
            aria-label="Copy Writer Invite Link"
            className="hidden min-h-[40px] rounded-lg border px-2.5 py-1 text-xs font-medium lg:inline-flex lg:min-h-[28px] lg:items-center"
            style={{ borderColor: "var(--mss-border)" }}
          >
            🔗 Copy Writer Invite Link
          </button>
        )}

        {onDisconnect && (
          <button
            type="button"
            onClick={onSignOut ?? onDisconnect}
            aria-label="Disconnect Repository"
            data-testid="mss-sign-out"
            className="hidden min-h-[40px] rounded-lg border px-2.5 py-1 text-xs font-medium sm:inline-flex sm:min-h-[28px] sm:items-center"
            style={{ borderColor: "var(--mss-border)" }}
          >
            Disconnect
          </button>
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
          className="mss-pill inline-flex min-h-[40px] min-w-[44px] items-center gap-1.5 px-3 py-1.5 text-xs font-semibold shadow-sm sm:min-h-[30px] sm:px-3.5"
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
          <span className="sm:hidden">↑ Push {editedCount}</span>
          <span className="hidden sm:inline">
            ↑ Push {editedCount} file{editedCount === 1 ? "" : "s"} to {branch}
          </span>
        </m.button>
      </div>
    </header>
  );
}
