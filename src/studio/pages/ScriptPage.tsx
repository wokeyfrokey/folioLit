import { AnimatePresence, m } from "motion/react";
import {
  DebugDiffWorkspace,
  type DebugDiffWorkspaceProps,
} from "../debug/DebugDiffWorkspace";
import { SPRING_GENTLE } from "../ui/motion-tokens";
import {
  WhiteboardCanvas,
  type WhiteboardCanvasProps,
} from "../whiteboard/WhiteboardCanvas";

export interface ScriptPageProps {
  viewMode: "diagram" | "split" | "debug";
  onChangeViewMode: (mode: "diagram" | "split" | "debug") => void;
  isMobile: boolean;
  isTablet: boolean;
  whiteboardProps: WhiteboardCanvasProps;
  debugProps: Omit<DebugDiffWorkspaceProps, "onJumpToLine" | "onCollapseToDiagram">;
  previewWidthPx: number;
  onPreviewWidthChange: (width: number) => void;
  isResizingPreview: boolean;
  onResizingPreviewChange: (resizing: boolean) => void;
}

/**
 * Isolated Script page (`#/script`):
 * - Mobile (`< 768px`): `MobileWorkspaceSubHeader` is hosted stationary in `StudioShell`.
 * - Desktop/Tablet: centered floating frosted `Diagram | Split | Debug` pill in `diagram`/`split`
 *   (in-flow strip in `debug` mode) so `WhiteboardCanvas` keeps full height at `1440×900`.
 */
export function ScriptPage({
  viewMode,
  onChangeViewMode,
  isMobile,
  isTablet,
  whiteboardProps,
  debugProps,
  previewWidthPx,
  onPreviewWidthChange,
  isResizingPreview,
  onResizingPreviewChange,
}: ScriptPageProps) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {!isMobile && (
        <div
          data-testid="mss-script-submode-bar"
          className={
            viewMode === "debug"
              ? "flex shrink-0 items-center justify-center border-b px-3 py-1"
              : "pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center"
          }
          style={
            viewMode === "debug"
              ? {
                  background: "var(--mss-surface-elevated)",
                  borderColor: "var(--mss-border)",
                }
              : undefined
          }
        >
          <div
            className={
              viewMode === "debug"
                ? "mss-pill flex items-center border p-0.5 text-xs"
                : "pointer-events-auto mss-frosted mss-pill flex items-center border p-0.5 text-xs shadow-sm"
            }
            style={{
              borderColor: "var(--mss-border)",
              background: viewMode === "debug" ? undefined : "var(--mss-card-bg)",
            }}
          >
            {(isTablet
              ? (["diagram", "split"] as const)
              : (["diagram", "split", "debug"] as const)
            ).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`mss-submode-${mode}`}
                aria-pressed={viewMode === mode}
                onClick={() => onChangeViewMode(mode)}
                className="mss-pill whitespace-nowrap px-2.5 py-0.5 text-xs font-medium capitalize"
                style={
                  viewMode === mode
                    ? {
                        background: "var(--mss-cta)",
                        color: "var(--mss-cta-ink)",
                      }
                    : { color: "var(--mss-ink-muted)" }
                }
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {(viewMode === "diagram" || viewMode === "split") && (
          <WhiteboardCanvas {...whiteboardProps} />
        )}

        <AnimatePresence initial={false}>
          {viewMode === "split" && (
            <m.div
              key="split-preview-pane"
              data-testid="mss-preview-pane"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: previewWidthPx, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={isResizingPreview ? { duration: 0 } : SPRING_GENTLE}
              className="relative flex h-full shrink-0 overflow-hidden"
              style={{
                borderLeft: "1.5px solid var(--mss-pane-divider)",
              }}
            >
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize dialogue preview pane"
                data-testid="mss-preview-resize-handle"
                title="Drag to resize · Double-click to reset"
                onDoubleClick={() => onPreviewWidthChange(460)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    /* ignore synthetic pointer capture errors */
                  }
                  const startX = e.clientX;
                  const startWidth = previewWidthPx;
                  onResizingPreviewChange(true);

                  const onMove = (ev: PointerEvent) => {
                    const delta = startX - ev.clientX;
                    const maxW = Math.max(
                      320,
                      Math.min(900, window.innerWidth - 360)
                    );
                    const next = Math.max(320, Math.min(maxW, startWidth + delta));
                    onPreviewWidthChange(next);
                  };
                  const onUp = () => {
                    onResizingPreviewChange(false);
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    window.removeEventListener("pointercancel", onUp);
                  };
                  window.addEventListener("pointermove", onMove);
                  window.addEventListener("pointerup", onUp);
                  window.addEventListener("pointercancel", onUp);
                }}
                className="group absolute inset-y-0 left-0 z-20 flex w-2 cursor-col-resize touch-none select-none items-center justify-start"
              >
                <span
                  className={`h-full w-[2px] transition-colors ${
                    isResizingPreview
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100"
                  }`}
                  style={{ background: "var(--mss-cta)" }}
                />
              </div>

              <DebugDiffWorkspace
                {...debugProps}
                onJumpToLine={() => onChangeViewMode("diagram")}
                onCollapseToDiagram={() => onChangeViewMode("diagram")}
              />
            </m.div>
          )}
        </AnimatePresence>

        {viewMode === "debug" && (
          <DebugDiffWorkspace
            {...debugProps}
            onJumpToLine={() => onChangeViewMode("diagram")}
            onCollapseToDiagram={() => onChangeViewMode("diagram")}
          />
        )}
      </div>
    </div>
  );
}
