import { describe, expect, it } from "vitest";
import {
  DEFAULT_FORMULA_EXPORT_SETTINGS,
  compileQuestionReferenceTiers,
  createEmptyQuestionCanvas,
  emitAllTresFiles,
  type QuestionEntry,
  type ThoughtFormulasDocument,
  type ThoughtItem,
} from "../src/core/thought-formulas";
import {
  createInitialThoughtSimState,
  getAvailableBubbleThoughts,
  runPairCoverageMatrix,
  simulateThoughtMatch,
  thoughtSystemSimReducer,
} from "../src/core/thought-simulator";

function makeFixture(): {
  thoughts: ThoughtItem[];
  question: QuestionEntry;
  doc: ThoughtFormulasDocument;
} {
  const thoughts: ThoughtItem[] = [
    { thought_id: "advise", thought_name: "Advise", categories: ["Keyword"] },
    { thought_id: "validate", thought_name: "Validate", categories: ["Keyword"] },
    { thought_id: "joy", thought_name: "Joy", categories: ["Feeling", "Positive"] },
    { thought_id: "rage", thought_name: "Rage", categories: ["Feeling", "Negative"] },
    {
      thought_id: "psp",
      thought_name: "Console",
      categories: ["Object", "Jas"],
      file_slug: "console",
    },
    { thought_id: "diary", thought_name: "Diary", categories: ["Object", "Gab"] },
  ];

  const question: QuestionEntry = {
    question_id: "hru",
    question_name: "How are you?",
    question_text: "How are you feeling?",
    available_thoughts: ["advise", "validate", "joy", "rage"],
    combinations: [
      {
        id: "draft_blank",
        slotA: { kind: "thought", value: "   " },
        slotB: { kind: "thought", value: "" },
        reply_summary: "Blank draft must never compile or match",
        dialoguePath: "src/data/dialogue/branches/blank.dialogue",
      },
      {
        id: "draft_half",
        slotA: { kind: "thought", value: "psp" },
        slotB: null,
        reply_summary: "Half-filled draft",
        dialoguePath: "",
      },
      {
        id: "t1_val_rage",
        slotA: { kind: "thought", value: "Validate" },
        slotB: { kind: "thought", value: " RAGE " },
        reply_summary: "It's okay to be angry.",
        dialoguePath: "src/data/dialogue/branches/val_rage.dialogue",
      },
      {
        id: "t2_adv_neg",
        // Intentionally stored category-first to verify canonicalization parity with .tres
        slotA: { kind: "category", value: " Negative " },
        slotB: { kind: "thought", value: " Advise " },
        reply_summary: "It's okay to not be happy.",
        dialoguePath: "",
      },
      {
        id: "t2_adv_feel_shadowed",
        slotA: { kind: "thought", value: "advise" },
        slotB: { kind: "category", value: "Feeling" },
        reply_summary: "Broader feeling rule (partially shadowed by Negative)",
        dialoguePath: "src/data/dialogue/branches/missing.dialogue",
      },
      {
        id: "t3_feel_feel",
        slotA: { kind: "category", value: "Feeling" },
        slotB: { kind: "category", value: "Feeling" },
        reply_summary: "I have mixed feelings.",
        dialoguePath: "src/data/dialogue/branches/feel_feel.dialogue",
      },
      {
        id: "t3_obj_jas_shadowed",
        slotA: { kind: "category", value: "Object" },
        slotB: { kind: "category", value: "Jas" },
        reply_summary: "Console + Diary cross-card hit",
        dialoguePath: "",
      },
      {
        id: "t3_obj_obj_unreachable",
        slotA: { kind: "category", value: "Object" },
        slotB: { kind: "category", value: "Object" },
        reply_summary: "Object + Object shadowed by Object + Jas",
        dialoguePath: "",
      },
    ],
    canvas: createEmptyQuestionCanvas(),
  };

  const doc: ThoughtFormulasDocument = {
    schema_version: 1,
    export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
    canonical_categories: ["Keyword", "Feeling", "Positive", "Negative", "Object", "Jas", "Gab"],
    thoughts,
    questions: [question],
  };

  return { thoughts, question, doc };
}

