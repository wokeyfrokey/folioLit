/**
 * Barrel for the whiteboard card family.
 *
 * The components live in per-family modules (DialogueLineNode, ChoiceHubNode,
 * ConditionNode, StructuralNodes); this file only assembles the React Flow
 * `nodeTypes` map and re-exports the public surface so every external import
 * path (`./nodes/CustomNodes`) keeps working unchanged.
 */
import { DialogueLineNode } from "./DialogueLineNode";
import { ChoiceHubNode } from "./ChoiceHubNode";
import { ConditionNode } from "./ConditionNode";
import { StagedNodeCard } from "./StagedNodeCard";
import {
  CommentNode,
  EndTerminalNode,
  FunctionNode,
  PortalNode,
  RawBlockNode,
  StickyNoteNode,
  TitleNode,
} from "./StructuralNodes";

export {
  DialogueLineNode,
  ChoiceHubNode,
  ConditionNode,
  StagedNodeCard,
  CommentNode,
  EndTerminalNode,
  FunctionNode,
  PortalNode,
  RawBlockNode,
  StickyNoteNode,
  TitleNode,
};

/** Beat kinds the quick-insert menu can spawn (defined with the pure factories). */
export type { QuickInsertKind } from "../beat-factories";
export { branchHandleId, optionHandleId } from "../canvas-graph";

/**
 * Node payload as rendered: pure display data. Editing/view callbacks arrive
 * through `WhiteboardActionsContext`, never through here.
 */
export type { StudioNode, StudioNodeData } from "./node-types";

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
  staged_node: StagedNodeCard,
} as const;
