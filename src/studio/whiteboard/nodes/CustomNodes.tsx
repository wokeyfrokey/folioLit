import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  /** `+ Elif` / `+ Else` on a condition card. */
  onAddBranchOfType?: (
    conditionUid: string,
    keyword: "elif" | "else"
  ) => void;
  /** Removes one branch (and its body) from a condition gate. */
  onRemoveBranch?: (conditionUid: string, branchIndex: number) => void;
  /** Live edit of a branch's GDScript condition expression. */
  onEditBranchCondition?: (
    conditionUid: string,
    branchIndex: number,
    expr: string
  ) => void;
  /** Reflected `StoryState` members/flags offered as autocomplete hints. */
  conditionHints?: readonly string[];
  /** Re-opens the typed parameter configurator for an existing `do` line. */
  onConfigureFunction?: (nodeId: string) => void;

  /* ---------------------------- inline block editing --------------------- */

  /** Speaker + prose of a dialogue/narration card, committed on blur. */
  onEditDialogue?: (
    beatUid: string,
    patch: { speaker?: string; text?: string }
  ) => void;
  /** Writes the `[#Smirk]` expression tag of a dialogue card. */
  onEditExpression?: (beatUid: string, expression: string) => void;
  /** `+ Tag` on a dialogue card: appends `[#key]` or `[#key:value]`. */
  onAddTag?: (beatUid: string, key: string, value: string) => void;
  onRemoveTag?: (beatUid: string, tagKey: string) => void;
  /** Renames one `- option` row of a choice hub. */
  onEditOptionText?: (hubUid: string, optionUid: string, text: string) => void;
  /** Retargets a `=> section` portal card. */
  onEditPortalTarget?: (beatUid: string, targetRaw: string) => void;
  /** Edits a `# comment` card. */
  onEditComment?: (beatUid: string, text: string) => void;
  /** Edits a `ƒ do(...)` card's call expression directly. */
  onEditFunctionExpr?: (beatUid: string, expr: string) => void;
  /** Existing `Name:` speakers to offer as datalist suggestions. */
  knownSpeakers?: readonly string[];
  /** Portrait expressions for the current speaker. */
  knownExpressions?: readonly string[];
  /** TOC focus flashes the target card for a moment. */
  isHighlighted?: boolean;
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

/**
 * Keys typed inside a card belong to the card, never to the canvas: React Flow's
 * delete/pan shortcuts and the studio's `V` / `H` / `Ctrl+Shift+L` bindings all
 * listen on the window, so every editor isolates its events.
 */
const EDIT_CLASS = "nodrag nopan nowheel";

function isolateKey(e: React.KeyboardEvent): void {
  e.stopPropagation();
}

/**
 * A field whose value lives in local state and reaches the AST only when the
 * writer leaves it (blur) or presses an explicit accept key, so keystrokes never
 * re-parse the whole file mid-word.
 */
function useCommitOnLeave(initial: string, commit: (value: string) => void) {
  const [value, setValue] = useState(initial);
  const dirty = useRef(false);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // A committed edit comes back down as new node data; adopt it unless the writer
  // is mid-edit, so external changes (Script Sheet, undo, publish) stay in sync.
  useEffect(() => {
    if (!dirty.current) {
      setValue(initial);
    }
  }, [initial]);

  const flush = () => {
    if (!dirty.current) {
      return;
    }
    dirty.current = false;
    if (value !== initial) {
      commitRef.current(value);
    }
  };

  return {
    value,
    setValue: (next: string) => {
      dirty.current = true;
      setValue(next);
    },
    flush,
    cancel: () => {
      dirty.current = false;
      setValue(initial);
    },
  };
}

