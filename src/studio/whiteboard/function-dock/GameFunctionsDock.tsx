import { useMemo } from "react";
import type { ReflectedFunction } from "@core/ast/schema-contract";
import { driverRegistry } from "@core/registry/driver-registry";
import { setFunctionDragActive } from "./function-drag-broadcast";

export interface GameFunctionsDockProps {
  functions: readonly ReflectedFunction[];
  /** Autoload singletons that hold Dialogue Manager runtime state (`StoryState`). */
  stateSingletons?: readonly string[];
  excludedMethods?: readonly string[];
  onDragStartFunction: (fn: ReflectedFunction) => void;
  /** Currently armed function for Tap-to-Insert on touchscreens. */
  armedFunction?: ReflectedFunction | null;
  /** Tapping a function enters/toggles Tap-to-Insert mode (touch-friendly). */
  onTapFunction?: (fn: ReflectedFunction) => void;
  /**
   * Render in normal flow instead of floating, so the canvas can stack the table
   * of contents directly beneath this card in one left rail.
   */
  inline?: boolean;
}

export function GameFunctionsDock({
  functions,
  stateSingletons,
  excludedMethods,
  onDragStartFunction,
  armedFunction = null,
  onTapFunction,
  inline = false,
}: GameFunctionsDockProps) {
  /**
   * Second defensive pass, requested through the dialect port so the studio never
   * depends on a concrete driver: `addons/` plugin internals, Dialogue Manager
   * plumbing and duplicate pills must not reach the writer-facing tray.
   */
  const pills = useMemo(() => {
    const dialect = driverRegistry.getActiveDialect();
    if (!dialect.filterFunctionPills) return [...functions];
    return dialect.filterFunctionPills(functions, {
      stateSingletons,
      excludedMethods,
    });
  }, [functions, stateSingletons, excludedMethods]);

  if (pills.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="mss-game-functions"
      className={
        inline
          ? "mss-frosted flex w-full flex-wrap gap-1.5 rounded-2xl border p-2 shadow-lg"
          : "mss-frosted absolute left-4 top-4 z-20 flex max-w-xs flex-wrap gap-1.5 rounded-2xl border p-2 shadow-lg"
      }
      style={{
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
    >
      <span
        className="w-full px-1 text-[10px] font-semibold uppercase tracking-wider"
        style={{ color: "var(--mss-ink-muted)" }}
      >
        Game Functions (Drag or tap to insert) · {pills.length}
      </span>
      {pills.map((fn) => {
        const key = `${fn.singleton}.${fn.name}`;
        const isArmed =
          armedFunction !== null &&
          armedFunction.singleton === fn.singleton &&
          armedFunction.name === fn.name;
        return (
          <button
            key={key}
            type="button"
            draggable
            aria-pressed={isArmed}
            data-testid="mss-game-fn-pill"
            data-armed={isArmed ? "true" : "false"}
            onClick={(e) => {
              e.stopPropagation();
              onTapFunction?.(fn);
            }}
            onDragStart={(e) => {
              e.dataTransfer.setData(
                "application/mss-function",
                JSON.stringify(fn)
              );
              // Tells edges/dividers to grow their forgiving drop hitboxes.
              setFunctionDragActive(true);
              onDragStartFunction(fn);
            }}
            onDragEnd={() => setFunctionDragActive(false)}
            title={fn.docComment || `${fn.singleton}.${fn.name}`}
            className="mss-pill min-h-[34px] cursor-grab border px-2.5 py-1 text-xs font-medium active:cursor-grabbing sm:min-h-0"
            style={
              isArmed
                ? {
                    background: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                    borderColor: "var(--mss-cta)",
                  }
                : {
                    background: "var(--mss-pill-pos-bg)",
                    color: "var(--mss-pill-pos-ink)",
                    borderColor: "var(--mss-border)",
                  }
            }
          >
            ƒ {fn.name}
          </button>
        );
      })}
    </div>
  );
}
