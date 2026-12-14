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
  allRepoPaths: string[];
}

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

export interface RepositoryDriver {
  readonly id: string;
  readonly displayName: string;

  connect(config: RepositoryConnectionConfig): Promise<RepositorySession>;

  listAccessibleRepos?(token?: string): Promise<AccessibleRepoSummary[]>;

  checkPermissions(session: RepositorySession): Promise<RepositoryPermissions>;

  listCandidateFolders(session: RepositorySession): Promise<string[]>;

  pullWorkspace(
    session: RepositorySession,
    targetDialogueDir: string
  ): Promise<PulledWorkspace>;

  checkUpstreamDrift(
    session: RepositorySession,
    baseCommitSha: string
  ): Promise<UpstreamDriftStatus>;

  pushBatch(
    session: RepositorySession,
    request: PushBatchRequest
  ): Promise<PushBatchResult>;
}
