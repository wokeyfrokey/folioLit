import { useEffect, useMemo, useRef, useState } from "react";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { LintDiagnostic } from "@core/ast/schema-contract";
import { computeDialogueFileDiff } from "./diff-engine";
import { tokenizeDialogueLine } from "./dm-syntax-highlighter";

export interface DebugDiffWorkspaceProps {
  file: ScriptFileAST | null;
  baseRawText: string;
  compiledRawText: string;
  diagnostics: readonly LintDiagnostic[];
  focusLine?: { lineNumber: number; nonce: number } | null;
  onJumpToLine?: (lineNumber: number) => void;
  onRevertFile?: (fileId: string) => void;
  onQuickFix?: (diagnostic: LintDiagnostic) => void;
  onCollapseToDiagram?: () => void;
}

export function DebugDiffWorkspace({
  file,
  baseRawText,
  compiledRawText,
  diagnostics,
  focusLine,
  onJumpToLine,
  onRevertFile,
  onQuickFix,
  onCollapseToDiagram,
}: DebugDiffWorkspaceProps) {
  const [tab, setTab] = useState<"unified" | "split" | "raw">("unified");
  const [showCstSpans, setShowCstSpans] = useState(false);
  const [copied, setCopied] = useState(false);
  const [highlightedLine, setHighlightedLine] = useState<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const summary = useMemo(() => {
    if (!file) return null;
    return computeDialogueFileDiff(file.repoPath, baseRawText, compiledRawText);
  }, [file, baseRawText, compiledRawText]);

  useEffect(() => {
    if (!focusLine || !file) return;
    const lineNum = focusLine.lineNumber;
    const inUnified =
      tab !== "raw" &&
      Boolean(
        summary?.hunks.some((h) =>
          h.lines.some((l) => (l.newLineNumber ?? l.oldLineNumber) === lineNum)
        )
      );
    if (!inUnified && tab !== "raw") {
      setTab("raw");
    }
    const frame = requestAnimationFrame(() => {
      const el = scrollContainerRef.current?.querySelector<HTMLElement>(
        `[data-debug-line="${lineNum}"]`
      );
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      setHighlightedLine(lineNum);
    });
    const timer = window.setTimeout(() => setHighlightedLine(null), 2200);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [focusLine, file, summary, tab]);

  if (!file || !summary) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm opacity-60">
        Select a .dialogue script to inspect compiled output &amp; diff.
      </div>
    );
  }

  const lineEnding = compiledRawText.includes("\r\n") ? "CRLF" : "LF";
  const fileDiagnostics = diagnostics.filter((d) => d.repoPath === file.repoPath);

  const handleCopy = async () => {
    try {
      await globalThis.navigator?.clipboard?.writeText(compiledRawText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard errors in headless environments
    }
  };

  return (
    <div
      className="flex h-full flex-1 flex-col overflow-hidden"
      style={{
        background: "var(--mss-canvas-bg)",
        color: "var(--mss-ink)",
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-pane-divider)",
        }}
      >
        <div className="flex items-center gap-2">
          <span className="font-mono font-semibold">{file.repoPath}</span>
          <span
            className="mss-pill border px-2 py-0.5 text-[10px] font-medium"
            style={{
              background: "var(--mss-pill-portal-bg)",
              color: "var(--mss-pill-portal-ink)",
              borderColor: "var(--mss-border)",
            }}
            title="Left side is the last synced commit, right side is your unsaved local draft. GitHub is only touched when you Publish."
          >
            Live local draft vs last synced commit
          </span>
          <span className="mss-pill mss-diff-stat-add px-2 py-0.5 font-mono">
            +{summary.additions}
          </span>
          <span className="mss-pill mss-diff-stat-del px-2 py-0.5 font-mono">
            -{summary.deletions}
          </span>
          <span
            className="mss-pill border px-2 py-0.5 font-mono"
            style={{ borderColor: "var(--mss-border)" }}
          >
            {lineEnding} · Tabs (\t)
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="mss-pill flex border p-0.5"
            style={{ borderColor: "var(--mss-border)" }}
          >
            {(["unified", "split", "raw"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className="mss-pill px-2.5 py-0.5 capitalize"
                style={
                  tab === t
                    ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                    : undefined
                }
              >
                {t}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={showCstSpans}
              onChange={(e) => setShowCstSpans(e.target.checked)}
            />
            <span>Show CST Spans</span>
          </label>

          {summary.hunks.length > 0 && onRevertFile && (
            <button
              type="button"
              onClick={() => onRevertFile(file.fileId)}
              className="rounded-lg border px-2.5 py-1 font-medium"
              style={{ borderColor: "var(--mss-border)" }}
            >
              ↩ Revert Hunk
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="rounded-lg border px-2.5 py-1 font-medium"
            style={{ borderColor: "var(--mss-border)" }}
          >
            {copied ? "Copied ✓" : "Copy .dialogue"}
          </button>

          {onCollapseToDiagram && (
            <button
              type="button"
              data-testid="mss-preview-collapse"
              onClick={onCollapseToDiagram}
              title="Collapse preview pane"
              aria-label="Collapse preview pane"
              className="flex h-7 w-7 items-center justify-center rounded-lg border font-mono text-sm font-bold transition-colors hover:opacity-80"
              style={{
                borderColor: "var(--mss-border)",
                background: "var(--mss-canvas-bg)",
                color: "var(--mss-ink)",
              }}
            >
              &gt;
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        data-testid="mss-preview-scroll"
        className="flex-1 overflow-y-auto overflow-x-hidden p-4 font-mono text-xs leading-relaxed"
      >
        {tab === "raw" ? (
          <div className="space-y-0.5">
            {compiledRawText.split(/\r?\n/).map((line, idx) => {
              const lineNum = idx + 1;
              const diag = fileDiagnostics.find((d) => d.line === lineNum);
              const tokens = tokenizeDialogueLine(line);
              const isFocused = highlightedLine === lineNum;
              return (
                <div
                  key={lineNum}
                  data-debug-line={lineNum}
                  data-highlighted={isFocused ? "true" : undefined}
                  onDoubleClick={() => onJumpToLine?.(lineNum)}
                  className={`flex items-start gap-3 rounded px-2 py-0.5 hover:bg-black/5 ${
                    isFocused ? "ring-2 ring-indigo-500 bg-indigo-500/15" : ""
                  }`}
                >
                  <span className="w-8 shrink-0 select-none text-right tabular-nums opacity-50">
                    {lineNum}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                    {tokens.map((tok, tIdx) => (
                      <span
                        key={tIdx}
                        className={
                          tok.kind === "title"
                            ? "font-bold text-indigo-600"
                            : tok.kind === "speaker"
                              ? "font-semibold text-sky-700"
                              : tok.kind === "keyword"
                                ? "font-semibold text-amber-700"
                                : tok.kind === "mutation"
                                  ? "mss-diff-gutter-add"
                                  : tok.kind === "jump"
                                    ? "text-purple-700"
                                    : tok.kind === "comment"
                                      ? "italic opacity-60"
                                      : ""
                        }
                      >
                        {tok.text}
                      </span>
                    ))}
                  </span>
                  {diag && (
                    <span className="mss-pill bg-rose-100 px-2 py-0.5 text-[10px] text-rose-800">
                      {diag.code}: {diag.message}
                      {diag.quickFixLabel && onQuickFix && diag.nodeUid && (
                        <button
                          type="button"
                          data-testid={`mss-quick-fix-${diag.code}`}
                          className="ml-2 rounded bg-rose-600 px-1.5 py-0.5 font-semibold text-white hover:bg-rose-700"
                          onClick={() => onQuickFix(diag)}
                        >
                          {diag.quickFixLabel}
                        </button>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {summary.hunks.length === 0 ? (
              <div className="rounded-lg border p-4 text-center opacity-70">
                Local draft matches the last synced commit (100% VERBATIM).
              </div>
            ) : (
              summary.hunks.map((hunk) => (
                <div
                  key={hunk.id}
                  className="overflow-hidden rounded-xl border"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <div
                    className="border-b px-3 py-1 text-[11px] opacity-75"
                    style={{
                      background: "var(--mss-card-bg)",
                      borderColor: "var(--mss-border)",
                    }}
                  >
                    {hunk.header}
                  </div>
                  {hunk.lines.map((l, idx) => {
                    const lineNum = l.newLineNumber ?? l.oldLineNumber ?? undefined;
                    const isFocused = lineNum !== undefined && highlightedLine === lineNum;
                    return (
                    <div
                      key={idx}
                      data-diff-kind={l.kind}
                      data-debug-line={lineNum}
                      data-highlighted={isFocused ? "true" : undefined}
                      data-testid={
                        l.kind === "add"
                          ? "mss-diff-line-add"
                          : l.kind === "remove"
                            ? "mss-diff-line-remove"
                            : undefined
                      }
                      onDoubleClick={() =>
                        onJumpToLine?.(l.newLineNumber ?? l.oldLineNumber ?? 1)
                      }
                      className={`flex w-full gap-3 px-3 py-0.5 ${
                        l.kind === "add"
                          ? "mss-diff-add"
                          : l.kind === "remove"
                            ? "mss-diff-del line-through"
                            : "border-l-2 border-transparent"
                      } ${isFocused ? "ring-2 ring-indigo-500 bg-indigo-500/15" : ""}`}
                    >
                      <span
                        className={`w-6 shrink-0 select-none text-right tabular-nums ${
                          l.kind === "add"
                            ? "mss-diff-gutter-add"
                            : l.kind === "remove"
                              ? "mss-diff-gutter-del"
                              : "opacity-50"
                        }`}
                      >
                        {l.oldLineNumber ?? ""}
                      </span>
                      <span
                        className={`w-6 shrink-0 select-none text-right tabular-nums ${
                          l.kind === "add"
                            ? "mss-diff-gutter-add"
                            : l.kind === "remove"
                              ? "mss-diff-gutter-del"
                              : "opacity-50"
                        }`}
                      >
                        {l.newLineNumber ?? ""}
                      </span>
                      <span
                        className={`w-4 shrink-0 select-none font-bold ${
                          l.kind === "add"
                            ? "mss-diff-gutter-add"
                            : l.kind === "remove"
                              ? "mss-diff-gutter-del"
                              : ""
                        }`}
                        data-testid={
                          l.kind === "add"
                            ? "mss-diff-gutter-add"
                            : l.kind === "remove"
                              ? "mss-diff-gutter-remove"
                              : undefined
                        }
                      >
                        {l.kind === "add" ? "+" : l.kind === "remove" ? "-" : " "}
                      </span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                        {l.content || "\u00a0"}
                      </span>
                      {showCstSpans && (
                        <span className="text-[10px] opacity-50">
                          {l.kind === "context" ? "VERBATIM" : "PATCHED"}
                        </span>
                      )}
                    </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
