/**
 * Top-bar accent color menu.
 *
 * Twelve swatches from the registry; clicking one calls `setAccent`, which
 * live-previews instantly through the `--accent-*` CSS variables (no reload)
 * and persists to localStorage via the ThemeProvider effect. Escape or an
 * outside click dismisses the popover.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import {
  ACCENT_ORDER,
  ACCENT_PRESETS,
  getAccent,
  type AccentId,
} from "../theme/accents";
import { useStudioTheme } from "../theme/ThemeProvider";
import {
  POPOVER_TRANSITION,
  POPOVER_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";

export function AccentMenu() {
  const { accent, setAccent } = useStudioTheme();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = getAccent(accent);

  return (
    <div ref={wrapRef} className="relative">
      <m.button
        type="button"
        aria-label="Accent color"
        aria-expanded={open}
        title={`Accent: ${current.label}`}
        data-testid="mss-accent-trigger"
        onClick={() => setOpen((v) => !v)}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="mss-pill inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border px-3 text-xs font-medium sm:h-8 sm:min-h-0 sm:min-w-0 sm:justify-start sm:px-2.5"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-card-bg)",
          color: "var(--mss-ink-muted)",
        }}
      >
        <span
          aria-hidden
          className="inline-block h-3.5 w-3.5 rounded-full border"
          style={{ background: current.swatch, borderColor: "var(--mss-border)" }}
        />
        <span className="hidden 2xl:inline">Accent</span>
      </m.button>

      <AnimatePresence>
      {open && (
        <m.div
          key="accent-menu"
          role="menu"
          aria-label="Accent color options"
          data-testid="mss-accent-menu"
          variants={POPOVER_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={POPOVER_TRANSITION}
          className="mss-frosted absolute right-0 top-full z-50 mt-1.5 w-56 origin-top-right rounded-xl border p-2 shadow-xl"
          style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)" }}
        >
          <p
            className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wide"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            Accent color
          </p>
          <div className="grid grid-cols-6 gap-1.5">
            {ACCENT_ORDER.map((id: AccentId) => {
              const preset = ACCENT_PRESETS[id];
              const selected = id === accent;
              return (
                <m.button
                  key={id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  aria-label={`${preset.label} accent`}
                  title={preset.label}
                  data-testid="mss-accent-swatch"
                  onClick={() => {
                    setAccent(id);
                    setOpen(false);
                  }}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="flex h-7 w-7 items-center justify-center rounded-full"
                  style={{
                    background: preset.swatch,
                    outline: selected
                      ? `2px solid var(--mss-ink)`
                      : `1px solid var(--mss-border)`,
                    outlineOffset: 1,
                  }}
                >
                  {selected && (
                    <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden>
                      <path
                        d="M2.5 6.5 5 9l4.5-6"
                        fill="none"
                        stroke={preset.ctaInk}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </m.button>
              );
            })}
          </div>
        </m.div>
      )}
      </AnimatePresence>
    </div>
  );
}
