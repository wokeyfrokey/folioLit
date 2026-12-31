/**
 * Shared rebuild of `project.files` from a freshly pulled workspace.
 *
 * The initial connect (`ConnectRepoModal`) and the branch switch / pull-latest
 * flows all end in the same step: parse every pulled `.dialogue` blob into a
 * dialect `ScriptFileAST` keyed by repoPath. Extracted so switching branches
 * can NEVER invent a second, subtly-different hydration path.
 */
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import type { PulledWorkspace } from "@core/ports/repository-driver.port";
import { parseFolioNoteFile } from "@core/folionote";
import { parseCharacterRegistry } from "@core/characters";
import { parseFolioMap } from "@core/foliomap";
import { parseLineTags } from "@core/line-tags";
import {
  parseThoughtFormulasWithStatus,
  serializeThoughtFormulas,
} from "@core/thought-formulas";

/**
 * Project-level Thought Connections sync fields from a pull.
 * Always returns explicit keys so switching to a branch without
 * `thought_formulas.folioformula` clears the prior branch's state cleanly.
 */
export function buildProjectThoughtFormulas(
  pulled: Pick<PulledWorkspace, "thoughtFormulas" | "existingTresMeta">
): {
  thoughtFormulas: NarrativeProjectAST["thoughtFormulas"];
  thoughtFormulasBaseline: string | undefined;
  thoughtFormulasParseError: string | undefined;
  existingTresMeta: NarrativeProjectAST["existingTresMeta"];
} {
  if (pulled.thoughtFormulas !== undefined) {
    const { doc: parsed, error } = parseThoughtFormulasWithStatus(
      pulled.thoughtFormulas
    );
    if (error) {
      return {
        thoughtFormulas: undefined,
        thoughtFormulasBaseline: pulled.thoughtFormulas,
        thoughtFormulasParseError: error,
        existingTresMeta: pulled.existingTresMeta,
      };
    }
    return {
      thoughtFormulas: parsed,
      thoughtFormulasBaseline: serializeThoughtFormulas(parsed),
      thoughtFormulasParseError: undefined,
      existingTresMeta: pulled.existingTresMeta,
    };
  }
  return {
    thoughtFormulas: undefined,
    thoughtFormulasBaseline: undefined,
    thoughtFormulasParseError: undefined,
    existingTresMeta: pulled.existingTresMeta,
  };
}

/**
 * Project-level cast sync fields from a pull: parse the raw `.foliocast`
 * blob (tolerant) and keep the verbatim text as the rebase baseline. No blob
 * at all → no fields set (absent = "GitHub has no cast file yet").
 */
export function buildProjectCast(pulled: Pick<PulledWorkspace, "characterRegistry">): {
  characterRegistry?: NarrativeProjectAST["characterRegistry"];
  characterRegistryBaseline?: string;
} {
  const raw = pulled.characterRegistry;
  if (raw === undefined) return {};
  return {
    characterRegistry: parseCharacterRegistry(raw),
    characterRegistryBaseline: raw,
  };
}

/**
 * Project-level structured line-tags sync fields from a pull: parse the raw
 * `tags.foliotags` JSON (tolerant) and retain the verbatim text as baseline.
 */
export function buildProjectLineTags(pulled: Pick<PulledWorkspace, "lineTags">): {
  lineTags?: NarrativeProjectAST["lineTags"];
  lineTagsBaseline?: string;
} {
  const raw = pulled.lineTags;
  if (raw === undefined) return {};
  return {
    lineTags: parseLineTags(raw),
    lineTagsBaseline: raw,
  };
}

/**
 * Project-level story-map sync fields from a pull: parse every raw
 * `.foliomap` blob (tolerant per file) and keep the verbatim texts as the
 * rebase baselines. No blobs at all → fields unset (absent = "GitHub has no
 * maps yet").
 */
export function buildProjectFolioMaps(
  pulled: Pick<PulledWorkspace, "folioMaps">
): {
  folioMaps?: NarrativeProjectAST["folioMaps"];
  folioMapsBaseline?: NarrativeProjectAST["folioMapsBaseline"];
} {
  const raws = pulled.folioMaps;
  if (!raws || Object.keys(raws).length === 0) return {};
  const docs: Record<string, ReturnType<typeof parseFolioMap>> = {};
  const baselines: Record<string, string> = {};
  for (const [path, raw] of Object.entries(raws)) {
    docs[path] = parseFolioMap(raw, path);
    baselines[path] = raw;
  }
  return { folioMaps: docs, folioMapsBaseline: baselines };
}

export function buildFilesFromPull(
  dialect: DialectDriver,
  pulled: PulledWorkspace
): NarrativeProjectAST["files"] {
  const files: NarrativeProjectAST["files"] = {};
  for (const blob of pulled.files) {
    const folder = pulled.folders.find((f) => f.slug === blob.folderSlug);
    const fileId = blob.repoPath;
    const parsed = dialect.parseFile({
      fileId,
      folderId: folder?.id ?? "__default__",
      folderSlug: blob.folderSlug,
      fileName: blob.fileName,
      repoPath: blob.repoPath,
      baseBlobSha: blob.blobSha,
      rawText: blob.rawText,
    });
    // Hydrate the sticky-note sidecar if the repo ships one for this script.
    const noteRaw = pulled.folioNotes?.[blob.repoPath];
    files[fileId] =
      noteRaw !== undefined
        ? {
            ...parsed,
            folioNotes: parseFolioNoteFile(noteRaw, blob.repoPath),
            folioNotesBaseline: noteRaw,
          }
        : parsed;
  }
  return files;
}
