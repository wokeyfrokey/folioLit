import { z } from "zod";

export const FunctionRoleSchema = z.enum([
  "numeric-delta",
  "keyed-delta",
  "flag-action",
  "event-action",
  "zero-arg-trigger",
  "condition-query",
]);
export type FunctionRole = z.infer<typeof FunctionRoleSchema>;

export const FunctionParamSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  defaultValue: z.string().optional(),
  knownKeys: z.array(z.string()).optional(),
});
export type FunctionParam = z.infer<typeof FunctionParamSchema>;

export const ReflectedFunctionSchema = z.object({
  name: z.string().min(1),
  singleton: z.string().min(1),
  role: FunctionRoleSchema,
  params: z.array(FunctionParamSchema),
  returnType: z.string().default("void"),
  docComment: z.string().default(""),
  isStatic: z.boolean().default(false),
  /** Repository path the symbol was reflected from (used to drop `addons/`). */
  sourcePath: z.string().optional(),
});
export type ReflectedFunction = z.infer<typeof ReflectedFunctionSchema>;

export const ReflectedVariableSchema = z.object({
  name: z.string().min(1),
  singleton: z.string().min(1),
  type: z.string().min(1),
  defaultValue: z.string().optional(),
  docComment: z.string().default(""),
});
export type ReflectedVariable = z.infer<typeof ReflectedVariableSchema>;

export const ReflectedApiContractSchema = z.object({
  singletons: z.array(z.string()),
  functions: z.array(ReflectedFunctionSchema),
  variables: z.array(ReflectedVariableSchema),
  knownFlags: z.array(z.string()),
  knownEvents: z.array(z.string()),
  excludedMethods: z.array(z.string()).default([
    "reset",
    "reset_run",
    "clear",
    "wipe",
    "delete",
    "erase",
  ]),
});
export type ReflectedApiContract = z.infer<typeof ReflectedApiContractSchema>;

export const CharacterPortraitRuleSchema = z.object({
  speaker: z.string().min(1),
  allowedExpressions: z.array(z.string()),
  disabledExpressions: z.array(z.string()).default([]),
  portraitBasePath: z.string().optional(),
});
export type CharacterPortraitRule = z.infer<typeof CharacterPortraitRuleSchema>;

export const ProjectSchemaSchema = z.object({
  schemaVersion: z.string().default("1.0.0"),
  targetDialogueDir: z.string().min(1),
  maxLineLength: z.number().int().positive().default(180),
  excludedMethods: z
    .array(z.string())
    .default(["reset", "reset_run", "clear", "wipe", "delete", "erase"]),
  characters: z.array(CharacterPortraitRuleSchema).default([]),
  /**
   * Explicitly tagged dialogue-state autoload singletons (e.g. `StoryState`).
   * Supplements `project.godot`'s `state_autoload_shortcuts` so a project can
   * opt scripts in without a config file.
   */
  stateAutoloadShortcuts: z.array(z.string()).optional(),
  apiContract: ReflectedApiContractSchema.optional(),
});
export type ProjectSchema = z.infer<typeof ProjectSchemaSchema>;

export const DiagnosticSeveritySchema = z.enum(["error", "warning", "info"]);
export type DiagnosticSeverity = z.infer<typeof DiagnosticSeveritySchema>;

export const DiagnosticCodeSchema = z.enum([
  "DM001",
  "DM002",
  "DM003",
  "DM004",
  "DM005",
  "DM101",
  "DM102",
  "DM103",
  "DM104",
  "DM105",
]);
export type DiagnosticCode = z.infer<typeof DiagnosticCodeSchema>;

export const LintDiagnosticSchema = z.object({
  code: DiagnosticCodeSchema,
  severity: DiagnosticSeveritySchema,
  message: z.string().min(1),
  repoPath: z.string().min(1),
  line: z.number().int().min(0),
  nodeUid: z.string().optional(),
  quickFixLabel: z.string().optional(),
});
export type LintDiagnostic = z.infer<typeof LintDiagnosticSchema>;

export const DiffLineSchema = z.object({
  kind: z.enum(["context", "add", "remove"]),
  oldLineNumber: z.number().int().positive().nullable(),
  newLineNumber: z.number().int().positive().nullable(),
  content: z.string(),
});
export type DiffLine = z.infer<typeof DiffLineSchema>;

export const DiffHunkSchema = z.object({
  id: z.string().min(1),
  oldStart: z.number().int().min(0),
  oldLines: z.number().int().min(0),
  newStart: z.number().int().min(0),
  newLines: z.number().int().min(0),
  header: z.string(),
  lines: z.array(DiffLineSchema),
  affectedNodeUids: z.array(z.string()).default([]),
});
export type DiffHunk = z.infer<typeof DiffHunkSchema>;

export const FileDiffSummarySchema = z.object({
  repoPath: z.string().min(1),
  status: z.enum(["modified", "added", "deleted", "unchanged"]),
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
  hunks: z.array(DiffHunkSchema),
});
export type FileDiffSummary = z.infer<typeof FileDiffSummarySchema>;