/** Borderless inline text field that reads as part of the card. */
function InlineField({
  field,
  ariaLabel,
  placeholder,
  testId,
  listId,
  className,
  style,
}: {
  field: ReturnType<typeof useCommitOnLeave>;
  ariaLabel: string;
  placeholder?: string;
  testId: string;
  listId?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { value, setValue, flush, cancel } = field;
  return (
    <input
      type="text"
      value={value}
      list={listId}
      spellCheck={false}
      aria-label={ariaLabel}
      data-testid={testId}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={flush}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        isolateKey(e);
        if (e.key === "Enter") {
          e.preventDefault();
          flush();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={`${EDIT_CLASS} min-w-0 rounded border bg-transparent px-1 py-0.5 text-xs outline-none focus:border-current ${className ?? ""}`}
      style={{ borderColor: "transparent", ...style }}
    />
  );
}

/** Prose area: grows line by line, commits on blur / Enter / Ctrl|Cmd+Enter. */
function InlineProse({
  field,
  rows,
  ariaLabel,
  testId,
  placeholder,
}: {
  field: ReturnType<typeof useCommitOnLeave>;
  rows: number;
  ariaLabel: string;
  testId: string;
  placeholder?: string;
}) {
  const { value, setValue, flush, cancel } = field;
  const ref = useRef<HTMLTextAreaElement | null>(null);

  // Auto-grow: match the content, but never outgrow the box the layout reserved.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, rows * 20 + 8)}px`;
  }, [value, rows]);

  return (
    <textarea
      ref={ref}
      rows={rows}
      value={value}
      aria-label={ariaLabel}
      data-testid={testId}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={flush}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        isolateKey(e);
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          flush();
          (e.target as HTMLTextAreaElement).blur();
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          flush();
          (e.target as HTMLTextAreaElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      className={`${EDIT_CLASS} mss-inline-prose block w-full resize-none overflow-auto rounded border bg-transparent px-1.5 py-1 text-xs leading-5 outline-none focus:border-current`}
      style={{ borderColor: "var(--mss-border)" }}
    />
  );
}

/**
 * Click-to-edit pill: the tag stays readable text (`#Smirk`) until the writer
 * picks it, so a card full of expression pills still scans like prose instead of
 * a wall of form fields.
 */
function PillEditor({
  field,
  ariaLabel,
  placeholder,
  testId,
  listId,
  suggestions,
}: {
  field: ReturnType<typeof useCommitOnLeave>;
  ariaLabel: string;
  placeholder: string;
  testId: string;
  listId: string;
  suggestions: readonly string[];
}) {
  const [editing, setEditing] = useState(false);
  const { value, setValue, flush, cancel } = field;

  const pillStyle: React.CSSProperties = {
    borderColor: "var(--mss-border)",
    background: "var(--mss-pill-choice-bg)",
    color: "var(--mss-pill-choice-ink)",
  };

  if (!editing) {
    return (
      <button
        type="button"
        data-testid={testId}
        aria-label={`${ariaLabel}: ${value.length > 0 ? value : "none"}`}
        title={`${ariaLabel} — click to edit`}
        onClick={(e) => {
          e.stopPropagation();
          setEditing(true);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        className={`${EDIT_CLASS} inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[9px] font-medium`}
        style={pillStyle}
      >
        #{value.length > 0 ? value : placeholder}
      </button>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-[9px] font-medium"
      style={pillStyle}
    >
      #
      <input
        type="text"
        autoFocus
        value={value}
        list={listId}
        spellCheck={false}
        aria-label={ariaLabel}
        data-testid={testId}
        placeholder={placeholder}
        onChange={(e) => {
          e.stopPropagation();
          setValue(e.target.value);
        }}
        onBlur={() => {
          flush();
          setEditing(false);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          isolateKey(e);
          if (e.key === "Enter") {
            e.preventDefault();
            flush();
            setEditing(false);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancel();
            setEditing(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
        className={`${EDIT_CLASS} w-[56px] bg-transparent px-0.5 outline-none`}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
    </span>
  );
}

export const TitleNode = React.memo(function TitleNode({
  id,
  data,
}: NodeProps<StudioNode>) {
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
  const [tagDraft, setTagDraft] = useState<string | null>(null);
  const beatUid = data.beatUid ?? id;
  const speakers = data.knownSpeakers ?? [];
  const expressions = data.knownExpressions ?? [];
  const continuation = data.continuationLines ?? [];
  const prose = [data.text ?? data.label, ...continuation].filter(Boolean).join("\n");
  const rows = Math.max(2, Math.min(1 + continuation.length, 4));

  const speaker = useCommitOnLeave(data.speaker ?? "", (next) =>
    data.onEditDialogue?.(beatUid, { speaker: next.trim() })
  );
  const expression = useCommitOnLeave(data.expression ?? "", (next) =>
    data.onEditExpression?.(beatUid, next)
  );
  const body = useCommitOnLeave(prose, (next) =>
    data.onEditDialogue?.(beatUid, { text: next })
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
      data.onAddTag?.(beatUid, clean.slice(0, colon).trim(), clean.slice(colon + 1).trim());
    } else {
      data.onAddTag?.(beatUid, clean, "");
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
                  data.onRemoveTag?.(beatUid, key);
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
                data.onQuickInsert?.(id, kind);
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

/** One `- option` row of a choice hub: label is editable, handle is fixed. */
const OptionRow = React.memo(function OptionRow({
  hubUid,
  option,
  data,
}: {
  hubUid: string;
  option: NonNullable<CanvasNodeData["options"]>[number];
  data: StudioNodeData;
}) {
  const field = useCommitOnLeave(option.text, (next) =>
    data.onEditOptionText?.(hubUid, option.optionUid, next)
  );
  return (
    <li
      className="relative rounded border px-2 py-1"
      style={OPTION_ROW_STYLE}
      data-testid={`mss-option-row-${option.handleId}`}
    >
      <span className="text-[10px] font-semibold opacity-60">-</span>
      <InlineField
        field={field}
        ariaLabel={`Edit choice option ${option.index + 1}`}
        placeholder="Player says…"
        testId="mss-inline-option"
        className="w-[calc(100%-16px)] font-medium"
      />
      {option.guardExpr && (
        <span className="ml-1 block text-[10px] opacity-70">[if {option.guardExpr}]</span>
      )}
      {option.tagSummary && (
        <span className="ml-1 text-[10px] opacity-70">{option.tagSummary}</span>
      )}
      {option.jumpTarget && (
        <span className="ml-1 text-[10px] font-semibold">⇒ {option.jumpTarget}</span>
      )}
      {!option.isWired && (
        <span className="block text-[9px] uppercase tracking-wide opacity-50">
          unwired · + or drag to fill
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
  );
});

export const ChoiceHubNode = React.memo(function ChoiceHubNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const rows = data.options ?? [];
  return (
    <div
      data-beat-uid={data.beatUid ?? id}
      data-testid="mss-choice-hub"
      className={`h-full w-full overflow-hidden rounded-xl border p-3 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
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
          <OptionRow
            key={option.handleId}
            hubUid={data.beatUid ?? id}
            option={option}
            data={data}
          />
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
  const hints = data.conditionHints ?? [];
  const canRemove = rows.length > 1;
  const hintsId = `mss-condition-hints-${(data.beatUid ?? id).replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div
      data-beat-uid={data.beatUid ?? id}
      className={`h-full w-full overflow-hidden rounded-xl border p-3 shadow-sm ${
        data.isHighlighted ? "ring-2 ring-indigo-500" : ""
      }`}
      style={baseCardStyle}
      data-testid="mss-condition-gate"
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
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Add condition branch"
            title="Add another - elif branch (inserted before else)"
            onClick={(e) => {
              e.stopPropagation();
              data.onAddBranchOfType?.(id, "elif");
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
              data.onAddBranchOfType?.(id, "else");
            }}
            className="mss-pill min-h-[22px] rounded-full border px-2 text-[10px] font-bold"
            style={{ borderColor: "var(--mss-border)" }}
          >
            + Else
          </button>
        </span>
      </div>
      <ul className="space-y-1.5 text-xs">
        {rows.length === 0 && (
          <li className="rounded border px-2 py-1 font-mono opacity-60" style={OPTION_ROW_STYLE}>
            {data.conditionExpr || "if ..."}
          </li>
        )}
        {rows.map((branch) => {
          const editable = branch.keyword !== "else" && branch.keyword !== "random_weight";
          return (
            <li
              key={branch.handleId}
              className="relative space-y-1 rounded border px-2 py-1.5 font-mono text-[11px]"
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
                  <input
                    type="text"
                    list={hintsId}
                    value={branch.expr}
                    onChange={(e) => {
                      e.stopPropagation();
                      data.onEditBranchCondition?.(id, branch.index, e.target.value);
                    }}
                    onBlur={(e) => {
                      // Final value lands in the AST once, on leave.
                      data.onEditBranchCondition?.(id, branch.index, e.target.value);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onKeyDown={isolateKey}
                    spellCheck={false}
                    aria-label={`Edit ${branch.keyword} condition expression`}
                    placeholder='StoryState.get_flag("read_diary") == true'
                    className={`${EDIT_CLASS} mss-condition-input min-w-0 flex-1 rounded border bg-transparent px-1 py-0.5 text-[11px]`}
                    style={{ borderColor: "var(--mss-border)" }}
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
                      data.onRemoveBranch?.(id, branch.index);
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
              <Handle
                id={branch.handleId}
                type="source"
                position={Position.Right}
                style={{ top: "50%", right: -9 }}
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

export const FunctionNode = React.memo(function FunctionNode({
  id,
  data,
}: NodeProps<StudioNode>) {
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.functionExpr || data.label, (next) =>
    data.onEditFunctionExpr?.(beatUid, next.trim())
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
          data.onConfigureFunction?.(id);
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
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.targetRaw || data.label, (next) =>
    data.onEditPortalTarget?.(beatUid, next)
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
          data.onJumpPortal?.(data.targetRaw ?? data.label);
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
  const beatUid = data.beatUid ?? id;
  const field = useCommitOnLeave(data.label, (next) =>
    data.onEditComment?.(beatUid, next)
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
