import { describe, expect, it } from "vitest";
import {
  addCharacter,
  characterNameTaken,
  characterRegistryDirty,
  collectFileSpeakers,
  countSpeakerUsage,
  emptyCharacterRegistry,
  getCastFilePath,
  getSpeakerOptions,
  isCastFilePath,
  makeCharacterId,
  mergeSpeakerNames,
  normalizeCharacterName,
  parseCharacterRegistry,
  removeCharacter,
  renameCharacter,
  replaceSpeakerInFile,
  serializeCharacterRegistry,
  updateCharacter,
  type CharacterRegistryFile,
} from "@core/characters";
import type { BeatNode } from "@core/ast/narrative-ast";

function registry(
  ...characters: Array<{ id: string; name: string; color?: string }>
): CharacterRegistryFile {
  return { version: 1, characters };
}

describe("path helpers", () => {
  it("places the registry inside the dialogue root", () => {
    expect(getCastFilePath("dialogue")).toBe("dialogue/characters.foliocast");
    expect(getCastFilePath("")).toBe("characters.foliocast");
    expect(getCastFilePath("res://dialogue/")).toBe("res://dialogue/characters.foliocast");
    expect(getCastFilePath("a\\b")).toBe("a/b/characters.foliocast");
  });

  it("recognises cast paths (case-insensitive extension)", () => {
    expect(isCastFilePath("dialogue/characters.foliocast")).toBe(true);
    expect(isCastFilePath("X.FOLIOCAST")).toBe(true);
    expect(isCastFilePath("dialogue/intro.dialogue")).toBe(false);
    expect(isCastFilePath("dialogue/intro.folionote")).toBe(false);
  });
});

describe("parse / serialize round-trip", () => {
  it("is byte-stable through parse → serialize", () => {
    const source = serializeCharacterRegistry(
      registry(
        { id: "gabriel", name: "Gabriel", color: "#7c3aed" },
        { id: "parent", name: "Parent" }
      )
    );
    expect(parseCharacterRegistry(source)).toEqual(
      registry(
        { id: "gabriel", name: "Gabriel", color: "#7c3aed" },
        { id: "parent", name: "Parent" }
      )
    );
    expect(serializeCharacterRegistry(parseCharacterRegistry(source))).toBe(source);
  });

  it("emits deterministic 2-space JSON with a trailing newline", () => {
    const out = serializeCharacterRegistry(
      registry({ id: "jas", name: "Jas", color: "#d97706" })
    );
    expect(out).toBe(
      [
        "{",
        '  "version": 1,',
        '  "characters": [',
        "    {",
        '      "id": "jas",',
        '      "name": "Jas",',
        '      "color": "#d97706"',
        "    }",
        "  ]",
        "}",
        "",
      ].join("\n")
    );
  });
});

describe("corrupt-safe parsing", () => {
  it("degrades missing or malformed input to an empty registry", () => {
    for (const raw of [null, undefined, "", "   ", "{oops", "[]", '"x"', "42"]) {
      expect(parseCharacterRegistry(raw)).toEqual(emptyCharacterRegistry());
    }
  });

  it("skips broken entries but keeps valid siblings", () => {
    const raw = JSON.stringify({
      version: 1,
      characters: [
        { id: "a", name: "Ann" },
        { name: "NoId" },
        { id: "b" },
        null,
        "junk",
        { id: "c", name: "  Spaced   Name  " },
      ],
    });
    expect(parseCharacterRegistry(raw).characters).toEqual([
      { id: "a", name: "Ann" },
      { id: "c", name: "Spaced Name" },
    ]);
  });

  it("collapses duplicate names and re-slugs duplicate ids", () => {
    const raw = JSON.stringify({
      characters: [
        { id: "x", name: "Gabriel" },
        { id: "y", name: "gabriel " },
        { id: "x", name: "Second" },
      ],
    });
    const parsed = parseCharacterRegistry(raw);
    expect(parsed.characters.map((c) => c.name)).toEqual(["Gabriel", "Second"]);
    expect(parsed.characters[1]?.id).toBe("second");
  });

  it("drops invalid accent colours", () => {
    const raw = JSON.stringify({
      characters: [
        { id: "a", name: "Ann", color: "red" },
        { id: "b", name: "Bob", color: "#12abcz" },
        { id: "c", name: "Cam", color: "#0F0" },
      ],
    });
    const parsed = parseCharacterRegistry(raw);
    expect(parsed.characters[0]?.color).toBeUndefined();
    expect(parsed.characters[1]?.color).toBeUndefined();
    expect(parsed.characters[2]?.color).toBe("#0F0");
  });
});

