/**
 * Collapsible Entry / Standalone Branches section for Thought Connections.
 *
 * Allows writers to map opening `.dialogue` files (with 0 incoming combo row
 * references, e.g., `entry.dialogue`) to a starting Question (`entry.dialogue -> q1`),
 * jump to the script or target Question, or drop a `.dialogue` file from the
 * left sidebar to register it.
 */
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  GitBranch,
  Plus,
  X,
} from "lucide-react";
import type {
  BranchLinkEntry,
  BranchUsageEntry,
  QuestionEntry,
} from "@core/thought-formulas";
import { SCRIPT_REF_MIME } from "./FormulaActionsContext";

export interface EntryBranchesPanelProps {
  questions: readonly Pick<QuestionEntry, "question_id" | "question_name">[];
  knownDialoguePaths: ReadonlySet<string>;
  branchLinks: Readonly<Record<string, BranchLinkEntry>>;
  branchUsage: Readonly<Record<string, BranchUsageEntry>>;
  spotlightBranchLinkPath?: string | null;
  open: boolean;
  onToggleOpen: () => void;
  onSetBranchNextQuestion: (
    dialoguePath: string,
    nextQuestionId: string | null
  ) => void;
  onOpenScript: (repoPath: string) => void;
  onSelectQuestion: (questionId: string) => void;
}

function normalizePath(p: string): string {
  return p
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "")
    .replace(/\/+$/, "");
}

function shortFileName(repoPath: string): string {
  const parts = repoPath.split("/");
  return parts[parts.length - 1] || repoPath;
}

