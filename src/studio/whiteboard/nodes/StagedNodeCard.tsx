import React from "react";
import { Position, type NodeProps } from "@xyflow/react";
import type { BeatNode } from "@core/ast/narrative-ast";
import { markSpanDirty } from "@core/ast/source-span";
import { useLiveTextDraft } from "../../hooks/useLiveTextDraft";
import { TactileSocketHandle } from "../TactileSocketHandle";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import type { StudioNode } from "./node-types";
import { EDIT_CLASS, baseCardStyle, isolateKey } from "./inline-editors";

type DialogueBeat = Extract<BeatNode, { kind: "dialogue_line" }>;

/**
 * Local-first staged dialogue row: while editing the ephemeral card's speaker
 * or prose the DOM owns the value and commits settle after a pause / on blur.
 */
function StagedDialogueBeatEditor({
  beat,
  onPatch,
}: {
  beat: DialogueBeat;
  onPatch: (patch: Partial<BeatNode>) => void;
}) {
  const speakerDraft = useLiveTextDraft<HTMLInputElement>(beat.speaker, (next) =>
    onPatch({ speaker: next })
  );
  const textDraft = useLiveTextDraft<HTMLTextAreaElement>(beat.text, (next) =>
    onPatch({ text: next })
  );
  return (
    <div className="space-y-1">
      <input
        type="text"
        ref={speakerDraft.ref}
        defaultValue={speakerDraft.defaultValue}
        aria-label="Staged speaker"
        placeholder="Narrator"
        onChange={(e) => {
          e.stopPropagation();
          speakerDraft.onChange(e);
        }}
        onFocus={speakerDraft.onFocus}
        onBlur={speakerDraft.onBlur}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={isolateKey}
        className={`${EDIT_CLASS} w-full rounded border bg-transparent px-1.5 py-0.5 text-[11px] font-semibold outline-none`}
        style={{ borderColor: "var(--mss-border)" }}
      />
      <textarea
        ref={textDraft.ref}
        rows={2}
        defaultValue={textDraft.defaultValue}
        aria-label="Staged dialogue text"
        placeholder="Staged dialogue…"
        onChange={(e) => {
          e.stopPropagation();
          textDraft.onChange(e);
        }}
        onFocus={textDraft.onFocus}
        onBlur={textDraft.onBlur}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={isolateKey}
        className={`${EDIT_CLASS} w-full resize-none rounded border bg-transparent px-1.5 py-1 text-xs outline-none`}
        style={{ borderColor: "var(--mss-border)" }}
      />
    </div>
  );
}

function summaryForBeat(beat: BeatNode): string {
  switch (beat.kind) {
    case "dialogue_line":
      return `${beat.speaker || "Narrator"}: ${beat.text}`;
    case "choice_hub":
      return `Choice (${beat.options.length} options)`;
    case "condition":
      return `Condition (${beat.branches.length} branches)`;
    case "function_call":
      return `do ${beat.rawExpression || beat.callee}`;
    case "portal_jump":
      return `=> ${beat.targetRaw}`;
    case "end_terminal":
      return beat.hardStop ? "=> END!" : "=> END";
    case "comment_trivia":
      return `# ${beat.text}`;
    case "raw_block":
      return beat.span.rawText.trim();
  }
}

export const StagedNodeCard = React.memo(function StagedNodeCard({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { updateStagedNode, removeStagedNode } = useWhiteboardActions();
  const staged = data.stagedNode;
  const beats = staged?.beats ?? [];

  const patchBeat = (idx: number, patch: Partial<BeatNode>) => {
    const nextBeats = beats.map((b, i) =>
      i === idx
        ? ({ ...b, ...patch, span: markSpanDirty({ ...b.span }) } as BeatNode)
        : b
    );
    updateStagedNode(id, nextBeats);
  };

  return (
    <div
      data-testid="mss-staged-card"
      data-staged-id={id}
      className="h-full w-full overflow-visible rounded-xl border-2 border-dashed border-amber-500/80 p-3 shadow-md"
      style={{
        ...baseCardStyle,
        borderColor: "rgb(245 158 11 / 0.8)",
      }}
    >
      {/* Only a target handle: real CST outputs wire IN to promote; ephemeral->ephemeral is blocked */}
      <TactileSocketHandle
        nodeId={id}
        type="target"
        position={Position.Left}
        variant="staged"
      />

      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          data-testid="mss-staged-badge"
          className="mss-pill bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300"
        >
          Staged · Not in .dialogue
        </span>
        <button
          type="button"
          aria-label="Discard staged node"
          title="Remove staged card"
          data-testid="mss-staged-discard"
          onClick={(e) => {
            e.stopPropagation();
            removeStagedNode(id);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="rounded px-1.5 py-0.5 text-[11px] font-bold opacity-70 hover:opacity-100"
          style={{ color: "var(--mss-danger, #E11D48)" }}
        >
          ×
        </button>
      </div>

      <div className="space-y-1.5 text-xs">
        {beats.map((beat, idx) =>
          beat.kind === "dialogue_line" ? (
            <div key={beat.uid} className="space-y-1">
              <StagedDialogueBeatEditor
                beat={beat}
                onPatch={(patch) => patchBeat(idx, patch)}
              />
            </div>
          ) : (
            <div
              key={beat.uid}
              className="rounded border px-2 py-1 font-mono text-[11px]"
              style={{ borderColor: "var(--mss-border)" }}
            >
              {summaryForBeat(beat)}
            </div>
          )
        )}
      </div>

      <div className="mt-2 text-[9px] uppercase tracking-wide opacity-60">
        Wire a CST output → here to promote
      </div>
    </div>
  );
});
