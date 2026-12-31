import { useMemo, useState } from "react";
import { m } from "motion/react";
import type {
  WorkspaceChangeEntry,
  WorkspaceChangesIndex,
} from "../utils/workspace-changes";
import {
  POPOVER_TRANSITION,
  POPOVER_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";
import { useViewportMode } from "../hooks/useViewportMode";
import { BottomSheet } from "../ui/BottomSheet";

export interface TeleportTarget {
  repoPath: string;
  beatUid: string | null;
  sectionTitle: string | null;
  lineNumber: number | null;
}

export interface ChangesPopoverProps {
  branch: string;
  changesIndex: WorkspaceChangesIndex;
  onTeleportToTarget: (target: TeleportTarget) => void;
  onRevertFile?: (fileId: string) => void;
  /** Atomic Discard-All: restore every tracked file + sidecar to HEAD. */
  onRevertAll?: () => void;
  /** Human target of the revert, e.g. `main @ a1b2c3d` or `local baseline`. */
  revertAllTargetLabel?: string;
  /** Local draft autosave state (IndexedDB) shown while the workspace is dirty. */
  draftStatus?: "clean" | "saving" | "saved" | "error";
  draftSavedAt?: number | null;
  onSaveDraftNow?: () => void;
  onClose: () => void;
}

export function ChangesPopover({
  branch,
  changesIndex,
  onTeleportToTarget,
  onRevertFile,
  onRevertAll,
  revertAllTargetLabel,
  draftStatus,
  draftSavedAt,
  onSaveDraftNow,
  onClose,
}: ChangesPopoverProps) {
  const { isMobile } = useViewportMode();
  const [filterQuery, setFilterQuery] = useState("");
  const [confirmRevertId, setConfirmRevertId] = useState<string | null>(null);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);

  const filteredFiles = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return changesIndex.files;
    return changesIndex.files.filter(
      (file) =>
        file.fileName.toLowerCase().includes(q) ||
        file.folderPath.toLowerCase().includes(q) ||
        file.repoPath.toLowerCase().includes(q) ||
        file.changes.some(
          (c) =>
            (c.sectionTitle?.toLowerCase().includes(q) ?? false) ||
            (c.addedLine?.toLowerCase().includes(q) ?? false) ||
            (c.removedLine?.toLowerCase().includes(q) ?? false)
        )
    );
  }, [changesIndex.files, filterQuery]);

  const handleSelectChange = (entry: WorkspaceChangeEntry) => {
    onClose();
    // Metadata-only synthetic rows have no dialogue beat to teleport to.
    if (
      entry.fileId === "cast" ||
      entry.fileId === "line-tags" ||
      entry.fileId === "thought-formulas" ||
      entry.fileId.startsWith("map:")
    ) {
      return;
    }
    onTeleportToTarget({
      repoPath: entry.repoPath,
      beatUid: entry.beatUid,
      sectionTitle: entry.sectionTitle,
      lineNumber: entry.lineNumber,
    });
  };

  const bodyContent = (
    <>
      {changesIndex.editedFileCount === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
          <span
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold"
            style={{
              background: "var(--mss-pill-pos-bg)",
              color: "var(--mss-pill-pos-ink)",
            }}
            aria-hidden
          >
            ✓
          </span>
          <p className="text-xs font-medium" style={{ color: "var(--mss-ink)" }}>
            All published — the workspace matches {branch} on GitHub.
          </p>
        </div>
      ) : (
        <>
          <div
            className="sticky top-0 z-10 flex flex-col gap-2 border-b px-3 py-2.5 backdrop-blur-md"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                {changesIndex.editedFileCount}{" "}
                {changesIndex.editedFileCount === 1 ? "edited file" : "edited files"}
              </span>
              <span className="flex items-center gap-1 font-mono text-[11px]">
                <span className="mss-pill mss-diff-stat-add px-1.5 py-0.5">
                  +{changesIndex.totalAdded}
                </span>
                <span className="mss-pill mss-diff-stat-del px-1.5 py-0.5">
                  -{changesIndex.totalRemoved}
                </span>
              </span>
            </div>

            {draftStatus && draftStatus !== "clean" && (
              <button
                type="button"
                data-testid="mss-draft-save-status"
                onClick={onSaveDraftNow}
                title="Saved locally in browser (Ctrl+S) — survives refresh, not pushed to GitHub yet"
                className="flex w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-[10px] font-medium"
                style={{
                  borderColor:
                    draftStatus === "error"
                      ? "var(--mss-diff-del-fg)"
                      : "var(--mss-border)",
                  background: "var(--mss-canvas-bg)",
                  color:
                    draftStatus === "error"
                      ? "var(--mss-diff-del-fg)"
                      : "var(--mss-ink-muted)",
                }}
              >
                <span
                  aria-hidden
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    background:
                      draftStatus === "saving"
                        ? "#d97706"
                        : draftStatus === "error"
                          ? "var(--mss-diff-del-fg)"
                          : "#10b981",
                  }}
                />
                {draftStatus === "saving"
                  ? "Saving draft locally…"
                  : draftStatus === "error"
                    ? "Draft save failed — click to retry"
                    : draftSavedAt
                      ? `Draft saved locally · ${new Date(draftSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                      : "Draft saved locally"}
              </button>
            )}

            {changesIndex.editedFileCount > 1 && (
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter edited files or lines..."
                aria-label="Filter edited files"
                data-testid="mss-changes-filter"
                className="w-full rounded-lg border px-2.5 py-1 text-xs outline-none"
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-canvas-bg)",
                  color: "var(--mss-ink)",
                }}
              />
            )}
          </div>

          <div className="flex flex-col divide-y" style={{ borderColor: "var(--mss-border)" }}>
            {filteredFiles.length === 0 ? (
              <p
                className="px-3 py-4 text-center text-xs"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                No edits match &ldquo;{filterQuery}&rdquo;.
              </p>
            ) : (
              filteredFiles.map((file) => {
                const isConfirming = confirmRevertId === file.fileId;
                return (
                  <div
                    key={file.fileId}
                    data-testid="mss-changes-file-group"
                    className="flex flex-col gap-1.5 px-3 py-2.5"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-col">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-xs font-semibold">
                            {file.fileName}
                          </span>
                          {file.badgeText && (
                            <span
                              data-testid="mss-changes-badge"
                              className="mss-pill shrink-0 border px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                borderColor: "var(--mss-border)",
                                background: "var(--accent-soft)",
                                color: "var(--mss-cta)",
                              }}
                            >
                              {file.badgeText}
                            </span>
                          )}
                        </div>
                        {file.folderPath && (
                          <span
                            className="truncate text-[10px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            {file.folderPath}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="flex items-center gap-1 font-mono text-[10px]">
                          <span className="mss-pill mss-diff-stat-add px-1.5 py-0.5">
                            +{file.addedCount}
                          </span>
                          <span className="mss-pill mss-diff-stat-del px-1.5 py-0.5">
                            -{file.removedCount}
                          </span>
                        </span>

                        {onRevertFile && !file.revertDisabled && file.pendingDelete && (
                          <m.button
                            type="button"
                            whileTap={TAP_DETENT}
                            transition={SPRING_TACTILE}
                            data-testid="mss-changes-undo-delete"
                            onClick={() => onRevertFile(file.fileId)}
                            title="Keep this file — cancels the pending delete before it is pushed"
                            className="rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors"
                            style={{
                              borderColor: "var(--mss-border)",
                              color: "var(--mss-ink-muted)",
                            }}
                          >
                            Undo delete
                          </m.button>
                        )}

                        {onRevertFile && !file.revertDisabled && !file.pendingDelete && (
                          <m.button
                            type="button"
                            whileTap={TAP_DETENT}
                            transition={SPRING_TACTILE}
                            data-testid="mss-changes-revert-file"
                            onClick={() => {
                              if (isConfirming) {
                                setConfirmRevertId(null);
                                onRevertFile(file.fileId);
                              } else {
                                setConfirmRevertId(file.fileId);
                              }
                            }}
                            onBlur={() => {
                              if (isConfirming) {
                                setConfirmRevertId(null);
                              }
                            }}
                            title={
                              isConfirming
                                ? "Click again to discard all local edits in this file"
                                : "Revert file to synced baseline"
                            }
                            className="rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors"
                            style={
                              isConfirming
                                ? {
                                    borderColor: "var(--mss-diff-del-border)",
                                    background: "var(--mss-diff-del-bg)",
                                    color: "var(--mss-diff-del-fg)",
                                  }
                                : {
                                    borderColor: "var(--mss-border)",
                                    color: "var(--mss-ink-muted)",
                                  }
                            }
                          >
                            {isConfirming ? "Confirm?" : "Revert"}
                          </m.button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      {file.changes.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          data-testid="mss-change-row"
                          onClick={() => handleSelectChange(entry)}
                          className="group flex w-full flex-col gap-1 rounded-lg border px-2 py-1.5 text-left transition-colors hover:opacity-95"
                          style={{
                            borderColor: "var(--mss-border)",
                            background: "var(--mss-canvas-bg)",
                          }}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {entry.sectionTitle && (
                                <span
                                  className="mss-pill truncate px-1.5 py-0.5 font-mono font-medium"
                                  style={{
                                    background: "var(--mss-pill-portal-bg)",
                                    color: "var(--mss-pill-portal-ink)",
                                  }}
                                >
                                  ~ {entry.sectionTitle}
                                </span>
                              )}
                              <span
                                className="shrink-0 font-mono"
                                style={{ color: "var(--mss-ink-muted)" }}
                              >
                                L{entry.lineNumber}
                              </span>
                              <span
                                className="truncate font-medium"
                                style={{ color: "var(--mss-ink-muted)" }}
                              >
                                {entry.summary}
                              </span>
                            </div>
                            <span
                              className="shrink-0 font-medium opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                              style={{ color: "var(--mss-cta)" }}
                            >
                              Jump →
                            </span>
                          </div>

                          {(entry.removedLine !== null || entry.addedLine !== null) && (
                            <div className="flex flex-col gap-0.5 overflow-hidden rounded font-mono text-[11px]">
                              {entry.removedLine !== null && (
                                <div className="mss-diff-del flex items-center gap-1.5 px-1.5 py-0.5">
                                  <span className="mss-diff-gutter-del shrink-0 font-bold" aria-hidden>
                                    -
                                  </span>
                                  <span className="truncate line-through">
                                    {entry.removedLine || "\u00a0"}
                                  </span>
                                </div>
                              )}
                              {entry.addedLine !== null && (
                                <div className="mss-diff-add flex items-center gap-1.5 px-1.5 py-0.5">
                                  <span className="mss-diff-gutter-add shrink-0 font-bold" aria-hidden>
                                    +
                                  </span>
                                  <span className="truncate">
                                    {entry.addedLine || "\u00a0"}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {onRevertAll && (
            <div
              className="border-t px-3 py-2.5"
              style={{ borderColor: "var(--mss-border)" }}
            >
              {confirmDiscardAll ? (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium" style={{ color: "var(--mss-ink)" }}>
                    Discard {changesIndex.editedFileCount} uncommitted{" "}
                    {changesIndex.editedFileCount === 1 ? "file" : "files"} and
                    revert to {revertAllTargetLabel ?? `${branch} HEAD`}
                    <span aria-hidden>?</span>
                  </p>
                  <p className="text-[11px]" style={{ color: "var(--mss-diff-del-fg)" }}>
                    This clears your local saved draft and cannot be undone.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      data-testid="mss-cancel-revert-all"
                      onClick={() => setConfirmDiscardAll(false)}
                      className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                      style={{
                        borderColor: "var(--mss-border)",
                        color: "var(--mss-ink-muted)",
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="mss-confirm-revert-all-btn"
                      onClick={() => {
                        setConfirmDiscardAll(false);
                        onRevertAll();
                        onClose();
                      }}
                      className="rounded-lg border px-2.5 py-1 text-xs font-semibold"
                      style={{
                        borderColor: "var(--mss-diff-del-fg)",
                        background: "var(--mss-diff-del-bg)",
                        color: "var(--mss-diff-del-fg)",
                      }}
                    >
                      Revert all to HEAD
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="mss-revert-all-btn"
                  onClick={() => setConfirmDiscardAll(true)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-85"
                  style={{
                    borderColor: "var(--mss-diff-del-fg)",
                    color: "var(--mss-diff-del-fg)",
                  }}
                >
                  Discard all changes
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  );

  if (isMobile) {
    return (
      <BottomSheet
        ariaLabel="Workspace changes"
        testId="mss-changes-popover"
        onClose={onClose}
      >
        {bodyContent}
      </BottomSheet>
    );
  }

  return (
    <m.div
      key="changes-popover"
      role="dialog"
      aria-label="Workspace changes"
      data-testid="mss-changes-popover"
      variants={POPOVER_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={POPOVER_TRANSITION}
      className="mss-frosted absolute left-0 top-full z-50 mt-1.5 flex max-h-[420px] w-[380px] max-w-[calc(100vw-24px)] origin-top-left flex-col overflow-y-auto rounded-xl border shadow-xl"
      style={{
        borderColor: "var(--mss-border)",
        background: "var(--mss-card-bg)",
        color: "var(--mss-ink)",
      }}
    >
      {bodyContent}
    </m.div>
  );
}
