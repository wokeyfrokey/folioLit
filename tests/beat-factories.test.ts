import { describe, expect, it } from "vitest";
import {
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedFunction } from "@core/ast/schema-contract";
import {
  countBeatsOfKind,
  createFunctionCallBeat,
  createQuickInsertBeat,
  type QuickInsertKind,
} from "@studio/whiteboard/beat-factories";
import { findBeatInFile } from "@studio/whiteboard/beat-mutations";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;

function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_factories_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Factory${sequence}.dialogue`,
    repoPath: `dialogue/Factory${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

const SOURCED = [
  "~ start",
  "\tJas: Hello there.",
  "\t- Go left",
  "\t\tMirae: Left it is.",
  "\t- Go right",
  "\tNarrator: The road forks.",
  "",
  "~ second",
  "\tif Jas.trust >= 2",
  "\t\tJas: Warm.",
  "\telse",
  "\t\tJas: Cold.",
  "\t=> END",
  "",
].join("\n");

const FULL_SCHEMA: ProjectSchema = {
  schemaVersion: "1.0.0",
  targetDialogueDir: "Resources/Dialogue Scripts",
  maxLineLength: 180,
  excludedMethods: [],
  characters: [
    { speaker: "Jas", allowedExpressions: ["Smirk"], disabledExpressions: [] },
    { speaker: "Mirae", allowedExpressions: [], disabledExpressions: [] },
  ],
  apiContract: {
    singletons: ["StoryState"],
    functions: [
      {
        name: "set_flag",
        singleton: "StoryState",
        role: "flag-action",
        params: [
          { name: "key", type: "String", defaultValue: '"read_diary"' },
          { name: "value", type: "bool", defaultValue: "true" },
        ],
        returnType: "void",
        docComment: "",
        isStatic: false,
      },
    ],
    variables: [
      {
        name: "trust",
        singleton: "Jas",
        type: "int",
        docComment: "",
      },
    ],
    knownFlags: [],
    knownEvents: [],
    excludedMethods: [],
  },
};

const EMPTY_CONTRACT_SCHEMA: ProjectSchema = {
  ...FULL_SCHEMA,
  characters: [],
  apiContract: undefined,
};

const SAMPLE_FN: ReflectedFunction = {
  name: "set_flag",
  singleton: "StoryState",
  role: "flag-action",
  params: [],
  returnType: "void",
  docComment: "",
  isStatic: false,
};

/** Last top-level beat of the first section — a legal quick-insert anchor. */
function anchor(file: ScriptFileAST): string {
  const body = file.sections[0]!.body;
  return body[body.length - 1]!.uid;
}

describe("beat factories", () => {
  it("counts beats of a kind through nested option and branch bodies", () => {
    const file = parse(SOURCED);
    // Hello / Left it is / road forks / Warm / Cold = 5 dialogue lines,
    // three of which live inside choice options or condition branches.
    expect(countBeatsOfKind(file, "dialogue_line")).toBe(5);
    expect(countBeatsOfKind(file, "choice_hub")).toBe(1);
    expect(countBeatsOfKind(file, "condition")).toBe(1);
    expect(countBeatsOfKind(file, "function_call")).toBe(0);
  });

  it("assigns deterministic uids from the flattened count", () => {
    const file = parse(SOURCED);
    const next = createQuickInsertBeat(
      file,
      anchor(file),
      "dialogue_line",
      FULL_SCHEMA
    );
    const uid = `${next.fileId}::dialogue_line::5`;
    const inserted = findBeatInFile(next, uid);
    expect(inserted?.kind).toBe("dialogue_line");
  });

  it("creates every quick-insert kind with schema-backed defaults", () => {
    const file = parse(SOURCED);
    const kinds: QuickInsertKind[] = [
      "dialogue_line",
      "choice_hub",
      "condition",
      "function_call",
      "portal_jump",
      "end_terminal",
    ];
    for (const kind of kinds) {
      const next = createQuickInsertBeat(file, anchor(file), kind, FULL_SCHEMA);
      const uid = `${file.fileId}::${kind}::${countBeatsOfKind(file, kind)}`;
      const beat = findBeatInFile(next, uid);
      expect(beat, kind).not.toBeNull();
      expect(beat!.kind, kind).toBe(kind);
      expect(beat!.span.dirty, kind).toBe(true);
    }

    // Speaker picks the first known name that differs from the anchor line
    // ("Narrator"), i.e. simply the first character.
    const dialogue = createQuickInsertBeat(
      file,
      anchor(file),
      "dialogue_line",
      FULL_SCHEMA
    );
    const beat = findBeatInFile(
      dialogue,
      `${dialogue.fileId}::dialogue_line::5`
    ) as Extract<BeatNode, { kind: "dialogue_line" }>;
    expect(beat.speaker).toBe("Jas");
    expect(beat.text).toBe("New line...");

    // Choice hubs seed exactly two options with `option-<n>` style uids.
    const choice = createQuickInsertBeat(
      file,
      anchor(file),
      "choice_hub",
      FULL_SCHEMA
    );
    const hub = findBeatInFile(
      choice,
      `${choice.fileId}::choice_hub::1`
    ) as Extract<BeatNode, { kind: "choice_hub" }>;
    expect(hub.options.map((o) => o.text)).toEqual(["Option 1", "Option 2"]);

    // Conditions seed `if <first reflected var> >= 1` + else fallthrough.
    const gate = createQuickInsertBeat(
      file,
      anchor(file),
      "condition",
      FULL_SCHEMA
    );
    const condition = findBeatInFile(
      gate,
      `${gate.fileId}::condition::1`
    ) as Extract<BeatNode, { kind: "condition" }>;
    expect(condition.branches.map((b) => b.branchKind)).toEqual(["if", "else"]);
    expect(condition.branches[0]!.conditionExpr).toBe("Jas.trust >= 1");

    // Function calls use the first reflected function's typed defaults.
    const effect = createQuickInsertBeat(
      file,
      anchor(file),
      "function_call",
      FULL_SCHEMA
    );
    const call = findBeatInFile(
      effect,
      `${effect.fileId}::function_call::0`
    ) as Extract<BeatNode, { kind: "function_call" }>;
    expect(call.callee).toBe("StoryState.set_flag");
    expect(call.args).toEqual(['"read_diary"', "true"]);

    // Portals default to the SECOND section, i.e. the "next" chapter.
    const jump = createQuickInsertBeat(
      file,
      anchor(file),
      "portal_jump",
      FULL_SCHEMA
    );
    const portal = findBeatInFile(
      jump,
      `${jump.fileId}::portal_jump::0`
    ) as Extract<BeatNode, { kind: "portal_jump" }>;
    expect(portal.targetTitle).toBe("second");
    expect(portal.span.rawText).toBe("=> second");

    // end_terminal is a soft-stop `=> END` (source already has one, so count 1).
    const end = createQuickInsertBeat(
      file,
      anchor(file),
      "end_terminal",
      FULL_SCHEMA
    );
    const terminal = findBeatInFile(
      end,
      `${end.fileId}::end_terminal::1`
    ) as Extract<BeatNode, { kind: "end_terminal" }>;
    expect(terminal.hardStop).toBe(false);
    expect(terminal.span.rawText).toBe("=> END");
  });

  it("falls back to narration/true/do_action when apiContract is empty", () => {
    const file = parse(SOURCED);

    const dialogue = createQuickInsertBeat(
      file,
      anchor(file),
      "dialogue_line",
      EMPTY_CONTRACT_SCHEMA
    );
    const line = findBeatInFile(
      dialogue,
      `${dialogue.fileId}::dialogue_line::5`
    ) as Extract<BeatNode, { kind: "dialogue_line" }>;
    expect(line.speaker).toBe("Narrator");

    const gate = createQuickInsertBeat(
      file,
      anchor(file),
      "condition",
      EMPTY_CONTRACT_SCHEMA
    );
    const condition = findBeatInFile(
      gate,
      `${gate.fileId}::condition::1`
    ) as Extract<BeatNode, { kind: "condition" }>;
    expect(condition.branches[0]!.conditionExpr).toBe("true");

    const effect = createQuickInsertBeat(
      file,
      anchor(file),
      "function_call",
      EMPTY_CONTRACT_SCHEMA
    );
    const call = findBeatInFile(
      effect,
      `${effect.fileId}::function_call::0`
    ) as Extract<BeatNode, { kind: "function_call" }>;
    expect(call.callee).toBe("do_action");
    expect(call.args).toEqual([]);
  });

  it("leaves the file untouched without a schema or for an unknown anchor", () => {
    const file = parse(SOURCED);
    expect(createQuickInsertBeat(file, anchor(file), "dialogue_line", null)).toBe(
      file
    );
    expect(
      createQuickInsertBeat(file, "no-such-beat", "dialogue_line", FULL_SCHEMA)
    ).toBe(file);
  });

  it("splits spliced call arguments on top-level commas only", () => {
    const file = parse(SOURCED);
    const cases: Array<[string, string[]]> = [
      ["StoryState.set_flag()", []],
      ["StoryState.set_flag(true)", ["true"]],
      ['StoryState.set_flag("a, b", "read_diary")', ['"a, b"', '"read_diary"']],
      ["StoryState.set_flag([1, 2], true)", ["[1, 2]", "true"]],
    ];
    for (const [callExpression, expected] of cases) {
      const next = createFunctionCallBeat(
        file,
        anchor(file),
        SAMPLE_FN,
        callExpression
      );
      const uid = `${file.fileId}::function_call::0`;
      const beat = findBeatInFile(next, uid) as Extract<
        BeatNode,
        { kind: "function_call" }
      >;
      expect(beat.args, callExpression).toEqual(expected);
      expect(beat.rawExpression).toBe(`do StoryState.set_flag(${expected.join(", ")})`);
      expect(beat.span.rawText).toBe(beat.rawExpression);
    }
  });

  it("splices before or after the anchor per position", () => {
    const file = parse(SOURCED);
    const target = anchor(file);
    const after = createFunctionCallBeat(file, target, SAMPLE_FN, undefined, "after");
    const before = createFunctionCallBeat(file, target, SAMPLE_FN, undefined, "before");
    const afterBeat = findBeatInFile(after, `${after.fileId}::function_call::0`);
    const beforeBeat = findBeatInFile(before, `${before.fileId}::function_call::0`);
    expect(afterBeat?.kind).toBe("function_call");
    expect(beforeBeat?.kind).toBe("function_call");
    // A bare drop still produces an empty-argument call.
    expect((afterBeat as Extract<BeatNode, { kind: "function_call" }>).args).toEqual([]);
  });
});
