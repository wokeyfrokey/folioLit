import type {
  BranchInfo,
  CreatePullRequestRequest,
  MergeBranchRequest,
  MergeMethod,
  MergeResult,
  PullRequestResult,
  PullRequestSummary,
  RepositorySession,
} from "@core/ports/repository-driver.port";
import { GitHubAuthExpiredError, isUnauthorizedError, type OctokitLike } from "./auth";

/**
 * Raised when GitHub refuses a merge because the branches conflict (HTTP 409) or
 * the head is behind/blocked (HTTP 405). Carries the raw GitHub message so the
 * publish flow can point the writer at the exact colliding files.
 */
export class MergeConflictError extends Error {
  readonly status: number;
  readonly pullNumber: number | null;
  constructor(message: string, status: number, pullNumber: number | null = null) {
    super(message);
    this.name = "MergeConflictError";
    this.status = status;
    this.pullNumber = pullNumber;
  }
}

/** Raised when a branch name is already taken. */
export class BranchAlreadyExistsError extends Error {
  constructor(branch: string) {
    super(`Branch "${branch}" already exists in this repository.`);
    this.name = "BranchAlreadyExistsError";
  }
}

function rethrowAuth(err: unknown): never {
  if (isUnauthorizedError(err)) throw new GitHubAuthExpiredError();
  throw err;
}

function httpStatus(err: unknown): number | null {
  if (typeof err === "object" && err !== null && "status" in err) {
    return (err as { status?: number }).status ?? null;
  }
  return null;
}

function httpMessage(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const e = err as { message?: string; response?: { data?: unknown } };
    const body = e.response?.data;
    if (body && typeof body === "object" && "message" in body) {
      return String((body as { message: unknown }).message);
    }
    if (typeof e.message === "string") return e.message;
  }
  return String(err);
}

