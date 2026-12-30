import {
  ThoughtConnectionsWorkspace,
  type ThoughtConnectionsWorkspaceProps,
} from "../recipes/ThoughtConnectionsWorkspace";

export type ThoughtConnectionsPageProps = ThoughtConnectionsWorkspaceProps;

/**
 * Isolated Thought Connections page (`#/thoughts`).
 * Mobile `MobileWorkspaceSubHeader` is hosted stationary in `StudioShell`.
 */
export function ThoughtConnectionsPage(props: ThoughtConnectionsPageProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ThoughtConnectionsWorkspace {...props} />
    </div>
  );
}
