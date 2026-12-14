import type { ReflectedFunction } from "@core/ast/schema-contract";

export interface GameFunctionsDockProps {
  functions: readonly ReflectedFunction[];
  onDragStartFunction: (fn: ReflectedFunction) => void;
}

export function GameFunctionsDock({
  functions,
  onDragStartFunction,
}: GameFunctionsDockProps) {
  if (functions.length === 0) {
    return null;
  }

  return (
    <div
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
        Game Functions (Drag onto wire)
      </span>
      {functions.map((fn) => (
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
