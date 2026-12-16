/**
 * Unified, interactive Change Notification Toast Stack (`#11 Notification System`).
 *
 * Renders top-right below the Studio header, powered by `m.div` +
 * `AnimatePresence`, with hover/focus countdown pause, click-to-teleport
 * to the exact canvas node, `Line L<N> · Debug` jump, and 1-click Undo.
 */
import { AnimatePresence, m } from "motion/react";
import {
  POPOVER_TRANSITION,
  POPOVER_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
} from "../ui/motion-tokens";
import type {
  ChangeNotification,
  ChangeNotificationKind,
  NotificationTarget,
} from "./useChangeNotifications";

export interface TeleportRequest extends NotificationTarget {
  openView?: "diagram" | "split" | "debug";
}

function accentColorFor(kind: ChangeNotificationKind): string {
  switch (kind) {
    case "created":
      return "#10B981"; // emerald
    case "edited":
    case "rewired":
      return "#0EA5E9"; // sky
    case "deleted":
      return "#E11D48"; // rose
    case "staged":
    case "warning":
      return "#F59E0B"; // amber
    case "info":
    default:
      return "#6366F1"; // indigo
  }
}

export function ChangeToastStack({
  notifications,
  onTeleport,
  onUndo,
  onDismiss,
  onPause,
  onResume,
}: {
  notifications: readonly ChangeNotification[];
  onTeleport: (req: TeleportRequest) => void;
  onUndo: () => void;
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
}) {
  return (
    <div
      aria-live="polite"
      aria-label="Change notifications"
      className="pointer-events-none fixed right-4 top-16 z-40 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {notifications.map((item) => {
          const isDeleteUndo = item.kind === "deleted" && Boolean(item.undoable);
          const hasTarget = Boolean(item.target);
          const accent = accentColorFor(item.kind);

          return (
            <m.div
              key={item.id}
              layout
              role="status"
              data-testid="mss-change-toast"
              data-toast-kind={item.kind}
              variants={POPOVER_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={POPOVER_TRANSITION}
              onMouseEnter={() => onPause(item.id)}
              onMouseLeave={() => onResume(item.id)}
              onFocus={() => onPause(item.id)}
              onBlur={() => onResume(item.id)}
              onClick={() => {
                if (item.target) {
                  onTeleport({ ...item.target, openView: "diagram" });
                  onDismiss(item.id);
                }
              }}
              className={`mss-frosted pointer-events-auto relative overflow-hidden rounded-xl border p-3 text-xs shadow-xl ${
                hasTarget ? "cursor-pointer" : ""
              }`}
              style={{
                background: "var(--mss-card-bg)",
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
                borderLeft: `4px solid ${accent}`,
              }}
            >
              <div
                data-testid={isDeleteUndo ? "mss-delete-undo-toast" : undefined}
                className="flex flex-col gap-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold leading-snug">
                      {item.title}
                    </div>
                    {item.detail && (
                      <div
                        className="mt-0.5 truncate font-mono text-[11px] opacity-75"
                        title={item.detail}
                      >
                        {item.detail}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDismiss(item.id);
                    }}
                    className="shrink-0 rounded px-1 text-xs leading-none opacity-60 hover:opacity-100"
                  >
                    ×
                  </button>
                </div>

                {(item.target || item.undoable) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {item.target?.lineNumber !== undefined && (
                      <m.button
                        type="button"
                        data-testid="mss-toast-goto-line"
                        whileTap={TAP_DETENT}
                        transition={SPRING_TACTILE}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTeleport({ ...item.target!, openView: "split" });
                          onDismiss(item.id);
                        }}
                        className="mss-pill border px-2 py-0.5 font-mono text-[10px] font-semibold hover:opacity-90"
                        style={{
                          borderColor: "var(--mss-border)",
                          color: "var(--mss-ink)",
                        }}
                      >
                        Line L{item.target.lineNumber} · Debug
                      </m.button>
                    )}
                    {item.undoable && (
                      <m.button
                        type="button"
                        data-testid="mss-toast-undo"
                        whileTap={TAP_DETENT}
                        transition={SPRING_TACTILE}
                        onClick={(e) => {
                          e.stopPropagation();
                          onUndo();
                          onDismiss(item.id);
                        }}
                        className="mss-pill px-2.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          background: "var(--mss-cta)",
                          color: "var(--mss-cta-ink)",
                        }}
                      >
                        Undo
                      </m.button>
                    )}
                  </div>
                )}
              </div>
            </m.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
