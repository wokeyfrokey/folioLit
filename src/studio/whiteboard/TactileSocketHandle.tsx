/**
 * Unified 32px × 32px tactile socket handle for all whiteboard nodes.
 *
 * The outer React Flow `<Handle>` owns the full 32px × 32px transparent hitbox
 * (`nodrag`, `cursor-grab active:cursor-grabbing`) so `onConnect`,
 * `onConnectStart`, `onConnectEnd`, and wire-drop Quick-Create fire reliably
 * anywhere inside the 32px zone without accidentally dragging the parent card.
 *
 * Inside, an `m.span` renders the crisp 10px visual dot with:
 *  - hover/focus scale-up + semantic accent halo + eager micro-vibration wiggle
 *    (oscillation suppressed under `MotionConfig reducedMotion="user"`);
 *  - live connection-drag choreography from `WhiteboardActionsContext`:
 *    originator locks at 1.55x, compatible targets pulse as magnetic beacons
 *    (snapping brighter to 1.7x on pointer entry), and incompatible sockets dim.
 */
import React, { useEffect, useRef, useState } from "react";
import { Handle, type Position } from "@xyflow/react";
import { m, useReducedMotion, type TargetAndTransition, type Transition } from "motion/react";
import { isStagedNodeId } from "@studio/types/staged-nodes";
import {
  SOCKET_REJECT_SHAKE_KEYFRAMES,
  SOCKET_REJECT_TRANSITION,
  SOCKET_SNAP_PULSE_KEYFRAMES,
  SOCKET_SNAP_TRANSITION,
  SOCKET_WIGGLE_KEYFRAMES,
  SOCKET_WIGGLE_TRANSITION,
  SPRING_TACTILE,
} from "../ui/motion-tokens";
import { useWhiteboardActions, type SocketCue } from "./WhiteboardActionsContext";

export interface TactileSocketHandleProps {
  nodeId: string;
  type: "source" | "target";
  position: Position;
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  /** "staged" renders amber styling for ephemeral workbench cards. */
  variant?: "default" | "staged";
  "data-testid"?: string;
}

const OUTPUT_HALO =
  "0 0 0 2px var(--mss-card-bg), 0 0 0 5px rgba(99, 102, 241, 0.48)";
const INPUT_HALO =
  "0 0 0 2px var(--mss-card-bg), 0 0 0 5px rgba(16, 185, 129, 0.48)";
const INPUT_SNAP_HALO =
  "0 0 0 2px var(--mss-card-bg), 0 0 0 7px rgba(16, 185, 129, 0.65)";
const STAGED_HALO =
  "0 0 0 2px var(--mss-card-bg), 0 0 0 5px rgba(245, 158, 11, 0.52)";
const STAGED_SNAP_HALO =
  "0 0 0 2px var(--mss-card-bg), 0 0 0 7px rgba(245, 158, 11, 0.72)";
const REJECT_HALO =
  "0 0 0 2px var(--mss-card-bg), 0 0 0 6px rgba(225, 29, 72, 0.55)";

/**
 * Cue targets are module constants ON PURPOSE: a fresh object literal per
 * render makes Motion restart the keyframe animation on every re-render, and
 * the drop-end render storm (connect state clearing + hover) truncates the
 * ~280ms shake long before the ±3px extremes are reached.
 */
