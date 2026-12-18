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
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Position, type NodeProps } from "@xyflow/react";
import { AnimatePresence, m } from "motion/react";
import type { DialogueBeatRow } from "../canvas-graph";
import { TactileSocketHandle } from "../TactileSocketHandle";
import { dialogueProseRows } from "../canvas-graph";
import {
  HOVER_LIFT,
  ROW_TRANSITION,
  ROW_VARIANTS,
  SPRING_GENTLE,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../../ui/motion-tokens";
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
import { narrationReparseRisk } from "../../utils/narration-safety";
import { hasBBCode } from "@drivers/dialects/godot-nathan-hoad/bbcode-utils";
import { RichTextPreviewPopover } from "./RichTextPreviewPopover";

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
  onSplitFocus,
}: {
  row: DialogueBeatRow;
  showRemove: boolean;
  /** Non-null while THIS row owns the `+ Tag` draft input. */
  tagDraftValue: string | null;
  onStartTag: () => void;
  onTagChange: (value: string) => void;
  onCommitTag: (raw: string) => void;
  onCancelTag: () => void;
  /** Hands the freshly created half-line's uid up for caret autofocus. */
  onSplitFocus: (newBeatUid: string) => void;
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
  // Same estimator the layout uses to reserve this row's height: the textarea
  // shows every line (no scrollbar), and the card already reserved it.
  const rows = dialogueProseRows(prose);
  const body = useCommitOnLeave(prose, (next) =>
    mutations.editDialogue(row.uid, { text: next })
  );

  // Non-blocking #1.3 guard: warn only while this is a narration line (no
  // committed AND no in-progress speaker) whose first draft line starts with a
  // `Name:`-shaped token or `#` — i.e. text that would re-parse with a ghost
  // speaker. Once the writer sets a speaker the first colon is unambiguous.
  const narrationColonRisk =
    row.speaker.length === 0 &&
    speaker.value.trim().length === 0 &&
    narrationReparseRisk(body.value);

  // Live caret inside this row's prose textarea. The button keeps focus via
  // onMouseDown.preventDefault, so this range is still exact at click time —
  // but we ALSO track it on select/keyup/click/focus so mouse-placed carets
  // enable the split without needing another keystroke.
  const [caret, setCaret] = useState<{ start: number; end: number } | null>(
    null
  );
  const remaining =
    caret === null
      ? ""
      : body.value.slice(0, caret.start) + body.value.slice(caret.end);
  const splitUsable =
    caret !== null &&
    caret.start > 0 &&
    caret.start < remaining.length &&
    remaining.trimEnd().length > 0 &&
    remaining.slice(caret.start).trimStart().length > 0;

  // BBCode preview/toolbar popover: opens above the canvas, edits flow through
  // the same editDialogue mutation the textarea uses (live diff + undo included).
  const [bbcodeAnchor, setBbcodeAnchor] = useState<DOMRect | null>(null);
  const applyLineText = (next: string, selStart: number, selEnd: number) => {
    mutations.editDialogue(row.uid, { text: next });
    setCaret({ start: selStart, end: selEnd });
  };
  const openBBCode = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    // Commit any in-progress typing first so the popover previews AST text.
    body.flush();
    setBbcodeAnchor(e.currentTarget.getBoundingClientRect());
  };

  const runSplit = (start: number, end: number) => {
    body.flush();
    setCaret(null);
    // …then defer the split one macrotask: React commits the flushed file to
    // `liveFileRef` during the synchronous re-render at the end of this event,
    // so a type-then-Shift+Enter split operates on the fresh text, not the
    // pre-edit AST. (No-op flushes never push a snapshot either way.)
    window.setTimeout(() => {
      mutations.splitDialogueLine(
        row.uid,
        start,
        end > start ? end : undefined,
        onSplitFocus
      );
    }, 0);
  };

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
        <m.button
          type="button"
          aria-label="Split dialogue line at cursor"
          title={
            splitUsable
              ? "Split this line at the cursor (Shift+Enter)"
              : "Place cursor inside dialogue text to split line (Shift+Enter)"
          }
          data-testid="mss-row-split"
          disabled={!splitUsable}
          onMouseDown={(e) => {
            // Never steal focus/caret from the prose textarea.
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (caret && splitUsable) {
              runSplit(caret.start, caret.end);
            }
          }}
          whileHover={splitUsable ? HOVER_LIFT : undefined}
          whileTap={splitUsable ? TAP_DETENT : undefined}
          transition={SPRING_TACTILE}
          className="shrink-0 rounded-full border px-1.5 text-[10px] font-bold leading-4"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
            opacity: splitUsable ? 1 : 0.4,
          }}
        >
          ✂
        </m.button>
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
          <m.button
            type="button"
            aria-label="Remove dialogue line"
            title="Remove this line (and nothing else)"
            data-testid="mss-dialogue-row-remove"
            onClick={(e) => {
              e.stopPropagation();
              mutations.removeDialogueLine(row.uid);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            whileHover={HOVER_LIFT}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="shrink-0 rounded-full border px-1.5 text-[10px] font-bold leading-4"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-danger, #E11D48)",
            }}
          >
            −
          </m.button>
        )}
      </div>

      <div className="flex items-start gap-1">
        <m.button
          type="button"
          aria-label="Rich text & BBCode effects"
          title="Rich text & BBCode effects"
          data-testid="mss-bbcode-trigger"
          onMouseDown={(e) => {
            // Never steal the caret from the prose textarea.
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={openBBCode}
          whileHover={HOVER_LIFT}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mt-1 shrink-0 rounded border px-1 text-[10px] leading-4"
          style={{
            borderColor: "var(--mss-border)",
            color: hasBBCode(body.value) ? "var(--mss-cta)" : "var(--mss-ink-muted)",
            background: hasBBCode(body.value) ? "var(--accent-soft)" : "transparent",
            position: "relative",
          }}
        >
          ✦
          {hasBBCode(body.value) && (
            <span
              aria-hidden
              data-testid="mss-bbcode-active-dot"
              className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full"
              style={{ background: "var(--mss-cta)" }}
            />
          )}
        </m.button>
        <div className="min-w-0 flex-1">
          <InlineProse
            field={body}
            rows={rows}
            ariaLabel="Dialogue prose"
            testId="mss-inline-prose"
            placeholder="What is said…"
            onSelectionChange={(start, end) => setCaret({ start, end })}
            onShiftEnter={(start, end) => runSplit(start, end)}
          />
        </div>
      </div>
      {bbcodeAnchor && (
        <RichTextPreviewPopover
          text={body.value}
          selection={caret ?? { start: 0, end: 0 }}
          anchorRect={bbcodeAnchor}
          onApply={applyLineText}
          onClose={() => setBbcodeAnchor(null)}
        />
      )}
      {narrationColonRisk && (
        <div
          role="note"
          data-testid="mss-narration-colon-hint"
          className="mt-1 flex items-start gap-1 text-[10px] leading-tight"
          style={{ color: "var(--mss-warn, #B45309)" }}
        >
          <span aria-hidden>⚠</span>
          <span>
            Narration starting with <code>Name:</code> or <code>#</code> will
            re-read as a speaker or tag — add a speaker, or rephrase, to keep
            this line intact on reload.
          </span>
        </div>
      )}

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
              <m.button
                type="button"
                aria-label={`Remove tag ${key}`}
                onClick={(e) => {
                  e.stopPropagation();
                  mutations.removeBeatTag(row.uid, key);
                }}
                whileTap={TAP_DETENT}
                transition={SPRING_TACTILE}
                className="opacity-40 hover:opacity-100"
                style={{ color: "var(--mss-danger, #E11D48)" }}
              >
                ×
              </m.button>
            </span>
          );
        })}

        {tagDraftValue === null ? (
          <m.button
            type="button"
            aria-label="Add tag"
            title="Add a [#tag] or [#tag:value] tag"
            onClick={(e) => {
              e.stopPropagation();
              onStartTag();
            }}
            whileHover={HOVER_LIFT}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill border px-1.5 py-0.5 text-[9px] font-semibold"
            style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
          >
            + Tag
          </m.button>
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
  const { mutations, requestFunctionDrop, openQuickCreate, splitCardAtRow } =
    useWhiteboardActions();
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
  // After a cursor-split the SECOND half should be ready for immediate typing:
  // focus its textarea with the caret at offset 0 instead of the generic
  // "last row grew" focus the bottom `+` uses.
  const splitFocusRef = useRef<string | null>(null);
  const splitFocusAttempts = useRef(0);
  const [splitTick, setSplitTick] = useState(0);
  const handleSplitFocus = useCallback((newBeatUid: string) => {
    splitFocusRef.current = newBeatUid;
    splitFocusAttempts.current = 0;
    setSplitTick((t) => t + 1);
  }, []);
  useEffect(() => {
    const pendingUid = splitFocusRef.current;
    if (pendingUid) {
      const el = rootRef.current?.querySelector(
        `[data-beat-uid="${pendingUid}"] textarea`
      ) as HTMLTextAreaElement | null | undefined;
      if (el) {
        el.focus();
        el.setSelectionRange(0, 0);
        splitFocusRef.current = null;
        previousRows.current = rowCount;
        return;
      }
      // React Flow re-renders nodes one commit after the AST state lands:
      // stay pending (bounded) so the generic `+`-append focus can't steal
      // the caret from the freshly created half-row.
      splitFocusAttempts.current += 1;
      if (splitFocusAttempts.current < 8) {
        return;
      }
      splitFocusRef.current = null;
    }
    // A bottom `+` click grows the run by one row: put the caret straight in
    // the new line's prose area so the writer just types.
    if (rowCount > previousRows.current) {
      const areas = rootRef.current?.querySelectorAll("textarea");
      const last = areas?.[areas.length - 1] as HTMLTextAreaElement | undefined;
      last?.focus();
      last?.select();
    }
    previousRows.current = rowCount;
  }, [rowCount, splitTick]);

  const onDividerDrop = (anchorUid: string, e: React.DragEvent) => {
    const fnJson = e.dataTransfer.getData(FUNCTION_MIME);
    if (!fnJson) {
      return;
    }
    e.preventDefault();
    // Own the drop: the canvas-wide handler would otherwise anchor the splice
    // on the card's first beat and split the conversation after line 1. We splice
    // AFTER the row above the divider, so the call lands exactly between the two
    // dialogue lines the writer dropped it on and the card re-splits on the next
    // projection.
    e.stopPropagation();
    setDividerHint(null);
    requestFunctionDrop(anchorUid, fnJson, { x: e.clientX, y: e.clientY });
  };

  return (
    <div
      ref={rootRef}
      data-beat-uid={beatUid}
      data-dialogue-stack-last={data.lastBeatUid ?? beatUid}
      data-testid="mss-beat-card"
      className={`relative h-full w-full overflow-visible rounded-xl border p-2.5 shadow-sm ${
        data.isHighlighted ? "mss-arrival-ring ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
    >
      <SocketTargetHandle nodeId={id} />

      {/*
        Interior body: keeps rounded-corner clipping for content while the
        SHELL stays overflow-visible, so perimeter controls (right + circle,
        next-line pill) and sockets can protrude without being sliced off.
      */}
      <div className="overflow-hidden rounded-[inherit] px-1.5">
        <AnimatePresence initial={false}>
          {rows.map((row, index) => (
            <m.div
              key={row.uid}
              data-dialogue-row-wrapper={row.uid}
              variants={ROW_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={ROW_TRANSITION}
            >
              {index > 0 && (
                <m.div
                  data-testid="mss-dialogue-divider"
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
                  onDrop={(e) => onDividerDrop(rows[index - 1]!.uid, e)}
                  animate={{ height: dividerHint === row.uid ? 26 : 16 }}
                  transition={SPRING_GENTLE}
                  className={`group/div relative my-1 flex items-center rounded ${
                    dividerHint === row.uid ? "mss-divider-breathing" : ""
                  }`}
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
                  {dividerHint === row.uid ? (
                    <span className="ml-1 text-[8px] font-bold" style={{ color: "var(--mss-cta)" }}>
                      ƒ drop
                    </span>
                  ) : (
                    <m.button
                      type="button"
                      aria-label="Split card here"
                      title="Split card into two sequential dialogue cards here"
                      data-testid="mss-split-card-at-row"
                      onClick={(e) => {
                        e.stopPropagation();
                        splitCardAtRow(beatUid, index - 1, row.uid);
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                      whileTap={TAP_DETENT}
                      transition={SPRING_TACTILE}
                      className="nodrag nopan mss-pill absolute left-1/2 -translate-x-1/2 border px-2 py-0 text-[9px] font-semibold leading-4 opacity-75 shadow-sm transition-opacity hover:opacity-100 focus:opacity-100"
                      style={{
                        borderColor: "var(--mss-border)",
                        background: "var(--mss-card-bg)",
                        color: "var(--mss-ink-muted)",
                      }}
                    >
                      ✂ Split Card Here
                    </m.button>
                  )}
                </m.div>
              )}
              <DialogueRow
                row={row}
                showRemove={true}
                onSplitFocus={handleSplitFocus}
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
            </m.div>
          ))}
        </AnimatePresence>

        {/* Invisible spacer: preserves card height while the pill is absolute. */}
        <div className="mt-0.5" style={{ height: 16 }} aria-hidden />
      </div>

      {/* Bottom `+`: appends a real dialogue_line beat after the last row,
          straddling the card's bottom border — fully outside the clipped shell. */}
      <m.button
        type="button"
        aria-label="Append dialogue line"
        title="Append another line to this block"
        data-testid="mss-dialogue-extend"
        onClick={(e) => {
          e.stopPropagation();
          mutations.appendDialogueLine(anchorUid);
        }}
        whileHover={HOVER_LIFT}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="nodrag nopan absolute -bottom-3.5 left-1/2 z-20 flex h-5 min-w-[56px] -translate-x-1/2 items-center justify-center rounded-full border px-2 text-[10px] font-bold leading-none shadow-sm"
        style={{
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink-muted)",
          background: "var(--mss-card-bg)",
        }}
      >
        ＋ next line
      </m.button>

      <m.button
        type="button"
        aria-label="Quick Insert Next Beat"
        title="Quick Insert Next Beat"
        onClick={(e) => {
          e.stopPropagation();
          const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
          const lastSpeaker = rows[rows.length - 1]?.speaker || data.speaker || "Dialogue";
          openQuickCreate({
            kind: "after_beat",
            sourceUid: anchorUid,
            contextLabel: lastSpeaker,
            screenPosition: { x: rect.right + 8, y: rect.top },
            origin: "plus_button",
          });
        }}
        whileHover={HOVER_LIFT}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="nodrag nopan absolute -right-3.5 bottom-1 z-20 flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shadow-sm"
        style={{
          background: "var(--mss-cta)",
          color: "var(--mss-cta-ink)",
          borderColor: "var(--mss-card-bg)",
        }}
      >
        +
      </m.button>

      <TactileSocketHandle nodeId={id} type="source" position={Position.Right} />
    </div>
  );
});
