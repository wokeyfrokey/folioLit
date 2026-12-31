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
 *
 * `color` optionally decouples the dot from the user's webapp accent (e.g.
 * Thought Connections tier sockets pinned to `--tier-*` tokens); `empty`
 * renders the hollow ring affordance for unused tier slots. Both default to
 * the accent-filled solid dot, so every existing caller is unaffected.
 */
import { Handle, Position } from "@xyflow/react";
import type { CSSProperties } from "react";

export function MapSocketHandle({
  id,
  type,
  position,
  color,
  title,
  empty = false,
}: {
  id?: string;
  type: "source" | "target";
  position: Position;
  /** Semantic socket hue (CSS color); falls back to `--mss-cta`. */
  color?: string;
  /** Hover tooltip, e.g. `T1 · Exact`. */
  title?: string;
  /** Hollow tier-colored ring for slots with no attached cards. */
  empty?: boolean;
}) {
  return (
    <Handle
      id={id}
      type={type}
      position={position}
      title={title}
      data-testid="mss-map-socket"
      className="mss-map-handle nodrag flex h-2.5 w-2.5 items-center justify-center cursor-grab active:cursor-grabbing"
      style={{ background: "transparent", border: "none", boxShadow: "none" }}
    >
      <span
        aria-hidden
        className={
          empty ? "mss-map-socket-dot mss-map-socket-dot--empty" : "mss-map-socket-dot"
        }
        style={color ? ({ "--socket-color": color } as CSSProperties) : undefined}
      />
    </Handle>
  );
}