const REJECT_SHAKE_TARGET: TargetAndTransition = {
  ...SOCKET_REJECT_SHAKE_KEYFRAMES,
  scale: 1.1,
  opacity: 1,
  rotate: 0,
  boxShadow: REJECT_HALO,
};
const REJECT_STATIC_TARGET: TargetAndTransition = {
  scale: 1.15,
  opacity: 1,
  x: 0,
  rotate: 0,
  boxShadow: REJECT_HALO,
};
const REST_TARGET: TargetAndTransition = {
  scale: 1,
  opacity: 0.92,
  x: 0,
  rotate: 0,
  boxShadow: "none",
};
/** Snap pulses share one target per halo so object identity stays stable. */
const snapTargetCache = new Map<string, TargetAndTransition>();
function snapTargetFor(halo: string): TargetAndTransition {
  let target = snapTargetCache.get(halo);
  if (!target) {
    target = {
      ...SOCKET_SNAP_PULSE_KEYFRAMES,
      opacity: 1,
      x: 0,
      rotate: 0,
      boxShadow: halo,
    };
    snapTargetCache.set(halo, target);
  }
  return target;
}
/** Hover wiggle is one-shot per halo too (same identity requirement). */
const wiggleTargetCache = new Map<string, TargetAndTransition>();
function wiggleTargetFor(halo: string): TargetAndTransition {
  let target = wiggleTargetCache.get(halo);
  if (!target) {
    target = {
      scale: 1.5,
      opacity: 1,
      ...SOCKET_WIGGLE_KEYFRAMES,
      boxShadow: halo,
    };
    wiggleTargetCache.set(halo, target);
  }
  return target;
}
const WIGGLE_TRANSITION: Transition = {
  ...SPRING_TACTILE,
  ...SOCKET_WIGGLE_TRANSITION,
};

