import type {
  BeatNode,
  NarrativeProjectAST,
  ScriptFileAST,
  TitleSectionNode,
} from "../ast/narrative-ast";

export interface MergeConflict {
  filePath: string;
  nodeUid: string;
  upstreamText: string;
  localText: string;
}

export interface ThreeWayFileMergeResult {
  mergedFile: ScriptFileAST;
  conflicts: MergeConflict[];
  autoRebased: boolean;
}

export interface ThreeWayProjectMergeResult {
  mergedFiles: Record<string, ScriptFileAST>;
  conflicts: MergeConflict[];
  autoRebasedPaths: string[];
}

function serializeSection(section: TitleSectionNode): string {
  return JSON.stringify([
    section.span.rawText,
    ...section.body.map((b) => b.span.rawText),
  ]);
}

function mergeBeats(
  filePath: string,
  baseBeats: readonly BeatNode[],
  remoteBeats: readonly BeatNode[],
  localBeats: readonly BeatNode[]
): { merged: BeatNode[]; conflicts: MergeConflict[]; autoRebased: boolean } {
  const baseByUid = new Map(baseBeats.map((b) => [b.uid, b]));
  const remoteByUid = new Map(remoteBeats.map((b) => [b.uid, b]));

  const merged: BeatNode[] = [];
  const conflicts: MergeConflict[] = [];
  let autoRebased = false;
  const handledUids = new Set<string>();

  for (let i = 0; i < localBeats.length; i++) {
    const localBeat = localBeats[i]!;
    handledUids.add(localBeat.uid);
    const baseBeat = baseByUid.get(localBeat.uid) ?? baseBeats[i];
    const remoteBeat = remoteByUid.get(localBeat.uid) ?? remoteBeats[i];
    if (remoteBeat) {
      handledUids.add(remoteBeat.uid);
    }

    const baseText = baseBeat?.span.rawText ?? "";
    const remoteText = remoteBeat?.span.rawText ?? "";
    const localText = localBeat.span.rawText;

    if (remoteText === localText) {
      merged.push(localBeat);
    } else if (remoteText === baseText) {
      // Only local changed
      merged.push(localBeat);
    } else if (localText === baseText) {
      // Only remote changed -> auto-rebase
      if (remoteBeat) {
        merged.push(remoteBeat);
        autoRebased = true;
      }
    } else {
      // Both remote and local modified the exact same beat differently
      conflicts.push({
        filePath,
        nodeUid: localBeat.uid,
        upstreamText: remoteText,
        localText,
      });
      merged.push(localBeat);
    }
  }

  // Append any new beats added only in remote
  for (const remoteBeat of remoteBeats) {
    if (!handledUids.has(remoteBeat.uid) && !baseByUid.has(remoteBeat.uid)) {
      merged.push(remoteBeat);
      autoRebased = true;
    }
  }

  return { merged, conflicts, autoRebased };
}

/**
 * Reconciles a single ScriptFileAST across base, remote (upstream HEAD), and local (Studio).
 * Non-overlapping `~ title` sections and non-overlapping beats auto-rebase cleanly.
 */
