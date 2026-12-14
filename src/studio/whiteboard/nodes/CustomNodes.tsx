import React, { useState } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";

export type QuickInsertKind =
  | "dialogue_line"
  | "choice_hub"
  | "condition"
  | "function_call"
  | "portal_jump";

export interface StudioNodeData extends Record<string, unknown> {
  label: string;
  speaker?: string;
  expression?: string;
  text?: string;
  title?: string;
  targetRaw?: string;
  conditionExpr?: string;
  functionExpr?: string;
  options?: string[];
  onQuickInsert?: (sourceNodeId: string, kind: QuickInsertKind) => void;
  onOpenSheet?: (title: string) => void;
  onJumpPortal?: (targetRaw: string) => void;
}

export type StudioNode = Node<StudioNodeData>;

const baseCardStyle: React.CSSProperties = {
  background: "var(--mss-card-bg)",
  borderColor: "var(--mss-border)",
  color: "var(--mss-ink)",
};

export const TitleNode = React.memo(function TitleNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      onDoubleClick={() => data.onOpenSheet?.(data.title ?? data.label)}
      className="cursor-pointer rounded-xl border px-4 py-2.5 shadow-sm"
      style={{
        ...baseCardStyle,
        borderLeft: "4px solid var(--mss-cta)",
      }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="text-xs font-bold tracking-tight">~ {data.label}</div>
      <div className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
        Double-click to open Script Sheet
      </div>
      <Handle type="source" position={Position.Right} />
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
      <p className="line-clamp-3 text-xs leading-relaxed">
        {data.text || data.label}
      </p>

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
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="w-[240px] rounded-xl border p-3 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div
        className="mss-pill mb-2 inline-block px-2 py-0.5 text-[10px] font-semibold"
        style={{
          background: "var(--mss-pill-choice-bg)",
          color: "var(--mss-pill-choice-ink)",
        }}
      >
        ⑂ PLAYER CHOICE
      </div>
      <ul className="space-y-1 text-xs">
        {(data.options ?? ["Option A", "Option B"]).map((opt, idx) => (
          <li
            key={idx}
            className="rounded border px-2 py-1"
            style={{ borderColor: "var(--mss-border)" }}
          >
            - {opt}
          </li>
        ))}
      </ul>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const ConditionNode = React.memo(function ConditionNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="w-[230px] rounded-xl border p-3 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div
        className="mss-pill mb-1.5 inline-block px-2 py-0.5 text-[10px] font-semibold"
        style={{
          background: "var(--mss-pill-condition-bg)",
          color: "var(--mss-pill-condition-ink)",
        }}
      >
        ◇ CONDITION GATE
      </div>
      <div className="font-mono text-xs">{data.conditionExpr || "if ..."}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const FunctionNode = React.memo(function FunctionNode({
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      className="rounded-xl border px-3 py-2 shadow-sm"
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div
        className="mss-pill inline-block px-2.5 py-0.5 text-xs font-semibold"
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
  sticky_note: StickyNoteNode,
  raw_block: RawBlockNode,
} as const;
