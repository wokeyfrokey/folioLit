import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { useStudioTheme, type StudioTheme } from "../theme/ThemeProvider";
import { AccentMenu } from "./AccentMenu";
import { ChangesPopover, type TeleportTarget } from "./ChangesPopover";
import type { WorkspaceChangesIndex } from "../utils/workspace-changes";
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
  hasUpstreamDrift?: boolean;
  onRebaseSync?: () => void;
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
  hasUpstreamDrift,
  onRebaseSync,
  onDisconnect,
  onSignOut,
  onPublishClick,
}: TopBarProps) {
  const { theme, setTheme } = useStudioTheme();
  const [changesOpen, setChangesOpen] = useState(false);
  const changesWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!changesOpen) {
      return;
    }
    const onDocMouseDown = (e: MouseEvent) => {
      if (!changesWrapRef.current?.contains(e.target as Node)) {
        setChangesOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setChangesOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [changesOpen]);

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
        <div ref={changesWrapRef} className="relative hidden md:inline-flex">
          <m.button
            type="button"
            data-testid="mss-changes-pill"
            aria-expanded={changesOpen}
            aria-haspopup="dialog"
            aria-label={
              editedCount > 0
                ? `${branch}: ${editedCount} edited files — inspect changes`
                : `${branch}: workspace synced — inspect changes`
            }
            onClick={() => setChangesOpen((v) => !v)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill inline-flex min-h-[28px] items-center gap-1.5 border px-2.5 py-0.5 text-xs font-medium transition-colors"
            style={{
              borderColor: editedCount > 0 ? "var(--mss-cta)" : "var(--mss-border)",
              color: editedCount > 0 ? "var(--mss-ink)" : "var(--mss-ink-muted)",
              background: "var(--mss-card-bg)",
            }}
          >
            <span>
              {branch} · {editedCount > 0 ? `${editedCount} edited` : "Synced ✓"}
            </span>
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

        {hasUpstreamDrift && onRebaseSync && (
          <button
            type="button"
            onClick={onRebaseSync}
            className="mss-pill min-h-[40px] px-3 py-1 text-xs font-semibold sm:min-h-[28px]"
            style={{
              background: "var(--mss-pill-condition-bg)",
              color: "var(--mss-pill-condition-ink)",
            }}
          >
            ⇄ Rebase &amp; Sync
          </button>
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
          <span className="sm:hidden">↑ Publish ({editedCount})</span>
          <span className="hidden sm:inline">↑ Publish to GitHub ({editedCount})</span>
        </m.button>
      </div>
    </header>
  );
}
