import {
  FolioMapCanvas,
  type FolioMapCanvasProps,
} from "../foliomap/FolioMapCanvas";

export interface StoryMapPageProps {
  mapProps: FolioMapCanvasProps;
}

/**
 * Isolated Story Map page (`#/map`):
 * Mobile `MobileWorkspaceSubHeader` is hosted stationary in `StudioShell`.
 */
export function StoryMapPage({ mapProps }: StoryMapPageProps) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <FolioMapCanvas {...mapProps} />
      </div>
    </div>
  );
}
