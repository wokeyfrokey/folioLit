import { m } from "motion/react";
import {
  BookOpen,
  Code2,
  Map as MapIcon,
  Play,
  Plus,
  Sparkles,
  Wrench,
  Zap,
} from "lucide-react";
import {
  useMobileKeyboardVisible,
  type StudioOverlayId,
} from "../hooks/useStudioOverlay";
import { SPRING_TACTILE, TAP_DETENT } from "../ui/motion-tokens";

export interface MobileBottomNavProps {
  viewMode: "diagram" | "debug" | "split" | "map" | "formulas";
  activeOverlay: StudioOverlayId;
  onChangeWorkspace: (ws: "script" | "map" | "thoughts") => void;
  onContextSlot4: () => void;
  onContextSlot5: () => void;
}

/**
 * Fixed 56px smartphone bottom navigation bar (< 768px only):
 *   Script | Map | Thoughts | <Context 4> | <Context 5>
 * Auto-hides while a virtual keyboard / text input holds focus.
 */
export function MobileBottomNav({
  viewMode,
  activeOverlay,
  onChangeWorkspace,
  onContextSlot4,
  onContextSlot5,
}: MobileBottomNavProps) {
  const keyboardVisible = useMobileKeyboardVisible(true);
  if (keyboardVisible) return null;

  const isMap = viewMode === "map";
  const isThoughts = viewMode === "formulas";
  const isScript = !isMap && !isThoughts;

  const slot4TestId = isMap
    ? "mss-mobile-quick-add"
    : isThoughts
      ? "mss-mobile-nav-words"
      : "mss-mobile-nav-functions";
  const slot4Label = isMap ? "+ Add" : isThoughts ? "Words" : "Functions";
  const slot4Active = isMap
    ? activeOverlay === "map-add"
    : isThoughts
      ? activeOverlay === "words"
      : activeOverlay === "functions";
  const Slot4Icon = isMap ? Plus : isThoughts ? BookOpen : Zap;

  const slot5TestId = isMap
    ? "mss-mobile-nav-map-tools"
    : isThoughts
      ? "mss-mobile-nav-play"
      : "mss-mobile-nav-sim";
  const slot5Label = isMap ? "Tools" : "Play";
  const slot5Active = isMap
    ? activeOverlay === "map-tools"
    : activeOverlay === "simulator";
  const Slot5Icon = isMap ? Wrench : Play;

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mss-mobile-bottom-nav"
      className="mss-frosted z-30 flex min-h-[56px] shrink-0 items-center justify-around gap-0.5 border-t px-1.5 pt-1"
      style={{
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
        paddingBottom: "max(0.375rem, env(safe-area-inset-bottom, 0px))",
      }}
    >
      <m.button
        type="button"
        data-testid="mss-mobile-nav-diagram"
        aria-label="Script workspace"
        aria-current={isScript ? "page" : undefined}
        onClick={() => onChangeWorkspace("script")}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold"
        style={
          isScript
            ? { color: "var(--mss-cta)", background: "var(--accent-soft)" }
            : { color: "var(--mss-ink-muted)" }
        }
      >
        <Code2 className="h-4 w-4" aria-hidden="true" />
        <span>Script</span>
      </m.button>

      <m.button
        type="button"
        data-testid="mss-mobile-nav-map"
        aria-label="Map workspace"
        aria-current={isMap ? "page" : undefined}
        onClick={() => onChangeWorkspace("map")}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold"
        style={
          isMap
            ? { color: "var(--mss-cta)", background: "var(--accent-soft)" }
            : { color: "var(--mss-ink-muted)" }
        }
      >
        <MapIcon className="h-4 w-4" aria-hidden="true" />
        <span>Map</span>
      </m.button>

      <m.button
        type="button"
        data-testid="mss-mobile-nav-thoughts"
        aria-label="Thoughts workspace"
        aria-current={isThoughts ? "page" : undefined}
        onClick={() => onChangeWorkspace("thoughts")}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold"
        style={
          isThoughts
            ? { color: "var(--mss-cta)", background: "var(--accent-soft)" }
            : { color: "var(--mss-ink-muted)" }
        }
      >
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        <span>Thoughts</span>
      </m.button>

      <m.button
        type="button"
        data-testid={slot4TestId}
        aria-label={slot4Label}
        aria-pressed={slot4Active}
        onClick={onContextSlot4}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold"
        style={
          slot4Active
            ? { color: "var(--mss-cta-ink)", background: "var(--mss-cta)" }
            : { color: "var(--mss-ink)" }
        }
      >
        <Slot4Icon className="h-4 w-4" aria-hidden="true" />
        <span>{slot4Label}</span>
      </m.button>

      <m.button
        type="button"
        data-testid={slot5TestId}
        aria-label={slot5Label}
        aria-pressed={slot5Active}
        onClick={onContextSlot5}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-semibold"
        style={
          slot5Active
            ? { color: "var(--mss-cta-ink)", background: "var(--mss-cta)" }
            : { color: "var(--mss-ink)" }
        }
      >
        <Slot5Icon className="h-4 w-4" aria-hidden="true" />
        <span>{slot5Label}</span>
      </m.button>
    </nav>
  );
}
