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
}

const NOOP: FolioMapActions = {
  onNoteText: () => {},
  onOpenScript: () => {},
  onFocusFolder: () => {},
};

const FolioMapActionsContext = createContext<FolioMapActions>(NOOP);

export const FolioMapActionsProvider = FolioMapActionsContext.Provider;

export function useFolioMapActions(): FolioMapActions {
  return useContext(FolioMapActionsContext);
}
