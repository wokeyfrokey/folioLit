import {
  createDefaultFolder,
  ensureDefaultFolder,
  sanitizeFolderSlug,
  type ScriptFolder,
} from "@core/ast/folder-model";
import type {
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
  targetDialogueDir: string
): Promise<PulledWorkspace> {
  try {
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
    const customFolderSlugs = new Set<string>();

    for (const entry of entries) {
      if (entry.type !== "blob" || !entry.path || !entry.sha) {
        continue;
      }
      allRepoPaths.push(entry.path);

      if (
        entry.path === "project.godot" ||
        entry.path === "addons/dialogue_manager/plugin.cfg" ||
        (isReflectedScriptPath(entry.path) && !isAddonPath(entry.path))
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
        }
      }
    }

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

    return {
      baseCommitSha,
      targetDialogueDir: normDir,
      folders: ensureDefaultFolder(folders),
      files: fetchedDialogue,
      metadataFiles,
      allRepoPaths,
    };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      throw new GitHubAuthExpiredError();
    }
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
