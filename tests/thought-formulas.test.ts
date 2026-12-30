import { describe, expect, it } from "vitest";
import {
  DEFAULT_FORMULA_EXPORT_SETTINGS,
  FOLIOLIT_GENERATED_HEADER,
  THOUGHT_FORMULAS_PATH,
  analyzeQuestionCoverage,
  canonicalizeSlots,
  computeTresDeletions,
  countTagUsage,
  countThoughtUsage,
  createEmptyQuestionCanvas,
  createEmptyThoughtFormulas,
  deleteCategoryTag,
  deleteThought,
  deriveTier,
  emitAllTresFiles,
  escapeGdString,
  evaluateThoughtPair,
  findQuestionsReferencingDialogue,
  isValidFormulaId,
  joinResPath,
  lintThoughtFormulas,
  parseExistingTresMetadata,
  parseThoughtFormulas,
  parseThoughtFormulasWithStatus,
  renameCategoryTag,
  renameDialogueRefInFormulas,
  renameThoughtId,
  reorderWithinTier,
  serializeThoughtFormulas,
  slugifyFormulaId,
  type ExistingTresMetadata,
  type ThoughtFormulasDocument,
} from "../src/core/thought-formulas";
import {
  ScopeViolationError,
  assertPathInScope,
} from "../src/drivers/repositories/github-octokit/push";
import { createEmptyFolioMap } from "../src/core/foliomap";
import { DEFAULT_FOLDER_ID } from "../src/core/ast/folder-model";
import type { NarrativeProjectAST } from "../src/core/ast/narrative-ast";
import {
  buildWorkspacePushPlan,
  projectThoughtFormulasPending,
} from "../src/studio/utils/push-mutations";
import { buildProjectThoughtFormulas } from "../src/studio/utils/workspace-pull";
import { applyPublishedBaseline } from "../src/studio/topbar/publish-baseline";
import { computeFormulaSugiyamaLayout } from "../src/studio/recipes/formula-layout-adapter";
import { ThoughtFormulasHistoryEngine } from "../src/studio/recipes/useThoughtFormulasHistory";
import { driverRegistry } from "../src/core/registry/driver-registry";
import { registerGodotNathanHoadDialect } from "../src/drivers/dialects/godot-nathan-hoad";

registerGodotNathanHoadDialect(undefined, true);

function makeSampleDoc(): ThoughtFormulasDocument {
  return {
    schema_version: 1,
    export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
    canonical_tags: ["Object", "Feeling", "Jas"],
    thoughts: [
      { thought_id: "psp", thought_name: "Console", tags: ["Object", "Jas"], file_slug: "console" },
      { thought_id: "tired", thought_name: "Tired", tags: ["Feeling"] },
      { thought_id: "happy", thought_name: "Happy", tags: ["Feeling"] },
      { thought_id: "mom", thought_name: "Mom", tags: ["Jas"] },
    ],
    questions: [
      {
        question_id: "how_are_you",
        question_name: "How Are You",
        question_text: "How are you feeling?",
        available_thoughts: ["psp", "tired", "happy"],
        combinations: [
          {
            id: "mix_t1",
            slotA: { kind: "thought", value: "psp" },
            slotB: { kind: "thought", value: "tired" },
            reply_summary: "Dad notices the handheld glow late at night.",
            dialoguePath: "src/data/dialogue/branches/hay_psp_tired.dialogue",
          },
          {
            id: "mix_t2",
            // Intentionally stored category-first to verify canonicalization on emit/eval
            slotA: { kind: "category", value: "Feeling" },
            slotB: { kind: "thought", value: "psp" },
            reply_summary: "Dad asks if the console still helps unwind.",
            dialoguePath: "src/data/dialogue/branches/hay_psp_feeling.dialogue",
          },
          {
            id: "mix_t3_double_feel",
            slotA: { kind: "category", value: "Feeling" },
            slotB: { kind: "category", value: "Feeling" },
            reply_summary: "Dad checks in gently on mixed feelings.",
            dialoguePath: "src/data/dialogue/branches/hay_feel_feel.dialogue",
          },
          {
            id: "mix_t3_converge",
            slotA: { kind: "category", value: "Object" },
            slotB: { kind: "category", value: "Jas" },
            reply_summary: "Shared branch convergence check.",
            dialoguePath: "src/data/dialogue/branches/hay_psp_feeling.dialogue",
          },
          {
            id: "mix_draft",
            slotA: { kind: "thought", value: "mom" },
            slotB: null,
            reply_summary: "Unfinished idea",
            dialoguePath: "",
          },
        ],
        canvas: createEmptyQuestionCanvas(),
      },
    ],
  };
}

function makeProject(doc: ThoughtFormulasDocument): NarrativeProjectAST {
  const baseline = serializeThoughtFormulas(doc);
  return {
    projectId: "proj-1",
    repoSlug: "wokeyfrokey/across-the-table",
    branch: "main",
    baseCommitSha: "abc123",
    targetDialogueDir: "src/data/dialogue",
    folders: [
      {
        id: DEFAULT_FOLDER_ID,
        name: "Default",
        slug: "",
        isDefault: true,
        isImmutable: true,
        order: 0,
      },
    ],
    files: {},
    folioMaps: { "src/data/dialogue/story.foliomap": createEmptyFolioMap("Story") },
    folioMapsBaseline: {},
    thoughtFormulas: doc,
    thoughtFormulasBaseline: baseline,
    existingTresMeta: {},
  };
}

