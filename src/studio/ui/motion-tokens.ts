/**
 * Centralized Motion Tokens — Master Script Studio.
 *
 * ONE source of truth for every JS-driven spring/ease used through `m.*`
 * (loaded lazily via `<LazyMotion features={domAnimation} strict>`). Continuous
 * ambient loops (arrival ring, socket beacon, edge flow, dirty pulse) live as
 * pure CSS `@keyframes` in `src/index.css` so they stay off the JS main thread.
 *
 * Tokens are typed against motion's own `Transition` / `Variants` so a typo in
 * a spring or variant name fails `tsc`, not the runtime animation.
 */
import type { Transition, Variants } from "motion/react";

/** Buttons, perimeter `+` / `−`, sockets, tags — snappy tactile feedback. */
export const SPRING_TACTILE: Transition = {
  type: "spring",
  stiffness: 520,
  damping: 30,
  mass: 0.7,
};

/** Drawers, panels, divider expansion — softer, more spatial. */
export const SPRING_GENTLE: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 28,
};

/** Long-tail ease for popovers, modals and row mount/unmount. */
export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

/** Mutable bezier tuple for motion's `ease` field. */
const EASE_BEZIER: [number, number, number, number] = [
  EASE_OUT_EXPO[0],
  EASE_OUT_EXPO[1],
  EASE_OUT_EXPO[2],
  EASE_OUT_EXPO[3],
];

/** Popover / menu / modal card entrance-exit (pair with `POPOVER_TRANSITION`). */
export const POPOVER_VARIANTS: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 4 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97, y: 2 },
};

export const POPOVER_TRANSITION: Transition = {
  duration: 0.16,
  ease: EASE_BEZIER,
};

/** Stacked dialogue rows: append / split / merge / delete mount-unmount. */
export const ROW_VARIANTS: Variants = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
};

export const ROW_TRANSITION: Transition = {
  duration: 0.18,
  ease: EASE_BEZIER,
};

/** Right-hand drawers (Script Sheet / Simulator). */
export const DRAWER_RIGHT_VARIANTS: Variants = {
  initial: { opacity: 0, x: 24 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: 24 },
};

/** Left-rail panels (Table of Contents). */
export const PANEL_LEFT_VARIANTS: Variants = {
  initial: { opacity: 0, x: -12 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -12 },
};

export const DRAWER_TRANSITION: Transition = {
  duration: 0.24,
  ease: EASE_BEZIER,
};

/** Modal dialog card (Publish / Connect / function prompt). */
export const MODAL_VARIANTS: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 8 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.97, y: 4 },
};

export const MODAL_TRANSITION: Transition = {
  duration: 0.2,
  ease: EASE_BEZIER,
};

/** Press detent applied with `whileTap` on every tactile button. */
export const TAP_DETENT = { scale: 0.95 };

/** Hover swell applied with `whileHover` on perimeter controls / sockets. */
export const HOVER_LIFT = { scale: 1.06 };

/* ---------------------------------------------------------------------------
 * #14 Socket wiggle & micro-vibration cues.
 * Keyframe tempos live here so every surface that "feels physical" shares one
 * vocabulary. Oscillating x/rotate runs are JS-driven (motion) and must be
 * skipped by callers under reduced motion; the static scale/ring states stay.
 * ------------------------------------------------------------------------- */

/** Eager "wants to be dragged" micro-vibration on socket hover entry. */
export const SOCKET_WIGGLE_KEYFRAMES: { x: number[]; rotate: number[] } = {
  x: [0, -1.5, 1.5, -1, 1, 0],
  rotate: [0, -8, 8, -5, 5, 0],
};

export const SOCKET_WIGGLE_TRANSITION: Transition = {
  x: { duration: 0.34, ease: "easeInOut" },
  rotate: { duration: 0.34, ease: "easeInOut" },
};

/** Horizontal rejection shake when a wire is dropped on an invalid socket. */
export const SOCKET_REJECT_SHAKE_KEYFRAMES: { x: number[] } = {
  x: [0, -3, 3, -2, 2, 0],
};

export const SOCKET_REJECT_TRANSITION: Transition = {
  x: { duration: 0.28, ease: "easeInOut" },
};

/** One-shot arrival pulse (~500ms) confirming a wire locked into a socket. */
export const SOCKET_SNAP_PULSE_KEYFRAMES: { scale: number[] } = {
  scale: [1.2, 1.65, 1.45],
};

export const SOCKET_SNAP_TRANSITION: Transition = {
  duration: 0.5,
  ease: EASE_BEZIER,
};

/** True when the OS / browser asks for reduced motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
