/**
 * `characters.foliocast` — the workspace-wide character (speaker) registry.
 *
 * One Git-tracked JSON file lives in the dialogue root folder next to the
 * `.dialogue` scripts (and their `.folionote` sidecars). It stores the cast
 * list — names plus optional accent colour / portrait / bio hints — so the
 * whiteboard can offer a speaker dropdown instead of retyping. None of it is
 * ever emitted into a `.dialogue` file: Godot only ever sees the clean
 * speaker name on each line.
 *
 * Zero React imports: fully unit-testable, usable from drivers and the studio.
 */

export const CAST_EXTENSION = ".foliocast";
export const CAST_FILE_NAME = "characters.foliocast";
export const CAST_FORMAT_VERSION = 1 as const;

type BeatNodeLike = import("./ast/narrative-ast").BeatNode;

export interface CharacterConstant {
  id: string;
  /** The verbatim speaker string written into `.dialogue` lines. */
  name: string;
  /** Optional subtle accent hex for the card badge / dropdown dot. */
  color?: string;
  /** Optional asset-path hint (Godot portrait texture) — display metadata. */
  portrait?: string;
  /** Optional writer bio / voice note — never emitted into scripts. */
  notes?: string;
  /**
   * Optional Godot `StoryState` token child this speaker feeds
   * (`"gab"` / `"jas"`). `null`/omitted = not a token child (e.g. "Parent").
   * Unrecognized stored strings are preserved verbatim so validation can warn
   * instead of silently dropping writer data.
   */
  token_child_id?: string | null;
}

/** The only child ids the Godot `StoryState.add_tokens()` API understands. */
export type TokenChildId = "gab" | "jas";

/** Canonical StoryState token child choices rendered by cast UIs. */
export const TOKEN_CHILD_OPTIONS: ReadonlyArray<{
  id: TokenChildId;
  label: string;
}> = [
  { id: "gab", label: "Gab" },
  { id: "jas", label: "Jas" },
];

/** True when `value` is one of the recognized StoryState token child ids. */
export function isValidTokenChildId(value: unknown): value is TokenChildId {
  return value === "gab" || value === "jas";
}

/**
 * Normalizes a raw `token_child_id` value: trims strings, turns blank strings
 * into `null`, and leaves `undefined` untouched (legacy files without the key).
 */
export function normalizeTokenChildIdValue(
  raw: unknown
): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Resolves which StoryState token child a Question's speaker feeds, strictly
 * via the cast entry's explicit `token_child_id` mapping — never by guessing
 * from the speaker's name. Unknown / unmapped / blank values resolve to null.
 */
export function resolveTokenChildId(
  speaker: string | null | undefined,
  castEntries:
    | readonly Pick<CharacterConstant, "name" | "token_child_id">[]
    | null
    | undefined
): TokenChildId | null {
  if (typeof speaker !== "string" || !castEntries) return null;
  const target = normalizeCharacterName(speaker).toLowerCase();
  if (target === "") return null;
  for (const entry of castEntries) {
    if (normalizeCharacterName(entry.name).toLowerCase() !== target) continue;
    return isValidTokenChildId(entry.token_child_id)
      ? entry.token_child_id
      : null;
  }
  return null;
}

export interface CharacterRegistryFile {
  version: number;
  characters: CharacterConstant[];
}

/** Repo path of the registry inside a dialogue root dir ("" = repo root). */
export function getCastFilePath(dialogueDir: string): string {
  const clean = dialogueDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return clean === "" ? CAST_FILE_NAME : `${clean}/${CAST_FILE_NAME}`;
}

/** True when a repo path points at a cast registry file. */
export function isCastFilePath(path: string): boolean {
  return path.replace(/\\/g, "/").toLowerCase().endsWith(CAST_EXTENSION);
}

export function emptyCharacterRegistry(): CharacterRegistryFile {
  return { version: CAST_FORMAT_VERSION, characters: [] };
}

/** Trim + collapse inner whitespace; "" for names that can never be used. */
export function normalizeCharacterName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/**
 * Deterministic slug id from the name (lowercase alphanumerics + underscores),
 * with a numeric suffix when the slug is already taken in the registry.
 */
