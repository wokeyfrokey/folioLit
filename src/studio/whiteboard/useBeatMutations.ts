/**
 * The whiteboard's only beat-mutation surface.
 *
 * `App.tsx` stays the sole owner of project state and hands this hook one
 * functional gatekeeper (`mutateActiveFile`) that never closes over a stale
 * project; every action below is a thin, memoized wrapper that turns a user
 * intent into one pure AST updater. The canvas, the node cards and the script
 * sheet all consume the *same* `BeatMutationActions` object, replacing the old
 * wall of per-handler props.
 */
import { useMemo } from "react";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedFunction } from "@core/ast/schema-contract";
import { parseCallExpression } from "@core/reflection/typed-params";
import {
  createMissingSection as createMissingSectionCore,
  deleteChoiceOptionSafely,
  deleteNodeSafely,
  mergeAdjacentDialogueCards,
  type DeleteTargetResult,
  type QuickCreateTarget,
  splitDialogueCardAtRow,
  splitDialogueLineAtCursor,
} from "@core/beat-mutations";
import {
  addBeatTag,
  appendChoiceOption,
  appendConditionBranch,
  disconnectConnection,
  editChoiceOptionText,
  editCommentText,
  editDialogueBeat,
  editPortalTarget,
  removeBeatTag,
  removeBeat,
  removeConditionBranch,
  rewireConnection,
  revertBeat as revertBeatMutation,
  setBeatExpression,
  updateBeatText,
  updateBranchCondition,
  updateFunctionCall,
  type SocketConnection,
} from "./beat-mutations";
import {
  createAppendedDialogueBeat,
  createFunctionCallBeat,
  createQuickInsertBeat,
  createQuickInsertBeatAtTarget,
  type QuickInsertKind,
} from "./beat-factories";

/** Slash commands the script sheet understands at the end of a section. */
export type SlashBeatCommand = "/line" | "/choice" | "/if" | "/effect" | "/jump";

const SLASH_TO_KIND: Record<SlashBeatCommand, QuickInsertKind> = {
  "/line": "dialogue_line",
  "/choice": "choice_hub",
  "/if": "condition",
  "/effect": "function_call",
  "/jump": "portal_jump",
};

export type FileUpdater = (file: ScriptFileAST) => ScriptFileAST;

/**
 * How a mutation should land in undo history. Inline-text streams pass a
 * `coalesceKey` (their target beat/option uid) so rapid keystrokes collapse
 * into ONE undo step; structural actions pass nothing and always snapshot.
 */
export interface MutationRecordOptions {
  coalesceKey?: string | null;
}

/** App's project gatekeeper, widened with an optional history hint. */
export type ActiveFileGatekeeper = (
  updater: FileUpdater,
  record?: MutationRecordOptions
) => void;

export interface BeatMutationActions {
  /* ------------------------------ inline editing ---------------------------- */

  /** Prose of a dialogue beat, straight from the script sheet. */
  updateLineText: (beatUid: string, newText: string) => void;
  /** Speaker and/or prose of a dialogue/narration card. */
  editDialogue: (
    beatUid: string,
    patch: { speaker?: string; text?: string }
  ) => void;
  /** Writes the `[#Smirk]` expression tag of a dialogue card. */
  editExpression: (beatUid: string, expression: string) => void;
  /** `+ Tag` on a dialogue card: appends `[#key]` or `[#key:value]`. */
  addBeatTag: (beatUid: string, key: string, value: string) => void;
  removeBeatTag: (beatUid: string, tagKey: string) => void;
  /** Renames one `- option` row of a choice hub. */
  editChoiceOption: (hubUid: string, optionUid: string, text: string) => void;
  /** Retargets a `=> section` portal card. */
  editPortalTarget: (beatUid: string, targetRaw: string) => void;
  /** Edits a `# comment` card. */
  editComment: (beatUid: string, text: string) => void;

  /* ----------------------------- structural edits -------------------------- */

