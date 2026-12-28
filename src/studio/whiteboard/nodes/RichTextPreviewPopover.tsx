/**
 * Floating BBCode preview + assisted toolbar for a dialogue line.
 *
 * Rendered through a portal so React Flow never intercepts its clicks, drags or
 * wheel-scroll (the host node's `nodrag nowheel` guards don't reach a body-level
 * portal). Edits are routed back up to the caller's `onApply`, which pushes them
 * straight into the AST mutation pipeline — so the live diff and undo/redo stay
 * in sync without this component knowing anything about history.
 *
 * The preview is built from `parseBBCodeToSegments` (never `dangerouslySetInnerHTML`):
 * static tags become inline styles, the animated tags become per-character spans
 * carrying the CSS keyframe classes defined in `src/index.css`.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BBCODE_TAG_DEFAULTS,
  POSITIONAL_ATTR,
  parseBBCodeToSegments,
  stripBBCode,
  toggleBBCodeOnSelection,
  updateBBCodeAttrs,
  wrapSelectionWithBBCode,
  type BBCodeTagName,
} from "@drivers/dialects/godot-nathan-hoad/bbcode-utils";
import { useViewportMode } from "../../hooks/useViewportMode";
import { BottomSheet } from "../../ui/BottomSheet";

export interface RichTextPreviewPopoverProps {
  /** Current (possibly BBCode-laden) line text. */
  text: string;
  /** Live textarea selection to wrap; empty range falls back to the whole line. */
  selection: { start: number; end: number };
  /** Screen rect of the trigger icon, used to anchor the card. */
  anchorRect: DOMRect;
  /** Commit a new line text plus the selection that should follow. */
  onApply: (nextText: string, selStart: number, selEnd: number) => void;
  onClose: () => void;
}

const STYLE_TAGS: { tag: BBCodeTagName; label: string; title: string }[] = [
  { tag: "b", label: "B", title: "Bold" },
  { tag: "i", label: "I", title: "Italic" },
  { tag: "u", label: "U", title: "Underline" },
  { tag: "s", label: "S", title: "Strikethrough" },
  { tag: "code", label: "Code", title: "Monospace" },
  { tag: "url", label: "URL", title: "Link" },
];

const ANIMATE_TAGS: { tag: BBCodeTagName; label: string }[] = [
  { tag: "wave", label: "Wave" },
  { tag: "tornado", label: "Tornado" },
  { tag: "shake", label: "Shake" },
  { tag: "fade", label: "Fade" },
  { tag: "rainbow", label: "Rainbow" },
  { tag: "pulse", label: "Pulse" },
];

const LAYOUT_TAGS: { tag: BBCodeTagName; label: string }[] = [
  { tag: "left", label: "Left" },
  { tag: "center", label: "Center" },
  { tag: "right", label: "Right" },
  { tag: "fill", label: "Fill" },
  { tag: "indent", label: "Indent" },
];

const COLOR_SWATCHES = [
  "#ff5555",
  "#ffd166",
  "#06d6a0",
  "#4f8ef7",
  "#c77dff",
  "#f472b6",
  "#1E2430",
  "#ffffff",
];

const FONT_SIZES = [16, 20, 24, 32, 48];

/** Sliders exposed per active parameterized tag. */
const TAG_PARAMS: Partial<Record<BBCodeTagName, { key: string; min: number; max: number; step: number }[]>> = {
  wave: [
    { key: "amp", min: 0, max: 100, step: 1 },
    { key: "freq", min: 0.5, max: 20, step: 0.5 },
  ],
  shake: [
    { key: "rate", min: 1, max: 50, step: 1 },
    { key: "level", min: 1, max: 20, step: 1 },
  ],
  pulse: [
    { key: "freq", min: 0.1, max: 10, step: 0.1 },
  ],
  tornado: [
    { key: "radius", min: 0, max: 40, step: 1 },
    { key: "freq", min: 0.1, max: 10, step: 0.1 },
  ],
  rainbow: [
    { key: "freq", min: 0.1, max: 5, step: 0.1 },
    { key: "sat", min: 0, max: 1, step: 0.05 },
    { key: "val", min: 0, max: 1, step: 0.05 },
  ],
  fade: [
    { key: "start", min: 0, max: 200, step: 1 },
    { key: "length", min: 1, max: 100, step: 1 },
  ],
  font_size: [{ key: POSITIONAL_ATTR, min: 8, max: 96, step: 1 }],
  outline_size: [{ key: POSITIONAL_ATTR, min: 0, max: 12, step: 1 }],
};

