import type { RepositoryPermissions } from "@core/ports/repository-driver.port";

export class GitHubAuthExpiredError extends Error {
  constructor(message = "GitHub authentication token expired or revoked (401).") {
    super(message);
    this.name = "GitHubAuthExpiredError";
  }
}

export interface GitHubTreeEntry {
  path?: string;
  mode?: string;
  type?: string;
  sha?: string;
  size?: number;
}

export interface OctokitLike {
  repos: {
    get(params: { owner: string; repo: string }): Promise<{
      data: {
        permissions?: {
          pull?: boolean;
          push?: boolean;
          admin?: boolean;
        };
        default_branch?: string;
      };
    }>;
    getBranch(params: { owner: string; repo: string; branch: string }): Promise<{
      data: {
        protected: boolean;
        commit?: { sha?: string };
      };
    }>;
    /** `GET /repos/{owner}/{repo}/branches` */
    listBranches(params: {
      owner: string;
      repo: string;
      per_page?: number;
      page?: number;
    }): Promise<{
      data: Array<{ name: string; commit: { sha: string } }>;
    }>;
    /** `POST /repos/{owner}/{repo}/merges` — branch-to-branch merge. */
    mergeBranch?(params: {
      owner: string;
      repo: string;
      base: string;
      head: string;
      commit_message?: string;
    }): Promise<{ data: { sha: string } | null }>;
    listForAuthenticatedUser?(params: {
      sort?: "created" | "updated" | "pushed" | "full_name";
      per_page?: number;
    }): Promise<{
      data: Array<{
        full_name: string;
        default_branch: string;
        updated_at: string | null;
        owner: { avatar_url: string };
      }>;
    }>;
  };
  git: {
    getRef(params: { owner: string; repo: string; ref: string }): Promise<{
      data: { object: { sha: string } };
    }>;
    createRef(params: {
      owner: string;
      repo: string;
      ref: string;
      sha: string;
    }): Promise<{ data: { ref: string; object: { sha: string } } }>;
    updateRef(params: {
      owner: string;
      repo: string;
      ref: string;
      sha: string;
      force: boolean;
    }): Promise<{ data: { ref: string; object: { sha: string } } }>;
    getCommit(params: {
      owner: string;
      repo: string;
      commit_sha: string;
    }): Promise<{
      data: { sha: string; tree: { sha: string } };
    }>;
    getTree(params: {
      owner: string;
      repo: string;
      tree_sha: string;
      recursive?: string;
    }): Promise<{
      data: {
        sha: string;
        truncated?: boolean;
        tree: GitHubTreeEntry[];
      };
    }>;
    getBlob(params: {
      owner: string;
      repo: string;
      file_sha: string;
    }): Promise<{
      data: { content: string; encoding: string; sha: string };
    }>;
    createBlob(params: {
      owner: string;
      repo: string;
      content: string;
      encoding: "utf-8" | "base64";
    }): Promise<{ data: { sha: string } }>;
    createTree(params: {
      owner: string;
      repo: string;
      base_tree: string;
      tree: Array<{
        path: string;
        mode: "100644" | "100755" | "040000" | "160000" | "120000";
        type: "blob" | "tree" | "commit";
        sha: string | null;
      }>;
    }): Promise<{ data: { sha: string } }>;
    createCommit(params: {
      owner: string;
      repo: string;
      message: string;
      tree: string;
      parents: string[];
    }): Promise<{ data: { sha: string } }>;
  };
  pulls: {
    list(params: {
      owner: string;
      repo: string;
      head?: string;
      base?: string;
      state: "open" | "closed" | "all";
      per_page?: number;
      sort?: "created" | "updated" | "popularity";
      direction?: "asc" | "desc";
    }): Promise<{
      data: Array<{
        number: number;
        html_url: string;
        title?: string;
        state?: string;
        head?: { ref?: string };
        base?: { ref?: string };
        mergeable?: boolean | null;
        mergeable_state?: string | null;
      }>;
    }>;
    create(params: {
      owner: string;
      repo: string;
      title: string;
      head: string;
      base: string;
      body?: string;
      draft?: boolean;
    }): Promise<{
      data: {
        number: number;
        html_url: string;
        title?: string;
        state?: string;
        head?: { ref?: string };
        base?: { ref?: string };
      };
    }>;
    get(params: {
      owner: string;
      repo: string;
      pull_number: number;
    }): Promise<{
      data: {
        number: number;
        html_url: string;
        title?: string;
        state?: string;
        head?: { ref?: string };
        base?: { ref?: string };
        mergeable?: boolean | null;
        mergeable_state?: string | null;
      };
    }>;
    /** `PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge` */
    merge(params: {
      owner: string;
      repo: string;
      pull_number: number;
      merge_method: "merge" | "squash" | "rebase";
      commit_title?: string;
      commit_message?: string;
    }): Promise<{
      data: { merged?: boolean; sha?: string; message?: string };
    }>;
  };
}

let inMemoryToken: string | null = null;

/**
 * Stores the GitHub token strictly in-memory for the current page lifetime.
 * Never writes plaintext tokens to `localStorage`, `sessionStorage`, `cookie`, or `IndexedDB`.
 */
export function setSessionToken(token: string): void {
  inMemoryToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryToken;
}

export function clearSessionToken(): void {
  inMemoryToken = null;
}

export function isUnauthorizedError(err: unknown): boolean {
  if (typeof err === "object" && err !== null && "status" in err) {
    return (err as { status?: number }).status === 401;
  }
  return false;
}

export async function checkGitHubPermissions(
  client: OctokitLike,
  owner: string,
  repo: string,
  branch: string
): Promise<RepositoryPermissions> {
  try {
    const repoRes = await client.repos.get({ owner, repo });
    const branchRes = await client.repos.getBranch({ owner, repo, branch });
    const canRead = repoRes.data.permissions?.pull ?? true;
    const canPush = repoRes.data.permissions?.push ?? false;
    const isBranchProtected = branchRes.data.protected;

    return {
      canRead,
      canWriteDirect: canPush && !isBranchProtected,
      canCreatePullRequest: canPush || canRead,
      isBranchProtected,
      reason: isBranchProtected
        ? `Branch "${branch}" is protected; Pull Request mode recommended.`
        : undefined,
    };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      clearSessionToken();
      throw new GitHubAuthExpiredError();
    }
    throw err;
  }
}