  /** `+` quick-insert menu on a beat card. */
  quickInsert: (sourceNodeId: string, kind: QuickInsertKind) => void;
  /** Unified quick-create from `+` button or empty-space wire drop. */
  quickInsertAtTarget: (
    target: QuickCreateTarget,
    kind: QuickInsertKind,
    onCreated?: (beatUid: string) => void
  ) => void;
  /** `+` on a choice row: appends a numbered option with its own handle. */
  addChoiceOption: (hubNodeId: string) => void;
  /** `+` on a condition gate: appends an `elif` branch. */
  addConditionBranch: (conditionNodeId: string) => void;
  /** `+ Elif` / `+ Else` on a condition card. */
  addConditionBranchOfType: (
    conditionNodeId: string,
    keyword: "elif" | "else"
  ) => void;
  /** `×` on a branch row: drops the branch and its body. */
  removeConditionBranch: (
    conditionNodeId: string,
    branchIndex: number
  ) => void;
  /** Live edit of a branch's GDScript condition expression. */
  editConditionBranch: (
    conditionNodeId: string,
    branchIndex: number,
    expr: string
  ) => void;
  /** Splices a reflected function call before/after an anchor beat. */
  spliceFunction: (
    sourceNodeId: string,
    fn: ReflectedFunction,
    callExpression?: string,
    position?: "before" | "after"
  ) => void;
  /** Re-applies a configured call expression to an existing function beat. */
  replaceFunction: (beatUid: string, callExpression: string) => void;
  /** `/line`-style slash insert at the end of a script-sheet section. */
  insertSlashBeat: (sectionTitle: string, cmd: SlashBeatCommand) => void;
  /**
   * Bottom `+` on a dialogue card: appends a real `dialogue_line` beat after
   * the card's last row, inheriting its speaker. The run re-groups on the
   * next projection, so the row lands inside the same card, dashed apart.
   */
  appendDialogueLine: (lastBeatUid: string) => void;
  /**
   * Side `−` on a stacked dialogue row: deletes that one beat. Sibling rows,
   * their edits and the card's outgoing wires are untouched.
   */
  removeDialogueLine: (beatUid: string) => void;
  /**
   * Cursor-split: rewrites the beat at `cursorOffset` inside its prose and
   * inserts the second half as a new beat right after it (same speaker/tags).
   * `selectionEnd` past the cursor deletes the highlighted range first. One
   * atomic history snapshot: a single Ctrl+Z merges the halves back.
   */
  splitDialogueLine: (
    beatUid: string,
    cursorOffset: number,
    selectionEnd?: number,
    onCreated?: (newBeatUid: string) => void
  ) => void;
  /** Splits a multi-row dialogue card at a row boundary into two sequential cards. */
  splitDialogueCard: (anchorBeatUid: string, splitAfterRowIndex: number) => void;
  /** Merges two adjacent sequential dialogue cards in the same parent block into one. */
  mergeDialogueCards: (upperLastBeatUid: string, lowerFirstBeatUid: string) => void;
  /** Scope-aware deletion for beats, containers, portals, and non-start sections. */
  deleteNode: (
    targetUid: string,
    onFeedback?: (result: DeleteTargetResult) => void
  ) => void;
  /** Removes a single choice option from a ChoiceHub while preserving siblings. */
  removeChoiceOption: (hubUid: string, optionUidOrIndex: string | number) => void;
  /** Appends a new `~ <title>` section to resolve a dangling portal. */
  createMissingSection: (sectionTitle: string) => void;
  /** Clears a beat's dirty span so the committed file text wins again. */
  revertBeat: (beatUid: string) => void;

  /* ------------------------------ wire rewiring ------------------------------ */

  /**
   * Blender-style socket drop: re-points the single outgoing slot of the
   * connection's originator at the dropped-on target, replacing (never
   * duplicating) whatever jump lived there. Canvas ids are translated to
   * real beats (grouped dialogue → `lastBeatUid`) before this is called.
   */
  rewireConnection: (connection: SocketConnection) => void;
  /**
   * Removes ONLY the jump/terminal link of a wire's slot — inline option
   * target or trailing portal/`END` beat — never dialogue prose or `do`s.
   */
  disconnectConnection: (connection: SocketConnection) => void;
}

