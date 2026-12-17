import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import {
  MODAL_TRANSITION,
  MODAL_VARIANTS,
  ROW_TRANSITION,
  ROW_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";
import {
  FEATURE_CATEGORIES,
  FEATURE_TOTAL,
  FEATURES,
  type FeatureCategoryId,
  type FeatureItem,
} from "./features-catalog";
import { FeatureMiniSandbox } from "./FeatureMiniSandbox";

/**
 * Interactive, list-style Features & Guide overlay.
 *
 * A searchable, filterable, jump-anywhere checklist — NOT a scripted tour. Every
 * feature (folioLit + Nathan Hoad DM v4.2.0) is a standalone expandable row.
 *
 * Guardrails:
 *  - "Explored" progress is React state only (never persisted to any web storage).
 *  - Browsing, filtering, expanding or checking rows never touches the CST/AST, so
 *    the workspace `editedCount` is unchanged by visiting this page.
 *  - All motion runs through `m.*` under the app-wide
 *    `<MotionConfig reducedMotion="user">`.
 */

type CategoryFilter = FeatureCategoryId | "all";

interface FeaturesTutorialPageProps {
  open: boolean;
  onClose: () => void;
}

/** Stable keycap label; renders the combo as a chip. */
function Keycap({ combo }: { combo: string }) {
  return (
    <kbd
      className="mss-pill inline-flex items-center gap-0.5 px-1.5 py-0.5 font-mono text-[10px] font-semibold"
      style={{
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink-muted)",
        border: "1px solid var(--mss-border)",
      }}
    >
      {combo}
    </kbd>
  );
}

/** High-contrast before → after mini-diff using the shared diff tokens. */
function BeforeAfterPreview({ item }: { item: FeatureItem }) {
  if (!item.beforeAfter) {
    return null;
  }
  const { before, after } = item.beforeAfter;
  return (
    <div className="mt-1 overflow-hidden rounded-lg border" style={{ borderColor: "var(--mss-border)" }}>
      <pre className="mss-diff-del block whitespace-pre-wrap px-3 py-1.5 text-[12px] leading-snug">
        {before}
      </pre>
      <pre className="mss-diff-add block whitespace-pre-wrap px-3 py-1.5 text-[12px] leading-snug">
        {after}
      </pre>
    </div>
  );
}

