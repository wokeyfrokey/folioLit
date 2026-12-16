/**
 * The `⑂ PLAYER CHOICE` card: one editable row per `- option`, each with its
 * own `option-<n>` source handle, plus the `+` button that appends a row.
 */
import React from "react";
import { Position, type NodeProps } from "@xyflow/react";
import type { CanvasNodeData } from "../canvas-graph";
import { TactileSocketHandle } from "../TactileSocketHandle";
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
  nodeId,
  hubUid,
  option,
  canRemove,
}: {
  nodeId: string;
  hubUid: string;
  option: NonNullable<CanvasNodeData["options"]>[number];
  canRemove: boolean;
}) {
  const { mutations } = useWhiteboardActions();
  const field = useCommitOnLeave(option.text, (next) =>
    mutations.editChoiceOption(hubUid, option.optionUid, next)
  );
  return (
    <li
      className="relative min-h-[34px] rounded border py-1 pl-2 pr-5"
      style={OPTION_ROW_STYLE}
      data-testid={`mss-option-row-${option.handleId}`}
    >
      <div className="flex items-center gap-1">
        <span className="text-[10px] font-semibold opacity-60">-</span>
        <InlineField
          field={field}
          ariaLabel={`Edit choice option ${option.index + 1}`}
          placeholder="Player says…"
          testId="mss-inline-option"
          className="min-w-0 flex-1 font-medium"
        />
        {canRemove && (
          <button
            type="button"
            aria-label={`Remove option ${option.index + 1}`}
            title="Remove this option and its branch"
            data-testid="mss-delete-option"
            onClick={(e) => {
              e.stopPropagation();
              mutations.removeChoiceOption(hubUid, option.optionUid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="shrink-0 rounded px-1 text-[11px] font-bold opacity-60 hover:opacity-100"
            style={{ color: "var(--mss-danger, #E11D48)" }}
          >
            ×
          </button>
        )}
      </div>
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
      <TactileSocketHandle
        nodeId={nodeId}
        id={option.handleId}
        type="source"
        position={Position.Right}
        style={{ top: "50%", right: -13 }}
      />
    </li>
  );
});

export const ChoiceHubNode = React.memo(function ChoiceHubNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, deleteNode, detachNode } = useWhiteboardActions();
  const rows = data.options ?? [];
  const hubUid = data.beatUid ?? id;
  return (
    <div
      data-beat-uid={hubUid}
      data-testid="mss-choice-hub"
      className={`h-full w-full overflow-visible rounded-xl border p-3 shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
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
        <div className="flex items-center gap-1">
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
          <button
            type="button"
            aria-label="Detach choice hub"
            title="Detach to staged workbench"
            data-testid="mss-detach-node"
            onClick={(e) => {
              e.stopPropagation();
              detachNode(hubUid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="mss-pill border px-1.5 py-0.5 text-[9px] font-semibold opacity-75 hover:opacity-100"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            Detach
          </button>
          <button
            type="button"
            aria-label="Delete choice hub"
            title="Delete choice hub and nested options"
            data-testid="mss-delete-node"
            onClick={(e) => {
              e.stopPropagation();
              deleteNode(hubUid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="flex min-h-[22px] min-w-[22px] items-center justify-center rounded-full border text-[11px] font-bold opacity-70 hover:opacity-100"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-danger, #E11D48)",
            }}
          >
            ×
          </button>
        </div>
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
            nodeId={id}
            hubUid={hubUid}
            option={option}
            canRemove={rows.length > 1}
          />
        ))}
      </ul>
    </div>
  );
});
