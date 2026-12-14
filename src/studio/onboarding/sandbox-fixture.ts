import {
  DEFAULT_FOLDER_ID,
  createCustomFolder,
  createDefaultFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema, ReflectedApiContract } from "@core/ast/schema-contract";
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
    "\telse",
    "\t\tJas [#Surprised]: You're empty-handed?",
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
  };

  project = createCustomFolder(project, "WEEK 1 DIALOGUE", "week_1");
  return project;
}
