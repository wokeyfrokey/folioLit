import type { ScriptFolder } from "../ast/folder-model";

export interface RepositoryConnectionConfig {
  owner: string;
  repo: string;
  branch: string;
  token?: string;
}

export interface RepositorySession {
  driverId: string;
  owner: string;
  repo: string;
  branch: string;
  connectedAtIso: string;
}

/**
 * Shape reported by a driver's cookie-backed web session (`GET /auth/session`).
 * Declared on the port so `src/studio/` can hydrate/logout without importing a
 * concrete driver — the HttpOnly token never leaves the Worker's cookie jar.
 */
export interface CookieSessionStatus {
  authenticated: boolean;
  login?: string | null;
  avatarUrl?: string | null;
}

export interface RepositoryPermissions {
  canRead: boolean;
  canWriteDirect: boolean;
  canCreatePullRequest: boolean;
  isBranchProtected: boolean;
  reason?: string;
}

export interface PulledScriptBlob {
  repoPath: string;
  fileName: string;
  folderSlug: string;
  blobSha: string;
  rawText: string;
}

export interface PulledWorkspace {
  baseCommitSha: string;
  targetDialogueDir: string;
  folders: ScriptFolder[];
  files: PulledScriptBlob[];
  metadataFiles: Record<string, string>;
  /**
   * Raw `.folionote` sidecar JSON keyed by the annotated script's repo path.
   * Absent/empty when the repository has no sticky notes yet.
   */
  folioNotes?: Record<string, string>;
  /**
   * Raw `characters.foliocast` JSON (workspace-wide speaker registry), when
   * the repository ships one. Absent means "no cast yet".
   */
  characterRegistry?: string;
  /**
   * Raw `tags.foliotags` JSON (repo-global structured dialogue tag types &
   * canonical tag presets), when present.
   */
  lineTags?: string;
  /**
   * Raw `.foliomap` JSON keyed by repo path (narrative-architecture story
   * maps; multiple per workspace allowed). Absent/empty when the repository
   * has no maps yet.
   */
  folioMaps?: Record<string, string>;
  /** Raw `thought_formulas.folioformula` JSON at the repo root, if present. */
  thoughtFormulas?: string;
  /** Cached header metadata for existing `.tres` files under `dataRootDir`. */
  existingTresMeta?: Record<string, import("../thought-formulas").ExistingTresMetadata>;
  allRepoPaths: string[];
}

/**
 * Real-time milestone emitted while `pullWorkspace` runs. Drives the onboarding
 * Pull Activity Console; every field is derived from ACTUAL GitHub calls, so
 * progress is never faked (`total` is only known once the tree has arrived).
 */
export interface PullProgressEvent {
  step: "auth" | "branch" | "tree" | "fetch" | "parse" | "done" | "error";
  message: string;
  current?: number;
  total?: number;
  /** e.g. the repo path of the file being downloaded. */
  detail?: string;
  timestamp: number;
}

/**
 * Live milestones emitted by the push pipeline. Like the pull console, every
 * line maps to a real GitHub API step that just completed; `total` is known
 * up-front (the mutation list), so push progress is always determinate.
 */
export interface PushProgressEvent {
  step:
    | "scope"
    | "base"
    | "blob"
    | "tree"
    | "commit"
    | "ref"
    | "pr"
    | "done"
    | "error";
  message: string;
  current?: number;
  total?: number;
  detail?: string;
  timestamp: number;
}

/** Any console line, pull or push (the drawer renders both). */
export type ActivityEvent = PullProgressEvent | PushProgressEvent;

export interface UpstreamDriftStatus {
  baseCommitSha: string;
  remoteHeadSha: string;
  hasDrift: boolean;
  changedPaths: string[];
}

export interface RepoFileUpsert {
  kind: "upsert";
  repoPath: string;
  content: string;
  isGitkeep?: boolean;
  /**
   * Previous repo path when the file was renamed in the sidebar. The push
   * driver moves the `.dialogue.uid` sidecar and never leaves a ghost copy.
   */
  oldRepoPath?: string;
}

export interface RepoFileDelete {
  kind: "delete";
  repoPath: string;
  /**
   * Optional Godot sidecar paths (e.g., `.dialogue.uid`, `.dialogue.import`)
   * to remove in the same atomic commit when a script is deleted.
   */
  sidecarPaths?: string[];
}

export type RepoMutation = RepoFileUpsert | RepoFileDelete;

export interface PushBatchRequest {
  baseCommitSha: string;
  targetDialogueDir: string;
  commitMessage: string;
  coAuthors?: Array<{ name: string; email: string }>;
  mode: "direct" | "pull-request";
  prTitle?: string;
  prBody?: string;
  mutations: RepoMutation[];
  /** Additional allowlisted repo prefixes (e.g. Thought Connections `.tres` output dir). */
  allowedExtraPrefixes?: string[];
}

export interface PushBatchResult {
  newCommitSha: string;
  branch: string;
  pullRequestUrl?: string;
  committedPaths: string[];
  deletedPaths: string[];
}

export interface AccessibleRepoSummary {
  fullName: string;
  defaultBranch: string;
  ownerAvatarUrl: string;
  updatedAt: string;
}

/** A Git ref in the connected repository. */
export interface BranchInfo {
  name: string;
  /** HEAD commit sha of the branch. */
  sha: string;
  isDefault: boolean;
}

export type MergeMethod = "merge" | "squash" | "rebase";

/** Result of opening a pull request; `url` is clickable for the writer. */
export interface PullRequestResult {
  number: number;
  url: string;
  state: string;
  headBranch: string;
  baseBranch: string;
  title: string;
}

