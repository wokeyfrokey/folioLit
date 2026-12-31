/**
 * Shared visual palette for structured dialogue tag types (`tags.foliotags`).
 *
 * Uses CSS `color-mix()` against Studio surface tokens so tinted pills keep
 * readable contrast in both light and dark themes with zero inline opacity drift.
 */
import type { CSSProperties } from "react";
import { TAG_TYPE_COLORS, type LineTagType } from "@core/line-tags";

export interface TagColorSwatch {
  id: string;
  label: string;
  hex: string;
}

const SWATCH_HEX: Record<string, string> = {
  violet: "#7c3aed",
  amber: "#d97706",
  emerald: "#059669",
  sky: "#0284c7",
  rose: "#e11d48",
  indigo: "#4f46e5",
  teal: "#0d9488",
  slate: "#64748b",
};

const SWATCH_LABELS: Record<string, string> = {
  violet: "Violet",
  amber: "Amber",
  emerald: "Emerald",
  sky: "Sky",
  rose: "Rose",
  indigo: "Indigo",
  teal: "Teal",
  slate: "Slate",
};

export const TAG_COLOR_SWATCHES: readonly TagColorSwatch[] =
  TAG_TYPE_COLORS.map((id) => ({
    id,
    label: SWATCH_LABELS[id] ?? id,
    hex: SWATCH_HEX[id] ?? "#64748b",
  }));

const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;

export function resolveTagAccentHex(color?: string | null): string {
  if (!color) return SWATCH_HEX.slate!;
  const clean = color.trim().toLowerCase();
  if (SWATCH_HEX[clean]) return SWATCH_HEX[clean]!;
  if (HEX_COLOR_RE.test(clean)) return clean;
  return SWATCH_HEX.slate!;
}

export function tagPillStyle(
  type: LineTagType | null | undefined,
  options?: { unregistered?: boolean; plain?: boolean }
): CSSProperties {
  if (options?.unregistered) {
    return {
      borderColor: "color-mix(in srgb, #d97706 48%, var(--mss-border))",
      background: "color-mix(in srgb, #f59e0b 12%, var(--mss-card-bg))",
      color: "color-mix(in srgb, #b45309 82%, var(--mss-ink))",
    };
  }
  if (options?.plain || !type) {
    return {
      borderColor: "var(--mss-border)",
      background: "color-mix(in srgb, var(--mss-ink-muted) 8%, var(--mss-card-bg))",
      color: "var(--mss-ink-muted)",
    };
  }
  const hex = resolveTagAccentHex(type.color);
  return {
    borderColor: `color-mix(in srgb, ${hex} 38%, var(--mss-border))`,
    background: `color-mix(in srgb, ${hex} 11%, var(--mss-card-bg))`,
    color: `color-mix(in srgb, ${hex} 82%, var(--mss-ink))`,
  };
}

export function tagPrefixBadgeStyle(
  type: LineTagType | null | undefined,
  options?: { unregistered?: boolean }
): CSSProperties {
  if (options?.unregistered) {
    return {
      background: "color-mix(in srgb, #f59e0b 20%, transparent)",
      color: "color-mix(in srgb, #b45309 92%, var(--mss-ink))",
    };
  }
  const hex = resolveTagAccentHex(type?.color);
  return {
    background: `color-mix(in srgb, ${hex} 18%, transparent)`,
    color: `color-mix(in srgb, ${hex} 90%, var(--mss-ink))`,
  };
}
