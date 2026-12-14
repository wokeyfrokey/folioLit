import { describe, expect, it } from "vitest";
import {
  ADDONS_DIRECTORY,
  DIALOGUE_MANAGER_INTERNAL_METHODS,
  collectDialogueReferences,
  filterGameFunctionPills,
  isAddonPath,
  parseGodotProjectMetadata,
  reflectGodotRepository,
  selectDialogueStateSingletons,
} from "@drivers/dialects/godot-nathan-hoad/gdscript-reflector";

const PROJECT_GODOT = [
  "[application]",
  'config/name="Nathan Hoad"',
  'dialogue_manager/runtime/state_autoload_shortcuts=PackedStringArray("StoryState")',
  "",
  "[autoload]",
  'StoryState="*res://scripts/story_state.gd"',
  'Settings="*res://scripts/settings.gd"',
  'Dialogue="*res://addons/dialogue_manager/dialogue_manager.gd"',
  "",
].join("\n");

const STORY_STATE = [
  "extends Node",
  "",
  "var gab_tokens: int = 0",
  "",
  "func add_tokens(amount: int = 1) -> void:",
  "\tpass",
  "",
  "func set_flag(flag_name: String) -> void:",
  "\tpass",
  "",
  "func get_flag(flag_name: String) -> Variant:",
  "\treturn null",
  "",
  "func record_mistake(key: String, weight: int = 1) -> void:",
  "\tpass",
  "",
  "func reset_run() -> void:",
  "\tpass",
  "",
].join("\n");

const SETTINGS = [
  "extends Node",
  "",
  "var master_volume: float = 1.0",
  "",
  "func set_volume(value: float) -> void:",
  "\tpass",
  "",
].join("\n");

/** Dialogue Manager's own runtime — pure plugin plumbing. */
const DM_MANAGER = [
  "extends Node",
  "",
  "func reseed_randomizer(tag: String, seed_value: int) -> void:",
  "\tpass",
  "",
  "func get_next_dialogue_line(filename: String, line_id: String = \"\") -> DialogueLine:",
  "\treturn null",
  "",
  "func get_line(dialogue: DialogueResource, line_id: String) -> DialogueLine:",
  "\treturn null",
  "",
  "func show_dialogue_balloon(dialogue: DialogueResource, first_id: String = \"\") -> void:",
  "\tpass",
  "",
  "func translate(message: String) -> String:",
  "\treturn message",
  "",
  "func callv_dotnet(function_name: String) -> void:",
  "\tpass",
  "",
].join("\n");

function repo(dialogueBody: string): Map<string, string> {
  return new Map<string, string>([
    ["project.godot", PROJECT_GODOT],
    ["scripts/story_state.gd", STORY_STATE],
    ["scripts/settings.gd", SETTINGS],
    ["addons/dialogue_manager/dialogue_manager.gd", DM_MANAGER],
    ["addons/dialogue_manager/plugin.cfg", '[plugin]\nversion="4.2.2"\n'],
    ["addons/dialogue_manager/utilities/resolver.gd", "func resolve_asset_path(path: String) -> String:\n\treturn path\n"],
    ["Resources/Dialogue Scripts/Week3.dialogue", dialogueBody],
  ]);
}

const WEEK3 = [
  "~ start",
  "\tParent [#Base]: Did you talk to Jas yet?",
  "\tdo StoryState.add_tokens(1)",
  "\t=> END",
  "",
].join("\n");

describe("Path guards", () => {
  it("detects addon paths in both slash styles", () => {
    expect(ADDONS_DIRECTORY).toBe("addons");
    expect(isAddonPath("addons/dialogue_manager/dialogue_manager.gd")).toBe(true);
    expect(isAddonPath("res://Addons/Dialogue Manager/util.gd")).toBe(true);
    expect(isAddonPath("addons\\dialogue_manager\\ui\\balloon.gd")).toBe(true);
    expect(isAddonPath("scripts/story_state.gd")).toBe(false);
  });

  it("drops addon autoloads from metadata while keeping res:// state", () => {
    const metadata = parseGodotProjectMetadata(repo(WEEK3));
    expect(Object.keys(metadata.autoloadPaths).sort()).toEqual([
      "Settings",
      "StoryState",
    ]);
    expect(metadata.excludedAddonAutoloads).toEqual(["Dialogue"]);
    expect(metadata.dialogueManagerVersion).toBe("4.2.2");
    expect(metadata.guardSyntaxVersion).toBe("v4.2.x");
  });
});

