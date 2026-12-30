import { useEffect, useMemo, useState } from "react";
import { FileCode2, Search, Unlink, X } from "lucide-react";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

export interface DialogueBranchPickerSheetProps {
  currentPath: string;
  knownDialoguePaths: ReadonlySet<string>;
  orphanScanFolder: string;
  referencedPaths: ReadonlySet<string>;
  /** Question-scoped default filename for a new branch created from this recipe row. */
  suggestedBranchName?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

function norm(p: string): string {
  return p
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "");
}

function shortName(repoPath: string): string {
  const parts = repoPath.split("/");
  return parts[parts.length - 1] || repoPath;
}

/**
 * Searchable `.dialogue` branch picker used on ThoughtMixNode and the mobile
 * Vertical Recipe Stack so writers can link/change reply branches in 1 tap
 * without desktop drag-and-drop. Unlinked orphans under `orphanScanFolder` sort
 * first with an "Orphan" badge.
 */
export function DialogueBranchPickerSheet({
  currentPath,
  knownDialoguePaths,
  orphanScanFolder,
  referencedPaths,
  suggestedBranchName,
  onSelect,
  onClose,
}: DialogueBranchPickerSheetProps) {
  const { isMobile } = useViewportMode();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (isMobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isMobile, onClose]);

  const currentNorm = norm(currentPath);
  const orphanPrefix = norm(orphanScanFolder).toLowerCase();

  const items = useMemo(() => {
    const refNorm = new Set(Array.from(referencedPaths).map(norm));
    const q = query.trim().toLowerCase();
    const list = Array.from(knownDialoguePaths)
      .map((raw) => {
        const path = norm(raw);
        const isOrphan = Boolean(
          orphanPrefix &&
            path.toLowerCase().startsWith(`${orphanPrefix}/`) &&
            !refNorm.has(path)
        );
        return {
          path,
          name: shortName(path),
          isOrphan,
          isCurrent: path === currentNorm,
        };
      })
      .filter((item) => {
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          item.path.toLowerCase().includes(q)
        );
      });

    list.sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      if (a.isOrphan !== b.isOrphan) return a.isOrphan ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
    return list;
  }, [knownDialoguePaths, referencedPaths, orphanPrefix, query, currentNorm]);

  const body = (
    <div className="flex min-h-0 flex-col">
      <div
        className="flex items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <h3 className="text-sm font-bold">Link .dialogue Branch</h3>
        <button
          type="button"
          aria-label="Close branch picker"
          onClick={onClose}
          className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border"
          style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink-muted)" }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-2 border-b p-3" style={{ borderColor: "var(--mss-border)" }}>
        <div
          className="flex items-center gap-2 rounded-lg border px-2.5 py-2"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-canvas-bg)",
          }}
        >
          <Search className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
          <input
            autoFocus={!isMobile}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search .dialogue scripts..."
            aria-label="Search dialogue branches"
            className="min-w-0 flex-1 bg-transparent text-xs outline-none"
          />
        </div>
        {suggestedBranchName && (
          <p
            className="text-[10px]"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            Suggested new branch name:{" "}
            <code
              className="font-mono"
              data-testid="mss-branch-picker-suggestion"
            >
              {suggestedBranchName}
            </code>
          </p>
        )}
        {currentNorm && (
          <button
            type="button"
            data-testid="mss-branch-picker-unassign"
            onClick={() => {
              onSelect("");
              onClose();
            }}
            className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 py-1.5 text-xs font-medium hover:opacity-85"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
            Unassign current branch
          </button>
        )}
      </div>

      <div className="max-h-[50dvh] space-y-1 overflow-y-auto p-3 text-xs">
        {items.length === 0 ? (
          <p
            className="py-6 text-center text-xs"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            No matching .dialogue scripts found.
          </p>
        ) : (
          items.map((item) => (
            <button
              key={item.path}
              type="button"
              data-testid="mss-branch-picker-row"
              data-path={item.path}
              onClick={() => {
                onSelect(item.path);
                onClose();
              }}
              className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-opacity hover:opacity-90"
              style={{
                borderColor: item.isCurrent ? "var(--mss-cta)" : "var(--mss-border)",
                background: item.isCurrent ? "var(--accent-soft)" : "var(--mss-canvas-bg)",
                color: "var(--mss-ink)",
              }}
            >
              <FileCode2
                className="h-4 w-4 shrink-0"
                style={{ color: "var(--mss-pill-portal-ink)" }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{item.name}</span>
                <span
                  className="block truncate font-mono text-[10px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  {item.path}
                </span>
              </span>
              {item.isOrphan && (
                <span
                  className="mss-pill shrink-0 px-2 py-0.5 text-[10px] font-bold"
                  style={{
                    background: "var(--mss-pill-condition-bg)",
                    color: "var(--mss-pill-condition-ink)",
                  }}
                >
                  Orphan
                </span>
              )}
              {item.isCurrent && (
                <span
                  className="mss-pill shrink-0 px-2 py-0.5 text-[10px] font-bold"
                  style={{
                    background: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                  }}
                >
                  Linked
                </span>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel="Link .dialogue Branch"
        testId="mss-branch-picker-sheet"
        onClose={onClose}
      >
        {body}
      </BottomSheet>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4"
      style={{ background: "rgba(15, 23, 42, 0.45)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Link .dialogue Branch"
        data-testid="mss-branch-picker-sheet"
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        {body}
      </div>
    </div>
  );
}
