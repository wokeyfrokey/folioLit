/**
 * `tags.foliotags` — repo-global structured dialogue tag registry & live workspace index.
 *
 * Pure, React-free domain module (zero React, DOM, or `src/drivers/` imports).
 * Serialization is deterministic (fixed key order, 2-space JSON, trailing newline)
 * so unchanged files never produce Git churn — same contract as `characters.foliocast`,
 * `.folionote`, and `.foliomap`.
 */
import type {
  BeatNode,
  ScriptFileAST,
  TagEntry,
} from "./ast/narrative-ast";
import type { DialectDriver } from "./ports/dialect-driver.port";
import type { ThoughtFormulasDocument } from "./thought-formulas";

export const LINE_TAGS_EXTENSION = ".foliotags";
export const LINE_TAGS_FILE_NAME = "tags.foliotags";
export const LINE_TAGS_FORMAT_VERSION = 1 as const;

export const TAG_TYPE_COLORS = [
  "violet",
  "amber",
  "emerald",
  "sky",
  "rose",
  "indigo",
  "teal",
  "slate",
] as const;

export type TagTypeColor = (typeof TAG_TYPE_COLORS)[number];

export interface LineTagType {
  id: string;
  key: string;
  label: string;
  color?: string;
  description?: string;
  builtIn?: boolean;
}

export interface LineTagPreset {
  id: string;
  typeKey: string | null;
  value: string;
  description?: string;
}

export interface LineTagsDocument {
  version: 1;
  types: LineTagType[];
  tags: LineTagPreset[];
}

export interface ParsedLineTag {
  typeKey: string | null;
  value: string;
  raw: string;
}

export interface TagScriptOccurrence {
  fileId: string;
  filePath: string;
  fileName: string;
  sectionTitle: string | null;
  beatUid: string;
  lineNumber: number;
  preview: string;
  rawTag: string;
}

export interface WorkspaceTagTypeStats {
  key: string;
  type: LineTagType | null;
  isUnregistered: boolean;
  presetCount: number;
  occurrenceCount: number;
  scriptCount: number;
  filePaths: string[];
}

export interface WorkspaceTagInventoryEntry {
  raw: string;
  typeKey: string | null;
  value: string;
  preset: LineTagPreset | null;
  type: LineTagType | null;
  status: "canonical" | "in_scripts" | "unregistered_type";
  occurrenceCount: number;
  scriptCount: number;
  occurrences: TagScriptOccurrence[];
}

export interface WorkspaceTagInventory {
  types: WorkspaceTagTypeStats[];
  tags: WorkspaceTagInventoryEntry[];
  suggestionsByType: Record<string, string[]>;
  plainSuggestions: string[];
}

