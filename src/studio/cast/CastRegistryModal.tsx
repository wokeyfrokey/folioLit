/**
 * Shared workspace cast registry modal (`characters.foliocast`).
 *
 * Used by both the Left Sidebar footer and the `#/files` File System gallery.
 * All edits flow through the existing project callbacks so publish-baseline
 * dirtiness, undo isolation, and the speaker dropdown stay in sync.
 */
import { useEffect, useRef, useState } from "react";
import { FileText, Plus, Trash2, UserPen, X } from "lucide-react";
import {
  TOKEN_CHILD_OPTIONS,
  characterNameTaken,
  emptyCharacterRegistry,
  getCastFilePath,
  normalizeCharacterName,
  resolveTokenChildId,
  isValidTokenChildId,
  type CharacterRegistryFile,
} from "@core/characters";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import { SidebarConfirmDialog } from "../sidebar/SidebarConfirmDialog";
import { BottomSheet } from "../ui/BottomSheet";
import { useViewportMode } from "../hooks/useViewportMode";

export interface CastRegistryModalProps {
  open: boolean;
  onClose: () => void;
  project: NarrativeProjectAST;
  characterRegistry?: CharacterRegistryFile;
  onCastAdd: (name: string) => void;
  onCastRename: (id: string, newName: string, updateScripts: boolean) => void;
  onCastDelete: (id: string) => void;
  onCastUpdate: (id: string, patch: { token_child_id?: string | null }) => void;
  castUsage: (name: string) => number;
}

type CastConfirm =
  | { kind: "delete"; id: string; name: string; usages: number }
  | {
      kind: "rename";
      id: string;
      from: string;
      to: string;
      usages: number;
    }
  | null;

