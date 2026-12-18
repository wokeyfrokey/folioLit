/**
 * BBCode helper contracts + dialect round-trip safety.
 *
 * Godot BBCode lives INSIDE dialogue text, so beyond the pure helpers this also
 * proves a BBCode-laden line parses → emits byte-identically and lints clean,
 * i.e. the toolbar never corrupts a `.dialogue` file or trips a false error.
 */
import { describe, expect, it } from "vitest";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import { createDefaultFolder } from "@core/ast/folder-model";
import { ProjectSchemaSchema } from "@core/ast/schema-contract";
import {
  emitDialogueFile,
  lintWorkspace,
  parseDialogueFile,
} from "@drivers/dialects/godot-nathan-hoad";
import {
  BBCODE_TAG_DEFAULTS,
  POSITIONAL_ATTR,
  hasBBCode,
  parseBBCodeToSegments,
  stripBBCode,
  updateBBCodeAttrs,
  wrapSelectionWithBBCode,
} from "@drivers/dialects/godot-nathan-hoad/bbcode-utils";

describe("wrapSelectionWithBBCode", () => {
  it("wraps the whole line when the selection is empty", () => {
    const r = wrapSelectionWithBBCode("hello", 0, 0, "b");
    expect(r.text).toBe("[b]hello[/b]");
  });

  it("wraps only the selected substring and shifts the range past the open tag", () => {
    const r = wrapSelectionWithBBCode("say hello now", 4, 9, "i");
    expect(r.text).toBe("say [i]hello[/i] now");
    expect(r.text.slice(r.nextStart, r.nextEnd)).toBe("hello");
  });

  it("formats positional color and named effect attributes", () => {
    expect(
      wrapSelectionWithBBCode("x", 0, 0, "color", { [POSITIONAL_ATTR]: "#ff5555" }).text
    ).toBe("[color=#ff5555]x[/color]");
    expect(wrapSelectionWithBBCode("x", 0, 0, "wave").text).toBe(
      "[wave amp=50 freq=5 connected=1]x[/wave]"
    );
  });

  it("produces LIFO-nested tags when a second tag wraps the same range", () => {
    const first = wrapSelectionWithBBCode("hello", 0, 5, "b");
    expect(first.text).toBe("[b]hello[/b]");
    const second = wrapSelectionWithBBCode(
      first.text,
      first.nextStart,
      first.nextEnd,
      "color",
      { [POSITIONAL_ATTR]: "#ff5555" }
    );
    // The second tag covers the still-selected inner text, so it nests inside
    // the first — open order b→color means close order color→b (valid LIFO).
    expect(second.text).toBe("[b][color=#ff5555]hello[/color][/b]");
  });
});

