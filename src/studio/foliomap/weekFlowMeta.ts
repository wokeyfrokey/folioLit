/**
 * Single shared icon + tone map for Week Flow anchors.
 *
 * The `WEEK FLOW PALETTE` items and the rendered canvas cards both read from
 * this map so palette and canvas are always 1:1 (same Lucide icon, same hue)
 * and no raw emoji ever reaches the map surface.
 */
import {
  CheckCircle2,
  CircleHelp,
  Flag,
  GitBranch,
  Trophy,
  UserCircle2,
  type LucideIcon,
} from "lucide-react";

export type WeekFlowAnchorKind =
  | "week_start"
  | "gab_done"
  | "jas_done"
  | "week_done"
  | "not_done";

export interface WeekFlowAnchorMeta {
  kind: WeekFlowAnchorKind;
  label: string;
  icon: LucideIcon;
  accent: string;
}

export const WEEK_FLOW_ANCHOR_META: Record<
  WeekFlowAnchorKind,
  WeekFlowAnchorMeta
> = {
  week_start: {
    kind: "week_start",
    label: "Week Start",
    icon: Flag,
    accent: "var(--mss-ink-muted)",
  },
  gab_done: {
    kind: "gab_done",
    label: "Gab Done",
    icon: CheckCircle2,
    accent: "var(--tier-t1, #059669)",
  },
  jas_done: {
    kind: "jas_done",
    label: "Jas Done",
    icon: UserCircle2,
    accent: "var(--tier-t2, #0284c7)",
  },
  week_done: {
    kind: "week_done",
    label: "Week Done",
    icon: Trophy,
    accent: "var(--mss-cta)",
  },
  not_done: {
    kind: "not_done",
    label: "Not done",
    icon: GitBranch,
    accent: "var(--mss-warning, #d97706)",
  },
};

export interface WeekFlowGatePaletteItem {
  kind: Exclude<WeekFlowAnchorKind, "not_done">;
  label: string;
  gate?: "gab" | "jas" | "week";
  icon: LucideIcon;
  accent: string;
}

/** Palette gate entries derived from the shared anchor meta map. */
export const WEEK_FLOW_GATE_PALETTE_ITEMS: ReadonlyArray<WeekFlowGatePaletteItem> =
  [
    {
      kind: "week_start",
      label: WEEK_FLOW_ANCHOR_META.week_start.label,
      icon: WEEK_FLOW_ANCHOR_META.week_start.icon,
      accent: WEEK_FLOW_ANCHOR_META.week_start.accent,
    },
    {
      kind: "gab_done",
      label: WEEK_FLOW_ANCHOR_META.gab_done.label,
      gate: "gab",
      icon: WEEK_FLOW_ANCHOR_META.gab_done.icon,
      accent: WEEK_FLOW_ANCHOR_META.gab_done.accent,
    },
    {
      kind: "jas_done",
      label: WEEK_FLOW_ANCHOR_META.jas_done.label,
      gate: "jas",
      icon: WEEK_FLOW_ANCHOR_META.jas_done.icon,
      accent: WEEK_FLOW_ANCHOR_META.jas_done.accent,
    },
    {
      kind: "week_done",
      label: WEEK_FLOW_ANCHOR_META.week_done.label,
      gate: "week",
      icon: WEEK_FLOW_ANCHOR_META.week_done.icon,
      accent: WEEK_FLOW_ANCHOR_META.week_done.accent,
    },
  ];

/** Palette hub entry derived from the shared anchor meta map. */
export const WEEK_FLOW_HUB_PALETTE_ITEM = WEEK_FLOW_ANCHOR_META.not_done;

/** Shared header icon for live Question Beat cards + palette question rows. */
export const WEEK_FLOW_QUESTION_ICON = CircleHelp;

/** Resolves the anchor kind a milestone card should render (icon + tone). */
export function resolveMilestoneAnchorKind(input: {
  gate?: "gab" | "jas" | "week";
  milestoneKind?: WeekFlowAnchorKind;
  label?: string;
}): WeekFlowAnchorKind {
  if (input.milestoneKind) return input.milestoneKind;
  if (input.gate === "gab") return "gab_done";
  if (input.gate === "jas") return "jas_done";
  if (input.gate === "week") return "week_done";
  const label = (input.label ?? "").trim().toLowerCase();
  if (label.includes("done")) {
    if (label.includes("gab")) return "gab_done";
    if (label.includes("jas")) return "jas_done";
    if (label.includes("week")) return "week_done";
  }
  return "week_start";
}
