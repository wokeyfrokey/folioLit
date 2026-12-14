import React, { useState } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import {
  branchHandleId,
  optionHandleId,
  type CanvasNodeData,
} from "../canvas-graph";

export type QuickInsertKind =
  | "dialogue_line"
  | "choice_hub"
  | "condition"
  | "function_call"
  | "portal_jump";

export interface StudioNodeData extends CanvasNodeData {
  onQuickInsert?: (sourceNodeId: string, kind: QuickInsertKind) => void;
  onOpenScriptSheet?: (title: string) => void;
  onJumpPortal?: (targetRaw: string) => void;
  onToggleSection?: (sectionUid: string) => void;
  onAddOption?: (hubUid: string) => void;
  onAddBranch?: (conditionUid: string) => void;
}

export type StudioNode = Node<StudioNodeData>;

const baseCardStyle: React.CSSProperties = {
  background: "var(--mss-card-bg)",
  borderColor: "var(--mss-border)",
  color: "var(--mss-ink)",
};

const OPTION_ROW_STYLE: React.CSSProperties = {
  borderColor: "var(--mss-border)",
};

export const TitleNode = React.memo(function TitleNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const isExpanded = data.isExpanded !== false;
  return (
    <div
      className="w-[230px] cursor-pointer rounded-xl border px-4 py-2.5 shadow-sm"
      style={{
        ...baseCardStyle,
        borderLeft: "4px solid var(--mss-cta)",
      }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold tracking-tight">~ {data.label}</div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={`Open Script Sheet for ${data.label}`}
            title="Open Script Sheet"
            onClick={(e) => {
              e.stopPropagation();
              data.onOpenScriptSheet?.(String(data.title ?? data.label ?? ""));
            }}
            className="mss-pill border px-1.5 py-0.5 text-[10px] font-semibold leading-none"
            style={{ borderColor: "var(--mss-border)" }}
          >
            📄
          </button>
          <button
            type="button"
            aria-label={
              isExpanded
                ? `Collapse section ${data.label}`
                : `Expand section ${data.label}`
            }
            title={isExpanded ? "Collapse section" : "Expand section"}
            onClick={(e) => {
              e.stopPropagation();
              data.onToggleSection?.(id.replace(/^title_/, ""));
            }}
            className="mss-pill border px-1.5 py-0.5 text-[10px] font-semibold leading-none"
            style={{ borderColor: "var(--mss-border)" }}
          >
            {isExpanded ? "−" : "+"}
          </button>
        </div>
      </div>
      <div className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
        {isExpanded
          ? `${data.beatCount ?? 0} beats · 📄 opens Script Sheet`
          : `${data.beatCount ?? 0} beats collapsed · + expands`}
      </div>
      {isExpanded && <Handle type="source" position={Position.Right} />}
    </div>
  );
});

