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
  INLINE_EDIT_DEBOUNCE_MS,
  type ChangeNotificationKind,
} from "../notifications/useChangeNotifications";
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
  updateBeatTag,
  updateBeatText,
  updateBranchCondition,
  updateFunctionCall,
  type SocketConnection,
} from "./beat-mutations";
import {
  countBeatsOfKind,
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
  /** Removes a tag; pass `value` to delete only one value when keys repeat. */
  removeBeatTag: (beatUid: string, tagKey: string, tagValue?: string) => void;
  /** Replaces/recategorizes one tag entry in place (e.g. `#Smirk` → `expression:Smirk`). */
  updateBeatTag: (
    beatUid: string,
    oldKey: string,
    oldValue: string,
    newKey: string,
    newValue: string
  ) => void;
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
    position?: "before" | "after",
    onCreated?: (beatUid: string | null) => void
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
  removeDialogueLine: (
    beatUid: string,
    onMutated?: (changed: boolean) => void
  ) => void;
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
  splitDialogueCard: (
    anchorBeatUid: string,
    splitAfterRowIndex: number,
    onMutated?: (split: boolean) => void
  ) => void;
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

export interface MutationNotificationEvent {
  kind: ChangeNotificationKind;
  title: string;
  detail?: string;
  file: ScriptFileAST;
  beatUid?: string;
  undoable?: boolean;
  coalesceKey?: string;
  debounceMs?: number;
}

const KIND_LABELS: Record<QuickInsertKind, string> = {
  dialogue_line: "Dialogue Line",
  choice_hub: "Player Choice",
  condition: "Condition Gate",
  function_call: "Game Function",
  portal_jump: "Jump Portal",
  end_terminal: "End Terminal",
  comment_trivia: "Comment",
};

export function useBeatMutations(
  mutateActiveFile: ActiveFileGatekeeper,
  schema: ProjectSchema | null,
  onNotify?: (event: MutationNotificationEvent) => void
): BeatMutationActions {
  return useMemo<BeatMutationActions>(
    () => ({
      updateLineText: (beatUid, newText) =>
        mutateActiveFile(
          (file) => {
            const next = updateBeatText(file, beatUid, newText);
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: "Edited dialogue line",
                detail: newText,
                file: next,
                beatUid,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${beatUid}:text`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `dlg:${beatUid}:text` }
        ),
      editDialogue: (beatUid, patch) => {
        // Undo coalescing must be FIELD-scoped, not just beat-scoped: a writer
        // who types a speaker in one row's `<input>` then Tab-clicks into the
        // prose textarea within the 600ms window would otherwise have both
        // pushes collapse into a single undo step and lose the speaker change.
        const editField =
          patch.speaker !== undefined && patch.text === undefined
            ? "speaker"
            : "text";
        return mutateActiveFile(
          (file) => {
            const next = editDialogueBeat(file, beatUid, patch);
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: editField === "speaker" ? "Updated speaker" : "Edited dialogue line",
                detail: patch.text ?? patch.speaker,
                file: next,
                beatUid,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${beatUid}:${editField}`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `dlg:${beatUid}:${editField}` }
        );
      },
      editExpression: (beatUid, expression) =>
        mutateActiveFile(
          (file) => {
            const next = setBeatExpression(file, beatUid, expression);
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: "Updated expression",
                detail: expression ? `[#${expression}]` : "Cleared",
                file: next,
                beatUid,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${beatUid}:expr`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `dlg:${beatUid}:expr` }
        ),
      addBeatTag: (beatUid, key, value) =>
        mutateActiveFile((file) => {
          const next = addBeatTag(file, beatUid, key, value);
          if (next !== file) {
            onNotify?.({
              kind: "edited",
              title: "Added tag",
              detail: value ? `[#${key}:${value}]` : `[#${key}]`,
              file: next,
              beatUid,
            });
          }
          return next;
        }),
      removeBeatTag: (beatUid, tagKey, tagValue) =>
        mutateActiveFile((file) => {
          const next = removeBeatTag(file, beatUid, tagKey, tagValue);
          if (next !== file) {
            onNotify?.({
              kind: "edited",
              title: "Removed tag",
              detail: tagValue ? `[#${tagKey}:${tagValue}]` : `[#${tagKey}]`,
              file: next,
              beatUid,
            });
          }
          return next;
        }),
      updateBeatTag: (beatUid, oldKey, oldValue, newKey, newValue) =>
        mutateActiveFile((file) => {
          const next = updateBeatTag(file, beatUid, oldKey, oldValue, newKey, newValue);
          if (next !== file) {
            onNotify?.({
              kind: "edited",
              title: "Updated tag",
              detail: newValue ? `[#${newKey}:${newValue}]` : `[#${newKey}]`,
              file: next,
              beatUid,
            });
          }
          return next;
        }),
      editChoiceOption: (hubUid, optionUid, text) =>
        mutateActiveFile(
          (file) => {
            const next = editChoiceOptionText(file, hubUid, optionUid, text);
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: "Edited choice option",
                detail: text,
                file: next,
                beatUid: hubUid,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${optionUid}:text`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `opt:${optionUid}:text` }
        ),
      editPortalTarget: (beatUid, targetRaw) =>
        mutateActiveFile(
          (file) => {
            const next = editPortalTarget(file, beatUid, targetRaw);
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: "Updated jump target",
                detail: `=> ${targetRaw}`,
                file: next,
                beatUid,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${beatUid}:jump`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `jump:${beatUid}:target` }
        ),
      editComment: (beatUid, text) =>
        mutateActiveFile(
          (file) => {
            const next = editCommentText(file, beatUid, text);
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: "Edited comment",
                detail: text,
                file: next,
                beatUid,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${beatUid}:comment`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `comment:${beatUid}:text` }
        ),

      quickInsert: (sourceNodeId, kind) =>
        mutateActiveFile((file) => {
          const next = createQuickInsertBeat(file, sourceNodeId, kind, schema);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: `Added ${KIND_LABELS[kind]}`,
              file: next,
              beatUid: sourceNodeId,
            });
          }
          return next;
        }),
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
          if (result.file !== file) {
            onNotify?.({
              kind: "created",
              title: `Added ${KIND_LABELS[kind]}`,
              file: result.file,
              ...(createdUid ? { beatUid: createdUid } : {}),
            });
          }
          return result.file;
        });
        if (createdUid && onCreated) {
          onCreated(createdUid);
        }
      },
      addChoiceOption: (hubNodeId) =>
        mutateActiveFile((file) => {
          const next = appendChoiceOption(file, hubNodeId);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: "Added choice option",
              file: next,
              beatUid: hubNodeId,
            });
          }
          return next;
        }),
      addConditionBranch: (conditionNodeId) =>
        mutateActiveFile((file) => {
          const next = appendConditionBranch(file, conditionNodeId);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: "Added condition branch",
              file: next,
              beatUid: conditionNodeId,
            });
          }
          return next;
        }),
      addConditionBranchOfType: (conditionNodeId, keyword) =>
        mutateActiveFile((file) => {
          const next = appendConditionBranch(file, conditionNodeId, keyword);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: `Added ${keyword} branch`,
              file: next,
              beatUid: conditionNodeId,
            });
          }
          return next;
        }),
      removeConditionBranch: (conditionNodeId, branchIndex) =>
        mutateActiveFile((file) => {
          const next = removeConditionBranch(file, conditionNodeId, branchIndex);
          if (next !== file) {
            onNotify?.({
              kind: "deleted",
              title: "Deleted condition branch",
              file: next,
              beatUid: conditionNodeId,
              undoable: true,
            });
          }
          return next;
        }),
      editConditionBranch: (conditionNodeId, branchIndex, expr) =>
        mutateActiveFile(
          (file) => {
            const next = updateBranchCondition(
              file,
              conditionNodeId,
              branchIndex,
              expr
            );
            if (next !== file) {
              onNotify?.({
                kind: "edited",
                title: "Edited condition",
                detail: expr,
                file: next,
                beatUid: conditionNodeId,
                coalesceKey: `edit:${next.repoPath}::${next.fileId}:${conditionNodeId}:branch:${branchIndex}`,
                debounceMs: INLINE_EDIT_DEBOUNCE_MS,
              });
            }
            return next;
          },
          { coalesceKey: `expr:${conditionNodeId}:${branchIndex}` }
        ),
      spliceFunction: (sourceNodeId, fn, callExpression, position, onCreated) => {
        let createdUid: string | null = null;
        mutateActiveFile((file) => {
          const next = createFunctionCallBeat(
            file,
            sourceNodeId,
            fn,
            callExpression,
            position ?? "after"
          );
          if (next !== file) {
            createdUid = `${file.fileId}::function_call::${countBeatsOfKind(
              file,
              "function_call"
            )}`;
            onNotify?.({
              kind: "created",
              title: `Added ${fn.singleton}.${fn.name}`,
              detail: callExpression,
              file: next,
              beatUid: sourceNodeId,
            });
          }
          return next;
        });
        onCreated?.(createdUid);
      },
      replaceFunction: (beatUid, callExpression) => {
        const parsed = parseCallExpression(callExpression);
        if (!parsed) return;
        const callee = parsed.owner ? `${parsed.owner}.${parsed.name}` : parsed.name;
        mutateActiveFile((file) => {
          const next = updateFunctionCall(
            file,
            beatUid,
            callee,
            parsed.args
          );
          if (next !== file) {
            onNotify?.({
              kind: "edited",
              title: "Updated function call",
              detail: callExpression,
              file: next,
              beatUid,
            });
          }
          return next;
        });
      },
      insertSlashBeat: (sectionTitle, cmd) => {
        const kind = SLASH_TO_KIND[cmd];
        mutateActiveFile((file) => {
          const section = file.sections.find((s) => s.title === sectionTitle);
          const lastBeat = section?.body[section.body.length - 1];
          if (!lastBeat) return file;
          const next = createQuickInsertBeat(file, lastBeat.uid, kind, schema);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: `Added ${KIND_LABELS[kind]}`,
              file: next,
              beatUid: lastBeat.uid,
            });
          }
          return next;
        });
      },
      appendDialogueLine: (lastBeatUid) =>
        mutateActiveFile((file) => {
          const next = createAppendedDialogueBeat(file, lastBeatUid);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: "Added Dialogue Line",
              file: next,
              beatUid: lastBeatUid,
            });
          }
          return next;
        }),
      removeDialogueLine: (beatUid, onMutated) => {
        let changed = false;
        mutateActiveFile((file) => {
          const next = removeBeat(file, beatUid);
          if (next !== file) {
            changed = true;
            onNotify?.({
              kind: "deleted",
              title: "Deleted dialogue line",
              file: next,
              undoable: true,
            });
          }
          return next;
        });
        onMutated?.(changed);
      },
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
            onNotify?.({
              kind: "created",
              title: "Split dialogue line",
              file: result.file,
              ...(createdUid ? { beatUid: createdUid } : {}),
            });
          }
          return result.file;
        });
        if (createdUid && onCreated) {
          onCreated(createdUid);
        }
      },
      splitDialogueCard: (anchorBeatUid, splitAfterRowIndex, onMutated) => {
        let split = false;
        mutateActiveFile((file) => {
          const nextFile = splitDialogueCardAtRow(
            file,
            anchorBeatUid,
            splitAfterRowIndex
          );
          if (nextFile !== file) {
            split = true;
            onNotify?.({
              kind: "created",
              title: "Split dialogue card",
              file: nextFile,
              beatUid: anchorBeatUid,
            });
          }
          return nextFile;
        });
        onMutated?.(split);
      },
      mergeDialogueCards: (upperLastBeatUid, lowerFirstBeatUid) =>
        mutateActiveFile((file) => {
          const nextFile = mergeAdjacentDialogueCards(
            file,
            upperLastBeatUid,
            lowerFirstBeatUid
          );
          if (nextFile !== file) {
            onNotify?.({
              kind: "edited",
              title: "Merged dialogue cards",
              file: nextFile,
              beatUid: upperLastBeatUid,
            });
          }
          return nextFile;
        }),
      deleteNode: (targetUid, onFeedback) =>
        mutateActiveFile((file) => {
          const result = deleteNodeSafely(file, targetUid);
          if (onFeedback) {
            onFeedback(result);
          }
          if (result.protectedStart) {
            onNotify?.({
              kind: "warning",
              title: "~ start cannot be deleted",
              detail: "The script entry section is protected.",
              file,
            });
          } else if (result.deleted) {
            const label =
              result.deletedKind === "choice_hub"
                ? "Choice"
                : result.deletedKind === "condition"
                  ? "Condition"
                  : result.deletedKind === "section"
                    ? "Section"
                    : result.deletedKind === "dialogue_line"
                      ? "Dialogue"
                      : result.deletedKind === "function_call"
                        ? "Function"
                        : "Block";
            const noun = result.nestedBeatsDeleted === 1 ? "beat" : "beats";
            const title =
              result.nestedBeatsDeleted > 0
                ? `Deleted ${label} + ${result.nestedBeatsDeleted} nested ${noun}`
                : `Deleted ${label}`;
            onNotify?.({
              kind: "deleted",
              title,
              file: result.file,
              undoable: true,
            });
          }
          return result.file;
        }),
      removeChoiceOption: (hubUid, optionUidOrIndex) =>
        mutateActiveFile((file) => {
          const next = deleteChoiceOptionSafely(file, hubUid, optionUidOrIndex).file;
          if (next !== file) {
            onNotify?.({
              kind: "deleted",
              title: "Deleted choice option",
              file: next,
              beatUid: hubUid,
              undoable: true,
            });
          }
          return next;
        }),
      createMissingSection: (sectionTitle) =>
        mutateActiveFile((file) => {
          const next = createMissingSectionCore(file, sectionTitle);
          if (next !== file) {
            onNotify?.({
              kind: "created",
              title: `Created ~ ${sectionTitle}`,
              file: next,
            });
          }
          return next;
        }),
      rewireConnection: (connection) =>
        mutateActiveFile((file) => {
          const next = rewireConnection(file, connection);
          if (next !== file) {
            onNotify?.({
              kind: "rewired",
              title: "Rewired connection",
              file: next,
              beatUid: connection.sourceNodeId,
            });
          }
          return next;
        }),
      disconnectConnection: (connection) =>
        mutateActiveFile((file) => {
          const next = disconnectConnection(file, connection);
          if (next !== file) {
            onNotify?.({
              kind: "rewired",
              title: "Disconnected wire",
              file: next,
              beatUid: connection.sourceNodeId,
            });
          }
          return next;
        }),
      revertBeat: (beatUid) =>
        mutateActiveFile((file) => {
          const next = revertBeatMutation(file, beatUid);
          if (next !== file) {
            onNotify?.({
              kind: "info",
              title: "Reverted beat to synced baseline",
              file: next,
              beatUid,
            });
          }
          return next;
        }),
    }),
    [mutateActiveFile, schema, onNotify]
  );
}