describe("thought-formulas serialization & helpers", () => {
  it("round-trips thought_formulas.folioformula deterministically", () => {
    const doc = makeSampleDoc();
    const first = serializeThoughtFormulas(doc);
    expect(first.endsWith("\n")).toBe(true);
    const parsed = parseThoughtFormulas(first);
    expect(serializeThoughtFormulas(parsed)).toBe(first);
  });

  it("falls back gracefully on malformed JSON and merges default export_settings", () => {
    expect(parseThoughtFormulas("{not-json")).toEqual(createEmptyThoughtFormulas());
    expect(parseThoughtFormulas(null)).toEqual(createEmptyThoughtFormulas());
    const partial = parseThoughtFormulas(
      JSON.stringify({
        schema_version: 1,
        export_settings: { dataRootDir: "custom/data" },
        canonical_tags: [],
        thoughts: [],
        questions: [],
      })
    );
    expect(partial.export_settings.dataRootDir).toBe("custom/data");
    expect(partial.export_settings.thoughtScriptPath).toBe(
      DEFAULT_FORMULA_EXPORT_SETTINGS.thoughtScriptPath
    );
  });

  it("validates and slugifies formula IDs", () => {
    expect(isValidFormulaId("how_are_you_2")).toBe(true);
    expect(isValidFormulaId("HowAreYou")).toBe(false);
    expect(isValidFormulaId("bad-id")).toBe(false);
    expect(isValidFormulaId("")).toBe(false);
    expect(slugifyFormulaId("How Are You?!")).toBe("how_are_you");
  });

  it("derives tiers and canonicalizes T2 without flipping half-filled drafts", () => {
    expect(deriveTier(null, { kind: "thought", value: "psp" })).toBe("draft");
    expect(
      deriveTier({ kind: "thought", value: "psp" }, { kind: "thought", value: "tired" })
    ).toBe("T1");
    expect(
      deriveTier({ kind: "category", value: "Feeling" }, { kind: "thought", value: "psp" })
    ).toBe("T2");
    expect(
      deriveTier({ kind: "category", value: "Feeling" }, { kind: "category", value: "Object" })
    ).toBe("T3");

    const halfDraft = canonicalizeSlots({ kind: "category", value: "Feeling" }, null);
    expect(halfDraft.slotA).toEqual({ kind: "category", value: "Feeling" });
    expect(halfDraft.slotB).toBeNull();

    const t2 = canonicalizeSlots(
      { kind: "category", value: "Feeling" },
      { kind: "thought", value: "psp" }
    );
    expect(t2.slotA).toEqual({ kind: "thought", value: "psp" });
    expect(t2.slotB).toEqual({ kind: "category", value: "Feeling" });
  });

  it("reorders only within the same derived tier", () => {
    const q = makeSampleDoc().questions[0]!;
    const reordered = reorderWithinTier(q, "mix_t3_converge", "up");
    const ids = reordered.combinations.map((r) => r.id);
    expect(ids.indexOf("mix_t3_converge")).toBeLessThan(ids.indexOf("mix_t3_double_feel"));
    // Trying to move first T1 up does not cross into another tier.
    expect(reorderWithinTier(q, "mix_t1", "up")).toEqual(q);
  });
});

describe("global cross-question cascades", () => {
  it("renames thought_id only on kind === 'thought' slots and available_thoughts", () => {
    const doc = makeSampleDoc();
    // Add a category with the same name as a thought_id to verify strict kind separation
    doc.canonical_tags.push("psp");
    doc.questions[0]!.combinations.push({
      id: "mix_cat_same_name",
      slotA: { kind: "category", value: "psp" },
      slotB: { kind: "category", value: "Feeling" },
      reply_summary: "cat test",
      dialoguePath: "src/data/dialogue/branches/hay_feel_feel.dialogue",
    });

    const renamed = renameThoughtId(doc, "psp", "handheld");
    expect(renamed.thoughts.some((t) => t.thought_id === "handheld")).toBe(true);
    expect(renamed.questions[0]!.available_thoughts).toContain("handheld");
    expect(renamed.questions[0]!.combinations.find((r) => r.id === "mix_t1")!.slotA).toEqual({
      kind: "thought",
      value: "handheld",
    });
    expect(
      renamed.questions[0]!.combinations.find((r) => r.id === "mix_cat_same_name")!.slotA
    ).toEqual({ kind: "category", value: "psp" });
  });

  it("renames category tags case-insensitively and counts/deletes accurately", () => {
    const doc = makeSampleDoc();
    expect(countThoughtUsage(doc, "psp")).toEqual({
      totalRecipes: 2,
      questionCount: 1,
      questionIds: ["how_are_you"],
    });
    expect(countTagUsage(doc, "feeling")).toEqual({
      totalRecipes: 2,
      questionCount: 1,
      questionIds: ["how_are_you"],
    });

    const renamedTag = renameCategoryTag(doc, "feeling", "Emotion");
    expect(renamedTag.canonical_tags).toContain("Emotion");
    expect(renamedTag.thoughts.find((t) => t.thought_id === "tired")!.tags).toEqual(["Emotion"]);
    expect(
      renamedTag.questions[0]!.combinations.find((r) => r.id === "mix_t2")!.slotA
    ).toEqual({ kind: "category", value: "Emotion" });

    const delThought = deleteThought(doc, "psp");
    expect(delThought.thoughts.some((t) => t.thought_id === "psp")).toBe(false);
    expect(delThought.questions[0]!.combinations.find((r) => r.id === "mix_t1")!.slotA).toBeNull();
    expect(delThought.questions[0]!.available_thoughts).not.toContain("psp");

    const delTag = deleteCategoryTag(doc, "Feeling");
    expect(delTag.canonical_tags).not.toContain("Feeling");
    expect(
      delTag.questions[0]!.combinations.find((r) => r.id === "mix_t3_double_feel")!.slotA
    ).toBeNull();
  });

  it("renames and locates dialogue branch references across questions", () => {
    const doc = makeSampleDoc();
    doc.questions[0]!.canvas.portalNodes = {
      "src/data/dialogue/branches/hay_psp_feeling.dialogue": { x: 900, y: 120 },
    };
    expect(
      findQuestionsReferencingDialogue(doc, "src/data/dialogue/branches/hay_psp_feeling.dialogue")
    ).toEqual([
      { question_id: "how_are_you", question_name: "How Are You", count: 2 },
    ]);

    const moved = renameDialogueRefInFormulas(
      doc,
      "src/data/dialogue/branches/hay_psp_feeling.dialogue",
      "src/data/dialogue/branches/hay_psp_emotion.dialogue"
    );
    expect(
      moved.questions[0]!.canvas.portalNodes["src/data/dialogue/branches/hay_psp_emotion.dialogue"]
    ).toEqual({ x: 900, y: 120 });
    expect(moved.questions[0]!.combinations.find((r) => r.id === "mix_t2")!.dialoguePath).toBe(
      "src/data/dialogue/branches/hay_psp_emotion.dialogue"
    );
  });
});

describe("evaluateThoughtPair live matching simulator", () => {
  it("enforces T1 > T2 (symmetric) > T3, trimming/lowercasing, and first-match-wins", () => {
    const doc = makeSampleDoc();
    const q = doc.questions[0]!;
    const psp = doc.thoughts[0]!;
    const tired = doc.thoughts[1]!;
    const happy = doc.thoughts[2]!;
    const mom = doc.thoughts[3]!;

    // T1 order-independent + whitespace/case normalization
    const t1 = evaluateThoughtPair(
      q,
      { ...tired, thought_id: "  TIRED " },
      { ...psp, thought_id: "PSP" }
    );
    expect(t1.matched).toBe(true);
    expect(t1.tier).toBe("T1");
    expect(t1.row?.id).toBe("mix_t1");

    // T2 direct hit (left thought = psp, right tag = Feeling)
    const t2Direct = evaluateThoughtPair(q, psp, happy);
    expect(t2Direct.matched).toBe(true);
    expect(t2Direct.tier).toBe("T2");
    expect(t2Direct.matchedViaSwappedTier2).toBe(false);

    // T2 symmetric hit (right thought = psp, left tag = Feeling)
    const t2Swap = evaluateThoughtPair(q, happy, psp);
    expect(t2Swap.matched).toBe(true);
    expect(t2Swap.tier).toBe("T2");
    expect(t2Swap.matchedViaSwappedTier2).toBe(true);

    // T3 #Feeling + #Feeling
    const t3 = evaluateThoughtPair(q, tired, happy);
    expect(t3.matched).toBe(true);
    expect(t3.tier).toBe("T3");
    expect(t3.row?.id).toBe("mix_t3_double_feel");

    // No match
    const miss = evaluateThoughtPair(q, mom, mom);
    expect(miss.matched).toBe(false);
  });
});

