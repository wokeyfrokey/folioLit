import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type {
  BeatNode,
  ChoiceHubNode,
  ConditionNode,
  DialogueLineNode,
  EndTerminalNode,
  NarrativeProjectAST,
  PortalJumpNode,
  RawBlockNode,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import { createDefaultFolder } from "@core/ast/folder-model";
import type { LintDiagnostic } from "@core/ast/schema-contract";
import { ProjectSchemaSchema } from "@core/ast/schema-contract";
import {
  createSyntheticSpan,
  markSpanDeleted,
  markSpanDirty,
} from "@core/ast/source-span";
import { DriverRegistry } from "@core/registry/driver-registry";
import {
  GODOT_NATHAN_HOAD_DIALECT_ID,
  applyVisualizerNSchema,
  emitDialogueFile,
  exportVisualizerNSchema,
  forEachNode,
  lintWorkspace,
  parseDialogueFile,
  parseVisualizerNSchema,
  registerGodotNathanHoadDialect,
  resolveJumpTarget,
} from "@drivers/dialects/godot-nathan-hoad";
import { computeDialogueFileDiff } from "@studio/debug/diff-engine";

let fileSequence = 0;

function parse(
  source: string,
  fileName = "Test.dialogue",
  folderSlug = ""
): ScriptFileAST {
  fileSequence += 1;
  return parseDialogueFile({
    fileId: `file-${fileSequence}`,
    folderId: "__default__",
    folderSlug,
    fileName,
    repoPath: folderSlug.length > 0 ? `${folderSlug}/${fileName}` : fileName,
    baseBlobSha: null,
    rawText: source,
  });
}

function makeProject(
  entries: { repoPath: string; content: string }[]
): NarrativeProjectAST {
  const folder = createDefaultFolder();
  const files: Record<string, ScriptFileAST> = {};
  entries.forEach((entry, index) => {
    const fileName = entry.repoPath.split("/").pop() ?? entry.repoPath;
    const fileId = `project-file-${index}`;
    files[fileId] = parseDialogueFile({
      fileId,
      folderId: folder.id,
      folderSlug: "",
      fileName,
      repoPath: entry.repoPath,
      baseBlobSha: null,
      rawText: entry.content,
    });
  });
  return {
    projectId: "project-1",
    repoSlug: "wokeyfrokey/folioLit",
    branch: "main",
    baseCommitSha: null,
    targetDialogueDir: "Resources/Dialogue Scripts",
    folders: [folder],
    files,
  };
}

function makeSchema(
  overrides: Record<string, unknown> = {}
): ReturnType<typeof ProjectSchemaSchema.parse> {
  return ProjectSchemaSchema.parse({
    targetDialogueDir: "Resources/Dialogue Scripts",
    ...overrides,
  });
}

function collect(file: ScriptFileAST): BeatNode[] {
  const nodes: BeatNode[] = [];
  forEachNode(file, (node) => nodes.push(node));
  return nodes;
}

function dialogueNodes(file: ScriptFileAST): DialogueLineNode[] {
  return collect(file).filter(
    (node): node is DialogueLineNode => node.kind === "dialogue_line"
  );
}

function firstDialogue(
  file: ScriptFileAST,
  predicate: (node: DialogueLineNode) => boolean
): DialogueLineNode {
  const found = dialogueNodes(file).find(predicate);
  if (!found) {
    throw new Error("Expected dialogue line was not parsed.");
  }
  return found;
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const TORTURE_LINES = [
  'import "res://Resources/Dialogue Scripts/Shared_Endings.dialogue" as shared_endings',
  "",
  "# Chapter one — preserved human comment",
  "~ chapter_one",
  "\tJas: Look at the clock: 7:30 PM! [#sfx:audio:door_slam] [#portrait:neutral]",
  "\tA wrapped line that keeps going",
  "\t\tand even deeper.",
  "\tParent: Fine. [do gab(-1)] Leave it there. [wait=0.5] [speed=0.8] [next=auto] [b]Bold[/b]",
  '\t- Ask about the diary [#tag:curious] [if has("diary")] => diary',
  "\t\tJas: It is private.",
  "\t\t=> chapter_one",
  '\t- Say nothing [#tag:quiet] [if has("diary") /]',
  "\t\t=> END",
  "",
  "\tJas\\: escaped colon, \\[brackets\\], \\#hash and \\-dash [#marker:a\\:b]",
  "\tNarrator note [#flag:met_jas]",
  "",
  "\tif gab > 2:",
  "\t\tJas: You remembered.",
  "\telif gab == 2:",
  "\t\tJas: Maybe.",
  "\telse:",
  "\t\tJas: No.",
  "\tJas: After the branch.",
  "",
  "\t%2",
  "\t\tJas: Rare outcome.",
  "\t%1",
  "\t\tJas: Common outcome.",
  "",
  "\twhile state.running:",
  "\t\tstate.tick()",
  "\t=> shared_endings/start",
  "",
  "~ diary",
  "\tJas: I wrote it when I was twelve.",
  "\t- Use the key",
  "\t\tif gab > 1:",
  "\t\t\tdo gab(-1)",
  "\t\t\t=> END!",
  "\t- Leave",
  "\t\t=> END!",
  "",
  "~ spaced_section",
  "  Jas: This block uses two spaces.",
  "  - Two-space choice",
  "    => END",
  "",
  "~ terminal_bang",
  "\t=> END!",
];

const TORTURE = `${TORTURE_LINES.join("\n")}\n`;

function buildLongFixture(): string {
  const lines: string[] = ["~ prologue", "\tJas: Start here.", ""];
  let index = 0;
  while (lines.length < 400) {
    lines.push(
      `~ section_${index}`,
      `\tJas: Line ${index} begins.`,
      "\tif gab > 0:",
      "\t\tParent: Positive.",
      "\telse:",
      "\t\tParent: Neutral.",
      "\t- Continue",
      `\t\t=> section_${index + 1}`,
      "\t- Stop",
      "\t\t=> END",
      ""
    );
    index += 1;
  }
  lines.push("~ section_terminal", "\tJas: The end.", "\t=> END");
  return `${lines.join("\n")}\n`;
}

describe("T-CST-01 — byte-identical SHA-256 round-trip", () => {
  it("re-emits the 18-construct torture fixture byte-for-byte", () => {
    const file = parse(TORTURE, "Torture.dialogue");
    const emitted = emitDialogueFile(file);
    expect(sha256(emitted)).toBe(sha256(TORTURE));
    expect(emitted).toBe(TORTURE);
  });

  it("never injects layout metadata, coordinates or studio comments", () => {
    const emitted = emitDialogueFile(parse(TORTURE, "Torture.dialogue"));
    for (const forbidden of [
      "@viz_layout",
      "nodeCoordinates",
      "studio:",
      "x\":",
      "visualizer_n_schema",
    ]) {
      expect(emitted).not.toContain(forbidden);
    }
  });
});

describe("T-CST-02 — surgical 1-line edit in a 400-line file", () => {
  it("yields an exact +1 / -1 line diff", () => {
    const source = buildLongFixture();
    const oldLines = source.split("\n");
    expect(oldLines.length).toBeGreaterThanOrEqual(400);

    const file = parse(source, "Long.dialogue");
    const target = firstDialogue(file, (node) => node.text === "Line 0 begins.");
    target.text = "Line 0 begins, now edited.";
    target.span = markSpanDirty(target.span);

    const emitted = emitDialogueFile(file);
    const newLines = emitted.split("\n");

    expect(newLines).toHaveLength(oldLines.length);
    const changed = oldLines
      .map((line, index) => (line === newLines[index] ? -1 : index))
      .filter((index) => index >= 0);
    expect(changed).toHaveLength(1);
    expect(newLines[changed[0]!]).toBe("\tJas: Line 0 begins, now edited.");
  });
});

describe("T-CST-03 — colons inside spoken dialogue", () => {
  it("parses the speaker with the strict regex", () => {
    const file = parse("~ clock\n\tParent: Look at the clock: 7:30 PM!\n");
    const node = firstDialogue(file, (entry) => entry.speaker === "Parent");
    expect(node.text).toBe("Look at the clock: 7:30 PM!");
  });
});

describe("T-CST-04 / 07 — trailing tag values split on the first colon", () => {
  it("parses [-#sfx:audio:door_slam] as key/value", () => {
    const file = parse("~ tags\n\tJas: Hi [#sfx:audio:door_slam]\n");
    const node = firstDialogue(file, (entry) => entry.speaker === "Jas");
    expect(node.tags[0]).toMatchObject({
      key: "sfx",
      value: "audio:door_slam",
      raw: "[#sfx:audio:door_slam]",
    });
  });
});

describe("T-CST-05 — inline mutations stay inside text", () => {
  it("keeps [wait] / [speed] / [do] / BBCode out of tags[]", () => {
    const file = parse(
      "~ inline\n\tJas: Wait [wait=0.5] then [shake rate=20] and [b]Bold[/b]. [do gab(-1)]\n"
    );
    const node = firstDialogue(file, (entry) => entry.speaker === "Jas");
    expect(node.tags).toHaveLength(0);
    expect(node.text).toContain("[wait=0.5]");
    expect(node.text).toContain("[shake rate=20]");
    expect(node.text).toContain("[b]Bold[/b]");
    expect(node.text).toContain("[do gab(-1)]");
  });
});

describe("T-CST-06 — weighted random blocks", () => {
  it("produces 67% / 33% RANDOM_WEIGHT edges with real outcomes", () => {
    const source = "~ random\n\t%2\n\t\tJas: A\n\t%1\n\t\tJas: B\n\tJas: After\n";
    const file = parse(source);
    const condition = collect(file).find(
      (node): node is ConditionNode =>
        node.kind === "condition" && node.mode === "random_weight"
    );
    expect(condition).toBeDefined();
    expect(condition!.branches.map((branch) => branch.weightPercent)).toEqual([
      67, 33,
    ]);

    const edges = file.edges.filter((edge) => edge.kind === "random_weight");
    expect(edges).toHaveLength(2);
    expect(edges.map((edge) => edge.weightPercent)).toEqual([67, 33]);

    const dialogueUids = new Set(
      dialogueNodes(file)
        .filter((node) => node.text === "A" || node.text === "B")
        .map((node) => node.uid)
    );
    for (const edge of edges) {
      expect(dialogueUids.has(edge.targetUid)).toBe(true);
    }
  });
});

describe("T-CST-07 — if / elif without else", () => {
  it("consolidates branches and wires an implicit FALLTHROUGH edge", () => {
    const file = parse(
      "~ cond\n\tif x:\n\t\tJas: a\n\telif y:\n\t\tJas: b\n\tJas: after\n"
    );
    const condition = collect(file).find(
      (node): node is ConditionNode => node.kind === "condition"
    );
    expect(condition).toBeDefined();
    expect(condition!.branches.map((branch) => branch.branchKind)).toEqual([
      "if",
      "elif",
    ]);

    const afterUid = firstDialogue(file, (node) => node.text === "after").uid;
    const fallthrough = file.edges.filter(
      (edge) => edge.kind === "condition_fallthrough"
    );
    expect(fallthrough).toHaveLength(1);
    expect(fallthrough[0]!.targetUid).toBe(afterUid);
  });

  it("keeps an explicit else branch with an empty conditionExpr", () => {
    const file = parse("~ cond\n\tif x:\n\t\tJas: a\n\telse:\n\t\tJas: b\n");
    const condition = collect(file).find(
      (node): node is ConditionNode => node.kind === "condition"
    );
    expect(condition!.branches[1]!.branchKind).toBe("else");
    expect(condition!.branches[1]!.conditionExpr).toBe("");
    expect(
      file.edges.some((edge) => edge.kind === "condition_fallthrough")
    ).toBe(false);
  });
});

describe("T-CST-08 — intra-file loop back-edges", () => {
  it("marks => start as isBackEdge and keeps the section at rank 0", () => {
    const file = parse("~ start\n\tJas: again\n\t=> start\n");
    expect(file.sections[0]!.title).toBe("start");
    const jump = file.edges.find((edge) => edge.kind === "jump");
    expect(jump).toBeDefined();
    expect(jump!.isBackEdge).toBe(true);
    expect(jump!.targetUid).toBe(file.sections[0]!.uid);
  });
});

describe("T-CST-09 — position-invariant Semantic UIDs", () => {
  it("does not change section_2 UIDs when section_1 grows by 10 lines", () => {
    const base = parse("~ section_1\n\tJas: a\n~ section_2\n\tJas: b\n");
    const grown = parse(
      [
        "~ section_1",
        ...Array.from({ length: 10 }, (_, index) => `\tJas: added ${index}`),
        "~ section_2",
        "\tJas: b",
      ].join("\n") + "\n"
    );

    const uidsOf = (file: ScriptFileAST): string[] =>
      collect(file)
        .filter((node) => node.uid.includes("::section_2::"))
        .map((node) => node.uid)
        .sort();

    expect(uidsOf(grown)).toEqual(uidsOf(base));
  });
});

describe("Edge cases 1, 2, 4, 5, 9, 11, 13, 14, 15, 17, 18", () => {
  it("preserves mixed tabs/spaces verbatim and emits tabs for dirty nodes", () => {
    const file = parse(TORTURE);
    const spaced = firstDialogue(file, (node) =>
      node.text.includes("two spaces")
    );
    expect(spaced.span.rawText.startsWith("  Jas:")).toBe(true);

    const edited = firstDialogue(file, (node) => node.text === "Maybe.");
    edited.text = "Perhaps.";
    edited.span = markSpanDirty(edited.span);
    const emitted = emitDialogueFile(file);
    expect(emitted).toContain("\tJas: Perhaps.");
    expect(emitted).toContain("    => END");
  });

  it("attaches wrapped continuations to the preceding dialogue line", () => {
    const file = parse(TORTURE);
    const wrapped = firstDialogue(file, (node) =>
      node.text.startsWith("A wrapped line")
    );
    expect(wrapped.continuationLines).toEqual(["and even deeper."]);
    expect(wrapped.span.rawText).toContain("\n\t\tand even deeper.");
  });

  it("preserves escaped characters and parses narration lines", () => {
    const file = parse(TORTURE);
    const escaped = firstDialogue(file, (node) => node.text.includes("escaped colon"));
    expect(escaped.speaker).toBe("");
    expect(escaped.text).toContain("\\:");
    expect(escaped.text).toContain("\\[brackets\\]");
    expect(escaped.text).toContain("\\#hash");
    expect(escaped.tags[0]).toMatchObject({ key: "marker", value: "a\\:b" });
  });

  it("emits [if ...] only when guardExpr is non-empty (cleared guard)", () => {
    const file = parse('~ c\n\t- Keep going [if has("x")]\n\t\t=> END\n');
    const hub = collect(file).find(
      (node): node is ChoiceHubNode => node.kind === "choice_hub"
    );
    const option = hub!.options[0]!;
    option.guardExpr = "";
    option.span = markSpanDirty(option.span);
    const emitted = emitDialogueFile(file);
    expect(emitted).toContain("\t- Keep going\n\t\t=> END");
    expect(emitted).not.toContain("[if");
  });

  it("supports arbitrary deep if -> choice -> if -> do nesting", () => {
    const file = parse(
      "~ nested\n\tif a:\n\t\t- Pick\n\t\t\tif b:\n\t\t\t\tdo gab(1)\n\t\t\t\t=> END\n"
    );
    const outer = file.sections[0]!.body[0];
    if (outer?.kind !== "condition") {
      throw new Error("Expected outer condition");
    }
    const hub = outer.branches[0]!.body[0];
    if (hub?.kind !== "choice_hub") {
      throw new Error("Expected nested choice hub");
    }
    const inner = hub.options[0]!.body[0];
    if (inner?.kind !== "condition") {
      throw new Error("Expected inner condition");
    }
    expect(inner.branches[0]!.body[0]!.kind).toBe("function_call");
  });

  it("maps => END and => END! to EndTerminalNode with the right hardStop", () => {
    const terminals = collect(parse(TORTURE)).filter(
      (node): node is EndTerminalNode => node.kind === "end_terminal"
    );
    expect(terminals.some((node) => node.hardStop)).toBe(true);
    expect(terminals.some((node) => !node.hardStop)).toBe(true);
  });

  it("parses cross-file imports and resolves alias/title jumps", () => {
    const file = parse(TORTURE);
    expect(file.imports[0]).toMatchObject({
      alias: "shared_endings",
      path: "res://Resources/Dialogue Scripts/Shared_Endings.dialogue",
    });
    const portal = collect(file).find(
      (node): node is PortalJumpNode =>
        node.kind === "portal_jump" && node.targetRaw === "shared_endings/start"
    );
    expect(portal?.targetFile).toBe("shared_endings");
    expect(portal?.targetTitle).toBe("start");

    const project = makeProject([
      {
        repoPath: "Resources/Dialogue Scripts/A.dialogue",
        content:
          'import "res://Resources/Dialogue Scripts/Shared_Endings.dialogue" as shared_endings\n\n~ a\n\t=> shared_endings/start\n',
      },
      {
        repoPath: "Resources/Dialogue Scripts/Shared_Endings.dialogue",
        content: "~ start\n\t=> END\n",
      },
    ]);
    const source = project.files["project-file-0"]!;
    const resolved = resolveJumpTarget(project, source, "shared_endings/start");
    expect(resolved?.title).toBe("start");
    expect(resolved?.fileId).toBe("project-file-1");
  });

  it("converges both branches onto a single downstream UID", () => {
    const file = parse(
      "~ converge\n\tif x:\n\t\tJas: left\n\telse:\n\t\tJas: right\n\tJas: after\n"
    );
    const afterUid = firstDialogue(file, (node) => node.text === "after").uid;
    const branchEdges = file.edges.filter(
      (edge) =>
        edge.kind === "condition_true" || edge.kind === "condition_else"
    );
    expect(branchEdges).toHaveLength(2);
    expect(new Set(branchEdges.map((edge) => edge.targetUid)).size).toBe(2);

    const sequentialFromBranches = file.edges.filter(
      (edge) => edge.kind === "sequential" && edge.targetUid === afterUid
    );
    expect(sequentialFromBranches.length).toBe(2);
  });

  it("preserves human comments and blank lines as trivia", () => {
    const file = parse(TORTURE);
    const trivia = collect(file).filter(
      (node) => node.kind === "comment_trivia"
    );
    expect(
      trivia.some(
        (node) =>
          node.kind === "comment_trivia" &&
          node.text.includes("preserved human comment")
      )
    ).toBe(true);
    expect(
      trivia.some(
        (node) => node.kind === "comment_trivia" && node.isBlankLine
      )
    ).toBe(true);
  });

  it("keeps exotic GDScript inside a RawBlockNode", () => {
    const raw = collect(parse(TORTURE)).find(
      (node): node is RawBlockNode => node.kind === "raw_block"
    );
    expect(raw?.reason).toBe("exotic_gdscript");
    expect(raw?.span.rawText).toContain("while state.running:");
    expect(raw?.span.rawText).toContain("state.tick()");
  });
});

describe("Emitter — deletion, escaping and import auto-injection", () => {
  it("splices deleted option ranges out of the output", () => {
    const file = parse(
      "~ del\n\t- Keep me\n\t\t=> END\n\t- Delete me\n\t\tJas: gone\n\t\t=> END\n"
    );
    const source = emitDialogueFile(file);
    const hub = collect(file).find(
      (node): node is ChoiceHubNode => node.kind === "choice_hub"
    );
    const doomed = hub!.options[1]!;
    const start = doomed.span.startLine;
    const end = doomed.span.endLine;
    doomed.span = markSpanDeleted(doomed.span);

    const emitted = emitDialogueFile(file);
    const expected = source
      .split("\n")
      .filter((_, index) => index < start || index > end)
      .join("\n");
    expect(emitted).toBe(expected);
    expect(emitted).not.toContain("Delete me");
  });

  it("escapes leading structural tokens typed into prose", () => {
    const file = parse("~ esc\n\tJas: hello\n");
    const node = firstDialogue(file, (entry) => entry.speaker === "Jas");
    node.text = "- oops # tag";
    node.span = markSpanDirty(node.span);
    const emitted = emitDialogueFile(file);
    expect(emitted).toContain("\tJas: \\- oops # tag");
  });

  it("auto-injects sanitized imports for exotic cross-file filenames", () => {
    const file = parse("~ start\n\tJas: hi\n");
    const section = file.sections[0]!;
    const synthetic: PortalJumpNode = {
      kind: "portal_jump",
      uid: "synthetic::jump::1",
      targetRaw:
        "WEEK 1 DIALOGUE/Gab's Old Diary (Week1).dialogue/start",
      targetFile: "WEEK 1 DIALOGUE/Gab's Old Diary (Week1).dialogue",
      targetTitle: "start",
      span: createSyntheticSpan(),
    };
    section.body.push(synthetic);

    const emitted = emitDialogueFile(file);
    expect(emitted).toContain(
      'import "res://WEEK 1 DIALOGUE/Gab\'s Old Diary (Week1).dialogue" as gab_s_old_diary_w1'
    );
    expect(emitted).toContain("=> gab_s_old_diary_w1/start");
  });
});

describe("CRLF fidelity", () => {
  it("preserves \\r\\n on round-trip and on a 1-line edit", () => {
    const source = [
      "~ crlf",
      "\tJas: first",
      "\tif x:",
      "\t\tJas: yes",
      "\telse:",
      "\t\tJas: no",
      "\t=> END",
      "",
    ].join("\r\n");
    const file = parse(source, "Crlf.dialogue");
    expect(file.lineEnding).toBe("CRLF");
    expect(emitDialogueFile(file)).toBe(source);

    const node = firstDialogue(file, (entry) => entry.text === "first");
    node.text = "first edited";
    node.span = markSpanDirty(node.span);
    const emitted = emitDialogueFile(file);
    expect(emitted).not.toMatch(/[^\r]\n/);
    expect(emitted).toContain("\tJas: first edited\r\n");
    expect(emitted.split("\r\n")).toHaveLength(source.split("\r\n").length);
  });
});

describe("T-CST-10 — linter emits DM001–DM005 and DM101–DM105", () => {
  it("classifies Tier 1 as errors and Tier 2 as warnings", () => {
    const longLine = `\tParent: ${"x".repeat(200)}`;
    const defects = [
      "~ chapter_start",
      "\tjas: Hello [#broken",
      "\t\t\tJas: too deep",
      "\t- ",
      "\telif gab > 1:",
      "\t\tJas: orphan",
      "\tdo missing_func()",
      longLine,
      "~ chapter_start",
      "\tParent: Hello [#portrait:happy]",
      "\t=> nowhere",
      "",
    ].join("\n");

    const project = makeProject([
      { repoPath: "Resources/Dialogue Scripts/Defects.dialogue", content: defects },
    ]);
    const schema = makeSchema({
      characters: [
        { speaker: "Jas", allowedExpressions: [] },
        { speaker: "Parent", allowedExpressions: ["neutral"] },
      ],
      apiContract: {
        singletons: ["StoryState"],
        functions: [
          {
            name: "gab",
            singleton: "StoryState",
            role: "numeric-delta",
            params: [],
          },
        ],
        variables: [],
        knownFlags: [],
        knownEvents: [],
        excludedMethods: ["reset"],
      },
    });

    const diagnostics = lintWorkspace(project, schema);
    const byCode = new Map<string, LintDiagnostic>();
    for (const diagnostic of diagnostics) {
      if (!byCode.has(diagnostic.code)) {
        byCode.set(diagnostic.code, diagnostic);
      }
    }

    for (const code of ["DM001", "DM002", "DM003", "DM004", "DM005"]) {
      const diagnostic = byCode.get(code);
      expect(diagnostic, `expected ${code}`).toBeDefined();
      expect(diagnostic!.severity).toBe("error");
    }
    for (const code of ["DM101", "DM102", "DM103", "DM104", "DM105"]) {
      const diagnostic = byCode.get(code);
      expect(diagnostic, `expected ${code}`).toBeDefined();
      expect(diagnostic!.severity).toBe("warning");
    }
  });

  it("does not report DM001 for a resolved cross-file jump", () => {
    const project = makeProject([
      {
        repoPath: "Resources/Dialogue Scripts/A.dialogue",
        content:
          'import "res://Resources/Dialogue Scripts/B.dialogue" as alias_b\n\n~ start\n\t=> alias_b/start\n',
      },
      {
        repoPath: "Resources/Dialogue Scripts/B.dialogue",
        content: "~ start\n\t=> END\n",
      },
    ]);
    const diagnostics = lintWorkspace(project, makeSchema());
    expect(diagnostics.filter((entry) => entry.code === "DM001")).toHaveLength(
      0
    );
  });
});

describe("VisualizerN bridge & driver registration", () => {
  it("imports, re-exports and applies visualizer_n_schema.json", () => {
    const json = JSON.stringify({
      version: "2.0.0",
      actors: [{ id: "Jas", allowedExpressions: ["neutral", "happy"] }],
      variables: [{ name: "gab", defaultValue: 0 }],
      flags: ["met_jas"],
    });
    const schema = parseVisualizerNSchema(json);
    expect(schema.schemaVersion).toBe("2.0.0");
    expect(schema.characters[0]?.name).toBe("Jas");
    expect(schema.characters[0]?.expressions).toEqual(["neutral", "happy"]);
    expect(schema.stats[0]?.name).toBe("gab");
    expect(schema.flags).toEqual(["met_jas"]);

    const roundTripped = parseVisualizerNSchema(exportVisualizerNSchema(schema));
    expect(roundTripped).toEqual(schema);

    const projectSchema = applyVisualizerNSchema(makeSchema(), schema);
    expect(projectSchema.characters[0]?.speaker).toBe("Jas");
    expect(projectSchema.characters[0]?.allowedExpressions).toEqual([
      "neutral",
      "happy",
    ]);
  });

  it("registers the godot-nathan-hoad-dm dialect", () => {
    const registry = new DriverRegistry();
    registerGodotNathanHoadDialect(registry, true);
    expect(registry.getActiveDialect().id).toBe(GODOT_NATHAN_HOAD_DIALECT_ID);
    expect(
      registry.detectDialect(["Resources/Dialogue Scripts/Intro.dialogue"])?.id
    ).toBe(GODOT_NATHAN_HOAD_DIALECT_ID);
  });
});

describe("Indented section headers, tags, and new-script baseline", () => {
  it("preserves tab-indented ~ start, attaches same-indent beats, extracts Speaker [#Tag], and round-trips CRLF byte-for-byte", () => {
    const raw = [
      "\t~ start",
      "\tParent: Good morning.",
      "\tGabriel [#Smirk]: Ready.",
      "\t- Clarify",
      "\t\t# [mistake]",
      "\t\tParent: Try again.",
      "\t\t=> after_section_1",
      "\t~ after_section_1",
      "\tParent: Back inside.",
      "\t=> END",
      "",
    ].join("\r\n");

    const file = parse(raw, "Gab's DVD (Week2).dialogue", "WEEK 2 DIALOGUE");
    expect(file.preamble).toHaveLength(0);
    expect(file.sections).toHaveLength(2);

    const start = file.sections[0]!;
    expect(start.title).toBe("start");
    expect(start.body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "dialogue_line",
      "choice_hub",
    ]);

    const gabLine = start.body[1] as DialogueLineNode;
    expect(gabLine.speaker).toBe("Gabriel");
    expect(gabLine.text).toBe("Ready.");
    expect(gabLine.tags).toContainEqual({ key: "Smirk", value: "", raw: "[#Smirk]" });

    const hub = start.body[2] as ChoiceHubNode;
    expect(hub.options).toHaveLength(1);
    expect(hub.options[0]!.body.map((b) => b.kind)).toEqual([
      "comment_trivia",
      "dialogue_line",
      "portal_jump",
    ]);

    const afterSec = file.sections[1]!;
    expect(afterSec.title).toBe("after_section_1");
    expect(afterSec.body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "end_terminal",
    ]);

    const emitted = emitDialogueFile(file);
    expect(createHash("sha256").update(emitted).digest("hex")).toBe(
      createHash("sha256").update(raw).digest("hex")
    );
  });

  it("keeps ~ start on line 1 when edited and computes +3 -0 diff when baselineText is empty", () => {
    const raw = "~ start\nNarrator: New scene.\n=> END\n";
    const file = parseDialogueFile({
      fileId: "new-script-1",
      folderId: "__default__",
      folderSlug: "",
      fileName: "NewScript_9.dialogue",
      repoPath: "Resources/Dialogue Scripts/NewScript_9.dialogue",
      baseBlobSha: null,
      rawText: raw,
      baselineText: "",
    });

    expect(file.baselineText).toBe("");
    expect(file.preamble).toHaveLength(0);
    expect(file.sections).toHaveLength(1);
    expect(file.sections[0]!.title).toBe("start");
    expect(file.sections[0]!.body.map((b) => b.kind)).toEqual([
      "dialogue_line",
      "end_terminal",
    ]);

    const emittedUntouched = emitDialogueFile(file);
    expect(emittedUntouched.split("\n")[0]).toBe("~ start");
    expect(emittedUntouched.split("\n")[1]).toBe("Narrator: New scene.");
    const diff = computeDialogueFileDiff(
      file.repoPath,
      file.baselineText ?? "",
      emittedUntouched
    );
    expect(diff.status).toBe("added");
    expect(diff.additions).toBe(3);
    expect(diff.deletions).toBe(0);

    // Editing a beat inside ~ start keeps the header on line 1 BEFORE body beats.
    const firstBeat = file.sections[0]!.body[0] as DialogueLineNode;
    const editedLine: DialogueLineNode = {
      ...firstBeat,
      text: "Updated opening line.",
      span: markSpanDirty(firstBeat.span),
    };
    const editedFile: ScriptFileAST = {
      ...file,
      sections: [
        { ...file.sections[0]!, body: [editedLine, file.sections[0]!.body[1]!] },
      ],
    };
    const emittedEdited = emitDialogueFile(editedFile);
    const editedLines = emittedEdited.trimEnd().split("\n");
    expect(editedLines[0]).toBe("~ start");
    expect(editedLines[1]).toContain("Updated opening line.");
    expect(editedLines[2]).toContain("=> END");
  });
});
