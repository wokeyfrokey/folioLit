import { flushSync } from "react-dom";
import {
  flushAllLiveTextDrafts,
  hasPendingLiveDrafts,
} from "./useLiveTextDraft";

/**
 * Flush pending live drafts with React's `flushSync` so `setProject(...)` state
 * updates commit before the caller reads `projectRef.current` (Ctrl+S,
 * pagehide, Publish snapshot, Undo/Redo, context switches).
 *
 * Skips `flushSync` entirely when nothing is pending, keeping the helper safe
 * to call from effects and frequent switch paths with zero extra renders.
 */
export function flushLiveDraftsSync(): void {
  if (!hasPendingLiveDrafts()) return;
  flushSync(() => {
    flushAllLiveTextDrafts();
  });
}