describe("lintThoughtFormulas", () => {
  it("allows #Feeling + #Feeling and branch convergence, and flags real issues", () => {
    const doc = makeSampleDoc();
    const paths = new Set([
      "src/data/dialogue/branches/hay_psp_tired.dialogue",
      "src/data/dialogue/branches/hay_psp_feeling.dialogue",
      "src/data/dialogue/branches/hay_feel_feel.dialogue",
      "src/data/dialogue/branches/orphan_scene.dialogue",
    ]);

    const diags = lintThoughtFormulas(doc, paths);
    // Valid double-category pair must NOT trigger SELF_PAIR_THOUGHT
    expect(diags.some((d) => d.code === "SELF_PAIR_THOUGHT")).toBe(false);
    // Draft row and unassigned path should warn
    expect(diags.some((d) => d.code === "INCOMPLETE_RECIPE" && d.rowId === "mix_draft")).toBe(true);
    expect(
      diags.some((d) => d.code === "UNASSIGNED_DIALOGUE_PATH" && d.rowId === "mix_draft")
    ).toBe(true);
    // Orphan dialogue inside orphanScanFolder should warn
    expect(
      diags.some(
        (d) =>
          d.code === "ORPHAN_DIALOGUE_FILE" &&
          d.dialoguePath === "src/data/dialogue/branches/orphan_scene.dialogue"
      )
    ).toBe(true);

    // Broken refs, self-pair T1, duplicates, unused tags, empty summary
    doc.canonical_tags.push("GhostTag");
    doc.thoughts.push({ thought_id: "Bad-ID", thought_name: "Bad", tags: [] });
    doc.questions[0]!.combinations.push(
      {
        id: "mix_self_t1",
        slotA: { kind: "thought", value: "psp" },
        slotB: { kind: "thought", value: "psp" },
        reply_summary: "",
        dialoguePath: "src/data/dialogue/branches/missing.dialogue",
      },
      {
        id: "mix_dup_t1",
        slotA: { kind: "thought", value: "tired" },
        slotB: { kind: "thought", value: "psp" },
        reply_summary: "dup",
        dialoguePath: "src/data/dialogue/branches/hay_psp_tired.dialogue",
      },
      {
        id: "mix_unused_tag",
        slotA: { kind: "thought", value: "psp" },
        slotB: { kind: "category", value: "ghosttag" },
        reply_summary: "case-insensitive tag check",
        dialoguePath: "src/data/dialogue/branches/hay_psp_tired.dialogue",
      }
    );

    const diags2 = lintThoughtFormulas(doc, paths);
    expect(diags2.some((d) => d.code === "INVALID_THOUGHT_ID")).toBe(true);
    expect(diags2.some((d) => d.code === "SELF_PAIR_THOUGHT" && d.rowId === "mix_self_t1")).toBe(true);
    expect(diags2.some((d) => d.code === "EMPTY_REPLY_SUMMARY" && d.rowId === "mix_self_t1")).toBe(true);
    expect(diags2.some((d) => d.code === "BROKEN_DIALOGUE_PATH" && d.rowId === "mix_self_t1")).toBe(true);
    expect(diags2.some((d) => d.code === "DUPLICATE_RECIPE_PAIR" && d.rowId === "mix_dup_t1")).toBe(true);
    expect(diags2.some((d) => d.code === "UNUSED_CATEGORY_TAG" && d.rowId === "mix_unused_tag")).toBe(true);
  });
});

