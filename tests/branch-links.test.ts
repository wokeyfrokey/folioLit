/**
 * `branch_links` (Branch ⇄ Question continuation graph) core coverage.
 *
 * Locks: sidecar-only schema (no `.tres` emission churn), key normalization,
 * byte-stability for legacy docs, the rename/delete cascades, and all five
 * new graph-linter rules (including the Entry-branch orphan carve-out and the
 * "no false UNREACHABLE noise until an Entry root exists" guard).
 */
import { describe, expect, it } from "vitest";
import {
  countQuestionIncomingBranchLinks,
  createEmptyQuestionCanvas,
  createEmptyThoughtFormulas,
  emitAllTresFiles,
  getBranchUsageSummary,
  isEntryDialogueBranch,
  lintThoughtFormulas,
  parseThoughtFormulas,
  renameDialogueRefInFormulas,
  renameQuestionId,
  serializeThoughtFormulas,
  setBranchNextQuestion,
  type FormulaLintDiagnostic,
  type QuestionEntry,
  type ThoughtFormulasDocument,
  type ThoughtItem,
} from "../src/core/thought-formulas";

function thought(id: string): ThoughtItem {
  return { thought_id: id, thought_name: id, categories: [] };
}

function question(
  id: string,
  combos: { id: string; a: string; b: string; dialoguePath: string }[],
  askedBy: string | null = null
): QuestionEntry {
  return {
    question_id: id,
    question_name: id,
    question_text: `Q ${id}`,
    asked_by: askedBy,
    combinations: combos.map((c) => ({
      id: c.id,
      slotA: { kind: "thought", value: c.a },
      slotB: { kind: "thought", value: c.b },
      reply_summary: `reply ${c.id}`,
      dialoguePath: c.dialoguePath,
    })),
    canvas: createEmptyQuestionCanvas(),
  };
}

function docWithQuestions(
  questions: QuestionEntry[],
  thoughts: ThoughtItem[] = [thought("a"), thought("b")]
): ThoughtFormulasDocument {
  return {
    ...createEmptyThoughtFormulas(),
    thoughts,
    questions,
  };
}

function codes(diags: FormulaLintDiagnostic[]): string[] {
  return diags.map((d) => d.code);
}

describe("branch_links schema & serialization", () => {
  it("BL-01: legacy documents stay byte-identical (no branch_links key)", () => {
    const doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
    ]);
    const serialized = serializeThoughtFormulas(doc);
    expect(serialized).not.toContain("branch_links");
    // Round-trip parse never synthesizes the key either.
    const reparsed = parseThoughtFormulas(serialized);
    expect(reparsed.branch_links).toBeUndefined();
  });

  it("BL-02: normalizes keys, sorts lexicographically, omits null targets", () => {
    let doc = docWithQuestions([
      question("q2", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("q1", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/two.dialogue" }]),
    ]);
    doc = setBranchNextQuestion(doc, "./d//Zeta.dialogue", "q2");
    doc = setBranchNextQuestion(doc, "/d/Alpha.dialogue", "q1");
    // A null target must NOT create a persisted entry.
    doc = setBranchNextQuestion(doc, "d/Ghost.dialogue", null);

    const serialized = serializeThoughtFormulas(doc);
    const keys = Object.keys(parseThoughtFormulas(serialized).branch_links ?? {});
    expect(keys).toEqual(["d/Alpha.dialogue", "d/Zeta.dialogue"]);
    expect(serialized).not.toContain("Ghost.dialogue");

    // Keys appear in sorted order inside the raw text.
    expect(serialized.indexOf("d/Alpha.dialogue")).toBeLessThan(
      serialized.indexOf("d/Zeta.dialogue")
    );
  });

  it("BL-03: malformed branch_links fall back to a clean document on parse", () => {
    const raw = JSON.stringify(
      {
        schema_version: 1,
        questions: [{ question_id: "q1", combinations: [] }],
        branch_links: "not-an-object",
      },
      null,
      2
    );
    expect(parseThoughtFormulas(raw).branch_links).toBeUndefined();

    const rawEntryBad = JSON.stringify(
      {
        schema_version: 1,
        questions: [{ question_id: "q1", combinations: [] }],
        branch_links: { "d/one.dialogue": { next_question_id: 42 } },
      },
      null,
      2
    );
    // Non-string target => entry dropped (no key emitted).
    expect(
      Object.keys(parseThoughtFormulas(rawEntryBad).branch_links ?? {})
    ).toEqual([]);
  });
});