export function makeCharacterId(name: string, taken: Set<string>): string {
  const base =
    normalizeCharacterName(name)
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f]+/g, "_")
      .replace(/^_+|_+$/g, "") || "character";
  let id = base;
  let n = 2;
  while (taken.has(id)) {
    id = `${base}_${n}`;
    n += 1;
  }
  return id;
}

function validHexColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#[0-9a-fA-F]{3,8}$/.test(value)
    ? value
    : undefined;
}

/**
 * Tolerant parser: a missing, corrupt or foreign-shaped file degrades to an
 * empty registry instead of crashing the studio. Individual malformed
 * characters are skipped; valid siblings survive. Duplicate names collapse to
 * the first occurrence (name is the speaker contract in the scripts).
 */
export function parseCharacterRegistry(
  rawJson: string | null | undefined
): CharacterRegistryFile {
  if (rawJson === null || rawJson === undefined || rawJson.trim() === "") {
    return emptyCharacterRegistry();
  }
  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch {
    return emptyCharacterRegistry();
  }
  if (typeof data !== "object" || data === null) {
    return emptyCharacterRegistry();
  }
  const obj = data as Record<string, unknown>;
  const rawList = Array.isArray(obj.characters) ? obj.characters : [];
  const characters: CharacterConstant[] = [];
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  for (const raw of rawList) {
    if (typeof raw !== "object" || raw === null) continue;
    const c = raw as Record<string, unknown>;
    const name = typeof c.name === "string" ? normalizeCharacterName(c.name) : "";
    if (name === "" || typeof c.id !== "string" || c.id === "") continue;
    const key = name.toLowerCase();
    if (seenNames.has(key)) continue;
    let id = c.id;
    if (seenIds.has(id)) id = makeCharacterId(name, seenIds);
    const character: CharacterConstant = { id, name };
    const color = validHexColor(c.color);
    if (color !== undefined) character.color = color;
    if (typeof c.portrait === "string" && c.portrait !== "") {
      character.portrait = c.portrait;
    }
    if (typeof c.notes === "string" && c.notes !== "") {
      character.notes = c.notes;
    }
    // token_child_id: normalize blank/whitespace → null; preserve unknown
    // strings verbatim (validation warns instead of dropping writer data);
    // legacy files without the key stay undefined.
    const tokenChild = normalizeTokenChildIdValue(c.token_child_id);
    if (tokenChild !== undefined) character.token_child_id = tokenChild;
    seenNames.add(key);
    seenIds.add(id);
    characters.push(character);
  }
  return {
    version: typeof obj.version === "number" ? obj.version : CAST_FORMAT_VERSION,
    characters,
  };
}

/**
 * Deterministic serialization (fixed key order, 2-space indent) so unchanged
 * casts never produce Git churn and diffs stay readable.
 */
export function serializeCharacterRegistry(file: CharacterRegistryFile): string {
  const ordered = file.characters.map((c) => {
    const out: Record<string, unknown> = { id: c.id, name: c.name };
    if (c.color !== undefined) out.color = c.color;
    if (c.portrait !== undefined) out.portrait = c.portrait;
    if (c.notes !== undefined) out.notes = c.notes;
    if (typeof c.token_child_id === "string" && c.token_child_id.trim() !== "") {
      out.token_child_id = c.token_child_id.trim();
    }
    return out;
  });
  return `${JSON.stringify(
    { version: file.version, characters: ordered },
    null,
    2
  )}\n`;
}

export type AddCharacterResult =
  | { ok: true; registry: CharacterRegistryFile; character: CharacterConstant }
  | { ok: false; reason: "empty" | "duplicate" };

/** Case-insensitive duplicate guard against the existing cast. */
export function characterNameTaken(
  file: CharacterRegistryFile,
  name: string,
  exceptId?: string
): boolean {
  const key = normalizeCharacterName(name).toLowerCase();
  return file.characters.some(
    (c) => c.id !== exceptId && c.name.toLowerCase() === key
  );
}