describe("compileQuestionReferenceTiers & simulateThoughtMatch", () => {
  it("matches .tres tier partition byte-order identically and excludes drafts", () => {
    const { question, doc } = makeFixture();
    const compiled = compileQuestionReferenceTiers(question);

    expect(compiled.thought_thought_combinations.map((e) => [e.row.id, e.a, e.b])).toEqual([
      ["t1_val_rage", "validate", "rage"],
    ]);
    expect(compiled.thought_category_combinations.map((e) => [e.row.id, e.a, e.b])).toEqual([
      ["t2_adv_neg", "advise", "negative"],
      ["t2_adv_feel_shadowed", "advise", "feeling"],
    ]);
    expect(compiled.category_category_combinations.map((e) => [e.row.id, e.a, e.b])).toEqual([
      ["t3_feel_feel", "feeling", "feeling"],
      ["t3_obj_jas_shadowed", "object", "jas"],
      ["t3_obj_obj_unreachable", "object", "object"],
    ]);

    const tres = emitAllTresFiles(doc).find((f) => f.kind === "question_reference")!;
    expect(tres.content).not.toContain("Blank draft");
    expect(tres.content).not.toContain("Half-filled draft");
    const negIdx = tres.content.indexOf('b = "negative"');
    const feelIdx = tres.content.indexOf('b = "feeling"');
    expect(negIdx).toBeGreaterThan(-1);
    expect(feelIdx).toBeGreaterThan(negIdx);
  });

  it("enforces T1 > T2 > T3 priority, strip_edges().to_lower(), and marks shadowed trace steps", () => {
    const { thoughts, question } = makeFixture();
    const advise = thoughts.find((t) => t.thought_id === "advise")!;
    const rage = thoughts.find((t) => t.thought_id === "rage")!;
    const validate = thoughts.find((t) => t.thought_id === "validate")!;

    // Whitespace + uppercase input mirrors Godot strip_edges().to_lower()
    const t1 = simulateThoughtMatch(
      question,
      { ...rage, thought_id: "  RAGE " },
      { ...validate, thought_id: "Validate" }
    );
    expect(t1.matchedCombo?.id).toBe("t1_val_rage");
    expect(t1.matchedTier).toBe("T1");
    expect(t1.matchedTierIndex).toBe(0);
    expect(t1.previewText).toBe("It's okay to be angry.");
    // Draft rows must never appear in trace
    expect(t1.trace.some((s) => s.rowId.startsWith("draft_"))).toBe(false);

    // Advise + Rage hits T2 #1 (advise + negative), shadows T2 #2 (advise + feeling) and T3 #1 (feeling + feeling)
    const t2 = simulateThoughtMatch(question, advise, rage);
    expect(t2.matchedCombo?.id).toBe("t2_adv_neg");
    expect(t2.matchedTier).toBe("T2");
    expect(t2.matchedTierIndex).toBe(0);
    expect(t2.matchedViaSwappedTier2).toBe(false);

    const shadowedFeel = t2.trace.find((s) => s.rowId === "t2_adv_feel_shadowed")!;
    expect(shadowedFeel.skippedAfterMatch).toBe(true);
    expect(shadowedFeel.wouldHaveMatched).toBe(true);
    expect(shadowedFeel.reason).toContain("Shadowed by T2 #1");

    const skippedUnrelated = t2.trace.find((s) => s.rowId === "t3_obj_jas_shadowed")!;
    expect(skippedUnrelated.skippedAfterMatch).toBe(true);
    expect(skippedUnrelated.wouldHaveMatched).toBe(false);
  });

  it("diverges accurately between patched_symmetric and legacy_left_id_right_tag Tier 2 modes", () => {
    const { thoughts, question } = makeFixture();
    const advise = thoughts.find((t) => t.thought_id === "advise")!;
    const rage = thoughts.find((t) => t.thought_id === "rage")!;

    // Direct order (Advise left, Rage right) matches in both modes
    const directPatched = simulateThoughtMatch(question, advise, rage, {
      tier2Mode: "patched_symmetric",
    });
    const directLegacy = simulateThoughtMatch(question, advise, rage, {
      tier2Mode: "legacy_left_id_right_tag",
    });
    expect(directPatched.matchedCombo?.id).toBe("t2_adv_neg");
    expect(directLegacy.matchedCombo?.id).toBe("t2_adv_neg");

    // Reversed order (Rage left, Advise right):
    // - patched_symmetric hits T2 #1 with matchedViaSwappedTier2 === true
    // - legacy_left_id_right_tag misses BOTH T2 rules and logs asymmetry reason
    const swapPatched = simulateThoughtMatch(question, rage, advise, {
      tier2Mode: "patched_symmetric",
    });
    expect(swapPatched.matchedCombo?.id).toBe("t2_adv_neg");
    expect(swapPatched.matchedViaSwappedTier2).toBe(true);

    const swapLegacy = simulateThoughtMatch(question, rage, advise, {
      tier2Mode: "legacy_left_id_right_tag",
    });
    expect(swapLegacy.matchedCombo).toBeNull();
    const legacyStep = swapLegacy.trace.find((s) => s.rowId === "t2_adv_neg")!;
    expect(legacyStep.passed).toBe(false);
    expect(legacyStep.reason).toContain("unpatched Godot T2 asymmetry");
  });
});

