/**
 * The dialogue beat card: speaker combobox, expression pill, tag row, prose
 * editor and the right-side `+` quick-insert menu. All edits flow through the
 * whiteboard actions context straight into the AST, re-emitting the local
 * `.dialogue` draft instantly; nothing touches GitHub before Publish.
 */
import React, { useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import type { StudioNode } from "./node-types";
import {
  EDIT_CLASS,
  InlineField,
  InlineProse,
  PillEditor,
  baseCardStyle,
  isolateKey,
  useCommitOnLeave,
} from "./inline-editors";

export const DialogueLineNode = React.memo(function DialogueLineNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, knownSpeakers, knownExpressions } = useWhiteboardActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState<string | null>(null);
  const beatUid = data.beatUid ?? id;
  const speakers = knownSpeakers;
  const expressions = knownExpressions;
  const continuation = data.continuationLines ?? [];
  const prose = [data.text ?? data.label, ...continuation].filter(Boolean).join("\n");
  const rows = Math.max(2, Math.min(1 + continuation.length, 4));

  const speaker = useCommitOnLeave(data.speaker ?? "", (next) =>
    mutations.editDialogue(beatUid, { speaker: next.trim() })
  );
  const expression = useCommitOnLeave(data.expression ?? "", (next) =>
    mutations.editExpression(beatUid, next)
  );
  const body = useCommitOnLeave(prose, (next) =>
    mutations.editDialogue(beatUid, { text: next })
  );

  const commitTag = () => {
    const raw = (tagDraft ?? "").trim();
    setTagDraft(null);
    if (raw.length === 0) {
      return;
    }
    const clean = raw.replace(/^#+/, "").replace(/\]$/, "");
    const colon = clean.indexOf(":");
    if (colon >= 0) {
      mutations.addBeatTag(beatUid, clean.slice(0, colon).trim(), clean.slice(colon + 1).trim());
    } else {
      mutations.addBeatTag(beatUid, clean, "");
    }
  };

  return (
    <div
      data-beat-uid={beatUid}
      data-testid="mss-beat-card"
      className={`relative h-full w-full overflow-hidden rounded-xl border p-2.5 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <Handle type="target" position={Position.Left} />

      <div className="mb-1 flex items-center gap-1">
        <InlineField
          field={speaker}
          ariaLabel="Speaker (empty for narration)"
          placeholder="Narrator"
          testId="mss-inline-speaker"
          listId={`mss-speakers-${beatUid.replace(/[^a-zA-Z0-9]/g, "")}`}
          className="w-[104px] shrink-0 font-semibold"
        />
        <datalist id={`mss-speakers-${beatUid.replace(/[^a-zA-Z0-9]/g, "")}`}>
          {speakers.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <span
          className="ml-auto shrink-0 truncate text-[9px] uppercase tracking-wide"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {(data.speaker ?? "").length === 0 ? "narration" : "line"}
        </span>
      </div>

      <InlineProse
        field={body}
        rows={rows}
        ariaLabel="Dialogue prose"
        testId="mss-inline-prose"
        placeholder="What is said…"
      />

      <div className="mt-1 flex flex-wrap items-center gap-1">
        <PillEditor
          field={expression}
          testId="mss-inline-expression"
          ariaLabel="Expression tag"
          placeholder="Smirk"
          listId={`mss-expressions-${beatUid.replace(/[^a-zA-Z0-9]/g, "")}`}
          suggestions={expressions}
        />

        {(data.tags ?? []).map((tag) => {
          const key = tag.split(":")[0] ?? tag;
          return (
            <span
              key={tag}
              data-testid="mss-tag-pill"
              className="mss-pill group inline-flex items-center gap-0.5 border px-1.5 py-0.5 text-[9px] font-medium"
              style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
            >
              #{tag}
              <button
                type="button"
                aria-label={`Remove tag ${key}`}
                onClick={(e) => {
                  e.stopPropagation();
                  mutations.removeBeatTag(beatUid, key);
                }}
                className="opacity-40 hover:opacity-100"
                style={{ color: "var(--mss-danger, #E11D48)" }}
              >
                ×
              </button>
            </span>
          );
        })}

        {tagDraft === null ? (
          <button
            type="button"
            aria-label="Add tag"
            title="Add a [#tag] or [#tag:value] tag"
            onClick={(e) => {
              e.stopPropagation();
              setTagDraft("");
            }}
            className="mss-pill border px-1.5 py-0.5 text-[9px] font-semibold"
            style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
          >
            + Tag
          </button>
        ) : (
          <input
            type="text"
            autoFocus
            value={tagDraft}
            aria-label="New tag"
            data-testid="mss-inline-new-tag"
            placeholder="blur:0.4"
            onChange={(e) => {
              e.stopPropagation();
              setTagDraft(e.target.value);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitTag}
            onKeyDown={(e) => {
              isolateKey(e);
              if (e.key === "Enter") {
                e.preventDefault();
                commitTag();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setTagDraft(null);
              }
            }}
            className={`${EDIT_CLASS} w-[70px] rounded border px-1 py-0.5 text-[9px] outline-none`}
            style={{ borderColor: "var(--mss-border)" }}
          />
        )}
      </div>

      <button
        type="button"
        aria-label="Quick Insert Next Beat"
        title="Quick Insert Next Beat"
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((prev) => !prev);
        }}
        className="nodrag nopan absolute -right-3 top-2.5 z-50 flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shadow-sm"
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
                mutations.quickInsert(id, kind);
              }}
              className="mss-pill block w-full rounded-lg px-2.5 py-1.5 text-left text-xs hover:opacity-80"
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