export const DialogueLineNode = React.memo(function DialogueLineNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      className="relative w-[260px] rounded-xl border p-3 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold">{data.speaker || "Narrator"}</span>
        {data.expression && (
          <span
            className="mss-pill px-2 py-0.5 text-[10px] font-medium"
            style={{
              background: "var(--mss-pill-choice-bg)",
              color: "var(--mss-pill-choice-ink)",
            }}
          >
            #{data.expression}
          </span>
        )}
      </div>
      <p className="line-clamp-4 text-xs leading-relaxed">
        {data.text || data.label}
      </p>
      {(data.continuationLines?.length ?? 0) > 0 && (
        <p
          className="mt-1 line-clamp-2 text-[11px] leading-relaxed"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {data.continuationLines?.join(" ")}
        </p>
      )}
      {(data.tags?.length ?? 0) > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {data.tags?.map((tag) => (
            <span
              key={tag}
              className="mss-pill border px-1.5 py-0.5 text-[9px] font-medium"
              style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      <button
        type="button"
        aria-label="Quick Insert Next Beat"
        title="Quick Insert Next Beat"
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((prev) => !prev);
        }}
        className="nodrag nopan absolute -right-3 top-3 z-50 flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shadow-sm"
        style={{
          background: "var(--mss-cta)",
          color: "var(--mss-cta-ink)",
          borderColor: "var(--mss-card-bg)",
        }}
      >
        +
      </button>

      {menuOpen && (
        <div
          className="nodrag nopan absolute right-0 top-10 z-50 w-52 rounded-xl border p-1.5 shadow-xl"
          style={baseCardStyle}
        >
          {(
            [
              ["dialogue_line", "💬 Next Dialogue Line"],
              ["choice_hub", "⑂ Player Choice Branch"],
              ["condition", "◇ If / Else Condition Gate"],
              ["function_call", "ƒ Game Function Call"],
              ["portal_jump", "➔ Jump to Section / File"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen(false);
                data.onQuickInsert?.(id, kind);
              }}
              className="nodrag nopan block w-full rounded-lg px-2.5 py-1.5 text-left text-xs hover:opacity-80"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const ChoiceHubNode = React.memo(function ChoiceHubNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const rows = data.options ?? [];
  return (
    <div
      className="w-[250px] rounded-xl border p-3 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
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
            data.onAddOption?.(id);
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
          <li
            key={option.handleId}
            className="relative rounded border px-2 py-1"
            style={OPTION_ROW_STYLE}
          >
            <span className="font-medium">- {option.text}</span>
            {option.guardExpr && (
              <span className="ml-1 text-[10px] opacity-70">[if {option.guardExpr}]</span>
            )}
            {option.tagSummary && (
              <span className="ml-1 text-[10px] opacity-70">{option.tagSummary}</span>
            )}
            {option.jumpTarget && (
              <span className="ml-1 text-[10px] font-semibold">⇒ {option.jumpTarget}</span>
            )}
            {!option.isWired && (
              <span className="ml-1 text-[9px] uppercase tracking-wide opacity-50">
                unwired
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
        ))}
      </ul>
    </div>
  );
});

export const ConditionNode = React.memo(function ConditionNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const rows = data.branches ?? [];
  return (
    <div
      className="w-[240px] rounded-xl border p-3 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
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
        <button
          type="button"
          aria-label="Add condition branch"
          title="Add another if / elif / else branch"
          onClick={(e) => {
            e.stopPropagation();
            data.onAddBranch?.(id);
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
          <li className="rounded border px-2 py-1 font-mono opacity-60" style={OPTION_ROW_STYLE}>
            {data.conditionExpr || "if ..."}
          </li>
        )}
        {rows.map((branch) => (
          <li
            key={branch.handleId}
            className="relative flex items-center justify-between gap-1 rounded border px-2 py-1 font-mono text-[11px]"
            style={OPTION_ROW_STYLE}
          >
            <span className="truncate">
              <span className="font-semibold">
                {branch.keyword === "random_weight" ? "%" : branch.keyword}
              </span>{" "}
              {branch.keyword === "random_weight"
                ? `${branch.weightPercent ?? 100}%`
                : branch.expr || ""}
            </span>
            {!branch.isWired && branch.keyword !== "else" && (
              <span className="shrink-0 text-[9px] uppercase tracking-wide opacity-50">
                empty
              </span>
            )}
            {/* One dedicated source handle per branch index (branch-0, branch-1, ...) */}
            <Handle
              id={branch.handleId}
              type="source"
              position={Position.Right}
              style={{ top: "50%", right: -9 }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
});

export const FunctionNode = React.memo(function FunctionNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="max-w-[300px] rounded-xl border px-3 py-2 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div
        className="mss-pill inline-block max-w-full break-words px-2.5 py-0.5 text-xs font-semibold"
        style={{
          background: "var(--mss-pill-pos-bg)",
          color: "var(--mss-pill-pos-ink)",
        }}
      >
        ƒ {data.functionExpr || data.label}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const PortalNode = React.memo(function PortalNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <button
      type="button"
      onClick={() => data.onJumpPortal?.(data.targetRaw ?? data.label)}
      className="rounded-xl border px-3 py-2 text-left shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div
        className="mss-pill inline-block px-2.5 py-0.5 text-xs font-semibold"
        style={{
          background: "var(--mss-pill-portal-bg)",
          color: "var(--mss-pill-portal-ink)",
        }}
      >
        ➔ {data.targetRaw || data.label}
      </div>
      <Handle type="source" position={Position.Right} />
    </button>
  );
});

export const EndTerminalNode = React.memo(function EndTerminalNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="mss-pill border px-3.5 py-1.5 text-xs font-bold shadow-sm"
      style={{
        background: "var(--mss-pill-neg-bg)",
        color: "var(--mss-pill-neg-ink)",
        borderColor: "var(--mss-border)",
      }}
    >
      <Handle type="target" position={Position.Left} />
      {data.label || "=> END"}
    </div>
  );
});

export const CommentNode = React.memo(function CommentNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="max-w-[220px] rounded-lg border border-dashed px-2.5 py-1.5 text-[11px] italic shadow-sm"
      style={{
        background: "transparent",
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink-muted)",
      }}
    >
      <Handle type="target" position={Position.Left} />
      # {data.label}
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const StickyNoteNode = React.memo(function StickyNoteNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="w-[200px] rounded-xl border p-3 text-xs shadow-md"
      style={{
        background: "#FEF9C3",
        borderColor: "#FDE047",
        color: "#422006",
      }}
    >
      <div className="mb-1 font-semibold">📝 Note (Local Only)</div>
      <p>{data.label}</p>
    </div>
  );
});

export const RawBlockNode = React.memo(function RawBlockNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="w-[220px] rounded-xl border p-2.5 font-mono text-[11px] shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div className="mb-1 text-[10px] font-semibold opacity-70">RAW BLOCK</div>
      <pre className="whitespace-pre-wrap">{data.label}</pre>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const studioNodeTypes = {
  title: TitleNode,
  dialogue_line: DialogueLineNode,
  choice_hub: ChoiceHubNode,
  condition: ConditionNode,
  function_call: FunctionNode,
  portal_jump: PortalNode,
  end_terminal: EndTerminalNode,
  comment: CommentNode,
  sticky_note: StickyNoteNode,
  raw_block: RawBlockNode,
} as const;

export { branchHandleId, optionHandleId };