describe("GAME FUNCTIONS reflection filtering", () => {
  it("never surfaces addons/ scripts or Dialogue Manager internals", () => {
    const result = reflectGodotRepository(repo(WEEK3));
    const names = result.functions.map((fn) => fn.name);

    expect(names).toContain("add_tokens");
    expect(names).toContain("set_flag");
    expect(names).toContain("get_flag");
    expect(names).toContain("record_mistake");

    for (const internal of DIALOGUE_MANAGER_INTERNAL_METHODS) {
      expect(names).not.toContain(internal);
    }
    expect(names).not.toContain("resolve_asset_path");
    expect(result.singletons).not.toContain("Dialogue");
    expect(result.functions.every((fn) => !isAddonPath(fn.sourcePath ?? ""))).toBe(
      true
    );
  });

  it("hides unrelated autoload singletons unless the dialogue references them", () => {
    const withoutRef = reflectGodotRepository(repo(WEEK3));
    expect(withoutRef.functions.map((fn) => fn.name)).not.toContain("set_volume");

    const withRef = reflectGodotRepository(
      repo(
        [
          "~ start",
          "\tdo Settings.set_volume(0.5)",
          "\tdo StoryState.add_tokens(1)",
          "\t=> END",
          "",
        ].join("\n")
      )
    );
    expect(withRef.singletons).toContain("Settings");
    expect(withRef.functions.map((fn) => fn.name)).toContain("set_volume");
  });

  it("keeps StoryState-style state functions and drops destructive lifecycle ones", () => {
    const result = reflectGodotRepository(repo(WEEK3));
    const names = result.functions.map((fn) => fn.name);
    expect(names).not.toContain("reset_run");
    expect(result.excludedMethods).toContain("reset_run");
  });

  it("collects the identifiers a .dialogue file actually touches", () => {
    const refs = collectDialogueReferences(repo(WEEK3));
    expect(refs.singletons.has("storystate")).toBe(true);
    expect(refs.functions.has("add_tokens")).toBe(true);
    expect(refs.functions.has("storystate.add_tokens")).toBe(true);
  });

  it("selects explicit shortcuts before reference-only or name-hinted singletons", () => {
    const metadata = parseGodotProjectMetadata(repo(WEEK3));
    const refs = collectDialogueReferences(
      repo('~ start\n\tdo Inventory.add_item("key")\n\t=> END\n')
    );
    const selected = selectDialogueStateSingletons(metadata, refs, ["Journal"]);
    expect(selected[0]).toBe("StoryState");
    expect(selected).toContain("Journal");
    expect(selected).not.toContain("Dialogue");
  });

  it("deduplicates pills and ranks referenced functions first", () => {
    const duplicated = [
      {
        name: "set_flag",
        singleton: "StoryState",
        role: "flag-action" as const,
        params: [],
        returnType: "void",
        docComment: "",
        isStatic: false,
      },
      {
        name: "add_tokens",
        singleton: "StoryState",
        role: "numeric-delta" as const,
        params: [],
        returnType: "void",
        docComment: "",
        isStatic: false,
      },
      {
        name: "set_flag",
        singleton: "StoryState",
        role: "flag-action" as const,
        params: [],
        returnType: "void",
        docComment: "",
        isStatic: false,
      },
    ];
    const repoFiles = repo(WEEK3);
    const pills = filterGameFunctionPills(duplicated, { repoFiles });
    expect(pills).toHaveLength(2);
    expect(pills[0]?.name).toBe("add_tokens");
  });
});