describe("branch_links .tres emission is sidecar-only", () => {
  it("BL-04: populating branch_links yields ZERO diff to emitted Godot files", () => {
    const base = docWithQuestions([
      question("q1", [
        { id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" },
        { id: "r2", a: "a", b: "b", dialoguePath: "d/two.dialogue" },
      ]),
      question("q2", [
        { id: "r3", a: "a", b: "b", dialoguePath: "d/three.dialogue" },
      ]),
    ]);
    const linked = setBranchNextQuestion(
      setBranchNextQuestion(base, "d/one.dialogue", "q2"),
      "d/three.dialogue",
      "q1"
    );

    const before = emitAllTresFiles(base);
    const after = emitAllTresFiles(linked);
    const byPath = (files: typeof before) =>
      Object.fromEntries(files.map((f) => [f.repoPath, f.content]));
    const beforeMap = byPath(before);
    const afterMap = byPath(after);
    expect(Object.keys(afterMap).sort()).toEqual(Object.keys(beforeMap).sort());
    for (const path of Object.keys(beforeMap)) {
      expect(afterMap[path]).toBe(beforeMap[path]);
    }
  });
});

describe("branch_links cascades", () => {
  it("BL-05: renaming a .dialogue reference re-keys branch_links", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/old.dialogue" }]),
      question("q2", []),
    ]);
    doc = setBranchNextQuestion(doc, "d/old.dialogue", "q2");
    doc = renameDialogueRefInFormulas(doc, "d/old.dialogue", "d/new.dialogue");

    expect(Object.keys(doc.branch_links ?? {})).toEqual(["d/new.dialogue"]);
    expect(doc.branch_links?.["d/new.dialogue"]).toEqual({ next_question_id: "q2" });
    expect(doc.branch_links?.["d/old.dialogue"]).toBeUndefined();
    expect(doc.questions[0]!.combinations[0]!.dialoguePath).toBe("d/new.dialogue");
  });

  it("BL-06: renaming a question_id updates next_question_id targets", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("old_q", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/two.dialogue" }]),
    ]);
    doc = setBranchNextQuestion(doc, "d/one.dialogue", "old_q");
    doc = renameQuestionId(doc, "old_q", "new_q");

    expect(doc.branch_links?.["d/one.dialogue"]).toEqual({
      next_question_id: "new_q",
    });
  });

  it("BL-07: deleting a target question preserves the dangling link (flag broken)", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("q2", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/two.dialogue" }]),
    ]);
    doc = setBranchNextQuestion(doc, "d/one.dialogue", "q2");
    // App deletes a question by filtering it out; the link must survive as a
    // dangling reference so the linter flags it (not silently END).
    const afterDelete = { ...doc, questions: doc.questions.filter((q) => q.question_id !== "q2") };
    expect(afterDelete.branch_links?.["d/one.dialogue"]).toEqual({
      next_question_id: "q2",
    });
    const diags = lintThoughtFormulas(afterDelete, new Set(["d/one.dialogue", "d/two.dialogue"]));
    expect(codes(diags)).toContain("BROKEN_BRANCH_NEXT_QUESTION");
  });

  it("BL-08: countQuestionIncomingBranchLinks lists every pointing path (sorted)", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/beta.dialogue" }]),
      question("q2", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/alpha.dialogue" }]),
    ]);
    doc = setBranchNextQuestion(doc, "d/beta.dialogue", "q2");
    doc = setBranchNextQuestion(doc, "d/alpha.dialogue", "q2");
    doc = setBranchNextQuestion(doc, "d/other.dialogue", "q1");
    expect(countQuestionIncomingBranchLinks(doc, "q2")).toEqual([
      "d/alpha.dialogue",
      "d/beta.dialogue",
    ]);
    expect(countQuestionIncomingBranchLinks(undefined, "q2")).toEqual([]);
  });
});

describe("getBranchUsageSummary", () => {
  it("BL-09: Shared ×N counts + Entry classification", () => {
    let doc = docWithQuestions([
      question("q1", [
        { id: "r1", a: "a", b: "b", dialoguePath: "d/shared.dialogue" },
        { id: "r2", a: "a", b: "b", dialoguePath: "d/shared.dialogue" },
      ]),
      question("q2", [
        { id: "r3", a: "a", b: "b", dialoguePath: "d/cross.dialogue" },
      ]),
    ]);
    // entry.dialogue has no combo rows -> Entry once a next question is set.
    doc = setBranchNextQuestion(doc, "d/entry.dialogue", "q1");
    const summary = getBranchUsageSummary(doc);

    expect(summary["d/shared.dialogue"]).toMatchObject({
      totalRefs: 2,
      isEntry: false,
    });
    expect(summary["d/entry.dialogue"]).toMatchObject({
      totalRefs: 0,
      isEntry: true,
      nextQuestionId: "q1",
    });
    expect(isEntryDialogueBranch(doc, "d/entry.dialogue")).toBe(true);
    expect(isEntryDialogueBranch(doc, "d/cross.dialogue")).toBe(false);
  });
});

