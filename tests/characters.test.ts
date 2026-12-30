import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER_ID } from "@core/ast/folder-model";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import { driverRegistry } from "@core/registry/driver-registry";
import { registerGodotNathanHoadDialect } from "@drivers/dialects/godot-nathan-hoad";
import { buildWorkspacePushPlan, projectCastPending } from "@studio/utils/push-mutations";
import { buildProjectCast } from "@studio/utils/workspace-pull";
import { buildWorkspaceChangesIndex } from "@studio/utils/workspace-changes";
import { applyPublishedBaseline } from "@studio/topbar/publish-baseline";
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
  isValidTokenChildId,
  makeCharacterId,
  mergeSpeakerNames,
  normalizeCharacterName,
  normalizeTokenChildIdValue,
  parseCharacterRegistry,
  removeCharacter,
  renameCharacter,
  replaceSpeakerInFile,
  resolveTokenChildId,
  serializeCharacterRegistry,
  updateCharacter,
  type CharacterRegistryFile,
} from "@core/characters";
import type { BeatNode } from "@core/ast/narrative-ast";

registerGodotNathanHoadDialect(undefined, true);
const dialect = driverRegistry.getActiveDialect();

function registry(
  ...characters: Array<{ id: string; name: string; color?: string }>
): CharacterRegistryFile {
  return { version: 1, characters };
}

