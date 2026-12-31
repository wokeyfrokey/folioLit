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
import {
  Position,
  useUpdateNodeInternals,
  type NodeProps,
} from "@xyflow/react";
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
import { useFunctionDragActive } from "../function-dock/function-drag-broadcast";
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
import { parseLineTag, rawToTagParts } from "@core/line-tags";
import { LineTagPopover } from "../../tags/LineTagPopover";
import { tagPillStyle, tagPrefixBadgeStyle } from "../../tags/tag-colors";
import { hasBBCode, stripBBCode } from "@drivers/dialects/godot-nathan-hoad/bbcode-utils";
import { ChevronDown, Code2, Eye, EyeOff } from "lucide-react";
import { BBCodePreview, RichTextPreviewPopover } from "./RichTextPreviewPopover";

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

/** Neutral styling for the small gutter buttons under the sparkles trigger. */
const BUTTON_GUTTER: React.CSSProperties = {
  borderColor: "var(--mss-border)",
  color: "var(--mss-ink-muted)",
  background: "transparent",
};

/**
 * On-card BBCode view cycle (Eye gutter button): raw tags → live rendered
 * preview → stripped plain text → raw. Rendered/stripped are strictly
 * READ-ONLY projections of the raw string — their text never feeds the commit
 * path, so the `.dialogue` script is structurally untouchable while previewing.
 */
type CardBBCodeView = "raw" | "rendered" | "stripped";
const VIEW_CYCLE: Record<CardBBCodeView, CardBBCodeView> = {
  raw: "rendered",
  rendered: "stripped",
  stripped: "raw",
};
const VIEW_HINT: Record<CardBBCodeView, string> = {
  raw: "Showing raw BBCode — click for live preview",
  rendered: "Showing live BBCode preview — click for plain text",
  stripped: "Hiding BBCode tags — click for raw BBCode",
};

