import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import {
  MODAL_TRANSITION,
  MODAL_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { LintDiagnostic, ProjectSchema } from "@core/ast/schema-contract";
import {
  isAuthExpiredError,
  isMergeConflictError,
  type BranchInfo,
  type MergeMethod,
  type PullRequestResult,
  type PullRequestSummary,
  type RepoMutation,
  type RepositorySession,
} from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import { collectDraftTexts } from "./publish-baseline";

import { findDanglingPortals } from "@core/beat-mutations";
import type { MergeConflict } from "@core/merge/three-way-cst-merge";

export interface PublishModalProps {
  isOpen: boolean;
  project: NarrativeProjectAST;
  schema: ProjectSchema;
  isSandbox: boolean;
  branchProtected: boolean;
  session?: RepositorySession | null;
  pushLockHolder?: string | null;
  totalStagedCount?: number;
  conflicts?: readonly MergeConflict[];
  onResolveConflict?: (
    conflict: MergeConflict,
    choice: "upstream" | "ours" | "combine"
  ) => void;
  /** Called after a real commit lands so the studio can rebaseline its drafts. */
  onPublished?: (result: {
    newCommitSha: string;
    committedPaths: string[];
    deletedPaths: string[];
    pullRequestUrl?: string;
  }) => void;
  /**
   * Called after a branch/PR merge lands on `baseBranch`, so the studio can advance
   * its recorded base SHA once the remote really contains the merged drafts.
   */
  onMergeCompleted?: (result: {
    mergeCommitSha: string;
    baseBranch: string;
    headBranch: string;
    method: MergeMethod;
  }) => void;
  /** Session expired mid-publish: show the non-destructive reconnect banner. */
  onAuthExpired?: () => void;
  onClose: () => void;
}

type Workflow = "push" | "pull-request" | "merge";

const WORKFLOWS: Array<{ id: Workflow; label: string; hint: string }> = [
  { id: "push", label: "Push to Branch", hint: "Commit straight onto a branch" },
  { id: "pull-request", label: "Create Pull Request", hint: "Push a head branch, open a PR" },
  { id: "merge", label: "Merge Branch / PR", hint: "Land a branch or PR on the base" },
];

export function PublishModal({
  isOpen,
  project,
  schema,
  isSandbox,
  branchProtected,
  session,
  pushLockHolder,
  totalStagedCount = 0,
  conflicts = [],
  onResolveConflict,
  onPublished,
  onMergeCompleted,
  onAuthExpired,
  onClose,
}: PublishModalProps) {
  const [commitMessage, setCommitMessage] = useState(
    "feat(dialogue): update narrative scripts"
  );
  const [workflow, setWorkflow] = useState<Workflow>(
    branchProtected ? "pull-request" : "push"
  );
  const [publishing, setPublishing] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isConflictError, setIsConflictError] = useState(false);

  // Branch plumbing
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [targetBranch, setTargetBranch] = useState(project.branch);
  const [createNewBranch, setCreateNewBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [newBranchFrom, setNewBranchFrom] = useState(project.branch);

  // Pull-request plumbing
  const [prTitle, setPrTitle] = useState(commitMessage);
  const [prBody, setPrBody] = useState("");
  const [prHead, setPrHead] = useState("");
  const [prBase, setPrBase] = useState(project.branch);
  const [openedPr, setOpenedPr] = useState<PullRequestResult | null>(null);

  // Merge plumbing
  const [mergeSource, setMergeSource] = useState<"branch" | "pr">("branch");
  const [mergeHead, setMergeHead] = useState("");
  const [mergeBase, setMergeBase] = useState(project.branch);
  const [mergePrNumber, setMergePrNumber] = useState<number | null>(null);
  const [mergeMethod, setMergeMethod] = useState<MergeMethod>("squash");
  const [openPrs, setOpenPrs] = useState<PullRequestSummary[]>([]);

  const diagnostics: LintDiagnostic[] = useMemo(() => {
    if (!isOpen) return [];
    return driverRegistry.getActiveDialect().lintWorkspace(project, schema);
  }, [isOpen, project, schema]);

  const blockers = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");

  const danglingPortals = useMemo(() => {
    if (!isOpen) return [];
    const list: Array<{ repoPath: string; targetTitle: string }> = [];
    for (const file of Object.values(project.files)) {
      if (!file.dirty) continue;
      for (const info of findDanglingPortals(file)) {
        list.push({ repoPath: file.repoPath, targetTitle: info.targetTitle });
      }
    }
    return list;
  }, [isOpen, project.files]);

  const refreshBranches = useCallback(async () => {
    if (!session) return;
    setBranchesLoading(true);
    try {
      const driver = driverRegistry.getActiveRepository();
      const list = await driver.listBranches(session);
      setBranches(list);
      setNewBranchFrom((prev) =>
        list.some((b) => b.name === prev) ? prev : (list.find((b) => b.isDefault)?.name ?? project.branch)
      );
    } catch (err) {
      if (isAuthExpiredError(err)) {
        setErrorMsg(
          "GitHub session expired · branch list unavailable. Reconnect to publish."
        );
        onAuthExpired?.();
      } else {
        setErrorMsg(describeError(err));
      }
    } finally {
      setBranchesLoading(false);
    }
  }, [session, project.branch]);

  useEffect(() => {
    if (!isOpen) return;
    setResultMsg(null);
    setErrorMsg(null);
    setIsConflictError(false);
    void refreshBranches();
    if (session) {
      const driver = driverRegistry.getActiveRepository();
      driver
        .listPullRequests(session, { state: "open" })
        .then(setOpenPrs)
        .catch(() => setOpenPrs([]));
    }
  }, [isOpen, session, refreshBranches]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const draftMutations = useCallback((): RepoMutation[] => {
    const drafts = collectDraftTexts(project, driverRegistry.getActiveDialect());
    return Object.values(project.files).map((file) => ({
      kind: "upsert" as const,
      repoPath: file.repoPath,
      content: drafts[file.fileId] ?? "",
    }));
  }, [project]);

  /**
   * Resolves the branch the drafts should land on, creating it from the chosen
   * base when the writer opted for "+ Create New Branch".
   */
  const ensureHeadBranch = useCallback(
    async (requested: string, baseRef: string): Promise<string> => {
      const name = requested.trim();
      if (!createNewBranch) return name;
      if (!session) return name;
      if (!name) throw new Error("Enter a name for the new branch.");
      const driver = driverRegistry.getActiveRepository();
      try {
        await driver.createBranch(session, name, baseRef);
      } catch (err) {
        // An existing branch with the same name is fine: we just commit onto it.
        if (!/already exists/i.test(describeError(err))) throw err;
      }
      setCreateNewBranch(false);
      setBranches((prev) =>
        prev.some((b) => b.name === name) ? prev : [...prev, { name, sha: "", isDefault: false }]
      );
      return name;
    },
    [createNewBranch, session]
  );

  const fail = (err: unknown) => {
    if (isAuthExpiredError(err)) {
      setIsConflictError(false);
      setErrorMsg(
        "GitHub session expired · nothing was pushed. Your drafts are safe in the studio."
      );
      onAuthExpired?.();
      return;
    }
    const conflict = isMergeConflictError(err);
    setIsConflictError(conflict);
    setErrorMsg(
      conflict
        ? `Merge conflict · ${describeError(err)}`
        : describeError(err)
    );
  };

  const handlePush = async () => {
    if (blockers.length > 0 || pushLockHolder) return;
    setPublishing(true);
    setErrorMsg(null);
    setIsConflictError(false);
    try {
      const mutations = draftMutations();
      const branch = await ensureHeadBranch(targetBranch, newBranchFrom);
      if (!session) {
        setResultMsg(
          `Prepared ${mutations.length} file(s) for branch "${branch}" · commit "${commitMessage}". ` +
            `Connect GitHub to push.`
        );
        return;
      }
      const driver = driverRegistry.getActiveRepository();
      const result = await driver.pushToBranch(session, branch, {
        baseCommitSha: project.baseCommitSha ?? "",
        targetDialogueDir: project.targetDialogueDir,
        commitMessage,
        mutations,
      });
      onPublished?.({
        newCommitSha: result.newCommitSha,
        committedPaths: result.committedPaths,
        deletedPaths: result.deletedPaths,
      });
      setResultMsg(
        `Pushed ${result.committedPaths.length} file(s) to ${branch} · ` +
          `${result.newCommitSha.slice(0, 7)} · baseline rebaselined`
      );
    } catch (err) {
      fail(err);
    } finally {
      setPublishing(false);
    }
  };

  const handlePullRequest = async () => {
    if (blockers.length > 0 || pushLockHolder) return;
    setPublishing(true);
    setErrorMsg(null);
    setIsConflictError(false);
    try {
      const mutations = draftMutations();
      const head = await ensureHeadBranch(
        createNewBranch ? newBranchName : prHead || targetBranch,
        newBranchFrom
      );
      if (!head) throw new Error("Choose or create a head branch for the pull request.");
      if (!session) {
        setResultMsg(
          `Prepared ${mutations.length} file(s) for PR ${head} → ${prBase}. Connect GitHub to open it.`
        );
        return;
      }
      const driver = driverRegistry.getActiveRepository();
      const pushed = await driver.pushToBranch(session, head, {
        baseCommitSha: project.baseCommitSha ?? "",
        targetDialogueDir: project.targetDialogueDir,
        commitMessage,
        mutations,
      });
      const pr = await driver.createPullRequest(session, {
        headBranch: head,
        baseBranch: prBase,
        title: prTitle.trim() || commitMessage,
        body: prBody.trim() || undefined,
      });
      setOpenedPr(pr);
      onPublished?.({
        newCommitSha: pushed.newCommitSha,
        committedPaths: pushed.committedPaths,
        deletedPaths: pushed.deletedPaths,
        pullRequestUrl: pr.url,
      });
      setMergeHead(head);
      setMergePrNumber(pr.number);
      setResultMsg(
        `Pull request #${pr.number} opened: ${head} → ${prBase} (${pr.url})`
      );
    } catch (err) {
      fail(err);
    } finally {
      setPublishing(false);
    }
  };

  const handleMerge = async () => {
    if (pushLockHolder) return;
    setPublishing(true);
    setErrorMsg(null);
    setIsConflictError(false);
    try {
      if (!session) {
        setResultMsg("Connect a GitHub repository before merging branches.");
        return;
      }
      const driver = driverRegistry.getActiveRepository();
      const result =
        mergeSource === "pr"
          ? mergePrNumber === null
            ? (() => {
                throw new Error("Select an open pull request to merge.");
              })()
            : await driver.mergePullRequest(session, mergePrNumber, { mergeMethod })
          : await driver.mergeBranch(session, {
              headBranch: mergeHead,
              baseBranch: mergeBase,
              mergeMethod,
            });
      onMergeCompleted?.({
        mergeCommitSha: result.mergeCommitSha,
        baseBranch: result.baseBranch,
        headBranch: result.headBranch,
        method: result.method,
      });
      void refreshBranches();
      setResultMsg(
        result.alreadyUpToDate
          ? `${result.headBranch} is already up to date with ${result.baseBranch} — nothing to merge.`
          : `Merged ${result.headBranch} into ${result.baseBranch} (${result.method}) · ${result.mergeCommitSha.slice(0, 7)}`
      );
    } catch (err) {
      fail(err);
    } finally {
      setPublishing(false);
    }
  };

  const branchOptions = (
    <>
      {branches.map((b) => (
        <option key={b.name} value={b.name}>
          {b.name}
          {b.isDefault ? " · default" : ""}
        </option>
      ))}
    </>
  );

  const activeWorkflow = workflow;

  return (
    <AnimatePresence>
      {isOpen && (
    <m.div
      key="publish-modal-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(15, 23, 42, 0.45)", backdropFilter: "blur(6px)" }}
    >
      <m.div
        key="publish-modal-card"
        variants={MODAL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        transition={MODAL_TRANSITION}
        className="w-full max-w-2xl rounded-2xl border p-6 shadow-2xl space-y-4"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Publish to GitHub</h2>
          <m.button
            type="button"
            onClick={onClose}
            whileTap={TAP_DETENT}
            transition={SPRING_TACTILE}
            className="text-xs underline"
          >
            Close
          </m.button>
        </div>

        {pushLockHolder && (
          <div className="rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-900">
            {pushLockHolder} is currently publishing. Please wait...
          </div>
        )}

        {conflicts.length > 0 && (
          <div className="space-y-2 text-xs">
            <div className="font-semibold text-amber-700">
              3-Way Conflict Resolver ({conflicts.length} remaining)
            </div>
            {conflicts.map((c) => (
              <div
                key={`${c.filePath}::${c.nodeUid}`}
                className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 space-y-2 text-amber-950"
              >
                <div className="font-mono text-[11px] font-semibold">
                  {c.filePath} ({c.nodeUid})
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                  <div className="rounded bg-white/80 p-1.5">
                    <div className="font-semibold opacity-70">Upstream</div>
                    <div>{c.upstreamText}</div>
                  </div>
                  <div className="rounded bg-white/80 p-1.5">
                    <div className="font-semibold opacity-70">Ours (Studio)</div>
                    <div>{c.localText}</div>
                  </div>
                </div>
                {onResolveConflict && (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => onResolveConflict(c, "upstream")}
                      className="rounded border bg-white px-2 py-0.5 text-[11px] font-medium"
                    >
                      Keep Upstream
                    </button>
                    <button
                      type="button"
                      onClick={() => onResolveConflict(c, "ours")}
                      className="rounded border bg-white px-2 py-0.5 text-[11px] font-medium"
                    >
                      Keep Ours
                    </button>
                    <button
                      type="button"
                      onClick={() => onResolveConflict(c, "combine")}
                      className="rounded border bg-white px-2 py-0.5 text-[11px] font-medium"
                    >
                      Combine
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 text-xs">
          <div className="font-semibold">
            Pre-Push Linter Gate ({blockers.length} blockers, {warnings.length} warnings)
          </div>
          {blockers.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-rose-300 bg-rose-50 p-2 text-rose-900">
              {blockers.map((b, i) => (
                <li key={i}>
                  <strong>{b.code}</strong> ({b.repoPath}:{b.line}): {b.message}
                </li>
              ))}
            </ul>
          )}
          {danglingPortals.length > 0 && (
            <div
              data-testid="mss-publish-dangling-warning"
              className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-900"
            >
              <div className="font-semibold">
                Dangling portals ({danglingPortals.length})
              </div>
              <ul className="mt-1 space-y-0.5 text-[11px]">
                {danglingPortals.map((dp, idx) => (
                  <li key={`${dp.repoPath}::${dp.targetTitle}::${idx}`}>
                    {dp.repoPath}: <code>=&gt; {dp.targetTitle}</code> (missing <code>~ {dp.targetTitle}</code>)
                  </li>
                ))}
              </ul>
            </div>
          )}
          {totalStagedCount > 0 && (
            <div
              data-testid="mss-publish-staged-notice"
              className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-900"
            >
              <strong>{totalStagedCount}</strong> unattached staged{" "}
              {totalStagedCount === 1 ? "node" : "nodes"} in workbench memory (not in{" "}
              <code>.dialogue</code> and will not be published).
            </div>
          )}
        </div>

        {/* Workflow selector */}
        <div
          className="grid grid-cols-3 gap-1 rounded-xl border p-1 text-[11px]"
          style={{ borderColor: "var(--mss-border)" }}
          role="tablist"
          aria-label="GitHub workflow"
          data-testid="mss-workflow-tabs"
        >
          {WORKFLOWS.map((w) => (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={activeWorkflow === w.id}
              onClick={() => setWorkflow(w.id)}
              className="rounded-lg px-2 py-1.5 text-left"
              style={
                activeWorkflow === w.id
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : undefined
              }
            >
              <span className="block font-semibold">{w.label}</span>
              <span className="block opacity-70">{w.hint}</span>
            </button>
          ))}
        </div>

        <div className="space-y-2 text-xs">
          <label className="block font-medium">Conventional Commit Message</label>
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
          />
          <p className="opacity-60">
            {branchesLoading ? "Loading branches…" : `${branches.length} branch(es) available`}
            {session ? ` · connected as ${session.owner}/${session.repo}` : " · not connected"}
          </p>
        </div>

        {workflow === "push" && (
          <div className="space-y-2 rounded-xl border p-3 text-xs" style={{ borderColor: "var(--mss-border)" }}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={createNewBranch}
                onChange={(e) => setCreateNewBranch(e.target.checked)}
              />
              + Create New Branch
            </label>
            {createNewBranch ? (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="new-branch-name"
                  value={newBranchName}
                  onChange={(e) => {
                    setNewBranchName(e.target.value);
                    setTargetBranch(e.target.value);
                    setPrHead(e.target.value);
                  }}
                  className="rounded-lg border px-2 py-1.5"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                />
                <select
                  value={newBranchFrom}
                  onChange={(e) => setNewBranchFrom(e.target.value)}
                  aria-label="Create new branch from"
                  className="rounded-lg border px-2 py-1.5"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                >
                  {branchOptions}
                </select>
              </div>
            ) : (
              <label className="block space-y-1">
                <span className="font-medium">Push directly to branch</span>
                <select
                  value={targetBranch}
                  onChange={(e) => {
                    setTargetBranch(e.target.value);
                    setPrHead(e.target.value);
                  }}
                  aria-label="Target branch"
                  className="w-full rounded-lg border px-2 py-1.5"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                >
                  {branchOptions}
                </select>
              </label>
            )}
            {branchProtected && !createNewBranch && (
              <p className="text-amber-700">
                {targetBranch} is protected — prefer a Pull Request.
              </p>
            )}
          </div>
        )}

        {workflow === "pull-request" && (
          <div className="space-y-2 rounded-xl border p-3 text-xs" style={{ borderColor: "var(--mss-border)" }}>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="font-medium">Head branch (source)</span>
                <select
                  value={prHead}
                  onChange={(e) => setPrHead(e.target.value)}
                  disabled={createNewBranch}
                  className="w-full rounded-lg border px-2 py-1.5"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                >
                  <option value="">Select branch…</option>
                  {branchOptions}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium">Base branch (target)</span>
                <select
                  value={prBase}
                  onChange={(e) => setPrBase(e.target.value)}
                  aria-label="Pull request base branch"
                  className="w-full rounded-lg border px-2 py-1.5"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                >
                  {branchOptions}
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={createNewBranch}
                onChange={(e) => {
                  setCreateNewBranch(e.target.checked);
                  if (e.target.checked && !newBranchName) setPrHead("");
                }}
              />
              + Create New Branch from {newBranchFrom}
            </label>
            {createNewBranch && (
              <input
                type="text"
                placeholder="feature/writing-branch"
                value={newBranchName}
                onChange={(e) => {
                  setNewBranchName(e.target.value);
                  setPrHead(e.target.value);
                }}
                className="w-full rounded-lg border px-2 py-1.5"
                style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
              />
            )}
            <label className="block space-y-1">
              <span className="font-medium">Pull request title</span>
              <input
                type="text"
                value={prTitle}
                onChange={(e) => setPrTitle(e.target.value)}
                className="w-full rounded-lg border px-2 py-1.5"
                placeholder={commitMessage}
                style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Description</span>
              <textarea
                value={prBody}
                onChange={(e) => setPrBody(e.target.value)}
                rows={3}
                placeholder="What narrative changes does this carry?"
                className="w-full rounded-lg border px-2 py-1.5 font-mono text-[11px]"
                style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
              />
            </label>
            {openedPr && (
              <a
                href={openedPr.url}
                target="_blank"
                rel="noreferrer"
                data-testid="mss-pr-link"
                className="inline-block break-all font-mono text-[11px] underline"
              >
                PR #{openedPr.number}: {openedPr.headBranch} → {openedPr.baseBranch}
              </a>
            )}
          </div>
        )}

        {workflow === "merge" && (
          <div className="space-y-2 rounded-xl border p-3 text-xs" style={{ borderColor: "var(--mss-border)" }}>
            <div className="flex gap-3">
              {(["branch", "pr"] as const).map((s) => (
                <label key={s} className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="mss-merge-source"
                    checked={mergeSource === s}
                    onChange={() => setMergeSource(s)}
                  />
                  {s === "branch" ? "Merge a branch" : "Merge an open PR"}
                </label>
              ))}
            </div>
            {mergeSource === "branch" ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="font-medium">Source branch</span>
                  <select
                    value={mergeHead}
                    onChange={(e) => setMergeHead(e.target.value)}
                    aria-label="Merge source branch"
                    className="w-full rounded-lg border px-2 py-1.5"
                    style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                  >
                    <option value="">Select branch…</option>
                    {branchOptions}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium">Target base branch</span>
                  <select
                    value={mergeBase}
                    onChange={(e) => setMergeBase(e.target.value)}
                    aria-label="Merge target branch"
                    className="w-full rounded-lg border px-2 py-1.5"
                    style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                  >
                    {branchOptions}
                  </select>
                </label>
              </div>
            ) : (
              <label className="block space-y-1">
                <span className="font-medium">Open pull request</span>
                <select
                  value={mergePrNumber ?? ""}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setMergePrNumber(Number.isFinite(n) && n > 0 ? n : null);
                    const pr = openPrs.find((p) => p.number === n);
                    if (pr) {
                      setMergeHead(pr.headBranch);
                      setMergeBase(pr.baseBranch);
                    }
                  }}
                  aria-label="Open pull request to merge"
                  className="w-full rounded-lg border px-2 py-1.5"
                  style={{ background: "var(--mss-canvas-bg)", borderColor: "var(--mss-border)" }}
                >
                  <option value="">
                    {openPrs.length === 0 ? "No open pull requests" : "Select PR…"}
                  </option>
                  {openPrs.map((pr) => (
                    <option key={pr.number} value={pr.number}>
                      #{pr.number} {pr.headBranch} → {pr.baseBranch} · {pr.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex items-center gap-3">
              <span className="font-medium">Merge method</span>
              {(["squash", "merge", "rebase"] as const).map((m) => (
                <label key={m} className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="mss-merge-method"
                    checked={mergeMethod === m}
                    onChange={() => setMergeMethod(m)}
                  />
                  <span className="capitalize">{m}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {resultMsg && (
          <p
            className="rounded-lg bg-emerald-100 px-3 py-2 text-xs text-emerald-900"
            role="status"
            data-testid="mss-publish-status"
          >
            {resultMsg}
          </p>
        )}

        {errorMsg && (
          <div
            className="rounded-lg bg-rose-100 px-3 py-2 text-xs text-rose-900 space-y-2"
            role="alert"
            data-testid="mss-publish-error"
          >
            <p>{errorMsg}</p>
            {isConflictError && (
              <p className="opacity-80">
                Resolve it by pulling the latest base into your branch, fixing the
                colliding lines in the studio, then publishing again.
              </p>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border px-3 py-1.5 text-xs"
            style={{ borderColor: "var(--mss-border)" }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              isSandbox ||
              publishing ||
              Boolean(pushLockHolder) ||
              (workflow !== "merge" && blockers.length > 0)
            }
            onClick={() =>
              void (
                workflow === "push"
                  ? handlePush()
                  : workflow === "pull-request"
                    ? handlePullRequest()
                    : handleMerge()
              )
            }
            className="mss-pill px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
            style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
            data-testid="mss-publish-confirm"
          >
            {isSandbox
              ? "Disabled in Sandbox"
              : publishing
                ? "Working…"
                : workflow === "push"
                  ? "Commit & Push"
                  : workflow === "pull-request"
                    ? "Push & Open Pull Request"
                    : "Merge Now"}
          </button>
        </div>
      </m.div>
    </m.div>
      )}
    </AnimatePresence>
  );
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