/** Lightweight PR row for the merge picker. */
export interface PullRequestSummary {
  number: number;
  title: string;
  url: string;
  state: string;
  headBranch: string;
  baseBranch: string;
  /** null while GitHub is still computing mergeability. */
  mergeable: boolean | null;
  mergeableState?: string;
}

export interface CreatePullRequestRequest {
  headBranch: string;
  baseBranch: string;
  title: string;
  body?: string;
  /** Delete the head branch after merge; purely advisory metadata for the body. */
  draft?: boolean;
}

export interface MergeBranchRequest {
  headBranch: string;
  baseBranch: string;
  mergeMethod: MergeMethod;
  commitMessage?: string;
}

export interface MergeResult {
  /** SHA of the merge/squash/rebase commit now on the base branch. */
  mergeCommitSha: string;
  baseBranch: string;
  headBranch: string;
  method: MergeMethod;
  /** True when the branches were already identical and no commit was created. */
  alreadyUpToDate: boolean;
}

/**
 * True when an error from {@link RepositoryDriver.mergeBranch} or
 * `.mergePullRequest` means the refs conflict and the writer must re-sync.
 * Kept as a duck-typed guard so `src/studio/` can classify failures without
 * importing anything from the concrete driver implementation.
 *
 * 409 is GitHub's explicit conflict; `updateRef` additionally answers a
 * non-fast-forward with 422 "Reference cannot be updated", which must take the
 * same re-sync path instead of looking like a generic failure (audit item 9).
 */
export function isMergeConflictError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as {
    name?: string;
    status?: number;
    message?: string;
    response?: { status?: number; data?: { message?: string } };
  };
  if (e.name === "MergeConflictError" || e.status === 409) return true;
  const status = e.status ?? e.response?.status;
  if (status !== 422) return false;
  const message =
    e.message ?? e.response?.data?.message ?? "";
  return /fast.?forward|reference cannot be updated|cannot force update|protected branch/i.test(
    message
  );
}

/**
 * True when the GitHub session behind an operation has expired (the Worker
 * cleared its cookie). Duck-typed like {@link isMergeConflictError} so the
 * studio can show a reconnect affordance without importing the driver — and
 * WITHOUT tearing down the in-memory project (audit item 19).
 */
export function isAuthExpiredError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  return (err as { name?: string }).name === "GitHubAuthExpiredError";
}

export interface RepositoryDriver {
  readonly id: string;
  readonly displayName: string;

  connect(config: RepositoryConnectionConfig): Promise<RepositorySession>;

  /**
   * Cookie-backed session hydration for drivers that authenticate through an
   * HttpOnly proxy cookie instead of a client-held token. Optional: PAT-only or
   * sandbox drivers omit it and the studio falls back to the manual flow.
   */
  fetchCookieSession?(): Promise<CookieSessionStatus | null>;
  /** Flags that the active credential lives in the browser cookie jar. */
  setCookieSessionActive?(active: boolean): void;
  /** Clears the Worker-managed session cookie (sign-out). */
  requestCookieLogout?(): Promise<void>;

  listAccessibleRepos?(token?: string): Promise<AccessibleRepoSummary[]>;

  checkPermissions(session: RepositorySession): Promise<RepositoryPermissions>;

  listCandidateFolders(session: RepositorySession): Promise<string[]>;

  pullWorkspace(
    session: RepositorySession,
    targetDialogueDir: string,
    onProgress?: (event: PullProgressEvent) => void
  ): Promise<PulledWorkspace>;

  checkUpstreamDrift(
    session: RepositorySession,
    baseCommitSha: string
  ): Promise<UpstreamDriftStatus>;

  pushBatch(
    session: RepositorySession,
    request: PushBatchRequest
  ): Promise<PushBatchResult>;

  /**
   * All branches (`GET /repos/{owner}/{repo}/branches`) so writers can choose an
   * existing target or the base for a new branch.
   */
  listBranches(session: RepositorySession): Promise<BranchInfo[]>;

  /**
   * Creates a new Git ref (`POST /repos/{owner}/{repo}/git/refs`) pointing at
   * `fromBranch`'s HEAD.
   */
  createBranch(
    session: RepositorySession,
    newBranch: string,
    fromBranch: string
  ): Promise<BranchInfo>;

  /**
   * Commits the given files directly onto `branch` (which may be a branch other
   * than the session's working branch), returning the new commit sha.
   */
  pushToBranch(
    session: RepositorySession,
    branch: string,
    request: Omit<PushBatchRequest, "mode" | "prTitle" | "prBody">,
    onProgress?: (event: PushProgressEvent) => void
  ): Promise<PushBatchResult>;

  /** Opens a PR (`POST /repos/{owner}/{repo}/pulls`) and returns its number + URL. */
  createPullRequest(
    session: RepositorySession,
    request: CreatePullRequestRequest
  ): Promise<PullRequestResult>;

  /** Open pull requests, newest first, for the merge picker. */
  listPullRequests(
    session: RepositorySession,
    options?: { state?: "open" | "closed" | "all"; baseBranch?: string }
  ): Promise<PullRequestSummary[]>;

  /**
   * Merges an open PR (`PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge`).
   * Throws `MergeConflictError` on 409/dirty.
   */
  mergePullRequest(
    session: RepositorySession,
    pullNumber: number,
    options: { mergeMethod: MergeMethod; commitMessage?: string }
  ): Promise<MergeResult>;

  /**
   * Merges a branch into another (`POST /repos/{owner}/{repo}/merges`, falling
   * back to the PR API when the direct merge is rejected).
   */
  mergeBranch(
    session: RepositorySession,
    request: MergeBranchRequest
  ): Promise<MergeResult>;
}
