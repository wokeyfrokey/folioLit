/**
 * Single action surface for everything rendered inside the whiteboard.
 *
 * React Flow node/edge components used to receive every callback by having
 * `WhiteboardCanvas` stamp them onto each `node.data` object, which turned the
 * display payload into a prop tunnel and forced the whole canvas to re-render
 * whenever any handler identity changed. The provider replaces that with one
 * memoized context: `node.data` stays pure serializable display data and cards
 * pull exactly the actions (and autocomplete suggestion lists) they need.
 */
import { createContext, useContext, type ReactNode } from "react";
import type { BeatNode } from "@core/ast/narrative-ast";
import type { ReflectedFunction } from "@core/ast/schema-contract";
import type {
  CharacterConstant,
  SpeakerOption,
} from "@core/characters";
import type {
  LineTagType,
  LineTagsDocument,
  WorkspaceTagInventory,
} from "@core/line-tags";
import type { BeatMutationActions } from "./useBeatMutations";
import type { QuickCreateSource } from "./NodeQuickCreateMenu";

/** The socket a wire is being dragged from, in canvas-node terms. */
export interface SocketOrigin {
  nodeId: string;
  handleId: string | null;
  handleType: "source" | "target" | null;
}

/**
 * One-shot tactile cue for #14. A `reject` fires when a dragged wire is
 * released on an illegal socket (self-loop, output→output, blocked
 * ephemeral→ephemeral) so the failure shakes instead of silently vanishing;
 * a `snap` fires when a wire locks into a legal target (or a wire-drop
 * Quick-Create completes). Carries a monotonic `nonce` so repeated cues on
 * the same socket re-trigger rather than being de-duplicated.
 */
export interface SocketCue {
  kind: "reject" | "snap";
  nodeId: string;
  handleId: string | null;
  nonce: number;
}

export interface WhiteboardActions {
  /** Every beat mutation, owned by App through the mutateActiveFile gatekeeper. */
  mutations: BeatMutationActions;

  /** Autocomplete hints for condition expressions (reflected state/flags). */
  conditionHints: readonly string[];
  /**
   * Merged speaker dropdown source: `.foliocast` registry entries first
   * (`fromRegistry`), then schema/in-script one-off speakers.
   */
  castOptions: readonly SpeakerOption[];
  /**
   * Registers a new character constant in the workspace cast
   * (`characters.foliocast`) and returns it; null for empty/duplicate names.
   */
  registerCharacter: (rawName: string) => CharacterConstant | null;
  /** Portrait expressions to suggest in the expression pill. */
  knownExpressions: readonly string[];
  /** Repo-global structured tag registry (`tags.foliotags`). */
  lineTagsDoc: LineTagsDocument;
  /** Live derived workspace tag inventory + suggestions for `+ Tag` popover. */
  tagInventory: WorkspaceTagInventory;
  /** Registers a new custom tag type directly from the `+ Tag` popover. */
  registerTagType: (input: {
    key: string;
    label: string;
    color?: string;
    description?: string;
  }) => LineTagType | null;
  /** Opens the shared workspace Tags Manager modal. */
  openTagsManager: () => void;

  /* ------------------------------ view actions ------------------------------ */

  openScriptSheet: (title: string) => void;
  /** Follow a `=> section` portal card. */
  jumpPortal: (targetRaw: string) => void;
  /** Collapse/expand one section's subtree on the canvas. */
  toggleSection: (sectionUid: string) => void;
  /** Re-open the typed parameter configurator for an existing `do` beat. */
  configureFunction: (nodeId: string) => void;
  /** Opens the unified NodeQuickCreateMenu anchored to a `+` button or wire drop. */
  openQuickCreate: (source: QuickCreateSource) => void;
  /**
   * A GAME FUNCTIONS pill was dropped on a wire: parses the drag payload and
   * queues the typed configurator at the drop point, exactly like a block drop.
   */
  requestFunctionDrop: (
    sourceId: string,
    fnJson: string,
    point: { x: number; y: number }
  ) => void;
  /** Non-null while the writer tapped a Game Functions pill to enter Tap-to-Insert mode. */
  armedFunction: ReflectedFunction | null;
  /** Inserts the currently armed function at a tapped connector `+` (edge or divider). */
  insertArmedFunction: (
    anchorBeatUid: string,
    position: "before" | "after",
    point: { x: number; y: number },
    fromEdge?: boolean
  ) => void;
  /** On touch/mobile, smoothly pans a focused dialogue card into the upper third above the software keyboard. */
  focusNodeForKeyboard: (nodeId: string) => void;

