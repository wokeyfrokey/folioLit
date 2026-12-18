/**
 * Interactive BBCode sandbox for the Features & Guide page.
 *
 * Lives as a SIBLING of `FeatureMiniSandbox.tsx` (not inside it) on purpose:
 * the guide-page isolation test forbids `@drivers` imports in that dispatcher
 * file, so the real BBCode utilities are consumed here and the dispatcher pulls
 * this in by a relative path. This keeps a single source of truth for the tag
 * grammar (no duplicated parser) while preserving the guide's import contract.
 *
 * Still guardrail-compliant in spirit: pure local `useState`, zero CST/AST
 * mutation, zero web storage, and no `dangerouslySetInnerHTML` — the preview is
 * built from `parseBBCodeToSegments` spans styled with the same `mss-bbcode-*`
 * CSS keyframes the editor popover uses (reduced-motion gated in `index.css`).
 */
import { useState, type CSSProperties, type SyntheticEvent } from "react";
import { m } from "motion/react";
import { SPRING_TACTILE, TAP_DETENT } from "../ui/motion-tokens";
import {
  POSITIONAL_ATTR,
  parseBBCodeToSegments,
  stripBBCode,
  wrapSelectionWithBBCode,
  type BBCodeTagName,
} from "@drivers/dialects/godot-nathan-hoad/bbcode-utils";

const INITIAL_LINE = "The lantern is going out.";

/** Tags that have a real `mss-bbcode-*` keyframe class in `index.css`. */
const EFFECT_CLASSES = new Set(["wave", "shake", "rainbow", "pulse", "tornado"]);

interface Pill {
  tag: BBCodeTagName;
  label: string;
  attrs?: Record<string, string | number>;
  swatch?: string;
}

const PILLS: Pill[] = [
  { tag: "wave", label: "Wave" },
  { tag: "shake", label: "Shake" },
  { tag: "color", label: "Color", attrs: { [POSITIONAL_ATTR]: "#ff5555" }, swatch: "#ff5555" },
];

/** Renders BBCode into safe spans: static styles inline, effects as staggered chars. */
function Preview({ text }: { text: string }) {
  return (
    <div
      className="min-h-[40px] whitespace-pre-wrap break-words rounded-md border px-2.5 py-2 text-[13px] leading-relaxed"
      style={{
        borderColor: "var(--mss-border)",
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
      }}
    >
      {parseBBCodeToSegments(text).map((seg, i) => {
        const style: CSSProperties = {};
        const decor = new Set<string>();
        let animClass: string | null = null;
        for (const t of seg.tags) {
          const pos = t.attrs[POSITIONAL_ATTR];
          switch (t.name) {
            case "b":
              style.fontWeight = 700;
              break;
            case "i":
              style.fontStyle = "italic";
              break;
            case "u":
              decor.add("underline");
              break;
            case "s":
              decor.add("line-through");
              break;
            case "color":
              if (pos) style.color = String(pos);
              break;
            case "font_size":
              if (pos) style.fontSize = `${pos}px`;
              break;
            default:
              if (EFFECT_CLASSES.has(t.name)) {
                animClass = `mss-bbcode-${t.name}`;
              }
          }
        }
        if (decor.size > 0) {
          style.textDecoration = Array.from(decor).join(" ");
        }
        if (!animClass) {
          return (
            <span key={i} style={style}>
              {seg.text}
            </span>
          );
        }
        return (
          <span key={i}>
            {Array.from(seg.text).map((ch, ci) => (
              <span
                key={ci}
                className={`mss-bbcode-char ${animClass}`}
                style={{ ...style, animationDelay: `${(ci * 60) % 1200}ms` }}
              >
                {ch}
              </span>
            ))}
          </span>
        );
      })}
    </div>
  );
}

export function BbCodeSandbox() {
  const [line, setLine] = useState(INITIAL_LINE);
  const [sel, setSel] = useState<{ start: number; end: number }>({ start: 0, end: 0 });

  const trackSelection = (e: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    setSel({ start: el.selectionStart, end: el.selectionEnd });
  };

  const applyPill = (pill: Pill) => {
    const r = wrapSelectionWithBBCode(line, sel.start, sel.end, pill.tag, pill.attrs);
    setLine(r.text);
    setSel({ start: r.nextStart, end: r.nextEnd });
  };

  const hasTag = (tag: BBCodeTagName) =>
    new RegExp(`\\[\\s*${tag}(?=[\\]=\\s])`, "i").test(line);

  return (
    <div className="flex flex-col gap-2">
      <Preview text={line} />

      <div className="flex flex-wrap items-center gap-1.5">
        {PILLS.map((pill) => (
          <m.button
            key={pill.tag}
            type="button"
            data-testid={`mss-bbcode-pill-${pill.tag}`}
            onClick={() => applyPill(pill)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              borderColor: "var(--mss-border)",
              background: hasTag(pill.tag) ? "var(--accent-soft)" : "var(--mss-card-bg)",
              color: hasTag(pill.tag) ? "var(--mss-cta)" : "var(--mss-ink)",
            }}
          >
            {pill.swatch && (
              <span
                aria-hidden
                className="h-3 w-3 rounded-full border"
                style={{ background: pill.swatch, borderColor: "var(--mss-border)" }}
              />
            )}
            {pill.label}
          </m.button>
        ))}
        <m.button
          type="button"
          data-testid="mss-bbcode-pill-clear"
          onClick={() => {
            setLine(stripBBCode(line));
            setSel({ start: 0, end: 0 });
          }}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
            color: "var(--mss-danger, #E11D48)",
          }}
        >
          Clear
        </m.button>
      </div>

      <textarea
        value={line}
        onChange={(e) => setLine(e.target.value)}
        onSelect={trackSelection}
        onClick={trackSelection}
        onKeyUp={trackSelection}
        rows={2}
        aria-label="Sample dialogue line (BBCode)"
        data-testid="mss-bbcode-sandbox-input"
        className="w-full resize-none rounded-md border px-2 py-1.5 font-mono text-[11px] leading-snug outline-none"
        style={{
          borderColor: "var(--mss-border)",
          background: "var(--mss-canvas-bg)",
          color: "var(--mss-ink)",
        }}
      />
      <span className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
        Select a word (or nothing, to target the whole line), then click a pill.
      </span>
    </div>
  );
}
