import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, m } from "motion/react";
import {
  ROW_TRANSITION,
  ROW_VARIANTS,
  SOCKET_REJECT_SHAKE_KEYFRAMES,
  SOCKET_REJECT_TRANSITION,
  SOCKET_SNAP_PULSE_KEYFRAMES,
  SOCKET_SNAP_TRANSITION,
  SOCKET_WIGGLE_KEYFRAMES,
  SOCKET_WIGGLE_TRANSITION,
  SPRING_GENTLE,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";
import type { FeatureItem } from "./features-catalog";
import { BbCodeSandbox } from "./BbCodeSandbox";

/**
 * Isolated interactive mini-sandboxes for `FeaturesTutorialPage`.
 *
 * Guardrails:
 *  - Pure local React `useState` only: zero CST/AST mutations, zero web storage.
 *  - Zero imports from `@xyflow/react`, `@core`, `@drivers`, or `@octokit`.
 *  - All animations use `m.*` from `motion/react` + `src/studio/ui/motion-tokens.ts`
 *    under the app-wide `<LazyMotion features={domAnimation} strict>`.
 */

interface SandboxProps {
  item: FeatureItem;
}

/* ---------------------------------------------------------------------------
 * 1. SelectionSandbox (Select · Box / Lasso)
 * ------------------------------------------------------------------------- */
function SelectionSandbox() {
  const [mode, setMode] = useState<"box" | "lasso">("box");
  const [dragging, setDragging] = useState(false);
  const [startPt, setStartPt] = useState<{ x: number; y: number } | null>(null);
  const [points, setPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [selectedIds, setSelectedIds] = useState<number[]>([1, 2]);

  const nodes = [
    { id: 1, x: 42, y: 34, label: "~ start" },
    { id: 2, x: 132, y: 58, label: "Jas: Hey" },
    { id: 3, x: 226, y: 32, label: "=> END" },
  ];

  const computeRelative = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const pt = computeRelative(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    setStartPt(pt);
    setPoints([pt]);
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragging || !startPt) return;
    const pt = computeRelative(e);
    setPoints((prev) => [...prev, pt]);
    const minX = Math.min(startPt.x, pt.x);
    const maxX = Math.max(startPt.x, pt.x);
    const minY = Math.min(startPt.y, pt.y);
    const maxY = Math.max(startPt.y, pt.y);
    const hits = nodes
      .filter((n) => n.x >= minX - 24 && n.x <= maxX + 24 && n.y >= minY - 14 && n.y <= maxY + 14)
      .map((n) => n.id);
    setSelectedIds(hits);
  };

  const handlePointerUp = () => {
    setDragging(false);
    setStartPt(null);
    setPoints([]);
  };

  const endPt = points[points.length - 1] ?? startPt;
  const boxRect =
    mode === "box" && dragging && startPt && endPt
      ? {
          x: Math.min(startPt.x, endPt.x),
          y: Math.min(startPt.y, endPt.y),
          w: Math.max(4, Math.abs(endPt.x - startPt.x)),
          h: Math.max(4, Math.abs(endPt.y - startPt.y)),
        }
      : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <m.button
            type="button"
            data-testid="mss-sandbox-selection-toggle"
            onClick={() => setMode((m0) => (m0 === "box" ? "lasso" : "box"))}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
              borderColor: "var(--mss-border)",
            }}
          >
            Mode: {mode === "box" ? "Box" : "Lasso"}
          </m.button>
          <m.button
            type="button"
            onClick={() => setMode((m0) => (m0 === "box" ? "lasso" : "box"))}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            style={{
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink-muted)",
              borderColor: "var(--mss-border)",
            }}
            title="Cycle Box / Lasso"
          >
            V
          </m.button>
        </div>
        <span
          data-testid="mss-sandbox-selection-count"
          className="text-[11px] font-semibold tabular-nums"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          Selected: {selectedIds.length}
        </span>
      </div>

      <svg
        viewBox="0 0 280 86"
        className="h-[86px] w-full cursor-crosshair select-none rounded-md border"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <defs>
          <pattern id="mss-mini-dots" width="14" height="14" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="0.9" fill="currentColor" opacity="0.2" />
          </pattern>
        </defs>
        <rect width="280" height="86" fill="url(#mss-mini-dots)" />

        {nodes.map((node) => {
          const isSelected = selectedIds.includes(node.id);
          return (
            <g
              key={node.id}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedIds((prev) =>
                  prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id]
                );
              }}
              className="cursor-pointer"
            >
              <rect
                x={node.x - 28}
                y={node.y - 13}
                width="56"
                height="26"
                rx="6"
                fill="var(--mss-card-bg)"
                stroke={isSelected ? "var(--mss-cta)" : "var(--mss-border)"}
                strokeWidth={isSelected ? 2 : 1}
              />
              <text
                x={node.x}
                y={node.y + 3}
                textAnchor="middle"
                fontSize="9"
                fontFamily="monospace"
                fill="var(--mss-ink)"
              >
                {node.label}
              </text>
            </g>
          );
        })}

        {boxRect && (
          <rect
            x={boxRect.x}
            y={boxRect.y}
            width={boxRect.w}
            height={boxRect.h}
            rx="2"
            fill="var(--mss-cta)"
            fillOpacity="0.14"
            stroke="var(--mss-cta)"
            strokeWidth="1.5"
            strokeDasharray="3 2"
          />
        )}
        {mode === "lasso" && dragging && points.length > 1 && (
          <polygon
            points={points.map((p) => `${p.x},${p.y}`).join(" ")}
            fill="var(--mss-cta)"
            fillOpacity="0.14"
            stroke="var(--mss-cta)"
            strokeWidth="1.5"
          />
        )}
      </svg>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 2. ZenModeSandbox (Zen Focus Mode)
 * ------------------------------------------------------------------------- */