describe("Godot 4 .tres emitter & safe pruning", () => {
  it("emits deterministic .tres files honoring headers, UIDs, casing, escaping, and emitAvailableThoughts", () => {
    const doc = makeSampleDoc();
    doc.thoughts[0]!.tags = ["Object", "Jas"];
    const qRefPath = "src/data/thought_formulas/question_references/how_are_you_ref.tres";
    const meta: Record<string, ExistingTresMetadata> = {
      [qRefPath]: { existingUid: "uid://preserved1234", isFolioLitGenerated: true },
    };

    const emittedDefault = emitAllTresFiles(doc, meta);
    const pspFile = emittedDefault.find(
      (f) => f.repoPath === "src/data/thought_formulas/thoughts/console.tres"
    )!;
    expect(pspFile).toBeDefined();
    expect(pspFile.content.split("\n")[0]).toBe('[gd_resource type="Resource" script_class="Thought" format=3]');
    expect(pspFile.content.split("\n")[1]).toBe(FOLIOLIT_GENERATED_HEADER);
    expect(pspFile.content).not.toContain("uid://");
    expect(pspFile.content).not.toContain("load_steps");
    expect(pspFile.content).not.toContain("metadata/_custom_type_script");
    expect(pspFile.content).toContain('tags = Array[String](["Object", "Jas"])');

    const refFile = emittedDefault.find((f) => f.repoPath === qRefPath)!;
    expect(refFile.content.split("\n")[0]).toBe(
      '[gd_resource type="Resource" script_class="QuestionReference" format=3 uid="uid://preserved1234"]'
    );
    expect(refFile.content.split("\n")[1]).toBe(FOLIOLIT_GENERATED_HEADER);
    // Draft row skipped; T2 canonicalized thought-first & lowercased
    expect(refFile.content).not.toContain("Unfinished idea");
    expect(refFile.content).toContain('a = "psp"');
    expect(refFile.content).toContain('b = "feeling"');
    // Deduplicated DialogueResource ext_resource (mix_t2 and mix_t3_converge share same file)
    const extMatches = refFile.content.match(/hay_psp_feeling\.dialogue/g) ?? [];
    expect(extMatches.length).toBe(1);

    // emitAvailableThoughts === false omits available_thoughts
    const qFileFalse = emittedDefault.find(
      (f) => f.repoPath === "src/data/thought_formulas/questions/how_are_you.tres"
    )!;
    expect(qFileFalse.content).not.toContain("available_thoughts");

    // emitAvailableThoughts === true emits typed Array[ExtResource("1_th")]
    doc.export_settings.emitAvailableThoughts = true;
    const emittedWithAvail = emitAllTresFiles(doc, meta);
    const qFileTrue = emittedWithAvail.find(
      (f) => f.repoPath === "src/data/thought_formulas/questions/how_are_you.tres"
    )!;
    expect(qFileTrue.content).toContain("available_thoughts = Array[ExtResource(");

    // Helpers check
    expect(joinResPath("res://", "src/data/dialogue/a.dialogue")).toBe(
      "res://src/data/dialogue/a.dialogue"
    );
    expect(escapeGdString('line "1"\n\\end')).toBe('line \\"1\\"\\n\\\\end');
  });

  it("never prunes non-FolioLit-generated .tres files or files outside managed subfolders", () => {
    const generatedPath = "src/data/thought_formulas/thoughts/stale.tres";
    const handWrittenPath = "src/data/thought_formulas/thoughts/handcrafted.tres";
    const outsideRootPath = "gyms/thought_connection_test/thoughts/advise.tres";
    const siblingSubdirPath = "src/data/thought_formulas/custom/keep.tres";
    const existingMeta: Record<string, ExistingTresMetadata> = {
      [generatedPath]: parseExistingTresMetadata(
        `[gd_resource type="Resource" format=3]\n${FOLIOLIT_GENERATED_HEADER}\n`
      ),
      [handWrittenPath]: parseExistingTresMetadata(
        `[gd_resource type="Resource" format=3]\n; hand written by designer\n`
      ),
      [outsideRootPath]: parseExistingTresMetadata(
        `[gd_resource type="Resource" format=3]\n${FOLIOLIT_GENERATED_HEADER}\n`
      ),
      [siblingSubdirPath]: parseExistingTresMetadata(
        `[gd_resource type="Resource" format=3]\n${FOLIOLIT_GENERATED_HEADER}\n`
      ),
    };
    const deletions = computeTresDeletions(
      new Set(),
      existingMeta,
      DEFAULT_FORMULA_EXPORT_SETTINGS.dataRootDir
    );
    expect(deletions).toEqual([generatedPath]);
  });

  it("blocks blank/whitespace a or b, escapes special characters and apostrophe/space paths, omits unassigned reply, and round-trips Across-The-Table hru + console.tres fixture", () => {
    const gymDoc: ThoughtFormulasDocument = {
      schema_version: 1,
      export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
      canonical_tags: ["Keyword", "Object", "Jas", "Feeling", "Positive", "Negative"],
      thoughts: [
        { thought_id: "advise", thought_name: "Advise", tags: ["Keyword"] },
        { thought_id: "clarify", thought_name: "Clarify", tags: ["Keyword"] },
        {
          thought_id: "psp",
          thought_name: "Console",
          tags: ["Object", "Jas"],
          file_slug: "console",
        },
        { thought_id: "joy", thought_name: "Joy", tags: ["Feeling", "Positive"] },
        { thought_id: "rage", thought_name: "Rage", tags: ["Feeling", "Negative"] },
        { thought_id: "validate", thought_name: "Validate", tags: ["Keyword"] },
      ],
      questions: [
        {
          question_id: "hru",
          question_name: "How are you?",
          question_text: "How are you feeling?",
          combinations: [
            {
              id: "r_blank_wildcard",
              slotA: { kind: "thought", value: "   " },
              slotB: { kind: "thought", value: "" },
              reply_summary: "Must NEVER emit empty wildcard!",
              dialoguePath: "src/data/dialogue/Gab's DVD (Week2).dialogue",
            },
            {
              id: "r_t1_1",
              slotA: { kind: "thought", value: "clarify" },
              slotB: { kind: "thought", value: "joy" },
              reply_summary: 'Dad asks: "What is happiness?"\n\\softly',
              dialoguePath: "src/data/dialogue/Gab's DVD (Week2).dialogue",
            },
            {
              id: "r_t1_2",
              slotA: { kind: "thought", value: "validate" },
              slotB: { kind: "thought", value: "rage" },
              reply_summary: "It's okay to be angry.",
              dialoguePath: "",
            },
            {
              id: "r_t2_swapped",
              // Reverse order (#Negative, advise) must emit a="advise", b="negative"
              slotA: { kind: "category", value: "Negative" },
              slotB: { kind: "thought", value: "advise" },
              reply_summary: "It's okay to not be happy.",
              dialoguePath: "src/data/dialogue/Gab's DVD (Week2).dialogue",
            },
            {
              id: "r_t3",
              slotA: { kind: "category", value: "Feeling" },
              slotB: { kind: "category", value: "Feeling" },
              reply_summary: "I have mixed feelings.",
              dialoguePath: "",
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
      ],
    };

    // Blank/whitespace slots must classify as draft & never match or emit
    expect(
      deriveTier(
        { kind: "thought", value: "   " },
        { kind: "thought", value: "" }
      )
    ).toBe("draft");

    const emitted = emitAllTresFiles(gymDoc, {
      "src/data/thought_formulas/question_references/hru_ref.tres": {
        existingUid: "uid://c62fiyvkvvuwg",
        isFolioLitGenerated: true,
      },
      "src/data/thought_formulas/thoughts/console.tres": {
        existingUid: "uid://fevf0ucp1rhh",
        isFolioLitGenerated: true,
      },
    });

    const consoleTres = emitted.find(
      (f) => f.repoPath === "src/data/thought_formulas/thoughts/console.tres"
    )!;
    expect(consoleTres.content).toContain('uid="uid://fevf0ucp1rhh"');
    expect(consoleTres.content).toContain('thought_id = "psp"');
    expect(consoleTres.content).toContain('thought_name = "Console"');
    expect(consoleTres.content).toContain('tags = Array[String](["Object", "Jas"])');

    const hruTres = emitted.find(
      (f) => f.repoPath === "src/data/thought_formulas/questions/hru.tres"
    )!;
    // New file without cached UID must omit uid= completely
    expect(hruTres.content.split("\n")[0]).toBe(
      '[gd_resource type="Resource" script_class="Question" format=3]'
    );
    expect(hruTres.content).not.toContain("uid://");
    expect(hruTres.content).toContain('question_id = "hru"');
    expect(hruTres.content).toContain('question_name = "How are you?"');
    expect(hruTres.content).toContain('question_text = "How are you feeling?"');

    const hruRefTres = emitted.find(
      (f) => f.repoPath === "src/data/thought_formulas/question_references/hru_ref.tres"
    )!;
    expect(hruRefTres.content.split("\n")[0]).toBe(
      '[gd_resource type="Resource" script_class="QuestionReference" format=3 uid="uid://c62fiyvkvvuwg"]'
    );
    // Blank wildcard row rejected & never emits a = "" or null array elements
    expect(hruRefTres.content).not.toContain("Must NEVER emit");
    expect(hruRefTres.content).not.toContain('a = ""');
    expect(hruRefTres.content).not.toContain("null");
    // Escaping for quotes, newline, backslash, and apostrophe/space/parens .dialogue path
    expect(hruRefTres.content).toContain(
      'reply_summary = "Dad asks: \\"What is happiness?\\"\\n\\\\softly"'
    );
    expect(hruRefTres.content).toContain(
      'path="res://src/data/dialogue/Gab\'s DVD (Week2).dialogue" id="3_dlg"'
    );
    // Shared .dialogue path deduplicated to a single [ext_resource]
    expect(
      (hruRefTres.content.match(/Gab's DVD \(Week2\)\.dialogue/g) ?? []).length
    ).toBe(1);
    // Reverse-order T2 (#Negative, advise) normalized to a = "advise", b = "negative"
    expect(hruRefTres.content).toContain(
      '[sub_resource type="Resource" id="Resource_tc_3"]\nscript = ExtResource("1_tc")\na = "advise"\nb = "negative"'
    );
    // Unassigned reply omits `reply =` completely (sub_resources 2 and 4 have no reply)
    expect(hruRefTres.content).not.toContain("reply = null");
    expect(
      (hruRefTres.content.match(/^reply = /gm) ?? []).length
    ).toBe(2);

    // parseThoughtFormulas snaps mismatched tag casing to canonical_tags for case-sensitive Thought.has_tag()
    const rawWithLowerTag = JSON.stringify({
      ...gymDoc,
      thoughts: [{ thought_id: "joy", thought_name: "Joy", tags: ["feeling", "POSITIVE"] }],
    });
    const snapped = parseThoughtFormulas(rawWithLowerTag);
    expect(snapped.thoughts[0]!.tags).toEqual(["Feeling", "Positive"]);
  });
});

describe("GitHub sync plan, scope allowlist & baseline rebase", () => {
  it("normalizes pulled baseline cleanly and clears formulas on branch switch without .folioformula", () => {
    const rawNonCanonical = JSON.stringify(makeSampleDoc()); // minified, no trailing newline
    const hydrated = buildProjectThoughtFormulas({
      thoughtFormulas: rawNonCanonical,
      existingTresMeta: {
        "src/data/thought_formulas/thoughts/console.tres": {
          existingUid: "uid://fevf0ucp1rhh",
          isFolioLitGenerated: true,
        },
      },
    });
    const project: NarrativeProjectAST = {
      ...makeProject(hydrated.thoughtFormulas!),
      ...hydrated,
    };
    expect(projectThoughtFormulasPending(project)).toBe(false);

    // Switching to a branch that has no thought_formulas.folioformula clears stale state
    const switched: NarrativeProjectAST = {
      ...project,
      ...buildProjectThoughtFormulas({
        thoughtFormulas: undefined,
        existingTresMeta: undefined,
      }),
    };
    expect(switched.thoughtFormulas).toBeUndefined();
    expect(switched.thoughtFormulasBaseline).toBeUndefined();
    expect(switched.existingTresMeta).toBeUndefined();
    expect(projectThoughtFormulasPending(switched)).toBe(false);
  });

  it("allowlists root sidecar and extra prefixes while rejecting path traversal", () => {
    expect(assertPathInScope(THOUGHT_FORMULAS_PATH, "src/data/dialogue")).toBe(
      THOUGHT_FORMULAS_PATH
    );
    expect(
      assertPathInScope("src/data/thought_formulas/thoughts/console.tres", "src/data/dialogue", [
        "src/data/thought_formulas",
      ])
    ).toBe("src/data/thought_formulas/thoughts/console.tres");
    expect(() =>
      assertPathInScope("../escape.tres", "src/data/dialogue", ["src/data/thought_formulas"])
    ).toThrow(ScopeViolationError);
    expect(() =>
      assertPathInScope("other/file.tres", "src/data/dialogue", ["src/data/thought_formulas"])
    ).toThrow(ScopeViolationError);
  });

  it("emits sidecar + .tres mutations when dirty and rebases baseline cleanly", () => {
    const baseDoc = makeSampleDoc();
    const project = makeProject(baseDoc);
    // Clean baseline => no formula mutations
    expect(buildWorkspacePushPlan(project, {}).formulasChanged).toBe(false);

    // Mutate => emits JSON + all .tres files
    const dirtyDoc = structuredClone(baseDoc);
    dirtyDoc.thoughts.push({ thought_id: "rain", thought_name: "Rain", tags: ["Feeling"] });
    const dirtyProject: NarrativeProjectAST = { ...project, thoughtFormulas: dirtyDoc };
    const plan = buildWorkspacePushPlan(dirtyProject, {});
    expect(plan.formulasChanged).toBe(true);
    expect(plan.emittedTresCount).toBe(7); // 5 thoughts + 1 ref + 1 question
    expect(plan.allowedExtraPrefixes).toContain("src/data/thought_formulas");
    expect(plan.mutations.some((m) => m.kind === "upsert" && m.repoPath === THOUGHT_FORMULAS_PATH)).toBe(true);

    const committedPaths = plan.mutations
      .filter((m): m is Extract<typeof m, { kind: "upsert" }> => m.kind === "upsert")
      .map((m) => m.repoPath);
    const rebased = applyPublishedBaseline(dirtyProject, driverRegistry.getActiveDialect(), {
      newCommitSha: "def456",
      committedPaths,
    });
    expect(rebased.thoughtFormulasBaseline).toBe(serializeThoughtFormulas(dirtyDoc));
    expect(buildWorkspacePushPlan(rebased, {}).formulasChanged).toBe(false);
  });
});

describe("Sugiyama adapter & isolated history engine", () => {
  it("lays out 3 columns in strict T1 -> T2 -> T3 -> Draft order with zero overlap", async () => {
    const q = makeSampleDoc().questions[0]!;
    const layout = await computeFormulaSugiyamaLayout(q);
    expect(layout.questionPos.x).toBe(48);
    expect(layout.mixPositions.mix_t1!.x).toBe(448);
    expect(layout.mixPositions.mix_t1!.y).toBeLessThan(layout.mixPositions.mix_t2!.y);
    expect(layout.mixPositions.mix_t2!.y).toBeLessThan(layout.mixPositions.mix_t3_double_feel!.y);
    expect(layout.mixPositions.mix_t3_converge!.y).toBeLessThan(layout.mixPositions.mix_draft!.y);
    const portalYs = Object.values(layout.portalNodes).map((p) => p.y).sort((a, b) => a - b);
    for (let i = 1; i < portalYs.length; i++) {
      expect(portalYs[i]!).toBeGreaterThanOrEqual(portalYs[i - 1]! + 56);
    }
  });

  it("supports isolated undo and redo snapshots", () => {
    const engine = new ThoughtFormulasHistoryEngine();
    const d0 = createEmptyThoughtFormulas();
    const d1: ThoughtFormulasDocument = {
      ...d0,
      canonical_tags: ["Feeling"],
    };
    engine.record(d0);
    expect(engine.canUndo()).toBe(true);
    const undone = engine.undo(d1);
    expect(undone?.canonical_tags).toEqual([]);
    expect(engine.canRedo()).toBe(true);
    const redone = engine.redo(d0);
    expect(redone?.canonical_tags).toEqual(["Feeling"]);
  });
});

describe("3rd hardening pass edge cases", () => {
  it("normalizes ./, backslashes, and double slashes in joinResPath", () => {
    expect(joinResPath("res://", "./src/data/dialogue/a.dialogue")).toBe(
      "res://src/data/dialogue/a.dialogue"
    );
    expect(joinResPath("res://./src//", "./a.dialogue")).toBe(
      "res://src/a.dialogue"
    );
    expect(joinResPath("res://data\\branches/", ".\\./intro.dialogue")).toBe(
      "res://data/branches/intro.dialogue"
    );
    expect(joinResPath("res://", "/a//b/c.dialogue")).toBe(
      "res://a/b/c.dialogue"
    );
  });

  it("deduplicates colliding file_slug and duplicate question_id outputs in emitAllTresFiles", () => {
    const doc = makeSampleDoc();
    doc.thoughts.push({
      thought_id: "psp_alt",
      thought_name: "Console Alt",
      tags: ["Object"],
      file_slug: "console", // collides with thought_id="psp" file_slug="console"
    });
    doc.questions.push({
      ...doc.questions[0]!,
      question_name: "Duplicate Question",
    });

    const emitted = emitAllTresFiles(doc);
    const consoleFiles = emitted.filter(
      (f) => f.repoPath === "src/data/thought_formulas/thoughts/console.tres"
    );
    const qRefFiles = emitted.filter(
      (f) =>
        f.repoPath ===
        "src/data/thought_formulas/question_references/how_are_you_ref.tres"
    );
    const qFiles = emitted.filter(
      (f) => f.repoPath === "src/data/thought_formulas/questions/how_are_you.tres"
    );
    expect(consoleFiles.length).toBe(1);
    expect(qRefFiles.length).toBe(1);
    expect(qFiles.length).toBe(1);
  });

  it("recovers from truncated/corrupt JSON and handles empty workspace cleanly", async () => {
    const corrupt = parseThoughtFormulas('{"schema_version":1,"thoughts":[{"thought_id":"');
    expect(corrupt).toEqual(createEmptyThoughtFormulas());
    expect(lintThoughtFormulas(corrupt, new Set())).toEqual([]);
    expect(emitAllTresFiles(corrupt)).toEqual([]);

    const emptyDoc = createEmptyThoughtFormulas();
    const layout = await computeFormulaSugiyamaLayout({
      question_id: "empty_q",
      question_name: "Empty",
      question_text: "",
      combinations: [],
      canvas: createEmptyQuestionCanvas(),
    });
    expect(Number.isFinite(layout.questionPos.x)).toBe(true);
    expect(Number.isFinite(layout.questionPos.y)).toBe(true);
    expect(emitAllTresFiles(emptyDoc)).toEqual([]);
  });

  it("cascades dialogue renames and thought/tag renames across multiple questions without name collision", () => {
    const doc = makeSampleDoc();
    doc.canonical_tags.push("psp"); // collides with thought_id "psp"
    doc.questions[0]!.canvas.portalNodes = {
      "./src/data/dialogue//branches/shared.dialogue": { x: 900, y: 100 },
    };
    doc.questions[0]!.combinations.push({
      id: "q1_cat_psp",
      slotA: { kind: "category", value: "psp" },
      slotB: { kind: "thought", value: "psp" },
      reply_summary: "Mixed thought+category same word",
      dialoguePath: "./src/data/dialogue//branches/shared.dialogue",
    });
    doc.questions.push({
      question_id: "second_q",
      question_name: "Second Question",
      question_text: "Another question?",
      available_thoughts: ["psp", "tired"],
      combinations: [
        {
          id: "q2_mix",
          slotA: { kind: "thought", value: "psp" },
          slotB: { kind: "category", value: "psp" },
          reply_summary: "Cross-question ref",
          dialoguePath: "src/data/dialogue/branches/shared.dialogue",
        },
      ],
      canvas: {
        ...createEmptyQuestionCanvas(),
        portalNodes: {
          "src/data/dialogue/branches/shared.dialogue": { x: 912, y: 64 },
        },
      },
    });

    const afterThought = renameThoughtId(doc, "psp", "handheld");
    expect(
      afterThought.questions[0]!.combinations.find((r) => r.id === "q1_cat_psp")!
    ).toMatchObject({
      slotA: { kind: "category", value: "psp" },
      slotB: { kind: "thought", value: "handheld" },
    });
    expect(
      afterThought.questions[1]!.combinations.find((r) => r.id === "q2_mix")!
    ).toMatchObject({
      slotA: { kind: "thought", value: "handheld" },
      slotB: { kind: "category", value: "psp" },
    });
    expect(afterThought.questions[1]!.available_thoughts).toEqual([
      "handheld",
      "tired",
    ]);

    const afterDialogue = renameDialogueRefInFormulas(
      afterThought,
      "src/data/dialogue/branches/shared.dialogue",
      "src/data/dialogue/branches/moved.dialogue"
    );
    expect(
      afterDialogue.questions[0]!.canvas.portalNodes[
        "src/data/dialogue/branches/moved.dialogue"
      ]
    ).toEqual({ x: 900, y: 100 });
    expect(
      afterDialogue.questions[1]!.canvas.portalNodes[
        "src/data/dialogue/branches/moved.dialogue"
      ]
    ).toEqual({ x: 912, y: 64 });
    expect(
      afterDialogue.questions[0]!.combinations.find((r) => r.id === "q1_cat_psp")!
        .dialoguePath
    ).toBe("src/data/dialogue/branches/moved.dialogue");
    expect(
      afterDialogue.questions[1]!.combinations.find((r) => r.id === "q2_mix")!
        .dialoguePath
    ).toBe("src/data/dialogue/branches/moved.dialogue");
  });
});

describe("4th pass audit: 10-case truth table & deep logic invariants", () => {
  function makeAuditCatalog() {
    const advise = { thought_id: "advise", thought_name: "Advise", tags: ["Keyword"] };
    const validate = { thought_id: "validate", thought_name: "Validate", tags: ["Keyword"] };
    const clarify = { thought_id: "clarify", thought_name: "Clarify", tags: ["Keyword"] };
    const joy = { thought_id: "joy", thought_name: "Joy", tags: ["Feeling", "Positive"] };
    const rage = { thought_id: "rage", thought_name: "Rage", tags: ["Feeling", "Negative"] };
    const psp = {
      thought_id: "psp",
      thought_name: "Console",
      tags: ["Object", "Jas"],
      file_slug: "console",
    };
    const diary = { thought_id: "diary", thought_name: "Diary", tags: ["Object", "Gab"] };
    const hruRef: ThoughtFormulasDocument = {
      schema_version: 1,
      export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
      canonical_tags: ["Keyword", "Feeling", "Positive", "Negative", "Object", "Jas", "Gab"],
      thoughts: [advise, validate, clarify, joy, rage, psp, diary],
      questions: [
        {
          question_id: "hru",
          question_name: "How are you?",
          question_text: "How are you feeling?",
          combinations: [
            {
              id: "t1_clarify_joy",
              slotA: { kind: "thought", value: "clarify" },
              slotB: { kind: "thought", value: "joy" },
              reply_summary: "What is happiness?",
              dialoguePath: "",
            },
            {
              id: "t1_clarify_rage",
              slotA: { kind: "thought", value: "clarify" },
              slotB: { kind: "thought", value: "rage" },
              reply_summary: "What is anger?",
              dialoguePath: "",
            },
            {
              id: "t1_validate_rage",
              slotA: { kind: "thought", value: "validate" },
              slotB: { kind: "thought", value: "rage" },
              reply_summary: "It's okay to be angry.",
              dialoguePath: "",
            },
            {
              id: "t2_advise_neg",
              slotA: { kind: "thought", value: "advise" },
              slotB: { kind: "category", value: "Negative" },
              reply_summary: "It's okay to not be happy.",
              dialoguePath: "",
            },
            {
              id: "t2_validate_pos",
              slotA: { kind: "thought", value: "validate" },
              slotB: { kind: "category", value: "Positive" },
              reply_summary: "I'm glad you're happy.",
              dialoguePath: "",
            },
            {
              id: "t3_feel_feel",
              slotA: { kind: "category", value: "Feeling" },
              slotB: { kind: "category", value: "Feeling" },
              reply_summary: "I have mixed feelings.",
              dialoguePath: "",
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
      ],
    };
    return { advise, validate, clarify, joy, rage, psp, diary, doc: hruRef };
  }

  it("passes all 10 mandatory truth-table cases including T2 commutativity and witnesses", () => {
    const { advise, validate, joy, rage, psp, diary, doc } = makeAuditCatalog();
    const hru = doc.questions[0]!;

    // Case 1: Advise + Rage -> T2 advise+negative (direct)
    const c1 = evaluateThoughtPair(hru, advise, rage);
    expect(c1.matched).toBe(true);
    expect(c1.tier).toBe("T2");
    expect(c1.row?.id).toBe("t2_advise_neg");
    expect(c1.matchedViaSwappedTier2).toBe(false);
    expect(c1.witness).toEqual({
      leftKind: "thought",
      leftValue: "advise",
      rightKind: "category",
      rightValue: "Negative",
    });

    // Case 2: Rage + Advise -> T2 advise+negative (swapped flag for unpatched ed162a0)
    const c2 = evaluateThoughtPair(hru, rage, advise);
    expect(c2.matched).toBe(true);
    expect(c2.tier).toBe("T2");
    expect(c2.row?.id).toBe("t2_advise_neg");
    expect(c2.matchedViaSwappedTier2).toBe(true);
    expect(c2.witness).toEqual({
      leftKind: "category",
      leftValue: "Negative",
      rightKind: "thought",
      rightValue: "advise",
    });

    // Case 3: Validate + Rage -> T1 validate+rage
    const c3 = evaluateThoughtPair(hru, validate, rage);
    expect(c3.matched).toBe(true);
    expect(c3.tier).toBe("T1");
    expect(c3.row?.id).toBe("t1_validate_rage");

    // Case 4: Joy + Rage -> T3 feeling+feeling
    const c4 = evaluateThoughtPair(hru, joy, rage);
    expect(c4.matched).toBe(true);
    expect(c4.tier).toBe("T3");
    expect(c4.row?.id).toBe("t3_feel_feel");

    // Case 5: T2 #1 advise+negative before T2 #2 advise+feeling preserves order in eval & .tres
    const orderDoc = structuredClone(doc);
    const orderQ = orderDoc.questions[0]!;
    orderQ.combinations = [
      {
        id: "t2_first_neg",
        slotA: { kind: "thought", value: "advise" },
        slotB: { kind: "category", value: "Negative" },
        reply_summary: "Specific negative first",
        dialoguePath: "",
      },
      {
        id: "t2_second_feel",
        slotA: { kind: "thought", value: "advise" },
        slotB: { kind: "category", value: "Feeling" },
        reply_summary: "Broad feeling second",
        dialoguePath: "",
      },
    ];
    expect(evaluateThoughtPair(orderQ, advise, rage).row?.id).toBe("t2_first_neg");
    const orderTres = emitAllTresFiles(orderDoc).find(
      (f) => f.kind === "question_reference"
    )!;
    const negIdx = orderTres.content.indexOf('b = "negative"');
    const feelIdx = orderTres.content.indexOf('b = "feeling"');
    expect(negIdx).toBeGreaterThan(-1);
    expect(feelIdx).toBeGreaterThan(negIdx);

    // Single-loop T2 commutativity: earlier array item wins regardless of Left/Right order
    const commQ = {
      ...orderQ,
      combinations: [
        {
          id: "t2_val_neg",
          slotA: { kind: "thought" as const, value: "validate" },
          slotB: { kind: "category" as const, value: "Negative" },
          reply_summary: "First rule",
          dialoguePath: "",
        },
        {
          id: "t2_rage_kw",
          slotA: { kind: "thought" as const, value: "rage" },
          slotB: { kind: "category" as const, value: "Keyword" },
          reply_summary: "Second rule",
          dialoguePath: "",
        },
      ],
    };
    expect(evaluateThoughtPair(commQ, validate, rage).row?.id).toBe("t2_val_neg");
    expect(evaluateThoughtPair(commQ, rage, validate).row?.id).toBe("t2_val_neg");

    // Case 6: T3 #1 object+jas on Console [Object, Jas] + Diary [Object, Gab]
    const crossQ = {
      ...orderQ,
      combinations: [
        {
          id: "t3_obj_jas",
          slotA: { kind: "category" as const, value: "Object" },
          slotB: { kind: "category" as const, value: "Jas" },
          reply_summary: "Cross-card double-tag witness",
          dialoguePath: "",
        },
      ],
    };
    const c6 = evaluateThoughtPair(crossQ, psp, diary);
    expect(c6.matched).toBe(true);
    expect(c6.tier).toBe("T3");
    expect(c6.witness).toEqual({
      leftKind: "category",
      leftValue: "Jas",
      rightKind: "category",
      rightValue: "Object",
    });

    // Case 7: T1 self-pair warns; T3 Feeling+Feeling has zero SELF_PAIR_THOUGHT warnings
    const selfDoc = structuredClone(doc);
    selfDoc.questions[0]!.combinations.push({
      id: "t1_self_advise",
      slotA: { kind: "thought", value: "advise" },
      slotB: { kind: "thought", value: "advise" },
      reply_summary: "Self pair",
      dialoguePath: "",
    });
    const selfDiags = lintThoughtFormulas(selfDoc, new Set());
    expect(
      selfDiags.some((d) => d.code === "SELF_PAIR_THOUGHT" && d.rowId === "t1_self_advise")
    ).toBe(true);
    expect(
      selfDiags.some((d) => d.code === "SELF_PAIR_THOUGHT" && d.rowId === "t3_feel_feel")
    ).toBe(false);
    expect(evaluateThoughtPair(selfDoc.questions[0]!, joy, rage).row?.id).toBe("t3_feel_feel");

    // Case 8: Blank/whitespace a or b rejected before .tres emission
    const blankDoc = structuredClone(doc);
    blankDoc.questions[0]!.combinations.push({
      id: "blank_row",
      slotA: { kind: "thought", value: "   " },
      slotB: { kind: "thought", value: "" },
      reply_summary: "Blank slots must not emit",
      dialoguePath: "",
    });
    expect(
      deriveTier({ kind: "thought", value: "   " }, { kind: "thought", value: "" })
    ).toBe("draft");
    const blankTres = emitAllTresFiles(blankDoc).find(
      (f) => f.kind === "question_reference"
    )!;
    expect(blankTres.content).not.toContain("Blank slots must not emit");

    // Case 9: Thought thought_id="object" + tag #Object emits THOUGHT_TAG_NAME_COLLISION
    const collDoc = structuredClone(doc);
    collDoc.thoughts.push({ thought_id: "object", thought_name: "Object Word", tags: ["Object"] });
    const collDiags = lintThoughtFormulas(collDoc, new Set());
    expect(
      collDiags.some((d) => d.code === "THOUGHT_TAG_NAME_COLLISION" && d.thoughtId === "object")
    ).toBe(true);

    // Case 10: Tags ["Feeling"] & ["feeling"] deduped + renameCategoryTag snaps to canonical casing
    const parsedCase = parseThoughtFormulas(
      JSON.stringify({
        ...doc,
        canonical_tags: ["Feeling", "feeling", "Negative"],
        thoughts: [{ thought_id: "rage", thought_name: "Rage", tags: ["feeling", "Feeling", "Negative"] }],
      })
    );
    expect(parsedCase.canonical_tags).toEqual(["Feeling", "Negative"]);
    expect(parsedCase.thoughts[0]!.tags).toEqual(["Feeling", "Negative"]);

    const merged = renameCategoryTag(parsedCase, "Negative", "feeling");
    expect(merged.canonical_tags).toEqual(["Feeling"]);
    expect(merged.thoughts[0]!.tags).toEqual(["Feeling"]);
    expect(
      merged.questions[0]!.combinations.find((r) => r.id === "t2_advise_neg")!.slotB
    ).toEqual({ kind: "category", value: "Feeling" });
  });

  it("flags BBCode brackets, non-.dialogue paths, missing ~ start, and shadowed recipes", () => {
    const { doc } = makeAuditCatalog();
    const q = doc.questions[0]!;
    q.combinations = [
      {
        id: "shadow_broad",
        slotA: { kind: "thought", value: "advise" },
        slotB: { kind: "category", value: "Feeling" },
        reply_summary: "Dad [sighs] with [b]feeling[/b]",
        dialoguePath: "src/data/dialogue/branches/no_start.dialogue",
      },
      {
        id: "shadowed_specific",
        slotA: { kind: "thought", value: "advise" },
        slotB: { kind: "category", value: "Negative" },
        reply_summary: "Never reached",
        dialoguePath: "src/data/dialogue/notes/readme.txt",
      },
    ];

    const coverage = analyzeQuestionCoverage(doc, q);
    expect(coverage.deadRecipeIds).toContain("shadowed_specific");
    expect(coverage.shadowedByRecipeIds.shadowed_specific).toEqual(["shadow_broad"]);
    expect(coverage.unmatchedPairs.length).toBeGreaterThan(0);

    const workspace = new Set(["src/data/dialogue/branches/no_start.dialogue"]);
    const missingStart = new Set(["src/data/dialogue/branches/no_start.dialogue"]);
    const diags = lintThoughtFormulas(doc, workspace, {
      dialoguePathsMissingStart: missingStart,
    });
    expect(
      diags.some((d) => d.code === "REPLY_SUMMARY_BBCODE_BRACKETS" && d.rowId === "shadow_broad")
    ).toBe(true);
    expect(
      diags.some((d) => d.code === "MISSING_START_TITLE" && d.rowId === "shadow_broad")
    ).toBe(true);
    expect(
      diags.some((d) => d.code === "NON_DIALOGUE_PATH" && d.rowId === "shadowed_specific")
    ).toBe(true);
    expect(
      diags.some((d) => d.code === "BROKEN_DIALOGUE_PATH" && d.rowId === "shadowed_specific")
    ).toBe(false);
    expect(
      diags.some((d) => d.code === "SHADOWED_RECIPE" && d.rowId === "shadowed_specific")
    ).toBe(true);
  });

  it("protects corrupt/unsupported remote .folioformula, prunes renamed/deleted questions, and preserves UID on line 2", () => {
    const corrupt = parseThoughtFormulasWithStatus("{broken");
    expect(corrupt.error).toContain("Invalid JSON");

    const badSchema = parseThoughtFormulasWithStatus(JSON.stringify({ schema_version: 2 }));
    expect(badSchema.error).toContain("Unsupported");
    expect(badSchema.error).toContain("2");

    const hydratedBad = buildProjectThoughtFormulas({
      thoughtFormulas: "{broken",
      existingTresMeta: {},
    });
    expect(hydratedBad.thoughtFormulas).toBeUndefined();
    expect(hydratedBad.thoughtFormulasBaseline).toBe("{broken");
    expect(hydratedBad.thoughtFormulasParseError).toContain("Invalid JSON");

    const baseProject = makeProject(createEmptyThoughtFormulas());
    expect(
      projectThoughtFormulasPending({
        ...baseProject,
        ...hydratedBad,
      })
    ).toBe(false);

    // Header UID detection when `; GENERATED BY FOLIOLIT` appears on line 1 before [gd_resource]
    const flippedHeader = parseExistingTresMetadata(
      `${FOLIOLIT_GENERATED_HEADER}\n[gd_resource type="Resource" script_class="Question" format=3 uid="uid://line2uid"]\n`
    );
    expect(flippedHeader).toEqual({
      existingUid: "uid://line2uid",
      isFolioLitGenerated: true,
    });

    // Renamed/deleted Question pruning removes old generated files while keeping hand-authored ones
    const oldQ = "src/data/thought_formulas/questions/hru.tres";
    const oldRef = "src/data/thought_formulas/question_references/hru_ref.tres";
    const handAuthored = "src/data/thought_formulas/questions/manual.tres";
    const deletes = computeTresDeletions(
      new Set(["src/data/thought_formulas/questions/hru_renamed.tres"]),
      {
        [oldQ]: { isFolioLitGenerated: true },
        [oldRef]: { isFolioLitGenerated: true },
        [handAuthored]: { isFolioLitGenerated: false },
      },
      DEFAULT_FORMULA_EXPORT_SETTINGS.dataRootDir
    );
    expect(deletes).toEqual([oldRef, oldQ]);
  });
});
