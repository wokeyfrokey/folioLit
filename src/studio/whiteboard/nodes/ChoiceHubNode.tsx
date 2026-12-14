/**
 * The `⑂ PLAYER CHOICE` card: one editable row per `- option`, each with its
 * own `option-<n>` source handle, plus the `+` button that appends a row.
 */
import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { CanvasNodeData } from "../canvas-graph";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import { SocketTargetHandle } from "./SocketTargetHandle";
import type { StudioNode } from "./node-types";
import {
  InlineField,
  OPTION_ROW_STYLE,
  baseCardStyle,
  useCommitOnLeave,
} from "./inline-editors";

/** One `- option` row of a choice hub: label is editable, handle is fixed. */
const OptionRow = React.memo(function OptionRow({
  hubUid,
  option,
}: {
  hubUid: string;
  option: NonNullable<CanvasNodeData["options"]>[number];
}) {
  const { mutations } = useWhiteboardActions();
  const field = useCommitOnLeave(option.text, (next) =>
    mutations.editChoiceOption(hubUid, option.optionUid, next)
  );
  return (
    <li
      className="relative rounded border px-2 py-1"
      style={OPTION_ROW_STYLE}
      data-testid={`mss-option-row-${option.handleId}`}
    >
      <span className="text-[10px] font-semibold opacity-60">-</span>
      <InlineField
        field={field}
        ariaLabel={`Edit choice option ${option.index + 1}`}
        placeholder="Player says…"
        testId="mss-inline-option"
        className="w-[calc(100%-16px)] font-medium"
      />
      {option.guardExpr && (
        <span className="ml-1 block text-[10px] opacity-70">[if {option.guardExpr}]</span>
      )}
      {option.tagSummary && (
        <span className="ml-1 text-[10px] opacity-70">{option.tagSummary}</span>
      )}
      {option.jumpTarget && (
        <span className="ml-1 text-[10px] font-semibold">⇒ {option.jumpTarget}</span>
      )}
      {!option.isWired && (
        <span className="block text-[9px] uppercase tracking-wide opacity-50">
          unwired · + or drag to fill
        </span>
      )}
      {/* One dedicated source handle per option index (option-0, option-1, ...) */}
      <Handle
        id={option.handleId}
        type="source"
        position={Position.Right}
        style={{ top: "50%", right: -9 }}
      />
    </li>
  );
});

export const ChoiceHubNode = React.memo(function ChoiceHubNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations } = useWhiteboardActions();
  const rows = data.options ?? [];
  return (
    <div
      data-beat-uid={data.beatUid ?? id}
      data-testid="mss-choice-hub"
      className={`h-full w-full overflow-visible rounded-xl border p-3 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <SocketTargetHandle nodeId={id} />
      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          className="mss-pill inline-block px-2 py-0.5 text-[10px] font-semibold"
          style={{
            background: "var(--mss-pill-choice-bg)",
            color: "var(--mss-pill-choice-ink)",
          }}
        >
          ⑂ PLAYER CHOICE
        </span>
        <button
          type="button"
          aria-label="Add choice option"
          title="Add another - Option branch"
          onClick={(e) => {
            e.stopPropagation();
            mutations.addChoiceOption(id);
          }}
          className="flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full border text-[11px] font-bold"
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
            borderColor: "var(--mss-card-bg)",
          }}
        >
          +
        </button>
      </div>
      <ul className="space-y-1.5 text-xs">
        {rows.length === 0 && (
          <li className="rounded border px-2 py-1 opacity-60" style={OPTION_ROW_STYLE}>
            No options yet
          </li>
        )}
        {rows.map((option) => (
          <OptionRow
            key={option.handleId}
            hubUid={data.beatUid ?? id}
            option={option}
          />
        ))}
      </ul>
    </div>
  );
});
