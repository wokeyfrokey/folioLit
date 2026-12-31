/**
 * `.foliomap` portal card for a `.dialogue` FILE — shows only the file name
 * (path reference lives in the data, prose never does). Double-tap teleports
 * into that script's editor canvas; when the reference is missing the card
 * degrades to a muted warning state and the double-tap is inert.
 */
import React from "react";
import { type NodeProps } from "@xyflow/react";
import { Position } from "@xyflow/react";
import { useFolioMapActions } from "./MapActionsContext";
import { MapSocketHandle } from "./MapSocketHandle";

export interface DialogueRefNodeData extends Record<string, unknown> {
  label: string;
  path: string;
  missing: boolean;
  /** Read-only week_flow `branch_links` projection (only set on file portals). */
  branchNext?: { label: string; state: "linked" | "missing" } | null;
}

/** Sidebar labels arrive as full file names (`Intro.dialogue`); the card
 * renders the extension as its own muted badge, so strip it from the name. */
function displayName(label: string): string {
  return label.replace(/\.(dialogue|folionote)$/i, "");
}

function PortalShell({
  testId,
  icon,
  data,
  trailing,
  selected,
  onActivate,
}: {
  testId: string;
  icon: string;
  data: DialogueRefNodeData;
  trailing?: string;
  selected?: boolean;
  onActivate: () => void;
}) {
  const { isCutMode, onOpenBranchLink } = useFolioMapActions();
  return (
    <div
      data-testid={testId}
      role="button"
      tabIndex={0}
      aria-label={
        data.missing
          ? `${data.label} — reference is missing`
          : `${data.label} — double-click to open`
      }
      className="mss-map-portal flex w-[240px] cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-sm transition-opacity hover:shadow-md"
      style={{
        borderColor: data.missing
          ? "var(--mss-warning, #d97706)"
          : selected
            ? "var(--mss-cta)"
            : "var(--mss-border)",
        boxShadow:
          selected && !data.missing
            ? "0 0 0 2px color-mix(in srgb, var(--mss-cta) 28%, transparent)"
            : undefined,
        background: "var(--mss-card-bg)",
        color: data.missing ? "var(--mss-ink-muted)" : "var(--mss-ink)",
        opacity: data.missing ? 0.75 : 1,
      }}
      title={
        data.missing
          ? `Missing reference: ${data.path}`
          : `Double-click to open ${data.path}`
      }
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!data.missing && !isCutMode) onActivate();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !data.missing && !isCutMode) onActivate();
      }}
    >
      <MapSocketHandle id="left" type="target" position={Position.Left} />
      <span aria-hidden className="shrink-0 text-sm">
        {icon}
      </span>
      <span title={data.label} className="min-w-0 flex-1 truncate">
        {displayName(data.label)}
      </span>
      {data.branchNext && !isCutMode && (
        <button
          type="button"
          data-testid="mss-map-portal-next"
          data-next-state={data.branchNext.state}
          title="Next Question from Thought Connections — click to edit"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenBranchLink(data.path);
          }}
          className="nodrag nopan mss-pill shrink-0 border px-1.5 py-0.5 text-[9px] font-bold"
          style={
            data.branchNext.state === "missing"
              ? {
                  borderColor: "#e11d48",
                  background: "var(--mss-pill-neg-bg, #fff1f2)",
                  color: "var(--mss-pill-neg-ink, #be123c)",
                }
              : {
                  borderColor: "#059669",
                  background: "color-mix(in srgb, #059669 12%, transparent)",
                  color: "#059669",
                }
          }
        >
          <span className="max-w-[104px] truncate">
            → {data.branchNext.label}
          </span>
        </button>
      )}
      {trailing && !selected && (
        <span aria-hidden className="shrink-0 text-[10px] opacity-70">
          {trailing}
        </span>
      )}
      {!data.missing && !isCutMode && (
        <button
          type="button"
          data-testid="mss-map-portal-open"
          aria-label={`Open ${data.label}`}
          onClick={(e) => {
            e.stopPropagation();
            onActivate();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className={`nodrag nopan mss-pill shrink-0 border px-2 py-0.5 text-[10px] font-semibold transition-opacity ${
            selected ? "opacity-100" : "mss-touch-more-btn opacity-0"
          }`}
          style={{
            borderColor: "var(--mss-cta)",
            background: "var(--accent-soft)",
            color: "var(--mss-cta)",
          }}
        >
          Open ↗
        </button>
      )}
      {data.missing && (
        <span
          data-testid="mss-map-missing-badge"
          className="shrink-0 rounded px-1 py-0.5 text-[9px] font-bold"
          style={{
            background: "color-mix(in srgb, var(--mss-warning, #d97706) 18%, transparent)",
            color: "var(--mss-warning, #d97706)",
          }}
        >
          missing
        </span>
      )}
      <MapSocketHandle id="right" type="source" position={Position.Right} />
    </div>
  );
}

export const DialogueFilePortalNode = React.memo(
  function DialogueFilePortalNode({ data, selected }: NodeProps) {
    const { onOpenScript } = useFolioMapActions();
    const ref = data as unknown as DialogueRefNodeData;
    return (
      <PortalShell
        testId="mss-map-file-node"
        icon="📄"
        data={ref}
        trailing=".dialogue"
        selected={selected}
        onActivate={() => onOpenScript(ref.path)}
      />
    );
  }
);

export const DialogueFolderPortalNode = React.memo(
  function DialogueFolderPortalNode({ data, selected }: NodeProps) {
    const { onFocusFolder } = useFolioMapActions();
    const ref = data as unknown as DialogueRefNodeData;
    return (
      <PortalShell
        testId="mss-map-folder-node"
        icon="📁"
        data={ref}
        selected={selected}
        onActivate={() => onFocusFolder(ref.path)}
      />
    );
  }
);
