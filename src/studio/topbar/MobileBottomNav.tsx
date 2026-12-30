import { m } from "motion/react";
import { Code2, Map as MapIcon, Sparkles } from "lucide-react";
import { useMobileKeyboardVisible } from "../hooks/useStudioOverlay";
import type { StudioPage } from "../navigation/useStudioRoute";
import {
  SPRING_TACTILE,
  TAP_DETENT,
  prefersReducedMotion,
} from "../ui/motion-tokens";

export interface MobileBottomNavProps {
  activePage: StudioPage;
  onSelectPage: (page: StudioPage) => void;
}

const DESTINATIONS: ReadonlyArray<{
  page: StudioPage;
  label: string;
  ariaLabel: string;
  testId: string;
  Icon: typeof Code2;
}> = [
  {
    page: "script",
    label: "Script",
    ariaLabel: "Script workspace",
    testId: "mss-mobile-nav-diagram",
    Icon: Code2,
  },
  {
    page: "map",
    label: "Map",
    ariaLabel: "Map workspace",
    testId: "mss-mobile-nav-map",
    Icon: MapIcon,
  },
  {
    page: "thoughts",
    label: "Thoughts",
    ariaLabel: "Thoughts workspace",
    testId: "mss-mobile-nav-thoughts",
    Icon: Sparkles,
  },
];

/**
 * Invariant 3-tab smartphone destination bar (`< 768px` only):
 *   Script | Map | Thoughts
 * Never mutates slots across pages; page-specific tools live in the uniform
 * 44px `WorkspaceSubHeader` directly below the Top Bar.
 * Auto-hides while an editable text input/textarea holds focus.
 */
export function MobileBottomNav({
  activePage,
  onSelectPage,
}: MobileBottomNavProps) {
  const keyboardVisible = useMobileKeyboardVisible(true);
  if (keyboardVisible) return null;

  const reduced = prefersReducedMotion();

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mss-mobile-bottom-nav"
      className="mss-frosted z-30 flex min-h-[56px] shrink-0 items-center justify-around gap-2 border-t px-3 pt-1"
      style={{
        borderColor: "var(--mss-pane-divider)",
        color: "var(--mss-ink)",
        paddingBottom: "max(0.375rem, env(safe-area-inset-bottom, 0px))",
      }}
    >
      {DESTINATIONS.map(({ page, label, ariaLabel, testId, Icon }) => {
        const active = activePage === page;
        return (
          <m.button
            key={page}
            type="button"
            data-testid={testId}
            aria-label={ariaLabel}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelectPage(page)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="relative flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold"
            style={{
              color: active ? "var(--mss-cta)" : "var(--mss-ink-muted)",
            }}
          >
            {active && (
              <m.span
                layoutId={reduced ? undefined : "mss-mobile-nav-pill"}
                transition={
                  reduced
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 420, damping: 34 }
                }
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-xl"
                style={{ background: "var(--accent-soft)" }}
              />
            )}
            <Icon className="relative z-10 h-4 w-4" aria-hidden="true" />
            <span className="relative z-10">{label}</span>
          </m.button>
        );
      })}
    </nav>
  );
}
