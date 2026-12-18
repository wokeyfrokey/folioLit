/**
 * Tiny external store telling canvas surfaces that a GAME FUNCTIONS pill is
 * currently mid-drag. The dock sets it on dragstart/dragend; edges and
 * dialogue dividers widen their invisible hitboxes only while it is true, so
 * an idle canvas keeps its exact current hit-testing (no stolen clicks).
 */
import { useSyncExternalStore } from "react";

let functionDragActive = false;
const listeners = new Set<() => void>();

export function setFunctionDragActive(value: boolean) {
  if (functionDragActive === value) return;
  functionDragActive = value;
  for (const l of listeners) l();
}

export function isFunctionDragActive(): boolean {
  return functionDragActive;
}

export function useFunctionDragActive(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => functionDragActive,
    () => false
  );
}