/** Copy-to-clipboard with a non-permission fallback and visible confirmation. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path below */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function FeatureRow({
  item,
  explored,
  onToggleExplored,
}: {
  item: FeatureItem;
  explored: boolean;
  onToggleExplored: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    },
    []
  );

  const handleCopy = useCallback(async () => {
    if (!item.syntaxExample) return;
    const ok = await copyText(item.syntaxExample);
    if (ok) {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    }
  }, [item.syntaxExample]);

  return (
    <li
      data-testid={`mss-feature-row-${item.id}`}
      className="min-w-0 overflow-hidden rounded-xl border"
      style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)" }}
    >
      <div className="flex items-center gap-2.5 px-3 py-2">
        <input
          type="checkbox"
          data-testid={`mss-feature-check-${item.id}`}
          checked={explored}
          onChange={onToggleExplored}
          aria-label={`Mark "${item.title}" explored`}
          className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--mss-cta)]"
        />
        <m.button
          type="button"
          data-testid={`mss-feature-expand-${item.id}`}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="min-w-0 flex-1 text-sm font-medium" style={{ color: "var(--mss-ink)" }}>
            {item.title}
          </span>
          {item.badge && (
            <span
              className="mss-pill shrink-0 px-1.5 py-0.5 text-[10px] font-semibold"
              style={{
                background: "var(--mss-pill-pos-bg)",
                color: "var(--mss-pill-pos-ink)",
              }}
            >
              {item.badge}
            </span>
          )}
          {item.shortcut && <Keycap combo={item.shortcut} />}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
            className={`shrink-0 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </m.button>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <m.div
            data-testid={`mss-feature-detail-${item.id}`}
            initial="initial"
            animate="animate"
            exit="exit"
            variants={ROW_VARIANTS}
            transition={ROW_TRANSITION}
            className="px-3 pb-3"
          >
            <p className="text-[13px] leading-relaxed" style={{ color: "var(--mss-ink)" }}>
              {item.summary}
            </p>

            <FeatureMiniSandbox item={item} />

            <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--mss-ink-muted)" }}>
              <span className="font-semibold">How to try: </span>
              {item.howToTry}
            </p>

            {item.beforeAfter && <BeforeAfterPreview item={item} />}

            {item.syntaxExample && (
              <div
                className="mt-2 overflow-hidden rounded-lg border"
                style={{ borderColor: "var(--mss-border)" }}
              >
                <div
                  className="flex items-center justify-between border-b px-2.5 py-1"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <span
                    className="font-mono text-[10px] font-semibold uppercase tracking-wide"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    .dialogue
                  </span>
                  <m.button
                    type="button"
                    data-testid={`mss-feature-copy-${item.id}`}
                    onClick={() => {
                      void handleCopy();
                    }}
                    whileTap={TAP_DETENT}
                    transition={SPRING_TACTILE}
                    className="mss-pill px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      background: copied ? "var(--mss-pill-pos-bg)" : "var(--mss-cta)",
                      color: copied ? "var(--mss-pill-pos-ink)" : "var(--mss-cta-ink)",
                    }}
                  >
                    {copied ? "✓ Copied" : "Copy Syntax"}
                  </m.button>
                </div>
                <pre
                  data-testid={`mss-feature-syntax-${item.id}`}
                  className="block whitespace-pre-wrap px-3 py-2 font-mono text-[12px] leading-snug"
                  style={{ color: "var(--mss-ink)" }}
                >
                  {item.syntaxExample}
                </pre>
              </div>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </li>
  );
}

export function FeaturesTutorialPage({ open, onClose }: FeaturesTutorialPageProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [explored, setExplored] = useState<ReadonlySet<string>>(() => new Set());

  // Escape dismisses the page back to the canvas.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const toggleExplored = useCallback((id: string) => {
    setExplored((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FEATURES.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return [
        item.title,
        item.summary,
        item.howToTry,
        item.badge ?? "",
        item.shortcut ?? "",
        item.syntaxExample ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [query, category]);

  return (
    <AnimatePresence>
      {open && (
        <m.div
          data-testid="mss-features-page"
          role="dialog"
          aria-modal="true"
          aria-label="Features & Guide"
          className="fixed inset-0 z-50 flex items-stretch justify-center p-0 sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MODAL_TRANSITION}
          style={{ background: "color-mix(in srgb, var(--mss-canvas-bg) 70%, transparent)", backdropFilter: "blur(4px)" }}
          onClick={onClose}
        >
          <m.div
            className="mss-frosted flex h-full w-full max-w-4xl flex-col overflow-hidden border shadow-2xl sm:h-auto sm:max-h-full sm:rounded-2xl"
            style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)", color: "var(--mss-ink)" }}
            initial="initial"
            animate="animate"
            exit="exit"
            variants={MODAL_VARIANTS}
            transition={MODAL_TRANSITION}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sticky header: title, close, progress, search, category chips. */}
            <div className="shrink-0 border-b px-4 py-3" style={{ borderColor: "var(--mss-border)" }}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h1 className="text-base font-semibold">Features & Guide</h1>
                  <p className="text-[12px]" style={{ color: "var(--mss-ink-muted)" }}>
                    folioLit + Nathan Hoad Dialogue Manager v4.2.0
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    data-testid="mss-features-progress"
                    className="mss-pill px-2.5 py-1 text-xs font-semibold tabular-nums"
                    style={{
                      background: "var(--mss-pill-pos-bg)",
                      color: "var(--mss-pill-pos-ink)",
                    }}
                    aria-label={`${explored.size} of ${FEATURE_TOTAL} explored`}
                  >
                    {explored.size} / {FEATURE_TOTAL} explored
                  </span>
                  <m.button
                    type="button"
                    data-testid="mss-features-close"
                    onClick={onClose}
                    whileTap={TAP_DETENT}
                    transition={SPRING_TACTILE}
                    className="min-h-[30px] rounded-lg border px-2.5 py-1 text-xs font-medium"
                    style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
                  >
                    ← Back to Canvas
                  </m.button>
                </div>
              </div>

              <div className="mt-3 flex flex-col gap-2">
                <input
                  type="search"
                  data-testid="mss-features-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search features or syntax — split, comment, lasso, zen, do, => END…"
                  className="min-h-[36px] w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink)",
                  }}
                  aria-label="Search features"
                />
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
                  <FilterChip
                    active={category === "all"}
                    label="All"
                    onClick={() => setCategory("all")}
                  />
                  {FEATURE_CATEGORIES.map((c) => (
                    <FilterChip
                      key={c.id}
                      active={category === c.id}
                      label={c.label}
                      dataTestId={`mss-features-chip-${c.id}`}
                      onClick={() => setCategory(c.id)}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Scrollable accordion list. */}
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {visible.length === 0 ? (
                <p
                  data-testid="mss-features-empty"
                  className="py-10 text-center text-sm"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  No features match “{query}”.
                </p>
              ) : (
                <>
                  {FEATURE_CATEGORIES.map((c) => {
                    const items = visible.filter((i) => i.category === c.id);
                    if (items.length === 0) return null;
                    return (
                      <section key={c.id} className="mb-5" data-testid={`mss-features-section-${c.id}`}>
                        <h2
                          className="mb-2 text-[11px] font-bold uppercase tracking-wider"
                          style={{ color: "var(--mss-ink-muted)" }}
                        >
                          {c.label}
                        </h2>
                        <ul
                          data-testid="mss-features-list"
                          className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2"
                        >
                          {items.map((item) => (
                            <FeatureRow
                              key={item.id}
                              item={item}
                              explored={explored.has(item.id)}
                              onToggleExplored={() => toggleExplored(item.id)}
                            />
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </>
              )}
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}

function FilterChip({
  active,
  label,
  onClick,
  dataTestId,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  dataTestId?: string;
}) {
  return (
    <m.button
      type="button"
      data-testid={dataTestId}
      onClick={onClick}
      whileTap={TAP_DETENT}
      transition={SPRING_TACTILE}
      className="mss-pill min-h-[28px] px-2.5 py-1 text-xs font-medium"
      style={
        active
          ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
          : {
              background: "var(--mss-canvas-bg)",
              color: "var(--mss-ink-muted)",
              border: "1px solid var(--mss-border)",
            }
      }
    >
      {label}
    </m.button>
  );
}
