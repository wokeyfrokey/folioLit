/**
 * Branch picker dropdown anchored on the TopBar branch pill.
 *
 * Two deliberately SEPARATE sections (GitHub's own model made visible):
 *  1. “Switch to an existing branch” — remote branches from the driver, the
 *     current one checked, the default one badged. Switching re-pulls the
 *     workspace, so unpublished edits would be destroyed: when the workspace
 *     is dirty the menu never switches silently, it swaps into an inline
 *     “Discard & Switch / Cancel” confirmation first.
 *  2. “Create new branch” — an explicit action off the CURRENT branch with a
 *     live-sanitized name preview, inline Git-ref validation, and the plain
 *     promise the flow keeps: the new ref starts at the current branch's
 *     remote commit, so local drafts are carried over (nothing re-pulls).
 *
 * All network work lives in the callbacks App owns (which call the
 * github-octokit driver via the repository port); this component is pure UI.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { m } from "motion/react";
import type { BranchInfo } from "@core/ports/repository-driver.port";
import {
  POPOVER_TRANSITION,
  POPOVER_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";
import { sanitizeBranchName, validateBranchName } from "../utils/branch-name";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

export interface BranchMenuProps {
  currentBranch: string;
  defaultBranch: string;
  branches: BranchInfo[];
  loading: boolean;
  error: string | null;
  /** Count of files with unpublished local edits (drives the switch guard). */
  dirtyCount: number;
  /** True while a switch/create network operation is in flight. */
  busy: boolean;
  canSwitch: boolean;
  onRefresh: () => void;
  onSwitch: (branch: string) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}

function BranchGlyph() {
  return (
    <svg
      aria-hidden
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
  );
}

