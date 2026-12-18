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
}: NodeProps) {
  const { onNoteText } = useFolioMapActions();
  const [editing, setEditing] = useState(false);
  const text = String((data as unknown as MapNoteNodeData).text ?? "");
  return (
    <div
      data-testid="mss-map-note"
      className="w-[240px] rounded-xl border p-2.5 text-xs shadow-sm"
      style={{
        borderColor: "var(--mss-border)",
        background: "var(--mss-pill-note-bg, #fff7cc)",
        color: "#4a3b12",
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditing(true);
      }}
    >
      <MapSocketHandle type="target" position={Position.Left} />
      <MapSocketHandle type="source" position={Position.Right} />
      {editing ? (
        <textarea
          autoFocus
          defaultValue={text}
          rows={4}
          className="w-full resize-none bg-transparent text-xs outline-none"
          onBlur={(e) => {
            onNoteText(id, e.target.value);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              (e.target as HTMLTextAreaElement).blur();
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
