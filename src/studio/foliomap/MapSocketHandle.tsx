/**
 * Visible connection socket for `.foliomap` cards.
 *
 * The global handle reset in `tokens.css` turns every React Flow `<Handle>`
 * into a transparent 32px hit zone (the whiteboard draws its own dots inside
 * `TactileSocketHandle`), so a bare `<Handle>` on a map card is INVISIBLE.
 * This thin wrapper adds the missing circle affordance: an accent dot with a
 * card-background ring that brightens and swells on hover / node-hover / focus
 * (styled by `.mss-map-socket-dot` in tokens.css, motion-safe). Kept
 * CSS-only — the map doesn't need the whiteboard's connection-cue machinery.
 */
import { Handle, Position } from "@xyflow/react";

export function MapSocketHandle({
  id,
  type,
  position,
}: {
  id?: string;
  type: "source" | "target";
  position: Position;
}) {
  return (
    <Handle
      id={id}
      type={type}
      position={position}
      data-testid="mss-map-socket"
      className="mss-map-handle nodrag flex h-8 w-8 items-center justify-center cursor-grab active:cursor-grabbing"
      style={{ background: "transparent", border: "none", boxShadow: "none" }}
    >
      <span aria-hidden className="mss-map-socket-dot" />
    </Handle>
  );
}
