import {
  createDefaultFolder,
  ensureDefaultFolder,
  sanitizeFolderSlug,
  type ScriptFolder,
} from "@core/ast/folder-model";
import { isCastFilePath } from "@core/characters";
import { isFolioMapPath } from "@core/foliomap";
import type {
  PullProgressEvent,
  PulledScriptBlob,
  PulledWorkspace,
  RepositorySession,
  UpstreamDriftStatus,
} from "@core/ports/repository-driver.port";
import {
  GitHubAuthExpiredError,
  isUnauthorizedError,
  type GitHubTreeEntry,
  type OctokitLike,
} from "./auth";

const MAX_CONCURRENT_BLOB_FETCHES = 6;
const blobCache = new Map<string, string>();

/**
 * Decodes a GitHub base64 blob into UTF-8 using `Uint8Array` + `TextDecoder("utf-8")`.
 * Never uses raw `atob()` directly on multi-byte UTF-8 text.
 */
export function decodeBase64Utf8(base64: string): string {
  const cleaned = base64.replace(/\s+/g, "");
  const binary = globalThis.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

async function mapWithSemaphore<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await fn(item);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

async function fetchBlobUtf8(
  client: OctokitLike,
  owner: string,
  repo: string,
  sha: string
): Promise<string> {
  const cached = blobCache.get(sha);
  if (cached !== undefined) {
    return cached;
  }
  const res = await client.git.getBlob({ owner, repo, file_sha: sha });
  const decoded =
    res.data.encoding === "base64"
      ? decodeBase64Utf8(res.data.content)
      : res.data.content;
  blobCache.set(sha, decoded);
  return decoded;
}

function normalizeDir(dir: string): string {
  return dir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/** `.gd` sources plus Godot 4.7 uid sidecars are the reflection inputs. */
function isReflectedScriptPath(repoPath: string): boolean {
  return repoPath.endsWith(".gd") || repoPath.endsWith(".gd.uid");
}

/**
 * Third-party plugin code under `addons/` is engine bloat for narrative
 * purposes, so it is never fetched as reflection metadata.
 */
function isAddonPath(repoPath: string): boolean {
  return repoPath
    .replace(/\\/g, "/")
    .toLowerCase()
    .split("/")
    .includes("addons");
}

async function fetchTargetedSubtree(
  client: OctokitLike,
  owner: string,
  repo: string,
  rootTreeSha: string,
  targetPath: string
): Promise<GitHubTreeEntry[]> {
  const parts = normalizeDir(targetPath).split("/").filter(Boolean);
  let currentTreeSha = rootTreeSha;
  let prefix = "";

  for (const part of parts) {
    const res = await client.git.getTree({
      owner,
      repo,
      tree_sha: currentTreeSha,
    });
    const nextEntry = res.data.tree.find(
      (e) => e.path === part && e.type === "tree" && e.sha
    );
    if (!nextEntry?.sha) {
      return [];
    }
    prefix = prefix ? `${prefix}/${part}` : part;
    currentTreeSha = nextEntry.sha;
  }

  const leafRes = await client.git.getTree({
    owner,
    repo,
    tree_sha: currentTreeSha,
    recursive: "true",
  });
  return leafRes.data.tree.map((e) => ({
    ...e,
    path: e.path ? `${prefix}/${e.path}` : prefix,
  }));
}

export async function listGitHubCandidateFolders(
  client: OctokitLike,
  session: RepositorySession
): Promise<string[]> {
  const ref = await client.git.getRef({
    owner: session.owner,
    repo: session.repo,
    ref: `heads/${session.branch}`,
  });
  const commit = await client.git.getCommit({
    owner: session.owner,
    repo: session.repo,
    commit_sha: ref.data.object.sha,
  });
  const tree = await client.git.getTree({
    owner: session.owner,
    repo: session.repo,
    tree_sha: commit.data.tree.sha,
    recursive: "true",
  });

  const dirs = new Set<string>();
  for (const entry of tree.data.tree) {
    if (entry.type === "blob" && entry.path?.endsWith(".dialogue")) {
      const idx = entry.path.lastIndexOf("/");
      if (idx > 0) {
        dirs.add(entry.path.slice(0, idx));
      }
    }
  }
  return Array.from(dirs).sort();
}

export async function pullGitHubWorkspace(
  client: OctokitLike,
  session: RepositorySession,
  targetDialogueDir: string,
  onProgress?: (event: PullProgressEvent) => void
): Promise<PulledWorkspace> {
  const startedAt = Date.now();
  /** Fire-and-forget: progress must NEVER fail a pull. */
  const emit = (
    step: PullProgressEvent["step"],
    message: string,
    extra?: Omit<PullProgressEvent, "step" | "message" | "timestamp">
  ) => {
    if (!onProgress) return;
    try {
      onProgress({ step, message, ...extra, timestamp: Date.now() });
    } catch {
      /* console vanished mid-pull — ignore */
    }
  };
  try {
    emit("auth", `Verifying access to ${session.owner}/${session.repo}…`);
    const ref = await client.git.getRef({
      owner: session.owner,
      repo: session.repo,
      ref: `heads/${session.branch}`,
    });
    const baseCommitSha = ref.data.object.sha;
    const commit = await client.git.getCommit({
      owner: session.owner,
      repo: session.repo,
      commit_sha: baseCommitSha,
    });
    const rootTreeSha = commit.data.tree.sha;
    emit("branch", `Resolved ${session.branch} @ ${baseCommitSha.slice(0, 7)}`);
    const treeRes = await client.git.getTree({
      owner: session.owner,
      repo: session.repo,
      tree_sha: rootTreeSha,
      recursive: "true",
    });

    let entries = treeRes.data.tree;
    if (treeRes.data.truncated) {
      const rootOnly = await client.git.getTree({
        owner: session.owner,
        repo: session.repo,
        tree_sha: rootTreeSha,
      });
      const targeted = await fetchTargetedSubtree(
        client,
        session.owner,
        session.repo,
        rootTreeSha,
        targetDialogueDir
      );
      entries = [...rootOnly.data.tree, ...targeted];
    }

    const normDir = normalizeDir(targetDialogueDir);
    const allRepoPaths: string[] = [];
    const dialogueEntries: Array<{ path: string; sha: string }> = [];
    const metadataEntries: Array<{ path: string; sha: string }> = [];
    const noteEntries: Array<{ path: string; sha: string }> = [];
    const mapEntries: Array<{ path: string; sha: string }> = [];
    // Workspace-wide speaker registry (`characters.foliocast`); first hit in
    // the (sorted) tree wins so repeated files elsewhere never shadow it.
    let castEntry: { path: string; sha: string } | null = null;
    const customFolderSlugs = new Set<string>();
    let gdCount = 0;

    for (const entry of entries) {
      if (entry.type !== "blob" || !entry.path || !entry.sha) {
        continue;
      }
      allRepoPaths.push(entry.path);
      if (entry.path.endsWith(".gd") && !isAddonPath(entry.path)) {
        gdCount += 1;
      }

      if (
        entry.path === "project.godot" ||
        entry.path === "addons/dialogue_manager/plugin.cfg" ||
        (isReflectedScriptPath(entry.path) && !isAddonPath(entry.path)) ||
        entry.path.endsWith(".dialogue.uid") ||
        entry.path.endsWith(".dialogue.import")
      ) {
        metadataEntries.push({ path: entry.path, sha: entry.sha });
      }

      if (entry.path.startsWith(`${normDir}/`)) {
        const rel = entry.path.slice(normDir.length + 1);
        const slashIdx = rel.indexOf("/");
        if (slashIdx > 0) {
          const folderSlug = rel.slice(0, slashIdx);
          customFolderSlugs.add(folderSlug);
        }
        if (entry.path.endsWith(".dialogue")) {
          dialogueEntries.push({ path: entry.path, sha: entry.sha });
        } else if (entry.path.endsWith(".folionote")) {
          noteEntries.push({ path: entry.path, sha: entry.sha });
        } else if (isFolioMapPath(entry.path)) {
          // Every `.foliomap` in the dialogue root travels whole (tiny JSON).
          mapEntries.push({ path: entry.path, sha: entry.sha });
        } else if (isCastFilePath(entry.path)) {
          castEntry ??= { path: entry.path, sha: entry.sha };
        }
      }
    }

    emit(
      "tree",
      `Found ${allRepoPaths.length} file${
        allRepoPaths.length === 1 ? "" : "s"
      } (${dialogueEntries.length} .dialogue, ${gdCount} .gd)`
    );

    let fetchedCount = 0;
    const totalFetches =
      dialogueEntries.length +
      metadataEntries.length +
      noteEntries.length +
      mapEntries.length +
      (castEntry ? 1 : 0);
    const fetchedDialogue = await mapWithSemaphore(
      dialogueEntries,
      MAX_CONCURRENT_BLOB_FETCHES,
      async (item): Promise<PulledScriptBlob> => {
        const rawText = await fetchBlobUtf8(
          client,
          session.owner,
          session.repo,
          item.sha
        );
        const rel = item.path.slice(normDir.length + 1);
        const slashIdx = rel.indexOf("/");
        const folderSlug = slashIdx > 0 ? rel.slice(0, slashIdx) : "";
        const fileName = slashIdx > 0 ? rel.slice(slashIdx + 1) : rel;
        fetchedCount += 1;
        emit("fetch", `Downloaded ${fileName}`, {
          current: fetchedCount,
          total: totalFetches,
          detail: item.path,
        });
        return {
          repoPath: item.path,
          fileName,
          folderSlug,
          blobSha: item.sha,
          rawText,
        };
      }
    );

    const metadataFiles: Record<string, string> = {};
    await mapWithSemaphore(
      metadataEntries,
      MAX_CONCURRENT_BLOB_FETCHES,
      async (item) => {
        metadataFiles[item.path] = await fetchBlobUtf8(
          client,
          session.owner,
          session.repo,
          item.sha
        );
        fetchedCount += 1;
        emit("fetch", `Read ${item.path}`, {
          current: fetchedCount,
          total: totalFetches,
          detail: item.path,
        });
      }
    );

    const folders: ScriptFolder[] = [createDefaultFolder()];
    let order = 1;
    for (const slug of Array.from(customFolderSlugs).sort()) {
      const safeSlug = sanitizeFolderSlug(slug);
      folders.push({
        id: `folder_${safeSlug.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${order}`,
        name: safeSlug,
        slug: safeSlug,
        isDefault: false,
        isImmutable: false,
        order: order++,
      });
    }

    // Sticky-note sidecars map back onto the script they annotate; orphans
    // (a `.folionote` whose `.dialogue` is gone) are simply skipped.
    const dialoguePaths = new Set(fetchedDialogue.map((f) => f.repoPath));
    const folioNotes: Record<string, string> = {};
    await mapWithSemaphore(noteEntries, MAX_CONCURRENT_BLOB_FETCHES, async (item) => {
      const scriptPath = item.path.slice(0, -".folionote".length) + ".dialogue";
      if (!dialoguePaths.has(scriptPath)) return;
      folioNotes[scriptPath] = await fetchBlobUtf8(
        client,
        session.owner,
        session.repo,
        item.sha
      );
      fetchedCount += 1;
      emit("fetch", `Read ${item.path}`, {
        current: fetchedCount,
        total: totalFetches,
        detail: item.path,
      });
    });

    // Story maps travel whole (tiny deterministic JSON); keyed by repo path.
    const folioMaps: Record<string, string> = {};
    await mapWithSemaphore(mapEntries, MAX_CONCURRENT_BLOB_FETCHES, async (item) => {
      folioMaps[item.path] = await fetchBlobUtf8(
        client,
        session.owner,
        session.repo,
        item.sha
      );
      fetchedCount += 1;
      emit("fetch", `Read ${item.path}`, {
        current: fetchedCount,
        total: totalFetches,
        detail: item.path,
      });
    });

    // The workspace cast file travels whole (single blob, tiny).
    let characterRegistry: string | undefined;
    if (castEntry) {
      characterRegistry = await fetchBlobUtf8(
        client,
        session.owner,
        session.repo,
        castEntry.sha
      );
      fetchedCount += 1;
      emit("fetch", `Read ${castEntry.path}`, {
        current: fetchedCount,
        total: totalFetches,
        detail: castEntry.path,
      });
    }

    emit(
      "done",
      `Pulled ${dialogueEntries.length} dialogue file${
        dialogueEntries.length === 1 ? "" : "s"
      } in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      { current: totalFetches, total: totalFetches }
    );
    return {
      baseCommitSha,
      targetDialogueDir: normDir,
      folders: ensureDefaultFolder(folders),
      files: fetchedDialogue,
      metadataFiles,
      folioNotes,
      folioMaps,
      characterRegistry,
      allRepoPaths,
    };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      emit("error", "GitHub rejected the credentials (401) — reconnect to continue.");
      throw new GitHubAuthExpiredError();
    }
    const status = (err as { status?: number })?.status;
    const message = err instanceof Error ? err.message : String(err);
    emit(
      "error",
      status === 404
        ? `Branch “${session.branch}” or path “${targetDialogueDir}” was not found (404).`
        : `Pull failed: ${message}`
    );
    throw err;
  }
}

export async function checkGitHubUpstreamDrift(
  client: OctokitLike,
  session: RepositorySession,
  baseCommitSha: string
): Promise<UpstreamDriftStatus> {
  const ref = await client.git.getRef({
    owner: session.owner,
    repo: session.repo,
    ref: `heads/${session.branch}`,
  });
  const remoteHeadSha = ref.data.object.sha;
  return {
    baseCommitSha,
    remoteHeadSha,
    hasDrift: remoteHeadSha !== baseCommitSha,
    changedPaths: [],
  };
}