  /* ------------------------------ wire rewiring ------------------------------ */

  /**
   * Non-null while the user drags a wire from a socket: target handles glow,
   * and the originator's existing wires bleed the accent colour. View state
   * only — it lives here instead of `node.data`, so React Flow's node objects
   * never churn mid-drag.
   */
  connectingFrom: SocketOrigin | null;
  /** Non-null for ~one animation cycle after a socket rejection-shake / snap-pulse (#14). */
  socketCue: SocketCue | null;
  /** Scope-aware deletion with Undo toast feedback when nested beats are cascade-deleted. */
  deleteNode: (targetUid: string) => void;
  /** 1-click quick-fix for a dangling `=> missing_section` portal. */
  createMissingSection: (sectionTitle: string) => void;
  /** Node-level Detach into ephemeral workbench staging (never on `~ start`). */
  detachNode: (targetUid: string) => void;
  /** Inline edit of an ephemeral staged card (never marks `.dialogue` dirty). */
  updateStagedNode: (stagedId: string, beats: BeatNode[]) => void;
  /** Discard one ephemeral staged card (undoable). */
  removeStagedNode: (stagedId: string) => void;
  /** Removes ONLY the jump/terminal link a canvas wire represents. */
  disconnectWire: (edgeId: string) => void;  /** Splits a multi-row dialogue card at a row boundary and flashes the lower card. */
  splitCardAtRow: (
    anchorBeatUid: string,
    splitAfterRowIndex: number,
    lowerFirstBeatUid: string
  ) => void;

  /* ------------------------------ sticky notes ------------------------------ */
  /** Edits a sticky note's text (persisted to the `.folionote` sidecar only). */
  setStickyNoteText: (stickyNodeId: string, text: string) => void;
  /** Removes a sticky note; its sidecar entry dies with it. */
  removeStickyNote: (stickyNodeId: string) => void;
  /** Cycles the note through the shared palette; stored as `color` in JSON. */
  cycleStickyNoteColor: (stickyNodeId: string) => void;

  /* -------------------------------- history -------------------------------- */

  /** Step the active file back one coalesced mutation (no-op when empty). */
  undo: () => void;
  /** Step the active file forward again (no-op when empty). */
  redo: () => void;
  /** Live stack availability for the active file, shared by every surface. */
  canUndo: boolean;
  canRedo: boolean;
}

const WhiteboardActionsContext = createContext<WhiteboardActions | null>(null);

export function WhiteboardActionsProvider({
  value,
  children,
}: {
  value: WhiteboardActions;
  children: ReactNode;
}) {
  return (
    <WhiteboardActionsContext.Provider value={value}>
      {children}
    </WhiteboardActionsContext.Provider>
  );
}

/** Inside the provider this never fails; outside it is a wiring bug. */
export function useWhiteboardActions(): WhiteboardActions {
  const actions = useContext(WhiteboardActionsContext);
  if (!actions) {
    throw new Error(
      "useWhiteboardActions() must be used inside <WhiteboardActionsProvider>"
    );
  }
  return actions;
}

/**
 * True while the writer drags a wire toward this node from somewhere else —
 * the signal for target sockets to light up as legal landing spots.
 */
export function useSocketTargetGlow(nodeId: string): boolean {
  const { connectingFrom } = useWhiteboardActions();
  return connectingFrom !== null && connectingFrom.nodeId !== nodeId;
}