describe("ids and names", () => {
  it("normalizes whitespace", () => {
    expect(normalizeCharacterName("  Lord   Vane \n")).toBe("Lord Vane");
  });

  it("slugs ids and suffixes collisions", () => {
    const taken = new Set<string>(["gabriel"]);
    expect(makeCharacterId("Gabriel!", new Set())).toBe("gabriel");
    expect(makeCharacterId("Gabriel", taken)).toBe("gabriel_2");
    expect(makeCharacterId("Gabriel ", taken)).toBe("gabriel_2");
    expect(makeCharacterId("！！！？？", new Set())).toBe("character");
  });
});

describe("mutations", () => {
  it("adds with case-insensitive duplicate guard", () => {
    const start = registry({ id: "jas", name: "Jas" });
    const added = addCharacter(start, "  JAS  ");
    expect(added.ok).toBe(false);
    if (!added.ok) expect(added.reason).toBe("duplicate");
    expect(addCharacter(start, " ").ok).toBe(false);
    const good = addCharacter(start, "Rowan", { color: "#0D9488" });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.character).toEqual({ id: "rowan", name: "Rowan", color: "#0D9488" });
      expect(good.registry.characters).toHaveLength(2);
    }
    expect(start.characters).toHaveLength(1); // immutability
  });

  it("renames in place with duplicate + unknown-id guards", () => {
    const start = registry({ id: "a", name: "Ann" }, { id: "b", name: "Bob" });
    expect(renameCharacter(start, "a", "bob")).toBeNull();
    expect(renameCharacter(start, "a", "  ")).toBeNull();
    expect(renameCharacter(start, "zz", "Zed")).toBeNull();
    const next = renameCharacter(start, "a", " Anya ");
    expect(next?.characters.map((c) => c.name)).toEqual(["Anya", "Bob"]);
    expect(next?.characters[0]?.id).toBe("a"); // id survives the rename
  });

  it("removes without touching siblings", () => {
    const start = registry({ id: "a", name: "Ann" }, { id: "b", name: "Bob" });
    expect(removeCharacter(start, "a").characters).toEqual([{ id: "b", name: "Bob" }]);
    expect(removeCharacter(start, "nope").characters).toHaveLength(2);
  });

  it("patches metadata fields only", () => {
    const start = registry({ id: "a", name: "Ann" });
    const next = updateCharacter(start, "a", {
      portrait: "res://portraits/ann.png",
      notes: "dry wit",
    });
    expect(next.characters[0]).toEqual({
      id: "a",
      name: "Ann",
      portrait: "res://portraits/ann.png",
      notes: "dry wit",
    });
  });

  it("name-taken check excludes the entry being edited", () => {
    const start = registry({ id: "a", name: "Ann" });
    expect(characterNameTaken(start, "ANN", "a")).toBe(false);
    expect(characterNameTaken(start, "ann")).toBe(true);
  });
});

describe("speaker options", () => {
  it("merges cast + in-script speakers, registry-first, deduped", () => {
    const reg = registry(
      { id: "gabriel", name: "Gabriel", color: "#7c3aed" },
      { id: "parent", name: "Parent" }
    );
    const options = getSpeakerOptions(reg, ["Parent", "Mysterious Stranger", " GABRIEL ", ""]);
    expect(options).toEqual([
      { name: "Gabriel", fromRegistry: true, color: "#7c3aed" },
      { name: "Parent", fromRegistry: true },
      { name: "Mysterious Stranger", fromRegistry: false },
    ]);
  });

  it("handles a missing registry (free-type fallback list only)", () => {
    expect(getSpeakerOptions(undefined, ["One", "Two", "one"])).toEqual([
      { name: "One", fromRegistry: false },
      { name: "Two", fromRegistry: false },
    ]);
  });
});

describe("dirty detection", () => {
  const source = serializeCharacterRegistry(registry({ id: "a", name: "Ann" }));
  it("flags content drift against the synced baseline", () => {
    expect(characterRegistryDirty(undefined, undefined)).toBe(false);
    expect(characterRegistryDirty(parseCharacterRegistry(source), source)).toBe(false);
    const edited = addCharacter(parseCharacterRegistry(source), "Bob");
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(characterRegistryDirty(edited.registry, source)).toBe(true);
    }
  });

  it("flags removals back to empty only when the remote has the file", () => {
    expect(characterRegistryDirty(emptyCharacterRegistry(), source)).toBe(true);
    expect(characterRegistryDirty(emptyCharacterRegistry(), undefined)).toBe(false);
    expect(characterRegistryDirty(undefined, source)).toBe(true);
  });
});

