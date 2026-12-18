/**
 * `.folionote` — the per-script sticky-note sidecar resource.
 *
 * A script `a/b/intro.dialogue` owns `a/b/intro.folionote`: pretty-printed,
 * deterministic JSON holding every sticky note's text and canvas position.
 * The `.dialogue` file itself stays 100% clean for Godot Dialogue Manager —
 * nothing here is ever emitted into it.
 *
 * Zero React imports: fully unit-testable, usable from drivers and the studio.
 */

export const FOLIONOTE_EXTENSION = ".folionote";
export const FOLIONOTE_FORMAT_VERSION = 1 as const;

export interface FolioNote {
  id: string;
  /** Whiteboard canvas coordinates (React Flow node space). */
  x: number;
  y: number;
  text: string;
  /** Optional visual tint; the canvas falls back to its default when absent. */
  color?: string;
  /** Optional width/height overrides for writers who resize notes. */
  width?: number;
  height?: number;
  /** ISO timestamp of the last edit. */
  updatedAt?: string;
}

export interface FolioNoteFile {
  version: number;
  /** Repo path of the companion `.dialogue` script, e.g. "dialogue/intro.dialogue". */
  scriptRef: string;
  notes: FolioNote[];
}

/**
 * Maps a script repo path to its sidecar path:
 * `path/to/foo.dialogue` → `path/to/foo.folionote`.
 */
export function getNoteFilePath(dialoguePath: string): string {
  const clean = dialoguePath.replace(/\\/g, "/");
  if (clean.toLowerCase().endsWith(".dialogue")) {
    return clean.slice(0, -".dialogue".length) + FOLIONOTE_EXTENSION;
  }
  return `${clean}${FOLIONOTE_EXTENSION}`;
}

/** Reverse mapping: sidecar path → script path (null when not a sidecar). */
export function getScriptPathFromNote(notePath: string): string | null {
  const clean = notePath.replace(/\\/g, "/");
  if (!clean.toLowerCase().endsWith(FOLIONOTE_EXTENSION)) return null;
  return clean.slice(0, -FOLIONOTE_EXTENSION.length) + ".dialogue";
}

export function emptyFolioNoteFile(scriptRef: string): FolioNoteFile {
  return { version: FOLIONOTE_FORMAT_VERSION, scriptRef, notes: [] };
}

function numOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Tolerant parser: a missing, corrupt, or foreign-shaped file degrades to an
 * empty note list instead of crashing the canvas. Individual malformed notes
 * are skipped; valid siblings survive.
 */
export function parseFolioNoteFile(
  rawJson: string | null | undefined,
  fallbackScriptRef: string
): FolioNoteFile {
  if (rawJson === null || rawJson === undefined || rawJson.trim() === "") {
    return emptyFolioNoteFile(fallbackScriptRef);
  }
  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch {
    return emptyFolioNoteFile(fallbackScriptRef);
  }
  if (typeof data !== "object" || data === null) {
    return emptyFolioNoteFile(fallbackScriptRef);
  }
  const obj = data as Record<string, unknown>;
  const rawNotes = Array.isArray(obj.notes) ? obj.notes : [];
  const notes: FolioNote[] = [];
  for (const raw of rawNotes) {
    if (typeof raw !== "object" || raw === null) continue;
    const n = raw as Record<string, unknown>;
    if (typeof n.id !== "string" || typeof n.text !== "string") continue;
    const note: FolioNote = {
      id: n.id,
      x: numOr(n.x, 0),
      y: numOr(n.y, 0),
      text: n.text,
    };
    if (typeof n.color === "string") note.color = n.color;
    if (typeof n.width === "number" && Number.isFinite(n.width)) note.width = n.width;
    if (typeof n.height === "number" && Number.isFinite(n.height)) note.height = n.height;
    if (typeof n.updatedAt === "string") note.updatedAt = n.updatedAt;
    notes.push(note);
  }
  return {
    version:
      typeof obj.version === "number" ? obj.version : FOLIONOTE_FORMAT_VERSION,
    scriptRef:
      typeof obj.scriptRef === "string" && obj.scriptRef !== ""
        ? obj.scriptRef
        : fallbackScriptRef,
    notes,
  };
}

/**
 * Deterministic serialization (fixed key order, 2-space indent) so unchanged
 * notes never produce Git churn and diffs stay readable.
 */
export function serializeFolioNoteFile(file: FolioNoteFile): string {
  const ordered = file.notes.map((note) => {
    const out: Record<string, unknown> = {
      id: note.id,
      x: note.x,
      y: note.y,
      text: note.text,
    };
    if (note.color !== undefined) out.color = note.color;
    if (note.width !== undefined) out.width = note.width;
    if (note.height !== undefined) out.height = note.height;
    if (note.updatedAt !== undefined) out.updatedAt = note.updatedAt;
    return out;
  });
  return `${JSON.stringify(
    { version: file.version, scriptRef: file.scriptRef, notes: ordered },
    null,
    2
  )}\n`;
}

/**
 * Points a note file at its script's current path (used by sidebar/folder
 * renames so the sidecar's `scriptRef` never goes stale).
 */
export function withScriptRef(file: FolioNoteFile, newScriptRef: string): FolioNoteFile {
  return file.scriptRef === newScriptRef ? file : { ...file, scriptRef: newScriptRef };
}

/** True when the sidecar content differs from its last synced baseline. */
export function folioNotesDirty(
  file: FolioNoteFile | undefined,
  baseline: string | undefined,
  scriptRef: string
): boolean {
  if (!file || file.notes.length === 0) {
    // Nothing (or an emptied-out note list) vs. a remote sidecar that exists
    // only counts as dirty when there WAS synced content to remove.
    return baseline !== undefined;
  }
  return serializeFolioNoteFile(withScriptRef(file, scriptRef)) !== baseline;
}
