/**
 * The structural, non-dialogue card family: section headers, `do` function
 * calls, `=>` portals, the `■ END` terminal, `# comment` trivia, sticky notes
 * and unparsed raw blocks.
 */
import React from "react";
import { useLiveTextDraft } from "../../hooks/useLiveTextDraft";
import { Position, type NodeProps } from "@xyflow/react";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import { TactileSocketHandle } from "../TactileSocketHandle";
import { SocketTargetHandle } from "./SocketTargetHandle";
import type { StudioNode } from "./node-types";
import {
  STICKY_NOTE_TINTS,
  STICKY_PALETTE_ORDER,
  stickyTint,
} from "./node-types";
import {
  InlineField,
  baseCardStyle,
  useCommitOnLeave,
} from "./inline-editors";

export const TitleNode = React.memo(function TitleNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { openScriptSheet, toggleSection, deleteNode, detachNode } =
    useWhiteboardActions();
  const isExpanded = data.isExpanded !== false;
  return (
    <div
      data-testid="mss-section-header"
      data-section-title={String(data.title ?? data.label ?? "")}
      className={`h-full w-full cursor-pointer rounded-xl border px-4 py-2.5 shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={{
        ...baseCardStyle,
        borderLeft: data.isStart
          ? "4px solid #10B981"
          : "4px solid var(--mss-cta)",
      }}
    >
      <SocketTargetHandle nodeId={id} />
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1 truncate text-xs font-bold tracking-tight">
          ~ {data.label}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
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
          {!data.isStart && (
            <>
              <button
                type="button"
                aria-label={`Detach section ${data.label}`}
                title="Detach section beats to workbench staging"
                data-testid="mss-detach-node"
                onClick={(e) => {
                  e.stopPropagation();
                  detachNode(id);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                className="mss-pill border px-1.5 py-0.5 text-[9px] font-semibold leading-none opacity-75 hover:opacity-100"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                Detach
              </button>
              <button
                type="button"
                aria-label={`Delete section ${data.label}`}
                title="Delete entire section"
                data-testid="mss-delete-node"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteNode(id);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                className="mss-pill border px-1.5 py-0.5 text-[10px] font-bold leading-none opacity-70 hover:opacity-100"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-danger, #E11D48)",
                }}
              >
                ×
              </button>
            </>
          )}
        </div>
      </div>
      <div
        className="mt-0.5 flex items-center gap-1.5 text-[10px]"
        style={{ color: "var(--mss-ink-muted)" }}
      >
        <span className="truncate">
          {isExpanded
            ? `${data.beatCount ?? 0} beats · 📄 opens Script Sheet`
            : `${data.beatCount ?? 0} beats collapsed · + expands`}
        </span>
        {!data.isStart && data.isUnreachable && (
          <span
            data-testid="mss-unreachable-pill"
            className="mss-pill shrink-0 border px-1.5 py-0.5 text-[9px] font-medium"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
            title="No incoming => jumps in this file (still callable from GDScript)"
          >
            No incoming jumps
          </span>
        )}
      </div>
      {isExpanded && (
        <TactileSocketHandle nodeId={id} type="source" position={Position.Right} />
      )}
    </div>
  );
});

export const FunctionNode = React.memo(function FunctionNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, configureFunction, deleteNode, detachNode } =
    useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.functionExpr || data.label, (next) =>
    mutations.replaceFunction(beatUid, next.trim())
  );
  return (
    <div
      data-beat-uid={beatUid}
      className={`flex h-full w-full items-center gap-1.5 overflow-visible rounded-xl border px-5 py-2 shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <SocketTargetHandle nodeId={id} />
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
      <button
        type="button"
        aria-label="Detach function call"
        title="Detach to staged workbench"
        data-testid="mss-detach-node"
        onClick={(e) => {
          e.stopPropagation();
          detachNode(beatUid);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold opacity-75 hover:opacity-100"
        style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
      >
        Detach
      </button>
      <button
        type="button"
        aria-label="Delete function call"
        title="Delete function call"
        data-testid="mss-delete-node"
        onClick={(e) => {
          e.stopPropagation();
          deleteNode(beatUid);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold opacity-70 hover:opacity-100"
        style={{
          borderColor: "var(--mss-border)",
          color: "var(--mss-danger, #E11D48)",
        }}
      >
        ×
      </button>
      <TactileSocketHandle nodeId={id} type="source" position={Position.Right} />
    </div>
  );
});

export const PortalNode = React.memo(function PortalNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, jumpPortal, deleteNode, createMissingSection, detachNode } =
    useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.targetRaw || data.label, (next) =>
    mutations.editPortalTarget(beatUid, next)
  );
  return (
    <div
      data-beat-uid={beatUid}
      className={`flex h-full w-full flex-col justify-center gap-1 overflow-visible rounded-xl border px-5 py-2 shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={{
        ...baseCardStyle,
        ...(data.missingTarget
          ? { borderColor: "var(--mss-danger, #E11D48)" }
          : {}),
      }}
    >
      <SocketTargetHandle nodeId={id} />
      <div className="flex w-full items-center gap-1">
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
        <button
          type="button"
          aria-label="Detach jump portal"
          title="Detach to staged workbench"
          data-testid="mss-detach-node"
          onClick={(e) => {
            e.stopPropagation();
            detachNode(beatUid);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold opacity-75 hover:opacity-100"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
        >
          Detach
        </button>
        <button
          type="button"
          aria-label="Delete jump portal"
          title="Delete jump line only"
          data-testid="mss-delete-node"
          onClick={(e) => {
            e.stopPropagation();
            deleteNode(beatUid);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold opacity-70 hover:opacity-100"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-danger, #E11D48)",
          }}
        >
          ×
        </button>
      </div>
      {data.missingTarget && (
        <div
          data-testid="mss-dangling-portal-badge"
          className="flex items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-[9px] font-semibold"
          style={{
            background: "var(--mss-pill-neg-bg)",
            color: "var(--mss-pill-neg-ink)",
          }}
        >
          <span data-testid="mss-dangling-portal-warning" className="truncate">
            Missing target: ~{data.missingTarget}
          </span>
          <button
            type="button"
            data-testid="mss-create-missing-section"
            onClick={(e) => {
              e.stopPropagation();
              createMissingSection(data.missingTarget!);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="mss-pill shrink-0 border px-1.5 py-0.5 text-[9px] font-bold hover:opacity-90"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-pill-neg-ink)",
              color: "var(--mss-pill-neg-ink)",
            }}
          >
            Create ~{data.missingTarget}
          </button>
        </div>
      )}
      <TactileSocketHandle nodeId={id} type="source" position={Position.Right} />
    </div>
  );
});

export const EndTerminalNode = React.memo(function EndTerminalNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { deleteNode, detachNode } = useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  return (
    <div
      data-beat-uid={beatUid}
      data-testid="mss-end-terminal"
      className={`mss-pill flex h-full w-full items-center justify-center gap-1.5 border px-5 py-1.5 text-xs font-bold shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={{
        background: "var(--mss-pill-neg-bg)",
        color: "var(--mss-pill-neg-ink)",
        borderColor: "var(--mss-border)",
      }}
    >
      <SocketTargetHandle nodeId={id} />
      <span aria-hidden>■</span>
      <span>{data.label || "=> END"}</span>
      <button
        type="button"
        aria-label="Detach END terminal"
        title="Detach to staged workbench"
        data-testid="mss-detach-node"
        onClick={(e) => {
          e.stopPropagation();
          detachNode(beatUid);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="ml-1 shrink-0 rounded-full border px-1.5 text-[9px] font-semibold opacity-75 hover:opacity-100"
        style={{ borderColor: "currentColor" }}
      >
        Detach
      </button>
      <button
        type="button"
        aria-label="Delete END terminal"
        title="Delete END terminal"
        data-testid="mss-delete-node"
        onClick={(e) => {
          e.stopPropagation();
          deleteNode(beatUid);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded-full px-1 text-[10px] font-bold opacity-70 hover:opacity-100"
      >
        ×
      </button>
    </div>
  );
});

export const CommentNode = React.memo(function CommentNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, deleteNode, detachNode } = useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.label, (next) =>
    mutations.editComment(beatUid, next)
  );
  const isMistake = data.label.toLowerCase().includes("[mistake]");
  return (
    <div
      data-beat-uid={beatUid}
      className={`flex h-full w-full items-center gap-1 overflow-visible rounded-lg border px-5 py-1 text-[11px] shadow-sm ${
        isMistake ? "font-semibold not-italic" : "border-dashed italic"
      } ${data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""}`}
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
      <SocketTargetHandle nodeId={id} />
      <span className="shrink-0 pr-0.5 not-italic">#</span>
      <InlineField
        field={field}
        ariaLabel="Comment text"
        placeholder="Writer note in the file"
        testId="mss-inline-comment"
        className="flex-1 italic"
      />
      <button
        type="button"
        aria-label="Detach comment"
        title="Detach to staged workbench"
        data-testid="mss-detach-node"
        onClick={(e) => {
          e.stopPropagation();
          detachNode(beatUid);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded border px-1 text-[9px] font-semibold not-italic opacity-70 hover:opacity-100"
        style={{ borderColor: "var(--mss-border)" }}
      >
        Detach
      </button>
      <button
        type="button"
        aria-label="Delete comment"
        title="Delete comment"
        data-testid="mss-delete-node"
        onClick={(e) => {
          e.stopPropagation();
          deleteNode(beatUid);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded px-1 text-[10px] font-bold not-italic opacity-65 hover:opacity-100"
        style={{ color: "var(--mss-danger, #E11D48)" }}
      >
        ×
      </button>
      <TactileSocketHandle nodeId={id} type="source" position={Position.Right} />
    </div>
  );
});

export const StickyNoteNode = React.memo(function StickyNoteNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { setStickyNoteText, removeStickyNote, cycleStickyNoteColor } =
    useWhiteboardActions();
  const label = typeof data.label === "string" ? data.label : "";
  const labelDraft = useLiveTextDraft<HTMLTextAreaElement>(label, (next) =>
    setStickyNoteText(id, next)
  );
  const tintKey = stickyTint(data.stickyColor);
  const tint = STICKY_NOTE_TINTS[tintKey];
  const nextTint =
    STICKY_NOTE_TINTS[
      STICKY_PALETTE_ORDER[
        (STICKY_PALETTE_ORDER.indexOf(tintKey) + 1) % STICKY_PALETTE_ORDER.length
      ] ?? "yellow"
    ];
  return (
    <div
      data-testid="mss-sticky-note"
      className="w-[212px] rounded-xl border p-2.5 text-xs shadow-md"
      style={{
        background: tint.bg,
        borderColor: tint.border,
        color: tint.ink,
      }}
    >
      <div className="mb-1 flex items-center justify-between gap-1">
        <span className="font-semibold">🗒 Note</span>
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title="Change colour"
            aria-label="Change sticky note colour"
            data-testid="mss-sticky-color-btn"
            onClick={() => cycleStickyNoteColor(id)}
            className="h-3.5 w-3.5 rounded-full border transition-transform hover:scale-125"
            style={{ background: nextTint.bg, borderColor: nextTint.border }}
          />
          <button
            type="button"
            title="Delete note"
            aria-label="Delete sticky note"
            data-testid="mss-sticky-delete-btn"
            onClick={() => removeStickyNote(id)}
            className="rounded px-1 text-[11px] font-bold opacity-60 hover:opacity-100"
          >
            ×
          </button>
        </span>
      </div>
      <textarea
        ref={labelDraft.ref}
        defaultValue={labelDraft.defaultValue}
        placeholder="Jot a writer note — saved in the sidecar, never in the .dialogue…"
        onChange={labelDraft.onChange}
        onFocus={labelDraft.onFocus}
        onBlur={labelDraft.onBlur}
        className="mss-sticky-text nodrag nopan nowheel w-full resize-y rounded-md border bg-transparent px-1.5 py-1 text-[11px] leading-snug outline-none placeholder:opacity-50"
        style={{ borderColor: tint.border, color: tint.ink, minHeight: 58 }}
      />
    </div>
  );
});

export const RawBlockNode = React.memo(function RawBlockNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { deleteNode, detachNode } = useWhiteboardActions();
  const beatUid = data.beatUid ?? id;
  return (
    <div
      data-beat-uid={beatUid}
      className={`h-full w-full overflow-visible rounded-xl border px-5 py-2.5 font-mono text-[11px] shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <SocketTargetHandle nodeId={id} />
      <div className="mb-1 flex items-center justify-between text-[10px] font-semibold opacity-70">
        <span>RAW BLOCK</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Detach raw block"
            title="Detach to staged workbench"
            data-testid="mss-detach-node"
            onClick={(e) => {
              e.stopPropagation();
              detachNode(beatUid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="rounded border px-1 text-[9px] font-semibold opacity-75 hover:opacity-100"
            style={{ borderColor: "var(--mss-border)" }}
          >
            Detach
          </button>
          <button
            type="button"
            aria-label="Delete raw block"
            title="Delete raw block"
            data-testid="mss-delete-node"
            onClick={(e) => {
              e.stopPropagation();
              deleteNode(beatUid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="rounded px-1 text-[10px] font-bold opacity-75 hover:opacity-100"
            style={{ color: "var(--mss-danger, #E11D48)" }}
          >
            ×
          </button>
        </div>
      </div>
      <pre className="line-clamp-4 whitespace-pre-wrap">{data.label}</pre>
      <TactileSocketHandle nodeId={id} type="source" position={Position.Right} />
    </div>
  );
});
