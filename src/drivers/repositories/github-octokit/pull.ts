import {
  createDefaultFolder,
  ensureDefaultFolder,
  sanitizeFolderSlug,
  type ScriptFolder,
} from "@core/ast/folder-model";
import { getCastFilePath, isCastFilePath } from "@core/characters";
import { getLineTagsFilePath, isLineTagsPath } from "@core/line-tags";
import { isFolioMapPath } from "@core/foliomap";
import {
  DEFAULT_FORMULA_EXPORT_SETTINGS,
  getFormulaTresSubdirs,
  isThoughtFormulasPath,
  parseExistingTresMetadata,
  parseThoughtFormulas,
  type ExistingTresMetadata,
} from "@core/thought-formulas";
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
  const cleaned = dir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return cleaned === "." ? "" : cleaned;
}

/** Directories containing third-party plugins, build output, or engine cache. */
const VENDOR_DIR_SEGMENTS = new Set([
  "addons",
  ".godot",
  ".git",
  "node_modules",
  "dist",
  "build",
  ".import",
]);

/** Directories typically holding test/sample fixtures rather than live game scripts. */
const TEST_FIXTURE_SEGMENTS = new Set([
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "fixture",
  "examples",
  "example",
  "samples",
  "sample",
]);

const DIALOGUE_DIR_HINT = /dialog|narrative|story|stories|conversation|convo|script/i;

function pathSegments(repoPath: string): string[] {
  return repoPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
}

function parentDirOf(repoPath: string): string {
  const normalized = repoPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const idx = normalized.lastIndexOf("/");
  return idx > 0 ? normalized.slice(0, idx) : "";
}

function hasAnySegment(repoPath: string, blocked: ReadonlySet<string>): boolean {
  return pathSegments(repoPath).some((seg) => blocked.has(seg.toLowerCase()));
}

function isInDialogueDir(repoPath: string, normDir: string): boolean {
  if (normDir === "") {
    return !hasAnySegment(repoPath, VENDOR_DIR_SEGMENTS);
  }
  return repoPath.startsWith(`${normDir}/`);
}

function relativeToDialogueDir(repoPath: string, normDir: string): string {
  return normDir === "" ? repoPath : repoPath.slice(normDir.length + 1);
}

/** Longest common directory prefix across a non-empty list of directory paths. */
function longestCommonDirPrefix(dirs: readonly string[]): string {
  if (dirs.length === 0) return "";
  const split = dirs.map((d) => (d === "" ? [] : d.split("/")));
  const first = split[0]!;
  let len = first.length;
  for (let i = 1; i < split.length; i += 1) {
    const cur = split[i]!;
    len = Math.min(len, cur.length);
    for (let j = 0; j < len; j += 1) {
      if (cur[j] !== first[j]) {
        len = j;
        break;
      }
    }
  }
  return first.slice(0, len).join("/");
}

/**
 * Discovers and ranks candidate dialogue root directories from a repository's
 * file tree — completely repository-agnostic (works for `src/data/dialogue`,
 * `Resources/Dialogue Scripts`, `dialogue`, `assets/narrative`, repo root, etc.).
 *
 * Excludes vendor/plugin paths (`addons/`, `.godot/`, `node_modules/`) unless
 * no other `.dialogue` files exist anywhere in the repo, and computes common
 * parent roots so subfolder layouts like `src/data/dialogue/act1/*.dialogue` +
 * `src/data/dialogue/act2/*.dialogue` resolve cleanly to `src/data/dialogue`.
 */
