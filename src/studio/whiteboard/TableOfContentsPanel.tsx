import { useMemo, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import type { TocEntry, TocEntryKind, TocSection } from "./canvas-graph";
import {
  DRAWER_TRANSITION,
  PANEL_LEFT_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";

export interface TableOfContentsPanelProps {
  sections: TocSection[];
  /** Canvas node id of the beat the camera is currently parked on. */
  activeNodeId: string | null;
  /** True when the section's beats are rendered (collapsed sections can't jump). */
  isSectionExpanded: (sectionUid: string) => boolean;
  onSelect: (target: { nodeId: string; sectionUid: string }) => void;
}

const GLASS_CARD =
  "mss-frosted rounded-2xl border shadow-lg";

const ENTRY_ICON: Record<TocEntryKind, string> = {
  dialogue: "💬",
  choice: "◆",
  condition: "◇",
  function: "ƒ",
  jump: "➔",
  end: "■",
  comment: "#",
  raw: "⬛",
};

const ENTRY_TINT: Record<TocEntryKind, string | undefined> = {
  dialogue: undefined,
  choice: "var(--mss-pill-choice-ink)",
  condition: "var(--mss-pill-condition-ink)",
  function: "var(--mss-pill-pos-ink)",
  jump: "var(--mss-pill-portal-ink)",
  end: "var(--mss-pill-neg-ink)",
  comment: undefined,
  raw: undefined,
};

/**
 * Scrollable, click-to-teleport outline of the open script: one collapsible
 * block per `~ section` listing its beats, choice hubs, gates and terminals.
 * Rows are pure navigation — they move the canvas camera, they never edit.
 */
export function TableOfContentsPanel({
  sections,
  activeNodeId,
  isSectionExpanded,
  onSelect,
}: TableOfContentsPanelProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const total = useMemo(
    () => sections.reduce((sum, section) => sum + section.entries.length, 0),
    [sections]
  );

  const toggle = (uid: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) {
        next.delete(uid);
      } else {
        next.add(uid);
      }
      return next;
    });

  return (
    <AnimatePresence>
      {sections.length > 0 && (
    <m.nav
      key="toc-panel"
      aria-label="Table of contents"
      data-testid="mss-toc"
      variants={PANEL_LEFT_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={DRAWER_TRANSITION}
      className={`${GLASS_CARD} flex w-full flex-col`}
      style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
    >
      <div
        className="px-2 pt-2 text-[10px] font-semibold uppercase tracking-wider"
        style={{ color: "var(--mss-ink-muted)" }}
      >
        Table of Contents · {total}
      </div>
      <div className="mss-scroll max-h-[340px] overflow-y-auto p-1.5">
        {sections.map((section) => {
          const isHidden = collapsed.has(section.sectionUid);
          const expanded = isSectionExpanded(section.sectionUid);
          const isActiveSection =
            activeNodeId === section.nodeId ||
            section.entries.some((entry) => entry.nodeId === activeNodeId);
          return (
            <div key={section.sectionUid} className="mb-1 last:mb-0">
              <div className="flex items-center gap-1">
                <m.button
                  type="button"
                  aria-label={`${isHidden ? "Expand" : "Collapse"} ${section.title} in contents`}
                  onClick={() => toggle(section.sectionUid)}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill shrink-0 rounded px-1 text-[10px] font-bold leading-none"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  {isHidden ? "▸" : "▾"}
                </m.button>
                <button
                  type="button"
                  data-testid="mss-toc-section"
                  onClick={() =>
                    onSelect({
                      nodeId: section.nodeId,
                      sectionUid: section.sectionUid,
                    })
                  }
                  className={`min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left text-[11px] font-semibold hover:opacity-80 ${
                    activeNodeId === section.nodeId ? "bg-black/5" : ""
                  }`}
                  style={
                    isActiveSection
                      ? { color: "var(--mss-cta)" }
                      : undefined
                  }
                >
                  ~ {section.title}
                  {section.isStart && (
                    <span
                      className="ml-1 text-[9px] font-bold uppercase"
                      style={{ color: "var(--mss-pill-pos-ink)" }}
                    >
                      start
                    </span>
                  )}
                  <span
                    className="ml-1 font-normal"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    ({section.beatCount})
                  </span>
                </button>
              </div>

              {!isHidden && (
                <ul className="ml-4 mt-0.5 space-y-px border-l pl-1" style={{ borderColor: "var(--mss-border)" }}>
                  {section.entries.map((entry: TocEntry) => {
                    const active = activeNodeId === entry.nodeId;
                    return (
                      <li key={entry.nodeId}>
                        <button
                          type="button"
                          data-testid="mss-toc-entry"
                          data-active={active ? "true" : undefined}
                          title={entry.detail ? `${entry.label} · ${entry.detail}` : entry.label}
                          onClick={() =>
                            onSelect({
                              nodeId: entry.nodeId,
                              sectionUid: section.sectionUid,
                            })
                          }
                          className={`flex w-full items-baseline gap-1 rounded px-1 py-0.5 text-left text-[10px] hover:opacity-80 ${
                            active ? "ring-1 ring-indigo-500" : ""
                          } ${active ? "bg-black/5" : ""}`}
                          style={{
                            opacity: expanded ? 1 : 0.55,
                            color: ENTRY_TINT[entry.kind] ?? "var(--mss-ink)",
                          }}
                        >
                          <span aria-hidden className="shrink-0">
                            {ENTRY_ICON[entry.kind]}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                          {(entry.extraLines ?? 0) > 0 && (
                            <span
                              data-testid="mss-toc-extra-lines"
                              className="shrink-0 rounded-full border px-1 text-[8px] font-semibold"
                              style={{
                                borderColor: "var(--mss-border)",
                                color: "var(--mss-ink-muted)",
                              }}
                            >
                              +{entry.extraLines} line{entry.extraLines === 1 ? "" : "s"}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                  {section.entries.length === 0 && (
                    <li
                      className="px-1 py-0.5 text-[10px] italic"
                      style={{ color: "var(--mss-ink-muted)" }}
                    >
                      empty section
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </m.nav>
      )}
    </AnimatePresence>
  );
}
