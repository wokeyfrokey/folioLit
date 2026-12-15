import { useMemo, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { ReflectedApiContract } from "@core/ast/schema-contract";
import {
  EvalStatus,
  evaluateCondition,
  type SimulationState,
} from "@core/simulator/state-simulator";
import {
  DRAWER_RIGHT_VARIANTS,
  DRAWER_TRANSITION,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";

export interface SimulatorDrawerProps {
  isOpen: boolean;
  file: ScriptFileAST | null;
  apiContract?: ReflectedApiContract;
  onClose: () => void;
}

export function SimulatorDrawer({
  isOpen,
  file,
  apiContract,
  onClose,
}: SimulatorDrawerProps) {
  const [vars, setVars] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const v of apiContract?.variables ?? []) {
      const parsed = Number(v.defaultValue ?? 0);
      init[v.name] = Number.isNaN(parsed) ? 0 : parsed;
    }
    return init;
  });
  const [flags, setFlags] = useState<Record<string, boolean>>({});

  const simState: SimulationState = useMemo(
    () => ({ vars, flags }),
    [vars, flags]
  );

  return (
    <AnimatePresence>
      {isOpen && file && (
    <m.aside
      key="simulator-drawer"
      variants={DRAWER_RIGHT_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={DRAWER_TRANSITION}
      className="flex h-full w-[380px] shrink-0 flex-col overflow-hidden border-l shadow-xl"
      style={{
        background: "var(--mss-card-bg)",
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <h3 className="text-sm font-semibold">▶ Interactive Logic Simulator</h3>
        <m.button
          type="button"
          onClick={onClose}
          whileTap={TAP_DETENT}
          transition={SPRING_TACTILE}
          className="rounded border px-2 py-0.5 text-xs"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ✕
        </m.button>
      </div>

      <div
        className="border-b p-3 space-y-2.5 text-xs"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <div className="font-semibold">Simulated Variables</div>
        {(apiContract?.variables ?? []).map((v) => (
          <div key={v.name} className="flex items-center justify-between gap-2">
            <span className="font-mono">{v.name}</span>
            <input
              type="range"
              min={-5}
              max={10}
              value={vars[v.name] ?? 0}
              onChange={(e) =>
                setVars((prev) => ({
                  ...prev,
                  [v.name]: Number(e.target.value),
                }))
              }
            />
            <span className="w-6 text-right font-mono">{vars[v.name] ?? 0}</span>
          </div>
        ))}

        <div className="font-semibold pt-1">Flags</div>
        <div className="flex flex-wrap gap-1.5">
          {(apiContract?.knownFlags ?? []).map((flag) => {
            const active = Boolean(flags[flag]);
            return (
              <button
                key={flag}
                type="button"
                onClick={() =>
                  setFlags((prev) => ({ ...prev, [flag]: !active }))
                }
                className="mss-pill border px-2.5 py-0.5 text-[11px]"
                style={
                  active
                    ? {
                        background: "var(--mss-pill-pos-bg)",
                        color: "var(--mss-pill-pos-ink)",
                        borderColor: "var(--mss-border)",
                      }
                    : { borderColor: "var(--mss-border)" }
                }
              >
                {active ? "✓ " : ""}
                {flag}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
        {file.sections.map((sec) => (
          <div key={sec.uid} className="space-y-1.5">
            <div className="font-bold opacity-75">~ {sec.title}</div>
            {sec.body.map((beat) => {
              if (beat.kind === "dialogue_line") {
                return (
                  <div
                    key={beat.uid}
                    className="rounded-lg border p-2.5"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    <div className="font-semibold">{beat.speaker || "Narrator"}</div>
                    <div>{beat.text}</div>
                  </div>
                );
              }
              if (beat.kind === "condition") {
                return (
                  <div key={beat.uid} className="space-y-1">
                    {beat.branches.map((br, idx) => {
                      const res = evaluateCondition(br.conditionExpr, simState);
                      const badgeStyle =
                        res.status === EvalStatus.TRUE
                          ? { background: "var(--mss-pill-pos-bg)", color: "var(--mss-pill-pos-ink)" }
                          : res.status === EvalStatus.FALSE
                            ? { background: "var(--mss-pill-neg-bg)", color: "var(--mss-pill-neg-ink)" }
                            : { background: "var(--mss-canvas-bg)", color: "var(--mss-ink-muted)" };
                      return (
                        <div
                          key={idx}
                          className="mss-pill inline-block px-2.5 py-0.5 font-mono text-[11px]"
                          style={badgeStyle}
                        >
                          {br.branchKind} {br.conditionExpr || "(else)"} →{" "}
                          {res.status === EvalStatus.TRUE
                            ? "TRUE"
                            : res.status === EvalStatus.FALSE
                              ? "FALSE"
                              : res.status === EvalStatus.NEUTRAL
                                ? "NEUTRAL"
                                : "ERROR"}
                        </div>
                      );
                    })}
                  </div>
                );
              }
              return null;
            })}
          </div>
        ))}
      </div>
    </m.aside>
      )}
    </AnimatePresence>
  );
}
