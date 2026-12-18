import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  createDefaultFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedApiContract } from "@core/ast/schema-contract";
import {
  CAST_FORMAT_VERSION,
  serializeCharacterRegistry,
  type CharacterRegistryFile,
} from "@core/characters";
import { driverRegistry } from "@core/registry/driver-registry";

export const SANDBOX_API_CONTRACT: ReflectedApiContract = {
  singletons: ["StoryState"],
  functions: [
    {
      name: "add_gab_tokens",
      singleton: "StoryState",
      role: "numeric-delta",
      params: [{ name: "amount", type: "int", defaultValue: "1" }],
      returnType: "void",
      docComment: "Grants or removes conversation tokens.",
      isStatic: true,
    },
    {
      name: "add_jas_trust",
      singleton: "StoryState",
      role: "numeric-delta",
      params: [{ name: "amount", type: "int", defaultValue: "1" }],
      returnType: "void",
      docComment: "Adjusts Jas's trust level.",
      isStatic: false,
    },
    {
      name: "set_flag",
      singleton: "StoryState",
      role: "flag-action",
      params: [{ name: "flag_name", type: "String" }],
      returnType: "void",
      docComment: "Sets a persistent story flag.",
      isStatic: false,
    },
    {
      name: "record_mistake",
      singleton: "StoryState",
      role: "keyed-delta",
      params: [
        { name: "key", type: "String" },
        { name: "weight", type: "int", defaultValue: "1" },
      ],
      returnType: "void",
      docComment: "Records a player dialogue mistake.",
      isStatic: false,
    },
    {
      name: "has_flag",
      singleton: "StoryState",
      role: "condition-query",
      params: [{ name: "flag_name", type: "String" }],
      returnType: "bool",
      docComment: "Checks if a story flag is set.",
      isStatic: false,
    },
  ],
  variables: [
    {
      name: "gab_tokens",
      singleton: "StoryState",
      type: "int",
      defaultValue: "0",
      docComment: "Current conversation tokens.",
    },
    {
      name: "jas_trust",
      singleton: "StoryState",
      type: "int",
      defaultValue: "0",
      docComment: "Jas trust score.",
    },
  ],
  knownFlags: ["met_parent", "unlocked_library", "jas_ally"],
  knownEvents: ["bell_rang"],
  excludedMethods: ["reset", "reset_run", "clear", "wipe", "delete", "erase"],
};

export const SANDBOX_SCHEMA: ProjectSchema = {
  schemaVersion: "1.0.0",
  targetDialogueDir: "Resources/Dialogue Scripts",
  maxLineLength: 180,
  excludedMethods: ["reset", "reset_run", "clear", "wipe", "delete", "erase"],
  characters: [
    {
      speaker: "Parent",
      allowedExpressions: ["Base", "Concerned"],
      disabledExpressions: ["Happy"],
      portraitBasePath: "Assets/Portraits/Parent",
    },
    {
      speaker: "Jas",
      allowedExpressions: ["Base", "Smirk", "Surprised"],
      disabledExpressions: [],
      portraitBasePath: "Assets/Portraits/Jas",
    },
  ],
  apiContract: SANDBOX_API_CONTRACT,
};

/**
 * Sandbox cast list (`characters.foliocast` equivalent) — seeded from the
 * host project's schema speakers so the dropdown is never empty.
 */
export const SANDBOX_CAST: CharacterRegistryFile = {
  version: CAST_FORMAT_VERSION,
  characters: [
    { id: "parent", name: "Parent", portrait: "Assets/Portraits/Parent" },
    { id: "jas", name: "Jas", portrait: "Assets/Portraits/Jas" },
  ],
};

/**
 * Non-narrative repository files the sandbox "pulled" from the host project:
 * engine metadata plus the Dialogue Manager addon the writer should never see
 * in `GAME FUNCTIONS`.
 */
