/**
 * The receiving socket every card exposes on its left edge.
 *
 * While the writer drags a wire from another node's socket, this handle lights
 * up (`mss-socket-hot`) so legal landing spots are obvious Blender-style — the
 * glow reads live drag state from `WhiteboardActionsContext` instead of
 * `node.data`, keeping React Flow's node objects pure display data.
 */
import { Handle, Position } from "@xyflow/react";
import { useSocketTargetGlow } from "../WhiteboardActionsContext";

export function SocketTargetHandle({ nodeId }: { nodeId: string }) {
  const linking = useSocketTargetGlow(nodeId);
  return (
    <Handle
      type="target"
      position={Position.Left}
      className={linking ? "mss-socket-hot" : undefined}
    />
  );
}
