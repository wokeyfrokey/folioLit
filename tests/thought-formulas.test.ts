import { describe, expect, it } from "vitest";
import {
  DEFAULT_FORMULA_EXPORT_SETTINGS,
  FOLIOLIT_GENERATED_HEADER,
  THOUGHT_FORMULAS_PATH,
  analyzeQuestionCoverage,
  canonicalizeSlots,
  computeTresDeletions,
  countCategoryUsage,
  countThoughtUsage,
  createEmptyQuestionCanvas,
  createEmptyThoughtFormulas,
  deleteCategory,
  deleteThought,
  deriveTier,
  emitAllTresFiles,
  escapeGdString,
  evaluateThoughtPair,
  evaluateThoughtPairAcrossQuestions,
  findQuestionsReferencingDialogue,
  isValidFormulaId,
  joinResPath,
  lintThoughtFormulas,
  parseExistingTresMetadata,
  parseThoughtFormulas,
  parseThoughtFormulasWithStatus,
  renameCategory,
  renameDialogueRefInFormulas,
  renameQuestionSpeaker,
  renameThoughtId,
  reorderWithinTier,
  serializeThoughtFormulas,
  slugifyFormulaId,
  suggestBranchFilename,
  suggestBranchFilenameForRow,
  syncKeywordTagsToThoughts,
  type ExistingTresMetadata,
  type ThoughtFormulasDocument,
  type ThoughtRecipeRow,
} from "../src/core/thought-formulas";
import { FormulaErrorBoundary } from "../src/studio/recipes/FormulaErrorBoundary";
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
    canonical_categories: ["Object", "Feeling", "Jas"],
    thoughts: [
      { thought_id: "psp", thought_name: "Console", categories: ["Object", "Jas"], file_slug: "console" },
      { thought_id: "tired", thought_name: "Tired", categories: ["Feeling"] },
      { thought_id: "happy", thought_name: "Happy", categories: ["Feeling"] },
      { thought_id: "mom", thought_name: "Mom", categories: ["Jas"] },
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
        canonical_categories: [],
        thoughts: [],
        questions: [],
      })
    );
    expect(partial.export_settings.dataRootDir).toBe("custom/data");
    expect(partial.export_settings.thoughtScriptPath).toBe(
      DEFAULT_FORMULA_EXPORT_SETTINGS.thoughtScriptPath
    );
  });

  it("migrates legacy tags/canonical_tags JSON into categories/canonical_categories on parse and serializes new keys", () => {
    const legacyJson = JSON.stringify({
      schema_version: 1,
      export_settings: { dataRootDir: "src/data/thought_formulas" },
      canonical_tags: ["Feeling", "Object"],
      thoughts: [
        { thought_id: "joy", thought_name: "Joy", tags: ["feeling", "Positive"] },
        { thought_id: "psp", thought_name: "Console", tags: [] },
      ],
      questions: [],
    });
    const parsed = parseThoughtFormulas(legacyJson);
    expect(parsed.canonical_categories).toEqual(["Feeling", "Object"]);
    expect(parsed.thoughts).toEqual([
      { thought_id: "joy", thought_name: "Joy", categories: ["Feeling", "Positive"] },
      { thought_id: "psp", thought_name: "Console", categories: [] },
    ]);
    expect((parsed as unknown as Record<string, unknown>).canonical_tags).toBeUndefined();

    const serialized = serializeThoughtFormulas(parsed);
    const out = JSON.parse(serialized) as Record<string, unknown>;
    expect(out.canonical_categories).toEqual(["Feeling", "Object"]);
    expect(out.canonical_tags).toBeUndefined();
    expect((out.thoughts as Array<Record<string, unknown>>)[0]).toEqual({
      thought_id: "joy",
      thought_name: "Joy",
      categories: ["Feeling", "Positive"],
    });
    expect((out.thoughts as Array<Record<string, unknown>>)[0]!.tags).toBeUndefined();

    // New keys win when present; legacy keys are only a fallback.
    const modern = parseThoughtFormulas(
      JSON.stringify({
        schema_version: 1,
        canonical_categories: ["Mood"],
        canonical_tags: ["Ignored"],
        thoughts: [
          {
            thought_id: "joy",
            thought_name: "Joy",
            categories: ["Mood"],
            tags: ["Ignored"],
          },
        ],
        questions: [],
      })
    );
    expect(modern.canonical_categories).toEqual(["Mood"]);
    expect(modern.thoughts[0]!.categories).toEqual(["Mood"]);
  });

  it("validates and slugifies formula IDs", () => {
    expect(isValidFormulaId("how_are_you_2")).toBe(true);
    expect(isValidFormulaId("HowAreYou")).toBe(false);
    expect(isValidFormulaId("bad-id")).toBe(false);
    expect(isValidFormulaId("")).toBe(false);
    expect(slugifyFormulaId("How Are You?!")).toBe("how_are_you");
  });

  it("auto-syncs keyword dialogue tags into Thoughts with empty categories without overwriting existing entries", () => {
    const base: ThoughtFormulasDocument = {
      ...createEmptyThoughtFormulas(),
      canonical_categories: ["Feeling"],
      thoughts: [
        {
          thought_id: "apologize",
          thought_name: "Say Sorry",
          categories: ["Feeling", "Custom"],
          file_slug: "custom_apology",
        },
        {
          thought_id: "violent_custom",
          thought_name: "Violent",
          categories: ["Feeling"],
        },
      ],
    };

    const synced = syncKeywordTagsToThoughts(base, [
      "  Apologize  ",
      "Ponytail",
      "keyword", // lowercase existing-name duplicate is skipped below
      "Violent",
      "ponytail", // case-insensitive duplicate within the batch
      "   ",
    ]);

    // Existing Thought is preserved untouched (custom name/categories/slug intact).
    expect(synced.thoughts[0]).toEqual(base.thoughts[0]);
    expect(synced.thoughts[1]).toEqual(base.thoughts[1]);
    // Only genuinely new keywords are appended with snake_case IDs and empty categories.
    expect(synced.thoughts.slice(2)).toEqual([
      { thought_id: "ponytail", thought_name: "Ponytail", categories: [] },
      { thought_id: "keyword", thought_name: "keyword", categories: [] },
    ]);
    // A keyword dialogue tag is a Thought word, NOT a category: canonical_categories is untouched.
    expect(synced.canonical_categories).toEqual(["Feeling"]);
    expect(
      synced.canonical_categories.filter((t) => t.toLowerCase() === "keyword")
    ).toHaveLength(0);
    expect(synced.thoughts.every((t) => !t.categories.includes("Keyword"))).toBe(
      true
    );

    // Second pass adds nothing and returns the exact same document reference.
    const again = syncKeywordTagsToThoughts(synced, [
      "Apologize",
      "Ponytail",
      "Violent",
      "keyword",
    ]);
    expect(again).toBe(synced);

    // Existing canonical_categories are never modified when syncing keywords.
    const lowerCanonical: ThoughtFormulasDocument = {
      ...createEmptyThoughtFormulas(),
      canonical_categories: ["keyword"],
    };
    const withLower = syncKeywordTagsToThoughts(lowerCanonical, ["Ponytail"]);
    expect(withLower.canonical_categories).toEqual(["keyword"]);
    expect(withLower.thoughts).toEqual([
      { thought_id: "ponytail", thought_name: "Ponytail", categories: [] },
    ]);

    // Empty / whitespace / invalid-only keyword lists are no-ops (same ref).
    const emptyBase = createEmptyThoughtFormulas();
    expect(syncKeywordTagsToThoughts(emptyBase, [])).toBe(emptyBase);
    expect(syncKeywordTagsToThoughts(emptyBase, ["   ", "!!!"])).toBe(emptyBase);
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
    doc.canonical_categories.push("psp");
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
    expect(countCategoryUsage(doc, "feeling")).toEqual({
      totalRecipes: 2,
      questionCount: 1,
      questionIds: ["how_are_you"],
    });

    const renamedTag = renameCategory(doc, "feeling", "Emotion");
    expect(renamedTag.canonical_categories).toContain("Emotion");
    expect(renamedTag.thoughts.find((t) => t.thought_id === "tired")!.categories).toEqual(["Emotion"]);
    expect(
      renamedTag.questions[0]!.combinations.find((r) => r.id === "mix_t2")!.slotA
    ).toEqual({ kind: "category", value: "Emotion" });

    const delThought = deleteThought(doc, "psp");
    expect(delThought.thoughts.some((t) => t.thought_id === "psp")).toBe(false);
    expect(delThought.questions[0]!.combinations.find((r) => r.id === "mix_t1")!.slotA).toBeNull();
    expect(delThought.questions[0]!.available_thoughts).not.toContain("psp");

    const delTag = deleteCategory(doc, "Feeling");
    expect(delTag.canonical_categories).not.toContain("Feeling");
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
    doc.canonical_categories.push("GhostTag");
    doc.thoughts.push({ thought_id: "Bad-ID", thought_name: "Bad", categories: [] });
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
    doc.thoughts[0]!.categories = ["Object", "Jas"];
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
    // Godot boundary: thought.gd still expects the `tags` property name.
    expect(pspFile.content).toContain('tags = Array[String](["Object", "Jas"])');
    expect(pspFile.content).not.toContain("categories = Array[String]");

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
      canonical_categories: ["Keyword", "Object", "Jas", "Feeling", "Positive", "Negative"],
      thoughts: [
        { thought_id: "advise", thought_name: "Advise", categories: ["Keyword"] },
        { thought_id: "clarify", thought_name: "Clarify", categories: ["Keyword"] },
        {
          thought_id: "psp",
          thought_name: "Console",
          categories: ["Object", "Jas"],
          file_slug: "console",
        },
        { thought_id: "joy", thought_name: "Joy", categories: ["Feeling", "Positive"] },
        { thought_id: "rage", thought_name: "Rage", categories: ["Feeling", "Negative"] },
        { thought_id: "validate", thought_name: "Validate", categories: ["Keyword"] },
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

    // parseThoughtFormulas snaps mismatched tag casing to canonical_categories for case-sensitive Thought.has_tag()
    const rawWithLowerTag = JSON.stringify({
      ...gymDoc,
      thoughts: [{ thought_id: "joy", thought_name: "Joy", categories: ["feeling", "POSITIVE"] }],
    });
    const snapped = parseThoughtFormulas(rawWithLowerTag);
    expect(snapped.thoughts[0]!.categories).toEqual(["Feeling", "Positive"]);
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
    dirtyDoc.thoughts.push({ thought_id: "rain", thought_name: "Rain", categories: ["Feeling"] });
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
  it("lays out 2 columns in strict T1 -> T2 -> T3 -> Draft order with zero overlap", async () => {
    const q = makeSampleDoc().questions[0]!;
    const layout = await computeFormulaSugiyamaLayout(q);
    expect(layout.questionPos.x).toBe(48);
    expect(layout.mixPositions.mix_t1!.x).toBe(448);
    expect(layout.mixPositions.mix_t1!.y).toBeLessThan(layout.mixPositions.mix_t2!.y);
    expect(layout.mixPositions.mix_t2!.y).toBeLessThan(layout.mixPositions.mix_t3_double_feel!.y);
    expect(layout.mixPositions.mix_t3_converge!.y).toBeLessThan(layout.mixPositions.mix_draft!.y);
    // Mix cards never overlap vertically.
    const mixYs = Object.values(layout.mixPositions)
      .map((p) => p.y)
      .sort((a, b) => a - b);
    for (let i = 1; i < mixYs.length; i++) {
      expect(mixYs[i]!).toBeGreaterThanOrEqual(mixYs[i - 1]! + 224);
    }
  });

  it("tolerates legacy canvas.portalNodes: parses byte-stable, layout never re-emits them", async () => {
    const doc = makeSampleDoc();
    doc.questions[0]!.canvas.portalNodes = {
      "src/data/dialogue/branches/legacy.dialogue": { x: 912, y: 48 },
    };
    const serialized = serializeThoughtFormulas(doc);
    const reparsed = parseThoughtFormulas(serialized);
    expect(reparsed.questions[0]!.canvas.portalNodes).toEqual({
      "src/data/dialogue/branches/legacy.dialogue": { x: 912, y: 48 },
    });
    expect(serializeThoughtFormulas(reparsed)).toBe(serialized);
    const layout = await computeFormulaSugiyamaLayout(doc.questions[0]!);
    expect((layout as unknown as Record<string, unknown>).portalNodes).toBeUndefined();
  });

  it("supports isolated undo and redo snapshots", () => {
    const engine = new ThoughtFormulasHistoryEngine();
    const d0 = createEmptyThoughtFormulas();
    const d1: ThoughtFormulasDocument = {
      ...d0,
      canonical_categories: ["Feeling"],
    };
    engine.record(d0);
    expect(engine.canUndo()).toBe(true);
    const undone = engine.undo(d1);
    expect(undone?.canonical_categories).toEqual([]);
    expect(engine.canRedo()).toBe(true);
    const redone = engine.redo(d0);
    expect(redone?.canonical_categories).toEqual(["Feeling"]);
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
      categories: ["Object"],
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
    doc.canonical_categories.push("psp"); // collides with thought_id "psp"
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
    const advise = { thought_id: "advise", thought_name: "Advise", categories: ["Keyword"] };
    const validate = { thought_id: "validate", thought_name: "Validate", categories: ["Keyword"] };
    const clarify = { thought_id: "clarify", thought_name: "Clarify", categories: ["Keyword"] };
    const joy = { thought_id: "joy", thought_name: "Joy", categories: ["Feeling", "Positive"] };
    const rage = { thought_id: "rage", thought_name: "Rage", categories: ["Feeling", "Negative"] };
    const psp = {
      thought_id: "psp",
      thought_name: "Console",
      categories: ["Object", "Jas"],
      file_slug: "console",
    };
    const diary = { thought_id: "diary", thought_name: "Diary", categories: ["Object", "Gab"] };
    const hruRef: ThoughtFormulasDocument = {
      schema_version: 1,
      export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
      canonical_categories: ["Keyword", "Feeling", "Positive", "Negative", "Object", "Jas", "Gab"],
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
    collDoc.thoughts.push({ thought_id: "object", thought_name: "Object Word", categories: ["Object"] });
    const collDiags = lintThoughtFormulas(collDoc, new Set());
    expect(
      collDiags.some((d) => d.code === "THOUGHT_TAG_NAME_COLLISION" && d.thoughtId === "object")
    ).toBe(true);

    // Case 10: Tags ["Feeling"] & ["feeling"] deduped + renameCategory snaps to canonical casing
    const parsedCase = parseThoughtFormulas(
      JSON.stringify({
        ...doc,
        canonical_categories: ["Feeling", "feeling", "Negative"],
        thoughts: [{ thought_id: "rage", thought_name: "Rage", categories: ["feeling", "Feeling", "Negative"] }],
      })
    );
    expect(parsedCase.canonical_categories).toEqual(["Feeling", "Negative"]);
    expect(parsedCase.thoughts[0]!.categories).toEqual(["Feeling", "Negative"]);

    const merged = renameCategory(parsedCase, "Negative", "feeling");
    expect(merged.canonical_categories).toEqual(["Feeling"]);
    expect(merged.thoughts[0]!.categories).toEqual(["Feeling"]);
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

/* ---------------------------------------------------------------------------
 * Slot A crash regression: partial (one-slot) rows and all 4 mix pairings
 * must stay crash-free through tier derivation, canonicalization, linting,
 * evaluation, .tres emission and layout.
 * ------------------------------------------------------------------------- */
describe("partial & mixed slot guard rails (Slot A crash regression)", () => {
  const row = (
    id: string,
    slotA: ThoughtRecipeRow["slotA"],
    slotB: ThoughtRecipeRow["slotB"],
    dialoguePath = ""
  ): ThoughtRecipeRow => ({
    id,
    slotA,
    slotB,
    reply_summary: `summary ${id}`,
    dialoguePath,
  });

  function docWithRows(rows: ThoughtRecipeRow[]): ThoughtFormulasDocument {
    const doc = makeSampleDoc();
    doc.questions = [
      {
        question_id: "slot_guard_q",
        question_name: "Slot Guard Question",
        question_text: "Does a half-filled recipe crash anything?",
        available_thoughts: ["psp", "tired", "happy"],
        combinations: rows,
        canvas: createEmptyQuestionCanvas(),
      },
    ];
    return doc;
  }

  it("handles slotA alone (slotB null) and slotB alone (slotA null) across all helpers without throwing", () => {
    const thought = { kind: "thought" as const, value: "psp" };
    const category = { kind: "category" as const, value: "Feeling" };

    // deriveTier: partial pairs are always "draft", never a crash.
    expect(deriveTier(thought, null)).toBe("draft");
    expect(deriveTier(null, thought)).toBe("draft");
    expect(deriveTier(category, null)).toBe("draft");
    expect(deriveTier(null, category)).toBe("draft");
    expect(deriveTier(null, null)).toBe("draft");
    // Blank-value slots are drafts too (no empty .tres combinations).
    expect(deriveTier({ kind: "thought", value: "   " }, thought)).toBe("draft");

    // canonicalizeSlots: NEVER swaps when only one slot is filled.
    expect(canonicalizeSlots(category, null)).toEqual({ slotA: category, slotB: null });
    expect(canonicalizeSlots(null, thought)).toEqual({ slotA: null, slotB: thought });
    expect(canonicalizeSlots(null, null)).toEqual({ slotA: null, slotB: null });

    // lint: partial rows produce an INCOMPLETE_RECIPE warning, not an exception.
    const doc = docWithRows([
      row("a_only", thought, null),
      row("b_only", null, category),
      row("cat_only", category, null),
    ]);
    const diags = lintThoughtFormulas(doc, new Set());
    expect(diags.filter((d) => d.code === "INCOMPLETE_RECIPE")).toHaveLength(3);
    // No unknown-thought / unknown-tag errors for valid partial refs.
    expect(diags.some((d) => d.severity === "error")).toBe(false);

    // emitAllTresFiles: drafts are omitted from the ref but never crash emit.
    const emitted = emitAllTresFiles(doc);
    const ref = emitted.find((f) => f.repoPath.includes("slot_guard_q_ref.tres"));
    expect(ref).toBeDefined();
    expect(ref!.content).toContain("thought_thought_combinations = Array[ExtResource(\"1_tc\")]([])");
    expect(ref!.content).toContain("thought_category_combinations = Array[ExtResource(\"1_tc\")]([])");
    expect(ref!.content).toContain("category_category_combinations = Array[ExtResource(\"1_tc\")]([])");

    // evaluateThoughtPair: drafts are ignored, no crash.
    const question = doc.questions[0]!;
    const left = doc.thoughts.find((t) => t.thought_id === "psp")!;
    const right = doc.thoughts.find((t) => t.thought_id === "tired")!;
    const result = evaluateThoughtPair(question, left, right);
    expect(result.matched).toBe(false);

    // Sugiyama layout adapter also tolerates drafts (no NaN / overlap).
    return computeFormulaSugiyamaLayout(question).then((layout) => {
      expect(Number.isFinite(layout.mixPositions.a_only!.y)).toBe(true);
      expect(Number.isFinite(layout.mixPositions.b_only!.y)).toBe(true);
    });
  });

  it("covers all 4 mix pairings: thought+thought, thought+category, category+thought (canonicalized), category+category", () => {
    const psp = { kind: "thought" as const, value: "psp" };
    const tired = { kind: "thought" as const, value: "tired" };
    const feeling = { kind: "category" as const, value: "Feeling" };
    const object = { kind: "category" as const, value: "Object" };

    // Tier derivation for each pairing.
    expect(deriveTier(psp, tired)).toBe("T1");
    expect(deriveTier(psp, feeling)).toBe("T2");
    expect(deriveTier(feeling, psp)).toBe("T2");
    expect(deriveTier(feeling, object)).toBe("T3");

    // T2 canonicalization direction.
    expect(canonicalizeSlots(psp, feeling)).toEqual({ slotA: psp, slotB: feeling });
    expect(canonicalizeSlots(feeling, psp)).toEqual({ slotA: psp, slotB: feeling });
    // Non-T2 pairings are never reordered.
    expect(canonicalizeSlots(tired, psp)).toEqual({ slotA: tired, slotB: psp });
    expect(canonicalizeSlots(object, feeling)).toEqual({ slotA: object, slotB: feeling });

    const doc = docWithRows([
      row("t1", psp, tired, "src/data/dialogue/branches/one.dialogue"),
      row("t2_forward", tired, feeling, "src/data/dialogue/branches/two.dialogue"),
      row("t2_swapped", feeling, psp, "src/data/dialogue/branches/three.dialogue"),
      row("t3", object, feeling, "src/data/dialogue/branches/four.dialogue"),
      // draft rows interleaved must not disturb the filled ones
      row("draft_a", psp, null),
      row("draft_b", null, feeling),
    ]);

    // Lint: no crash; every filled row is valid, drafts flagged incomplete.
    const diags = lintThoughtFormulas(doc, new Set());
    expect(diags.filter((d) => d.code === "INCOMPLETE_RECIPE")).toHaveLength(2);

    // Emit: all 4 filled rows land in their proper tier arrays; drafts omitted.
    const emitted = emitAllTresFiles(doc);
    const ref = emitted.find((f) => f.repoPath.includes("slot_guard_q_ref.tres"))!;
    expect(ref).toBeDefined();
    // T1 has one sub_resource, T2 has two, T3 has one.
    const blocks = ref.content.split("[sub_resource ").slice(1);
    expect(blocks).toHaveLength(4);
    // The swapped T2 row is emitted canonicalized (thought first, category second).
    const t2Swapped = blocks.find((b) => b.includes('a = "psp"') && b.includes('b = "feeling"'));
    expect(t2Swapped).toBeDefined();
    expect(ref.content).toContain("thought_thought_combinations = Array[ExtResource(\"1_tc\")]([SubResource(");
    expect(ref.content).toContain("category_category_combinations = Array[ExtResource(\"1_tc\")]([SubResource(");

    // evaluateThoughtPair still matches every filled tier despite drafts present.
    const question = doc.questions[0]!;
    const byId = (id: string) => doc.thoughts.find((t) => t.thought_id === id)!;
    expect(evaluateThoughtPair(question, byId("tired"), byId("psp")).tier).toBe("T1");
    // (happy=Tired-tagged) pairs with "tired" only via the stored T2 row.
    const t2Match = evaluateThoughtPair(question, byId("happy"), byId("tired"));
    expect(t2Match.tier).toBe("T2");
    expect(t2Match.matchedViaSwappedTier2).toBe(true);
    // No false positive on a pair with no stored combination.
    expect(evaluateThoughtPair(question, byId("happy"), byId("mom")).matched).toBe(false);
  });
});

describe("FormulaErrorBoundary state normalization", () => {
  it("normalizes thrown Error and non-Error values for the fallback message", () => {
    const fromError = FormulaErrorBoundary.getDerivedStateFromError(new Error("boom"));
    expect(fromError.error?.message).toBe("boom");
    const fromString = FormulaErrorBoundary.getDerivedStateFromError("plain boom");
    expect(fromString.error?.message).toBe("plain boom");
  });
});

/* ---------------------------------------------------------------------------
 * Asked By speaker: schema, normalization, rename cascade, lint and opt-in
 * Godot `.tres` emission (question.gd forward-compatible handoff).
 * ------------------------------------------------------------------------- */
describe("Asked By speaker schema, lint, cascade & opt-in .tres emission", () => {
  function questionDoc(askedBy?: string | null): ThoughtFormulasDocument {
    const doc = makeSampleDoc();
    if (askedBy !== undefined) doc.questions[0]!.asked_by = askedBy;
    return doc;
  }

  it("parses legacy JSON without asked_by / emit_question_speaker backward-compatibly", () => {
    const legacy = {
      schema_version: 1,
      export_settings: { dataRootDir: "custom/data" },
      canonical_categories: ["Feeling"],
      thoughts: [{ thought_id: "psp", thought_name: "Console", categories: ["Feeling"] }],
      questions: [
        {
          question_id: "legacy_q",
          question_name: "Legacy Question",
          question_text: "Hi?",
          combinations: [],
          canvas: createEmptyQuestionCanvas(),
        },
      ],
    };
    const parsed = parseThoughtFormulas(JSON.stringify(legacy));
    expect(parsed.questions[0]!.asked_by).toBeNull();
    expect(parsed.export_settings.emit_question_speaker).toBe(false);
    expect(parsed.export_settings.question_speaker_property).toBe("speaker");

    // Invalid / blank property names fall back to "speaker"; valid ones survive.
    const withBadProp = {
      ...legacy,
      export_settings: {
        dataRootDir: "custom/data",
        emit_question_speaker: true,
        question_speaker_property: "9 invalid prop",
      },
    };
    const parsedBad = parseThoughtFormulas(JSON.stringify(withBadProp));
    expect(parsedBad.export_settings.emit_question_speaker).toBe(true);
    expect(parsedBad.export_settings.question_speaker_property).toBe("speaker");

    const withBlankProp = {
      ...legacy,
      export_settings: {
        dataRootDir: "custom/data",
        question_speaker_property: "   ",
      },
    };
    expect(
      parseThoughtFormulas(JSON.stringify(withBlankProp)).export_settings
        .question_speaker_property
    ).toBe("speaker");

    const withValidProp = {
      ...legacy,
      export_settings: {
        dataRootDir: "custom/data",
        question_speaker_property: "  character_id  ",
      },
    };
    expect(
      parseThoughtFormulas(JSON.stringify(withValidProp)).export_settings
        .question_speaker_property
    ).toBe("character_id");
  });

  it("normalizes asked_by (blank/whitespace → null, trimmed) and serializes deterministically", () => {
    const doc = makeSampleDoc();
    doc.questions[0]!.asked_by = "  Jasmine  ";
    doc.questions.push({
      question_id: "blank_q",
      question_name: "Blank Question",
      question_text: "",
      asked_by: "   \t  ",
      combinations: [],
      canvas: createEmptyQuestionCanvas(),
    });
    const json = serializeThoughtFormulas(doc);
    const parsed = parseThoughtFormulas(json);
    expect(parsed.questions[0]!.asked_by).toBe("Jasmine");
    expect(parsed.questions[1]!.asked_by).toBeNull();
    // asked_by only serialized when non-null; no whitespace-only junk.
    expect(json).toContain('"asked_by": "Jasmine"');
    expect(json).not.toContain('"asked_by": null');
    expect(json).not.toContain('"asked_by": "   ');
    // Byte-stable 2-space deterministic round-trip.
    expect(serializeThoughtFormulas(parsed)).toBe(json);
    expect(serializeThoughtFormulas(parsed)).toBe(json);
    // Legacy question (no asked_by key) serializes identically to null/absent.
    const legacyDoc = makeSampleDoc();
    expect(legacyDoc.questions[0]!.asked_by).toBeUndefined();
    expect(serializeThoughtFormulas(legacyDoc)).not.toContain('"asked_by"');
  });

  it("renameQuestionSpeaker updates exact matches, leaves non-matching questions untouched, and never wipes on blank", () => {
    const doc = makeSampleDoc();
    doc.questions[0]!.asked_by = "Jasmine";
    doc.questions.push(
      {
        question_id: "case_mismatch_q",
        question_name: "Case Mismatch",
        question_text: "",
        asked_by: "jasmine",
        combinations: [],
        canvas: createEmptyQuestionCanvas(),
      },
      {
        question_id: "dad_q",
        question_name: "Dad Question",
        question_text: "",
        asked_by: "Dad",
        combinations: [],
        canvas: createEmptyQuestionCanvas(),
      },
      {
        question_id: "any_q",
        question_name: "Any Question",
        question_text: "",
        asked_by: null,
        combinations: [],
        canvas: createEmptyQuestionCanvas(),
      }
    );

    const next = renameQuestionSpeaker(doc, "Jasmine", "Jaz");
    expect(next).not.toBe(doc);
    expect(next.questions[0]!.asked_by).toBe("Jaz");
    // Case-sensitive exact match: "jasmine" is not touched, and unrelated
    // questions keep their object identity (no mutation).
    expect(next.questions[1]!.asked_by).toBe("jasmine");
    expect(next.questions[1]).toBe(doc.questions[1]);
    expect(next.questions[2]).toBe(doc.questions[2]);
    expect(next.questions[3]).toBe(doc.questions[3]);
    // Original doc is not mutated in place.
    expect(doc.questions[0]!.asked_by).toBe("Jasmine");

    // Blank newName never wipes stored speakers.
    expect(renameQuestionSpeaker(doc, "Jasmine", "   ")).toBe(doc);
    // No matching speaker → same document object.
    expect(renameQuestionSpeaker(doc, "Nobody", "X")).toBe(doc);
    // Trims both sides safely before matching.
    expect(renameQuestionSpeaker(doc, "  Jasmine ", "  Jaz  ").questions[0]!.asked_by).toBe("Jaz");
  });

  it("lints UNKNOWN_QUESTION_SPEAKER only when knownSpeakers is provided and asked_by is unknown", () => {
    const doc = questionDoc("Jasmine");
    // Valid speaker → clean.
    const clean = lintThoughtFormulas(doc, new Set(), {
      knownSpeakers: ["Jasmine", "Dad"],
    });
    expect(clean.some((d) => d.code === "UNKNOWN_QUESTION_SPEAKER")).toBe(false);

    // Unknown speaker → warning with questionId; stored name untouched.
    const warned = lintThoughtFormulas(doc, new Set(), {
      knownSpeakers: ["Dad"],
    });
    const diag = warned.find((d) => d.code === "UNKNOWN_QUESTION_SPEAKER");
    expect(diag).toBeDefined();
    expect(diag!.severity).toBe("warning");
    expect(diag!.questionId).toBe("how_are_you");
    expect(diag!.message).toContain("Jasmine");
    expect(doc.questions[0]!.asked_by).toBe("Jasmine");

    // Omitted knownSpeakers → backward-compatible, no speaker diagnostics.
    expect(
      lintThoughtFormulas(doc, new Set()).some(
        (d) => d.code === "UNKNOWN_QUESTION_SPEAKER"
      )
    ).toBe(false);

    // null / "Any / Set in Script" never warns, even with an empty cast.
    const anyDoc = questionDoc(null);
    expect(
      lintThoughtFormulas(anyDoc, new Set(), { knownSpeakers: [] }).some(
        (d) => d.code === "UNKNOWN_QUESTION_SPEAKER"
      )
    ).toBe(false);
  });

  it("emits the opt-in speaker line only when emit_question_speaker is true and asked_by is set", () => {
    const doc = questionDoc("Jasmine");
    const emitQuestion = () =>
      emitAllTresFiles(doc).find((f) =>
        f.repoPath.endsWith("/questions/how_are_you.tres")
      )!;

    // Default toggle off → exact 4-field question.gd compatibility, no diff.
    let q = emitQuestion();
    expect(q.content).not.toContain("speaker");
    expect(q.content).toContain('question_id = "how_are_you"');
    expect(q.content).toContain('question_name = "How Are You"');
    expect(q.content).toContain('question_text = "How are you feeling?"');
    expect(q.content).toContain('question_reference = ExtResource("2_ref")');

    // Toggle still on but asked_by null → line omitted (Godot falls back to "").
    doc.export_settings.emit_question_speaker = true;
    doc.questions[0]!.asked_by = null;
    q = emitQuestion();
    expect(q.content).not.toMatch(/^speaker = /m);

    // Toggle on + asked_by → escaped `speaker = "Jasmine"` before question_reference.
    doc.questions[0]!.asked_by = "Jasmine";
    q = emitQuestion();
    expect(q.content).toContain('speaker = "Jasmine"');
    expect(q.content.indexOf('speaker = "Jasmine"')).toBeLessThan(
      q.content.indexOf('question_reference = ExtResource("2_ref")')
    );
    expect(q.content.indexOf('speaker = "Jasmine"')).toBeGreaterThan(
      q.content.indexOf('question_text = "How are you feeling?"')
    );

    // Escaping: quotes and backslashes go through the GdString escaper.
    doc.questions[0]!.asked_by = 'Jas "JJ" \\ Dad';
    q = emitQuestion();
    expect(q.content).toContain('speaker = "Jas \\"JJ\\" \\\\ Dad"');

    // Custom Godot property name (e.g. character_id).
    doc.export_settings.question_speaker_property = "character_id";
    doc.questions[0]!.asked_by = "Jasmine";
    q = emitQuestion();
    expect(q.content).toContain('character_id = "Jasmine"');
    expect(q.content).not.toContain('speaker = "Jasmine"');

    // Invalid property name falls back to "speaker" at emit time.
    doc.export_settings.question_speaker_property = "9 bad-name";
    q = emitQuestion();
    expect(q.content).toContain('speaker = "Jasmine"');
    expect(q.content).not.toContain("9 bad-name");
  });
});

/* ---------------------------------------------------------------------------
 * Per-Question output proof: the same (Left, Right) pairing resolves
 * independently per Question (each owns its own QuestionReference recipes).
 * ------------------------------------------------------------------------- */
describe("per-question output proof: evaluateThoughtPairAcrossQuestions & scoped branch names", () => {
  function buildTwoQuestionDoc(): ThoughtFormulasDocument {
    return {
      schema_version: 1,
      export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
      canonical_categories: ["Feeling"],
      thoughts: [
        { thought_id: "advise", thought_name: "Advise", categories: ["Feeling"] },
        { thought_id: "rage", thought_name: "Rage", categories: ["Feeling"] },
        { thought_id: "calm", thought_name: "Calm", categories: ["Feeling"] },
      ],
      questions: [
        {
          question_id: "q1",
          question_name: "Question One",
          question_text: "What should I do?",
          asked_by: "Jas",
          combinations: [
            {
              id: "q1_advise_rage",
              slotA: { kind: "thought", value: "advise" },
              slotB: { kind: "thought", value: "rage" },
              reply_summary: "Q1 reply: talk it through.",
              dialoguePath: "src/data/dialogue/branches/q1_advise_rage.dialogue",
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
        {
          question_id: "q2",
          question_name: "Question Two",
          question_text: "How do I react?",
          asked_by: "Parent",
          combinations: [
            {
              id: "q2_advise_rage",
              slotA: { kind: "thought", value: "advise" },
              slotB: { kind: "thought", value: "rage" },
              reply_summary: "Q2 reply: escalate immediately.",
              dialoguePath: "src/data/dialogue/branches/q2_advise_rage.dialogue",
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
        {
          question_id: "q3",
          question_name: "Question Three",
          question_text: "Unrelated?",
          asked_by: null,
          combinations: [
            {
              id: "q3_calm_rage",
              slotA: { kind: "thought", value: "calm" },
              slotB: { kind: "thought", value: "rage" },
              reply_summary: "Q3 reply: different pairing.",
              dialoguePath: "src/data/dialogue/branches/q3_calm_rage.dialogue",
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
      ],
    };
  }

  it("evaluates the same (Left, Right) pair independently per Question (incl. no-match) and detects shared .dialogue targets", () => {
    const doc = buildTwoQuestionDoc();
    const report = evaluateThoughtPairAcrossQuestions(doc, "advise", "rage");
    expect(report.evaluations.map((e) => e.questionId)).toEqual(["q1", "q2", "q3"]);
    const [q1, q2, q3] = report.evaluations;

    // q1 resolves to its own reply + branch.
    expect(q1).toMatchObject({
      questionName: "Question One",
      askedBy: "Jas",
      questionText: "What should I do?",
    });
    expect(q1!.result.matched).toBe(true);
    expect(q1!.result.tier).toBe("T1");
    expect(q1!.result.row!.id).toBe("q1_advise_rage");
    expect(q1!.result.row!.reply_summary).toBe("Q1 reply: talk it through.");
    expect(q1!.result.row!.dialoguePath).toBe(
      "src/data/dialogue/branches/q1_advise_rage.dialogue"
    );

    // q2: exact same pairing, completely different reply + target.
    expect(q2!.result.matched).toBe(true);
    expect(q2!.result.tier).toBe("T1");
    expect(q2!.result.row!.id).toBe("q2_advise_rage");
    expect(q2!.result.row!.reply_summary).toBe("Q2 reply: escalate immediately.");
    expect(q2!.result.row!.dialoguePath).toBe(
      "src/data/dialogue/branches/q2_advise_rage.dialogue"
    );
    expect(q2!.askedBy).toBe("Parent");

    // q3: pairing misses → null result, independent of the other questions.
    expect(q3!.result).toEqual({ matched: false });
    expect(q3!.dialoguePath).toBeNull();
    expect(q3!.askedBy).toBeNull();

    // Different .dialogue files → no shared badge.
    expect(report.hasSharedDialogue).toBe(false);
    expect(report.sharedDialoguePathCount).toBe(0);
    expect(report.sharedDialoguePaths).toEqual([]);
    expect(report.evaluations.map((e) => e.isSharedDialogue)).toEqual([
      false,
      false,
      false,
    ]);

    // Same .dialogue reused by two questions → Shared file detection.
    doc.questions[1]!.combinations[0]!.dialoguePath =
      "src/data/dialogue/branches/q1_advise_rage.dialogue";
    const shared = evaluateThoughtPairAcrossQuestions(doc, "advise", "rage");
    expect(shared.hasSharedDialogue).toBe(true);
    expect(shared.sharedDialoguePathCount).toBe(1);
    expect(shared.sharedDialoguePaths).toEqual([
      "src/data/dialogue/branches/q1_advise_rage.dialogue",
    ]);
    expect(shared.evaluations.map((e) => e.isSharedDialogue)).toEqual([
      true,
      true,
      false,
    ]);

    // Backslash / dot-slash variants normalize to the same shared path.
    doc.questions[1]!.combinations[0]!.dialoguePath =
      ".\\src\\data\\dialogue\\branches\\q1_advise_rage.dialogue";
    expect(
      evaluateThoughtPairAcrossQuestions(doc, "advise", "rage").hasSharedDialogue
    ).toBe(true);

    // Unknown thought ids → every question reports no match, no throw.
    const unknown = evaluateThoughtPairAcrossQuestions(doc, "ghost", "rage");
    expect(unknown.evaluations).toHaveLength(3);
    expect(unknown.evaluations.every((e) => e.result.matched === false)).toBe(true);
    expect(unknown.hasSharedDialogue).toBe(false);

    // Empty document → empty report.
    expect(
      evaluateThoughtPairAcrossQuestions(createEmptyThoughtFormulas(), "a", "b")
    ).toEqual({
      evaluations: [],
      sharedDialoguePaths: [],
      sharedDialoguePathCount: 0,
      hasSharedDialogue: false,
    });
  });

  it("emits independent question_references/<qN>_ref.tres reply targets for identical pairings across questions", () => {
    const doc = buildTwoQuestionDoc();
    const emitted = emitAllTresFiles(doc);
    const ref1 = emitted.find((f) =>
      f.repoPath.endsWith("question_references/q1_ref.tres")
    );
    const ref2 = emitted.find((f) =>
      f.repoPath.endsWith("question_references/q2_ref.tres")
    );
    const ref3 = emitted.find((f) =>
      f.repoPath.endsWith("question_references/q3_ref.tres")
    );
    expect(ref1).toBeDefined();
    expect(ref2).toBeDefined();
    expect(ref3).toBeDefined();

    // Each reference owns exactly ONE T1 sub-resource for the shared pairing.
    expect((ref1!.content.match(/\[sub_resource /g) ?? []).length).toBe(1);
    expect((ref2!.content.match(/\[sub_resource /g) ?? []).length).toBe(1);

    // q1 ref points at q1's branch + reply, never q2's.
    expect(ref1!.content).toContain("q1_advise_rage.dialogue");
    expect(ref1!.content).not.toContain("q2_advise_rage.dialogue");
    expect(ref1!.content).toContain("Q1 reply: talk it through.");
    expect(ref1!.content).not.toContain("Q2 reply: escalate immediately.");

    // q2 ref points at q2's branch + reply, never q1's.
    expect(ref2!.content).toContain("q2_advise_rage.dialogue");
    expect(ref2!.content).not.toContain("q1_advise_rage.dialogue");
    expect(ref2!.content).toContain("Q2 reply: escalate immediately.");
    expect(ref2!.content).not.toContain("Q1 reply: talk it through.");

    // q3's different pairing never leaks into the advise+rage refs.
    expect(ref3!.content).not.toContain("q1_advise_rage.dialogue");
    expect(ref3!.content).not.toContain("q2_advise_rage.dialogue");
    expect(ref3!.content).toContain("q3_calm_rage.dialogue");
  });

  it("suggestBranchFilename scopes default branch filenames by question_id and canonicalizes T2 slot order", () => {
    const doc = buildTwoQuestionDoc();
    expect(
      suggestBranchFilenameForRow(
        doc.questions[0]!,
        doc.questions[0]!.combinations[0]!
      )
    ).toBe("q1_advise_rage.dialogue");
    expect(
      suggestBranchFilenameForRow(
        doc.questions[1]!,
        doc.questions[1]!.combinations[0]!
      )
    ).toBe("q2_advise_rage.dialogue");
    // The same pairing across two questions never collides on disk.
    expect(
      suggestBranchFilenameForRow(
        doc.questions[0]!,
        doc.questions[0]!.combinations[0]!
      )
    ).not.toBe(
      suggestBranchFilenameForRow(
        doc.questions[1]!,
        doc.questions[1]!.combinations[0]!
      )
    );
    // Slugifies arbitrary question ids / slot values.
    expect(
      suggestBranchFilename(
        "Question 2!!",
        { kind: "thought", value: "Advise Now" },
        { kind: "category", value: "Feeling!" }
      )
    ).toBe("question_2_advise_now_feeling.dialogue");
    // T2 canonicalization: category-first and thought-first yield one name.
    expect(
      suggestBranchFilename(
        "q2",
        { kind: "category", value: "Feeling" },
        { kind: "thought", value: "advise" }
      )
    ).toBe("q2_advise_feeling.dialogue");
    // Missing slots degrade cleanly to "any".
    expect(
      suggestBranchFilename("q1", { kind: "thought", value: "advise" }, null)
    ).toBe("q1_advise_any.dialogue");
    expect(suggestBranchFilename("q1", null, null)).toBe("q1_any_any.dialogue");
  });
});

/* ---------------------------------------------------------------------------
 * Relationship token deltas: combo-row schema only, opt-in .tres handoff,
 * linter cross-checks against cast + .dialogue add_tokens() calls.
 * ------------------------------------------------------------------------- */
describe("Relationship token deltas, lints & opt-in .tres emission", () => {
  const TOKEN_CAST = [
    { name: "Gabriel", token_child_id: "gab" as const },
    { name: "Jasmine", token_child_id: "jas" as const },
    { name: "Dad", token_child_id: null },
  ];

  function tokenRow(
    id: string,
    a: string,
    b: string | null,
    opts?: { delta?: number | null; path?: string }
  ): ThoughtRecipeRow {
    return {
      id,
      slotA: { kind: "thought", value: a },
      slotB: b ? { kind: "thought", value: b } : null,
      reply_summary: `${a}+${b ?? "draft"}`,
      dialoguePath: opts?.path ?? "",
      ...(opts && "delta" in opts ? { token_delta: opts.delta } : {}),
    };
  }

  function tokenDoc(opts?: {
    askedBy?: string | null;
    rows?: ThoughtRecipeRow[];
  }): ThoughtFormulasDocument {
    const doc = makeSampleDoc();
    const rows = opts?.rows ?? [
      tokenRow("r1", "psp", "tired", { delta: -3, path: "branches/r1.dialogue" }),
      tokenRow("r2", "psp", "mom", { delta: 2, path: "branches/r2.dialogue" }),
      tokenRow("r3", "tired", "mom", { path: "branches/r3.dialogue" }),
      tokenRow("r_draft", "mom", null),
    ];
    doc.questions = [
      {
        question_id: "q_tok",
        question_name: "Token Q",
        question_text: "How are tokens?",
        asked_by: opts && "askedBy" in opts ? opts.askedBy : "Gabriel",
        combinations: rows,
        canvas: createEmptyQuestionCanvas(),
      },
    ];
    return doc;
  }

  function lintTokens(
    doc: ThoughtFormulasDocument,
    extra?: {
      dialogueContentsByPath?: Record<string, string>;
      castEntries?: { name: string; token_child_id?: string | null }[];
      tokenChildIdBySpeaker?: Record<string, string | null>;
    }
  ) {
    return lintThoughtFormulas(doc, new Set(), {
      castEntries: extra?.castEntries ?? TOKEN_CAST,
      ...(extra?.dialogueContentsByPath
        ? { dialogueContentsByPath: extra.dialogueContentsByPath }
        : {}),
      ...(extra?.tokenChildIdBySpeaker
        ? { tokenChildIdBySpeaker: extra.tokenChildIdBySpeaker }
        : {}),
    });
  }

  it("TK-01: legacy .folioformula without token keys parses backward-compatibly; blank/invalid normalize; 0 and negatives round-trip", () => {
    const legacyRaw = JSON.stringify({
      schema_version: 1,
      export_settings: { dataRootDir: "custom/data" },
      canonical_categories: [],
      thoughts: [{ thought_id: "psp", thought_name: "Console", categories: [] }],
      questions: [
        {
          question_id: "legacy_q",
          question_name: "Legacy",
          question_text: "",
          combinations: [
            {
              id: "r1",
              slotA: { kind: "thought", value: "psp" },
              slotB: null,
              reply_summary: "x",
              dialoguePath: "",
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
      ],
    });
    const parsedLegacy = parseThoughtFormulas(legacyRaw);
    expect(parsedLegacy.export_settings.emit_relationship_tokens).toBe(false);
    expect(parsedLegacy.export_settings.relationship_token_property).toBe(
      "token_delta"
    );
    // Missing key stays key-less on parsed rows (byte-stable legacy round-trip).
    expect(
      Object.prototype.hasOwnProperty.call(
        parsedLegacy.questions[0]!.combinations[0]!,
        "token_delta"
      )
    ).toBe(false);
    // No row ever gains a `token_delta` JSON key from legacy input.
    const legacySerialized = serializeThoughtFormulas(parsedLegacy);
    expect(legacySerialized).not.toContain('"token_delta":');
    expect(serializeThoughtFormulas(parseThoughtFormulas(legacySerialized))).toBe(
      legacySerialized
    );

    const doc = tokenDoc();
    doc.questions[0]!.combinations[0]!.token_delta = -3;
    doc.questions[0]!.combinations[1]!.token_delta = 0;
    doc.export_settings.emit_relationship_tokens = true;
    doc.export_settings.relationship_token_property = "  relationship_delta ";
    const json = serializeThoughtFormulas(doc);
    expect(json).toContain('"token_delta": -3');
    expect(json).toContain('"token_delta": 0');
    // Unscored rows never serialize a null key.
    expect(json).not.toContain('"token_delta": null');
    const parsed = parseThoughtFormulas(json);
    expect(parsed.questions[0]!.combinations[0]!.token_delta).toBe(-3);
    expect(parsed.questions[0]!.combinations[1]!.token_delta).toBe(0);
    expect(parsed.questions[0]!.combinations[2]!.token_delta).toBeUndefined();
    expect(parsed.export_settings.emit_relationship_tokens).toBe(true);
    expect(parsed.export_settings.relationship_token_property).toBe(
      "relationship_delta"
    );
    expect(serializeThoughtFormulas(parsed)).toBe(json);

    // Explicit blank / non-numeric stored token_delta normalizes to null and
    // is NOT emitted on serialize; invalid property falls back to token_delta.
    const raw = JSON.parse(json);
    raw.questions[0].combinations[0].token_delta = "  ";
    raw.questions[0].combinations[1].token_delta = "oops";
    raw.questions[0].combinations[2].token_delta = 2.6;
    raw.export_settings.relationship_token_property = "9 bad-prop";
    const reparsed = parseThoughtFormulas(JSON.stringify(raw));
    expect(reparsed.questions[0]!.combinations[0]!.token_delta).toBeNull();
    expect(reparsed.questions[0]!.combinations[1]!.token_delta).toBeNull();
    expect(reparsed.questions[0]!.combinations[2]!.token_delta).toBe(3);
    expect(reparsed.export_settings.relationship_token_property).toBe(
      "token_delta"
    );
  });

  it("TK-02: .tres emission is zero-diff by default, emits only scored rows when opted in, respects custom property name", () => {
    const doc = tokenDoc();
    const qRef = () =>
      emitAllTresFiles(doc).find((f) =>
        f.repoPath.endsWith("question_references/q_tok_ref.tres")
      )!;
    // Default off: no token property lines anywhere; 4-field combos untouched.
    const off = qRef().content;
    expect(off).not.toContain("token_delta");
    expect(doc.questions[0]!.asked_by).toBe("Gabriel");

    doc.export_settings.emit_relationship_tokens = true;
    const on = qRef().content;
    expect(on).toContain("token_delta = -3");
    expect(on).toContain("token_delta = 2");
    // Unscored complete row + draft row emit no token line: 2 lines total.
    expect((on.match(/^token_delta = /gm) ?? []).length).toBe(2);
    // Token line sits after reply_summary and before reply on the subresource.
    const tokenIdx = on.indexOf("token_delta = -3");
    expect(tokenIdx).toBeGreaterThan(on.indexOf("reply_summary"));
    expect(tokenIdx).toBeLessThan(on.indexOf("reply = ExtResource"));

    // Zero is an explicit neutral score → emitted as 0.
    doc.questions[0]!.combinations[1]!.token_delta = 0;
    // 0 is a scored row; unscored rows still emit nothing.
    const zeroContent = qRef().content;
    expect(zeroContent).toContain("token_delta = 0");
    expect((zeroContent.match(/^token_delta = /gm) ?? []).length).toBe(2);

    // Custom Godot property name; invalid name falls back to token_delta.
    doc.export_settings.relationship_token_property = "relationship_delta";
    const custom = qRef().content;
    expect(custom).toContain("relationship_delta = -3");
    expect(custom).not.toMatch(/^token_delta = /m);
    doc.export_settings.relationship_token_property = "9 bad-name";
    expect(qRef().content).toContain("token_delta = -3");
    expect(qRef().content).not.toContain("9 bad-name");
  });

  it("TK-03: token lints stay off without token context; UNSCORED_COMBO_TOKEN flags only complete unscored rows and handles 0-row questions", () => {
    const doc = tokenDoc();
    // Backward compatibility: no token options → no token diagnostics at all.
    const plain = lintThoughtFormulas(doc, new Set());
    for (const code of [
      "UNSCORED_COMBO_TOKEN",
      "UNMAPPED_TOKEN_SPEAKER",
      "MISSING_DIALOGUE_ADD_TOKENS",
      "CONVERGED_DIALOGUE_TOKEN_CONFLICT",
    ] as const) {
      expect(plain.some((d) => d.code === code)).toBe(false);
    }

    const diags = lintTokens(doc);
    const unscored = diags.filter((d) => d.code === "UNSCORED_COMBO_TOKEN");
    expect(unscored).toHaveLength(1);
    expect(unscored[0]!.severity).toBe("warning");
    expect(unscored[0]!.questionId).toBe("q_tok");
    expect(unscored[0]!.rowId).toBe("r3");
    // Scored rows (incl. negative) never warn.
    expect(
      unscored.some((d) => d.rowId === "r1" || d.rowId === "r2")
    ).toBe(false);

    // Zero-row Question: no crash, no unscored/dialogue token warnings.
    const emptyDoc = tokenDoc({ rows: [] });
    const emptyDiags = lintTokens(emptyDoc);
    expect(
      emptyDiags.filter((d) =>
        [
          "UNSCORED_COMBO_TOKEN",
          "UNMAPPED_TOKEN_SPEAKER",
          "MISSING_DIALOGUE_ADD_TOKENS",
        ].includes(d.code)
      )
    ).toEqual([]);

    // Alternative speaker→child lookup works without castEntries shape.
    const alt = lintThoughtFormulas(
      tokenDoc({
        rows: [
          tokenRow("r1", "psp", "tired", {
            delta: -3,
            path: "branches/r1.dialogue",
          }),
        ],
      }),
      new Set(),
      {
        tokenChildIdBySpeaker: { Gabriel: "gab" },
        dialogueContentsByPath: {
          "branches/r1.dialogue":
            'title: start\n---\nDad: hi\n\tdo StoryState.add_tokens("gab", -3)\n=> END\n',
        },
      }
    );
    expect(
      alt.some(
        (d) =>
          d.code === "UNMAPPED_TOKEN_SPEAKER" ||
          d.code === "MISSING_DIALOGUE_ADD_TOKENS" ||
          d.code === "UNSCORED_COMBO_TOKEN"
      )
    ).toBe(false);
  });

  it("TK-04: UNMAPPED_TOKEN_SPEAKER fires for non-zero scored rows whose Question speaker has no cast child id", () => {
    const unmappedDoc = tokenDoc({ askedBy: "Dad" });
    const diags = lintTokens(unmappedDoc);
    const unmapped = diags.filter((d) => d.code === "UNMAPPED_TOKEN_SPEAKER");
    expect(unmapped.map((d) => d.rowId)).toEqual(["r1", "r2"]);
    expect(unmapped[0]!.severity).toBe("warning");
    expect(unmapped[0]!.questionId).toBe("q_tok");
    // Message stays actionable and never invents a child.
    expect(unmapped[0]!.message).toContain("gab");

    // Null asked_by ("Any / Set in Script") is unmapped too.
    const anyDoc = tokenDoc({ askedBy: null });
    expect(
      lintTokens(anyDoc).filter((d) => d.code === "UNMAPPED_TOKEN_SPEAKER")
    ).toHaveLength(2);

    // Delta 0 needs no child (neutral) → no UNMAPPED warning.
    const neutralDoc = tokenDoc({
      askedBy: "Dad",
      rows: [tokenRow("r0", "psp", "tired", { delta: 0 })],
    });
    expect(
      lintTokens(neutralDoc).some((d) => d.code === "UNMAPPED_TOKEN_SPEAKER")
    ).toBe(false);
  });

  it("TK-05: MISSING_DIALOGUE_ADD_TOKENS verifies active add_tokens() calls, ignores # comments, handles 0 and provides Copy snippet only for non-zero", () => {
    const doc = tokenDoc({
      rows: [
        tokenRow("r_ok", "psp", "tired", {
          delta: -3,
          path: "branches/ok.dialogue",
        }),
        tokenRow("r_wrong", "psp", "mom", {
          delta: 2,
          path: "branches/wrong.dialogue",
        }),
        tokenRow("r_comment", "tired", "mom", {
          delta: 4,
          path: "branches/comment.dialogue",
        }),
        tokenRow("r_zero", "psp", "tired", {
          delta: 0,
          path: "branches/zero.dialogue",
        }),
      ],
    });
    const dialogues: Record<string, string> = {
      // Active call without `using StoryState` is valid.
      "branches/ok.dialogue":
        'title: start\n---\nDad: Hey\n\tdo StoryState.add_tokens("gab", -3)\n=> END\n',
      // Commented correct call + active wrong delta → still flagged.
      "branches/wrong.dialogue":
        'title: start\n---\nDad: Hey\n\t# do StoryState.add_tokens("gab", 2)\n\tdo StoryState.add_tokens("gab", 1)\n=> END\n',
      // Only a commented call → flagged.
      "branches/comment.dialogue":
        'title: start\n---\nDad: Hey\n# do StoryState.add_tokens("gab", 4)\n=> END\n',
      // Neutral 0 with no active call → clean.
      "branches/zero.dialogue":
        'title: start\n---\nDad: Hey\n=> END\n',
    };
    const diags = lintTokens(doc, { dialogueContentsByPath: dialogues });
    const missing = diags.filter(
      (d) => d.code === "MISSING_DIALOGUE_ADD_TOKENS"
    );
    expect(missing.map((d) => d.rowId).sort()).toEqual(["r_comment", "r_wrong"]);
    const wrong = missing.find((d) => d.rowId === "r_wrong")!;
    expect(wrong.copySnippet).toBe('do StoryState.add_tokens("gab", 2)');
    expect(wrong.placementHint).toBeTruthy();
    expect(wrong.dialoguePath).toBe("branches/wrong.dialogue");
    const commented = missing.find((d) => d.rowId === "r_comment")!;
    expect(commented.copySnippet).toBe('do StoryState.add_tokens("gab", 4)');

    // Neutral 0 + an ACTIVE add_tokens() call → warning without Copy snippet.
    const zeroConflict = lintTokens(doc, {
      dialogueContentsByPath: {
        ...dialogues,
        "branches/zero.dialogue":
          'title: start\n---\nDad: Hey\n\tdo StoryState.add_tokens("gab", 1)\n=> END\n',
      },
    }).filter((d) => d.code === "MISSING_DIALOGUE_ADD_TOKENS");
    const zeroDiag = zeroConflict.find((d) => d.rowId === "r_zero")!;
    expect(zeroDiag).toBeDefined();
    expect(zeroDiag.copySnippet).toBeUndefined();
    expect(zeroDiag.placementHint).toBeUndefined();
    // The other rows' diagnostics remain unaffected.
    expect(zeroConflict).toHaveLength(3);
  });

  it("TK-06: CONVERGED_DIALOGUE_TOKEN_CONFLICT flags one warning per shared .dialogue with differing (child, delta) claims", () => {
    const sharedDoc = tokenDoc({ rows: [] });
    sharedDoc.questions = [
      {
        question_id: "q_gab",
        question_name: "Gab Q",
        question_text: "",
        asked_by: "Gabriel",
        combinations: [
          tokenRow("r1", "psp", "tired", {
            delta: -2,
            path: "branches/shared.dialogue",
          }),
        ],
        canvas: createEmptyQuestionCanvas(),
      },
      {
        question_id: "q_jas",
        question_name: "Jas Q",
        question_text: "",
        asked_by: "Jasmine",
        combinations: [
          tokenRow("r1", "psp", "tired", {
            delta: 1,
            path: "branches/shared.dialogue",
          }),
          tokenRow("r_unscored", "psp", "mom", {
            path: "branches/shared.dialogue",
          }),
        ],
        canvas: createEmptyQuestionCanvas(),
      },
    ];
    const diags = lintTokens(sharedDoc);
    const conflicts = diags.filter(
      (d) => d.code === "CONVERGED_DIALOGUE_TOKEN_CONFLICT"
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.severity).toBe("warning");
    expect(conflicts[0]!.dialoguePath).toBe("branches/shared.dialogue");
    expect(conflicts[0]!.message).toContain("q_gab");
    expect(conflicts[0]!.message).toContain("q_jas");
    expect(conflicts[0]!.message).toContain("gab -2");
    expect(conflicts[0]!.message).toContain("jas +1");
    // Unscored shared row never participates in conflict grouping.
    expect(conflicts[0]!.message).not.toContain("r_unscored");

    // Same (child, delta) tuple across questions → no conflict.
    const aligned = JSON.parse(JSON.stringify(sharedDoc));
    aligned.questions[1].combinations[0].token_delta = -2;
    aligned.questions[1].asked_by = "Gabriel";
    expect(
      lintTokens(aligned).some(
        (d) => d.code === "CONVERGED_DIALOGUE_TOKEN_CONFLICT"
      )
    ).toBe(false);

    // Same path claimed by two rows of one question with differing deltas → conflict.
    const sameQ = tokenDoc({
      rows: [
        tokenRow("a", "psp", "tired", {
          delta: -1,
          path: "branches/shared.dialogue",
        }),
        tokenRow("b", "psp", "mom", {
          delta: 3,
          path: "branches/shared.dialogue",
        }),
      ],
    });
    const sameQConflicts = lintTokens(sameQ).filter(
      (d) => d.code === "CONVERGED_DIALOGUE_TOKEN_CONFLICT"
    );
    expect(sameQConflicts).toHaveLength(1);
    expect(sameQConflicts[0]!.message).toContain("(q_tok)/a");
    expect(sameQConflicts[0]!.message).toContain("(q_tok)/b");

    // Explicit 0 vs non-zero on a shared .dialogue is still a conflict:
    // 0 is an intentional neutral score, not an unscored null row.
    const zeroVsNon = tokenDoc({ rows: [] });
    zeroVsNon.questions = [
      {
        question_id: "q_zero",
        question_name: "Zero Q",
        question_text: "",
        asked_by: "Gabriel",
        combinations: [
          tokenRow("z", "psp", "tired", {
            delta: 0,
            path: "branches/zero_shared.dialogue",
          }),
        ],
        canvas: createEmptyQuestionCanvas(),
      },
      {
        question_id: "q_non",
        question_name: "NonZero Q",
        question_text: "",
        asked_by: "Gabriel",
        combinations: [
          tokenRow("n", "psp", "mom", {
            delta: -1,
            path: "branches/zero_shared.dialogue",
          }),
        ],
        canvas: createEmptyQuestionCanvas(),
      },
    ];
    const zeroVsNonConflicts = lintTokens(zeroVsNon).filter(
      (d) => d.code === "CONVERGED_DIALOGUE_TOKEN_CONFLICT"
    );
    expect(zeroVsNonConflicts).toHaveLength(1);
    expect(zeroVsNonConflicts[0]!.dialoguePath).toBe(
      "branches/zero_shared.dialogue"
    );
    expect(zeroVsNonConflicts[0]!.message).toContain("(q_zero)/z");
    expect(zeroVsNonConflicts[0]!.message).toContain("(q_non)/n");
  });

  it("TK-07: compare-across-questions entries expose both askedBy and speaker aliases", () => {
    const doc = tokenDoc();
    doc.thoughts = makeSampleDoc().thoughts;
    const report = evaluateThoughtPairAcrossQuestions(doc, "psp", "tired");
    const entry = report.evaluations[0]!;
    expect(entry.questionId).toBe("q_tok");
    expect(entry.askedBy).toBe("Gabriel");
    expect(entry.speaker).toBe("Gabriel");
    expect(entry.result.matched).toBe(true);
  });
});