const ANIMATED: ReadonlySet<BBCodeTagName> = new Set<BBCodeTagName>([
  "wave",
  "tornado",
  "shake",
  "rainbow",
  "pulse",
]);

const BUTTON_BASE: React.CSSProperties = {
  borderColor: "var(--mss-border)",
  color: "var(--mss-ink)",
  background: "var(--mss-card-bg)",
};

function Button({
  active,
  onClick,
  title,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className="min-h-[38px] min-w-[40px] rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors md:min-h-0 md:min-w-[30px] md:rounded md:px-1.5 md:py-0.5 md:text-[11px]"
      style={
        active
          ? {
              borderColor: "var(--mss-cta)",
              background: "var(--accent-soft)",
              color: "var(--mss-cta)",
            }
          : BUTTON_BASE
      }
    >
      {children}
    </button>
  );
}

/** Reads the first occurrence's attrs for a tag (falls back to defaults). */
function attrsFor(
  text: string,
  tag: BBCodeTagName
): Record<string, string | number> {
  for (const seg of parseBBCodeToSegments(text)) {
    const hit = seg.tags.find((t) => t.name === tag);
    if (hit) {
      return { ...BBCODE_TAG_DEFAULTS[tag], ...hit.attrs };
    }
  }
  return { ...BBCODE_TAG_DEFAULTS[tag] };
}

/** Unwraps every instance of `tag` (removes its pair, keeps inner text). */
function unwrapTag(text: string, tag: BBCodeTagName): string {
  return text.replace(
    new RegExp(
      `\\[\\s*${tag}(?=[\\]=\\s])[^\\]]*\\]([\\s\\S]*?)\\[/\\s*${tag}\\s*\\]`,
      "gi"
    ),
    "$1"
  );
}

/** True when an opening `tag` is present in the text. */
function hasTagRef(text: string, tag: BBCodeTagName): boolean {
  return new RegExp(`\\[\\s*${tag}(?=[\\]=\\s])[^\\]]*\\]`, "i").test(text);
}

/**
 * Resolve a DOM text-node selection point to a raw offset in the BBCode string.
 * Each rendered span is stamped with `data-rs` = the raw index of its first
 * character, and because `parseBBCodeToSegments` guarantees every segment (and
 * every animated char) is a contiguous raw slice, `data-rs + offset` is the exact
 * character position in the source — no token re-walking required.
 */
function rawOffsetFor(node: Node | null, offset: number): number | null {
  if (!node) {
    return null;
  }
  const el = node.nodeType === 3 ? node.parentElement : (node as Element);
  const host = el?.closest?.("[data-rs]") as HTMLElement | null;
  if (!host) {
    return null;
  }
  const base = Number(host.getAttribute("data-rs"));
  return Number.isFinite(base) ? base + offset : null;
}

/**
 * Renders the preview line: static tags become inline styles on a span, the
 * animated/fade tags become per-character spans whose delay + duration create
 * the travelling motion, and alignment/indent becomes a block wrapper.
 *
 * Shared with the beat-card Eye "rendered" mode so the popover preview and the
 * on-card live preview are guaranteed pixel-identical (one parser, one
 * style map, no dangerouslySetInnerHTML anywhere).
 */
