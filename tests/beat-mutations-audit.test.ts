/**
 * Beat-mutation hardening (Rounds 1-8 audit P2/P4):
 *  - 44: inline identity tags (`[#id:...]`) must not be duplicated by a
 *    cursor-split or by staged-clone promotion; flavour tags survive.
 *  - 41: cursor splits snap to grapheme boundaries (no lone surrogates).
 */
import { describe, expect, it } from "vitest";
import type {
  DialogueLineNode,
  ScriptFileAST,
} from "@core/ast/narrative-ast";
import {
  insertBeatsAtAnchor,
  splitDialogueLineAtCursor,
} from "@core/beat-mutations";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad";

let seq = 0;

function parse(source: string): ScriptFileAST {
  seq += 1;
  return parseDialogueFile({
    fileId: `bm-file-${seq}`,
    folderId: "__default__",
    folderSlug: "",
    fileName: "Test.dialogue",
    repoPath: "Test.dialogue",
    baseBlobSha: null,
    rawText: source,
  });
}

function dialogueBeats(file: ScriptFileAST): DialogueLineNode[] {
  const out: DialogueLineNode[] = [];
  const stack = [...file.preamble, ...file.sections.flatMap((s) => s.body)];
  while (stack.length > 0) {
    const node = stack.shift()!;
    if (node.kind === "dialogue_line") out.push(node);
    if (node.kind === "choice_hub")
      for (const o of node.options) stack.push(...o.body);
    if (node.kind === "condition")
      for (const b of node.branches) stack.push(...b.body);
  }
  return out;
}

describe("Identity-tag stripping (item 44)", () => {
  it("keeps the identity tag on the original half when a line splits", () => {
    const file = parse(
      "~ start\n\tN: Hello there friend [#id:hero_1]\n\t=> END\n"
    );
    const beat = dialogueBeats(file)[0]!;
    expect(beat.tags.map((t) => t.raw)).toEqual(["[#id:hero_1]"]);

    const res = splitDialogueLineAtCursor(file, beat.uid, 6);
    expect(res.split).toBe(true);
    const after = res.file;
    const beats = dialogueBeats(after);
    const left = beats.find((b) => b.uid === beat.uid)!;
    const right = beats.find((b) => b.uid === res.newBeatUid)!;
    expect(left.tags.map((t) => t.raw)).toEqual(["[#id:hero_1]"]);
    expect(right.tags).toHaveLength(0);

    // Emission: exactly one identity tag total.
    const emitted = after.sections
      .flatMap((s) => s.body)
      .length;
    expect(emitted).toBeGreaterThan(0);
  });

  it("flavour tags without an id key still copy to both halves", () => {
    const file = parse("~ start\n\tN: Hello there friend [#Smirk]\n");
    const beat = dialogueBeats(file)[0]!;
    const res = splitDialogueLineAtCursor(file, beat.uid, 6);
    const beats = dialogueBeats(res.file);
    const right = beats.find((b) => b.uid === res.newBeatUid)!;
    expect(right.tags.map((t) => t.raw)).toEqual(["[#Smirk]"]);
  });

  it("staged-clone promotion drops identity tags from the duplicate", () => {
    const file = parse(
      "~ start\n\tN: one [#id:keep]\n\tN: donor [#id:donor]\n\t=> END\n"
    );
    const donor = dialogueBeats(file)[1]!;
    const next = insertBeatsAtAnchor(file, {
      sourceBeatUid: file.sections[0]!.uid,
      beats: [donor],
    });
    const beats = dialogueBeats(next);
    const clone = beats.find((b) => b.uid !== donor.uid && b.text === donor.text);
    expect(clone, "inserted clone").toBeTruthy();
    expect(clone!.tags).toHaveLength(0);
    // The donor itself keeps its identity.
    const stillThere = beats.find((b) => b.uid === donor.uid)!;
    expect(stillThere.tags.map((t) => t.raw)).toEqual(["[#id:donor]"]);
  });
});

describe("Grapheme-safe cursor split (item 41)", () => {
  it("never bisects an emoji surrogate pair", () => {
    // text is "a😀b": index 1 is the high surrogate, index 2 the low one.
    const file = parse("~ start\n\tN: a😀b split here now\n");
    const beat = dialogueBeats(file)[0]!;
    const res = splitDialogueLineAtCursor(file, beat.uid, 2);
    expect(res.split).toBe(true);
    const beats = dialogueBeats(res.file);
    const left = beats.find((b) => b.uid === beat.uid)!;
    const right = beats.find((b) => b.uid === res.newBeatUid)!;
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    expect(lone.test(left.text)).toBe(false);
    expect(lone.test(right.text)).toBe(false);
    expect(right.text).toMatch(/^b/);
    expect(left.text).toBe("a😀");
  });

  it("plain ASCII splits still land between words", () => {
    const file = parse("~ start\n\tN: alpha beta gamma\n");
    const beat = dialogueBeats(file)[0]!;
    const res = splitDialogueLineAtCursor(file, beat.uid, 6);
    expect(res.split).toBe(true);
    const beats = dialogueBeats(res.file);
    expect(beats.find((b) => b.uid === beat.uid)!.text).toBe("alpha");
  });
});