function makeCastProject(
  overrides: Partial<NarrativeProjectAST> = {}
): NarrativeProjectAST {
  return {
    projectId: "proj_cast_sync",
    repoSlug: "studio/game",
    branch: "main",
    baseCommitSha: "sha_base",
    targetDialogueDir: "src/data/dialogue",
    folders: [
      {
        id: DEFAULT_FOLDER_ID,
        name: "Default",
        slug: "",
        isDefault: true,
        isImmutable: true,
        order: 0,
      },
    ],
    files: {},
    ...overrides,
  };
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

describe("characters.foliocast repository sync loop", () => {
  const CAST_PATH = "src/data/dialogue/characters.foliocast";

  it("creating the first character queues a NEW characters.foliocast for Push in the active dialogue dir", () => {
    const added = addCharacter(emptyCharacterRegistry(), "Gab");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const project = makeCastProject({ characterRegistry: added.registry });

    expect(projectCastPending(project)).toBe(true);
    const plan = buildWorkspacePushPlan(project, {});
    expect(plan.castChanged).toBe(true);
    expect(
      plan.mutations.find(
        (m) => m.kind === "upsert" && m.repoPath === CAST_PATH
      )
    ).toEqual({
      kind: "upsert",
      repoPath: CAST_PATH,
      content: serializeCharacterRegistry(added.registry),
    });

    // No baseline yet → shows as an unpublished change with working Revert.
    const entry = buildWorkspaceChangesIndex(project, dialect).files.find(
      (f) => f.fileId === "cast"
    );
    expect(entry).toBeDefined();
    expect(entry!.repoPath).toBe(CAST_PATH);
    expect(entry!.fileName).toBe("characters.foliocast");
    expect(entry!.pendingDelete).toBe(false);
    expect(entry!.revertDisabled).toBeFalsy();
    expect(entry!.changes.map((c) => c.summary)).toEqual(["Added character Gab"]);

    // No dialogue dir set → cast file falls back to the repo root.
    const rootProject = makeCastProject({
      targetDialogueDir: "",
      characterRegistry: added.registry,
    });
    expect(
      buildWorkspacePushPlan(rootProject, {}).mutations.some(
        (m) => m.kind === "upsert" && m.repoPath === "characters.foliocast"
      )
    ).toBe(true);
  });

  it("pulling a repo with characters.foliocast hydrates the exact cast list and a clean baseline", () => {
    const source = serializeCharacterRegistry(
      registry(
        { id: "gab", name: "Gab" },
        { id: "jas", name: "Jas", color: "#0D9488" }
      )
    );
    const hydrated = buildProjectCast({ characterRegistry: source });
    expect(hydrated.characterRegistry).toEqual(parseCharacterRegistry(source));
    expect(hydrated.characterRegistry!.characters.map((c) => c.name)).toEqual([
      "Gab",
      "Jas",
    ]);
    expect(hydrated.characterRegistryBaseline).toBe(source);

    // Hydrated project matches its baseline → not dirty, no synthetic entry.
    const hydratedProject = makeCastProject(hydrated);
    expect(projectCastPending(hydratedProject)).toBe(false);
    expect(
      buildWorkspaceChangesIndex(hydratedProject, dialect).files.some(
        (f) => f.fileId === "cast"
      )
    ).toBe(false);

    // Repos without a cast file emit no cast fields at all.
    expect(buildProjectCast({ characterRegistry: undefined })).toEqual({});
  });

  it("renaming, reverting, publishing and deleting characters.foliocast keep dirty state and baseline accurate", () => {
    const base = registry(
      { id: "gab", name: "Gab" },
      { id: "jas", name: "Jas" }
    );
    const baseline = serializeCharacterRegistry(base);
    const renamed = renameCharacter(base, "gab", "Gabriel");
    expect(renamed).not.toBeNull();
    if (!renamed) return;

    // Rename → dirty entry lists the rename and offers Revert.
    const dirtyProject = makeCastProject({
      characterRegistry: renamed,
      characterRegistryBaseline: baseline,
    });
    const entry = buildWorkspaceChangesIndex(dirtyProject, dialect).files.find(
      (f) => f.fileId === "cast"
    );
    expect(entry).toBeDefined();
    expect(entry!.changes.map((c) => c.summary)).toContain(
      "Renamed character Gab → Gabriel"
    );
    expect(entry!.revertDisabled).toBeFalsy();
    expect(projectCastPending(dirtyProject)).toBe(true);

    // Revert restores the baseline registry → clean, entry disappears.
    const revertedProject = makeCastProject({
      characterRegistry: parseCharacterRegistry(baseline),
      characterRegistryBaseline: baseline,
    });
    expect(projectCastPending(revertedProject)).toBe(false);
    expect(
      buildWorkspaceChangesIndex(revertedProject, dialect).files.some(
        (f) => f.fileId === "cast"
      )
    ).toBe(false);

    // Publishing the rename advances the baseline → clean again.
    const published = applyPublishedBaseline(dirtyProject, dialect, {
      newCommitSha: "sha_next",
      committedPaths: [CAST_PATH],
      deletedPaths: [],
    });
    expect(published.characterRegistry!.characters[0]!.name).toBe("Gabriel");
    expect(published.characterRegistryBaseline).toBe(
      serializeCharacterRegistry(renamed)
    );
    expect(projectCastPending(published)).toBe(false);

    // Removing every character = pending delete of characters.foliocast;
    // push plan emits a delete and revert is offered.
    const deletionProject = makeCastProject({
      characterRegistry: emptyCharacterRegistry(),
      characterRegistryBaseline: baseline,
    });
    const delEntry = buildWorkspaceChangesIndex(deletionProject, dialect).files.find(
      (f) => f.fileId === "cast"
    );
    expect(delEntry).toBeDefined();
    expect(delEntry!.pendingDelete).toBe(true);
    expect(delEntry!.revertDisabled).toBeFalsy();
    expect(
      buildWorkspacePushPlan(deletionProject, {}).mutations.some(
        (m) => m.kind === "delete" && m.repoPath === CAST_PATH
      )
    ).toBe(true);
  });
});

describe("Cast token_child_id schema, parsing & strict child resolution", () => {
  it("TOK-CAST-01: normalizes token_child_id values (legacy undefined, blank→null, unknown preserved)", () => {
    expect(normalizeTokenChildIdValue(undefined)).toBeUndefined();
    expect(normalizeTokenChildIdValue(null)).toBeNull();
    expect(normalizeTokenChildIdValue("")).toBeNull();
    expect(normalizeTokenChildIdValue("   \t ")).toBeNull();
    expect(normalizeTokenChildIdValue(" gab ")).toBe("gab");
    expect(normalizeTokenChildIdValue("Jas")).toBe("Jas");
    expect(normalizeTokenChildIdValue("custom_child")).toBe("custom_child");
    expect(normalizeTokenChildIdValue(42)).toBeNull();
    expect(isValidTokenChildId("gab")).toBe(true);
    expect(isValidTokenChildId("jas")).toBe(true);
    expect(isValidTokenChildId("Jas")).toBe(false);
    expect(isValidTokenChildId("gabriel")).toBe(false);
    expect(isValidTokenChildId(null)).toBe(false);
  });

  it("TOK-CAST-02: legacy characters.foliocast parses key-less; blank→null; unknown preserved; serialization omits empty values", () => {
    const legacy = parseCharacterRegistry(
      JSON.stringify({
        version: 1,
        characters: [
          { id: "gabriel", name: "Gabriel" },
          { id: "jasmine", name: "Jasmine", color: "#7c3aed" },
        ],
      })
    );
    expect(legacy.characters[0]!.token_child_id).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(
        legacy.characters[0]!,
        "token_child_id"
      )
    ).toBe(false);
    // Serializing legacy entries never invents token_child_id keys.
    const legacyJson = serializeCharacterRegistry(legacy);
    expect(legacyJson).not.toContain("token_child_id");

    const parsed = parseCharacterRegistry(
      JSON.stringify({
        version: 1,
        characters: [
          { id: "gabriel", name: "Gabriel", token_child_id: "  gab  " },
          { id: "jasmine", name: "Jasmine", token_child_id: "   " },
          { id: "dad", name: "Dad", token_child_id: null },
          { id: "odd", name: "Odd", token_child_id: "future_child" },
        ],
      })
    );
    expect(parsed.characters[0]!.token_child_id).toBe("gab");
    expect(parsed.characters[1]!.token_child_id).toBeNull();
    expect(parsed.characters[2]!.token_child_id).toBeNull();
    // Unknown stored strings are preserved verbatim (never silently dropped).
    expect(parsed.characters[3]!.token_child_id).toBe("future_child");
    const json = serializeCharacterRegistry(parsed);
    expect(json).toContain('"token_child_id": "gab"');
    expect(json).toContain('"token_child_id": "future_child"');
    // Null/blank entries are omitted from serialized JSON.
    expect(json.match(/"token_child_id": null/g)).toBeNull();
    // Deterministic round-trip.
    expect(serializeCharacterRegistry(parseCharacterRegistry(json))).toBe(json);
  });

  it("TOK-CAST-03: addCharacter / updateCharacter accept token_child_id and preserve legacy absence", () => {
    const added = addCharacter(emptyCharacterRegistry(), "Gabriel", {
      token_child_id: "gab",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.character.token_child_id).toBe("gab");

    const plain = addCharacter(emptyCharacterRegistry(), "Narrator");
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    expect(
      Object.prototype.hasOwnProperty.call(plain.character, "token_child_id")
    ).toBe(false);

    const id = added.character.id;
    expect(
      updateCharacter(added.registry, id, { token_child_id: " jas " })
        .characters[0]!.token_child_id
    ).toBe("jas");
    expect(
      updateCharacter(added.registry, id, { token_child_id: null })
        .characters[0]!.token_child_id
    ).toBeNull();
    expect(
      updateCharacter(added.registry, id, { token_child_id: "  " })
        .characters[0]!.token_child_id
    ).toBeNull();
    // Unknown string preserved through update + serialize.
    const unknown = updateCharacter(added.registry, id, {
      token_child_id: "legacy_x",
    });
    expect(unknown.characters[0]!.token_child_id).toBe("legacy_x");
    expect(serializeCharacterRegistry(unknown)).toContain("legacy_x");
    // Unrelated patch leaves token_child_id untouched.
    const colored = updateCharacter(added.registry, id, { color: "#ff0000" });
    expect(colored.characters[0]!.token_child_id).toBe("gab");
  });

  it("TOK-CAST-04: resolveTokenChildId follows explicit cast mapping only — never speaker-name guessing", () => {
    const cast = [
      { name: "Gabriel", token_child_id: "gab" as string | null },
      { name: "Jasmine", token_child_id: "jas" },
      { name: "Dad", token_child_id: null },
      { name: "Odd", token_child_id: "future_child" },
      { name: "Legacy" },
    ];
    expect(resolveTokenChildId("Gabriel", cast)).toBe("gab");
    // Case-insensitive + trimmed matching against canonical cast name.
    expect(resolveTokenChildId("  gabriel ", cast)).toBe("gab");
    expect(resolveTokenChildId("Jasmine", cast)).toBe("jas");
    // Names that look like a child id are NOT guessed if unmapped.
    expect(resolveTokenChildId("Gab", cast)).toBeNull();
    expect(resolveTokenChildId("Jas", cast)).toBeNull();
    expect(resolveTokenChildId("Gabriel", [{ name: "Gabriel" }])).toBeNull();
    expect(resolveTokenChildId("Dad", cast)).toBeNull();
    expect(resolveTokenChildId("Odd", cast)).toBeNull(); // unknown id invalid
    expect(resolveTokenChildId("Legacy", cast)).toBeNull();
    expect(resolveTokenChildId("Stranger", cast)).toBeNull();
    expect(resolveTokenChildId(null, cast)).toBeNull();
    expect(resolveTokenChildId("", cast)).toBeNull();
    expect(resolveTokenChildId("Gabriel", [])).toBeNull();
    expect(resolveTokenChildId("Gabriel", null)).toBeNull();
    expect(resolveTokenChildId("Gabriel", undefined)).toBeNull();
  });
});
