/**
 * The receiving socket every card exposes on its left edge.
 *
 * Delegates to `<TactileSocketHandle />` so every target socket shares the
 * 32px × 32px transparent hitbox, hover scale/wiggle, and magnetic beacon
 * choreography.
 */
import { Position } from "@xyflow/react";
import { TactileSocketHandle } from "../TactileSocketHandle";

export function SocketTargetHandle({ nodeId }: { nodeId: string }) {
  return (
    <TactileSocketHandle
      nodeId={nodeId}
      type="target"
      position={Position.Left}
    />
  );
}