export function EntryBranchesPanel({
  questions,
  knownDialoguePaths,
  branchLinks,
  branchUsage,
  spotlightBranchLinkPath,
  open,
  onToggleOpen,
  onSetBranchNextQuestion,
  onOpenScript,
  onSelectQuestion,
}: EntryBranchesPanelProps) {
  const questionIds = useMemo(
    () => new Set(questions.map((q) => q.question_id)),
    [questions]
  );

  // Entry / Standalone branches: active branch_links with 0 incoming combo refs.
  const entryRows = useMemo(() => {
    const out: Array<{
      path: string;
      nextQuestionId: string;
      missingFile: boolean;
      missingQuestion: boolean;
    }> = [];
    for (const [rawPath, entry] of Object.entries(branchLinks)) {
      const path = normalizePath(rawPath);
      const nextQ = entry?.next_question_id?.trim() ?? "";
      if (!path || !nextQ) continue;
      const usage = branchUsage[path];
      if (usage && usage.totalRefs > 0) continue;
      out.push({
        path,
        nextQuestionId: nextQ,
        missingFile: !knownDialoguePaths.has(path),
        missingQuestion: !questionIds.has(nextQ),
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }, [branchLinks, branchUsage, knownDialoguePaths, questionIds]);

  const availableFiles = useMemo(() => {
    const existingEntrySet = new Set(entryRows.map((r) => r.path));
    return Array.from(knownDialoguePaths)
      .map(normalizePath)
      .filter((p) => {
        if (!p || existingEntrySet.has(p)) return false;
        const usage = branchUsage[p];
        return !usage || usage.totalRefs === 0;
      })
      .sort((a, b) => a.localeCompare(b));
  }, [knownDialoguePaths, entryRows, branchUsage]);

  const [draftPath, setDraftPath] = useState("");
  const [draftQuestionId, setDraftQuestionId] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const selectedPath =
    draftPath && availableFiles.includes(draftPath)
      ? draftPath
      : availableFiles[0] ?? "";
  const selectedQ =
    draftQuestionId && questionIds.has(draftQuestionId)
      ? draftQuestionId
      : questions[0]?.question_id ?? "";

  const handleDrop = (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(SCRIPT_REF_MIME);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    try {
      const parsed = JSON.parse(raw) as { path?: string; kind?: string };
      if (parsed.kind !== "file" || !parsed.path) return;
      const norm = normalizePath(parsed.path);
      if (!norm) return;
      const targetQ = selectedQ || questions[0]?.question_id || "";
      if (targetQ) {
        onSetBranchNextQuestion(norm, targetQ);
        if (!open) onToggleOpen();
      }
    } catch {
      /* ignore invalid drop */
    }
  };

  return (
    <div
      data-testid="mss-formula-entry-panel"
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes(SCRIPT_REF_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
      className="shrink-0 border-b text-xs transition-colors"
      style={{
        borderColor: dragOver ? "var(--mss-cta)" : "var(--mss-border)",
        background: dragOver
          ? "var(--accent-soft)"
          : "var(--mss-surface-elevated)",
      }}
    >
      <button
        type="button"
        data-testid="mss-formula-entry-toggle"
        aria-expanded={open}
        onClick={onToggleOpen}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:opacity-85"
        style={{ color: "var(--mss-ink)" }}
      >
        <span className="flex items-center gap-1.5 font-semibold">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <GitBranch className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--mss-cta)" }} aria-hidden="true" />
          <span>Entry / Standalone Branches</span>
          <span
            className="mss-pill border px-1.5 py-0 text-[10px] font-bold"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            {entryRows.length}
          </span>
        </span>
        <span className="hidden text-[10px] sm:inline" style={{ color: "var(--mss-ink-muted)" }}>
          Opening scripts with no incoming combo row (drop `.dialogue` here)
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t px-3 py-2" style={{ borderColor: "var(--mss-border)" }}>
          {entryRows.length === 0 ? (
            <p className="text-[11px]" style={{ color: "var(--mss-ink-muted)" }}>
              No entry branches configured yet. Pick a `.dialogue` file below (or drop one here) to mark where a Question flow starts.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {entryRows.map((row) => {
                const isSpotlight = spotlightBranchLinkPath === row.path;
                return (
                  <div
                    key={row.path}
                    data-testid="mss-formula-entry-row"
                    data-path={row.path}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5"
                    style={{
                      borderColor: isSpotlight
                        ? "#059669"
                        : row.missingQuestion || row.missingFile
                          ? "#e11d48"
                          : "var(--mss-border)",
                      background: "var(--mss-card-bg)",
                      boxShadow: isSpotlight
                        ? "0 0 0 2px rgba(5, 150, 105, 0.3)"
                        : undefined,
                    }}
                  >
                    <span
                      className="flex min-w-0 flex-1 items-center gap-1 font-mono text-[11px]"
                      title={row.path}
                      style={{
                        color: row.missingFile
                          ? "#e11d48"
                          : "var(--mss-pill-portal-ink)",
                      }}
                    >
                      <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{shortFileName(row.path)}</span>
                      {row.missingFile && (
                        <span className="rounded bg-[#e11d48] px-1 text-[9px] font-sans font-bold text-white">
                          Missing
                        </span>
                      )}
                    </span>

                    {!row.missingFile && (
                      <button
                        type="button"
                        aria-label={`Open ${shortFileName(row.path)}`}
                        title="Open script in Diagram view"
                        onClick={() => onOpenScript(row.path)}
                        className="rounded p-1 hover:opacity-75"
                        style={{ color: "var(--mss-cta)" }}
                      >
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}

                    <span className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
                      →
                    </span>

                    <select
                      data-testid="mss-formula-entry-next-select"
                      aria-label={`Next question for ${shortFileName(row.path)}`}
                      value={row.nextQuestionId}
                      onChange={(e) =>
                        onSetBranchNextQuestion(
                          row.path,
                          e.target.value === "" ? null : e.target.value
                        )
                      }
                      className="min-w-[140px] rounded-md border bg-transparent px-2 py-1 text-[11px] font-medium outline-none"
                      style={{
                        borderColor: row.missingQuestion
                          ? "#e11d48"
                          : "var(--mss-border)",
                        color: row.missingQuestion
                          ? "#e11d48"
                          : "var(--mss-ink)",
                      }}
                    >
                      <option value="">END (remove entry link)</option>
                      {questions.map((q) => (
                        <option key={q.question_id} value={q.question_id}>
                          {q.question_name || q.question_id} ({q.question_id})
                        </option>
                      ))}
                      {row.missingQuestion && (
                        <option value={row.nextQuestionId}>
                          Missing: {row.nextQuestionId}
                        </option>
                      )}
                    </select>

                    {row.missingQuestion ? (
                      <AlertTriangle
                        className="h-3.5 w-3.5 shrink-0 text-[#e11d48]"
                        aria-label="Target question missing"
                      />
                    ) : (
                      <button
                        type="button"
                        aria-label={`Jump to ${row.nextQuestionId}`}
                        title="Focus target Question"
                        onClick={() => onSelectQuestion(row.nextQuestionId)}
                        className="rounded p-1 hover:opacity-75"
                        style={{ color: "var(--mss-cta)" }}
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}

                    <button
                      type="button"
                      aria-label={`Remove entry branch ${shortFileName(row.path)}`}
                      title="Remove entry branch link"
                      onClick={() => onSetBranchNextQuestion(row.path, null)}
                      className="rounded p-1 hover:opacity-75"
                      style={{ color: "var(--mss-ink-muted)" }}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add Entry Branch row */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <select
              data-testid="mss-formula-entry-add-file"
              aria-label="Select opening dialogue file"
              value={selectedPath}
              onChange={(e) => setDraftPath(e.target.value)}
              disabled={availableFiles.length === 0}
              className="min-w-[160px] flex-1 rounded-md border bg-transparent px-2 py-1 text-[11px] outline-none disabled:opacity-50"
              style={{ borderColor: "var(--mss-border)" }}
            >
              {availableFiles.length === 0 ? (
                <option value="">No unlinked .dialogue files</option>
              ) : (
                availableFiles.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))
              )}
            </select>
            <span className="text-[10px]" style={{ color: "var(--mss-ink-muted)" }}>
              →
            </span>
            <select
              data-testid="mss-formula-entry-add-question"
              aria-label="Select starting question"
              value={selectedQ}
              onChange={(e) => setDraftQuestionId(e.target.value)}
              disabled={questions.length === 0}
              className="min-w-[140px] rounded-md border bg-transparent px-2 py-1 text-[11px] outline-none disabled:opacity-50"
              style={{ borderColor: "var(--mss-border)" }}
            >
              {questions.map((q) => (
                <option key={q.question_id} value={q.question_id}>
                  {q.question_name || q.question_id} ({q.question_id})
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="mss-formula-entry-add-btn"
              disabled={!selectedPath || !selectedQ}
              onClick={() => {
                if (!selectedPath || !selectedQ) return;
                onSetBranchNextQuestion(selectedPath, selectedQ);
                setDraftPath("");
              }}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
              style={{
                background: "var(--mss-cta)",
                color: "var(--mss-cta-ink)",
              }}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              Add Entry
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
