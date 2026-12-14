/**
 * Accent color registry + live-preview bridge.
 *
 * One source of truth for the twelve selectable studio accents. Every
 * accent-dependent rule in the app consumes the CSS custom properties
 * (`--accent`, `--accent-strong`, `--accent-contrast`, `--accent-glow`,
 * `--accent-soft`; `--mss-cta*` are aliases), never a hardcoded hex. Selecting
 * a swatch writes those variables onto `documentElement` inline, which beats
 * every theme block in `tokens.css`, so the UI recolors instantly with no
 * reload; the choice is mirrored to localStorage and re-hydrated before first
 * paint on the next boot.
 */

export type AccentId =
  | "indigo"
  | "emerald"
  | "amber"
  | "rose"
  | "violet"
  | "sky"
  | "orange"
  | "fuchsia"
  | "lime"
  | "cyan"
  | "purple"
  | "pink";

export interface AccentPreset {
  id: AccentId;
  label: string;
  /** Representative mid-tone shown as the swatch itself. */
  swatch: string;
  /** Primary CTA / focus / selected-state color (600-weight). */
  cta: string;
  /** Pressed / hover tone (700-weight). */
  ctaHover: string;
  /** Text guaranteed readable ON the cta fill (white or near-black ink). */
  ctaInk: string;
}

export const ACCENT_PRESETS: Record<AccentId, AccentPreset> = {
  indigo: { id: "indigo", label: "Indigo", swatch: "#6366f1", cta: "#4f46e5", ctaHover: "#4338ca", ctaInk: "#ffffff" },
  emerald: { id: "emerald", label: "Emerald", swatch: "#10b981", cta: "#059669", ctaHover: "#047857", ctaInk: "#ffffff" },
  amber: { id: "amber", label: "Amber", swatch: "#f59e0b", cta: "#d97706", ctaHover: "#b45309", ctaInk: "#ffffff" },
  rose: { id: "rose", label: "Rose", swatch: "#f43f5e", cta: "#e11d48", ctaHover: "#be123c", ctaInk: "#ffffff" },
  violet: { id: "violet", label: "Violet", swatch: "#8b5cf6", cta: "#7c3aed", ctaHover: "#6d28d9", ctaInk: "#ffffff" },
  sky: { id: "sky", label: "Sky", swatch: "#0ea5e9", cta: "#0284c7", ctaHover: "#0369a1", ctaInk: "#ffffff" },
  orange: { id: "orange", label: "Orange", swatch: "#f97316", cta: "#ea580c", ctaHover: "#c2410c", ctaInk: "#ffffff" },
  fuchsia: { id: "fuchsia", label: "Fuchsia", swatch: "#d946ef", cta: "#c026d3", ctaHover: "#a21caf", ctaInk: "#ffffff" },
  // Yellow-family and cyan fills are too bright for white text: these two
  // presets carry their own near-black ink so CTAs stay readable.
  lime: { id: "lime", label: "Lime", swatch: "#a3e635", cta: "#65a30d", ctaHover: "#4d7c0f", ctaInk: "#1a2e05" },
  cyan: { id: "cyan", label: "Cyan", swatch: "#22d3ee", cta: "#0891b2", ctaHover: "#0e7490", ctaInk: "#04252e" },
  purple: { id: "purple", label: "Purple", swatch: "#a855f7", cta: "#9333ea", ctaHover: "#7e22ce", ctaInk: "#ffffff" },
  pink: { id: "pink", label: "Pink", swatch: "#ec4899", cta: "#db2777", ctaHover: "#be185d", ctaInk: "#ffffff" },
};

export const ACCENT_ORDER: readonly AccentId[] = [
  "indigo",
  "emerald",
  "amber",
  "rose",
  "violet",
  "sky",
  "orange",
  "fuchsia",
  "lime",
  "cyan",
  "purple",
  "pink",
];

export const DEFAULT_ACCENT: AccentId = "indigo";

/** Resolves any (even unknown/stale) stored value to a valid preset. */
export function getAccent(id: string | null | undefined): AccentPreset {
  return ACCENT_PRESETS[(id ?? "") as AccentId] ?? ACCENT_PRESETS[DEFAULT_ACCENT];
}

/** #rrggbb → rgba(r, g, b, a) for translucent glow/soft washes. */
function withAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export type AccentCssVars = Record<string, string>;

/**
 * The full custom-property set an accent contributes to `:root`. Kept pure so
 * unit tests can assert the bridge without a DOM.
 */
export function accentVars(id: AccentId): AccentCssVars {
  const preset = getAccent(id);
  return {
    "--accent": preset.cta,
    "--accent-strong": preset.ctaHover,
    "--accent-contrast": preset.ctaInk,
    "--accent-glow": withAlpha(preset.cta, 0.13),
    "--accent-soft": withAlpha(preset.swatch, 0.1),
  };
}

export const ACCENT_STORAGE_KEY = "mss.accent";

/** Writes the accent's variables onto a document element (live preview). */
export function applyAccentToElement(id: AccentId, el: HTMLElement): void {
  const vars = accentVars(id);
  for (const [name, value] of Object.entries(vars)) {
    el.style.setProperty(name, value);
  }
}

export function applyAccent(id: AccentId): void {
  if (typeof document !== "undefined") {
    applyAccentToElement(id, document.documentElement);
  }
}

export function saveAccent(id: AccentId): void {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, id);
  } catch {
    // Private-mode / blocked storage: the session still previews live.
  }
}

export function loadAccent(): AccentId | null {
  try {
    return (localStorage.getItem(ACCENT_STORAGE_KEY) as AccentId | null) ?? null;
  } catch {
    return null;
  }
}

/** Called once before first render so the boot already wears the stored accent. */
export function hydrateAccentFromStorage(): void {
  const stored = loadAccent();
  if (stored) {
    applyAccent(getAccent(stored).id);
  }
}

/**
 * Palette handed to the auth / connect screens (mirrors the live tokens, so a
 * pre-studio screen can style itself without reading computed CSS).
 */
export interface AuthPalette {
  primary: string;
  primaryHover: string;
  focusRing: string;
  textAccent: string;
  softBg: string;
}

export function getAuthPalette(id: AccentId = DEFAULT_ACCENT): AuthPalette {
  const preset = getAccent(id);
  return {
    primary: preset.cta,
    primaryHover: preset.ctaHover,
    focusRing: withAlpha(preset.cta, 0.35),
    textAccent: preset.cta,
    softBg: withAlpha(preset.swatch, 0.1),
  };
}