export function addCharacter(
  file: CharacterRegistryFile,
  rawName: string,
  options?: {
    color?: string;
    portrait?: string;
    notes?: string;
    token_child_id?: string | null;
  }
): AddCharacterResult {
  const name = normalizeCharacterName(rawName);
  if (name === "") return { ok: false, reason: "empty" };
  if (characterNameTaken(file, name)) return { ok: false, reason: "duplicate" };
  const character: CharacterConstant = {
    id: makeCharacterId(name, new Set(file.characters.map((c) => c.id))),
    name,
  };
  if (options?.color !== undefined) character.color = options.color;
  if (options?.portrait !== undefined) character.portrait = options.portrait;
  if (options?.notes !== undefined) character.notes = options.notes;
  const tokenChild = normalizeTokenChildIdValue(options?.token_child_id);
  if (tokenChild !== undefined) character.token_child_id = tokenChild;
  return {
    ok: true,
    character,
    registry: { ...file, characters: [...file.characters, character] },
  };
}

/**
 * Renames a cast entry in place (duplicate-guarded). Script speakers are NOT
 * touched here — the UI offers an explicit, separate bulk rename step.
 */
export function renameCharacter(
  file: CharacterRegistryFile,
  id: string,
  rawName: string
): CharacterRegistryFile | null {
  const name = normalizeCharacterName(rawName);
  if (name === "") return null;
  const target = file.characters.find((c) => c.id === id);
  if (!target) return null;
  if (characterNameTaken(file, name, id)) return null;
  return {
    ...file,
    characters: file.characters.map((c) => (c.id === id ? { ...c, name } : c)),
  };
}

export function removeCharacter(
  file: CharacterRegistryFile,
  id: string
): CharacterRegistryFile {
  return { ...file, characters: file.characters.filter((c) => c.id !== id) };
}

/** Patch the optional metadata fields of a cast entry. */
export function updateCharacter(
  file: CharacterRegistryFile,
  id: string,
  patch: Partial<
    Pick<CharacterConstant, "color" | "portrait" | "notes" | "token_child_id">
  >
): CharacterRegistryFile {
  return {
    ...file,
    characters: file.characters.map((c) => {
      if (c.id !== id) return c;
      const next = { ...c };
      if (patch.color !== undefined) next.color = patch.color;
      if (patch.portrait !== undefined) next.portrait = patch.portrait;
      if (patch.notes !== undefined) next.notes = patch.notes;
      if (patch.token_child_id !== undefined) {
        next.token_child_id = normalizeTokenChildIdValue(patch.token_child_id);
      }
      return next;
    }),
  };
}

export interface SpeakerOption {
  name: string;
  /** True when the name comes from the Cast registry (vs. used in-script). */
  fromRegistry: boolean;
  color?: string;
}

/**
 * Dropdown source: every registered character first (registry order), then
 * any speaker already used in the active script that the cast does not cover
 * yet — so free-typed one-off speakers never disappear from the list.
 * Comparison and de-duplication are case-insensitive; the registry spelling
 * wins whenever both sides carry the name.
 */