export const SANDBOX_METADATA_FILES: Record<string, string> = {
  "project.godot": [
    "[application]",
    'config/name="FolioLit Sandbox"',
    'dialogue_manager/runtime/state_autoload_shortcuts=PackedStringArray("StoryState")',
    "",
    "[autoload]",
    'StoryState="*res://scripts/story_state.gd"',
    'Settings="*res://scripts/settings.gd"',
    'Dialogue="*res://addons/dialogue_manager/dialogue_manager.gd"',
    "",
  ].join("\n"),
  "scripts/story_state.gd": [
    "extends Node",
    "",
    "var gab_tokens: int = 0",
    "var jas_trust: int = 0",
    "",
    "func add_tokens(amount: int = 1) -> void:",
    "\tgab_tokens += amount",
    "",
    "func set_flag(flag_name: String) -> void:",
    "\tpass",
    "",
    "func has_flag(flag_name: String) -> bool:",
    "\treturn false",
    "",
    "func record_mistake(key: String, weight: int = 1) -> void:",
    "\tpass",
    "",
    "func get_flag(flag_name: String) -> Variant:",
    "\treturn null",
    "",
  ].join("\n"),
  "scripts/settings.gd": [
    "extends Node",
    "",
    "var master_volume: float = 1.0",
    "",
    "func set_volume(value: float) -> void:",
    "\tpass",
    "",
  ].join("\n"),
  "addons/dialogue_manager/plugin.cfg": '[plugin]\nname="Dialogue Manager"\nversion="4.2.2"\n',
  "addons/dialogue_manager/dialogue_manager.gd": [
    "extends Node",
    "",
    "func get_next_dialogue_line(filename: String, line_id: String = \"\") -> DialogueLine:",
    "\treturn null",
    "",
    "func show_dialogue_balloon(dialogue: DialogueResource, first_id: String = \"\") -> void:",
    "\tpass",
    "",
    "func reseed_randomizer(tag: String, seed_value: int) -> void:",
    "\tpass",
    "",
  ].join("\n"),
};

export function createSandboxProject(): NarrativeProjectAST {
  const dialect = driverRegistry.getActiveDialect();

  const introRaw = [
    "~ start",
    "\tParent [#Base]: Welcome back. Did you talk to Jas yet?",
    "\t- Yes, we spoke briefly. => jas_branch",
    "\t- Not yet. => END",
    "",
    "~ jas_branch",
    "\tif StoryState.gab_tokens >= 1",
    "\t\tJas [#Smirk]: Good, you brought tokens.",
    "\t\tdo StoryState.add_jas_trust(1)",
    "\telif StoryState.has_flag(\"jas_ally\")",
    "\t\tJas [#Base]: You still vouch for me?",
    "\telse",
    "\t\tJas [#Surprised]: You're empty-handed?",
    "\t=> END",
    "",
    "~ courtyard",
    "\tNarrator: The courtyard hums with afternoon light.",
    "\t- Offer the token. => give_token",
    "\t- Stay quiet. => stay_quiet",
    "\t- Change the subject. => start",
    "",
    "~ give_token",
    "\tdo StoryState.add_gab_tokens(-1)",
    "\tJas [#Smirk]: That was reckless. I like it.",
    "\t=> END",
    "",
    "~ stay_quiet",
    "\tJas [#Base]: Nothing to say, then.",
    "\t=> END",
    "",
  ].join("\n");

  const week1Raw = [
    "~ morning_bell",
    "\tNarrator: The hallway bell rings across the courtyard.",
    '\tdo StoryState.set_flag("met_parent")',
    "\t=> END",
    "",
  ].join("\n");

  const introFile = dialect.parseFile({
    fileId: "sandbox_intro",
    folderId: DEFAULT_FOLDER_ID,
    folderSlug: "",
    fileName: "Intro.dialogue",
    repoPath: "Resources/Dialogue Scripts/Intro.dialogue",
    baseBlobSha: null,
    rawText: introRaw,
  });

  const week1File = dialect.parseFile({
    fileId: "sandbox_w1_bell",
    folderId: "week_1",
    folderSlug: "WEEK 1 DIALOGUE",
    fileName: "MorningBell.dialogue",
    repoPath: "Resources/Dialogue Scripts/WEEK 1 DIALOGUE/MorningBell.dialogue",
    baseBlobSha: null,
    rawText: week1Raw,
  });

  let project: NarrativeProjectAST = {
    projectId: "sandbox-local",
    repoSlug: "local/sandbox",
    branch: "main",
    baseCommitSha: null,
    targetDialogueDir: "Resources/Dialogue Scripts",
    folders: [createDefaultFolder()],
    files: {
      sandbox_intro: introFile,
      sandbox_w1_bell: week1File,
    },
    metadataFiles: SANDBOX_METADATA_FILES,
    // The sandbox ships a synced cast mirroring its schema speakers (baseline
    // = exact serialization, so it never inflates the "unpublished" counts).
    characterRegistry: SANDBOX_CAST,
    characterRegistryBaseline: serializeCharacterRegistry(SANDBOX_CAST),
  };

  project = createCustomFolder(project, "WEEK 1 DIALOGUE", "week_1");
  return project;
}
