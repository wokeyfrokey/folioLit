import { isLineTagsPath } from "@core/line-tags";
import { isThoughtFormulasPath } from "@core/thought-formulas";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { LintDiagnostic, ProjectSchema } from "@core/ast/schema-contract";
import type { DialectDriver } from "@core/ports/dialect-driver.port";
import type {
  PushBatchRequest,
  PushBatchResult,
  PushProgressEvent,
  RepositorySession,
} from "@core/ports/repository-driver.port";
import {
  GitHubAuthExpiredError,
  isUnauthorizedError,
  type OctokitLike,
} from "./auth";

export class ScopeViolationError extends Error {
  constructor(repoPath: string, targetDialogueDir: string) {
    super(
      `ScopeViolationError: Path "${repoPath}" is outside allowed targetDialogueDir "${targetDialogueDir}".`
    );
    this.name = "ScopeViolationError";
  }
}

export class LintBlockerError extends Error {
  readonly diagnostics: LintDiagnostic[];
  constructor(diagnostics: LintDiagnostic[]) {
    super(
      `Push blocked by ${diagnostics.length} Tier 1 linter error(s): ${diagnostics
        .map((d) => `${d.code} (${d.repoPath}:${d.line})`)
        .join(", ")}`
    );
    this.name = "LintBlockerError";
    this.diagnostics = diagnostics;
  }
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function assertPathInScope(
  repoPath: string,
  targetDialogueDir: string,
  allowedExtraPrefixes?: readonly string[]
): string {
  const normPath = normalizePath(repoPath);
  if (!normPath || normPath.split("/").includes("..")) {
    throw new ScopeViolationError(repoPath, targetDialogueDir);
  }
  // Root sidecar JSON files for Thought Connections & structured line tags are always allowlisted.
  if (isThoughtFormulasPath(normPath) || isLineTagsPath(normPath)) {
    return normPath;
  }
  if (allowedExtraPrefixes && allowedExtraPrefixes.length > 0) {
    for (const rawPrefix of allowedExtraPrefixes) {
      const prefix = normalizePath(rawPrefix);
      if (prefix && normPath.startsWith(`${prefix}/`)) {
        return normPath;
      }
    }
  }
  const normDir = normalizePath(targetDialogueDir);
  if (normDir === "") {
    return normPath;
  }
  if (!normPath.startsWith(`${normDir}/`)) {
    throw new ScopeViolationError(repoPath, targetDialogueDir);
  }
  return normPath;
}

function formatCommitMessage(request: PushBatchRequest): string {
  if (!request.coAuthors || request.coAuthors.length === 0) {
    return request.commitMessage;
  }
  const trailers = request.coAuthors
    .map((c) => `Co-authored-by: ${c.name} <${c.email}>`)
    .join("\n");
  return `${request.commitMessage.trimEnd()}\n\n${trailers}`;
}

export interface PushBatchOptions {
  dialect?: DialectDriver;
  project?: NarrativeProjectAST;
  schema?: ProjectSchema;
  dateProvider?: () => Date;
  baseBlobShas?: Record<string, string>;
  /** Live milestone sink (Push Activity console). Never fails the push. */
  onProgress?: (event: PushProgressEvent) => void;
}

export async function pushGitHubBatch(
  client: OctokitLike,
  session: RepositorySession,
  request: PushBatchRequest,
  options?: PushBatchOptions
): Promise<PushBatchResult> {
  const emit = (
    step: PushProgressEvent["step"],
    message: string,
    rest?: Partial<Pick<PushProgressEvent, "current" | "total" | "detail">>
  ) => {
    try {
      options?.onProgress?.({ step, message, timestamp: Date.now(), ...rest });
    } catch {
      /* a broken listener must never fail a push */
    }
  };
  emit(
    "scope",
    `Checked ${request.mutations.length} change${
      request.mutations.length === 1 ? "" : "s"
    } against ${request.targetDialogueDir}/ + linter`
  );
  // 1. Enforce targetDialogueDir (+ allowlisted formula .tres prefixes) before any API call
  for (const mutation of request.mutations) {
    assertPathInScope(
      mutation.repoPath,
      request.targetDialogueDir,
      request.allowedExtraPrefixes
    );
    if (mutation.kind === "delete" && mutation.sidecarPaths) {
      for (const sidecar of mutation.sidecarPaths) {
        assertPathInScope(
          sidecar,
          request.targetDialogueDir,
          request.allowedExtraPrefixes
        );
      }
    }
  }

  // 2. Enforce Tier 1 linter blockers (DM001-DM005) before creating any blob
  if (options?.dialect && options.project && options.schema) {
    const diagnostics = options.dialect.lintWorkspace(
      options.project,
      options.schema
    );
    const blockers = diagnostics.filter((d) => d.severity === "error");
    if (blockers.length > 0) {
      throw new LintBlockerError(blockers);
    }
  }

  try {
    // 3. Resolve base_tree from baseCommitSha
    const baseCommit = await client.git.getCommit({
      owner: session.owner,
      repo: session.repo,
      commit_sha: request.baseCommitSha,
    });
    emit(
      "base",
      `Base commit ${request.baseCommitSha.slice(0, 7)} loaded`,
      { total: request.mutations.length, current: 0 }
    );

    const treeEntries: Array<{
      path: string;
      mode: "100644";
      type: "blob";
      sha: string | null;
    }> = [];
    const committedPaths: string[] = [];
    const deletedPaths: string[] = [];

    let pushedCount = 0;
    for (const mutation of request.mutations) {
      const cleanPath = normalizePath(mutation.repoPath);
      if (mutation.kind === "upsert") {
        const blob = await client.git.createBlob({
          owner: session.owner,
          repo: session.repo,
          content: mutation.content,
          encoding: "utf-8",
        });
        treeEntries.push({
          path: cleanPath,
          mode: "100644",
          type: "blob",
          sha: blob.data.sha,
        });
        committedPaths.push(cleanPath);

        // Godot 4.7 .dialogue.uid move-on-rename hygiene
        const oldPath = (mutation as { oldRepoPath?: string }).oldRepoPath;
        if (oldPath && normalizePath(oldPath) !== cleanPath) {
          const cleanOld = normalizePath(oldPath);
          const oldUidPath = `${cleanOld}.uid`;
          const newUidPath = `${cleanPath}.uid`;
          const oldUidSha = options?.baseBlobShas?.[oldUidPath];
          if (oldUidSha) {
            treeEntries.push({
              path: newUidPath,
              mode: "100644",
              type: "blob",
              sha: oldUidSha,
            });
            treeEntries.push({
              path: oldUidPath,
              mode: "100644",
              type: "blob",
              sha: null,
            });
            committedPaths.push(newUidPath);
            deletedPaths.push(oldUidPath);
          }
          const oldImportPath = `${cleanOld}.import`;
          if (options?.baseBlobShas?.[oldImportPath]) {
            treeEntries.push({
              path: oldImportPath,
              mode: "100644",
              type: "blob",
              sha: null,
            });
            deletedPaths.push(oldImportPath);
          }
        }
      } else {
        treeEntries.push({
          path: cleanPath,
          mode: "100644",
          type: "blob",
          sha: null,
        });
        deletedPaths.push(cleanPath);

        if (mutation.sidecarPaths) {
          for (const sidecar of mutation.sidecarPaths) {
            const cleanSidecar = normalizePath(sidecar);
            treeEntries.push({
              path: cleanSidecar,
              mode: "100644",
              type: "blob",
              sha: null,
            });
            deletedPaths.push(cleanSidecar);
          }
        }
      }
      pushedCount += 1;
      const leaf = cleanPath.split("/").pop() ?? cleanPath;
      emit(
        "blob",
        mutation.kind === "upsert"
          ? `Uploaded ${leaf}`
          : `Removed ${leaf}${
              mutation.sidecarPaths?.length
                ? ` (+${mutation.sidecarPaths.length} sidecar)`
                : ""
            }`,
        { current: pushedCount, total: request.mutations.length, detail: cleanPath }
      );
    }

    const newTree = await client.git.createTree({
      owner: session.owner,
      repo: session.repo,
      base_tree: baseCommit.data.tree.sha,
      tree: treeEntries,
    });
    emit("tree", `Commit tree assembled (${treeEntries.length} entries)`);

    const newCommit = await client.git.createCommit({
      owner: session.owner,
      repo: session.repo,
      message: formatCommitMessage(request),
      tree: newTree.data.sha,
      parents: [request.baseCommitSha],
    });
    emit("commit", `Commit ${newCommit.data.sha.slice(0, 7)} created`);

    const newCommitSha = newCommit.data.sha;

    if (request.mode === "direct") {
      await client.git.updateRef({
        owner: session.owner,
        repo: session.repo,
        ref: `heads/${session.branch}`,
        sha: newCommitSha,
        force: false,
      });
      emit(
        "ref",
        `Branch ${session.branch} moved to ${newCommitSha.slice(0, 7)}`
      );
      emit(
        "done",
        `Pushed ${committedPaths.length} file(s), removed ${deletedPaths.length}`
      );

      return {
        newCommitSha,
        branch: session.branch,
        committedPaths,
        deletedPaths,
      };
    }

    // Pull-request mode
    const now = options?.dateProvider ? options.dateProvider() : new Date();
    const dateSlug = now.toISOString().slice(0, 10);
    const prBranch = `narrative/studio-batch-${dateSlug}`;

    try {
      await client.git.getRef({
        owner: session.owner,
        repo: session.repo,
        ref: `heads/${prBranch}`,
      });
      await client.git.updateRef({
        owner: session.owner,
        repo: session.repo,
        ref: `heads/${prBranch}`,
        sha: newCommitSha,
        force: false,
      });
    } catch {
      await client.git.createRef({
        owner: session.owner,
        repo: session.repo,
        ref: `refs/heads/${prBranch}`,
        sha: newCommitSha,
      });
    }
    emit("ref", `Branch ${prBranch} points at ${newCommitSha.slice(0, 7)}`);

    const existingPrs = await client.pulls.list({
      owner: session.owner,
      repo: session.repo,
      head: `${session.owner}:${prBranch}`,
      base: session.branch,
      state: "open",
    });

    let pullRequestUrl = existingPrs.data[0]?.html_url;
    if (!pullRequestUrl) {
      const createdPr = await client.pulls.create({
        owner: session.owner,
        repo: session.repo,
        title: request.prTitle ?? request.commitMessage,
        head: prBranch,
        base: session.branch,
        body:
          request.prBody ??
          `Automated narrative batch from Master Script Studio.\n\n- Updated: ${committedPaths.length}\n- Deleted: ${deletedPaths.length}`,
      });
      pullRequestUrl = createdPr.data.html_url;
      emit("pr", `Pull request opened → ${pullRequestUrl}`, {
        detail: pullRequestUrl,
      });
    } else {
      emit("pr", `Existing open PR reused → ${pullRequestUrl}`, {
        detail: pullRequestUrl,
      });
    }
    emit(
      "done",
      `Pushed ${committedPaths.length} file(s) onto ${prBranch} for PR`
    );

    return {
      newCommitSha,
      branch: prBranch,
      pullRequestUrl,
      committedPaths,
      deletedPaths,
    };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      throw new GitHubAuthExpiredError();
    }
    throw err;
  }
}
