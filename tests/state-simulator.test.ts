import { describe, expect, it } from "vitest";
import {
  EvalStatus,
  applySimulatedMutation,
  evaluateCondition,
  type SimulationState,
} from "@core/simulator/state-simulator";

describe("Sandboxed 4-State Simulator (T-SIM-01..04)", () => {
  it("T-SIM-01: returns FALSE (-1) when gab_tokens >= 3 is unsatisfied and TRUE (1) when satisfied", () => {
    const lowState: SimulationState = {
      vars: { gab_tokens: 1 },
      flags: {},
    };
    expect(evaluateCondition("gab_tokens >= 3", lowState).status).toBe(
      EvalStatus.FALSE
    );

    const highState: SimulationState = {
      vars: { gab_tokens: 3 },
      flags: {},
    };
    expect(evaluateCondition("gab_tokens >= 3", highState).status).toBe(
      EvalStatus.TRUE
    );
  });

  it("T-SIM-02: returns NEUTRAL (0) for empty/else conditions", () => {
    const state: SimulationState = { vars: {}, flags: {} };
    expect(evaluateCondition("", state).status).toBe(EvalStatus.NEUTRAL);
    expect(evaluateCondition("   ", state).status).toBe(EvalStatus.NEUTRAL);
  });

  it("T-SIM-03: returns EVAL_ERROR (2) on hostile expressions like window.alert(1) with zero side effects", () => {
    const state: SimulationState = { vars: { gab_tokens: 2 }, flags: {} };
    const hostile = evaluateCondition("window.alert(1)", state);
    expect(hostile.status).toBe(EvalStatus.EVAL_ERROR);

    const processHostile = evaluateCondition("process.exit(1)", state);
    expect(processHostile.status).toBe(EvalStatus.EVAL_ERROR);
  });

  it("T-SIM-04: applies simulated do mutations across playthrough steps without mutating input", () => {
    const initial: SimulationState = {
      vars: { gab_tokens: 1 },
      flags: {},
    };
    const step1 = applySimulatedMutation("do gab_tokens += 2", initial);
    const step2 = applySimulatedMutation('do set_flag("met_parent")', step1);

    expect(initial.vars["gab_tokens"]).toBe(1);
    expect(step2.vars["gab_tokens"]).toBe(3);
    expect(step2.flags["met_parent"]).toBe(true);
    expect(
      evaluateCondition('gab_tokens >= 3 and has("met_parent")', step2).status
    ).toBe(EvalStatus.TRUE);
  });
});
