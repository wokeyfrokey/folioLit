import React, { useState } from "react";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import { driverRegistry } from "@core/registry/driver-registry";
import {
  SANDBOX_SCHEMA,
  createSandboxProject,
} from "./sandbox-fixture";

export interface ConnectRepoModalProps {
  isOpen: boolean;
  onConnected: (payload: {
    project: NarrativeProjectAST;
    schema: ProjectSchema;
    isSandbox: boolean;
    branchProtected: boolean;
  }) => void;
}

export function ConnectRepoModal({
  isOpen,
  onConnected,
}: ConnectRepoModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [token, setToken] = useState("");
  const [repoSlug, setRepoSlug] = useState("wokeyfrokey/folioLit");
  const [branch, setBranch] = useState("main");
  const [targetDir, setTargetDir] = useState("Resources/Dialogue Scripts");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!isOpen) {
    return null;
  }

  const handleSandbox = () => {
    const project = createSandboxProject();
    onConnected({
      project,
      schema: SANDBOX_SCHEMA,
      isSandbox: true,
      branchProtected: false,
    });
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const [owner, repo] = repoSlug.split("/");
    if (!owner || !repo) {
      setError("Enter repository in owner/repo format.");
      return;
    }

    setLoading(true);
    try {
      const repoDriver = driverRegistry.getActiveRepository();
      const session = await repoDriver.connect({
        owner,
        repo,
        branch,
        token: token.trim() || undefined,
      });
      const perms = await repoDriver.checkPermissions(session);
      const pulled = await repoDriver.pullWorkspace(session, targetDir);
      const dialect = driverRegistry.getActiveDialect();

      const files: NarrativeProjectAST["files"] = {};
      for (const blob of pulled.files) {
        const folder = pulled.folders.find((f) => f.slug === blob.folderSlug);
        const fileId = blob.repoPath;
        files[fileId] = dialect.parseFile({
          fileId,
          folderId: folder?.id ?? "__default__",
          folderSlug: blob.folderSlug,
          fileName: blob.fileName,
          repoPath: blob.repoPath,
          baseBlobSha: blob.blobSha,
          rawText: blob.rawText,
        });
      }

      const metadataMap = new Map(Object.entries(pulled.metadataFiles));
      const schema: ProjectSchema = {
        ...SANDBOX_SCHEMA,
        targetDialogueDir: pulled.targetDialogueDir,
      };
      const apiContract = await dialect.reflectApi(metadataMap, schema);

      onConnected({
        project: {
          projectId: `${owner}/${repo}`,
          repoSlug: `${owner}/${repo}`,
          branch,
          baseCommitSha: pulled.baseCommitSha,
          targetDialogueDir: pulled.targetDialogueDir,
          folders: pulled.folders,
          files,
        },
        schema: { ...schema, apiContract },
        isSandbox: false,
        branchProtected: perms.isBranchProtected,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(15, 23, 42, 0.45)", backdropFilter: "blur(6px)" }}
    >
      <div
        className="w-full max-w-md rounded-2xl border p-6 shadow-2xl"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Master Script Studio</h2>
          <span className="text-xs" style={{ color: "var(--mss-ink-muted)" }}>
            Step {step} of 2
          </span>
        </div>

        {step === 1 ? (
          <div className="space-y-4">
            <p className="text-sm" style={{ color: "var(--mss-ink-muted)" }}>
              Connect a Godot Dialogue Manager repository with a Fine-Grained
              PAT (stored in session memory only), or explore the Offline
              Sandbox.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium">
                GitHub Fine-Grained PAT
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="github_pat_..."
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  background: "var(--mss-canvas-bg)",
                  borderColor: "var(--mss-border)",
                }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={handleSandbox}
                className="rounded-lg border px-3 py-2 text-sm font-medium"
                style={{ borderColor: "var(--mss-border)" }}
              >
                Try Offline Sandbox
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-lg px-4 py-2 text-sm font-medium"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                Continue →
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleConnect} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium">
                Repository (owner/repo)
              </label>
              <input
                type="text"
                value={repoSlug}
                onChange={(e) => setRepoSlug(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{
                  background: "var(--mss-canvas-bg)",
                  borderColor: "var(--mss-border)",
                }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium">Branch</label>
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  Dialogue Folder
                </label>
                <input
                  type="text"
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                  }}
                />
              </div>
            </div>

            {error && (
              <p className="text-xs text-rose-600" role="alert">
                {error}
              </p>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="text-xs underline"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                ← Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                {loading ? "Pulling..." : "Connect & Pull"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