export function BranchMenu({
  currentBranch,
  defaultBranch,
  branches,
  loading,
  error,
  dirtyCount,
  busy,
  canSwitch,
  onRefresh,
  onSwitch,
  onCreate,
  onClose,
}: BranchMenuProps) {
  const { isMobile } = useViewportMode();
  const [mode, setMode] = useState<"list" | "create">("list");
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [rawName, setRawName] = useState("");
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const preview = useMemo(() => sanitizeBranchName(rawName), [rawName]);
  const taken = useMemo(
    () => branches.some((b) => b.name === preview),
    [branches, preview]
  );
  const validation = useMemo(() => {
    if (!preview) return "Enter a branch name.";
    if (preview === currentBranch) return `You are already on “${preview}”.`;
    if (taken) return `Branch “${preview}” already exists on the remote.`;
    return validateBranchName(preview);
  }, [preview, currentBranch, taken]);

  useEffect(() => {
    if (mode === "create") {
      nameInputRef.current?.focus();
    }
  }, [mode]);

  const rowBase =
    "flex min-h-[40px] sm:min-h-0 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50";

  const content = (
    <>
      <div
        className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b px-3 py-2"
        style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)" }}
      >
        <span className="text-xs font-semibold">
          {mode === "create" ? `New branch from ${currentBranch}` : "Branches"}
        </span>
        <button
          type="button"
          onClick={() => (mode === "create" ? setMode("list") : onRefresh())}
          className="rounded border px-1.5 py-0.5 text-[10px]"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
          data-testid="mss-branch-menu-back"
        >
          {mode === "create" ? "← Back" : "↻ Refresh"}
        </button>
      </div>

      {error && (
        <p
          data-testid="mss-branch-menu-error"
          role="alert"
          className="mx-3 mt-2 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800"
        >
          {error}
        </p>
      )}

      {mode === "list" && (
        <>
          <div className="px-3 pb-1 pt-2">
            <p
              className="text-[10px] font-semibold uppercase tracking-wide"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              Switch to an existing branch
            </p>
          </div>

          {pendingSwitch ? (
            <div
              data-testid="mss-branch-switch-confirm"
              className="mx-3 mb-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950"
              role="alertdialog"
              aria-label={`Discard local changes and switch to ${pendingSwitch}?`}
            >
              <p className="font-semibold">
                Switch to “{pendingSwitch}”?
              </p>
              <p className="mt-1 leading-relaxed">
                You have {dirtyCount} unpublished {dirtyCount === 1 ? "file" : "files"} on{" "}
                “{currentBranch}”. Switching re-pulls the workspace from GitHub and
                those local edits will be LOST. Push them first, or discard.
              </p>
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const target = pendingSwitch;
                    setPendingSwitch(null);
                    if (target) onSwitch(target);
                  }}
                  data-testid="mss-branch-discard-switch"
                  className="rounded border border-rose-400 bg-white px-2.5 py-1 font-semibold text-rose-700 disabled:opacity-50"
                >
                  {busy ? "Switching…" : "Discard & Switch"}
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSwitch(null)}
                  data-testid="mss-branch-switch-cancel"
                  className="rounded border px-2.5 py-1 font-medium"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5 px-2">
              {loading && branches.length === 0 && (
                <p className="px-1 py-2 text-xs" style={{ color: "var(--mss-ink-muted)" }}>
                  Loading branches…
                </p>
              )}
              {branches.map((b) => {
                const isCurrent = b.name === currentBranch;
                return (
                  <button
                    key={b.name}
                    type="button"
                    disabled={!canSwitch || busy || isCurrent}
                    onClick={() => {
                      if (isCurrent) {
                        onClose();
                        return;
                      }
                      if (dirtyCount > 0) {
                        setPendingSwitch(b.name);
                      } else {
                        onSwitch(b.name);
                      }
                    }}
                    data-testid="mss-branch-row"
                    data-branch={b.name}
                    className={rowBase}
                    style={
                      isCurrent
                        ? { background: "var(--accent-soft)", color: "var(--mss-cta)" }
                        : undefined
                    }
                  >
                    <span className="w-4 shrink-0 text-center" aria-hidden>
                      {isCurrent ? "✓" : <BranchGlyph />}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
                    {isCurrent && (
                      <span className="shrink-0 text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
                        current
                      </span>
                    )}
                    {b.name === defaultBranch && !isCurrent && (
                      <span
                        className="mss-pill shrink-0 px-1.5 py-0.5 text-[9px] font-semibold"
                        style={{
                          background: "var(--mss-pill-condition-bg)",
                          color: "var(--mss-pill-condition-ink)",
                        }}
                      >
                        default
                      </span>
                    )}
                  </button>
                );
              })}
              {!loading && branches.length === 0 && !error && (
                <p className="px-1 py-2 text-xs" style={{ color: "var(--mss-ink-muted)" }}>
                  No branches loaded yet — hit Refresh.
                </p>
              )}
            </div>
          )}

          <div
            className="mt-1 border-t px-2 py-2"
            style={{ borderColor: "var(--mss-border)" }}
          >
            <button
              type="button"
              onClick={() => setMode("create")}
              data-testid="mss-branch-create-open"
              className={`${rowBase} font-semibold`}
              style={{ color: "var(--mss-cta)" }}
            >
              <span className="w-4 shrink-0 text-center" aria-hidden>
                +
              </span>
              New branch from {currentBranch}…
            </button>
          </div>
        </>
      )}

      {mode === "create" && (
        <form
          className="flex flex-col gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!validation && preview) {
              onCreate(preview);
            }
          }}
        >
          <label className="block space-y-1">
            <span className="text-[11px] font-medium">Branch name</span>
            <input
              ref={nameInputRef}
              type="text"
              value={rawName}
              onChange={(e) => setRawName(e.target.value)}
              placeholder="feat/dialogue-polish"
              autoComplete="off"
              spellCheck={false}
              aria-label="New branch name"
              data-testid="mss-branch-new-name"
              className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
              style={{
                background: "var(--mss-canvas-bg)",
                borderColor: validation && rawName ? "var(--mss-border)" : "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            />
          </label>

          {rawName && preview && preview !== rawName.trim() && (
            <p className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
              Will be created as{" "}
              <code className="font-mono" style={{ color: "var(--mss-cta)" }}>
                {preview}
              </code>
            </p>
          )}

          {rawName.trim() && validation && (
            <p
              role="alert"
              data-testid="mss-branch-new-error"
              className="text-[11px] text-rose-600"
            >
              {validation}
            </p>
          )}

          <p className="text-[11px] leading-relaxed" style={{ color: "var(--mss-ink-muted)" }}>
            Creates a new branch starting from{" "}
            <strong className="font-mono">{currentBranch}</strong>. Your current changes
            will come with you.
          </p>

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMode("list");
                setRawName("");
              }}
              className="rounded-lg border px-2.5 py-1 text-xs"
              style={{ borderColor: "var(--mss-border)" }}
            >
              Cancel
            </button>
            <m.button
              type="submit"
              disabled={Boolean(validation) || busy}
              whileTap={validation || busy ? undefined : TAP_DETENT}
              transition={SPRING_TACTILE}
              data-testid="mss-branch-create-confirm"
              className="mss-pill px-3 py-1 text-xs font-semibold disabled:opacity-50"
              style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
            >
              {busy ? "Creating…" : "Create & Switch"}
            </m.button>
          </div>
        </form>
      )}
    </>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel="Switch or create branch"
        testId="mss-branch-menu"
        onClose={onClose}
      >
        {content}
      </BottomSheet>
    );
  }

  return (
    <m.div
      key="branch-menu"
      role="dialog"
      aria-label="Switch or create branch"
      data-testid="mss-branch-menu"
      variants={POPOVER_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={POPOVER_TRANSITION}
      className="mss-frosted absolute left-0 top-full z-50 mt-1.5 flex max-h-[440px] w-[340px] max-w-[calc(100vw-24px)] origin-top-left flex-col overflow-y-auto rounded-xl border shadow-xl"
      style={{
        borderColor: "var(--mss-border)",
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
      }}
    >
      {content}
    </m.div>
  );
}
