/**
 * The `◇ CONDITION GATE` card: one row per if/elif/else/random branch with an
 * inline GDScript expression editor (reflected state hints via datalist),
 * `+ Elif` / `+ Else` appenders and a `×` remover, each branch owning its
 * `branch-<n>` source handle.
 */
import React from "react";
import { Position, type NodeProps } from "@xyflow/react";
import { useLiveTextDraft } from "../../hooks/useLiveTextDraft";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import { TactileSocketHandle } from "../TactileSocketHandle";
import { SocketTargetHandle } from "./SocketTargetHandle";
import type { StudioNode } from "./node-types";
import {
  EDIT_CLASS,
  OPTION_ROW_STYLE,
  baseCardStyle,
  isolateKey,
} from "./inline-editors";

/** Local-first condition expression input; commits once typing pauses/blurs. */
function ConditionExprInput({
  expr,
  hintsId,
  ariaLabel,
  placeholder,
  onCommit,
}: {
  expr: string;
  hintsId: string;
  ariaLabel: string;
  placeholder: string;
  onCommit: (next: string) => void;
}) {
  const draft = useLiveTextDraft<HTMLInputElement>(expr, onCommit);
  return (
    <input
      type="text"
      ref={draft.ref}
      list={hintsId}
      defaultValue={draft.defaultValue}
      onChange={(e) => {
        e.stopPropagation();
        draft.onChange(e);
      }}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={isolateKey}
      spellCheck={false}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={`${EDIT_CLASS} mss-condition-input min-w-0 flex-1 rounded border bg-transparent px-1 py-0.5 text-[11px]`}
      style={{ borderColor: "var(--mss-border)" }}
    />
  );
}

export const ConditionNode = React.memo(function ConditionNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, conditionHints, deleteNode, detachNode } =
    useWhiteboardActions();
  const rows = data.branches ?? [];
  const hints = conditionHints;
  const canRemove = rows.length > 1;
  const condUid = data.beatUid ?? id;
  const hintsId = `mss-condition-hints-${condUid.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div
      data-beat-uid={condUid}
      className={`h-full w-full overflow-visible rounded-xl border p-3 shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
      data-testid="mss-condition-gate"
    >
      <SocketTargetHandle nodeId={id} />
      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          className="mss-pill inline-block px-2 py-0.5 text-[10px] font-semibold"
          style={{
            background: "var(--mss-pill-condition-bg)",
            color: "var(--mss-pill-condition-ink)",
          }}
        >
          ◇ CONDITION GATE
        </span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Add condition branch"
            title="Add another - elif branch (inserted before else)"
            onClick={(e) => {
              e.stopPropagation();
              mutations.addConditionBranchOfType(id, "elif");
            }}
            className="mss-pill min-h-[22px] rounded-full border px-2 text-[10px] font-bold"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
              borderColor: "var(--mss-card-bg)",
            }}
          >
            + Elif
          </button>
          <button
            type="button"
            aria-label="Add else branch"
            title="Add the else fallthrough branch"
            onClick={(e) => {
              e.stopPropagation();
              mutations.addConditionBranchOfType(id, "else");
            }}
            className="mss-pill min-h-[22px] rounded-full border px-2 text-[10px] font-bold"
            style={{ borderColor: "var(--mss-border)" }}
          >
            + Else
          </button>
          <button
            type="button"
            aria-label="Detach condition gate"
            title="Detach to staged workbench"
            data-testid="mss-detach-node"
            onClick={(e) => {
              e.stopPropagation();
              detachNode(condUid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="mss-pill min-h-[22px] rounded-full border px-1.5 text-[9px] font-semibold opacity-75 hover:opacity-100"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            Detach
          </button>
          <button
            type="button"
            aria-label="Delete condition gate"
            title="Delete condition gate and nested branches"
            data-testid="mss-delete-node"
            onClick={(e) => {
              e.stopPropagation();
              deleteNode(condUid);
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
        </span>
      </div>
      <ul className="space-y-1.5 text-xs">
        {rows.length === 0 && (
          <li className="min-h-[34px] rounded border px-2 py-1 font-mono opacity-60" style={OPTION_ROW_STYLE}>
            {data.conditionExpr || "if ..."}
          </li>
        )}
        {rows.map((branch) => {
          const editable = branch.keyword !== "else" && branch.keyword !== "random_weight";
          return (
            <li
              key={branch.handleId}
              className="relative min-h-[34px] space-y-1 rounded border py-1.5 pl-2 pr-5 font-mono text-[11px]"
              style={OPTION_ROW_STYLE}
              data-testid={`mss-branch-row-${branch.handleId}`}
            >
              <div className="flex items-center gap-1">
                <span
                  className="shrink-0 font-semibold uppercase"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  {branch.keyword === "random_weight" ? "%" : branch.keyword}
                </span>
                {editable ? (
                  <ConditionExprInput
                    expr={branch.expr}
                    hintsId={hintsId}
                    ariaLabel={`Edit ${branch.keyword} condition expression`}
                    placeholder='StoryState.get_flag("read_diary") == true'
                    onCommit={(next) =>
                      mutations.editConditionBranch(id, branch.index, next)
                    }
                  />
                ) : branch.keyword === "random_weight" ? (
                  <span className="truncate">{branch.weightPercent ?? 100}%</span>
                ) : (
                  <span className="truncate opacity-70">fallthrough</span>
                )}
                {canRemove && (
                  <button
                    type="button"
                    aria-label={`Remove ${branch.keyword} branch`}
                    title="Remove this branch and its beats"
                    onClick={(e) => {
                      e.stopPropagation();
                      mutations.removeConditionBranch(id, branch.index);
                    }}
                    className="shrink-0 rounded px-1 text-[11px] font-bold opacity-60 hover:opacity-100"
                    style={{ color: "var(--mss-danger, #E11D48)" }}
                  >
                    ×
                  </button>
                )}
              </div>
              {!branch.isWired && branch.keyword !== "else" && (
                <span className="block text-[9px] uppercase tracking-wide opacity-50">
                  empty · drag or + to fill
                </span>
              )}
              {/* One dedicated source handle per branch index (branch-0, branch-1, ...) */}
              <TactileSocketHandle
                nodeId={id}
                id={branch.handleId}
                type="source"
                position={Position.Right}
                style={{ top: "50%", right: -13 }}
              />
            </li>
          );
        })}
      </ul>
      {hints.length > 0 && (
        <datalist id={hintsId}>
          {hints.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
      )}
    </div>
  );
});
