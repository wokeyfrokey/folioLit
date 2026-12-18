/**
 * SidebarConfirmDialog — the mandatory warning modal for destructive file-tree
 * actions (delete file / delete folder). Rules it enforces:
 *  - Cancel is rendered FIRST and auto-focused, so an accidental Enter never
 *    confirms a deletion.
 *  - Escape and overlay clicks dismiss (Cancel-equivalent); focus returns to
 *    nothing destructive.
 *  - All copy states the exact impact (file counts) and what the NEXT GitHub
 *    push will do, and it is honest about it.
 * No entrance animation, so `prefers-reduced-motion` is satisfied by design;
 * colors come only from theme tokens (plus the established rose destructive).
 */
import { useEffect, useRef, type ReactNode } from "react";

export interface SidebarConfirmDialogProps {
  title: string;
  /** Plain-language impact paragraphs rendered under the title. */
  body: ReactNode;
  /** Label for the destructive action, e.g. "Delete file". */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Optional safer middle path (e.g. move folder contents to Default). */
  secondaryLabel?: string;
  onSecondary?: () => void;
}

export function SidebarConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  secondaryLabel,
  onSecondary,
}: SidebarConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
      if (e.key === "Tab" && panelRef.current) {
        // Minimal focus trap: keep tabbing inside the dialog.
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
        );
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
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: "rgba(15, 23, 42, 0.55)" }}
      data-testid="mss-sidebar-confirm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="mss-sidebar-confirm-title"
        data-testid="mss-sidebar-confirm"
        className="w-full max-w-sm rounded-2xl border p-5 shadow-xl"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <h3 id="mss-sidebar-confirm-title" className="text-sm font-bold">
          {title}
        </h3>
        <div className="mt-2 space-y-2 text-xs leading-relaxed">{body}</div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="mss-confirm-cancel"
            onClick={onCancel}
            className="min-h-[36px] rounded-lg border px-3 text-xs font-medium"
            style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
          >
            Cancel
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              data-testid="mss-confirm-secondary"
              onClick={onSecondary}
              className="min-h-[36px] rounded-lg border px-3 text-xs font-medium"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink-muted)",
              }}
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            data-testid="mss-confirm-destructive"
            onClick={onConfirm}
            className="min-h-[36px] rounded-lg px-3 text-xs font-semibold text-white"
            style={{ background: "#E11D48" }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