export function mergeScriptFileThreeWay(
  baseFile: ScriptFileAST | undefined,
  remoteFile: ScriptFileAST | undefined,
  localFile: ScriptFileAST | undefined
): ThreeWayFileMergeResult | null {
  if (!remoteFile && !localFile) {
    return null;
  }
  if (!remoteFile && localFile) {
    return { mergedFile: localFile, conflicts: [], autoRebased: false };
  }
  if (remoteFile && !localFile) {
    return { mergedFile: remoteFile, conflicts: [], autoRebased: true };
  }

  // Both remoteFile and localFile exist
  const remote = remoteFile!;
  const local = localFile!;
  const baseSectionsByTitle = new Map(
    (baseFile?.sections ?? []).map((s) => [s.title, s])
  );
  const remoteSectionsByTitle = new Map(
    remote.sections.map((s) => [s.title, s])
  );

  const mergedSections: TitleSectionNode[] = [];
  const conflicts: MergeConflict[] = [];
  let autoRebased = false;
  const handledTitles = new Set<string>();

  for (const localSection of local.sections) {
    handledTitles.add(localSection.title);
    const baseSection = baseSectionsByTitle.get(localSection.title);
    const remoteSection = remoteSectionsByTitle.get(localSection.title);

    const baseSer = baseSection ? serializeSection(baseSection) : "";
    const remoteSer = remoteSection ? serializeSection(remoteSection) : "";
    const localSer = serializeSection(localSection);

    if (remoteSer === localSer || remoteSer === baseSer) {
      mergedSections.push(localSection);
    } else if (localSer === baseSer && remoteSection) {
      mergedSections.push(remoteSection);
      autoRebased = true;
    } else if (remoteSection) {
      const beatMerge = mergeBeats(
        local.repoPath,
        baseSection?.body ?? [],
        remoteSection.body,
        localSection.body
      );
      if (beatMerge.conflicts.length > 0) {
        conflicts.push(...beatMerge.conflicts);
      } else {
        conflicts.push({
          filePath: local.repoPath,
          nodeUid: localSection.uid,
          upstreamText: remoteSer,
          localText: localSer,
        });
      }
      if (beatMerge.autoRebased) {
        autoRebased = true;
      }
      mergedSections.push({
        ...localSection,
        body: beatMerge.merged,
      });
    } else {
      mergedSections.push(localSection);
    }
  }

  for (const remoteSection of remote.sections) {
    if (
      !handledTitles.has(remoteSection.title) &&
      !baseSectionsByTitle.has(remoteSection.title)
    ) {
      mergedSections.push(remoteSection);
      autoRebased = true;
    }
  }

  const preambleMerge = mergeBeats(
    local.repoPath,
    baseFile?.preamble ?? [],
    remote.preamble,
    local.preamble
  );
  conflicts.push(...preambleMerge.conflicts);
  if (preambleMerge.autoRebased) {
    autoRebased = true;
  }

  return {
    mergedFile: {
      ...local,
      baseBlobSha: remote.baseBlobSha,
      preamble: preambleMerge.merged,
      sections: mergedSections,
    },
    conflicts,
    autoRebased,
  };
}

/**
 * Reconciles all files across base, remote, and local NarrativeProjectASTs.
 */
export function mergeProjectThreeWay(
  baseProject: NarrativeProjectAST,
  remoteProject: NarrativeProjectAST,
  localProject: NarrativeProjectAST
): ThreeWayProjectMergeResult {
  const indexByPath = (files: Record<string, ScriptFileAST>) => {
    const map = new Map<string, { id: string; file: ScriptFileAST }>();
    for (const [id, file] of Object.entries(files)) {
      map.set(file.repoPath || id, { id, file });
    }
    return map;
  };

  const baseByPath = indexByPath(baseProject.files);
  const remoteByPath = indexByPath(remoteProject.files);
  const localByPath = indexByPath(localProject.files);

  const allPaths = new Set([
    ...baseByPath.keys(),
    ...remoteByPath.keys(),
    ...localByPath.keys(),
  ]);

  const mergedFiles: Record<string, ScriptFileAST> = {};
  const conflicts: MergeConflict[] = [];
  const autoRebasedPaths: string[] = [];

  for (const path of allPaths) {
    const baseEntry = baseByPath.get(path);
    const remoteEntry = remoteByPath.get(path);
    const localEntry = localByPath.get(path);
    const result = mergeScriptFileThreeWay(
      baseEntry?.file,
      remoteEntry?.file,
      localEntry?.file
    );
    if (result) {
      const outId = localEntry?.id ?? remoteEntry?.id ?? baseEntry?.id ?? path;
      mergedFiles[outId] = result.mergedFile;
      conflicts.push(...result.conflicts);
      const hasUpstreamDrift =
        Boolean(
          remoteEntry?.file &&
            baseEntry?.file &&
            remoteEntry.file.baseBlobSha !== baseEntry.file.baseBlobSha
        ) && result.conflicts.length === 0;
      if (result.autoRebased || hasUpstreamDrift) {
        autoRebasedPaths.push(result.mergedFile.repoPath);
      }
    }
  }

  return {
    mergedFiles,
    conflicts,
    autoRebasedPaths,
  };
}