describe("branch_links linter rules", () => {
  it("BL-10: BROKEN_BRANCH_LINK_FILE for a missing target file", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("q2", []),
    ]);
    doc = setBranchNextQuestion(doc, "d/gone.dialogue", "q2");
    const diags = lintThoughtFormulas(doc, new Set(["d/one.dialogue"]));
    const file = diags.find((d) => d.code === "BROKEN_BRANCH_LINK_FILE");
    expect(file).toBeDefined();
    expect(file?.dialoguePath).toBe("d/gone.dialogue");
  });

  it("BL-11: CROSS_QUESTION_SHARED_BRANCH when 2+ questions reference one file", () => {
    const doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/shared.dialogue" }]),
      question("q2", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/shared.dialogue" }]),
    ]);
    const diags = lintThoughtFormulas(doc, new Set(["d/shared.dialogue"]));
    expect(codes(diags)).toContain("CROSS_QUESTION_SHARED_BRANCH");
  });

  it("BL-12: BRANCH_LINK_CYCLE reports the exact q -> dialogue -> q chain", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/b1.dialogue" }]),
      question("q2", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/b2.dialogue" }]),
    ]);
    doc = setBranchNextQuestion(doc, "d/b1.dialogue", "q2");
    doc = setBranchNextQuestion(doc, "d/b2.dialogue", "q1");
    const diags = lintThoughtFormulas(
      doc,
      new Set(["d/b1.dialogue", "d/b2.dialogue"])
    );
    const cycle = diags.find((d) => d.code === "BRANCH_LINK_CYCLE");
    expect(cycle).toBeDefined();
    expect(cycle?.message).toMatch(/q1/);
    expect(cycle?.message).toMatch(/q2/);
  });

  it("BL-13: UNREACHABLE_QUESTION is silent until an Entry root exists", () => {
    // Two disconnected questions, no branch_links at all -> no unreachable noise.
    const doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("q2", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/two.dialogue" }]),
    ]);
    const diags = lintThoughtFormulas(
      doc,
      new Set(["d/one.dialogue", "d/two.dialogue"])
    );
    expect(codes(diags)).not.toContain("UNREACHABLE_QUESTION");
  });

  it("BL-14: after an Entry root exists, orphaned questions flag UNREACHABLE_QUESTION", () => {
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("q2", [{ id: "r2", a: "a", b: "b", dialoguePath: "d/two.dialogue" }]),
      question("q3", []), // fully disconnected
    ]);
    // entry -> q1, and q1 -> q2 via one.dialogue, so q3 is unreachable.
    doc = setBranchNextQuestion(doc, "d/entry.dialogue", "q1");
    doc = setBranchNextQuestion(doc, "d/one.dialogue", "q2");
    const diags = lintThoughtFormulas(
      doc,
      new Set(["d/entry.dialogue", "d/one.dialogue", "d/two.dialogue"])
    );
    const unreachable = diags.filter((d) => d.code === "UNREACHABLE_QUESTION");
    expect(unreachable.map((d) => d.questionId).sort()).toEqual(["q3"]);
  });

  it("BL-15: Entry branches suppress the ORPHAN_DIALOGUE_FILE warning", () => {
    // entry.dialogue lives in the default orphanScanFolder and is unreferenced
    // by combos, but a valid Entry link must keep it from being flagged orphan.
    let doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
      question("q2", []),
    ]);
    doc = setBranchNextQuestion(
      doc,
      "src/data/dialogue/branches/entry.dialogue",
      "q1"
    );
    const diags = lintThoughtFormulas(
      doc,
      new Set([
        "d/one.dialogue",
        "src/data/dialogue/branches/entry.dialogue",
      ])
    );
    expect(codes(diags)).not.toContain("ORPHAN_DIALOGUE_FILE");
  });

  it("BL-16: an unreferenced branch with NO entry link still warns ORPHAN_DIALOGUE_FILE", () => {
    const doc = docWithQuestions([
      question("q1", [{ id: "r1", a: "a", b: "b", dialoguePath: "d/one.dialogue" }]),
    ]);
    const diags = lintThoughtFormulas(
      doc,
      new Set([
        "d/one.dialogue",
        "src/data/dialogue/branches/stray.dialogue",
      ])
    );
    const orphan = diags.find((d) => d.code === "ORPHAN_DIALOGUE_FILE");
    expect(orphan?.dialoguePath).toBe("src/data/dialogue/branches/stray.dialogue");
  });
});
