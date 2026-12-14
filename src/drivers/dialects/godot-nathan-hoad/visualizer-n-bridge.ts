import { z } from "zod";
import type { CharacterPortraitRule, ProjectSchema } from "@core/ast/schema-contract";

/**
 * Optional `visualizer_n_schema.json` bridge.
 *
 * VisualizerN exports a project configuration describing characters, their
 * portrait expressions, stats and flags. The studio consumes it read-only to
 * hydrate guardrail dropdowns; it is the ONLY non-`.dialogue` artifact this
 * dialect is ever allowed to write back into `targetDialogueDir`.
 */
export const VISUALIZER_N_SCHEMA_FILENAME = "visualizer_n_schema.json" as const;

export const VisualizerNCharacterSchema = z
  .object({
    name: z.string().min(1),
    expressions: z.array(z.string()).default([]),
    disabledExpressions: z.array(z.string()).default([]),
    portraitBasePath: z.string().optional(),
  })
  .passthrough();
export type VisualizerNCharacter = z.infer<typeof VisualizerNCharacterSchema>;

export const VisualizerNStatSchema = z
  .object({
    name: z.string().min(1),
    defaultValue: z.number().optional(),
  })
  .passthrough();
export type VisualizerNStat = z.infer<typeof VisualizerNStatSchema>;

export const VisualizerNSchemaSchema = z
  .object({
    schemaVersion: z.string().default("1.0.0"),
    characters: z.array(VisualizerNCharacterSchema).default([]),
    stats: z.array(VisualizerNStatSchema).default([]),
    flags: z.array(z.string()).default([]),
  })
  .passthrough();
export type VisualizerNSchema = z.infer<typeof VisualizerNSchemaSchema>;

/**
 * Imports and validates a VisualizerN export. Accepts both the canonical
 * `characters` / `stats` keys and common `actors` / `variables` aliases so a
 * slightly older VisualizerN export still hydrates the studio.
 */
export function parseVisualizerNSchema(jsonText: string): VisualizerNSchema {
  const decoded: unknown = JSON.parse(jsonText);
  return VisualizerNSchemaSchema.parse(normalizeVisualizerDocument(decoded));
}

/** Serializes a schema back to `visualizer_n_schema.json` bytes (LF, 2-space). */
export function exportVisualizerNSchema(schema: VisualizerNSchema): string {
  const ordered = {
    schemaVersion: schema.schemaVersion,
    characters: schema.characters,
    stats: schema.stats,
    flags: schema.flags,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** Converts VisualizerN characters into engine-agnostic portrait rules. */
export function visualizerCharactersToPortraitRules(
  schema: VisualizerNSchema
): CharacterPortraitRule[] {
  return schema.characters.map((character) => {
    const rule: CharacterPortraitRule = {
      speaker: character.name,
      allowedExpressions: [...character.expressions],
      disabledExpressions: [...character.disabledExpressions],
    };
    if (character.portraitBasePath !== undefined) {
      rule.portraitBasePath = character.portraitBasePath;
    }
    return rule;
  });
}

/**
 * Merges a VisualizerN export into a `ProjectSchema` without mutating the
 * incoming schema (UI state and Zod contracts stay immutable).
 */
export function applyVisualizerNSchema(
  projectSchema: ProjectSchema,
  visualizerSchema: VisualizerNSchema
): ProjectSchema {
  const portraitRules = visualizerCharactersToPortraitRules(visualizerSchema);
  const bySpeaker = new Map<string, CharacterPortraitRule>();
  for (const rule of projectSchema.characters) {
    bySpeaker.set(rule.speaker.toLowerCase(), rule);
  }
  for (const rule of portraitRules) {
    bySpeaker.set(rule.speaker.toLowerCase(), rule);
  }
  return {
    ...projectSchema,
    characters: Array.from(bySpeaker.values()),
  };
}

function normalizeVisualizerDocument(
  value: unknown
): Record<string, unknown> {
  const record = asRecord(value) ?? {};
  const charactersSource =
    arrayOf(record["characters"]) ?? arrayOf(record["actors"]) ?? [];
  const statsSource =
    arrayOf(record["stats"]) ?? arrayOf(record["variables"]) ?? [];
  const flagsSource = arrayOf(record["flags"]) ?? [];

  const characters: Record<string, unknown>[] = [];
  for (const entry of charactersSource) {
    const character = asRecord(entry);
    if (!character) {
      continue;
    }
    const name =
      asString(character["name"]) ??
      asString(character["speaker"]) ??
      asString(character["id"]);
    if (name === null) {
      continue;
    }
    const normalized: Record<string, unknown> = {
      ...character,
      name,
      expressions:
        stringArray(character["expressions"]) ??
        stringArray(character["allowedExpressions"]) ??
        [],
      disabledExpressions:
        stringArray(character["disabledExpressions"]) ?? [],
    };
    const portraitBasePath =
      asString(character["portraitBasePath"]) ??
      asString(character["portrait_base_path"]);
    if (portraitBasePath !== null) {
      normalized["portraitBasePath"] = portraitBasePath;
    }
    characters.push(normalized);
  }

  const stats: Record<string, unknown>[] = [];
  for (const entry of statsSource) {
    const stat = asRecord(entry);
    if (!stat) {
      continue;
    }
    const name = asString(stat["name"]) ?? asString(stat["id"]);
    if (name === null) {
      continue;
    }
    stats.push({ ...stat, name });
  }

  return {
    schemaVersion:
      asString(record["schemaVersion"]) ?? asString(record["version"]) ?? "1.0.0",
    characters,
    stats,
    flags: stringArray(flagsSource) ?? [],
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function arrayOf(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function stringArray(value: unknown): string[] | null {
  const array = arrayOf(value);
  if (!array) {
    return null;
  }
  const strings = array.filter((entry): entry is string => typeof entry === "string");
  return strings.length > 0 ? strings : null;
}