export function useBeatMutations(
  mutateActiveFile: ActiveFileGatekeeper,
  schema: ProjectSchema | null
): BeatMutationActions {
  return useMemo<BeatMutationActions>(
    () => ({
      updateLineText: (beatUid, newText) =>
        mutateActiveFile((file) => updateBeatText(file, beatUid, newText), {
          coalesceKey: `text:${beatUid}`,
        }),
      editDialogue: (beatUid, patch) =>
        mutateActiveFile((file) => editDialogueBeat(file, beatUid, patch), {
          coalesceKey: `text:${beatUid}`,
        }),
      editExpression: (beatUid, expression) =>
        mutateActiveFile(
          (file) => setBeatExpression(file, beatUid, expression),
          { coalesceKey: `expr:${beatUid}` }
        ),
      addBeatTag: (beatUid, key, value) =>
        mutateActiveFile((file) => addBeatTag(file, beatUid, key, value)),
      removeBeatTag: (beatUid, tagKey) =>
        mutateActiveFile((file) => removeBeatTag(file, beatUid, tagKey)),
      editChoiceOption: (hubUid, optionUid, text) =>
        mutateActiveFile(
          (file) => editChoiceOptionText(file, hubUid, optionUid, text),
          { coalesceKey: `text:${optionUid}` }
        ),
      editPortalTarget: (beatUid, targetRaw) =>
        mutateActiveFile((file) => editPortalTarget(file, beatUid, targetRaw), {
          coalesceKey: `text:${beatUid}`,
        }),
      editComment: (beatUid, text) =>
        mutateActiveFile((file) => editCommentText(file, beatUid, text), {
          coalesceKey: `text:${beatUid}`,
        }),

      quickInsert: (sourceNodeId, kind) =>
        mutateActiveFile((file) =>
          createQuickInsertBeat(file, sourceNodeId, kind, schema)
        ),
      quickInsertAtTarget: (target, kind, onCreated) => {
        let createdUid: string | null = null;
        mutateActiveFile((file) => {
          const result = createQuickInsertBeatAtTarget(
            file,
            target,
            kind,
            schema
          );
          createdUid = result.createdBeatUid;
          return result.file;
        });
        if (createdUid && onCreated) {
          onCreated(createdUid);
        }
      },
      addChoiceOption: (hubNodeId) =>
        mutateActiveFile((file) => appendChoiceOption(file, hubNodeId)),
      addConditionBranch: (conditionNodeId) =>
        mutateActiveFile((file) => appendConditionBranch(file, conditionNodeId)),
      addConditionBranchOfType: (conditionNodeId, keyword) =>
        mutateActiveFile((file) =>
          appendConditionBranch(file, conditionNodeId, keyword)
        ),
      removeConditionBranch: (conditionNodeId, branchIndex) =>
        mutateActiveFile((file) =>
          removeConditionBranch(file, conditionNodeId, branchIndex)
        ),
      editConditionBranch: (conditionNodeId, branchIndex, expr) =>
        mutateActiveFile(
          (file) =>
            updateBranchCondition(file, conditionNodeId, branchIndex, expr),
          { coalesceKey: `expr:${conditionNodeId}:${branchIndex}` }
        ),
      spliceFunction: (sourceNodeId, fn, callExpression, position) =>
        mutateActiveFile((file) =>
          createFunctionCallBeat(
            file,
            sourceNodeId,
            fn,
            callExpression,
            position ?? "after"
          )
        ),
      replaceFunction: (beatUid, callExpression) => {
        const parsed = parseCallExpression(callExpression);
        if (!parsed) return;
        const callee = parsed.owner ? `${parsed.owner}.${parsed.name}` : parsed.name;
        mutateActiveFile((file) =>
          updateFunctionCall(file, beatUid, callee, parsed.args)
        );
      },
      insertSlashBeat: (sectionTitle, cmd) => {
        const kind = SLASH_TO_KIND[cmd];
        mutateActiveFile((file) => {
          const section = file.sections.find((s) => s.title === sectionTitle);
          const lastBeat = section?.body[section.body.length - 1];
          if (!lastBeat) return file;
          return createQuickInsertBeat(file, lastBeat.uid, kind, schema);
        });
      },
      appendDialogueLine: (lastBeatUid) =>
        mutateActiveFile((file) =>
          createAppendedDialogueBeat(file, lastBeatUid)
        ),
      removeDialogueLine: (beatUid) =>
        mutateActiveFile((file) => removeBeat(file, beatUid)),
      splitDialogueLine: (beatUid, cursorOffset, selectionEnd, onCreated) => {
        let createdUid: string | null = null;
        mutateActiveFile((file) => {
          const result = splitDialogueLineAtCursor(
            file,
            beatUid,
            cursorOffset,
            selectionEnd
          );
          if (result.split) {
            createdUid = result.newBeatUid;
          }
          return result.file;
        });
        if (createdUid && onCreated) {
          onCreated(createdUid);
        }
      },
      splitDialogueCard: (anchorBeatUid, splitAfterRowIndex) =>
        mutateActiveFile((file) =>
          splitDialogueCardAtRow(file, anchorBeatUid, splitAfterRowIndex)
        ),
      mergeDialogueCards: (upperLastBeatUid, lowerFirstBeatUid) =>
        mutateActiveFile((file) =>
          mergeAdjacentDialogueCards(file, upperLastBeatUid, lowerFirstBeatUid)
        ),
      deleteNode: (targetUid, onFeedback) =>
        mutateActiveFile((file) => {
          const result = deleteNodeSafely(file, targetUid);
          if (onFeedback) {
            onFeedback(result);
          }
          return result.file;
        }),
      removeChoiceOption: (hubUid, optionUidOrIndex) =>
        mutateActiveFile((file) =>
          deleteChoiceOptionSafely(file, hubUid, optionUidOrIndex).file
        ),
      createMissingSection: (sectionTitle) =>
        mutateActiveFile((file) => createMissingSectionCore(file, sectionTitle)),
      rewireConnection: (connection) =>
        mutateActiveFile((file) => rewireConnection(file, connection)),
      disconnectConnection: (connection) =>
        mutateActiveFile((file) => disconnectConnection(file, connection)),
      revertBeat: (beatUid) =>
        mutateActiveFile((file) => revertBeatMutation(file, beatUid)),
    }),
    [mutateActiveFile, schema]
  );
}