export function CastRegistryModal({
  open,
  onClose,
  project,
  characterRegistry,
  onCastAdd,
  onCastRename,
  onCastDelete,
  onCastUpdate,
  castUsage,
}: CastRegistryModalProps) {
  const { isMobile } = useViewportMode();
  const castFile = characterRegistry ?? emptyCharacterRegistry();
  const castRepoPath = getCastFilePath(project.targetDialogueDir ?? "");
  const contentRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<CastConfirm>(null);

  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirm, setConfirm] = useState<CastConfirm>(null);
  confirmRef.current = confirm;

  // Fresh form state each time the modal opens, and restore focus on close.
  useEffect(() => {
    if (!open) return;
    setDraft("");
    setError(null);
    setRenamingId(null);
    setRenameValue("");
    setConfirm(null);
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const focusTimer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(focusTimer);
      previous?.focus?.();
    };
  }, [open]);

  // Escape close + minimal Tab focus trap inside the dialog/sheet.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmRef.current) return; // confirm dialog owns its own keys
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const root =
        contentRef.current?.closest<HTMLElement>('[role="dialog"]') ??
        contentRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
        )
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const submitAdd = () => {
    const name = normalizeCharacterName(draft);
    if (name === "") {
      setError("Name can't be empty.");
      return;
    }
    if (characterNameTaken(castFile, name)) {
      setError(`${name} is already in the cast.`);
      return;
    }
    onCastAdd(name);
    setDraft("");
    setError(null);
  };

  const finishRename = (id: string, fromName: string) => {
    const to = normalizeCharacterName(renameValue);
    setRenamingId(null);
    if (to === "" || to === fromName) return;
    if (characterNameTaken(castFile, to, id)) {
      setError(`${to} is already in the cast.`);
      return;
    }
    const usages = castUsage(fromName);
    if (usages > 0) {
      // Scripts reference speakers by text — ask before rewiring them.
      setConfirm({ kind: "rename", id, from: fromName, to, usages });
    } else {
      onCastRename(id, to, false);
    }
  };

  const body = (
    <div
      ref={contentRef}
      className="flex min-h-0 flex-col"
      data-testid="mss-cast-modal-content"
    >
      <div
        className="flex items-start justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: "var(--mss-border)" }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2
              id="mss-cast-modal-title"
              className="text-sm font-bold"
              style={{ color: "var(--mss-ink)" }}
            >
              Cast ({castFile.characters.length})
            </h2>
            <span
              data-testid="mss-cast-repo-indicator"
              title={`Stored in repo: ${castRepoPath} — pushed with your branch for teammates`}
              aria-label={`Stored in repo: ${castRepoPath}`}
              className="inline-flex items-center opacity-60"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p
            data-testid="mss-cast-repo-caption"
            title={`Stored in repo: ${castRepoPath} — pushed with your branch for teammates`}
            className="mt-1 flex min-w-0 items-center gap-1 text-[10px]"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <span className="min-w-0 break-all">
              Repo file: <code className="font-mono">{castRepoPath}</code>
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close cast modal"
          data-testid="mss-cast-modal-close"
          className="mss-touch-target flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border hover:opacity-75"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <p
          data-testid="mss-cast-helper"
          className="text-[11px] leading-relaxed"
          style={{ color: "var(--mss-ink-muted)" }}
        >
          Maps speaker display names to StoryState token_child_id for
          add_tokens().
        </p>

        <div className="mt-3 flex gap-2">
          <input
            ref={nameInputRef}
            type="text"
            spellCheck={false}
            aria-label="New character name"
            data-testid="mss-cast-new-name"
            placeholder="+ New character name"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitAdd();
              }
              if (e.key === "Escape") {
                setDraft("");
                setError(null);
              }
            }}
            className="min-h-[40px] min-w-0 flex-1 rounded-lg border bg-transparent px-2.5 py-1.5 text-[16px] outline-none focus:border-current sm:text-xs"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
              background: "var(--mss-canvas-bg)",
            }}
          />
          <button
            type="button"
            data-testid="mss-cast-add"
            disabled={draft.trim() === ""}
            onClick={submitAdd}
            className="mss-touch-target inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-xs font-semibold disabled:opacity-40"
            style={{
              background: "var(--mss-cta)",
              color: "var(--mss-cta-ink)",
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </button>
        </div>
        {error && (
          <p
            data-testid="mss-cast-error"
            className="mt-1 text-[11px]"
            style={{ color: "#E11D48" }}
          >
            {error}
          </p>
        )}

        <ul data-testid="mss-cast-list" className="mt-3 space-y-1.5">
          {castFile.characters.length === 0 && (
            <li
              className="py-2 text-[11px]"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              No cast yet — recurring speakers added here land in
              characters.foliocast on the next push.
            </li>
          )}
          {castFile.characters.map((c) => {
            const usages = castUsage(c.name);
            const resolved = resolveTokenChildId(c.name, castFile.characters);
            const selectValue = isValidTokenChildId(c.token_child_id)
              ? resolved ?? c.token_child_id
              : (resolved ?? c.token_child_id ?? "");
            const unknownChild =
              typeof c.token_child_id === "string" &&
              c.token_child_id.trim() !== "" &&
              !isValidTokenChildId(c.token_child_id);
            return (
              <li
                key={c.id}
                data-testid="mss-cast-entry"
                className="rounded-lg border px-2.5 py-2 text-xs"
                style={{
                  borderColor: "var(--mss-border)",
                  background: "var(--mss-canvas-bg)",
                  color: "var(--mss-ink)",
                }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {c.color && (
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: c.color }}
                    />
                  )}
                  {renamingId === c.id ? (
                    <input
                      type="text"
                      autoFocus
                      spellCheck={false}
                      aria-label={`Rename ${c.name}`}
                      data-testid="mss-cast-rename-input"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => finishRename(c.id, c.name)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") finishRename(c.id, c.name);
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      className="min-h-[36px] min-w-0 flex-1 rounded border bg-transparent px-2 py-1 text-[16px] outline-none sm:text-xs"
                      style={{
                        borderColor: "var(--mss-border)",
                        background: "var(--mss-card-bg)",
                      }}
                    />
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate font-semibold">
                        {c.name}
                      </span>
                      {usages > 0 && (
                        <span
                          className="shrink-0 text-[10px] tabular-nums"
                          style={{ color: "var(--mss-ink-muted)" }}
                          title={`${usages} dialogue line${
                            usages === 1 ? "" : "s"
                          } use this speaker`}
                        >
                          {usages}×
                        </span>
                      )}
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          title="Rename character"
                          aria-label={`Rename ${c.name}`}
                          data-testid="mss-cast-rename-btn"
                          onClick={() => {
                            setRenamingId(c.id);
                            setRenameValue(c.name);
                            setError(null);
                          }}
                          className="mss-touch-target inline-flex h-9 w-9 items-center justify-center rounded-md border hover:opacity-75"
                          style={{
                            borderColor: "var(--mss-border)",
                            color: "var(--mss-ink-muted)",
                          }}
                        >
                          <UserPen className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          title="Delete from cast"
                          aria-label={`Delete ${c.name} from cast`}
                          data-testid="mss-cast-delete"
                          onClick={() =>
                            setConfirm({
                              kind: "delete",
                              id: c.id,
                              name: c.name,
                              usages,
                            })
                          }
                          className="mss-touch-target inline-flex h-9 w-9 items-center justify-center rounded-md border hover:opacity-75"
                          style={{
                            borderColor: "var(--mss-border)",
                            color: "#E11D48",
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label
                    className="text-[10px] font-semibold uppercase tracking-wide"
                    style={{ color: "var(--mss-ink-muted)" }}
                    htmlFor={`mss-cast-child-${c.id}`}
                  >
                    StoryState child
                  </label>
                  <select
                    id={`mss-cast-child-${c.id}`}
                    data-testid="mss-cast-child-select"
                    aria-label={`StoryState child for ${c.name}`}
                    title="StoryState Child ID (relationship token track)"
                    value={selectValue}
                    onChange={(e) => {
                      const next = e.target.value;
                      onCastUpdate(c.id, {
                        token_child_id: next === "" ? null : next,
                      });
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="mss-touch-target min-h-[36px] min-w-0 flex-1 rounded-lg border bg-transparent px-2 py-1 text-[16px] outline-none focus:border-[var(--mss-cta)] sm:flex-none sm:text-[11px]"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: selectValue
                        ? "var(--mss-ink)"
                        : "var(--mss-ink-muted)",
                    }}
                  >
                    <option value="">None</option>
                    {TOKEN_CHILD_OPTIONS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                    {unknownChild && (
                      <option value={c.token_child_id ?? ""}>
                        {c.token_child_id} (unknown)
                      </option>
                    )}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );

  return (
    <>
      {isMobile ? (
        <BottomSheet
          ariaLabel="Workspace Cast"
          testId="mss-cast-modal"
          onClose={onClose}
          maxHeightClass="max-h-[86dvh]"
        >
          {body}
        </BottomSheet>
      ) : (
        <div
          data-testid="mss-cast-modal-backdrop"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ background: "rgba(15, 23, 42, 0.5)" }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mss-cast-modal-title"
            data-testid="mss-cast-modal"
            className="flex max-h-[84dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border shadow-xl"
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {body}
          </div>
        </div>
      )}

      {confirm?.kind === "delete" && (
        <SidebarConfirmDialog
          title={`Delete "${confirm.name}" from the cast?`}
          body={
            <>
              <p>
                The character is removed from characters.foliocast, so the
                speaker dropdown will no longer suggest it.
              </p>
              <p>
                {confirm.usages > 0
                  ? `${confirm.usages} dialogue line${
                      confirm.usages === 1 ? "" : "s"
                    } in your scripts still ${
                      confirm.usages === 1 ? "uses" : "use"
                    } this speaker name — that text stays exactly as written.`
                  : "No script lines use this speaker right now."}
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                Script text is never touched. On your next push, GitHub updates
                the cast file.
              </p>
            </>
          }
          confirmLabel="Delete character"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onCastDelete(confirm.id);
            setConfirm(null);
          }}
        />
      )}

      {confirm?.kind === "rename" && (
        <SidebarConfirmDialog
          title={`Rename "${confirm.from}" → "${confirm.to}"?`}
          body={
            <>
              <p>
                The cast entry is always renamed. You can also rewrite the
                speaker label on the {confirm.usages} dialogue line
                {confirm.usages === 1 ? "" : "s"} that currently use “
                {confirm.from}”.
              </p>
              <p style={{ color: "var(--mss-ink-muted)" }}>
                Updating scripts rewrites the matching lines right away; Ctrl+Z
                restores each affected file.
              </p>
            </>
          }
          confirmLabel={`Rename in cast + ${confirm.usages} line${
            confirm.usages === 1 ? "" : "s"
          }`}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            onCastRename(confirm.id, confirm.to, true);
            setConfirm(null);
          }}
          secondaryLabel="Cast entry only"
          onSecondary={() => {
            onCastRename(confirm.id, confirm.to, false);
            setConfirm(null);
          }}
        />
      )}
    </>
  );
}