export function detectDialogueCandidateDirs(
  allRepoPaths: readonly string[]
): string[] {
  const allDialogue = allRepoPaths
    .map((p) => p.replace(/\\/g, "/").replace(/^\/+/, ""))
    .filter((p) => p.toLowerCase().endsWith(".dialogue"));
  if (allDialogue.length === 0) return [];

  const nonVendor = allDialogue.filter((p) => !hasAnySegment(p, VENDOR_DIR_SEGMENTS));
  const pool = nonVendor.length > 0 ? nonVendor : allDialogue;
  const primaryPool = pool.filter((p) => !hasAnySegment(p, TEST_FIXTURE_SEGMENTS));
  const effectivePool = primaryPool.length > 0 ? primaryPool : pool;

  const candidateSet = new Set<string>();
  const parentDirs = effectivePool.map(parentDirOf);
  for (const dir of parentDirs) {
    candidateSet.add(dir);
    // Also add ancestor directories that look like dialogue roots (or hold multiple subfolders).
    const parts = dir ? dir.split("/") : [];
    for (let i = 1; i < parts.length; i += 1) {
      const ancestor = parts.slice(0, i).join("/");
      if (DIALOGUE_DIR_HINT.test(parts[i - 1]!)) {
        candidateSet.add(ancestor);
      }
    }
  }

  // Always include the longest common directory prefix of the effective pool.
  const lcp = longestCommonDirPrefix(parentDirs);
  if (lcp !== "" || parentDirs.includes("")) {
    candidateSet.add(lcp);
  }

  // Score every candidate: prefer highest coverage of effectivePool, then a
  // dialogue-named leaf segment, then tightest (deepest) root covering that
  // same set of files so `src/data/dialogue` beats `src/data` or `src`.
  const countUnder = (dir: string): number =>
    effectivePool.filter((p) => isInDialogueDir(p, dir)).length;

  const scored = Array.from(candidateSet).map((dir) => {
    const count = countUnder(dir);
    const leaf = dir.split("/").pop() ?? "";
    const leafLooksDialogue = DIALOGUE_DIR_HINT.test(leaf) ? 1 : 0;
    const anyLooksDialogue = DIALOGUE_DIR_HINT.test(dir) ? 1 : 0;
    const depth = dir === "" ? 0 : dir.split("/").length;
    return { dir, count, leafLooksDialogue, anyLooksDialogue, depth };
  });

  scored.sort((a, b) => {
    // 1. Covers more project .dialogue files
    if (b.count !== a.count) return b.count - a.count;
    // 2. If covering the exact same files, prefer a directory whose own name signals dialogue
    if (b.leafLooksDialogue !== a.leafLooksDialogue) {
      return b.leafLooksDialogue - a.leafLooksDialogue;
    }
    if (b.anyLooksDialogue !== a.anyLooksDialogue) {
      return b.anyLooksDialogue - a.anyLooksDialogue;
    }
    // 3. Tightest root covering that same count (e.g. `src/data/dialogue` over `src/data`)
    if (b.depth !== a.depth) return b.depth - a.depth;
    return a.dir.localeCompare(b.dir);
  });

  return scored.map((s) => s.dir);
}

export interface ResolvedDialogueDir {
  resolvedDir: string;
  autoDetected: boolean;
  candidates: string[];
}

/**
 * Resolves which dialogue folder to pull from `allRepoPaths`:
 *  1. If `requestedDir` has `.dialogue` files (exact or case-insensitive match),
 *     honor it (adopting the repository's exact casing).
 *  2. If `requestedDir` is blank/"auto" OR has 0 `.dialogue` files while the
 *     repository DOES contain `.dialogue` files elsewhere (e.g. `src/data/dialogue`),
 *     automatically resolve to the top ranked candidate root.
 */
export function resolveDialogueDir(
  allRepoPaths: readonly string[],
  requestedDir: string
): ResolvedDialogueDir {
  const rawNorm = normalizeDir(requestedDir);
  const normRequested = rawNorm.toLowerCase() === "auto" ? "" : rawNorm;
  const candidates = detectDialogueCandidateDirs(allRepoPaths);

  const normalizedPaths = allRepoPaths.map((p) =>
    p.replace(/\\/g, "/").replace(/^\/+/, "")
  );
  const dialoguePaths = normalizedPaths.filter((p) =>
    p.toLowerCase().endsWith(".dialogue")
  );

  if (normRequested !== "") {
    // 1a. Exact prefix match
    if (dialoguePaths.some((p) => p.startsWith(`${normRequested}/`))) {
      return { resolvedDir: normRequested, autoDetected: false, candidates };
    }
    // 1b. Case-insensitive prefix match -> adopt exact repo casing
    const lowerPrefix = `${normRequested.toLowerCase()}/`;
    const caseHit = dialoguePaths.find((p) =>
      p.toLowerCase().startsWith(lowerPrefix)
    );
    if (caseHit) {
      const canonical = caseHit.slice(0, normRequested.length);
      return {
        resolvedDir: canonical,
        autoDetected: canonical !== normRequested,
        candidates,
      };
    }
    // 1c. Requested folder was empty / stale (e.g. hardcoded default) — auto-detect!
    if (candidates.length > 0) {
      return {
        resolvedDir: candidates[0]!,
        autoDetected: true,
        candidates,
      };
    }
    return { resolvedDir: normRequested, autoDetected: false, candidates: [] };
  }

  // Blank / auto requested
  if (candidates.length > 0) {
    return {
      resolvedDir: candidates[0]!,
      autoDetected: true,
      candidates,
    };
  }
  return { resolvedDir: "", autoDetected: false, candidates: [] };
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
    const nextEntry =
      res.data.tree.find((e) => e.path === part && e.type === "tree" && e.sha) ??
      res.data.tree.find(
        (e) =>
          e.path?.toLowerCase() === part.toLowerCase() &&
          e.type === "tree" &&
          e.sha
      );
    if (!nextEntry?.sha || !nextEntry.path) {
      return [];
    }
    prefix = prefix ? `${prefix}/${nextEntry.path}` : nextEntry.path;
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
    path: e.path ? (prefix ? `${prefix}/${e.path}` : e.path) : prefix,
  }));
}

