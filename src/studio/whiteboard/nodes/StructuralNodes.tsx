/**
 * The structural, non-dialogue card family: section headers, `do` function
 * calls, `=>` portals, the `■ END` terminal, `# comment` trivia, sticky notes
 * and unparsed raw blocks.
 */
import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import type { StudioNode } from "./node-types";
import {
  InlineField,
  baseCardStyle,
  useCommitOnLeave,
} from "./inline-editors";

export const TitleNode = React.memo(function TitleNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { openScriptSheet, toggleSection } = useWhiteboardActions();
  const isExpanded = data.isExpanded !== false;
  return (
    <div
      data-testid="mss-section-header"
      data-section-title={String(data.title ?? data.label ?? "")}
      className={`h-full w-full cursor-pointer rounded-xl border px-4 py-2.5 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={{
        ...baseCardStyle,
        borderLeft: data.isStart
          ? "4px solid #10B981"
          : "4px solid var(--mss-cta)",
      }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center justify-between gap-2">
        <div className="truncate text-xs font-bold tracking-tight">
          ~ {data.label}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {data.isStart && (
            <span
              data-testid="mss-start-badge"
              className="mss-pill px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
              style={{
                background: "var(--mss-pill-pos-bg)",
                color: "var(--mss-pill-pos-ink)",
              }}
            >
              ▶ start
            </span>
          )}
          <button
            type="button"
            aria-label={`Open Script Sheet for ${data.label}`}
            title="Open Script Sheet"
            onClick={(e) => {
              e.stopPropagation();
              openScriptSheet(String(data.title ?? data.label ?? ""));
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
              toggleSection(id.replace(/^title_/, ""));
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

export const FunctionNode = React.memo(function FunctionNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, configureFunction } = useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.functionExpr || data.label, (next) =>
    mutations.replaceFunction(beatUid, next.trim())
  );
  return (
    <div
      data-beat-uid={beatUid}
      className={`flex h-full w-full items-center gap-2 overflow-hidden rounded-xl border px-3 py-2 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <span
        className="mss-pill shrink-0 px-1.5 py-0.5 text-[10px] font-bold"
        style={{
          background: "var(--mss-pill-pos-bg)",
          color: "var(--mss-pill-pos-ink)",
        }}
      >
        ƒ
      </span>
      <InlineField
        field={field}
        ariaLabel="Game function call expression"
        placeholder="do StoryState.set_flag(&quot;read_diary&quot;, true)"
        testId="mss-inline-function"
        className="flex-1 font-mono text-[11px]"
      />
      <button
        type="button"
        aria-label="Configure function parameters"
        title="Re-open the typed parameter configurator"
        onClick={(e) => {
          e.stopPropagation();
          configureFunction(id);
        }}
        className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold"
        style={{ borderColor: "var(--mss-border)" }}
      >
        ⚙
      </button>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const PortalNode = React.memo(function PortalNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, jumpPortal } = useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.targetRaw || data.label, (next) =>
    mutations.editPortalTarget(beatUid, next)
  );
  return (
    <div
      data-beat-uid={beatUid}
      className={`flex h-full w-full items-center gap-1 overflow-hidden rounded-xl border px-3 py-2 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <span
        className="mss-pill shrink-0 px-1.5 py-0.5 text-[10px] font-bold"
        style={{
          background: "var(--mss-pill-portal-bg)",
          color: "var(--mss-pill-portal-ink)",
        }}
      >
        ➔
      </span>
      <InlineField
        field={field}
        ariaLabel="Jump target section"
        placeholder="after_section_2"
        testId="mss-inline-jump"
        className="flex-1 text-[11px] font-semibold"
      />
      <button
        type="button"
        aria-label="Open target section"
        title="Follow this jump"
        onClick={(e) => {
          e.stopPropagation();
          jumpPortal(data.targetRaw ?? data.label);
        }}
        className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold"
        style={{ borderColor: "var(--mss-border)" }}
      >
        ↵
      </button>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

export const EndTerminalNode = React.memo(function EndTerminalNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      data-beat-uid={data.beatUid ?? id}
      data-testid="mss-end-terminal"
      className={`mss-pill flex h-full w-full items-center justify-center gap-1.5 border px-3.5 py-1.5 text-xs font-bold shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={{
        background: "var(--mss-pill-neg-bg)",
        color: "var(--mss-pill-neg-ink)",
        borderColor: "var(--mss-border)",
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span aria-hidden>■</span>
      {data.label || "=> END"}
    </div>
  );
});

export const CommentNode = React.memo(function CommentNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations } = useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.label, (next) =>
    mutations.editComment(beatUid, next)
  );
  const isMistake = data.label.toLowerCase().includes("[mistake]");
  return (
    <div
      data-beat-uid={beatUid}
      className={`flex h-full w-full items-center overflow-hidden rounded-lg border px-2.5 py-1.5 text-[11px] shadow-sm ${
        isMistake ? "font-semibold not-italic" : "border-dashed italic"
      } ${data.isHighlighted ? "ring-2 ring-indigo-500" : ""}`}
      style={
        isMistake
          ? {
              background: "var(--mss-pill-neg-bg)",
              borderColor: "var(--mss-pill-neg-ink)",
              color: "var(--mss-pill-neg-ink)",
            }
          : {
              background: "transparent",
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }
      }
    >
      <Handle type="target" position={Position.Left} />
      <span className="shrink-0 pr-1 not-italic">#</span>
      <InlineField
        field={field}
        ariaLabel="Comment text"
        placeholder="Writer note in the file"
        testId="mss-inline-comment"
        className="flex-1 italic"
      />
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
  id,
  data,
}: NodeProps<StudioNode>) {
  return (
    <div
      data-beat-uid={data.beatUid ?? id}
      className={`h-full w-full overflow-hidden rounded-xl border p-2.5 font-mono text-[11px] shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />
      <div className="mb-1 text-[10px] font-semibold opacity-70">RAW BLOCK</div>
      <pre className="line-clamp-4 whitespace-pre-wrap">{data.label}</pre>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});
