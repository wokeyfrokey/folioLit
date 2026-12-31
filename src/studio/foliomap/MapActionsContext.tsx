/**
 * Stable action surface for `.foliomap` node components.
 *
 * Handlers arrive through context (NOT through RF node `data`) so a handler
 * identity never invalidates the memoized card wrappers — the same contract
 * as WhiteboardActionsContext on the beat canvas.
 */
import { createContext, useContext } from "react";

export interface FolioMapActions {
  /** Persist an edited note text. */
  onNoteText: (nodeId: string, text: string) => void;
  /** Double-tap on a `dialogueFile` portal: open it in the beat editor. */
  onOpenScript: (repoPath: string) => void;
  /** Double-tap on a `dialogueFolder` portal: expand/focus it in the sidebar. */
  onFocusFolder: (repoPath: string) => void;
  /** Cut a single edge without deleting its connected nodes. */
  onCutEdge: (edgeId: string) => void;
  /** Open the inline edge label editor for an edge. */
  onEditEdgeLabel: (edgeId: string, currentLabel: string) => void;
  /** Week Flow: teleport from a `questionBeat` / `comboOutcome` into Thought Connections. */
  onOpenQuestion: (questionId: string) => void;
  /** Week Flow: collapse/expand a `questionBeat`'s combo outcome cards. */
  onToggleBeatCollapse: (nodeId: string) => void;
  /** Week Flow (read-only): teleport to Thought Connections focused on the
   *  `.dialogue` path's Next Question (`branch_links`) picker. */
  onOpenBranchLink: (dialoguePath: string) => void;
  /** True while the dedicated Cut Connection tool is active. */
  isCutMode: boolean;
}

const NOOP: FolioMapActions = {
  onNoteText: () => {},
  onOpenScript: () => {},
  onFocusFolder: () => {},
  onCutEdge: () => {},
  onEditEdgeLabel: () => {},
  onOpenQuestion: () => {},
  onToggleBeatCollapse: () => {},
  onOpenBranchLink: () => {},
  isCutMode: false,
};

const FolioMapActionsContext = createContext<FolioMapActions>(NOOP);

export const FolioMapActionsProvider = FolioMapActionsContext.Provider;

export function useFolioMapActions(): FolioMapActions {
  return useContext(FolioMapActionsContext);
}
