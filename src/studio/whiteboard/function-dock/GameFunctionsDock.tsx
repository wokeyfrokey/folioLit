import { useMemo } from "react";
import type { ReflectedFunction } from "@core/ast/schema-contract";
import { filterGameFunctionPills } from "@drivers/dialects/godot-nathan-hoad/gdscript-reflector";

export interface GameFunctionsDockProps {
  functions: readonly ReflectedFunction[];
  /** Autoload singletons that hold Dialogue Manager runtime state (`StoryState`). */
  stateSingletons?: readonly string[];
  excludedMethods?: readonly string[];
  onDragStartFunction: (fn: ReflectedFunction) => void;
}

export function GameFunctionsDock({
  functions,
  stateSingletons,
  excludedMethods,
  onDragStartFunction,
}: GameFunctionsDockProps) {
  /**
   * Second defensive pass: `addons/` plugin internals, Dialogue Manager
   * plumbing and duplicate pills never reach the writer-facing tray.
   */
  const pills = useMemo(
    () =>
      filterGameFunctionPills(functions, {
        stateSingletons,
        excludedMethods,
      }),
    [functions, stateSingletons, excludedMethods]
  );

  if (pills.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="mss-game-functions"
      className="mss-frosted absolute left-4 top-4 z-20 flex max-w-xs flex-wrap gap-1.5 rounded-2xl border p-2 shadow-lg"
      style={{
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
    >
      <span
        className="w-full px-1 text-[10px] font-semibold uppercase tracking-wider"
        style={{ color: "var(--mss-ink-muted)" }}
      >
        Game Functions (Drag onto wire) · {pills.length}
      </span>
      {pills.map((fn) => (
        <button
          key={`${fn.singleton}.${fn.name}`}
          type="button"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(
              "application/mss-function",
              JSON.stringify(fn)
            );
            onDragStartFunction(fn);
          }}
          title={fn.docComment || `${fn.singleton}.${fn.name}`}
          className="mss-pill cursor-grab border px-2.5 py-1 text-xs font-medium active:cursor-grabbing"
          style={{
            background: "var(--mss-pill-pos-bg)",
            color: "var(--mss-pill-pos-ink)",
            borderColor: "var(--mss-border)",
          }}
        >
          ƒ {fn.name}
        </button>
      ))}
    </div>
  );
}
