import { Octokit } from "@octokit/rest";
import type {
  BranchInfo,
  CreatePullRequestRequest,
  MergeBranchRequest,
  MergeMethod,
  MergeResult,
  PulledWorkspace,
  PullProgressEvent,
  PushProgressEvent,
  PullRequestResult,
  PullRequestSummary,
  PushBatchRequest,
  PushBatchResult,
  RepositoryConnectionConfig,
  RepositoryDriver,
  RepositoryPermissions,
  RepositorySession,
  UpstreamDriftStatus,
} from "@core/ports/repository-driver.port";
import { DriverRegistry, driverRegistry } from "@core/registry/driver-registry";
import {
  checkGitHubPermissions,
  setSessionToken,
  type OctokitLike,
} from "./auth";
import {
  createOctokitSessionClient,
  fetchCookieSession,
  isCookieSessionActive,
  requestCookieLogout,
  setCookieSessionActive,
} from "./session";
import {
  checkGitHubUpstreamDrift,
  listGitHubCandidateFolders,
  pullGitHubWorkspace,
} from "./pull";
import { pushGitHubBatch, type PushBatchOptions } from "./push";
import {
  createGitHubBranch,
  createGitHubPullRequest,
  listGitHubBranches,
  listGitHubPullRequests,
  mergeGitHubBranch,
  mergeGitHubPullRequest,
} from "./branches";

export * from "./auth";
export * from "./session";
export * from "./pull";
export * from "./push";
export * from "./branches";

export const GITHUB_OCTOKIT_DRIVER_ID = "github-octokit" as const;

export type OctokitClientFactory = (token?: string) => OctokitLike;

export function createOctokitRestClient(token?: string): OctokitLike {
  // Cookie-session mode: no client-side token exists, so route through the
  // Worker's authenticated /api/github proxy instead of api.github.com.
  if (!token && isCookieSessionActive()) {
    return createOctokitSessionClient();
  }
  return new Octokit({ auth: token }) as unknown as OctokitLike;
}

export function createGitHubOctokitDriver(
  clientFactory?: OctokitClientFactory,
  pushOptions?: PushBatchOptions
): RepositoryDriver {
  let activeClient: OctokitLike | null = null;

  function requireClient(): OctokitLike {
    if (!activeClient) {
      throw new Error(
        "GitHubOctokitDriver is not connected. Call connect() first."
      );
    }
    return activeClient;
  }

  return {
    id: GITHUB_OCTOKIT_DRIVER_ID,
    displayName: "GitHub · Octokit Git Data API",

    async connect(
      config: RepositoryConnectionConfig
    ): Promise<RepositorySession> {
      if (config.token) {
        setSessionToken(config.token);
      }
      if (!clientFactory) {
        throw new Error(
          "No OctokitClientFactory provided to createGitHubOctokitDriver()."
        );
      }
      activeClient = clientFactory(config.token);
      return {
        driverId: GITHUB_OCTOKIT_DRIVER_ID,
        owner: config.owner,
        repo: config.repo,
        branch: config.branch,
        connectedAtIso: new Date().toISOString(),
      };
    },

    // Cookie-session transport: exposed through the port so the studio hydrates
    // and signs out via the registry instead of importing this driver directly.
    fetchCookieSession,
    setCookieSessionActive,
    requestCookieLogout,

    async listAccessibleRepos(token?: string) {
      const client = clientFactory ? clientFactory(token) : activeClient;
      if (!client?.repos.listForAuthenticatedUser) {
        return [];
      }
      try {
        const res = await client.repos.listForAuthenticatedUser({
          sort: "updated",
          per_page: 50,
        });
        return res.data.map((r) => ({
          fullName: r.full_name,
          defaultBranch: r.default_branch,
          ownerAvatarUrl: r.owner.avatar_url,
          updatedAt: r.updated_at ?? "",
        }));
      } catch {
        return [];
      }
    },

    checkPermissions(
      session: RepositorySession
    ): Promise<RepositoryPermissions> {
      return checkGitHubPermissions(
        requireClient(),
        session.owner,
        session.repo,
        session.branch
      );
    },

    listCandidateFolders(session: RepositorySession): Promise<string[]> {
      return listGitHubCandidateFolders(requireClient(), session);
    },

    pullWorkspace(
      session: RepositorySession,
      targetDialogueDir: string,
      onProgress?: (event: PullProgressEvent) => void
    ): Promise<PulledWorkspace> {
      return pullGitHubWorkspace(requireClient(), session, targetDialogueDir, onProgress);
    },

    checkUpstreamDrift(
      session: RepositorySession,
      baseCommitSha: string
    ): Promise<UpstreamDriftStatus> {
      return checkGitHubUpstreamDrift(
        requireClient(),
        session,
        baseCommitSha
      );
    },

    pushBatch(
      session: RepositorySession,
      request: PushBatchRequest
    ): Promise<PushBatchResult> {
      return pushGitHubBatch(requireClient(), session, request, pushOptions);
    },

    listBranches(session: RepositorySession): Promise<BranchInfo[]> {
      return listGitHubBranches(requireClient(), session);
    },

    createBranch(
      session: RepositorySession,
      newBranch: string,
      fromBranch: string
    ): Promise<BranchInfo> {
      return createGitHubBranch(requireClient(), session, newBranch, fromBranch);
    },

    async pushToBranch(
      session: RepositorySession,
      branch: string,
      request: Omit<PushBatchRequest, "mode" | "prTitle" | "prBody">,
      onProgress?: (event: PushProgressEvent) => void
    ): Promise<PushBatchResult> {
      const result = await pushGitHubBatch(
        requireClient(),
        { ...session, branch },
        { ...request, mode: "direct" },
        { ...pushOptions, onProgress }
      );
      return { ...result, branch };
    },

    createPullRequest(
      session: RepositorySession,
      request: CreatePullRequestRequest
    ): Promise<PullRequestResult> {
      return createGitHubPullRequest(requireClient(), session, request);
    },

    listPullRequests(
      session: RepositorySession,
      options?: { state?: "open" | "closed" | "all"; baseBranch?: string }
    ): Promise<PullRequestSummary[]> {
      return listGitHubPullRequests(requireClient(), session, options);
    },

    mergePullRequest(
      session: RepositorySession,
      pullNumber: number,
      options: { mergeMethod: MergeMethod; commitMessage?: string }
    ): Promise<MergeResult> {
      return mergeGitHubPullRequest(requireClient(), session, pullNumber, options);
    },

    mergeBranch(
      session: RepositorySession,
      request: MergeBranchRequest
    ): Promise<MergeResult> {
      return mergeGitHubBranch(requireClient(), session, request);
    },
  };
}

export function registerGitHubOctokitDriver(
  driver: RepositoryDriver,
  registry: DriverRegistry = driverRegistry,
  setActive = false
): RepositoryDriver {
  registry.registerRepository(driver, setActive);
  return driver;
}
