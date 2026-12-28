import { m } from "motion/react";
import { SPRING_TACTILE, TAP_DETENT } from "../ui/motion-tokens";

export interface MobileBottomNavProps {
  viewMode: "diagram" | "debug" | "split" | "map";
  onChangeViewMode: (mode: "diagram" | "map") => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onQuickAdd: () => void;
}

/**
 * Split-chrome bottom navigation bar for phones (< 768px):
 * Diagram | Map | Undo | Redo | Quick Add (+)
 */
export function MobileBottomNav({
  viewMode,
  onChangeViewMode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onQuickAdd,
}: MobileBottomNavProps) {
  const isMap = viewMode === "map";
  const isDiagram = viewMode === "diagram" || viewMode === "split";

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mss-mobile-bottom-nav"
      className="mss-frosted z-30 flex shrink-0 items-center justify-around border-t px-2 py-1"
      style={{
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
        paddingBottom: "max(0.25rem, env(safe-area-inset-bottom, 0px))",
      }}
    >
      <m.button
        type="button"
        data-testid="mss-mobile-nav-diagram"
        aria-label="Diagram view"
        aria-current={isDiagram ? "page" : undefined}
        onClick={() => onChangeViewMode("diagram")}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold"
        style={
          isDiagram
            ? { color: "var(--mss-cta)", background: "var(--accent-soft)" }
            : { color: "var(--mss-ink-muted)" }
        }
      >
        <span aria-hidden className="text-sm leading-none">
          ◈
        </span>
        <span>Diagram</span>
      </m.button>

      <m.button
        type="button"
        data-testid="mss-mobile-nav-map"
        aria-label="Map view"
        aria-current={isMap ? "page" : undefined}
        onClick={() => onChangeViewMode("map")}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold"
        style={
          isMap
            ? { color: "var(--mss-cta)", background: "var(--accent-soft)" }
            : { color: "var(--mss-ink-muted)" }
        }
      >
        <span aria-hidden className="text-sm leading-none">
          🗺
        </span>
        <span>Map</span>
      </m.button>

      <m.button
        type="button"
        data-testid="mss-undo"
        aria-label="Undo"
        disabled={!canUndo}
        onClick={onUndo}
        whileTap={canUndo ? TAP_DETENT : undefined}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium disabled:opacity-35"
        style={{ color: "var(--mss-ink)" }}
      >
        <span aria-hidden className="text-sm leading-none">
          ↶
        </span>
        <span>Undo</span>
      </m.button>

      <m.button
        type="button"
        data-testid="mss-redo"
        aria-label="Redo"
        disabled={!canRedo}
        onClick={onRedo}
        whileTap={canRedo ? TAP_DETENT : undefined}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium disabled:opacity-35"
        style={{ color: "var(--mss-ink)" }}
      >
        <span aria-hidden className="text-sm leading-none">
          ↷
        </span>
        <span>Redo</span>
      </m.button>

      <m.button
        type="button"
        data-testid="mss-mobile-quick-add"
        aria-label={isMap ? "Add map note" : "Quick add dialogue line"}
        onClick={onQuickAdd}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="mss-pill mx-1 flex min-h-[44px] min-w-[52px] items-center justify-center px-3 text-base font-bold shadow-sm"
        style={{
          background: "var(--mss-cta)",
          color: "var(--mss-cta-ink)",
        }}
      >
        ＋
      </m.button>
    </nav>
  );
}