/** `GET /repos/{owner}/{repo}/branches` plus the default-branch marker. */
export async function listGitHubBranches(
  client: OctokitLike,
  session: RepositorySession
): Promise<BranchInfo[]> {
  let defaultBranch = session.branch;
  try {
    const repo = await client.repos.get({ owner: session.owner, repo: session.repo });
    defaultBranch = repo.data.default_branch ?? session.branch;
  } catch (err) {
    if (isUnauthorizedError(err)) rethrowAuth(err);
    // Falling back to the session branch keeps the picker usable on read-only tokens.
  }

  const branches: BranchInfo[] = [];
  try {
    for (let page = 1; page <= 3; page += 1) {
      const res = await client.repos.listBranches({
        owner: session.owner,
        repo: session.repo,
        per_page: 100,
        page,
      });
      for (const b of res.data) {
        branches.push({
          name: b.name,
          sha: b.commit.sha,
          isDefault: b.name === defaultBranch,
        });
      }
      if (res.data.length < 100) break;
    }
  } catch (err) {
    rethrowAuth(err);
  }

  if (branches.length === 0) {
    // Degenerate repos (or restricted tokens): keep at least the working branch.
    branches.push({ name: session.branch, sha: "", isDefault: true });
  }
  return branches.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

async function resolveBranchSha(
  client: OctokitLike,
  session: RepositorySession,
  branch: string
): Promise<string> {
  try {
    const res = await client.repos.getBranch({
      owner: session.owner,
      repo: session.repo,
      branch,
    });
    const sha = res.data.commit?.sha;
    if (sha) return sha;
  } catch {
    // fall through to getRef
  }
  try {
    const ref = await client.git.getRef({
      owner: session.owner,
      repo: session.repo,
      ref: `heads/${branch}`,
    });
    return ref.data.object.sha;
  } catch (err) {
    rethrowAuth(err);
  }
  throw new Error(`Base branch "${branch}" could not be resolved.`);
}

/** `POST /repos/{owner}/{repo}/git/refs` from a chosen base branch. */
export async function createGitHubBranch(
  client: OctokitLike,
  session: RepositorySession,
  newBranch: string,
  fromBranch: string
): Promise<BranchInfo> {
  const name = newBranch.trim().replace(/^refs\/heads\//, "").replace(/^\/+|\/+$/g, "");
  if (!name) throw new Error("New branch name is required.");
  if (/[\s~^:?*[\\]/.test(name) || name.includes("..")) {
    throw new Error(`"${name}" is not a valid Git branch name.`);
  }

  const sha = await resolveBranchSha(client, session, fromBranch);
  try {
    await client.git.createRef({
      owner: session.owner,
      repo: session.repo,
      ref: `refs/heads/${name}`,
      sha,
    });
  } catch (err) {
    const status = httpStatus(err);
    if (status === 422 && /already exists/i.test(httpMessage(err))) {
      throw new BranchAlreadyExistsError(name);
    }
    rethrowAuth(err);
  }
  return { name, sha, isDefault: false };
}

/** `POST /repos/{owner}/{repo}/pulls`, de-duplicated against an existing open PR. */
export async function createGitHubPullRequest(
  client: OctokitLike,
  session: RepositorySession,
  request: CreatePullRequestRequest
): Promise<PullRequestResult> {
  const title = request.title.trim();
  if (!title) throw new Error("Pull request title is required.");
  if (!request.headBranch.trim() || !request.baseBranch.trim()) {
    throw new Error("Both a head and a base branch are required.");
  }

  const body =
    request.body?.trim() ||
    `Narrative updates from Master Script Studio.\n\n\`${request.headBranch}\` → \`${request.baseBranch}\``;

  const openPr = async (): Promise<PullRequestResult | null> => {
    const res = await client.pulls.list({
      owner: session.owner,
      repo: session.repo,
      head: `${session.owner}:${request.headBranch}`,
      base: request.baseBranch,
      state: "open",
    });
    const found = res.data[0];
    if (!found) return null;
    return {
      number: found.number,
      url: found.html_url,
      state: found.state ?? "open",
      headBranch: request.headBranch,
      baseBranch: request.baseBranch,
      title: found.title ?? title,
    };
  };

  try {
    const created = await client.pulls.create({
      owner: session.owner,
      repo: session.repo,
      title,
      head: request.headBranch,
      base: request.baseBranch,
      body,
      draft: request.draft ?? false,
    });
    return {
      number: created.data.number,
      url: created.data.html_url,
      state: created.data.state ?? "open",
      headBranch: created.data.head?.ref ?? request.headBranch,
      baseBranch: created.data.base?.ref ?? request.baseBranch,
      title: created.data.title ?? title,
    };
  } catch (err) {
    // GitHub answers 422 when an open PR already covers this head→base pair.
    if (httpStatus(err) === 422) {
      try {
        const existing = await openPr();
        if (existing) return existing;
      } catch {
        // fall through to the original failure
      }
    }
    rethrowAuth(err);
  }
}

/** Open PRs for the merge picker. */
export async function listGitHubPullRequests(
  client: OctokitLike,
  session: RepositorySession,
  options: { state?: "open" | "closed" | "all"; baseBranch?: string } = {}
): Promise<PullRequestSummary[]> {
  try {
    const res = await client.pulls.list({
      owner: session.owner,
      repo: session.repo,
      state: options.state ?? "open",
      ...(options.baseBranch ? { base: options.baseBranch } : {}),
      per_page: 50,
      sort: "updated",
      direction: "desc",
    });
    return res.data.map((pr) => ({
      number: pr.number,
      title: pr.title ?? `PR #${pr.number}`,
      url: pr.html_url,
      state: pr.state ?? "open",
      headBranch: pr.head?.ref ?? "",
      baseBranch: pr.base?.ref ?? "",
      mergeable: pr.mergeable ?? null,
      mergeableState: pr.mergeable_state ?? undefined,
    }));
  } catch (err) {
    rethrowAuth(err);
  }
}

/** `PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge` */
export async function mergeGitHubPullRequest(
  client: OctokitLike,
  session: RepositorySession,
  pullNumber: number,
  options: { mergeMethod: MergeMethod; commitMessage?: string }
): Promise<MergeResult> {
  let headBranch = "";
  let baseBranch = "";
  try {
    const pr = await client.pulls.get({
      owner: session.owner,
      repo: session.repo,
      pull_number: pullNumber,
    });
    headBranch = pr.data.head?.ref ?? "";
    baseBranch = pr.data.base?.ref ?? "";
    if (pr.data.state === "closed") {
      throw new MergeConflictError(
        `Pull request #${pullNumber} is already closed.`,
        409,
        pullNumber
      );
    }
    if (pr.data.mergeable === false) {
      throw new MergeConflictError(
        `Merge conflict: pull request #${pullNumber} is not mergeable` +
          (pr.data.mergeable_state ? ` (${pr.data.mergeable_state})` : "") +
          `. Re-sync the branch with ${baseBranch || "the base branch"} before merging.`,
        409,
        pullNumber
      );
    }
  } catch (err) {
    if (err instanceof MergeConflictError) throw err;
    if (isUnauthorizedError(err)) rethrowAuth(err);
    // Some mocks/tokens cannot GET a single PR; merge anyway and let the merge call decide.
  }

  try {
    const res = await client.pulls.merge({
      owner: session.owner,
      repo: session.repo,
      pull_number: pullNumber,
      merge_method: options.mergeMethod,
      ...(options.commitMessage ? { commit_message: options.commitMessage } : {}),
    });
    if (res.data.merged === false) {
      throw new MergeConflictError(
        res.data.message || `GitHub refused to merge pull request #${pullNumber}.`,
        405,
        pullNumber
      );
    }
    return {
      mergeCommitSha: res.data.sha ?? "",
      baseBranch,
      headBranch,
      method: options.mergeMethod,
      alreadyUpToDate: false,
    };
  } catch (err) {
    const status = httpStatus(err);
    if (status === 409 || status === 405) {
      throw new MergeConflictError(
        `Merge conflict while merging pull request #${pullNumber}: ${httpMessage(err)}`,
        status,
        pullNumber
      );
    }
    rethrowAuth(err);
  }
}

/**
 * Branch-to-branch merge via `POST /repos/{owner}/{repo}/merges`, falling back to
 * a throwaway PR + merge when the direct endpoint is unavailable or blocked by
 * branch protection.
 */
export async function mergeGitHubBranch(
  client: OctokitLike,
  session: RepositorySession,
  request: MergeBranchRequest
): Promise<MergeResult> {
  const { headBranch, baseBranch, mergeMethod } = request;
  if (!headBranch.trim() || !baseBranch.trim()) {
    throw new Error("Select both a source branch and a target base branch.");
  }
  if (headBranch === baseBranch) {
    throw new Error("The source and target branches must differ.");
  }

  if (client.repos.mergeBranch) {
    try {
      const res = await client.repos.mergeBranch({
        owner: session.owner,
        repo: session.repo,
        base: baseBranch,
        head: headBranch,
        ...(request.commitMessage ? { commit_message: request.commitMessage } : {}),
      });
      const sha = res.data?.sha ?? "";
      return {
        mergeCommitSha: sha,
        baseBranch,
        headBranch,
        method: mergeMethod,
        // 204 No Content => base already contains head.
        alreadyUpToDate: sha === "",
      };
    } catch (err) {
      const status = httpStatus(err);
      if (status === 409 || status === 404) {
        throw new MergeConflictError(
          `Merge conflict merging ${headBranch} into ${baseBranch}: ${httpMessage(err)}`,
          status ?? 409
        );
      }
      if (isUnauthorizedError(err)) rethrowAuth(err);
      // 403/405 (protection rules) fall through to the PR route below.
    }
  }

  // PR fallback: open (or reuse) a PR for this pair, then merge it.
  const pr = await createGitHubPullRequest(client, session, {
    headBranch,
    baseBranch,
    title: `Merge ${headBranch} into ${baseBranch}`,
    body: "Opened automatically by Master Script Studio because the direct merge endpoint was unavailable.",
  });
  return mergeGitHubPullRequest(client, session, pr.number, {
    mergeMethod,
    commitMessage: request.commitMessage,
  });
}
