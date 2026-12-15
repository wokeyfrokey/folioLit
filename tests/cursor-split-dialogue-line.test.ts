import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { splitDialogueLineAtCursor } from "@core/beat-mutations";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import { DriverRegistry } from "@core/registry/driver-registry";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";

const registry = new DriverRegistry();
registerGodotNathanHoadDialect(registry, true);

function parse(raw: string, fileName = "CursorSplit.dialogue"): ScriptFileAST {
  return parseDialogueFile({
    fileId: "file-cursor-split",
    folderId: "__default__",
    folderSlug: "",
    fileName,
    repoPath: `Resources/Dialogue Scripts/${fileName}`,
    baseBlobSha: null,
    rawText: raw,
  });
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** First dialogue_line beat of `file` whose text starts with `prefix`. */
function dialogueBeatWithText(
  file: ScriptFileAST,
  prefix: string
): BeatNode & { kind: "dialogue_line" } {
  const stack = [...file.preamble, ...file.sections.flatMap((s) => s.body)];
  while (stack.length > 0) {
    const node = stack.shift()!;
    if (node.kind === "dialogue_line" && node.text.startsWith(prefix)) {
      return node;
    }
    if (node.kind === "choice_hub") {
      for (const opt of node.options) stack.push(...opt.body);
    } else if (node.kind === "condition") {
      for (const br of node.branches) stack.push(...br.body);
    }
  }
  throw new Error(`no dialogue_line beat starting with ${prefix}`);
}

/** First dialogue_line beat of a file, in document order (nested included). */
function firstDialogueBeat(file: ScriptFileAST): BeatNode & {
  kind: "dialogue_line";
} {
  const stack = [...file.preamble, ...file.sections.flatMap((s) => s.body)];
  while (stack.length > 0) {
    const node = stack.shift()!;
    if (node.kind === "dialogue_line") {
      return node;
    }
    if (node.kind === "choice_hub") {
      for (const opt of node.options) stack.push(...opt.body);
    } else if (node.kind === "condition") {
      for (const br of node.branches) stack.push(...br.body);
    }
  }
  throw new Error("no dialogue_line beat found");
}

describe("Cursor-split dialogue line (core CST)", () => {
  it("splits mid-word keeping speaker and tags on both halves", () => {
    const raw = ["~ start", "\tDad [#Smirk]: Hello going to grocery", "\t=> END", ""].join(
      "\n"
    );
    const file = parse(raw);
    const beat = firstDialogueBeat(file);
    expect(beat.text).toBe("Hello going to grocery");

    const res = splitDialogueLineAtCursor(file, beat.uid, 8);
    expect(res.split).toBe(true);
    expect(res.newBeatUid).toBeTruthy();

    const after = res.file;
    const newBeat = firstDialogueBeat(after);
    // The original beat (same uid) keeps the first half...
    expect(newBeat.uid).toBe(beat.uid);
    expect(newBeat.text).toBe("Hello go");
    expect(newBeat.speaker).toBe("Dad");
    expect(newBeat.tags.map((t) => t.raw)).toEqual(beat.tags.map((t) => t.raw));
    expect(newBeat.span.dirty).toBe(true);

    // ...and the fresh sibling follows it in the SAME parent body.
    const section = after.sections[0]!;
    const idx = section.body.findIndex((b) => b.uid === beat.uid);
    const second = section.body[idx + 1];
    expect(second?.kind).toBe("dialogue_line");
    if (second?.kind !== "dialogue_line") throw new Error("expected dialogue");
    expect(second.uid).toBe(res.newBeatUid);
    expect(second.text).toBe("ing to grocery");
    expect(second.speaker).toBe("Dad");
    expect(second.tags.map((t) => t.raw)).toEqual(["[#Smirk]"]);

    // Both halves emit with the same speaker and tag. The lossless emitter
    // re-writes dirty lines as `Speaker: text [#Tag]` (tags move after the
    // prose when the original raw span is replaced).
    const emitted = emitDialogueFile(after);
    expect(emitted).toContain("\tDad: Hello go [#Smirk]\n");
    expect(emitted).toContain("\tDad: ing to grocery [#Smirk]\n");
    // The trailing `=> END` beat was never touched: same object, still clean.
    const endBefore = file.sections[0]!.body[1]!;
    const endAfter = after.sections[0]!.body[2]!;
    expect(endAfter).toBe(endBefore);
    expect(endAfter.span.dirty).toBe(false);
  });

  it("strips the leading space on a word-boundary split (Hello |world)", () => {
    const raw = ["~ start", "\tDad: Hello world", "\t=> END", ""].join("\n");
    const file = parse(raw);
    const beat = firstDialogueBeat(file);
    // Cursor BEFORE the space: "Hello |world".
    const res = splitDialogueLineAtCursor(file, beat.uid, 5);
    expect(res.split).toBe(true);
    const section = res.file.sections[0]!;
    const first = section.body.find((b) => b.uid === beat.uid)!;
    if (first.kind !== "dialogue_line") throw new Error("expected dialogue");
    expect(first.text).toBe("Hello");
    const second = section.body.find((b) => b.uid === res.newBeatUid)!;
    if (second.kind !== "dialogue_line") throw new Error("expected dialogue");
    expect(second.text).toBe("world"); // no leading space
  });

  it("trims trailing whitespace off the first half (Hello go| ing…)", () => {
    const raw = ["~ start", "\tDad: Hello go ing", "\t=> END", ""].join("\n");
    const file = parse(raw);
    const beat = firstDialogueBeat(file);
    const res = splitDialogueLineAtCursor(file, beat.uid, 9); // "Hello go |ing"
    expect(res.split).toBe(true);
    const first = res.file.sections[0]!.body.find((b) => b.uid === beat.uid)!;
    if (first.kind !== "dialogue_line") throw new Error("expected dialogue");
    expect(first.text).toBe("Hello go");
  });

  it("edge offsets (0 / length / out of range) are safe no-ops (dirty: false)", () => {
    const raw = ["~ start", "\tDad: Hello world", "\t=> END", ""].join("\n");
    const file = parse(raw);
    const beat = firstDialogueBeat(file);
    const cases = [0, beat.text.length, -3, beat.text.length + 10];
    for (const offset of cases) {
      const res = splitDialogueLineAtCursor(file, beat.uid, offset);
      expect(res.split).toBe(false);
      expect(res.file).toBe(file);
      expect(res.newBeatUid).toBeNull();
    }
    expect(file.dirty).toBe(false);
    expect(sha256(emitDialogueFile(file))).toBe(sha256(raw));
  });

  it("unknown beat uid never mutates the file", () => {
    const raw = ["~ start", "\tDad: Hello world", "\t=> END", ""].join("\n");
    const file = parse(raw);
    const res = splitDialogueLineAtCursor(file, "does-not-exist", 5);
    expect(res.split).toBe(false);
    expect(res.file).toBe(file);
  });

  it("splits inside a nested Choice option, preserving indentation + siblings", () => {
    const raw = [
      "~ start",
      "\tParent: Welcome back.",
      "\t- Yes, we spoke briefly.",
      "\t\tJas: Good, you came back.",
      "\t- Not yet.",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const target = dialogueBeatWithText(file, "Good, you");
    expect(target.text).toBe("Good, you came back.");

    const res = splitDialogueLineAtCursor(file, target.uid, 10);
    expect(res.split).toBe(true);
    const after = res.file;

    // Find the option body again: both halves must live INSIDE option 0.
    const hub = after.sections
      .flatMap((s) => [...s.body])
      .find((b) => b.kind === "choice_hub");
    if (hub?.kind !== "choice_hub") throw new Error("expected choice hub");
    const optionBody = hub.options[0]!.body;
    const first = optionBody.find((b) => b.uid === target.uid);
    const second = optionBody.find((b) => b.uid === res.newBeatUid);
    expect(first?.kind).toBe("dialogue_line");
    expect(second?.kind).toBe("dialogue_line");
    if (first?.kind !== "dialogue_line" || second?.kind !== "dialogue_line")
      throw new Error("expected dialogue halves");
    expect(first.text).toBe("Good, you");
    expect(second.text).toBe("came back.");
    expect(second.speaker).toBe("Jas");

    // Untouched beats keep their exact objects (dirty: false, byte-identical).
    const hubBefore = file.sections
      .flatMap((s) => [...s.body])
      .find((b) => b.kind === "choice_hub");
    if (hubBefore?.kind !== "choice_hub") throw new Error("expected choice hub");
    expect(hubBefore.options[1]).toBe(hub.options[1]); // "- Not yet." branch stable
    const emitted = emitDialogueFile(after);
    // Deeper indent than the option line itself:
    expect(emitted).toContain("\t\tJas: Good, you\n");
    expect(emitted).toContain("\t\tJas: came back.\n");
    expect(emitted.indexOf("came back")).toBeGreaterThan(emitted.indexOf("Good, you"));
  });

  it("splits inside a Condition branch body", () => {
    const raw = [
      "~ start",
      "\tif StoryState.gab_tokens >= 1",
      "\t\tJas [#Smirk]: Good, you brought tokens.",
      "\telse",
      "\t\tJas: You're empty-handed?",
      "\t=> END",
      "",
    ].join("\n");
    const file = parse(raw);
    const target = firstDialogueBeat(file);
    const res = splitDialogueLineAtCursor(file, target.uid, 5);
    expect(res.split).toBe(true);
    const after = res.file;
    const cond = after.sections
      .flatMap((s) => [...s.body])
      .find((b) => b.kind === "condition");
    if (cond?.kind !== "condition") throw new Error("expected condition");
    const branchBody = cond.branches[0]!.body;
    const uids = branchBody.map((b) => b.uid);
    expect(uids).toContain(target.uid);
    expect(uids).toContain(res.newBeatUid);
    expect(uids.indexOf(res.newBeatUid!)).toBe(uids.indexOf(target.uid) + 1);
    // The `else` branch beats are untouched (same objects).
    const condBefore = file.sections
      .flatMap((s) => [...s.body])
      .find((b) => b.kind === "condition");
    if (condBefore?.kind !== "condition") throw new Error("expected condition");
    expect(cond.branches[1]).toBe(condBefore.branches[1]);
  });

  it("deletes a highlighted range before splitting (start..end selection)", () => {
    const raw = ["~ start", "\tDad: Hello big world", "\t=> END", ""].join("\n");
    const file = parse(raw);
    const beat = firstDialogueBeat(file);
    // Select "big " (6..10) then split at the caret (6): -> "Hello" + "world"
    const res = splitDialogueLineAtCursor(file, beat.uid, 6, 10);
    expect(res.split).toBe(true);
    const section = res.file.sections[0]!;
    const first = section.body.find((b) => b.uid === beat.uid)!;
    const second = section.body.find((b) => b.uid === res.newBeatUid)!;
    if (first.kind !== "dialogue_line" || second.kind !== "dialogue_line")
      throw new Error("expected dialogue");
    expect(first.text).toBe("Hello");
    expect(second.text).toBe("world");
  });

  it("leaves the input file byte-identical (pure: one atomic undo restores it)", () => {
    const raw = ["~ start", "\tDad: Hello world", "\t=> END", ""].join("\n");
    const file = parse(raw);
    const before = sha256(emitDialogueFile(file));
    splitDialogueLineAtCursor(file, firstDialogueBeat(file).uid, 5);
    expect(sha256(emitDialogueFile(file))).toBe(before);
    expect(file.dirty).toBe(false);
  });
});