/** One stacked line of a grouped card: fully editable, individually removable. */
const DialogueRow = React.memo(function DialogueRow({
  nodeId,
  row,
  showRemove,
  onOpenTagPopover,
  onSplitFocus,
}: {
  nodeId: string;
  row: DialogueBeatRow;
  showRemove: boolean;
  onOpenTagPopover: (
    mode: "add" | "edit",
    anchorRect: DOMRect,
    initialRaw?: string
  ) => void;
  /** Hands the freshly created half-line's uid up for caret autofocus. */
  onSplitFocus: (newBeatUid: string) => void;
}) {
  const {
    mutations,
    castOptions,
    registerCharacter,
    knownExpressions,
    lineTagsDoc,
    detachNode,
    focusNodeForKeyboard,
  } = useWhiteboardActions();
  const listSalt = row.uid.replace(/[^a-zA-Z0-9]/g, "");

  const speaker = useCommitOnLeave(row.speaker, (next) =>
    mutations.editDialogue(row.uid, { speaker: next.trim() })
  );
  // Speaker combobox: cast registry first, "In this script" one-offs second,
  // and an in-place "+ New character" that registers straight into the
  // workspace cast. Free-typing the InlineField above always still works.
  const [speakerMenu, setSpeakerMenu] = useState(false);
  const [castAdding, setCastAdding] = useState(false);
  const [castNewName, setCastNewName] = useState("");
  const pickSpeaker = (name: string) => {
    mutations.editDialogue(row.uid, { speaker: name });
    // Drop any half-typed local draft so the committed name shows through,
    // then let the AST echo adopt into the field (useCommitOnLeave sync).
    speaker.cancel();
    setSpeakerMenu(false);
    setCastAdding(false);
    setCastNewName("");
  };
  const commitNewCharacter = () => {
    const created = registerCharacter(castNewName);
    if (created) pickSpeaker(created.name);
  };
  const castOptionsHere = castOptions.filter((o) => o.fromRegistry);
  const scriptOptionsHere = castOptions.filter((o) => !o.fromRegistry);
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

  // BBCode view cycle: raw textarea → live rendered preview → stripped plain
  // text → raw. Both previews are read-only; stripBBCode/segments NEVER enter
  // `body`/the commit path — the raw BBCode stays the single source of truth —
  // so any click/focus/keypress on a preview flips straight back to the raw,
  // focused textarea. Non-raw views also require tags to still be present.
  const [cardView, setCardView] = useState<CardBBCodeView>("raw");
  const proseWrapRef = useRef<HTMLDivElement | null>(null);
  const activeView: CardBBCodeView = hasBBCode(body.value) ? cardView : "raw";
  const revealProse = useCallback(() => {
    setCardView("raw");
    // Focus the textarea once it remounts on the next frame.
    requestAnimationFrame(() => {
      const ta = proseWrapRef.current?.querySelector("textarea");
      ta?.focus();
      ta?.setSelectionRange(0, 0);
    });
  }, []);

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

  return (
    <div data-testid="mss-dialogue-row" data-beat-uid={row.uid}>
      <div className="mb-1 flex items-center gap-1">
        <div className="relative z-40 shrink-0">
          <div className="flex items-center">
            <InlineField
              field={speaker}
              ariaLabel="Speaker (empty for narration)"
              placeholder="Narrator"
              testId="mss-inline-speaker"
              className="w-[84px] font-semibold"
            />
            <m.button
              type="button"
              aria-label="Pick speaker from cast"
              aria-expanded={speakerMenu}
              title="Pick a speaker from the cast"
              data-testid="mss-speaker-pick"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setCastAdding(false);
                setSpeakerMenu((v) => !v);
              }}
              whileTap={TAP_DETENT}
              className="mss-speaker-trigger -mr-0.5 flex h-[26px] shrink-0 items-center justify-center rounded-md"
            >
              <ChevronDown size={14} strokeWidth={2.25} aria-hidden />
            </m.button>
          </div>
          <AnimatePresence>
            {speakerMenu && (
              <>
                {/* Transparent dismissal layer: click anywhere outside the
                    speaker control closes (the wrapper stacks above it). */}
                <div
                  className="fixed inset-0 z-30"
                  data-testid="mss-speaker-dismiss"
                  onMouseDown={() => setSpeakerMenu(false)}
                />
                <m.div
                  initial={{ opacity: 0, y: -4, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={SPRING_GENTLE}
                  role="menu"
                  aria-label="Speaker cast"
                  data-testid="mss-speaker-menu"
                  onMouseDown={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full z-40 mt-1 max-h-56 w-44 overflow-y-auto rounded-lg border p-1 shadow-lg"
                  style={{
                    borderColor: "var(--mss-border)",
                    background: "var(--mss-card-bg)",
                    color: "var(--mss-ink)",
                  }}
                >
                  {castOptionsHere.map((o) => (
                    <button
                      key={o.name}
                      type="button"
                      role="menuitem"
                      data-testid="mss-speaker-option"
                      onClick={() => pickSpeaker(o.name)}
                      className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs hover:bg-[color-mix(in_srgb,var(--mss-accent)_12%,transparent)]"
                    >
                      {o.color && (
                        <span
                          aria-hidden
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: o.color }}
                        />
                      )}
                      <span className="truncate">{o.name}</span>
                    </button>
                  ))}
                  {scriptOptionsHere.length > 0 && (
                    <>
                      <div
                        className="mt-1 px-2 pb-0.5 pt-1.5 text-[9px] font-bold uppercase tracking-wide"
                        style={{ color: "var(--mss-ink-muted)" }}
                      >
                        In this script
                      </div>
                      {scriptOptionsHere.map((o) => (
                        <button
                          key={o.name}
                          type="button"
                          role="menuitem"
                          data-testid="mss-speaker-option"
                          onClick={() => pickSpeaker(o.name)}
                          className="block w-full truncate rounded px-2 py-1 text-left text-xs opacity-80 hover:bg-[color-mix(in_srgb,var(--mss-accent)_12%,transparent)] hover:opacity-100"
                        >
                          {o.name}
                        </button>
                      ))}
                    </>
                  )}
                  <div
                    className="mt-1 border-t pt-1"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    {castAdding ? (
                      <div className="flex items-center gap-1 px-1 py-0.5">
                        <input
                          type="text"
                          autoFocus
                          spellCheck={false}
                          aria-label="New character name"
                          data-testid="mss-speaker-new-name"
                          placeholder="Character name"
                          value={castNewName}
                          onChange={(e) => setCastNewName(e.target.value)}
                          onKeyDown={(e) => {
                            isolateKey(e);
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitNewCharacter();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setCastAdding(false);
                            }
                          }}
                          className={`${EDIT_CLASS} min-w-0 flex-1 rounded border bg-transparent px-1.5 py-1 text-xs outline-none`}
                          style={{ borderColor: "var(--mss-border)" }}
                        />
                        <button
                          type="button"
                          aria-label="Register new character"
                          data-testid="mss-speaker-new-confirm"
                          disabled={castNewName.trim() === ""}
                          onClick={commitNewCharacter}
                          className="rounded px-1.5 py-1 text-[10px] font-bold disabled:opacity-40"
                          style={{ color: "var(--mss-accent)" }}
                        >
                          Add
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="mss-speaker-add-new"
                        onClick={() => setCastAdding(true)}
                        className="block w-full rounded px-2 py-1 text-left text-xs font-semibold"
                        style={{ color: "var(--mss-accent)" }}
                      >
                        + Add new character…
                      </button>
                    )}
                  </div>
                </m.div>
              </>
            )}
          </AnimatePresence>
        </div>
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
        <div className="flex shrink-0 flex-col items-stretch gap-2 md:gap-0.5 [@media(pointer:coarse)]:gap-2">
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
          {hasBBCode(body.value) && (
            <m.button
              type="button"
              aria-label={VIEW_HINT[activeView]}
              title={VIEW_HINT[activeView]}
              aria-pressed={activeView !== "raw"}
              data-view={activeView}
              data-testid="mss-bbcode-eye"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={() => setCardView(VIEW_CYCLE[activeView])}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="flex items-center justify-center rounded border px-1 py-0.5"
              style={
                activeView === "rendered"
                  ? {
                      borderColor: "var(--mss-cta)",
                      background: "var(--accent-soft)",
                      color: "var(--mss-cta)",
                    }
                  : activeView === "stripped"
                    ? {
                        borderColor: "var(--mss-border)",
                        background:
                          "color-mix(in srgb, var(--mss-ink-muted) 14%, transparent)",
                        color: "var(--mss-ink-muted)",
                      }
                    : BUTTON_GUTTER
              }
            >
              {activeView === "raw" ? (
                <Code2 size={12} />
              ) : activeView === "rendered" ? (
                <Eye size={12} />
              ) : (
                <EyeOff size={12} />
              )}
            </m.button>
          )}
        </div>
        <div
          className="min-w-0 flex-1"
          ref={proseWrapRef}
          onFocusCapture={(e) => {
            if ((e.target as HTMLElement | null)?.tagName === "TEXTAREA") {
              focusNodeForKeyboard(nodeId);
            }
          }}
        >
          {activeView === "stripped" ? (
            // Read-only clean view. Click or keyboard focus reveals the raw
            // textarea (auto-focused) — nothing here can edit or commit text,
            // so the BBCode in the script is structurally untouchable.
            <div
              role="button"
              tabIndex={0}
              aria-label="Dialogue prose with BBCode hidden — click or press Enter to edit and reveal tags"
              data-testid="mss-bbcode-hidden-prose"
              title="Click to edit (tags reappear)"
              onClick={revealProse}
              onFocus={revealProse}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  revealProse();
                }
              }}
              className="mss-inline-prose block w-full cursor-text whitespace-pre-wrap break-words rounded border bg-transparent px-1.5 py-1 text-xs leading-5 outline-none focus:border-current"
              style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
            >
              {stripBBCode(body.value)}
            </div>
          ) : activeView === "rendered" ? (
            // Read-only LIVE preview: the exact segment renderer + bbcode CSS
            // keyframes the popover uses, inline on the card. Same click /
            // Enter guard back to the raw textarea; nothing editable here.
            <div
              role="button"
              tabIndex={0}
              aria-label="Rendered BBCode preview — click or press Enter to edit the raw text"
              data-testid="mss-bbcode-rendered-prose"
              title="Read-only preview — click to edit"
              onClick={revealProse}
              onFocus={revealProse}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  revealProse();
                }
              }}
              className="block w-full cursor-text overflow-hidden rounded border bg-transparent px-1.5 py-1 outline-none focus:border-current"
              style={{ borderColor: "var(--mss-border)" }}
            >
              <BBCodePreview text={body.value} textClass="text-xs" />
            </div>
          ) : (
            <InlineProse
              field={body}
              rows={rows}
              ariaLabel="Dialogue prose"
              testId="mss-inline-prose"
              placeholder="What is said…"
              onSelectionChange={(start, end) => setCaret({ start, end })}
              onShiftEnter={(start, end) => runSplit(start, end)}
            />
          )}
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

        {(() => {
          const typeByKey = new Map(lineTagsDoc.types.map((t) => [t.key, t]));
          return row.tags.map((tag) => {
            const parsed = parseLineTag(tag);
            const typeObj =
              parsed.typeKey !== null ? typeByKey.get(parsed.typeKey) ?? null : null;
            const unregistered = parsed.typeKey !== null && !typeObj;
            return (
              <span
                key={tag}
                data-testid="mss-tag-pill"
                data-tag-raw={tag}
                data-tag-type={parsed.typeKey ?? "plain"}
                className="mss-pill nodrag nopan group inline-flex items-center overflow-hidden border text-[9px] font-medium"
                style={tagPillStyle(typeObj, {
                  unregistered,
                  plain: parsed.typeKey === null,
                })}
              >
                <button
                  type="button"
                  data-testid="mss-tag-pill-edit"
                  aria-label={`Edit tag ${tag}`}
                  title={
                    unregistered
                      ? `Unregistered tag type "${parsed.typeKey}:" — click to edit or register`
                      : `Click to edit [#${tag}]`
                  }
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTagPopover(
                      "edit",
                      e.currentTarget.getBoundingClientRect(),
                      tag
                    );
                  }}
                  className="inline-flex items-center hover:opacity-85"
                >
                  {parsed.typeKey !== null ? (
                    <>
                      <span
                        className="px-1 py-0.5 font-mono font-semibold"
                        style={tagPrefixBadgeStyle(typeObj, { unregistered })}
                      >
                        {parsed.typeKey}:
                      </span>
                      <span className="px-1 py-0.5">{parsed.value}</span>
                    </>
                  ) : (
                    <span className="px-1.5 py-0.5">#{parsed.value}</span>
                  )}
                </button>
                <m.button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const parts = rawToTagParts(tag);
                    mutations.removeBeatTag(row.uid, parts.key, parts.value);
                  }}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="pr-1 opacity-45 hover:opacity-100"
                  style={{ color: "var(--mss-danger, #E11D48)" }}
                >
                  ×
                </m.button>
              </span>
            );
          });
        })()}

        <m.button
          type="button"
          data-testid="mss-add-tag-btn"
          aria-label="Add tag"
          title="Add a structured or plain tag"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenTagPopover("add", e.currentTarget.getBoundingClientRect());
          }}
          whileHover={HOVER_LIFT}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill nodrag nopan border px-1.5 py-0.5 text-[9px] font-semibold"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
        >
          + Tag
        </m.button>
      </div>
    </div>
  );
});