function ZenModeSandbox() {
  const [zen, setZen] = useState(false);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <m.button
          type="button"
          data-testid="mss-sandbox-zen-toggle"
          onClick={() => setZen((z) => !z)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2.5 py-0.5 text-[11px] font-semibold"
          style={{
            background: zen ? "var(--mss-pill-pos-bg)" : "var(--mss-cta)",
            color: zen ? "var(--mss-pill-pos-ink)" : "var(--mss-cta-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          {zen ? "Exit Zen (Ctrl+\\)" : "Enter Zen (Ctrl+\\)"}
        </m.button>
        <span className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
          {zen ? "Chrome hidden" : "Full workspace"}
        </span>
      </div>

      <div
        className="relative h-[92px] overflow-hidden rounded-md border"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
        }}
      >
        <m.div
          data-testid="mss-sandbox-zen-topbar"
          animate={{ y: zen ? -28 : 0, opacity: zen ? 0 : 1 }}
          transition={SPRING_GENTLE}
          className="absolute inset-x-0 top-0 flex h-6 items-center justify-between border-b px-2 text-[10px] font-semibold"
          style={{
            background: "var(--mss-card-bg)",
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          <span>TopBar · main</span>
          <span>Publish</span>
        </m.div>

        <m.div
          data-testid="mss-sandbox-zen-rail"
          animate={{ x: zen ? -76 : 0, opacity: zen ? 0 : 1 }}
          transition={SPRING_GENTLE}
          className="absolute bottom-0 left-0 top-6 flex w-16 flex-col gap-1 border-r p-1.5 text-[9px]"
          style={{
            background: "var(--mss-card-bg)",
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          <span>Default</span>
          <span>intro.dlg</span>
        </m.div>

        <div className="flex h-full items-center justify-center">
          <div
            className="rounded-lg border px-3 py-1.5 font-mono text-[11px] shadow-xs"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            Jas: Just the script.
          </div>
        </div>

        <AnimatePresence>
          {zen && (
            <m.button
              type="button"
              data-testid="mss-sandbox-zen-return"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={SPRING_TACTILE}
              onClick={() => setZen(false)}
              className="mss-pill absolute bottom-2 left-2 border px-2 py-0.5 text-[10px] font-semibold shadow-sm"
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              Show Chrome
            </m.button>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 3. TactileSocketSandbox (Tactile Sockets)
 * ------------------------------------------------------------------------- */
function TactileSocketSandbox() {
  const [status, setStatus] = useState<"idle" | "valid" | "invalid">("idle");
  const [pulseCount, setPulseCount] = useState(0);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <m.button
          type="button"
          data-testid="mss-sandbox-socket-valid"
          onClick={() => {
            setStatus("valid");
            setPulseCount((c) => c + 1);
          }}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{
            background: "var(--mss-pill-pos-bg)",
            color: "var(--mss-pill-pos-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          Simulate Valid Snap
        </m.button>
        <m.button
          type="button"
          data-testid="mss-sandbox-socket-invalid"
          onClick={() => {
            setStatus("invalid");
            setPulseCount((c) => c + 1);
          }}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          Simulate Invalid Drop
        </m.button>
      </div>

      <div
        className="flex items-center justify-between gap-2 rounded-md border px-3 py-2.5"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <div
            className="rounded-md border px-2 py-1 font-mono text-[11px]"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            Beat A
          </div>
          <m.div
            whileHover={SOCKET_WIGGLE_KEYFRAMES}
            transition={SOCKET_WIGGLE_TRANSITION}
            title="32×32px hitbox"
            className="flex h-8 w-8 cursor-grab items-center justify-center rounded-full border border-dashed"
            style={{ borderColor: "var(--mss-border)" }}
          >
            <span
              className="h-3 w-3 rounded-full"
              style={{ background: "var(--mss-cta)" }}
            />
          </m.div>
        </div>

        <div
          className="h-0.5 flex-1 transition-colors duration-200"
          style={{
            background:
              status === "valid"
                ? "#16a34a"
                : status === "invalid"
                  ? "#e11d48"
                  : "var(--mss-border)",
          }}
        />

        <div className="flex items-center gap-1.5">
          <m.div
            key={`${status}-${pulseCount}`}
            animate={
              status === "valid"
                ? SOCKET_SNAP_PULSE_KEYFRAMES
                : status === "invalid"
                  ? SOCKET_REJECT_SHAKE_KEYFRAMES
                  : { x: 0, scale: 1 }
            }
            transition={
              status === "valid"
                ? SOCKET_SNAP_TRANSITION
                : status === "invalid"
                  ? SOCKET_REJECT_TRANSITION
                  : undefined
            }
            className="flex h-8 w-8 items-center justify-center rounded-full border border-dashed"
            style={{
              borderColor:
                status === "valid"
                  ? "#16a34a"
                  : status === "invalid"
                    ? "#e11d48"
                    : "var(--mss-border)",
            }}
          >
            <span
              className="h-3 w-3 rounded-full"
              style={{
                background:
                  status === "valid"
                    ? "#16a34a"
                    : status === "invalid"
                      ? "#e11d48"
                      : "var(--mss-ink-muted)",
              }}
            />
          </m.div>
          <div
            className="rounded-md border px-2 py-1 font-mono text-[11px]"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            {status === "invalid" ? "Self (Rejected)" : "Beat B"}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 4. NodeLayoutSandbox (Movable Nodes & Rearranger, Table of Contents)
 * ------------------------------------------------------------------------- */
function NodeLayoutSandbox({ item }: SandboxProps) {
  const isToc = item.id === "toc";
  const [tidied, setTidied] = useState(false);
  const [focusedId, setFocusedId] = useState<string>("b1");

  const tocEntries = [
    { id: "b1", label: "~ start" },
    { id: "b2", label: "Jas: Hello there." },
    { id: "b3", label: "=> END" },
  ];

  if (isToc) {
    return (
      <div className="grid grid-cols-[115px_1fr] gap-2">
        <div
          className="flex flex-col gap-1 rounded-md border p-1.5"
          style={{
            background: "var(--mss-canvas-bg)",
            borderColor: "var(--mss-border)",
          }}
        >
          {tocEntries.map((entry) => {
            const active = focusedId === entry.id;
            return (
              <m.button
                key={entry.id}
                type="button"
                onClick={() => setFocusedId(entry.id)}
                whileTap={TAP_DETENT}
                transition={SPRING_TACTILE}
                className="truncate rounded px-1.5 py-1 text-left font-mono text-[10px] font-medium"
                style={{
                  background: active ? "var(--mss-cta)" : "transparent",
                  color: active ? "var(--mss-cta-ink)" : "var(--mss-ink)",
                }}
              >
                {entry.label}
              </m.button>
            );
          })}
        </div>
        <div
          className="flex items-center justify-around gap-1.5 rounded-md border p-2"
          style={{
            background: "var(--mss-canvas-bg)",
            borderColor: "var(--mss-border)",
          }}
        >
          {tocEntries.map((entry) => {
            const active = focusedId === entry.id;
            return (
              <m.div
                key={entry.id}
                animate={{ scale: active ? 1.06 : 0.96, opacity: active ? 1 : 0.65 }}
                transition={SPRING_TACTILE}
                className="rounded-md border px-2 py-1 font-mono text-[10px]"
                style={{
                  background: "var(--mss-card-bg)",
                  borderColor: active ? "var(--mss-cta)" : "var(--mss-border)",
                  color: "var(--mss-ink)",
                }}
              >
                {entry.label}
              </m.div>
            );
          })}
        </div>
      </div>
    );
  }

  const messyPositions = [
    { id: "n1", label: "~ start", x: 18, y: 42 },
    { id: "n2", label: "Jas: Hey!", x: 64, y: 12 },
    { id: "n3", label: "=> END", x: 108, y: 48 },
  ];
  const tidyPositions = [
    { id: "n1", label: "~ start", x: 12, y: 26 },
    { id: "n2", label: "Jas: Hey!", x: 96, y: 26 },
    { id: "n3", label: "=> END", x: 184, y: 26 },
  ];
  const active = tidied ? tidyPositions : messyPositions;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <m.button
          type="button"
          data-testid="mss-sandbox-tidy-btn"
          onClick={() => setTidied((t) => !t)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2.5 py-0.5 text-[11px] font-semibold"
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          {tidied ? "Messy Cluster" : "Tidy Layout"}
        </m.button>
        <span className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
          {tidied ? "0 overlaps · aligned" : "Overlapping cluster"}
        </span>
      </div>
      <div
        className="relative h-[80px] overflow-hidden rounded-md border"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
        }}
      >
        {active.map((node) => (
          <m.div
            key={node.id}
            layout
            animate={{ x: node.x, y: node.y }}
            transition={SPRING_GENTLE}
            className="absolute rounded-md border px-2 py-1 font-mono text-[10px] shadow-xs"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: tidied ? "var(--mss-cta)" : "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            {node.label}
          </m.div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 5. DialogueSplitSandbox (Cursor-Split, + next line, Card Split & Merge)
 * ------------------------------------------------------------------------- */
function DialogueSplitSandbox({ item }: SandboxProps) {
  const [beats, setBeats] = useState<Array<{ id: number; speaker: string; text: string }>>([
    { id: 1, speaker: "Dad", text: "Hello, how are you?" },
  ]);
  const [splitCards, setSplitCards] = useState(false);

  const handleCursorSplit = () => {
    setBeats((prev) => {
      if (prev.length >= 2) return prev;
      const first = prev[0]!;
      const mid = Math.floor(first.text.length / 2);
      const spaceIdx = first.text.indexOf(" ", mid);
      const cut = spaceIdx > 0 ? spaceIdx : mid;
      const left = first.text.slice(0, cut).trim();
      const right = first.text.slice(cut).trim();
      return [
        { id: 1, speaker: first.speaker, text: left || first.text },
        { id: 2, speaker: first.speaker, text: right || "Good to see you." },
      ];
    });
  };

  const handleAppendLine = () => {
    setBeats((prev) => [
      ...prev,
      {
        id: Date.now(),
        speaker: prev[prev.length - 1]?.speaker ?? "Dad",
        text: "Take a seat at the table.",
      },
    ]);
  };

  const handleRemoveBeat = (id: number) => {
    setBeats((prev) => (prev.length > 1 ? prev.filter((b) => b.id !== id) : prev));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <m.button
          type="button"
          data-testid={`mss-sandbox-split-cursor-${item.id}`}
          onClick={handleCursorSplit}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          ✂ Split at Cursor (Shift+Enter)
        </m.button>
        <m.button
          type="button"
          data-testid={`mss-sandbox-next-line-${item.id}`}
          onClick={handleAppendLine}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          + next line
        </m.button>
        {beats.length > 1 && (
          <m.button
            type="button"
            data-testid={`mss-sandbox-card-split-${item.id}`}
            onClick={() => setSplitCards((s) => !s)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--mss-pill-pos-bg)",
              color: "var(--mss-pill-pos-ink)",
              borderColor: "var(--mss-border)",
            }}
          >
            {splitCards ? "⇅ Merge Cards" : "✂ Split Card"}
          </m.button>
        )}
      </div>

      <div
        className={splitCards && beats.length > 1 ? "flex flex-col gap-2" : "rounded-lg border p-2"}
        style={{
          background: splitCards && beats.length > 1 ? "transparent" : "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
        }}
      >
        <AnimatePresence initial={false}>
          {beats.map((beat, idx) => (
            <m.div
              key={beat.id}
              data-testid={`mss-sandbox-beat-${item.id}-${idx}`}
              variants={ROW_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={ROW_TRANSITION}
              className={
                splitCards && beats.length > 1
                  ? "rounded-lg border p-2"
                  : idx > 0
                    ? "mt-1.5 border-t border-dashed pt-1.5"
                    : ""
              }
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
              }}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  {beat.speaker}
                </span>
                <input
                  type="text"
                  value={beat.text}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBeats((prev) =>
                      prev.map((b) => (b.id === beat.id ? { ...b, text: val } : b))
                    );
                  }}
                  aria-label={`Beat ${idx + 1} text`}
                  className="min-w-0 flex-1 rounded border px-1.5 py-0.5 text-[11px] outline-none"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink)",
                  }}
                />
                {beats.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveBeat(beat.id)}
                    aria-label="Remove beat"
                    className="px-1 text-xs font-bold"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    ×
                  </button>
                )}
              </div>
            </m.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 6. FunctionDropSandbox (Quick-Insert +, do/set/emit, # comments)
 * ------------------------------------------------------------------------- */
function FunctionDropSandbox({ item }: SandboxProps) {
  const [spliced, setSpliced] = useState<string | null>(
    item.id === "interleaved-comments" ? "# writer note: calm beat" : null
  );
  const [commentLens, setCommentLens] = useState(false);

  const pills =
    item.id === "quick-insert"
      ? ["Dialogue", "Choice", "Condition", "=> END"]
      : ["+1 Gab", "set_flag", "# note"];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {pills.map((pill) => (
            <m.button
              key={pill}
              type="button"
              data-testid={`mss-sandbox-splice-${pill}`}
              onClick={() => setSpliced(pill)}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill border px-2 py-0.5 font-mono text-[10px] font-semibold"
              style={{
                background: spliced === pill ? "var(--mss-cta)" : "var(--mss-card-bg)",
                color: spliced === pill ? "var(--mss-cta-ink)" : "var(--mss-ink)",
                borderColor: "var(--mss-border)",
              }}
            >
              + {pill}
            </m.button>
          ))}
        </div>
        <m.button
          type="button"
          data-testid="mss-sandbox-lens-toggle"
          onClick={() => setCommentLens((c) => !c)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[10px] font-semibold"
          style={{
            background: commentLens ? "var(--mss-pill-pos-bg)" : "var(--mss-canvas-bg)",
            color: commentLens ? "var(--mss-pill-pos-ink)" : "var(--mss-ink-muted)",
            borderColor: "var(--mss-border)",
          }}
        >
          {commentLens ? "Lens: Comments" : "Lens: Dialogue"}
        </m.button>
      </div>

      <div
        className="flex flex-col gap-1 rounded-md border p-2 font-mono text-[11px]"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <div>{commentLens ? "# opening beat" : "Jas: Dusted off the record."}</div>
        <AnimatePresence>
          {spliced && (
            <m.div
              variants={ROW_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={ROW_TRANSITION}
              className="flex items-center justify-between rounded border px-2 py-0.5 text-[10px]"
              style={{
                background: "var(--mss-pill-pos-bg)",
                color: "var(--mss-pill-pos-ink)",
                borderColor: "var(--mss-border)",
              }}
            >
              <span>
                {spliced === "+1 Gab"
                  ? "do StoryState.add_gab(1)"
                  : spliced === "set_flag"
                    ? "set StoryState.met = true"
                    : spliced}
              </span>
              <button
                type="button"
                onClick={() => setSpliced(null)}
                aria-label="Remove spliced item"
                className="ml-2 font-bold"
              >
                ×
              </button>
            </m.div>
          )}
        </AnimatePresence>
        <div>{commentLens ? "# closing beat" : "Jas: Let's play."}</div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 7. SafeRefactorSandbox (Splice Delete, Staging, Dangling Portal, Undo/Redo)
 * ------------------------------------------------------------------------- */
function SafeRefactorSandbox({ item }: SandboxProps) {
  const [hasB, setHasB] = useState(true);
  const [detached, setDetached] = useState(false);
  const [portalFixed, setPortalFixed] = useState(false);
  const [startGuardHit, setStartGuardHit] = useState(false);

  if (item.id === "dangling-portal-fix") {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px]" style={{ color: "var(--mss-ink)" }}>
            =&gt; welcome{" "}
            <span
              className="mss-pill px-1.5 py-0.5 text-[10px] font-semibold"
              style={{
                background: portalFixed ? "var(--mss-pill-pos-bg)" : "#ffe4e6",
                color: portalFixed ? "var(--mss-pill-pos-ink)" : "#881337",
              }}
            >
              {portalFixed ? "Resolved" : "Missing target"}
            </span>
          </span>
          {!portalFixed && (
            <m.button
              type="button"
              data-testid="mss-sandbox-create-target"
              onClick={() => setPortalFixed(true)}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
              style={{
                background: "var(--mss-cta)",
                color: "var(--mss-cta-ink)",
                borderColor: "var(--mss-border)",
              }}
            >
              Create ~welcome
            </m.button>
          )}
        </div>
        {portalFixed && (
          <m.div
            variants={ROW_VARIANTS}
            initial="initial"
            animate="animate"
            transition={ROW_TRANSITION}
            className="rounded-md border px-2.5 py-1.5 font-mono text-[11px]"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-cta)",
              color: "var(--mss-ink)",
            }}
          >
            ~ welcome (created in place)
          </m.div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {hasB ? (
          <m.button
            type="button"
            data-testid="mss-sandbox-delete-b"
            onClick={() => setHasB(false)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
              borderColor: "var(--mss-border)",
            }}
          >
            Delete B
          </m.button>
        ) : (
          <m.button
            type="button"
            data-testid="mss-sandbox-undo-b"
            onClick={() => setHasB(true)}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              background: "var(--mss-pill-pos-bg)",
              color: "var(--mss-pill-pos-ink)",
              borderColor: "var(--mss-border)",
            }}
          >
            Undo (Ctrl+Z)
          </m.button>
        )}

        <m.button
          type="button"
          onClick={() => setDetached((d) => !d)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px] font-semibold"
          style={{
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          {detached ? "Promote Staged" : "Detach Node"}
        </m.button>

        <m.button
          type="button"
          onClick={() => setStartGuardHit(true)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="mss-pill border px-2 py-0.5 text-[11px]"
          style={{
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink-muted)",
            borderColor: "var(--mss-border)",
          }}
        >
          Try Delete ~start
        </m.button>
      </div>

      <div
        className="flex flex-wrap items-center gap-1.5 rounded-md border px-2.5 py-2 font-mono text-[11px]"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <m.span
          animate={startGuardHit ? SOCKET_REJECT_SHAKE_KEYFRAMES : { x: 0 }}
          transition={SOCKET_REJECT_TRANSITION}
          onAnimationComplete={() => setStartGuardHit(false)}
          className="rounded border px-1.5 py-0.5"
          style={{ background: "var(--mss-card-bg)", borderColor: "var(--mss-border)" }}
        >
          ~ start
        </m.span>
        <span>→</span>
        {hasB && !detached && (
          <>
            <span
              className="rounded border px-1.5 py-0.5"
              style={{ background: "var(--mss-card-bg)", borderColor: "var(--mss-border)" }}
            >
              Beat B
            </span>
            <span>→</span>
          </>
        )}
        <span
          className="rounded border px-1.5 py-0.5"
          style={{ background: "var(--mss-card-bg)", borderColor: "var(--mss-border)" }}
        >
          Beat C
        </span>
        {detached && (
          <span
            className="ml-auto rounded border border-dashed px-1.5 py-0.5 text-[10px]"
            style={{ borderColor: "#f59e0b", color: "var(--mss-ink-muted)" }}
          >
            Staged: Beat B
          </span>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * 8. SyntaxDiffSandbox (GitHub Sync, Views, Folders, Nathan Hoad v4.2.0)
 * ------------------------------------------------------------------------- */
function SyntaxDiffSandbox({ item }: SandboxProps) {
  const [view, setView] = useState<"raw" | "diff">("raw");
  const sample = item.syntaxExample ?? `~ start\n\tJas: Hello!\n\t=> END`;
  const lines = sample.split("\n");

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(["raw", "diff"] as const).map((mode) => (
            <m.button
              key={mode}
              type="button"
              data-testid={`mss-sandbox-view-${mode}`}
              onClick={() => setView(mode)}
              whileTap={TAP_DETENT}
              transition={SPRING_TACTILE}
              className="mss-pill border px-2 py-0.5 text-[10px] font-semibold uppercase"
              style={{
                background: view === mode ? "var(--mss-cta)" : "var(--mss-card-bg)",
                color: view === mode ? "var(--mss-cta-ink)" : "var(--mss-ink-muted)",
                borderColor: "var(--mss-border)",
              }}
            >
              {mode === "raw" ? "Raw" : "Diff (+/-)"}
            </m.button>
          ))}
        </div>
        <span className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
          {view === "diff" ? "Previewing +1 / -1 edit" : "Live .dialogue"}
        </span>
      </div>

      <div
        className="overflow-hidden rounded-md border font-mono text-[11px]"
        style={{
          background: "var(--mss-canvas-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        {view === "raw" ? (
          <pre className="whitespace-pre-wrap px-2.5 py-1.5 leading-snug">{sample}</pre>
        ) : (
          <div className="flex flex-col">
            {lines.slice(0, -1).map((line, i) => (
              <div key={i} className="px-2.5 py-0.5 opacity-75">
                {line}
              </div>
            ))}
            <div className="mss-diff-del px-2.5 py-0.5">- {lines[lines.length - 1]}</div>
            <div className="mss-diff-add px-2.5 py-0.5">
              + {lines[lines.length - 1]} # updated
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Dispatcher
 * ------------------------------------------------------------------------- */
function SandboxBody({ item }: SandboxProps) {
  switch (item.id) {
    case "select-lasso":
      return <SelectionSandbox />;
    case "bbcode-preview":
      return <BbCodeSandbox />;
    case "zen-focus":
      return <ZenModeSandbox />;
    case "tactile-sockets":
      return <TactileSocketSandbox />;
    case "movable-nodes":
    case "toc":
      return <NodeLayoutSandbox item={item} />;
    case "cursor-split":
    case "next-line-extender":
    case "card-split-merge":
      return <DialogueSplitSandbox item={item} />;
    case "quick-insert":
    case "game-functions-rail":
    case "interleaved-functions":
    case "interleaved-comments":
      return <FunctionDropSandbox item={item} />;
    case "safe-splice-deletion":
    case "ephemeral-staging":
    case "dangling-portal-fix":
    case "undo-redo":
      return <SafeRefactorSandbox item={item} />;
    default:
      return <SyntaxDiffSandbox item={item} />;
  }
}

export function FeatureMiniSandbox({ item }: SandboxProps) {
  const [resetKey, setResetKey] = useState(0);

  return (
    <div
      data-testid={`mss-feature-sandbox-${item.id}`}
      className="mt-2 rounded-lg border p-3"
      style={{
        background: "var(--mss-canvas-bg)",
        borderColor: "var(--mss-border)",
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          className="text-[10px] font-bold uppercase tracking-wider"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          Interactive Sandbox
        </span>
        <m.button
          type="button"
          data-testid={`mss-sandbox-reset-${item.id}`}
          onClick={() => setResetKey((k) => k + 1)}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          aria-label="Reset Sandbox"
          className="mss-pill border px-1.5 py-0.5 text-[10px] font-medium"
          style={{
            background: "var(--mss-card-bg)",
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          ↺ Reset
        </m.button>
      </div>
      <SandboxBody key={resetKey} item={item} />
    </div>
  );
}
