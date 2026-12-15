/**
 * The dialogue beat card.
 *
 * Consecutive `dialogue_line` beats of a body arrive (via `canvas-graph.ts`)
 * as ONE card whose `data.beats` rows are each a real, independent AST beat —
 * grouping is a pure canvas projection, the CST keeps one beat per line and
 * parse/emit stay byte-identical. Every row carries its own speaker field,
 * prose area, expression pill and tag row; rows are separated by dashed
 * dividers that double as GAME FUNCTIONS drop targets, a side `−` deletes a
 * single row, and the bottom `+` appends a fresh beat after `lastBeatUid`.
 * The right `+` quick-insert menu anchors on `lastBeatUid` too, so a Choice,
 * Condition or Jump lands after the whole conversation, never after line 1.
 *
 * All edits flow through `useWhiteboardActions()` straight into the AST,
 * re-emitting the local `.dialogue` draft instantly; nothing touches GitHub
 * before Publish.
 */
import React, { useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { DialogueBeatRow } from "../canvas-graph";
import { useWhiteboardActions } from "../WhiteboardActionsContext";
import { SocketTargetHandle } from "./SocketTargetHandle";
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

/** A single-line card without `data.beats` still renders through one row. */
function rowFromLegacyData(data: StudioNode["data"]): DialogueBeatRow {
  return {
    uid: data.beatUid ?? "",
    speaker: data.speaker ?? "",
    text: data.text ?? data.label,
    expression: data.expression ?? "",
    expressionTagKey: data.expressionTagKey,
    tags: data.tags ?? [],
    continuationLines: data.continuationLines ?? [],
    dirty: false,
  };
}

const FUNCTION_MIME = "application/mss-function";

/** One stacked line of a grouped card: fully editable, individually removable. */
const DialogueRow = React.memo(function DialogueRow({
  row,
  showRemove,
  tagDraftValue,
  onStartTag,
  onTagChange,
  onCommitTag,
  onCancelTag,
}: {
  row: DialogueBeatRow;
  showRemove: boolean;
  /** Non-null while THIS row owns the `+ Tag` draft input. */
  tagDraftValue: string | null;
  onStartTag: () => void;
  onTagChange: (value: string) => void;
  onCommitTag: (raw: string) => void;
  onCancelTag: () => void;
}) {
  const { mutations, knownSpeakers, knownExpressions, detachNode } =
    useWhiteboardActions();
  const listSalt = row.uid.replace(/[^a-zA-Z0-9]/g, "");

  const speaker = useCommitOnLeave(row.speaker, (next) =>
    mutations.editDialogue(row.uid, { speaker: next.trim() })
  );
  const expression = useCommitOnLeave(row.expression, (next) =>
    mutations.editExpression(row.uid, next)
  );
  const prose = [row.text, ...row.continuationLines].filter(Boolean).join("\n");
  const rows = Math.max(2, Math.min(1 + row.continuationLines.length, 4));
  const body = useCommitOnLeave(prose, (next) =>
    mutations.editDialogue(row.uid, { text: next })
  );

  const commitTag = () => {
    const raw = tagDraftValue ?? "";
    onCommitTag(raw);
  };

  return (
    <div data-testid="mss-dialogue-row" data-beat-uid={row.uid}>
      <div className="mb-1 flex items-center gap-1">
        <InlineField
          field={speaker}
          ariaLabel="Speaker (empty for narration)"
          placeholder="Narrator"
          testId="mss-inline-speaker"
          listId={`mss-speakers-${listSalt}`}
          className="w-[96px] shrink-0 font-semibold"
        />
        <datalist id={`mss-speakers-${listSalt}`}>
          {knownSpeakers.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <span
          className="ml-auto shrink-0 truncate text-[9px] uppercase tracking-wide"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          {row.speaker.length === 0 ? "narration" : "line"}
        </span>
        <button
          type="button"
          aria-label="Detach dialogue line"
          title="Detach this line to staged workbench"
          data-testid="mss-detach-node"
          onClick={(e) => {
            e.stopPropagation();
            detachNode(row.uid);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="shrink-0 rounded-full border px-1.5 text-[9px] font-semibold leading-4 opacity-75 hover:opacity-100"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          Detach
        </button>
        {showRemove && (
          <button
            type="button"
            aria-label="Remove dialogue line"
            title="Remove this line (and nothing else)"
            data-testid="mss-dialogue-row-remove"
            onClick={(e) => {
              e.stopPropagation();
              mutations.removeDialogueLine(row.uid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="shrink-0 rounded-full border px-1.5 text-[10px] font-bold leading-4"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-danger, #E11D48)",
            }}
          >
            −
          </button>
        )}
      </div>

      <InlineProse
        field={body}
        rows={rows}
        ariaLabel="Dialogue prose"
        testId="mss-inline-prose"
        placeholder="What is said…"
      />

      <div className="mt-1 flex flex-wrap items-center gap-1 pb-1">
        <PillEditor
          field={expression}
          testId="mss-inline-expression"
          ariaLabel="Expression tag"
          placeholder="Smirk"
          listId={`mss-expressions-${listSalt}`}
          suggestions={knownExpressions}
        />

        {row.tags.map((tag) => {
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
                  mutations.removeBeatTag(row.uid, key);
                }}
                className="opacity-40 hover:opacity-100"
                style={{ color: "var(--mss-danger, #E11D48)" }}
              >
                ×
              </button>
            </span>
          );
        })}

        {tagDraftValue === null ? (
          <button
            type="button"
            aria-label="Add tag"
            title="Add a [#tag] or [#tag:value] tag"
            onClick={(e) => {
              e.stopPropagation();
              onStartTag();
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
            value={tagDraftValue}
            aria-label="New tag"
            data-testid="mss-inline-new-tag"
            placeholder="blur:0.4"
            onChange={(e) => {
              e.stopPropagation();
              onTagChange(e.target.value);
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
                onCancelTag();
              }
            }}
            className={`${EDIT_CLASS} w-[70px] rounded border px-1 py-0.5 text-[9px] outline-none`}
            style={{ borderColor: "var(--mss-border)" }}
          />
        )}
      </div>
    </div>
  );
});

export const DialogueLineNode = React.memo(function DialogueLineNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const { mutations, requestFunctionDrop } = useWhiteboardActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState<{ uid: string; value: string } | null>(
    null
  );
  const [dividerHint, setDividerHint] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const beatUid = data.beatUid ?? id;
  const rows: readonly DialogueBeatRow[] =
    data.beats ?? [rowFromLegacyData(data)];
  // Everything that hangs OFF the card anchors at the LAST stacked row, so a
  // quick-insert or bottom-append joins the end of the conversation instead
  // of splitting the block after line 1.
  const anchorUid = data.lastBeatUid ?? beatUid;

  const rowCount = rows.length;
  const previousRows = useRef(rowCount);
  useEffect(() => {
    // A bottom `+` click grows the run by one row: put the caret straight in
    // the new line's prose area so the writer just types.
    if (rowCount > previousRows.current) {
      const areas = rootRef.current?.querySelectorAll("textarea");
      const last = areas?.[areas.length - 1] as HTMLTextAreaElement | undefined;
      last?.focus();
      last?.select();
    }
    previousRows.current = rowCount;
  }, [rowCount]);

  const onDividerDrop = (row: DialogueBeatRow, e: React.DragEvent) => {
    const fnJson = e.dataTransfer.getData(FUNCTION_MIME);
    if (!fnJson) {
      return;
    }
    e.preventDefault();
    // Own the drop: the canvas-wide handler would otherwise anchor the splice
    // on the card's first beat and split the conversation after line 1.
    e.stopPropagation();
    setDividerHint(null);
    requestFunctionDrop(row.uid, fnJson, { x: e.clientX, y: e.clientY });
  };

  return (
    <div
      ref={rootRef}
      data-beat-uid={beatUid}
      data-dialogue-stack-last={data.lastBeatUid ?? beatUid}
      data-testid="mss-beat-card"
      className={`relative h-full w-full overflow-visible rounded-xl border p-2.5 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <SocketTargetHandle nodeId={id} />

      {/*
        Interior body: keeps rounded-corner clipping for content while the
        SHELL stays overflow-visible, so perimeter controls (right + circle,
        next-line pill) and sockets can protrude without being sliced off.
      */}
      <div className="overflow-hidden rounded-[inherit]">
        {rows.map((row, index) => (
        <React.Fragment key={row.uid}>
          {index > 0 && (
            <div
              data-testid="mss-dialogue-divider"
              aria-hidden={dividerHint === null ? "true" : undefined}
              title="Drop a GAME FUNCTIONS pill here to splice a call between these lines"
              onDragOver={(e) => {
                if (!Array.from(e.dataTransfer.types).includes(FUNCTION_MIME)) {
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "copy";
                setDividerHint(row.uid);
              }}
              onDragLeave={() => setDividerHint(null)}
              onDrop={(e) => onDividerDrop(row, e)}
              className="my-1 flex items-center"
              style={{ height: 10 }}
            >
              <span
                className="block w-full border-t border-dashed"
                style={{
                  borderColor:
                    dividerHint === row.uid
                      ? "var(--mss-cta)"
                      : "var(--mss-border)",
                  opacity: dividerHint === row.uid ? 1 : 0.8,
                }}
              />
              {dividerHint === row.uid && (
                <span className="ml-1 text-[8px] font-bold" style={{ color: "var(--mss-cta)" }}>
                  ƒ drop
                </span>
              )}
            </div>
          )}
          <DialogueRow
            row={row}
            showRemove={true}
            tagDraftValue={tagDraft?.uid === row.uid ? tagDraft.value : null}
            onStartTag={() => setTagDraft({ uid: row.uid, value: "" })}
            onTagChange={(value) => setTagDraft({ uid: row.uid, value })}
            onCommitTag={(raw) => {
              const clean = raw.trim().replace(/^#+/, "").replace(/\]$/, "");
              setTagDraft(null);
              if (clean.length === 0) {
                return;
              }
              const colon = clean.indexOf(":");
              if (colon >= 0) {
                mutations.addBeatTag(
                  row.uid,
                  clean.slice(0, colon).trim(),
                  clean.slice(colon + 1).trim()
                );
              } else {
                mutations.addBeatTag(row.uid, clean, "");
              }
            }}
            onCancelTag={() => setTagDraft(null)}
          />
        </React.Fragment>
      ))}

        {/* Invisible spacer: preserves card height while the pill is absolute. */}
        <div className="mt-0.5" style={{ height: 16 }} aria-hidden />
      </div>

      {/* Bottom `+`: appends a real dialogue_line beat after the last row,
          straddling the card's bottom border — fully outside the clipped shell. */}
      <button
        type="button"
        aria-label="Append dialogue line"
        title="Append another line to this block"
        data-testid="mss-dialogue-extend"
        onClick={(e) => {
          e.stopPropagation();
          mutations.appendDialogueLine(anchorUid);
        }}
        className="nodrag nopan absolute -bottom-3.5 left-1/2 z-20 flex h-5 min-w-[56px] -translate-x-1/2 items-center justify-center rounded-full border px-2 text-[10px] font-bold leading-none shadow-sm"
        style={{
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink-muted)",
          background: "var(--mss-card-bg)",
        }}
      >
        ＋ next line
      </button>

      <button
        type="button"
        aria-label="Quick Insert Next Beat"
        title="Quick Insert Next Beat"
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((prev) => !prev);
        }}
        className="nodrag nopan absolute -right-3.5 top-2.5 z-20 flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shadow-sm"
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
                mutations.quickInsert(anchorUid, kind);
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