export const DialogueLineNode = React.memo(function DialogueLineNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const {
    mutations,
    lineTagsDoc,
    tagInventory,
    registerTagType,
    openTagsManager,
    requestFunctionDrop,
    openQuickCreate,
    splitCardAtRow,
    armedFunction,
    insertArmedFunction,
  } = useWhiteboardActions();
  const [tagPopover, setTagPopover] = useState<{
    uid: string;
    mode: "add" | "edit";
    anchorRect: DOMRect;
    initialRaw?: string;
  } | null>(null);
  const [dividerHint, setDividerHint] = useState<string | null>(null);
  // While a ƒ pill is mid-drag, every divider grows an invisible ±12px
  // magnetic band so the gap between two lines is hard to miss.
  const fnDrag = useFunctionDragActive();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const updateNodeInternals = useUpdateNodeInternals();

  const beatUid = data.beatUid ?? id;
  const rows: readonly DialogueBeatRow[] =
    data.beats ?? [rowFromLegacyData(data)];
  // Everything that hangs OFF the card anchors at the LAST stacked row, so a
  // quick-insert or bottom-append joins the end of the conversation instead
  // of splitting the block after line 1.
  const anchorUid = data.lastBeatUid ?? beatUid;

  const rowCount = rows.length;
  // The card renders at its natural content height (never a fixed estimated
  // pixel height), so handles must be re-measured whenever the row count or
  // actual DOM height changes (wrapped prose, tag wraps, divider reflow).
  useEffect(() => {
    const el = rootRef.current;
    if (!el) {
      return;
    }
    let lastHeight = -1;
    const sync = () => {
      const next = Math.round(el.getBoundingClientRect().height);
      if (next === lastHeight) {
        return;
      }
      lastHeight = next;
      updateNodeInternals(id);
    };
    sync();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id, updateNodeInternals]);
  useEffect(() => {
    updateNodeInternals(id);
    if (typeof window === "undefined") {
      return;
    }
    const raf = window.requestAnimationFrame(() => updateNodeInternals(id));
    return () => window.cancelAnimationFrame(raf);
  }, [id, rowCount, updateNodeInternals]);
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
      className={`relative h-auto w-full overflow-visible rounded-xl border p-2.5 shadow-sm ${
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
                  onDragLeave={(e) => {
                    // Crossing into a child (the hint pill, the expanded
                    // hitbox) must not flicker the armed band off.
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      return;
                    }
                    setDividerHint(null);
                  }}
                  onDrop={(e) => onDividerDrop(rows[index - 1]!.uid, e)}
                  animate={{ height: dividerHint === row.uid || armedFunction ? 26 : 16 }}
                  transition={SPRING_GENTLE}
                  className={`group/div relative my-1 flex items-center rounded ${
                    dividerHint === row.uid ? "mss-divider-breathing" : ""
                  }`}
                >
                  {/* Invisible magnetic band, only live during pill drags. */}
                  {fnDrag && (
                    <span
                      aria-hidden
                      data-testid="mss-divider-hitbox"
                      className="absolute -inset-y-3 left-0 right-0"
                    />
                  )}
                  <span
                    className="block w-full border-t border-dashed"
                    style={{
                      borderColor:
                        dividerHint === row.uid || armedFunction
                          ? "var(--mss-cta)"
                          : "var(--mss-border)",
                      opacity: dividerHint === row.uid || armedFunction ? 1 : 0.8,
                    }}
                  />
                  {dividerHint === row.uid ? (
                    <span className="ml-1 text-[8px] font-bold" style={{ color: "var(--mss-cta)" }}>
                      ƒ drop
                    </span>
                  ) : armedFunction ? (
                    <m.button
                      type="button"
                      aria-label={`Insert ${armedFunction.name} between these lines`}
                      title={`Tap to insert ${armedFunction.singleton}.${armedFunction.name}() here`}
                      data-testid="mss-divider-insert-fn"
                      onClick={(e) => {
                        e.stopPropagation();
                        insertArmedFunction(rows[index - 1]!.uid, "after", {
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                      whileTap={TAP_DETENT}
                      transition={SPRING_TACTILE}
                      className="nodrag nopan mss-pill absolute left-1/2 -translate-x-1/2 border px-2.5 py-0.5 text-[10px] font-bold leading-4 shadow-md"
                      style={{
                        borderColor: "var(--mss-card-bg)",
                        background: "var(--mss-cta)",
                        color: "var(--mss-cta-ink)",
                      }}
                    >
                      + ƒ {armedFunction.name}
                    </m.button>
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
                nodeId={id}
                row={row}
                showRemove={true}
                onSplitFocus={handleSplitFocus}
                onOpenTagPopover={(mode, anchorRect, initialRaw) =>
                  setTagPopover({ uid: row.uid, mode, anchorRect, initialRaw })
                }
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

      {(() => {
        if (!tagPopover) return null;
        const activeTagRow = rows.find((r) => r.uid === tagPopover.uid);
        if (!activeTagRow) return null;
        return (
          <LineTagPopover
            key={`${tagPopover.uid}:${tagPopover.mode}:${tagPopover.initialRaw ?? ""}`}
            mode={tagPopover.mode}
            anchorRect={tagPopover.anchorRect}
            initialRaw={tagPopover.initialRaw}
            existingTags={[
              ...(activeTagRow.expression ? [activeTagRow.expression] : []),
              ...activeTagRow.tags,
            ]}
            lineTagsDoc={lineTagsDoc}
            inventory={tagInventory}
            onRegisterType={registerTagType}
            onSubmit={(next) => {
              if (tagPopover.mode === "edit" && tagPopover.initialRaw) {
                const oldParts = rawToTagParts(tagPopover.initialRaw);
                mutations.updateBeatTag(
                  tagPopover.uid,
                  oldParts.key,
                  oldParts.value,
                  next.key,
                  next.value
                );
              } else {
                mutations.addBeatTag(tagPopover.uid, next.key, next.value);
              }
              setTagPopover(null);
            }}
            onOpenManager={openTagsManager}
            onClose={() => setTagPopover(null)}
          />
        );
      })()}
    </div>
  );
});