export const TactileSocketHandle = React.memo(function TactileSocketHandle({
  nodeId,
  type,
  position,
  id,
  className,
  style,
  variant = "default",
  "data-testid": testId,
}: TactileSocketHandleProps) {
  const { connectingFrom, socketCue } = useWhiteboardActions();
  const shouldReduceMotion = useReducedMotion();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  const isConnecting = connectingFrom !== null;
  const normalizedId = id ?? null;

  // #14: capture one-shot rejection-shake / snap-pulse cues aimed at THIS
  // socket. The nonce guards against replaying a cue after remount.
  const [activeCue, setActiveCue] = useState<SocketCue | null>(null);
  const seenCueNonce = useRef(0);
  useEffect(() => {
    if (!socketCue || socketCue.nonce === seenCueNonce.current) {
      return;
    }
    if (socketCue.nodeId !== nodeId || (socketCue.handleId ?? null) !== (id ?? null)) {
      return;
    }
    seenCueNonce.current = socketCue.nonce;
    setActiveCue(socketCue);
  }, [socketCue, nodeId, id]);
  useEffect(() => {
    if (!activeCue) {
      return;
    }
    // Longest cue is the 0.5s snap pulse; a hair of slack avoids a visual cut.
    const timer = setTimeout(() => setActiveCue(null), 640);
    return () => clearTimeout(timer);
  }, [activeCue]);

  let isOrigin = false;
  let isCompatibleTarget = false;
  let isIncompatible = false;

  if (connectingFrom) {
    isOrigin =
      connectingFrom.nodeId === nodeId &&
      (connectingFrom.handleId ?? null) === normalizedId &&
      (connectingFrom.handleType === null || connectingFrom.handleType === type);

    if (!isOrigin) {
      const isOppositeType =
        connectingFrom.handleType === "source"
          ? type === "target"
          : connectingFrom.handleType === "target"
            ? type === "source"
            : type === "target";
      const notSelf = connectingFrom.nodeId !== nodeId;
      const notEphemeralPair = !(
        isStagedNodeId(connectingFrom.nodeId) && isStagedNodeId(nodeId)
      );
      isCompatibleTarget = isOppositeType && notSelf && notEphemeralPair;
      isIncompatible = !isCompatibleTarget;
    }
  }

  const semanticHalo =
    variant === "staged"
      ? STAGED_HALO
      : type === "source"
        ? OUTPUT_HALO
        : INPUT_HALO;
  const targetSnapHalo =
    variant === "staged"
      ? STAGED_SNAP_HALO
      : type === "target"
        ? INPUT_SNAP_HALO
        : OUTPUT_HALO;

  const socketState = isOrigin
    ? "origin"
    : isCompatibleTarget
      ? isHovered
        ? "target-hover"
        : "target-beacon"
      : isIncompatible
        ? "dimmed"
        : isHovered || isFocused
          ? "hover"
          : "rest";

  let animateTarget: TargetAndTransition;
  let animateTransition: Transition = SPRING_TACTILE;

  if (activeCue?.kind === "reject") {
    // Physical "no" for an illegal drop. Reduced motion keeps the red ring +
    // swell but drops the oscillating x shake.
    animateTarget = shouldReduceMotion
      ? REJECT_STATIC_TARGET
      : REJECT_SHAKE_TARGET;
    animateTransition = SOCKET_REJECT_TRANSITION;
  } else if (activeCue?.kind === "snap") {
    // Arrival pulse confirming the wire locked in (~500ms). Pure scale, so it
    // is reduced-motion friendly; ring reuses the magnetic snap halo.
    animateTarget = snapTargetFor(targetSnapHalo);
    animateTransition = SOCKET_SNAP_TRANSITION;
  } else if (isOrigin) {
    animateTarget = {
      scale: 1.55,
      opacity: 1,
      x: 0,
      rotate: 0,
      boxShadow: semanticHalo,
    };
  } else if (isCompatibleTarget) {
    if (isHovered) {
      animateTarget = {
        scale: 1.7,
        opacity: 1,
        x: 0,
        rotate: 0,
        boxShadow: targetSnapHalo,
      };
    } else if (shouldReduceMotion) {
      animateTarget = {
        scale: 1.4,
        opacity: 1,
        x: 0,
        rotate: 0,
        boxShadow: semanticHalo,
      };
    } else {
      animateTarget = {
        scale: [1.25, 1.55, 1.25],
        opacity: 1,
        x: 0,
        rotate: 0,
        boxShadow: semanticHalo,
      };
      animateTransition = {
        scale: {
          duration: 1.3,
          repeat: Infinity,
          ease: "easeInOut",
        },
        opacity: SPRING_TACTILE,
      };
    }
  } else if (isIncompatible) {
    animateTarget = {
      scale: 0.85,
      opacity: 0.3,
      x: 0,
      rotate: 0,
      boxShadow: "none",
    };
  } else if (isHovered || isFocused) {
    if (shouldReduceMotion || !isHovered) {
      animateTarget = {
        scale: 1.5,
        opacity: 1,
        x: 0,
        rotate: 0,
        boxShadow: semanticHalo,
      };
    } else {
      animateTarget = wiggleTargetFor(semanticHalo);
      animateTransition = WIGGLE_TRANSITION;
    }
  } else {
    animateTarget = REST_TARGET;
  }

  const dotBackground =
    variant === "staged"
      ? "#F59E0B"
      : isCompatibleTarget && isHovered
        ? type === "target"
          ? "#10B981"
          : "var(--mss-cta)"
        : "var(--mss-cta)";

  const handleClasses = [
    "nodrag",
    "flex",
    "h-8",
    "w-8",
    "items-center",
    "justify-center",
    "cursor-grab",
    "active:cursor-grabbing",
    isCompatibleTarget ? "mss-socket-hot" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Handle
      id={id}
      type={type}
      position={position}
      data-testid={testId ?? "mss-socket-handle"}
      data-socket-state={socketState}
      data-socket-cue={activeCue?.kind ?? ""}
      data-socket-connecting={isConnecting ? "true" : "false"}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      className={handleClasses}
      style={{
        background: "transparent",
        border: "none",
        ...style,
      }}
    >
      <m.span
        data-testid="mss-socket-dot"
        aria-hidden="true"
        animate={animateTarget}
        transition={animateTransition}
        className={`pointer-events-none block h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${
          isCompatibleTarget && !isHovered && !shouldReduceMotion
            ? "mss-socket-beacon"
            : ""
        }`}
        style={{ background: dotBackground }}
      />
    </Handle>
  );
});