describe("updateBBCodeAttrs", () => {
  it("rewrites attributes in place without duplicating the tag", () => {
    const before = "a [wave amp=50 freq=5]hi[/wave] b";
    const after = updateBBCodeAttrs(before, "wave", { amp: 20, freq: 3, connected: 1 });
    expect(after).toBe("a [wave amp=20 freq=3 connected=1]hi[/wave] b");
    expect((after.match(/\[wave/g) ?? []).length).toBe(1);
  });

  it("updates a positional value tag", () => {
    expect(updateBBCodeAttrs("[color=#000]x[/color]", "color", { [POSITIONAL_ATTR]: "#fff" })).toBe(
      "[color=#fff]x[/color]"
    );
  });
});

describe("stripBBCode", () => {
  it("removes known BBCode but preserves text and Dialogue Manager brackets", () => {
    const src = "[b]Hi[/b] [wait=0.5] there [#angry] [do gain(3)]";
    expect(stripBBCode(src)).toBe("Hi [wait=0.5] there [#angry] [do gain(3)]");
  });

  it("drops attribute payloads too", () => {
    expect(stripBBCode("[wave amp=50 freq=5]bob[/wave]")).toBe("bob");
  });
});

describe("hasBBCode", () => {
  it("is true only for supported tags", () => {
    expect(hasBBCode("plain [wait=0.5] text")).toBe(false);
    expect(hasBBCode("plain [b]text[/b]")).toBe(true);
  });
});

describe("parseBBCodeToSegments", () => {
  it("passes plain text through untouched", () => {
    expect(parseBBCodeToSegments("nothing here")).toEqual([
      { text: "nothing here", tags: [] },
    ]);
  });

  it("tracks a nested tag stack with parsed attributes", () => {
    const segs = parseBBCodeToSegments("[b]hi[/b]");
    expect(segs).toHaveLength(1);
    expect(segs[0]!.text).toBe("hi");
    expect(segs[0]!.tags[0]).toMatchObject({ name: "b", attrs: {} });

    const wave = parseBBCodeToSegments("[wave amp=50 freq=5]bob[/wave]");
    expect(wave[0]!.tags[0]).toMatchObject({ name: "wave", attrs: { amp: 50, freq: 5 } });
  });

  it("emits separate tagged and untagged runs", () => {
    const segs = parseBBCodeToSegments("a[i]b[/i]c");
    expect(segs.map((s) => s.text)).toEqual(["a", "b", "c"]);
    expect(segs[1]!.tags[0]!.name).toBe("i");
  });

  it("treats Dialogue Manager brackets as literal text", () => {
    const segs = parseBBCodeToSegments("fine [wait=0.5] [do x()]");
    expect(segs).toHaveLength(1);
    expect(segs[0]!.text).toBe("fine [wait=0.5] [do x()]");
    expect(segs[0]!.tags).toHaveLength(0);
  });

  it("degrades gracefully on unclosed tags (styling runs to the end)", () => {
    const segs = parseBBCodeToSegments("[b]unclosed tail");
    expect(segs[0]!.tags[0]!.name).toBe("b");
    expect(segs[0]!.text).toContain("unclosed tail");
  });
});

describe("dialect round-trip safety", () => {
  let seq = 0;
  function parseFile(source: string): ScriptFileAST {
    seq += 1;
    return parseDialogueFile({
      fileId: `bb-${seq}`,
      folderId: "__default__",
      folderSlug: "",
      fileName: "Test.dialogue",
      repoPath: "Test.dialogue",
      baseBlobSha: null,
      rawText: source,
    });
  }
  function projectFor(file: ScriptFileAST): NarrativeProjectAST {
    return {
      projectId: "p",
      repoSlug: "o/r",
      branch: "main",
      baseCommitSha: null,
      targetDialogueDir: "res://d",
      folders: [createDefaultFolder()],
      files: { [file.fileId]: file },
    } as unknown as NarrativeProjectAST;
  }

  const raw =
    "~ start\n\tParent: [wave amp=50 freq=5]Hello[/wave] [color=#ff5555]there[/color].\n\t=> END\n";

  it("parses → emits a BBCode line byte-identically", () => {
    const file = parseFile(raw);
    expect(emitDialogueFile(file)).toBe(raw);
  });

  it("keeps BBCode inside dialogue text (never in tags[])", () => {
    const file = parseFile(raw);
    const line = file.sections[0]!.body.find(
      (n) => n.kind === "dialogue_line"
    ) as { text: string; tags: unknown[] };
    expect(line.text).toContain("[wave amp=50 freq=5]");
    expect(line.tags).toHaveLength(0);
  });

  it("lints a BBCode-bearing file with no error diagnostics", () => {
    const file = parseFile(raw);
    const schema = ProjectSchemaSchema.parse({ targetDialogueDir: "res://d" });
    const diagnostics = lintWorkspace(projectFor(file), schema);
    expect(diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
  });

  it("defaults map covers every supported tag", () => {
    expect(BBCODE_TAG_DEFAULTS.wave).toEqual({ amp: 50, freq: 5, connected: 1 });
    expect(BBCODE_TAG_DEFAULTS.b).toEqual({});
  });
});
