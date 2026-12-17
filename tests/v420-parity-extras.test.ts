/**
 * Coverage for the two behaviours that complete Nathan Hoad DM v4.2.0 parity
 * in this pass and that were NOT exercised before:
 *
 *  1. `emit <signal>(...)` is recognised as a function-call statement between
 *     dialogue lines (alongside `do`/`call`/`set`/`wait`/`speed`) and survives a
 *     byte-identical round-trip.
 *  2. The DM103 implicit-fall-through quick-fix (`appendEndToSection`) appends a
 *     single `=> END` to the offending section and is idempotent, backing the
 *     1-click "Add `=> END`" affordance in the diff workspace.
 */
import { describe, expect, it } from "vitest";
import type { FunctionCallNode, ScriptFileAST } from "@core/ast/narrative-ast";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import { appendEndToSection } from "@studio/whiteboard/beat-mutations";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;

function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_extras_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Extras${sequence}.dialogue`,
    repoPath: `dialogue/Extras${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

describe("v4.2.0 — interleaved `emit` function statements", () => {
  it("parses an `emit` line between dialogue lines as a function call", () => {
    const src = [
      "~ start",
      "\tdad: line one",
      "\temit dialogue_ended({ \"by\": \"dad\" })",
      "\tdad: line two",
      "\t=> END",
      "",
    ].join("\n");
    const ast = parse(src);
    const body = ast.sections[0]!.body;

    const fn = body.find((b) => b.kind === "function_call") as
      | FunctionCallNode
      | undefined;
    expect(fn).toBeDefined();
    expect(fn!.callee).toBe("dialogue_ended");
    expect(fn!.rawExpression).toMatch(/^emit\b/);

    // Surrounding lines stay independent beats (never folded into the call).
    const lines = body.filter((b) => b.kind === "dialogue_line");
    expect(lines).toHaveLength(2);
  });

  it("round-trips a file using `emit` byte-for-byte", () => {
    const src = [
      "~ start",
      "\tdad: hello",
      "\temit line_shown(dad)",
      "\tset mood = \"warm\"",
      "\tdad: bye",
      "\t=> END",
      "",
    ].join("\n");
    expect(emitDialogueFile(parse(src))).toBe(src);
  });
});

describe("v4.2.0 — DM103 1-click `Add => END` quick-fix", () => {
  it("appends a single `=> END` to a section that would fall through", () => {
    const src = ["~ start", "\tdad: hello", ""].join("\n");
    const ast = parse(src);
    const section = ast.sections[0]!;
    const last = section.body[section.body.length - 1]!;
    // Precondition: the body ends on a dialogue line, not a jump/terminal.
    expect(last.kind).toBe("dialogue_line");

    const fixed = appendEndToSection(ast, section.uid);
    expect(fixed.dirty).toBe(true);

    const emitted = emitDialogueFile(fixed);
    expect(emitted.trimEnd().endsWith("=> END")).toBe(true);
    expect(emitted.split("\n").filter((l) => l.trim() === "=> END")).toHaveLength(1);
  });

  it("is idempotent — a second click never stacks another `=> END`", () => {
    const src = ["~ start", "\tdad: hello", ""].join("\n");
    const ast = parse(src);
    const section = ast.sections[0]!;
    const once = appendEndToSection(ast, section.uid);
    const twice = appendEndToSection(once, section.uid);
    expect(twice).toBe(once);
    expect(emitDialogueFile(twice).split("\n").filter((l) => l.trim() === "=> END")).toHaveLength(1);
  });

  it("leaves a section that already ends in a jump untouched", () => {
    const src = ["~ start", "\tdad: hello", "\t=> other", "~ other", "\tn: ok", "\t=> END", ""].join("\n");
    const ast = parse(src);
    const start = ast.sections.find((s) => s.title === "start")!;
    expect(appendEndToSection(ast, start.uid)).toBe(ast);
  });
});
