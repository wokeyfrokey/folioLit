import { describe, expect, it } from "vitest";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import {
  createQuickInsertBeatAtTarget,
  type QuickInsertKind,
} from "@studio/whiteboard/beat-factories";

registerGodotNathanHoadDialect(undefined, true);

let seq = 0;
function parse(rawText: string): ScriptFileAST {
  seq += 1;
  return parseDialogueFile({
    fileId: `file_qd_${seq}`,
    folderId: "__default__",
    folderSlug: "",
    fileName: `QuickCreate${seq}.dialogue`,
    repoPath: `Resources/Dialogue Scripts/QuickCreate${seq}.dialogue`,
    baseBlobSha: null,
    rawText,
  });
}

const SCHEMA: ProjectSchema = {
  schemaVersion: "1.0.0",
  targetDialogueDir: "Resources/Dialogue Scripts",
  maxLineLength: 180,
  excludedMethods: [],
  characters: [
    { speaker: "Gabriel", allowedExpressions: [], disabledExpressions: [] },
    { speaker: "Jasmine", allowedExpressions: [], disabledExpressions: [] },
  ],
  apiContract: {
    singletons: ["StoryState"],
    variables: [
      {
        singleton: "StoryState",
        name: "has_key",
        type: "bool",
        defaultValue: "false",
        docComment: "Whether the player has the door key.",
      },
    ],
    functions: [
      {
        singleton: "StoryState",
        name: "set_flag",
        role: "flag-action",
        params: [
          { name: "flag", type: "String", defaultValue: '"opened"' },
          { name: "val", type: "bool", defaultValue: "true" },
        ],
        returnType: "void",
        docComment: "Sets a story flag.",
        isStatic: false,
      },
    ],
    knownFlags: ["opened"],
    knownEvents: [],
    excludedMethods: [],
  },
};

const ALL_KINDS: readonly QuickInsertKind[] = [
  "dialogue_line",
  "choice_hub",
  "condition",
  "function_call",
  "portal_jump",
  "end_terminal",
  "comment_trivia",
];

const BASE_SCRIPT = [
  "~ start",
  "\tGabriel: Look at the door.",
  "\t- Open it",
  "\t- Knock first => knock_section",
  "\tif StoryState.has_key",
  "\t\tGabriel: Unlocked!",
  "\telse",
  "\t\tGabriel: Locked.",
  "",
  "~ knock_section",
  "\tJasmine: Who is there?",
  "\t=> END",
  "",
].join("\n");