export function getSpeakerOptions(
  registry: CharacterRegistryFile | undefined,
  existingSpeakers: readonly string[]
): SpeakerOption[] {
  const options: SpeakerOption[] = [];
  const seen = new Set<string>();
  for (const c of registry?.characters ?? []) {
    if (seen.has(c.name.toLowerCase())) continue;
    seen.add(c.name.toLowerCase());
    options.push(
      c.color !== undefined
        ? { name: c.name, fromRegistry: true, color: c.color }
        : { name: c.name, fromRegistry: true }
    );
  }
  for (const raw of existingSpeakers) {
    const name = normalizeCharacterName(raw);
    if (name === "" || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    options.push({ name, fromRegistry: false });
  }
  return options;
}

/** Case-insensitive union of speaker-name lists, first spelling wins. */
export function mergeSpeakerNames(
  ...lists: Array<readonly string[]>
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const raw of list) {
      const name = normalizeCharacterName(raw);
      if (name === "" || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
}

/**
 * Every non-empty speaker string currently written in a parsed script file —
 * the "In this script" fallback source so one-off speakers stay selectable
 * even before they join the cast.
 */
export function collectFileSpeakers(file: {
  sections: readonly { body: readonly BeatNodeLike[] }[];
}): string[] {
  const names: string[] = [];
  const walk = (beats: readonly BeatNodeLike[]): void => {
    for (const beat of beats) {
      if (beat.kind === "dialogue_line") {
        if (beat.speaker.trim() !== "") names.push(beat.speaker);
      } else if (beat.kind === "choice_hub") {
        for (const option of beat.options) walk(option.body);
      } else if (beat.kind === "condition") {
        for (const branch of beat.branches) walk(branch.body);
      }
    }
  };
  for (const section of file.sections) walk(section.body);
  return names;
}

/** True when the live registry differs from the last synced remote JSON. */
export function characterRegistryDirty(
  registry: CharacterRegistryFile | undefined,
  baseline: string | undefined
): boolean {
  const hasCast = !!registry && registry.characters.length > 0;
  if (!hasCast) {
    // An emptied/absent registry counts as a change only when GitHub has a
    // file to remove.
    return baseline !== undefined;
  }
  return serializeCharacterRegistry(registry) !== baseline;
}

/** One dialogue_line whose speaker matches `nameKey` (trimmed, lowercase). */
function isMatchingSpeaker(speaker: string, nameKey: string): boolean {
  return speaker.trim().toLowerCase() === nameKey;
}

/**
 * Count dialogue lines across a set of parsed script files that currently use
 * `name` as their speaker. Powers the sidebar's rename/delete impact copy.
 */
export function countSpeakerUsage(files: readonly {
  sections: readonly { body: readonly BeatNodeLike[] }[];
}[], name: string): number {
  const key = name.trim().toLowerCase();
  let total = 0;
  for (const file of files) {
    total += collectFileSpeakers(file).filter(
      (s) => s.trim().toLowerCase() === key
    ).length;
  }
  return total;
}

/**
 * Rewrite `dialogue_line.speaker` across a whole script file (all sections,
 * including bodies nested in choices/conditions), replacing every case-insensitive
 * match of `oldName` with `newName`. Returns the SAME object reference when
 * nothing matched, so untouched files stay memo-stable. Pure: never mutates the
 * input, and never touches anything but speaker strings — text, tags, UIDs and
 * spans pass through untouched, so re-emitting stays byte-identical elsewhere.
 */
export function replaceSpeakerInFile<F extends {
  sections: readonly { body: BeatNodeLike[] }[];
}>(file: F, oldName: string, newName: string): F {
  const key = oldName.trim().toLowerCase();
  if (key === "" || newName.trim() === "") return file;

  const mapBeats = (beats: readonly BeatNodeLike[]): BeatNodeLike[] => {
    let touched = false;
    const out = beats.map((beat) => {
      if (beat.kind === "dialogue_line") {
        if (isMatchingSpeaker(beat.speaker, key)) {
          touched = true;
          return { ...beat, speaker: newName };
        }
        return beat;
      }
      if (beat.kind === "choice_hub") {
        let optsTouched = false;
        const options = beat.options.map((option) => {
          const body = mapBeats(option.body);
          if (body === option.body) return option;
          optsTouched = true;
          return { ...option, body };
        });
        if (optsTouched) {
          touched = true;
          return { ...beat, options };
        }
        return beat;
      }
      if (beat.kind === "condition") {
        let branchTouched = false;
        const branches = beat.branches.map((branch) => {
          const body = mapBeats(branch.body);
          if (body === branch.body) return branch;
          branchTouched = true;
          return { ...branch, body };
        });
        if (branchTouched) {
          touched = true;
          return { ...beat, branches };
        }
        return beat;
      }
      return beat;
    });
    return touched ? out : (beats as BeatNodeLike[]);
  };

  let fileTouched = false;
  const sections = file.sections.map((section) => {
    const body = mapBeats(section.body);
    if (body === section.body) return section;
    fileTouched = true;
    return { ...section, body };
  });
  return fileTouched ? ({ ...file, sections } as F) : file;
}