/* ---- workspace speaker traversal (combobox source + rename-in-scripts) ---- */

type AnyBeat = BeatNode & Record<string, unknown>;

function line(speaker: string, text = "hello"): AnyBeat {
  return {
    kind: "dialogue_line",
    uid: `l-${speaker}-${text}`,
    speaker,
    text,
    continuationLines: [],
    tags: [],
    span: { startLine: 1, endLine: 1 },
  } as unknown as AnyBeat;
}

function script(...sections: Array<{ body: AnyBeat[] }>) {
  return {
    sections: sections.map((s, i) => ({
      title: `S${i}`,
      body: s.body,
      span: { startLine: 1, endLine: 1 },
    })),
  };
}

function hub(optionBodies: AnyBeat[][]): AnyBeat {
  return {
    kind: "choice_hub",
    uid: "hub-1",
    options: optionBodies.map((body, i) => ({
      uid: `opt-${i}`,
      text: `opt ${i}`,
      tags: [],
      guardExpr: "",
      inlineJumpTarget: null,
      body,
      span: { startLine: 1, endLine: 1 },
    })),
    span: { startLine: 1, endLine: 1 },
  } as unknown as AnyBeat;
}

function cond(branchBodies: AnyBeat[][]): AnyBeat {
  return {
    kind: "condition",
    uid: "cond-1",
    mode: "conditional",
    branches: branchBodies.map((body, i) => ({
      branchKind: i === 0 ? "if" : "else",
      conditionExpr: "",
      body,
      span: { startLine: 1, endLine: 1 },
    })),
    span: { startLine: 1, endLine: 1 },
  } as unknown as AnyBeat;
}

describe("speaker traversal & rewrite", () => {
  const nested = script(
    {
      body: [
        line("Parent"),
        hub([[line("Jas")], [line("parent", "m")]]),
        cond([[line(" Stranger ")], [line("Jas", "x")]]),
      ],
    },
    { body: [line(""), line("Jas", "again")] }
  );

  it("collectFileSpeakers walks into choice + condition bodies", () => {
    expect(collectFileSpeakers(nested)).toEqual([
      "Parent",
      "Jas",
      "parent",
      " Stranger ",
      "Jas",
      "Jas",
    ]);
  });

  it("mergeSpeakerNames unions case-insensitively, first spelling wins", () => {
    expect(mergeSpeakerNames(["Parent", "Jas"], [" parent ", "", "Vane"])).toEqual(
      ["Parent", "Jas", "Vane"]
    );
  });

  it("countSpeakerUsage trims + case-foldes across files", () => {
    expect(countSpeakerUsage([nested], "jas")).toBe(3);
    expect(countSpeakerUsage([nested], "Parent")).toBe(2);
    expect(countSpeakerUsage([nested], "nobody")).toBe(0);
  });

  it("replaceSpeakerInFile rewrites every match incl. nested bodies", () => {
    const out = replaceSpeakerInFile(nested, " Jas ", "Garrick");
    expect(collectFileSpeakers(out)).toEqual([
      "Parent",
      "Garrick",
      "parent",
      " Stranger ",
      "Garrick",
      "Garrick",
    ]);
  });

  it("replaceSpeakerInFile keeps identity when nothing matches", () => {
    expect(replaceSpeakerInFile(nested, "Nobody", "X")).toBe(nested);
    expect(replaceSpeakerInFile(nested, "", "X")).toBe(nested);
    expect(replaceSpeakerInFile(nested, "Jas", "  ")).toBe(nested);
  });

  it("replaceSpeakerInFile mutates nothing and preserves untouched beats", () => {
    const out = replaceSpeakerInFile(nested, "Parent", "Dad");
    // Original untouched (deep identity of unchanged beats is kept too).
    expect(nested.sections[0]!.body[0]).toEqual(
      expect.objectContaining({ speaker: "Parent" })
    );
    expect(out.sections[1]!.body[1]).toBe(nested.sections[1]!.body[1]);
    // The rewritten line copies keep every non-speaker field byte-equal.
    const first = out.sections[0]!.body[0] as AnyBeat;
    expect(first.speaker).toBe("Dad");
    expect(first.text).toBe("hello");
    expect(first.uid).toBe("l-Parent-hello");
  });
});