export function BBCodePreview({
  text,
  textClass = "text-sm",
}: {
  text: string;
  textClass?: string;
}) {
  const segments = useMemo(() => parseBBCodeToSegments(text), [text]);
  let absolute = 0; // running character index across the whole line (for fade)

  const rendered = segments.map((seg, si) => {
    const base: React.CSSProperties = {};
    const decorations = new Set<string>();
    let align: string | undefined;
    let indent = false;
    let animated: BBCodeTagName | null = null;
    let fade: { start: number; length: number } | null = null;
    let stroke: string | null = null;
    let strokeColor: string | null = null;

    for (const t of seg.tags) {
      const pos = t.attrs[POSITIONAL_ATTR];
      switch (t.name) {
        case "b":
          base.fontWeight = 700;
          break;
        case "i":
          base.fontStyle = "italic";
          break;
        case "u":
          decorations.add("underline");
          break;
        case "s":
          decorations.add("line-through");
          break;
        case "code":
          base.fontFamily = "ui-monospace, monospace";
          break;
        case "color":
          if (pos) base.color = String(pos);
          break;
        case "fgcolor":
          if (pos) base.color = String(pos);
          break;
        case "bgcolor":
          if (pos) base.backgroundColor = String(pos);
          break;
        case "font_size":
          if (pos) base.fontSize = `${pos}px`;
          break;
        case "outline_size":
          if (pos) stroke = `${pos}px`;
          break;
        case "outline_color":
          if (pos) strokeColor = String(pos);
          break;
        case "url":
          decorations.add("underline");
          base.color = "var(--mss-cta)";
          break;
        case "left":
          align = "left";
          break;
        case "center":
          align = "center";
          break;
        case "right":
          align = "right";
          break;
        case "fill":
          align = "justify";
          break;
        case "indent":
          indent = true;
          break;
        case "fade":
          fade = {
            start: Number(t.attrs.start ?? 0),
            length: Number(t.attrs.length ?? 10),
          };
          break;
        default:
          if (ANIMATED.has(t.name)) {
            animated = t.name;
          }
      }
    }
    if (decorations.size > 0) {
      base.textDecoration = Array.from(decorations).join(" ");
    }
    if (stroke && strokeColor) {
      (base as Record<string, string>).WebkitTextStroke = `${stroke} ${strokeColor}`;
    }

    const isMotion = animated !== null || fade !== null;
    if (!isMotion) {
      const inner = (
        <span style={base} data-rs={seg.start}>
          {seg.text}
        </span>
      );
      absolute += seg.text.length;
      return wrapBlock(inner, align, indent, si);
    }

    const chars = Array.from(seg.text);
    const body = chars.map((ch, ci) => {
      const idx = absolute + ci;
      const style: React.CSSProperties = { ...base };
      const classes = ["mss-bbcode-char"];
      if (animated) {
        classes.push(`mss-bbcode-${animated}`);
        const attrs = seg.tags.find((t) => t.name === animated)!.attrs;
        const freq = Number(attrs.freq ?? (animated === "shake" ? attrs.rate : 1)) || 1;
        style.animationDuration =
          animated === "shake" ? `${(60 / Math.max(1, freq)).toFixed(0)}ms` : `${(2000 / freq).toFixed(0)}ms`;
        style.animationDelay = `${(ci * 60) % 1200}ms`;
      }
      if (fade) {
        const rel = idx - fade.start;
        style.opacity =
          rel <= 0 ? 0 : rel >= fade.length ? 1 : Number((rel / fade.length).toFixed(3));
      }
      return (
        <span key={ci} data-rs={seg.start + ci} className={classes.join(" ")} style={style}>
          {ch}
        </span>
      );
    });
    absolute += chars.length;
    return wrapBlock(<>{body}</>, align, indent, si);
  });

  return (
    <div className={`whitespace-pre-wrap break-words ${textClass} leading-relaxed`} style={{ color: "var(--mss-ink)" }}>
      {rendered}
    </div>
  );
}

function wrapBlock(
  node: React.ReactNode,
  align: string | undefined,
  indent: boolean,
  key: number
): React.ReactNode {
  if (align || indent) {
    return (
      <div
        key={key}
        style={{
          textAlign: align as React.CSSProperties["textAlign"],
          paddingLeft: indent ? "1.5em" : undefined,
        }}
      >
        {node}
      </div>
    );
  }
  return <React.Fragment key={key}>{node}</React.Fragment>;
}

