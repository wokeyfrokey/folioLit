/**
 * Pull Activity Console — a compact, terminal-style live log shown inside
 * `ConnectRepoModal` while `pullWorkspace` runs. Every line maps to a REAL
 * GitHub milestone emitted by the octokit driver (`PullProgressEvent`), so the
 * bar is determinate once the file tree is known and honestly indeterminate
 * before it is. Never fake progress.
 *
 * A11y: the log container is `role="log"` + `aria-live="polite"` (transitions
 * are announced, per-file spam is not); the shimmer obeys reduced-motion via
 * the global `prefers-reduced-motion` gate in index.css.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ActivityEvent, PullProgressEvent } from "@core/ports/repository-driver.port";

export type PullConsolePhase = "running" | "ready" | "error";

export interface PullConsoleProps {
  events: ActivityEvent[];
  phase: PullConsolePhase;
  /** "pull" renders Pull Activity testids; any other value namespaces them. */
  idPrefix?: string;
  title?: string;
  /** step → human phase label overrides (e.g. the push milestone names). */
  labels?: Partial<Record<string, string>>;
}

const PHASE_LABELS: Record<PullProgressEvent["step"], string> = {
  auth: "Checking repository access",
  branch: "Resolving branch HEAD",
  tree: "Reading the file tree",
  fetch: "Downloading files",
  parse: "Building the whiteboard graph",
  done: "Pull complete",
  error: "Pull failed",
};

/** Real GitHub write milestones emitted by pushGitHubBatch. */
export const PUSH_PHASE_LABELS: Record<string, string> = {
  scope: "Validating scope & linter",
  base: "Loading base commit",
  blob: "Uploading blobs",
  tree: "Assembling commit tree",
  commit: "Creating commit",
  ref: "Moving branch ref",
  pr: "Opening pull request",
  done: "Push complete",
  error: "Push failed",
};

function clockOf(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function prefixOf(e: { step: string }): string {
  if (e.step === "done") return "✓";
  if (e.step === "error") return "✕";
  return "›";
}

export function PullConsole({
  events,
  phase,
  idPrefix = "pull",
  title = "Pull Activity",
  labels,
}: PullConsoleProps) {
  const [expanded, setExpanded] = useState(true);
  const logRef = useRef<HTMLDivElement | null>(null);

  const last = events[events.length - 1];
  const labelMap: Record<string, string> = { ...PHASE_LABELS, ...labels };

  // Honest determinacy: only show a real percentage once a total is known.
  const progress = useMemo(() => {
    if (phase === "ready") return 1;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const e = events[i]!;
      if (typeof e.total === "number" && e.total > 0 && typeof e.current === "number") {
        return Math.min(1, e.current / e.total);
      }
    }
    return null;
  }, [events, phase]);

  // Follow the newest line, but don't fight a user who scrolled up to read.
  useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [events]);

  const statusLabel =
    phase === "error"
      ? `${title.split(" ")[0]} failed`
      : last
        ? labelMap[last.step] ?? labelMap.fetch
        : "Preparing…";

  return (
    <div
      className="rounded-xl border"
      style={{ borderColor: "var(--mss-border)", background: "var(--mss-canvas-bg)" }}
      data-testid={`mss-${idPrefix}-console`}
      aria-busy={phase === "running"}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <span className="text-[11px] font-semibold tracking-tight">
          {title} — {statusLabel}
        </span>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          data-testid={`mss-${idPrefix}-console-toggle`}
          className="text-[10px] underline"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {expanded ? "Hide console" : "Show details"}
        </button>
      </div>

      {/* Progress strip */}
      <div className="mx-3 mt-2 h-1 overflow-hidden rounded-full" style={{ background: "var(--mss-border)" }}>
        {progress !== null ? (
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${Math.round(progress * 100)}%`, background: "var(--mss-cta)" }}
            data-testid={`mss-${idPrefix}-console-progress`}
          />
        ) : (
          <div
            className={`mss-console-indeterminate h-full w-full`}
            data-testid={`mss-${idPrefix}-console-progress`}
          />
        )}
      </div>

      {expanded && (
        <div
          ref={logRef}
          role="log"
          aria-live="polite"
          aria-label={`${title} log`}
          data-testid={`mss-${idPrefix}-console-log`}
          className="mss-console-log mt-2 max-h-[168px] overflow-y-auto px-3 pb-2.5 font-mono text-[11px] leading-relaxed"
          style={{ color: "var(--mss-ink)" }}
        >
          {events.map((e, i) => {
            const failed = e.step === "error";
            const finished = e.step === "done";
            return (
              <div
                key={`${e.timestamp}-${i}`}
                data-step={e.step}
                className="flex gap-1.5 whitespace-pre-wrap break-all"
                style={{
                  color: failed ? "#E11D48" : finished ? "#047857" : "var(--mss-ink)",
                }}
              >
                <span aria-hidden style={{ color: "var(--mss-ink-muted)" }}>
                  {clockOf(e.timestamp)}
                </span>
                <span aria-hidden className="shrink-0 font-semibold">
                  {prefixOf(e)}
                </span>
                <span className="min-w-0">
                  {e.message}
                  {typeof e.current === "number" && typeof e.total === "number" && (
                    <span style={{ color: "var(--mss-ink-muted)" }}>
                      {" "}
                      [{e.current}/{e.total}]
                    </span>
                  )}
                  {e.detail && (
                    <span className="block truncate" style={{ color: "var(--mss-ink-muted)" }}>
                      {e.detail}
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