describe("thoughtSystemSimReducer state machine & chip conservation", () => {
  it("conserves chips, replaces slots, handles right-click return, swap, and hover telemetry", () => {
    const { thoughts, question } = makeFixture();
    const poolIds = ["advise", "validate", "joy", "rage"];
    let state = createInitialThoughtSimState(poolIds, thoughts, "legacy_left_id_right_tag");

    expect(getAvailableBubbleThoughts(state, thoughts).map((t) => t.thought_id)).toEqual(poolIds);
    expect(state.inputsChecked).toBe(false);

    // Hover telemetry
    state = thoughtSystemSimReducer(state, { type: "hoverThought", thoughtId: "advise" });
    expect(state.hoveredThoughtId).toBe("advise");

    // Slot advise into left -> auto-clears hover, removes advise from bubble
    state = thoughtSystemSimReducer(state, {
      type: "slotThought",
      thoughtId: "advise",
      slot: "left",
      question,
      thoughts,
    });
    expect(state.hoveredThoughtId).toBeNull();
    expect(state.leftInputId).toBe("advise");
    expect(state.inputsChecked).toBe(false);
    expect(getAvailableBubbleThoughts(state, thoughts).map((t) => t.thought_id)).toEqual([
      "validate",
      "joy",
      "rage",
    ]);

    // Attempting to auto-slot advise again is a no-op (cannot duplicate chip)
    const afterDup = thoughtSystemSimReducer(state, {
      type: "slotThought",
      thoughtId: "advise",
      slot: "auto",
      question,
      thoughts,
    });
    expect(afterDup.rightInputId).toBeNull();

    // Slot rage into right -> evaluates immediately in Legacy mode -> T2 match
    state = thoughtSystemSimReducer(state, {
      type: "slotThought",
      thoughtId: "rage",
      slot: "right",
      question,
      thoughts,
    });
    expect(state.inputsChecked).toBe(true);
    expect(state.currentCombo?.id).toBe("t2_adv_neg");
    expect(state.submissionPreviewText).toBe("It's okay to not be happy.");

    // Swap Left <-> Right in Legacy mode -> drops to No match
    state = thoughtSystemSimReducer(state, { type: "swapSlots", question, thoughts });
    expect(state.leftInputId).toBe("rage");
    expect(state.rightInputId).toBe("advise");
    expect(state.inputsChecked).toBe(true);
    expect(state.currentCombo).toBeNull();
    expect(state.submissionPreviewText).toBe("");

    // Switching to Patched mode re-evaluates immediately to T2 match
    state = thoughtSystemSimReducer(state, {
      type: "setTier2Mode",
      tier2Mode: "patched_symmetric",
      question,
      thoughts,
    });
    expect(state.currentCombo?.id).toBe("t2_adv_neg");
    expect(state.lastResult?.matchedViaSwappedTier2).toBe(true);

    // Replacing right slot returns advise back to bubble
    state = thoughtSystemSimReducer(state, {
      type: "slotThought",
      thoughtId: "validate",
      slot: "right",
      question,
      thoughts,
    });
    expect(state.currentCombo?.id).toBe("t1_val_rage");
    expect(getAvailableBubbleThoughts(state, thoughts).map((t) => t.thought_id)).toContain(
      "advise"
    );

    // Dragging right chip (validate) onto left moves/swaps cleanly without duplication
    state = thoughtSystemSimReducer(state, {
      type: "slotThought",
      thoughtId: "validate",
      slot: "left",
      question,
      thoughts,
    });
    expect(state.leftInputId).toBe("validate");
    expect(state.rightInputId).toBe("rage");

    // Right-click returnSlot clears inputsChecked, currentCombo, preview, and returns chip to bubble
    state = thoughtSystemSimReducer(state, { type: "returnSlot", slot: "left" });
    expect(state.leftInputId).toBeNull();
    expect(state.inputsChecked).toBe(false);
    expect(state.currentCombo).toBeNull();
    expect(state.submissionPreviewText).toBe("");
    expect(getAvailableBubbleThoughts(state, thoughts).map((t) => t.thought_id)).toContain(
      "validate"
    );
  });
});