/**
 * Fallback probe for massive (>100k file) repos where GitHub truncates the
 * root recursive tree: inspects likely top-level narrative subtrees (`src`,
 * `data`, `dialogue`, `resources`, `assets`, `scripts`, etc.) so auto-detection
 * still finds `src/data/dialogue` even on truncated trees.
 */
async function probeTruncatedSubtrees(
  client: OctokitLike,
  owner: string,
  repo: string,
  rootEntries: readonly GitHubTreeEntry[]
): Promise<GitHubTreeEntry[]> {
  const PRIORITY = new Set([
    "dialogue",
    "dialogues",
    "dialog",
    "narrative",
    "story",
    "stories",
    "src",
    "data",
    "resources",
    "assets",
    "scripts",
    "content",
    "game",
  ]);
  const topTrees = rootEntries
    .filter(
      (e) =>
        e.type === "tree" &&
        e.path &&
        e.sha &&
        !VENDOR_DIR_SEGMENTS.has(e.path.toLowerCase())
    )
    .sort((a, b) => {
      const aP = PRIORITY.has(a.path!.toLowerCase()) ? 0 : 1;
      const bP = PRIORITY.has(b.path!.toLowerCase()) ? 0 : 1;
      return aP - bP || a.path!.localeCompare(b.path!);
    })
    .slice(0, 8);

  const collected: GitHubTreeEntry[] = [];
  for (const dirEntry of topTrees) {
    try {
      const sub = await client.git.getTree({
        owner,
        repo,
        tree_sha: dirEntry.sha!,
        recursive: "true",
      });
      const mapped = sub.data.tree.map((e) => ({
        ...e,
        path: e.path ? `${dirEntry.path}/${e.path}` : dirEntry.path,
      }));
      collected.push(...mapped);
      if (
        mapped.some(
          (e) => e.type === "blob" && e.path?.toLowerCase().endsWith(".dialogue")
        )
      ) {
        break;
      }
    } catch {
      /* ignore inaccessible subtrees */
    }
  }
  return collected;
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
  const rootTreeSha = commit.data.tree.sha;
  const tree = await client.git.getTree({
    owner: session.owner,
    repo: session.repo,
    tree_sha: rootTreeSha,
    recursive: "true",
  });

  let entries = tree.data.tree;
  if (tree.data.truncated) {
    const rootOnly = await client.git.getTree({
      owner: session.owner,
      repo: session.repo,
      tree_sha: rootTreeSha,
    });
    const probed = await probeTruncatedSubtrees(
      client,
      session.owner,
      session.repo,
      rootOnly.data.tree
    );
    entries = [...rootOnly.data.tree, ...probed];
  }

  const blobPaths = entries
    .filter((entry) => entry.type === "blob" && Boolean(entry.path))
    .map((entry) => entry.path!);
  return detectDialogueCandidateDirs(blobPaths);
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
      const targeted = normalizeDir(targetDialogueDir)
        ? await fetchTargetedSubtree(
            client,
            session.owner,
            session.repo,
            rootTreeSha,
            targetDialogueDir
          )
        : [];
      const hasTargetedDialogue = targeted.some(
        (e) => e.type === "blob" && e.path?.toLowerCase().endsWith(".dialogue")
      );
      const probed = hasTargetedDialogue
        ? []
        : await probeTruncatedSubtrees(
            client,
            session.owner,
            session.repo,
            rootOnly.data.tree
          );
      entries = [...rootOnly.data.tree, ...targeted, ...probed];
    }

    // Deduplicate blob paths in case truncated probing overlapped rootOnly.
    const seenBlobPaths = new Set<string>();
    const blobEntries: Array<{ path: string; sha: string }> = [];
    for (const entry of entries) {
      if (entry.type !== "blob" || !entry.path || !entry.sha) {
        continue;
      }
      if (seenBlobPaths.has(entry.path)) continue;
      seenBlobPaths.add(entry.path);
      blobEntries.push({ path: entry.path, sha: entry.sha });
    }

    const allRepoPaths = blobEntries.map((e) => e.path);
    const { resolvedDir: normDir, autoDetected } = resolveDialogueDir(
      allRepoPaths,
      targetDialogueDir
    );

    const dialogueEntries: Array<{ path: string; sha: string }> = [];
    const metadataEntries: Array<{ path: string; sha: string }> = [];
    const noteEntries: Array<{ path: string; sha: string }> = [];
    const mapEntries: Array<{ path: string; sha: string }> = [];
    // Workspace-wide speaker registry (`characters.foliocast`): prefer the
    // file inside the resolved dialogue dir, then repo root, then any other
    // hit in the sorted tree so repeated files never shadow the active dir.
    const castPick: {
      preferred: { path: string; sha: string } | null;
      root: { path: string; sha: string } | null;
      other: { path: string; sha: string } | null;
    } = { preferred: null, root: null, other: null };
    const preferredCastPath = getCastFilePath(normDir).toLowerCase();
    const considerCastEntry = (entry: { path: string; sha: string }) => {
      const cleanCastPath = entry.path.replace(/\\/g, "/").toLowerCase();
      if (cleanCastPath === preferredCastPath) {
        castPick.preferred = entry;
      } else if (cleanCastPath === "characters.foliocast" && !castPick.root) {
        castPick.root = entry;
      } else if (!castPick.other) {
        castPick.other = entry;
      }
    };
    let formulaEntry: { path: string; sha: string } | null = null;
    const tagsPick: {
      preferred: { path: string; sha: string } | null;
      root: { path: string; sha: string } | null;
      other: { path: string; sha: string } | null;
    } = { preferred: null, root: null, other: null };
    const preferredTagsPath = getLineTagsFilePath(normDir).toLowerCase();
    const considerTagsEntry = (entry: { path: string; sha: string }) => {
      const cleanTagsPath = entry.path.replace(/\\/g, "/").toLowerCase();
      if (cleanTagsPath === preferredTagsPath) {
        tagsPick.preferred = entry;
      } else if (cleanTagsPath === "tags.foliotags" && !tagsPick.root) {
        tagsPick.root = entry;
      } else if (!tagsPick.other) {
        tagsPick.other = entry;
      }
    };
    const customFolderSlugs = new Set<string>();
    let gdCount = 0;

    for (const entry of blobEntries) {
      if (isThoughtFormulasPath(entry.path)) {
        formulaEntry ??= { path: entry.path, sha: entry.sha };
      }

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

      if (isInDialogueDir(entry.path, normDir)) {
        const rel = relativeToDialogueDir(entry.path, normDir);
        const lastSlash = rel.lastIndexOf("/");
        if (lastSlash > 0) {
          customFolderSlugs.add(rel.slice(0, lastSlash));
        }
        if (rel.split("/").pop()?.toLowerCase() === ".gitkeep") {
          metadataEntries.push({ path: entry.path, sha: entry.sha });
        }
        if (entry.path.toLowerCase().endsWith(".dialogue")) {
          dialogueEntries.push({ path: entry.path, sha: entry.sha });
        } else if (entry.path.endsWith(".folionote")) {
          noteEntries.push({ path: entry.path, sha: entry.sha });
        } else if (isFolioMapPath(entry.path)) {
          // Every `.foliomap` in the dialogue root travels whole (tiny JSON).
          mapEntries.push({ path: entry.path, sha: entry.sha });
        } else if (isCastFilePath(entry.path)) {
          considerCastEntry(entry);
        } else if (isLineTagsPath(entry.path)) {
          considerTagsEntry(entry);
        }
      } else if (isCastFilePath(entry.path)) {
        // Cast file outside the dialogue dir (repo root / another folder):
        // kept as fallback only, so the active-dir copy always wins.
        considerCastEntry(entry);
      } else if (isLineTagsPath(entry.path)) {
        considerTagsEntry(entry);
      }
    }
    const castEntry = castPick.preferred ?? castPick.root ?? castPick.other;
    const tagsEntry = tagsPick.preferred ?? tagsPick.root ?? tagsPick.other;

    const detectedNote = autoDetected
      ? ` · auto-detected “${normDir || "/"}”`
      : "";
    emit(
      "tree",
      `Found ${allRepoPaths.length} file${
        allRepoPaths.length === 1 ? "" : "s"
      }${detectedNote} (${dialogueEntries.length} .dialogue, ${gdCount} .gd)`
    );

    let fetchedCount = 0;
    const totalFetches =
      dialogueEntries.length +
      metadataEntries.length +
      noteEntries.length +
      mapEntries.length +
      (castEntry ? 1 : 0) +
      (tagsEntry ? 1 : 0) +
      (formulaEntry ? 1 : 0);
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
        const rel = relativeToDialogueDir(item.path, normDir);
        const slashIdx = rel.lastIndexOf("/");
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
    const folderBySlug = new Map<string, ScriptFolder>();
    const sortedFolderPaths = Array.from(customFolderSlugs).sort();
    const ensurePulledFolder = (rawPath: string): ScriptFolder | null => {
      const segments = rawPath
        .replace(/\\/g, "/")
        .split("/")
        .map((seg) => seg.trim())
        .filter(Boolean);
      let parent: ScriptFolder | null = null;
      let prefix = "";
      let created: ScriptFolder | null = null;
      for (const segment of segments) {
        const safeSegment = sanitizeFolderSlug(segment);
        prefix = prefix ? `${prefix}/${safeSegment}` : safeSegment;
        const key = prefix.toLowerCase();
        let folder = folderBySlug.get(key);
        if (!folder) {
          folder = {
            id: `folder_${prefix.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${order}`,
            name: safeSegment,
            slug: prefix,
            isDefault: false,
            isImmutable: false,
            order: order++,
            parentId: parent ? parent.id : null,
          };
          folders.push(folder);
          folderBySlug.set(key, folder);
        }
        parent = folder;
        created = folder;
      }
      return created;
    };
    for (const folderPath of sortedFolderPaths) {
      ensurePulledFolder(folderPath);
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

    // Repo-global structured dialogue tags (`tags.foliotags`).
    let lineTags: string | undefined;
    if (tagsEntry) {
      lineTags = await fetchBlobUtf8(
        client,
        session.owner,
        session.repo,
        tagsEntry.sha
      );
      fetchedCount += 1;
      emit("fetch", `Read ${tagsEntry.path}`, {
        current: fetchedCount,
        total: totalFetches,
        detail: tagsEntry.path,
      });
    }

    // Thought Connections sidecar (`thought_formulas.folioformula`) + `.tres` header metadata scan.
    let thoughtFormulas: string | undefined;
    let dataRootDir = DEFAULT_FORMULA_EXPORT_SETTINGS.dataRootDir;
    if (formulaEntry) {
      thoughtFormulas = await fetchBlobUtf8(
        client,
        session.owner,
        session.repo,
        formulaEntry.sha
      );
      dataRootDir =
        parseThoughtFormulas(thoughtFormulas).export_settings.dataRootDir ||
        DEFAULT_FORMULA_EXPORT_SETTINGS.dataRootDir;
      fetchedCount += 1;
      emit("fetch", `Read ${formulaEntry.path}`, {
        current: fetchedCount,
        total: totalFetches,
        detail: formulaEntry.path,
      });
    }

    const tresSubdirPrefixes = getFormulaTresSubdirs(dataRootDir).map(
      (dir) => `${dir.toLowerCase()}/`
    );
    const tresEntries = blobEntries.filter((entry) => {
      const lower = entry.path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
      return (
        lower.endsWith(".tres") &&
        tresSubdirPrefixes.some((prefix) => lower.startsWith(prefix))
      );
    });
    const existingTresMeta: Record<string, ExistingTresMetadata> = {};
    if (tresEntries.length > 0) {
      await mapWithSemaphore(
        tresEntries,
        MAX_CONCURRENT_BLOB_FETCHES,
        async (item) => {
          try {
            const rawTres = await fetchBlobUtf8(
              client,
              session.owner,
              session.repo,
              item.sha
            );
            const cleanPath = item.path.replace(/\\/g, "/").replace(/^\/+/, "");
            existingTresMeta[cleanPath] = parseExistingTresMetadata(rawTres);
          } catch {
            /* skip unreadable .tres blob without failing pull */
          }
        }
      );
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
      ...(lineTags !== undefined ? { lineTags } : {}),
      ...(thoughtFormulas !== undefined ? { thoughtFormulas } : {}),
      ...(Object.keys(existingTresMeta).length > 0 ? { existingTresMeta } : {}),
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
