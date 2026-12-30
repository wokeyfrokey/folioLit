import React from "react";
import {
  BookOpen,
  List,
  Play,
  Plus,
  SlidersHorizontal,
  Workflow,
  Zap,
} from "lucide-react";
import { useStudioOverlay } from "../hooks/useStudioOverlay";
import { usePageViewportCache } from "./PageViewportContext";
import type { StudioPage } from "./useStudioRoute";

export interface WorkspaceSubHeaderProps {
  /** Contextual left-hand page controls (zero-wrap on 360px). */
  left: React.ReactNode;
  /** Optional right-hand controls; when `showHistory` is true, renders flat Undo|Redo. */
  right?: React.ReactNode;
  /** Render the uniform inline Undo | Redo cluster pinned on the right (mobile). */
  showHistory?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  testId?: string;
}

/**
 * Uniform 44px flat hairline sub-header strip rendered directly beneath the
 * Top Bar across all three pages (`ScriptPage`, `StoryMapPage`,
 * `ThoughtConnectionsPage`) so every page shares one spatial rhythm and
 * identical right-aligned Undo | Redo coordinates.
 */
export function WorkspaceSubHeader({
  left,
  right,
  showHistory = false,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  testId = "mss-workspace-subheader",
}: WorkspaceSubHeaderProps) {
  return (
    <div
      data-testid={testId}
      className="flex h-11 shrink-0 flex-nowrap items-center justify-between gap-2 border-b px-2.5"
      style={{
        background: "var(--mss-surface-elevated)",
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
      }}
    >
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden">
        {left}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {right}
        {showHistory && (
          <div
            data-testid="mss-subheader-history"
            className="mss-pill flex h-8 shrink-0 items-center overflow-hidden border"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
            }}
          >
            <button
              type="button"
              data-testid="mss-undo"
              aria-label="Undo"
              disabled={!canUndo}
              onClick={onUndo}
              className="flex h-full min-w-[36px] items-center justify-center px-2 disabled:opacity-35"
            >
              <svg
                width="15"
                height="15"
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
            </button>
            <span
              aria-hidden
              className="h-4 w-px shrink-0"
              style={{ background: "var(--mss-border)" }}
            />
            <button
              type="button"
              data-testid="mss-redo"
              aria-label="Redo"
              disabled={!canRedo}
              onClick={onRedo}
              className="flex h-full min-w-[36px] items-center justify-center px-2 disabled:opacity-35"
            >
              <svg
                width="15"
                height="15"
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
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export interface MobileWorkspaceSubHeaderProps {
  activePage: StudioPage;
  hasActiveQuestion: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

function pillStyle(active: boolean): React.CSSProperties {
  return active
    ? {
        background: "var(--mss-cta)",
        borderColor: "var(--mss-cta)",
        color: "var(--mss-cta-ink)",
      }
    : {
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      };
}

/**
 * Shell-hosted stationary mobile `WorkspaceSubHeader` mounted outside the
 * `<m.div key={activePage}>` glide wrapper so the 44px strip and right-aligned
 * `[↶ | ↷]` history cluster stay locked in place while only the page content
 * below glides across routes.
 */
export function MobileWorkspaceSubHeader({
  activePage,
  hasActiveQuestion,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: MobileWorkspaceSubHeaderProps) {
  const { activeOverlay, toggleOverlay } = useStudioOverlay();
  const { thoughtsMobileView, setThoughtsMobileView } = usePageViewportCache();

  let left: React.ReactNode;
  if (activePage === "script") {
    left = (
      <>
        <button
          type="button"
          data-testid="mss-mobile-nav-functions"
          aria-label="Game Functions"
          aria-pressed={activeOverlay === "functions"}
          onClick={() => toggleOverlay("functions")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2 text-[11px] font-semibold"
          style={pillStyle(activeOverlay === "functions")}
        >
          <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Functions</span>
        </button>
        <button
          type="button"
          data-testid="mss-mobile-nav-sim"
          aria-label="Play Simulator"
          aria-pressed={activeOverlay === "simulator"}
          onClick={() => toggleOverlay("simulator")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2 text-[11px] font-semibold"
          style={pillStyle(activeOverlay === "simulator")}
        >
          <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Play</span>
        </button>
        <button
          type="button"
          data-testid="mss-rail-toggle"
          aria-label="Table of Contents"
          aria-pressed={activeOverlay === "contents"}
          onClick={() => toggleOverlay("contents")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2 text-[11px] font-semibold"
          style={pillStyle(activeOverlay === "contents")}
        >
          <List className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Contents</span>
        </button>
      </>
    );
  } else if (activePage === "map") {
    left = (
      <>
        <button
          type="button"
          data-testid="mss-mobile-quick-add"
          aria-label="Add card to Story Map"
          aria-pressed={activeOverlay === "map-add"}
          onClick={() => toggleOverlay("map-add")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2.5 text-[11px] font-semibold"
          style={pillStyle(activeOverlay === "map-add")}
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Add</span>
        </button>
        <button
          type="button"
          data-testid="mss-mobile-nav-map-tools"
          aria-label="Story Map tools"
          aria-pressed={activeOverlay === "map-tools"}
          onClick={() => toggleOverlay("map-tools")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2.5 text-[11px] font-semibold"
          style={pillStyle(activeOverlay === "map-tools")}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Tools</span>
        </button>
      </>
    );
  } else {
    left = (
      <>
        {hasActiveQuestion && (
          <div
            className="mss-pill flex shrink-0 items-center border p-0.5 text-[11px] font-semibold"
            style={{ borderColor: "var(--mss-border)" }}
          >
            <button
              type="button"
              data-testid="mss-formula-mobile-view-stack"
              aria-pressed={thoughtsMobileView === "stack"}
              onClick={() => setThoughtsMobileView("stack")}
              className="mss-pill inline-flex min-h-[30px] items-center gap-1 px-2 text-[11px] font-semibold"
              style={
                thoughtsMobileView === "stack"
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              <List className="h-3 w-3 shrink-0" aria-hidden="true" />
              Stack
            </button>
            <button
              type="button"
              data-testid="mss-formula-mobile-view-graph"
              aria-pressed={thoughtsMobileView === "graph"}
              onClick={() => setThoughtsMobileView("graph")}
              className="mss-pill inline-flex min-h-[30px] items-center gap-1 px-2 text-[11px] font-semibold"
              style={
                thoughtsMobileView === "graph"
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              <Workflow className="h-3 w-3 shrink-0" aria-hidden="true" />
              Graph
            </button>
          </div>
        )}
        <button
          type="button"
          data-testid="mss-mobile-nav-words"
          aria-label="Words and Categories"
          aria-pressed={activeOverlay === "words"}
          onClick={() => toggleOverlay("words")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2 text-[11px] font-semibold"
          style={pillStyle(activeOverlay === "words")}
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Words</span>
        </button>
        <button
          type="button"
          data-testid="mss-mobile-nav-play"
          aria-label="Play Benchmark Simulator"
          aria-pressed={activeOverlay === "simulator"}
          disabled={!hasActiveQuestion}
          onClick={() => toggleOverlay("simulator")}
          className="mss-pill inline-flex min-h-[32px] shrink-0 items-center gap-1 border px-2 text-[11px] font-semibold disabled:opacity-40"
          style={pillStyle(activeOverlay === "simulator")}
        >
          <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Play</span>
        </button>
      </>
    );
  }

  return (
    <WorkspaceSubHeader
      left={left}
      showHistory
      canUndo={canUndo}
      canRedo={canRedo}
      onUndo={onUndo}
      onRedo={onRedo}
    />
  );
}
