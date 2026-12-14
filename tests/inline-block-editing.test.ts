import { describe, expect, it } from "vitest";
import {
  emitDialogueFile,
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import {
  addBeatTag,
  editChoiceOptionText,
  editCommentText,
  editDialogueBeat,
  editPortalTarget,
  findBeatInFile,
  removeBeatTag,
  setBeatExpression,
} from "@studio/whiteboard/beat-mutations";
import { buildTableOfContents } from "@studio/whiteboard/canvas-graph";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;

function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_inline_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Week${sequence}.dialogue`,
    repoPath: `dialogue/Week${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

/** Every beat in the file, including nested option/branch bodies. */
function allBeats(file: ScriptFileAST): BeatNode[] {
  const out: BeatNode[] = [];
  const walk = (nodes: readonly BeatNode[]): void => {
    for (const node of nodes) {
      out.push(node);
      if (node.kind === "choice_hub") {
        for (const option of node.options) walk(option.body);
      } else if (node.kind === "condition") {
        for (const branch of node.branches) walk(branch.body);
      }
    }
  };
  walk(file.preamble);
  for (const section of file.sections) walk(section.body);
  return out;
}

function firstBeat(file: ScriptFileAST, kind: BeatNode["kind"]): BeatNode {
  const beat = allBeats(file).find((node) => node.kind === kind);
  if (!beat) {
    throw new Error(`no ${kind} beat in fixture`);
  }
  return beat;
}

/** Lines of the emitted draft, keyed so a test can assert others are untouched. */
function lines(file: ScriptFileAST): string[] {
  return emitDialogueFile(file).split("\n");
}

const SOURCE = [
  "~ start",
  "\tNarrator: A quiet house.",
  "\tJas [#Smirk]: Where do we start?",
  "\t- Clarify",
  "\t\tMirae: Explain the machine.",
  "\t=> after_section_2",
  "",
  "~ after_section_2",
  "\t# writer note",
  "\tNarrator: Dust and static.",
  "\t=> END",
  "",
].join("\n");

describe("inline dialogue card editing", () => {
  it("rewrites prose while every other line stays byte-identical", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const next = editDialogueBeat(file, beat.uid, { text: "A colder house." });

    const before = lines(file);
    const after = lines(next);
    expect(after).toHaveLength(before.length);
    const changed = after.filter((line, i) => line !== before[i]);
    expect(changed).toEqual(["\tNarrator: A colder house."]);
    expect(emitDialogueFile(next)).toContain("Jas [#Smirk]: Where do we start?");
  });

  it("sets a speaker on prose-only narration", () => {
    const file = parse("~ start\n\tJust prose.\n\t=> END\n");
    const beat = firstBeat(file, "dialogue_line");
    expect(beat.kind).toBe("dialogue_line");

    const next = editDialogueBeat(file, beat.uid, { speaker: "Mirae" });
    expect(emitDialogueFile(next)).toContain("Mirae: Just prose.");
  });

  it("clears a speaker to turn a line into narration", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const next = editDialogueBeat(file, beat.uid, { speaker: "  " });
    expect(emitDialogueFile(next)).toContain("\tA quiet house.");
    expect(emitDialogueFile(next)).not.toContain("Narrator: A quiet house.");
  });

  it("replaces a derived `Name : prose` speaker without double-prefixing", () => {
    // `Jas [#Smirk]: hi` parses as narration whose prose carries the name; the
    // editor shows speaker `Jas`, so editing it must not emit `Jas: Jas ...`.
    const file = parse("~ start\n\tJas [#Smirk]: Hello there.\n\t=> END\n");
    const beat = firstBeat(file, "dialogue_line");

    const next = editDialogueBeat(file, beat.uid, { text: "Hello again." });
    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("Hello again.");
    expect(emitted).not.toMatch(/Jas.*Jas/);
  });

  it("collapses soft breaks in prose into single spaces", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const next = editDialogueBeat(file, beat.uid, { text: "One\ntwo   three  " });
    expect(emitDialogueFile(next)).toContain("\tNarrator: One two three");
  });

  it("escapes nothing: a no-op edit returns the identical object", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    expect(editDialogueBeat(file, beat.uid, { text: "A quiet house." })).toBe(file);
    expect(editDialogueBeat(file, "missing::uid", { text: "x" })).toBe(file);
  });

  it("keeps the AST immutable for the canvas diff", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    editDialogueBeat(file, beat.uid, { text: "Mutated." });
    expect(emitDialogueFile(file)).toContain("A quiet house.");
  });
});

/** The line the dialect stores as prose-but-derived: `Jas [#Smirk]: ...`. */
function expressionBeat(file: ScriptFileAST): BeatNode {
  const beat = allBeats(file).find(
    (node): node is Extract<BeatNode, { kind: "dialogue_line" }> =>
      node.kind === "dialogue_line" && node.tags.length > 0
  );
  if (!beat) {
    throw new Error("no tagged dialogue line in fixture");
  }
  return beat;
}