type Tab = "style" | "animate" | "layout";

export function RichTextPreviewPopover({
  text,
  selection,
  anchorRect,
  onApply,
  onClose,
}: RichTextPreviewPopoverProps) {
  const { isMobile } = useViewportMode();
  const [tab, setTab] = useState<Tab>("style");
  const [focusTag, setFocusTag] = useState<BBCodeTagName | null>(null);
  const [hex, setHex] = useState<string>(attrsFor(text, "color")[POSITIONAL_ATTR] ? String(attrsFor(text, "color")[POSITIONAL_ATTR]) : "#ff5555");
  const [urlValue, setUrlValue] = useState<string>("");
  // Selection made *inside* the live preview (mapped back to raw offsets); when
  // present it overrides the background textarea caret for toolbar actions.
  const [previewSel, setPreviewSel] = useState<{ start: number; end: number } | null>(
    null
  );
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Close on Escape or a click anywhere outside the card (desktop/tablet; BottomSheet owns backdrop on mobile).
  useEffect(() => {
    if (isMobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, [onClose, isMobile]);

  // The range the toolbar acts on: a preview highlight wins, else the caret the
  // host passed in (empty ⇒ the whole line, per `toggleBBCodeOnSelection`).
  const activeRange = previewSel ?? selection;

  // Map a DOM text selection inside the preview back to raw offsets in `text`
  // using the `data-rs` (raw start) stamps the preview spans carry.
  const capturePreviewSelection = () => {
    const domSel = window.getSelection();
    if (!domSel || domSel.rangeCount === 0) {
      return;
    }
    if (domSel.isCollapsed) {
      setPreviewSel(null);
      return;
    }
    const start = rawOffsetFor(domSel.anchorNode, domSel.anchorOffset);
    const end = rawOffsetFor(domSel.focusNode, domSel.focusOffset);
    if (start !== null && end !== null && start !== end) {
      setPreviewSel({ start: Math.min(start, end), end: Math.max(start, end) });
    }
  };

  const wrap = (tag: BBCodeTagName, attrs?: Record<string, string | number>) => {
    const { text: next, nextStart, nextEnd } = toggleBBCodeOnSelection(
      text,
      activeRange.start,
      activeRange.end,
      tag,
      attrs
    );
    onApply(next, nextStart, nextEnd);
    setFocusTag(tag);
    setPreviewSel(null);
  };

  // Animate pills: toggling the same effect off also clears its slider focus.
  const toggleEffect = (tag: BBCodeTagName) => {
    const already =
      previewSel === null && hasTagRef(text, tag) && selection.start === selection.end;
    const { text: next, nextStart, nextEnd } = toggleBBCodeOnSelection(
      text,
      activeRange.start,
      activeRange.end,
      tag
    );
    onApply(next, nextStart, nextEnd);
    setFocusTag(already ? null : tag);
    setPreviewSel(null);
  };

  const hasTag = (tag: BBCodeTagName) => hasTagRef(text, tag);

  const updateAttr = (tag: BBCodeTagName, key: string, value: string | number) => {
    const merged = { ...attrsFor(text, tag), [key]: value };
    onApply(updateBBCodeAttrs(text, tag, merged), selection.start, selection.end);
  };

  const CARD_W = 300;
  // Anchor the card beside the line, flipping below the trigger when there is
  // not enough room above (a card near the canvas top would otherwise be
  // pushed off-screen and unreachable).
  const above = anchorRect.top >= 440;
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1200;
  const pos = {
    top: above ? anchorRect.top - 8 : anchorRect.bottom + 8,
    left: Math.max(8, Math.min(anchorRect.left, viewportW - CARD_W - 8)),
  };

  const params = focusTag ? TAG_PARAMS[focusTag] : undefined;

  const innerContent = (
    <>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: "var(--mss-ink-muted)" }}>
          Rich text preview
        </span>
        <button
          type="button"
          aria-label="Close preview"
          data-testid="mss-bbcode-close"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded text-sm leading-none opacity-60 hover:opacity-100 md:h-auto md:w-auto md:text-[12px]"
        >
          ×
        </button>
      </div>

      {/* Live preview surface — selectable: highlight words here to target them */}
      <div
        data-testid="mss-bbcode-preview"
        onMouseUp={capturePreviewSelection}
        onTouchEnd={capturePreviewSelection}
        className="mb-1 min-h-[52px] cursor-text rounded-lg border p-2 select-text"
        style={{
          borderColor: "var(--mss-border)",
          background: "color-mix(in srgb, var(--mss-ink) 4%, transparent)",
          userSelect: "text",
        }}
      >
        <BBCodePreview text={text} />
      </div>
      <p
        className="mb-2 text-[9px]"
        style={{ color: previewSel ? "var(--mss-cta)" : "var(--mss-ink-muted)" }}
      >
        {previewSel
          ? `Wrapping ${previewSel.end - previewSel.start} selected char(s).`
          : "Highlight words above (or select in the line) to target them — click a pill again to toggle it off."}
      </p>

      {/* Mini tabs */}
      <div className="mb-2 flex gap-1.5 border-b pb-1.5 md:gap-1 md:pb-1" style={{ borderColor: "var(--mss-border)" }}>
        {(["style", "animate", "layout"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className="min-h-[38px] flex-1 rounded-full px-3 py-1 text-xs font-semibold capitalize md:min-h-0 md:flex-none md:rounded md:px-2 md:py-0.5 md:text-[11px]"
            style={
              tab === t
                ? { background: "var(--accent-soft)", color: "var(--mss-cta)" }
                : { color: "var(--mss-ink-muted)" }
            }
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "style" && (
        <div className="space-y-2 md:space-y-1.5">
          <div className="flex flex-wrap gap-1.5 md:gap-1">
            {STYLE_TAGS.map((s) => (
              <Button
                key={s.tag}
                title={s.title}
                active={hasTag(s.tag)}
                onClick={() =>
                  s.tag === "url"
                    ? wrap("url", { [POSITIONAL_ATTR]: urlValue || "https://" })
                    : wrap(s.tag)
                }
              >
                {s.label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 md:gap-1">
            <span className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
              Size
            </span>
            {FONT_SIZES.map((n) => (
              <Button key={n} active={String(attrsFor(text, "font_size")[POSITIONAL_ATTR]) === String(n)} onClick={() => wrap("font_size", { [POSITIONAL_ATTR]: n })}>
                {n}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 md:gap-1">
            {COLOR_SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => wrap("color", { [POSITIONAL_ATTR]: c })}
                className="h-7 w-7 rounded-md border md:h-5 md:w-5 md:rounded"
                style={{ background: c, borderColor: "var(--mss-border)" }}
              />
            ))}
            <input
              type="text"
              value={hex}
              aria-label="Custom hex color"
              onChange={(e) => setHex(e.target.value)}
              className="w-20 rounded border px-1.5 py-1 text-xs outline-none md:w-16 md:px-1 md:py-0.5 md:text-[10px]"
              style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)", color: "var(--mss-ink)" }}
            />
            <Button onClick={() => wrap("color", { [POSITIONAL_ATTR]: hex })}>Apply</Button>
          </div>
        </div>
      )}

      {tab === "animate" && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5 md:gap-1">
            {ANIMATE_TAGS.map((a) => (
              <Button key={a.tag} active={hasTag(a.tag)} onClick={() => toggleEffect(a.tag)}>
                {a.label}
              </Button>
            ))}
          </div>
        </div>
      )}

      {tab === "layout" && (
        <div className="flex flex-wrap gap-1.5 md:gap-1">
          {LAYOUT_TAGS.map((l) => (
            <Button key={l.tag} active={hasTag(l.tag)} onClick={() => toggleLayout(l.tag, text, activeRange, onApply)}>
              {l.label}
            </Button>
          ))}
        </div>
      )}

      {/* Live parameter row for the focused parameterized tag */}
      {params && params.length > 0 && (
        <div className="mt-2 space-y-2 rounded-lg border p-2 md:space-y-1 md:p-1.5" style={{ borderColor: "var(--mss-border)" }}>
          <div className="text-[9px] font-bold uppercase" style={{ color: "var(--mss-ink-muted)" }}>
            {focusTag} parameters
          </div>
          {params.map((p) => {
            const current = Number(attrsFor(text, focusTag!)[p.key] ?? 0);
            return (
              <label key={p.key} className="flex items-center gap-2 text-xs md:gap-1 md:text-[10px]">
                <span className="w-12 shrink-0 md:w-10" style={{ color: "var(--mss-ink-muted)" }}>
                  {p.key === POSITIONAL_ATTR ? "size" : p.key}
                </span>
                <input
                  type="range"
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={Number.isFinite(current) ? current : p.min}
                  onChange={(e) => updateAttr(focusTag!, p.key, Number(e.target.value))}
                  className="h-7 min-w-0 flex-1 md:h-auto"
                />
                <input
                  type="number"
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={Number.isFinite(current) ? current : p.min}
                  onChange={(e) => updateAttr(focusTag!, p.key, Number(e.target.value))}
                  className="w-14 shrink-0 rounded border px-1.5 py-1 text-xs outline-none md:w-12 md:px-1 md:py-0.5 md:text-[10px]"
                  style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)", color: "var(--mss-ink)" }}
                />
              </label>
            );
          })}
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2 md:mt-2">
        {tab === "style" ? (
          <input
            type="text"
            value={urlValue}
            placeholder="url target"
            aria-label="URL target"
            onChange={(e) => setUrlValue(e.target.value)}
            className="min-w-0 flex-1 rounded border px-2 py-1.5 text-xs outline-none md:px-1.5 md:py-0.5 md:text-[10px]"
            style={{ borderColor: "var(--mss-border)", background: "var(--mss-card-bg)", color: "var(--mss-ink)" }}
          />
        ) : (
          <span />
        )}
        <button
          type="button"
          aria-label="Clear all BBCode"
          data-testid="mss-bbcode-clear"
          onClick={() => onApply(stripBBCode(text), 0, 0)}
          className="min-h-[38px] shrink-0 rounded border px-3 py-1 text-xs font-semibold md:min-h-0 md:px-2 md:py-0.5 md:text-[10px]"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-danger, #E11D48)" }}
        >
          Clear BBCode
        </button>
      </div>
    </>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel="Rich text preview"
        testId="mss-bbcode-popover"
        onClose={onClose}
      >
        <div ref={cardRef} className="px-4 pb-4">
          {innerContent}
        </div>
      </BottomSheet>
    );
  }

  return createPortal(
    <div
      ref={cardRef}
      data-testid="mss-bbcode-popover"
      className={`fixed z-[60] w-[300px] max-w-[calc(100vw-16px)] ${above ? "-translate-y-full" : ""} rounded-xl border p-2.5 shadow-xl`}
      style={{
        top: pos.top,
        left: pos.left,
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
    >
      {innerContent}
    </div>,
    document.body
  );
}

/** Layout tags are block-level: toggle wraps the whole line, not the selection. */
function toggleLayout(
  tag: BBCodeTagName,
  text: string,
  selection: { start: number; end: number },
  onApply: (next: string, s: number, e: number) => void
) {
  const re = new RegExp(`\\[\\s*${tag}(?=[\\]=\\s])[^\\]]*\\]([\\s\\S]*?)\\[/\\s*${tag}\\s*\\]`, "i");
  if (re.test(text)) {
    onApply(unwrapTag(text, tag), selection.start, selection.start);
    return;
  }
  const { text: next, nextStart, nextEnd } = wrapSelectionWithBBCode(text, 0, text.length, tag);
  onApply(next, nextStart, nextEnd);
}
