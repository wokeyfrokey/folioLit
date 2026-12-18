/**
 * `.foliomap` portal card for a `.dialogue` FILE — shows only the file name
 * (path reference lives in the data, prose never does). Double-tap teleports
 * into that script's editor canvas; when the reference is missing the card
 * degrades to a muted warning state and the double-tap is inert.
 */
import React from "react";
import { type NodeProps } from "@xyflow/react";
import { Handle, Position } from "@xyflow/react";
import { useFolioMapActions } from "./MapActionsContext";

export interface DialogueRefNodeData extends Record<string, unknown> {
  label: string;
  path: string;
  missing: boolean;
}

function PortalShell({
  testId,
  icon,
  data,
  trailing,
  onActivate,
}: {
  testId: string;
  icon: string;
  data: DialogueRefNodeData;
  trailing?: string;
  onActivate: () => void;
}) {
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
      className="flex w-[210px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium shadow-sm transition-opacity hover:shadow-md"
      style={{
        borderColor: data.missing
          ? "var(--mss-warning, #d97706)"
          : "var(--mss-border)",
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
        if (!data.missing) onActivate();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !data.missing) onActivate();
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span aria-hidden className="text-sm">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{data.label}</span>
      {trailing && (
        <span aria-hidden className="shrink-0 text-[10px] opacity-70">
          {trailing}
        </span>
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
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export const DialogueFilePortalNode = React.memo(
  function DialogueFilePortalNode({ data }: NodeProps) {
    const { onOpenScript } = useFolioMapActions();
    const ref = data as unknown as DialogueRefNodeData;
    return (
      <PortalShell
        testId="mss-map-file-node"
        icon="📄"
        data={ref}
        trailing=".dialogue"
        onActivate={() => onOpenScript(ref.path)}
      />
    );
  }
);

export const DialogueFolderPortalNode = React.memo(
  function DialogueFolderPortalNode({ data }: NodeProps) {
    const { onFocusFolder } = useFolioMapActions();
    const ref = data as unknown as DialogueRefNodeData;
    return (
      <PortalShell
        testId="mss-map-folder-node"
        icon="📁"
        data={ref}
        onActivate={() => onFocusFolder(ref.path)}
      />
    );
  }
);