const VALID_TYPE_KEY_RE = /^[a-z0-9_-]+$/;
const INVALID_VALUE_CHARS_RE = /[\[\]#:]/;

const DEFAULT_TAG_TYPES: readonly LineTagType[] = [
  {
    id: "type_keyword",
    key: "keyword",
    label: "Keyword",
    color: "violet",
    description: "Thought connection or unlockable keyword tag",
    builtIn: true,
  },
  {
    id: "type_expression",
    key: "expression",
    label: "Expression",
    color: "amber",
    description: "Character facial expression or emotional cue",
    builtIn: true,
  },
  {
    id: "type_sfx",
    key: "sfx",
    label: "SFX",
    color: "emerald",
    description: "Sound effect trigger for this line",
    builtIn: true,
  },
  {
    id: "type_portrait",
    key: "portrait",
    label: "Portrait",
    color: "sky",
    description: "Portrait sprite or pose override",
    builtIn: true,
  },
  {
    id: "type_anim",
    key: "anim",
    label: "Animation",
    color: "rose",
    description: "Character or camera animation cue",
    builtIn: true,
  },
];

/* ── Path & document helpers ────────────────────────────────────────────── */

export function isLineTagsPath(path: string): boolean {
  const norm = path.replace(/\\/g, "/");
  return /(?:^|\/)tags\.foliotags$/i.test(norm);
}

export function getLineTagsFilePath(dialogueDir = ""): string {
  const norm = dialogueDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return norm ? `${norm}/${LINE_TAGS_FILE_NAME}` : LINE_TAGS_FILE_NAME;
}

export function createDefaultLineTagsDocument(): LineTagsDocument {
  return {
    version: LINE_TAGS_FORMAT_VERSION,
    types: DEFAULT_TAG_TYPES.map((t) => ({ ...t })),
    tags: [],
  };
}

function cleanOptionalText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function makeUniqueId(
  existingIds: ReadonlySet<string>,
  prefix: string,
  seed: string
): string {
  const slug = seed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = `${prefix}_${slug || "item"}`;
  if (!existingIds.has(base)) return base;
  let i = 2;
  while (existingIds.has(`${base}_${i}`)) i += 1;
  return `${base}_${i}`;
}

/* ── Key & tag normalization ────────────────────────────────────────────── */

export function normalizeTagTypeKey(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || !VALID_TYPE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

export function validateTagTypeKey(
  raw: string,
  existingKeys: readonly string[],
  ignoreKey?: string | null
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Tag type key can't be empty.";
  const normalized = normalizeTagTypeKey(trimmed);
  if (!normalized) {
    return "Use lowercase letters, numbers, hyphens, or underscores only (no spaces, [, ], #, or :).";
  }
  const ignore = ignoreKey ? ignoreKey.trim().toLowerCase() : null;
  const duplicate = existingKeys.some((k) => {
    const lk = k.trim().toLowerCase();
    return lk === normalized && (ignore === null || lk !== ignore);
  });
  if (duplicate) {
    return `Tag type "${normalized}" already exists.`;
  }
  return null;
}

export function sanitizeTagValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (INVALID_VALUE_CHARS_RE.test(trimmed)) return null;
  return trimmed;
}

export function parseLineTag(raw: string): ParsedLineTag {
  let clean = raw.trim();
  if (clean.startsWith("[#") && clean.endsWith("]")) {
    clean = clean.slice(2, -1).trim();
  } else if (clean.startsWith("#")) {
    clean = clean.slice(1).trim();
  }
  const colonIdx = clean.indexOf(":");
  if (colonIdx > 0) {
    const prefix = clean.slice(0, colonIdx);
    const rest = clean.slice(colonIdx + 1).trim();
    const typeKey = normalizeTagTypeKey(prefix);
    if (typeKey && rest.length > 0) {
      return { typeKey, value: rest, raw: `${typeKey}:${rest}` };
    }
  }
  return { typeKey: null, value: clean, raw: clean };
}

export function formatLineTag(
  typeKey: string | null,
  value: string
): string | null {
  const cleanValue = sanitizeTagValue(value);
  if (!cleanValue) return null;
  if (typeKey === null || typeKey.trim() === "") {
    return cleanValue;
  }
  const cleanType = normalizeTagTypeKey(typeKey);
  if (!cleanType) return null;
  return `${cleanType}:${cleanValue}`;
}

export function tagEntryToRaw(tag: { key: string; value: string }): string {
  const key = tag.key.trim();
  const value = tag.value.trim();
  return value.length > 0 ? `${key}:${value}` : key;
}

export function rawToTagParts(raw: string): { key: string; value: string } {
  const parsed = parseLineTag(raw);
  if (parsed.typeKey !== null) {
    return { key: parsed.typeKey, value: parsed.value };
  }
  return { key: parsed.value, value: "" };
}

/* ── Serialization & tolerant parsing ───────────────────────────────────── */

export function parseLineTags(raw: string | null | undefined): LineTagsDocument {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return createDefaultLineTagsDocument();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createDefaultLineTagsDocument();
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return createDefaultLineTagsDocument();
  }
  const obj = parsed as Record<string, unknown>;

  let types: LineTagType[];
  if (Array.isArray(obj.types)) {
    types = [];
    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    for (const item of obj.types) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.key !== "string") continue;
      const key = normalizeTagTypeKey(rec.key);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      const rawId =
        typeof rec.id === "string" && rec.id.trim() !== ""
          ? rec.id.trim()
          : `type_${key}`;
      const id = seenIds.has(rawId)
        ? makeUniqueId(seenIds, "type", key)
        : rawId;
      seenIds.add(id);
      const label =
        typeof rec.label === "string" && rec.label.trim() !== ""
          ? rec.label.trim()
          : key.charAt(0).toUpperCase() + key.slice(1);
      const color = cleanOptionalText(rec.color);
      const description = cleanOptionalText(rec.description);
      const builtIn = rec.builtIn === true;
      const entry: LineTagType = { id, key, label };
      if (color) entry.color = color;
      if (description) entry.description = description;
      if (builtIn) entry.builtIn = true;
      types.push(entry);
    }
  } else {
    types = DEFAULT_TAG_TYPES.map((t) => ({ ...t }));
  }

  const tags: LineTagPreset[] = [];
  if (Array.isArray(obj.tags)) {
    const seenIds = new Set<string>();
    const seenRaw = new Set<string>();
    for (const item of obj.tags) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.value !== "string") continue;
      const typeKey =
        rec.typeKey === null || rec.typeKey === undefined || rec.typeKey === ""
          ? null
          : typeof rec.typeKey === "string"
            ? normalizeTagTypeKey(rec.typeKey)
            : null;
      if (
        rec.typeKey !== null &&
        rec.typeKey !== undefined &&
        rec.typeKey !== "" &&
        typeKey === null
      ) {
        continue;
      }
      const value = sanitizeTagValue(rec.value);
      if (!value) continue;
      const formatted = formatLineTag(typeKey, value);
      if (!formatted) continue;
      const dedupe = formatted.toLowerCase();
      if (seenRaw.has(dedupe)) continue;
      seenRaw.add(dedupe);
      const rawId =
        typeof rec.id === "string" && rec.id.trim() !== ""
          ? rec.id.trim()
          : makeUniqueId(seenIds, "tag", formatted);
      const id = seenIds.has(rawId)
        ? makeUniqueId(seenIds, "tag", formatted)
        : rawId;
      seenIds.add(id);
      const description = cleanOptionalText(rec.description);
      const entry: LineTagPreset = { id, typeKey, value };
      if (description) entry.description = description;
      tags.push(entry);
    }
  }

  return {
    version: LINE_TAGS_FORMAT_VERSION,
    types,
    tags,
  };
}