describe("inline expression + tag editing", () => {
  it("overwrites the existing expression tag in place", () => {
    const file = parse(SOURCE);
    const beat = expressionBeat(file);
    const next = setBeatExpression(file, beat.uid, "Surprised");
    // The dirty line is recompiled from the resolved identity, so the speaker
    // survives and the tag keeps its slot.
    expect(emitDialogueFile(next)).toContain(
      "\tJas: Where do we start? [#Surprised]"
    );
    expect(emitDialogueFile(next)).not.toContain("[#Smirk]");
  });

  it("accepts raw pill input like `[#Smirk]`", () => {
    const file = parse(SOURCE);
    const beat = expressionBeat(file);
    const next = setBeatExpression(file, beat.uid, "[#Smirk]");
    expect(next).toBe(file);
  });

  it("adds an expression to a bare line", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const next = setBeatExpression(file, beat.uid, "Base");
    expect(emitDialogueFile(next)).toContain(
      "\tNarrator: A quiet house. [#Base]"
    );
  });

  it("removes the expression when the pill is cleared", () => {
    const file = parse(SOURCE);
    const beat = expressionBeat(file);
    const next = setBeatExpression(file, beat.uid, "");
    expect(emitDialogueFile(next)).toContain("\tJas: Where do we start?");
    expect(emitDialogueFile(next)).not.toContain("[#Smirk]");
  });

  it("appends a typed tag and drops it again", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");

    const added = addBeatTag(file, beat.uid, "blur", "0.4");
    expect(emitDialogueFile(added)).toContain("[#blur:0.4]");

    const removed = removeBeatTag(added, beat.uid, "blur");
    expect(emitDialogueFile(removed)).not.toContain("[#blur:0.4]");
    expect(emitDialogueFile(removed)).toContain("A quiet house.");
  });

  it("ignores an empty or duplicate tag key", () => {
    const file = parse(SOURCE);
    const beat = expressionBeat(file);
    expect(addBeatTag(file, beat.uid, "   ")).toBe(file);
    expect(addBeatTag(file, beat.uid, "Smirk")).toBe(file);
    expect(removeBeatTag(file, beat.uid, "nope")).toBe(file);
  });

  it("survives a re-parse: emission does not drift across publishes", () => {
    const file = parse(SOURCE);
    const beat = expressionBeat(file);
    const once = setBeatExpression(file, beat.uid, "Smug");
    const emitted = emitDialogueFile(once);
    const reparsed = parse(emitted);
    expect(emitDialogueFile(reparsed)).toBe(emitted);
    const again = expressionBeat(reparsed);
    if (again.kind !== "dialogue_line") {
      throw new Error("expected the re-parsed line");
    }
    expect(again.tags[0]?.key).toBe("Smug");
  });
});

describe("inline choice, portal and comment editing", () => {
  it("renames one option row by its option uid", () => {
    const file = parse(SOURCE);
    const hub = firstBeat(file, "choice_hub");
    if (hub.kind !== "choice_hub") {
      throw new Error("expected a choice hub");
    }
    const option = hub.options[0]!;
    const next = editChoiceOptionText(file, hub.uid, option.uid, "Explain it fast");

    const emitted = emitDialogueFile(next);
    expect(emitted).toContain("- Explain it fast");
    expect(emitted).not.toContain("- Clarify");
    // Sibling beats and the untouched option body keep their bytes.
    expect(emitted).toContain("\t\tMirae: Explain the machine.");
  });

  it("retargets a jump and follows the renamed target in the TOC", () => {
    const file = parse(SOURCE);
    const portal = firstBeat(file, "portal_jump");
    const next = editPortalTarget(file, portal.uid, "=> bleeding");

    expect(emitDialogueFile(next)).toContain("=> bleeding");
    const toc = buildTableOfContents(next);
    expect(toc[0]!.entries.some((entry) => entry.label === "➔ bleeding")).toBe(true);
  });

  it("strips a leading arrow from typed targets", () => {
    const file = parse(SOURCE);
    const portal = firstBeat(file, "portal_jump");
    expect(editPortalTarget(file, portal.uid, "  => after_section_2  ")).toBe(file);
    const moved = editPortalTarget(file, portal.uid, "=>  other_section ");
    expect(emitDialogueFile(moved)).toContain("=> other_section");
  });

  it("edits a writer comment without touching the `#`", () => {
    const file = parse(SOURCE);
    const comment = allBeats(file).find(
      (node) => node.kind === "comment_trivia" && !node.isBlankLine
    );
    if (!comment) {
      throw new Error("no comment beat in fixture");
    }
    const next = editCommentText(file, comment.uid, "  # check the timing ");
    expect(emitDialogueFile(next)).toContain("\t# check the timing");
    expect(emitDialogueFile(next)).not.toContain("##");
  });

  it("leaves blank spacer lines alone", () => {
    const file = parse("~ start\n\tNarrator: Line.\n\n\t=> END\n");
    const blank = allBeats(file).find(
      (node) => node.kind === "comment_trivia" && node.isBlankLine
    );
    if (!blank) {
      // no synthetic blank beat is materialised; nothing to break either way
      expect(emitDialogueFile(file)).toContain("\n\n");
      return;
    }
    expect(editCommentText(file, blank.uid, "typed")).toBe(file);
  });
});

describe("live local draft sync", () => {
  it("re-emits the draft text without touching the published baseline", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const next = editDialogueBeat(file, beat.uid, { text: "Colder still." });

    expect(emitDialogueFile(next)).toContain("Colder still.");
    expect(next.baselineText).toBe(SOURCE);
    expect(next.dirty).toBe(true);
  });

  it("makes every edited beat resolvable for the sheet + diff panes", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const next = editDialogueBeat(file, beat.uid, { text: "Resolvable." });
    expect(findBeatInFile(next, beat.uid)?.kind).toBe("dialogue_line");
  });

  it("keeps emission idempotent so repeated edits do not drift", () => {
    const file = parse(SOURCE);
    const beat = firstBeat(file, "dialogue_line");
    const once = editDialogueBeat(file, beat.uid, { text: "Steady." });
    const twice = editDialogueBeat(once, beat.uid, { text: "Steady." });
    expect(emitDialogueFile(twice)).toBe(emitDialogueFile(once));
    expect(twice).toBe(once);
  });
});
