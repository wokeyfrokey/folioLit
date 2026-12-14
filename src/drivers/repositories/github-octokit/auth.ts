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
      };
    }>;
    getBranch(params: { owner: string; repo: string; branch: string }): Promise<{
      data: {
        protected: boolean;
      };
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
      head: string;
      base: string;
      state: "open" | "closed" | "all";
    }): Promise<{ data: Array<{ number: number; html_url: string }> }>;
    create(params: {
      owner: string;
      repo: string;
      title: string;
      head: string;
      base: string;
      body?: string;
    }): Promise<{ data: { number: number; html_url: string } }>;
  };
}

const SESSION_TOKEN_KEY = "mss_github_session_token";
let inMemoryToken: string | null = null;

/**
 * Stores the GitHub token in-memory and in `sessionStorage` (if available).
 * Never writes plaintext tokens to `localStorage`.
 */
export function setSessionToken(token: string): void {
  inMemoryToken = token;
  if (typeof globalThis.sessionStorage !== "undefined") {
    try {
      globalThis.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    } catch {
      // Ignore storage quota/sandbox errors
    }
  }
}

export function getSessionToken(): string | null {
  if (inMemoryToken) {
    return inMemoryToken;
  }
  if (typeof globalThis.sessionStorage !== "undefined") {
    try {
      return globalThis.sessionStorage.getItem(SESSION_TOKEN_KEY);
    } catch {
      return null;
    }
  }
  return null;
}

export function clearSessionToken(): void {
  inMemoryToken = null;
  if (typeof globalThis.sessionStorage !== "undefined") {
    try {
      globalThis.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    } catch {
      // Ignore
    }
  }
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