describe("runPairCoverageMatrix", () => {
  it("computes n(n-1)/2 pairs, tier breakdowns, missing dialogue counts, and shadowed rules", () => {
    const { thoughts, question } = makeFixture();
    const knownPaths = new Set([
      "src/data/dialogue/branches/val_rage.dialogue",
      "src/data/dialogue/branches/feel_feel.dialogue",
    ]);

    const report = runPairCoverageMatrix(
      question,
      thoughts,
      thoughts.map((t) => t.thought_id),
      {
        tier2Mode: "patched_symmetric",
        knownDialoguePaths: knownPaths,
      }
    );

    // 6 thoughts => 6*5/2 = 15 distinct unordered pairs
    expect(report.summary.totalPairs).toBe(15);
    expect(report.cells.length).toBe(15);
    expect(
      report.summary.t1Count +
        report.summary.t2Count +
        report.summary.t3Count +
        report.summary.unmatchedCount
    ).toBe(15);

    // t1_val_rage wins (validate, rage)
    expect(report.summary.t1Count).toBe(1);
    // t2_adv_neg wins (advise, rage); t2_adv_feel_shadowed wins (advise, joy)
    expect(report.summary.t2Count).toBe(2);
    // t3_feel_feel wins (joy, rage); t3_obj_jas_shadowed wins (psp, diary)
    expect(report.summary.t3Count).toBe(2);
    expect(report.summary.matchedPairs).toBe(5);
    expect(report.summary.unmatchedCount).toBe(10);

    // t2_adv_neg & t3_obj_jas_shadowed have empty dialoguePath; t2_adv_feel_shadowed points to missing.dialogue
    expect(report.summary.matchedWithoutDialogueCount).toBe(2);
    expect(report.summary.matchedWithMissingDialogueCount).toBe(1);

    // t3_obj_obj_unreachable is shadowed by t3_obj_jas_shadowed on (psp, diary)
    expect(report.summary.unreachableRecipeIds).toContain("t3_obj_obj_unreachable");
    expect(report.summary.shadowedRecipeIds).toContain("t3_obj_obj_unreachable");
    expect(report.summary.shadowedByMap.t3_obj_obj_unreachable).toEqual([
      "t3_obj_jas_shadowed",
    ]);
  });
});
