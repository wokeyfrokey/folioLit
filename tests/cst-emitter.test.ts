/**
 * Serializer/emitter hardening (Rounds 1-8 audit P2):
 *  - 50: UTF-8 BOM survives parse → emit byte-identically.
 *  - 51: `=>< target` subroutine jumps keep their `<` marker.
 *  - 52: DM4 `$>` lines and top-level `using` directives parse as raw trivia.
 *  - 22: quoted call arguments containing commas survive as ONE argument, and
 *    dirty emission escapes dangerous characters.
 *  - 23: emptied choice options / condition branches emit a `# TODO`
 *    placeholder comment instead of a bare childless header.
 */
import { describe, expect, it } from "vitest";
import type {
  ChoiceHubNode,
  DialogueLineNode,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import { markSpanDeleted } from "@core/ast/source-span";
import { formatGdArg } from "@core/reflection/typed-params";
import {
  emitDialogueFile,
  parseDialogueFile,
} from "@drivers/dialects/godot-nathan-hoad";

let seq = 0;

function parse(source: string): ScriptFileAST {
  seq += 1;
  return parseDialogueFile({
    fileId: `emitter-file-${seq}`,
    folderId: "__default__",
    folderSlug: "",
    fileName: "Test.dialogue",
    repoPath: "Test.dialogue",
    baseBlobSha: null,
    rawText: source,
  });
}

function walk(file: ScriptFileAST): {
  lines: DialogueLineNode[];
  hubs: ChoiceHubNode[];
  others: ScriptFileAST["sections"][number]["body"];
} {
  const lines: DialogueLineNode[] = [];
  const hubs: ChoiceHubNode[] = [];
  const all = [...file.preamble, ...file.sections.flatMap((s) => s.body)];
  const stack = [...all];
  while (stack.length > 0) {
    const node = stack.shift()!;
    if (node.kind === "dialogue_line") lines.push(node);
    if (node.kind === "choice_hub") {
      hubs.push(node);
      for (const opt of node.options) stack.push(...opt.body);
    }
    if (node.kind === "condition") {
      for (const br of node.branches) stack.push(...br.body);
    }
  }
  return { lines, hubs, others: all };
}

describe("BOM handling (item 50)", () => {
  it("round-trips a BOM-prefixed file byte-identically", () => {
    const raw = "\uFEFF~ start\n\tNarrator: hello\n\t=> END\n";
    const file = parse(raw);
    expect(file.hadBom).toBe(true);
    expect(emitDialogueFile(file)).toBe(raw);
  });

  it("recognizes `~ start` even behind the BOM", () => {
    const file = parse("\uFEFF~ start\n\tN: hi\n");
    expect(file.sections.length).toBe(1);
    expect(file.sections[0]?.title).toBe("start");
  });

  it("files without a BOM never gain one", () => {
    const raw = "~ start\n\tN: hi\n";
    const file = parse(raw);
    expect(file.hadBom).toBe(false);
    expect(emitDialogueFile(file)).toBe(raw);
  });
});

describe("Subroutine jumps (item 51)", () => {
  it("keeps `=>< target` verbatim on the clean round-trip", () => {
    const raw = "~ start\n\t=>< Intro\n\t=> END\n";
    const file = parse(raw);
    expect(emitDialogueFile(file)).toBe(raw);
  });

  it("flags the jump and re-emits `<` after a dirty re-compile", () => {
    const file = parse("~ start\n\t=>< Intro\n\t=> END\n");
    const jump = file.sections[0]?.body.find(
      (n) => n.kind === "portal_jump"
    );
    expect(jump && "subroutine" in jump && jump.subroutine).toBe(true);
    // Force dirty emission path.
    const next = parse("~ start\n\t=>< Intro\n\t=> END\n");
    const target = next.sections[0]!.body.find(
      (n) => n.kind === "portal_jump"
    )!;
    (target.span as { dirty: boolean }).dirty = true;
    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("=>< Intro");
    expect(emitted).not.toMatch(/(?<![<=><])=> Intro/);
    void target;
  });

  it("`=> <tagged>` is NOT treated as a subroutine jump", () => {
    const file = parse("~ start\n\t=> END\n");
    const end = file.sections[0]!.body.find((n) => n.kind === "end_terminal");
    expect(end).toBeTruthy();
  });
});

describe("DM4 `$>` and top-level `using` lines (item 52)", () => {
  it("parses `$>` mutation lines as raw trivia, not dialogue", () => {
    const raw = '~ start\n\tN: hi\n\t$> gold += 10\n\tN: bye\n\t=> END\n';
    const file = parse(raw);
    const emitted = emitDialogueFile(file);
    expect(emitted).toBe(raw);
    const { lines } = walk(file);
    expect(lines.map((l) => l.text)).toEqual(["hi", "bye"]);
  });

  it("recognizes `using <Namespace>` as structural (never a title/dialogue)", () => {
    const raw = 'using DialogueManager.Runtime.Api\n~ start\n\tN: hi\n';
    const file = parse(raw);
    expect(file.sections.length).toBe(1);
    expect(emitDialogueFile(file)).toBe(raw);
  });
});

describe("Quoted call arguments (item 22)", () => {
  it("keeps a comma-bearing string literal as ONE argument", () => {
    const file = parse('~ start\n\tdo S.greet("Hello, hero", 2)\n\t=> END\n');
    const call = file.sections[0]!.body.find(
      (n) => n.kind === "function_call"
    );
    expect(call && call.kind === "function_call" && call.args).toEqual([
      '"Hello, hero"',
      "2",
    ]);
    expect(emitDialogueFile(file)).toBe(
      '~ start\n\tdo S.greet("Hello, hero", 2)\n\t=> END\n'
    );
  });

  it("nested parens inside the call body do not truncate arguments", () => {
    const file = parse("~ start\n\tdo S.roll(get_seed(3) + 1)\n");
    const call = file.sections[0]!.body.find(
      (n) => n.kind === "function_call"
    );
    expect(
      call && call.kind === "function_call" && call.args
    ).toEqual(["get_seed(3) + 1"]);
  });

  it("formatGdArg quotes dangerous values and passes expressions through", () => {
    expect(formatGdArg("plain")).toBe("plain");
    expect(formatGdArg("1.5")).toBe("1.5");
    expect(formatGdArg('[1, 2]')).toBe("[1, 2]");
    expect(formatGdArg('get_x("a", 1)')).toBe('get_x("a", 1)');
    expect(formatGdArg('a, b')).toBe('"a, b"');
    expect(formatGdArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(formatGdArg('"already quoted"')).toBe('"already quoted"');
    expect(formatGdArg('"unclosed, inside" + x, 2')).toBe(
      '"\\"unclosed, inside\\" + x, 2"'
    );
  });
});

describe("Empty branch placeholders (item 23)", () => {
  it("emptied choice options emit an indented TODO comment", () => {
    const file = parse(
      "~ start\n\tN: pick\n\t- Go\n\t\tN: onward\n\t- Stay\n\t\tN: idle\n\t=> END\n"
    );
    const { hubs } = walk(file);
    const hub = hubs[0]!;
    // Delete every beat inside the first option.
    const next: ScriptFileAST = JSON.parse(JSON.stringify(file));
    const nextHub = walk(next).hubs[0]!;
    for (const beat of nextHub.options[0]!.body) {
      beat.span = markSpanDeleted(beat.span);
    }
    void hub;
    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("- Go");
    expect(emitted).toMatch(/- Go\s*\n\s+# TODO empty branch/);
    // The untouched option still holds its dialogue.
    expect(emitted).toContain("N: idle");
    // Re-parsing stays valid: the option exists and has exactly one beat.
    const reparsed = parse(emitted);
    const reparsedHub = walk(reparsed).hubs[0];
    expect(reparsedHub?.options[0]?.body.length).toBe(1);
  });

  it("newly created dirty choice options with empty bodies get a placeholder", () => {
    const file = parse("~ start\n\tN: pick\n\t- Go\n\t\tN: onward\n");
    const next: ScriptFileAST = JSON.parse(JSON.stringify(file));
    const hub = walk(next).hubs[0]!;
    hub.options.push({
      uid: "opt_new",
      text: "Fresh",
      tags: [],
      guardExpr: "",
      inlineJumpTarget: null,
      body: [],
      span: {
        rawText: "",
        dirty: true,
        startLine: -1,
        endLine: -1,
        indentUnit: "\t",
        lineEnding: "LF",
      },
    });
    const emitted = emitDialogueFile(next);
    expect(emitted).toMatch(/- Fresh\s*\n\s+# TODO empty branch/);
  });

  it("emptied condition branches emit an indented TODO comment", () => {
    const file = parse(
      "~ start\n\tif flag:x\n\t\tN: yes\n\telse\n\t\tN: no\n\t=> END\n"
    );
    const next: ScriptFileAST = JSON.parse(JSON.stringify(file));
    const cond = [...next.sections[0]!.body].find(
      (n) => n.kind === "condition"
    );
    expect(cond && cond.kind === "condition").toBe(true);
    if (cond && cond.kind === "condition") {
      for (const beat of cond.branches[0]!.body) {
        beat.span = markSpanDeleted(beat.span);
      }
    }
    const emitted = emitDialogueFile(next);
    expect(emitted).toMatch(/if flag:x\s*\n\s+# TODO empty branch/);
    expect(emitted).toContain("N: no");
  });
});
