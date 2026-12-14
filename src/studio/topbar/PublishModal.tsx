import { useEffect, useMemo, useState } from "react";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { LintDiagnostic, ProjectSchema } from "@core/ast/schema-contract";
import type {
  RepoMutation,
  RepositorySession,
} from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import { collectDraftTexts } from "./publish-baseline";

import type { MergeConflict } from "@core/merge/three-way-cst-merge";

export interface PublishModalProps {
  isOpen: boolean;
  project: NarrativeProjectAST;
  schema: ProjectSchema;
  isSandbox: boolean;
  branchProtected: boolean;
  session?: RepositorySession | null;
  pushLockHolder?: string | null;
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
  onClose: () => void;
}

export function PublishModal({
  isOpen,
  project,
  schema,
  isSandbox,
  branchProtected,
  session,
  pushLockHolder,
  conflicts = [],
  onResolveConflict,
  onPublished,
  onClose,
}: PublishModalProps) {
  const [commitMessage, setCommitMessage] = useState(
    "feat(dialogue): update narrative scripts"
  );
  const [mode, setMode] = useState<"direct" | "pull-request">(
    branchProtected ? "pull-request" : "direct"
  );
  const [publishing, setPublishing] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const diagnostics: LintDiagnostic[] = useMemo(() => {
    if (!isOpen) return [];
    return driverRegistry.getActiveDialect().lintWorkspace(project, schema);
  }, [isOpen, project, schema]);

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

  if (!isOpen) {
    return null;
  }

  const blockers = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");

  const handlePublish = async () => {
    if (isSandbox || blockers.length > 0 || pushLockHolder) return;
    setPublishing(true);
    setErrorMsg(null);
    try {
      const dialect = driverRegistry.getActiveDialect();
      const drafts = collectDraftTexts(project, dialect);
      const mutations: RepoMutation[] = Object.values(project.files).map(
        (file) => ({
          kind: "upsert" as const,
          repoPath: file.repoPath,
          content: drafts[file.fileId] ?? "",
        })
      );

      if (!session) {
        setResultMsg(
          `Prepared ${mutations.length} file(s) for ${mode} commit: "${commitMessage}".`
        );
        return;
      }

      const repoDriver = driverRegistry.getActiveRepository();
      const result = await repoDriver.pushBatch(session, {
        baseCommitSha: project.baseCommitSha ?? "",
        targetDialogueDir: project.targetDialogueDir,
        commitMessage,
        mode,
        mutations,
      });
      onPublished?.({
        newCommitSha: result.newCommitSha,
        committedPaths: result.committedPaths,
        deletedPaths: result.deletedPaths,
        pullRequestUrl: result.pullRequestUrl,
      });
      setResultMsg(
        `Published ${result.committedPaths.length} file(s) to ${result.branch}` +
          `${result.pullRequestUrl ? ` · PR ${result.pullRequestUrl}` : ""} · ` +
          `local baseline rebaselined to ${result.newCommitSha.slice(0, 7)}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(15, 23, 42, 0.45)", backdropFilter: "blur(6px)" }}
    >
      <div
        className="w-full max-w-xl rounded-2xl border p-6 shadow-2xl space-y-4"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Publish to GitHub</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-xs underline"
          >
            Close
          </button>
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
        </div>

        <div className="space-y-2 text-xs">
          <label className="block font-medium">Conventional Commit Message</label>
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{
              background: "var(--mss-canvas-bg)",
              borderColor: "var(--mss-border)",
            }}
          />
        </div>

        <div className="flex items-center gap-3 text-xs">
          <label className="flex items-center gap-1">
            <input
              type="radio"
              checked={mode === "direct"}
              disabled={branchProtected}
              onChange={() => setMode("direct")}
            />
            Direct to {project.branch}
          </label>
          <label className="flex items-center gap-1">
            <input
              type="radio"
              checked={mode === "pull-request"}
              onChange={() => setMode("pull-request")}
            />
            Pull Request
          </label>
        </div>

        {resultMsg && (
          <p className="rounded-lg bg-emerald-100 px-3 py-2 text-xs text-emerald-900">
            {resultMsg}
          </p>
        )}

        {errorMsg && (
          <p className="rounded-lg bg-rose-100 px-3 py-2 text-xs text-rose-900" role="alert">
            {errorMsg}
          </p>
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
            disabled={isSandbox || blockers.length > 0 || Boolean(pushLockHolder) || publishing}
            onClick={() => void handlePublish()}
            className="mss-pill px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
            }}
          >
            {isSandbox ? "Disabled in Sandbox" : publishing ? "Publishing..." : "Commit & Push"}
          </button>
        </div>
      </div>
    </div>
  );
}