describe("Unified Quick-Create CST Insertions", () => {
  it("inserts all 7 node types after a DialogueLine (after_beat) and round-trips cleanly", () => {
    for (const kind of ALL_KINDS) {
      const file = parse(BASE_SCRIPT);
      const dialogueBeat = file.sections[0]!.body[0]!;
      const { file: next, createdBeatUid } = createQuickInsertBeatAtTarget(
        file,
        { kind: "after_beat", sourceUid: dialogueBeat.uid },
        kind,
        SCHEMA
      );
      expect(createdBeatUid).toBeTruthy();
      expect(next.dirty).toBe(true);
      expect(next.sections[0]!.body[1]!.kind).toBe(kind);

      const emitted = emitDialogueFile(next);
      const reparsed = parse(emitted);
      expect(reparsed.sections[0]!.body[1]!.kind).toBe(kind);
    }
  });

  it("inserts all 7 node types into a ChoiceHub option (choice_option) with proper child indentation and preserves untouched sibling options", () => {
    for (const kind of ALL_KINDS) {
      const file = parse(BASE_SCRIPT);
      const hub = file.sections[0]!.body[1]!;
      expect(hub.kind).toBe("choice_hub");
      if (hub.kind !== "choice_hub") continue;

      const opt0 = hub.options[0]!;
      const { file: next, createdBeatUid } = createQuickInsertBeatAtTarget(
        file,
        {
          kind: "choice_option",
          hubUid: hub.uid,
          optionUid: opt0.uid,
          optionIndex: 0,
        },
        kind,
        SCHEMA
      );
      expect(createdBeatUid).toBeTruthy();

      const updatedHub = next.sections[0]!.body[1]!;
      expect(updatedHub.kind).toBe("choice_hub");
      if (updatedHub.kind !== "choice_hub") continue;

      expect(updatedHub.options[0]!.body).toHaveLength(1);
      expect(updatedHub.options[0]!.body[0]!.kind).toBe(kind);
      // Sibling option remains untouched (dirty: false)
      expect(updatedHub.options[1]!.span.dirty).toBe(false);
      expect(updatedHub.options[1]!.inlineJumpTarget).toBe("knock_section");

      const emitted = emitDialogueFile(next);
      // Child beat must be indented one level deeper than `- Open it` (\t\t)
      expect(emitted).toContain("\t- Open it\n\t\t");
      const reparsed = parse(emitted);
      const reparsedHub = reparsed.sections[0]!.body[1]!;
      expect(reparsedHub.kind).toBe("choice_hub");
      if (reparsedHub.kind === "choice_hub") {
        expect(reparsedHub.options[0]!.body[0]!.kind).toBe(kind);
      }
    }
  });

  it("normalizes an inline => target on choice_option without corrupting sibling options", () => {
    const file = parse(BASE_SCRIPT);
    const hub = file.sections[0]!.body[1]!;
    if (hub.kind !== "choice_hub") throw new Error("expected choice_hub");

    const opt1 = hub.options[1]!;
    const { file: next } = createQuickInsertBeatAtTarget(
      file,
      {
        kind: "choice_option",
        hubUid: hub.uid,
        optionUid: opt1.uid,
        optionIndex: 1,
      },
      "dialogue_line",
      SCHEMA
    );

    const updatedHub = next.sections[0]!.body[1]!;
    if (updatedHub.kind !== "choice_hub") throw new Error("expected choice_hub");

    expect(updatedHub.options[0]!.span.dirty).toBe(false);
    expect(updatedHub.options[1]!.inlineJumpTarget).toBeNull();
    expect(updatedHub.options[1]!.body).toHaveLength(1);

    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("\t- Knock first\n\t\tGabriel: New line...");
    expect(emitted).not.toContain("- Knock first => knock_section");
  });

  it("inserts all 7 node types into both if and else branches (condition_branch) while keeping sibling branches dirty: false", () => {
    for (const branchIndex of [0, 1] as const) {
      for (const kind of ALL_KINDS) {
        const file = parse(BASE_SCRIPT);
        const cond = file.sections[0]!.body[2]!;
        expect(cond.kind).toBe("condition");
        if (cond.kind !== "condition") continue;

        const branch = cond.branches[branchIndex]!;
        const initialLen = branch.body.length;
        const { file: next, createdBeatUid } = createQuickInsertBeatAtTarget(
          file,
          {
            kind: "condition_branch",
            conditionUid: cond.uid,
            branchIndex,
            branchKeyword: branch.branchKind,
            conditionExpr: branch.conditionExpr,
          },
          kind,
          SCHEMA
        );
        expect(createdBeatUid).toBeTruthy();

        const updatedCond = next.sections[0]!.body[2]!;
        if (updatedCond.kind !== "condition") throw new Error("expected condition");

        expect(updatedCond.branches[branchIndex]!.body).toHaveLength(initialLen + 1);
        expect(updatedCond.branches[branchIndex]!.body[initialLen]!.kind).toBe(kind);

        const siblingIndex = branchIndex === 0 ? 1 : 0;
        expect(updatedCond.branches[siblingIndex]!.span.dirty).toBe(false);
        expect(updatedCond.branches[siblingIndex]!.body[0]!.span.dirty).toBe(false);

        const emitted = emitDialogueFile(next);
        const reparsed = parse(emitted);
        const reparsedCond = reparsed.sections[0]!.body[2]!;
        expect(reparsedCond.kind).toBe("condition");
        if (reparsedCond.kind === "condition") {
          expect(reparsedCond.branches[branchIndex]!.body[initialLen]!.kind).toBe(kind);
        }
      }
    }
  });
});