export function serializeLineTags(doc: LineTagsDocument): string {
  const out = {
    version: LINE_TAGS_FORMAT_VERSION,
    types: doc.types.map((t) => {
      const entry: LineTagType = {
        id: t.id,
        key: t.key,
        label: t.label,
      };
      const color = cleanOptionalText(t.color);
      const description = cleanOptionalText(t.description);
      if (color) entry.color = color;
      if (description) entry.description = description;
      if (t.builtIn === true) entry.builtIn = true;
      return entry;
    }),
    tags: doc.tags.map((tag) => {
      const entry: LineTagPreset = {
        id: tag.id,
        typeKey: tag.typeKey,
        value: tag.value,
      };
      const description = cleanOptionalText(tag.description);
      if (description) entry.description = description;
      return entry;
    }),
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/* ── Pure LineTagsDocument mutations ────────────────────────────────────── */

export function addTagType(
  doc: LineTagsDocument,
  input: { key: string; label: string; color?: string; description?: string }
): { doc: LineTagsDocument; type: LineTagType | null; error: string | null } {
  const error = validateTagTypeKey(
    input.key,
    doc.types.map((t) => t.key)
  );
  if (error) return { doc, type: null, error };
  const key = normalizeTagTypeKey(input.key)!;
  const label =
    input.label.trim() || key.charAt(0).toUpperCase() + key.slice(1);
  const existingIds = new Set(doc.types.map((t) => t.id));
  const type: LineTagType = {
    id: makeUniqueId(existingIds, "type", key),
    key,
    label,
  };
  const color = cleanOptionalText(input.color);
  const description = cleanOptionalText(input.description);
  if (color) type.color = color;
  if (description) type.description = description;
  return {
    doc: { ...doc, types: [...doc.types, type] },
    type,
    error: null,
  };
}

export function updateTagType(
  doc: LineTagsDocument,
  id: string,
  patch: { key?: string; label?: string; color?: string; description?: string }
): {
  doc: LineTagsDocument;
  oldKey: string | null;
  newKey: string | null;
  error: string | null;
} {
  const current = doc.types.find((t) => t.id === id);
  if (!current) {
    return { doc, oldKey: null, newKey: null, error: "Tag type not found." };
  }
  const oldKey = current.key;
  let newKey = oldKey;
  if (patch.key !== undefined) {
    const err = validateTagTypeKey(
      patch.key,
      doc.types.map((t) => t.key),
      oldKey
    );
    if (err) return { doc, oldKey, newKey: null, error: err };
    newKey = normalizeTagTypeKey(patch.key)!;
  }
  const label =
    patch.label !== undefined
      ? patch.label.trim() || current.label
      : current.label;
  const color =
    patch.color !== undefined ? cleanOptionalText(patch.color) : current.color;
  const description =
    patch.description !== undefined
      ? cleanOptionalText(patch.description)
      : current.description;

  const updatedType: LineTagType = {
    id: current.id,
    key: newKey,
    label,
  };
  if (color) updatedType.color = color;
  if (description) updatedType.description = description;
  if (current.builtIn) updatedType.builtIn = true;

  const types = doc.types.map((t) => (t.id === id ? updatedType : t));
  const tags =
    newKey !== oldKey
      ? doc.tags.map((tag) =>
          tag.typeKey === oldKey ? { ...tag, typeKey: newKey } : tag
        )
      : doc.tags;

  return {
    doc: { ...doc, types, tags },
    oldKey,
    newKey,
    error: null,
  };
}

export function deleteTagType(
  doc: LineTagsDocument,
  id: string,
  options?: { removePresets?: boolean }
): { doc: LineTagsDocument; removed: LineTagType | null } {
  const removed = doc.types.find((t) => t.id === id) ?? null;
  if (!removed) return { doc, removed: null };
  const removePresets = options?.removePresets !== false;
  const types = doc.types.filter((t) => t.id !== id);
  const tags = removePresets
    ? doc.tags.filter((tag) => tag.typeKey !== removed.key)
    : doc.tags;
  return { doc: { ...doc, types, tags }, removed };
}

export function addTagPreset(
  doc: LineTagsDocument,
  input: { typeKey: string | null; value: string; description?: string }
): { doc: LineTagsDocument; preset: LineTagPreset | null; error: string | null } {
  const typeKey =
    input.typeKey === null || input.typeKey.trim() === ""
      ? null
      : normalizeTagTypeKey(input.typeKey);
  if (
    input.typeKey !== null &&
    input.typeKey.trim() !== "" &&
    typeKey === null
  ) {
    return { doc, preset: null, error: "Invalid tag type key." };
  }
  const value = sanitizeTagValue(input.value);
  if (!value) {
    return {
      doc,
      preset: null,
      error: "Tag value can't be empty or contain [, ], #, or :.",
    };
  }
  const formatted = formatLineTag(typeKey, value)!;
  if (
    doc.tags.some(
      (t) => (formatLineTag(t.typeKey, t.value) ?? "").toLowerCase() === formatted.toLowerCase()
    )
  ) {
    return {
      doc,
      preset: null,
      error: `Tag "${formatted}" is already registered.`,
    };
  }
  const existingIds = new Set(doc.tags.map((t) => t.id));
  const preset: LineTagPreset = {
    id: makeUniqueId(existingIds, "tag", formatted),
    typeKey,
    value,
  };
  const description = cleanOptionalText(input.description);
  if (description) preset.description = description;
  return {
    doc: { ...doc, tags: [...doc.tags, preset] },
    preset,
    error: null,
  };
}

export function updateTagPreset(
  doc: LineTagsDocument,
  id: string,
  patch: { typeKey?: string | null; value?: string; description?: string }
): {
  doc: LineTagsDocument;
  oldRaw: string | null;
  newRaw: string | null;
  error: string | null;
} {
  const current = doc.tags.find((t) => t.id === id);
  if (!current) {
    return { doc, oldRaw: null, newRaw: null, error: "Tag preset not found." };
  }
  const oldRaw = formatLineTag(current.typeKey, current.value);
  const nextTypeKey =
    patch.typeKey === undefined
      ? current.typeKey
      : patch.typeKey === null || patch.typeKey.trim() === ""
        ? null
        : normalizeTagTypeKey(patch.typeKey);
  if (
    patch.typeKey !== undefined &&
    patch.typeKey !== null &&
    patch.typeKey.trim() !== "" &&
    nextTypeKey === null
  ) {
    return { doc, oldRaw, newRaw: null, error: "Invalid tag type key." };
  }
  const nextValue =
    patch.value === undefined ? current.value : sanitizeTagValue(patch.value);
  if (!nextValue) {
    return {
      doc,
      oldRaw,
      newRaw: null,
      error: "Tag value can't be empty or contain [, ], #, or :.",
    };
  }
  const newRaw = formatLineTag(nextTypeKey, nextValue)!;
  const dup = doc.tags.some(
    (t) =>
      t.id !== id &&
      (formatLineTag(t.typeKey, t.value) ?? "").toLowerCase() ===
        newRaw.toLowerCase()
  );
  if (dup) {
    return {
      doc,
      oldRaw,
      newRaw: null,
      error: `Tag "${newRaw}" is already registered.`,
    };
  }
  const description =
    patch.description !== undefined
      ? cleanOptionalText(patch.description)
      : current.description;
  const nextPreset: LineTagPreset = {
    id: current.id,
    typeKey: nextTypeKey,
    value: nextValue,
  };
  if (description) nextPreset.description = description;
  return {
    doc: {
      ...doc,
      tags: doc.tags.map((t) => (t.id === id ? nextPreset : t)),
    },
    oldRaw,
    newRaw,
    error: null,
  };
}

export function deleteTagPreset(
  doc: LineTagsDocument,
  id: string
): { doc: LineTagsDocument; removed: LineTagPreset | null } {
  const removed = doc.tags.find((t) => t.id === id) ?? null;
  if (!removed) return { doc, removed: null };
  return {
    doc: { ...doc, tags: doc.tags.filter((t) => t.id !== id) },
    removed,
  };
}

/* ── Live workspace tag inventory ───────────────────────────────────────── */

function isInternalIdTag(tag: TagEntry): boolean {
  return tag.key.trim().toLowerCase() === "id";
}

function makePreview(speaker: string, text: string): string {
  const cleanText = text.replace(/\s+/g, " ").trim();
  const base = speaker.trim() ? `${speaker.trim()}: ${cleanText}` : cleanText;
  return base.length > 84 ? `${base.slice(0, 81)}…` : base;
}

export function extractDialogueTagsByFile(
  files: Readonly<Record<string, ScriptFileAST>> | readonly ScriptFileAST[]
): Record<string, TagScriptOccurrence[]> {
  const list = Array.isArray(files) ? files : Object.values(files);
  const byFile: Record<string, TagScriptOccurrence[]> = {};

  for (const file of list) {
    if (file.pendingDelete) continue;
    const occurrences: TagScriptOccurrence[] = [];

    const walkBeats = (
      beats: readonly BeatNode[],
      sectionTitle: string | null
    ): void => {
      for (const beat of beats) {
        if (beat.kind === "dialogue_line") {
          for (const tag of beat.tags) {
            if (isInternalIdTag(tag)) continue;
            const rawTag = tagEntryToRaw(tag);
            if (!rawTag) continue;
            occurrences.push({
              fileId: file.fileId,
              filePath: file.repoPath,
              fileName: file.fileName,
              sectionTitle,
              beatUid: beat.uid,
              lineNumber: beat.span.startLine || 1,
              preview: makePreview(beat.speaker, beat.text),
              rawTag,
            });
          }
        } else if (beat.kind === "choice_hub") {
          for (const option of beat.options) {
            for (const tag of option.tags) {
              if (isInternalIdTag(tag)) continue;
              const rawTag = tagEntryToRaw(tag);
              if (!rawTag) continue;
              occurrences.push({
                fileId: file.fileId,
                filePath: file.repoPath,
                fileName: file.fileName,
                sectionTitle,
                beatUid: beat.uid,
                lineNumber: option.span.startLine || beat.span.startLine || 1,
                preview: makePreview("", `- ${option.text}`),
                rawTag,
              });
            }
            walkBeats(option.body, sectionTitle);
          }
        } else if (beat.kind === "condition") {
          for (const branch of beat.branches) {
            walkBeats(branch.body, sectionTitle);
          }
        }
      }
    };

    for (const section of file.sections) {
      walkBeats(section.body, section.title);
    }
    if (occurrences.length > 0) {
      byFile[file.repoPath] = occurrences;
    }
  }

  return byFile;
}

export function buildWorkspaceTagInventory(
  doc: LineTagsDocument,
  dialogueTagsByFile: Readonly<Record<string, readonly TagScriptOccurrence[]>>,
  thoughtFormulas?: ThoughtFormulasDocument | null
): WorkspaceTagInventory {
  const registeredByKey = new Map<string, LineTagType>();
  for (const t of doc.types) {
    registeredByKey.set(t.key.toLowerCase(), t);
  }

  const tagMap = new Map<
    string,
    {
      raw: string;
      typeKey: string | null;
      value: string;
      preset: LineTagPreset | null;
      occurrences: TagScriptOccurrence[];
    }
  >();

  // 1) Seed canonical presets from tags.foliotags.
  for (const preset of doc.tags) {
    const raw = formatLineTag(preset.typeKey, preset.value);
    if (!raw) continue;
    const id = raw.toLowerCase();
    tagMap.set(id, {
      raw,
      typeKey: preset.typeKey,
      value: preset.value,
      preset,
      occurrences: [],
    });
  }

  // 2) Merge live script occurrences.
  const typeOccurrences = new Map<string, TagScriptOccurrence[]>();
  for (const occurrences of Object.values(dialogueTagsByFile)) {
    for (const occ of occurrences) {
      const parsed = parseLineTag(occ.rawTag);
      if (!parsed.value) continue;
      const canonicalKey = parsed.raw.toLowerCase();
      let entry = tagMap.get(canonicalKey);
      if (!entry) {
        entry = {
          raw: parsed.raw,
          typeKey: parsed.typeKey,
          value: parsed.value,
          preset: null,
          occurrences: [],
        };
        tagMap.set(canonicalKey, entry);
      }
      entry.occurrences.push(occ);

      if (parsed.typeKey !== null) {
        const list = typeOccurrences.get(parsed.typeKey);
        if (list) list.push(occ);
        else typeOccurrences.set(parsed.typeKey, [occ]);
      }
    }
  }

  // 3) Per-type stats (registered first in doc order, then unregistered alphabetically).
  const presetCountByType = new Map<string, number>();
  for (const preset of doc.tags) {
    if (preset.typeKey !== null) {
      presetCountByType.set(
        preset.typeKey,
        (presetCountByType.get(preset.typeKey) ?? 0) + 1
      );
    }
  }

  const buildTypeStat = (
    key: string,
    type: LineTagType | null
  ): WorkspaceTagTypeStats => {
    const occs = typeOccurrences.get(key) ?? [];
    const files = Array.from(new Set(occs.map((o) => o.filePath))).sort();
    return {
      key,
      type,
      isUnregistered: type === null,
      presetCount: presetCountByType.get(key) ?? 0,
      occurrenceCount: occs.length,
      scriptCount: files.length,
      filePaths: files,
    };
  };

  const types: WorkspaceTagTypeStats[] = doc.types.map((t) =>
    buildTypeStat(t.key, t)
  );
  const unregisteredKeys = Array.from(typeOccurrences.keys())
    .filter((k) => !registeredByKey.has(k.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  for (const key of unregisteredKeys) {
    types.push(buildTypeStat(key, null));
  }

  // 4) Unified tag list + autocomplete suggestion lists.
  const tags: WorkspaceTagInventoryEntry[] = [];
  const suggestSets = new Map<string, Map<string, string>>();
  const plainSuggest = new Map<string, string>();
  const addSuggestion = (typeKey: string | null, value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const lk = trimmed.toLowerCase();
    if (typeKey === null) {
      if (!plainSuggest.has(lk)) plainSuggest.set(lk, trimmed);
      return;
    }
    let map = suggestSets.get(typeKey);
    if (!map) {
      map = new Map();
      suggestSets.set(typeKey, map);
    }
    if (!map.has(lk)) map.set(lk, trimmed);
  };

  for (const item of tagMap.values()) {
    const type =
      item.typeKey !== null
        ? registeredByKey.get(item.typeKey.toLowerCase()) ?? null
        : null;
    const status: WorkspaceTagInventoryEntry["status"] =
      item.typeKey !== null && type === null
        ? "unregistered_type"
        : item.preset !== null
          ? "canonical"
          : "in_scripts";
    const scriptCount = new Set(item.occurrences.map((o) => o.filePath)).size;
    tags.push({
      raw: item.raw,
      typeKey: item.typeKey,
      value: item.value,
      preset: item.preset,
      type,
      status,
      occurrenceCount: item.occurrences.length,
      scriptCount,
      occurrences: item.occurrences,
    });
    addSuggestion(item.typeKey, item.value);
  }

  // Include Thought IDs from thought_formulas.folioformula under `keyword`.
  for (const thought of thoughtFormulas?.thoughts ?? []) {
    if (thought.thought_id.trim()) {
      addSuggestion("keyword", thought.thought_id.trim());
    }
  }

  tags.sort((a, b) => {
    const ta = a.typeKey ?? "~plain";
    const tb = b.typeKey ?? "~plain";
    return ta.localeCompare(tb) || a.value.localeCompare(b.value);
  });

  const suggestionsByType: Record<string, string[]> = {};
  for (const [typeKey, map] of suggestSets) {
    suggestionsByType[typeKey] = Array.from(map.values()).sort((a, b) =>
      a.localeCompare(b)
    );
  }
  const plainSuggestions = Array.from(plainSuggest.values()).sort((a, b) =>
    a.localeCompare(b)
  );

  return { types, tags, suggestionsByType, plainSuggestions };
}

/* ── CST-safe AST cascade helpers (zero regex over prose) ───────────────── */

function dirtySpan(span: BeatNode["span"]): BeatNode["span"] {
  return { ...span, dirty: true };
}

function dedupeTagEntries(tags: TagEntry[]): TagEntry[] {
  const seen = new Set<string>();
  const out: TagEntry[] = [];
  for (const tag of tags) {
    const key = tagEntryToRaw(tag).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function rewriteFileTags(
  file: ScriptFileAST,
  transformTags: (tags: readonly TagEntry[]) => { tags: TagEntry[]; changed: boolean }
): ScriptFileAST {
  let fileTouched = false;

  const mapBeats = (beats: readonly BeatNode[]): BeatNode[] => {
    let listTouched = false;
    const out = beats.map((beat) => {
      if (beat.kind === "dialogue_line") {
        const res = transformTags(beat.tags);
        if (!res.changed) return beat;
        listTouched = true;
        return {
          ...beat,
          tags: res.tags,
          span: dirtySpan(beat.span),
        };
      }
      if (beat.kind === "choice_hub") {
        let optTouched = false;
        const options = beat.options.map((option) => {
          const tagRes = transformTags(option.tags);
          const body = mapBeats(option.body);
          if (!tagRes.changed && body === option.body) return option;
          optTouched = true;
          return {
            ...option,
            tags: tagRes.changed ? tagRes.tags : option.tags,
            body,
            span: tagRes.changed ? dirtySpan(option.span) : option.span,
          };
        });
        if (!optTouched) return beat;
        listTouched = true;
        return {
          ...beat,
          options,
          span: dirtySpan(beat.span),
        };
      }
      if (beat.kind === "condition") {
        let branchTouched = false;
        const branches = beat.branches.map((branch) => {
          const body = mapBeats(branch.body);
          if (body === branch.body) return branch;
          branchTouched = true;
          return { ...branch, body };
        });
        if (!branchTouched) return beat;
        listTouched = true;
        return { ...beat, branches };
      }
      return beat;
    });
    return listTouched ? out : (beats as BeatNode[]);
  };

  const sections = file.sections.map((section) => {
    const body = mapBeats(section.body);
    if (body === section.body) return section;
    fileTouched = true;
    return { ...section, body };
  });

  if (!fileTouched) return file;
  return {
    ...file,
    sections,
    dirty: true,
  };
}

export function renameTagTypeInFile(
  file: ScriptFileAST,
  oldKey: string,
  newKey: string
): ScriptFileAST {
  const from = normalizeTagTypeKey(oldKey);
  const to = normalizeTagTypeKey(newKey);
  if (!from || !to || from === to) return file;
  return rewriteFileTags(file, (tags) => {
    let changed = false;
    const mapped = tags.map((tag) => {
      if (tag.value.length > 0 && tag.key.trim().toLowerCase() === from) {
        changed = true;
        return { key: to, value: tag.value, raw: "" };
      }
      return tag;
    });
    if (!changed) return { tags: tags as TagEntry[], changed: false };
    return { tags: dedupeTagEntries(mapped), changed: true };
  });
}

export function stripTagTypeInFile(
  file: ScriptFileAST,
  typeKey: string
): ScriptFileAST {
  const target = normalizeTagTypeKey(typeKey);
  if (!target) return file;
  return rewriteFileTags(file, (tags) => {
    const kept = tags.filter(
      (tag) => !(tag.value.length > 0 && tag.key.trim().toLowerCase() === target)
    );
    if (kept.length === tags.length) {
      return { tags: tags as TagEntry[], changed: false };
    }
    return { tags: kept, changed: true };
  });
}

function matchesRawTag(tag: TagEntry, wanted: ParsedLineTag): boolean {
  const current = parseLineTag(tagEntryToRaw(tag));
  if (wanted.typeKey !== null) {
    return (
      current.typeKey === wanted.typeKey &&
      current.value.toLowerCase() === wanted.value.toLowerCase()
    );
  }
  return (
    current.typeKey === null &&
    current.value.toLowerCase() === wanted.value.toLowerCase()
  );
}

export function renameTagInFile(
  file: ScriptFileAST,
  oldRawTag: string,
  newRawTag: string
): ScriptFileAST {
  const from = parseLineTag(oldRawTag);
  const to = parseLineTag(newRawTag);
  if (!from.value || !to.value) return file;
  const nextParts = rawToTagParts(to.raw);
  if (
    from.typeKey === to.typeKey &&
    from.value === to.value
  ) {
    return file;
  }
  return rewriteFileTags(file, (tags) => {
    let changed = false;
    const mapped = tags.map((tag) => {
      if (matchesRawTag(tag, from)) {
        changed = true;
        return { key: nextParts.key, value: nextParts.value, raw: "" };
      }
      return tag;
    });
    if (!changed) return { tags: tags as TagEntry[], changed: false };
    return { tags: dedupeTagEntries(mapped), changed: true };
  });
}

export function removeTagInFile(
  file: ScriptFileAST,
  rawTag: string
): ScriptFileAST {
  const wanted = parseLineTag(rawTag);
  if (!wanted.value) return file;
  return rewriteFileTags(file, (tags) => {
    const kept = tags.filter((tag) => !matchesRawTag(tag, wanted));
    if (kept.length === tags.length) {
      return { tags: tags as TagEntry[], changed: false };
    }
    return { tags: kept, changed: true };
  });
}

function applyAcrossScripts(
  dialogueContentsByPath: Readonly<Record<string, string>>,
  transform: (file: ScriptFileAST) => ScriptFileAST,
  dialect: DialectDriver
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [repoPath, rawText] of Object.entries(dialogueContentsByPath)) {
    const fileName = repoPath.split("/").pop() ?? repoPath;
    const parsed = dialect.parseFile({
      fileId: repoPath,
      folderId: "__default__",
      folderSlug: "",
      fileName,
      repoPath,
      baseBlobSha: null,
      rawText,
    });
    const next = transform(parsed);
    out[repoPath] =
      next === parsed ? rawText : dialect.emitNonDestructiveFile(next);
  }
  return out;
}

export function renameTagTypeAcrossScripts(
  dialogueContentsByPath: Readonly<Record<string, string>>,
  oldKey: string,
  newKey: string,
  dialect: DialectDriver
): Record<string, string> {
  return applyAcrossScripts(
    dialogueContentsByPath,
    (file) => renameTagTypeInFile(file, oldKey, newKey),
    dialect
  );
}

export function stripTagTypeAcrossScripts(
  dialogueContentsByPath: Readonly<Record<string, string>>,
  typeKey: string,
  dialect: DialectDriver
): Record<string, string> {
  return applyAcrossScripts(
    dialogueContentsByPath,
    (file) => stripTagTypeInFile(file, typeKey),
    dialect
  );
}

export function renameTagAcrossScripts(
  dialogueContentsByPath: Readonly<Record<string, string>>,
  oldRawTag: string,
  newRawTag: string,
  dialect: DialectDriver
): Record<string, string> {
  return applyAcrossScripts(
    dialogueContentsByPath,
    (file) => renameTagInFile(file, oldRawTag, newRawTag),
    dialect
  );
}

export function removeTagAcrossScripts(
  dialogueContentsByPath: Readonly<Record<string, string>>,
  rawTag: string,
  dialect: DialectDriver
): Record<string, string> {
  return applyAcrossScripts(
    dialogueContentsByPath,
    (file) => removeTagInFile(file, rawTag),
    dialect
  );
}
