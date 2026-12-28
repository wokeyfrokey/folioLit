/**
 * `.foliomap` planning-note card: a sticky-note surface with inline editable
 * text. Edits flow through FolioMapActions (context, not data) so the memo
 * survives unrelated doc changes.
 */
import React, { useState } from "react";
import { type NodeProps } from "@xyflow/react";
import { Position } from "@xyflow/react";
import { MapSocketHandle } from "./MapSocketHandle";

export interface MapNoteNodeData extends Record<string, unknown> {
  text: string;
}

import { useFolioMapActions } from "./MapActionsContext";

export const MapNoteNode = React.memo(function MapNoteNode({
  id,
  data,
  selected,
}: NodeProps) {
  const { onNoteText, isCutMode } = useFolioMapActions();
  const [editing, setEditing] = useState(false);
  const text = String((data as unknown as MapNoteNodeData).text ?? "");
  return (
    <div
      data-testid="mss-map-note"
      className="w-[240px] rounded-xl border p-2.5 text-xs shadow-sm"
      style={{
        borderColor: selected ? "var(--mss-cta)" : "var(--mss-border)",
        boxShadow: selected
          ? "0 0 0 2px color-mix(in srgb, var(--mss-cta) 28%, transparent)"
          : undefined,
        background: "var(--mss-pill-note-bg, #fff7cc)",
        color: "#4a3b12",
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (isCutMode) return;
        setEditing(true);
      }}
    >
      <MapSocketHandle id="left" type="target" position={Position.Left} />
      <MapSocketHandle id="right" type="source" position={Position.Right} />
      {editing ? (
        <textarea
          autoFocus
          defaultValue={text}
          rows={4}
          className="nodrag nopan w-full resize-none bg-transparent text-xs outline-none"
          onBlur={(e) => {
            if (e.target.value !== text) {
              onNoteText(id, e.target.value);
            }
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              (e.target as HTMLTextAreaElement).blur();
              return;
            }
            if (
              e.key === "Backspace" ||
              e.key === "Delete" ||
              e.metaKey ||
              e.ctrlKey
            ) {
              e.stopPropagation();
            }
          }}
        />
      ) : (
        <p className="whitespace-pre-wrap break-words">
          {text || "Double-click to write a planning note…"}
        </p>
      )}
    </div>
  );
});
