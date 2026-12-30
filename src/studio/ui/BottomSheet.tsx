import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface BottomSheetProps {
  ariaLabel: string;
  testId?: string;
  onClose: () => void;
  maxHeightClass?: string;
  dockBetweenChrome?: boolean;
  children: React.ReactNode;
}

const DISMISS_THRESHOLD_PX = 72;

/**
 * Keyboard-aware, drag-to-dismiss mobile bottom sheet rendered via portal so
 * React Flow transforms and overflow clipping never obscure it.
 */
export function BottomSheet({
  ariaLabel,
  testId,
  onClose,
  maxHeightClass = "max-h-[78dvh]",
  dockBetweenChrome = false,
  children,
}: BottomSheetProps) {
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic pointer capture failures */
    }
  };

  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = Math.max(0, e.clientY - dragStartYRef.current);
    setDragOffsetY(delta);
  };

  const onHandlePointerUp = () => {
    if (dragStartYRef.current === null) return;
    const shouldClose = dragOffsetY >= DISMISS_THRESHOLD_PX;
    dragStartYRef.current = null;
    setDragOffsetY(0);
    if (shouldClose) onClose();
  };

  return createPortal(
    <div
      className={
        dockBetweenChrome
          ? "fixed inset-x-0 top-[92px] bottom-[calc(56px+env(safe-area-inset-bottom,0px))] z-[60] flex flex-col justify-end"
          : "fixed inset-0 z-[70] flex flex-col justify-end"
      }
      style={{
        background: "rgba(15, 23, 42, 0.45)",
        backdropFilter: "blur(4px)",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-testid={testId}
        data-sheet="mobile"
        onMouseDown={(e) => e.stopPropagation()}
        className={`flex w-full flex-col overflow-hidden rounded-t-2xl border-t shadow-2xl ${
          dockBetweenChrome ? "max-h-[calc(100%-12px)]" : maxHeightClass
        }`}
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
          transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
          transition: dragStartYRef.current === null ? "transform 180ms ease-out" : undefined,
          paddingBottom: dockBetweenChrome
            ? undefined
            : "env(safe-area-inset-bottom, 0px)",
        }}
      >
        {/* Drag-to-dismiss handle */}
        <div
          data-testid="mss-sheet-drag-handle"
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp}
          onPointerCancel={onHandlePointerUp}
          className="flex shrink-0 cursor-grab touch-none items-center justify-center py-2.5 active:cursor-grabbing"
        >
          <span
            aria-hidden
            className="h-1 w-10 rounded-full opacity-40"
            style={{ background: "var(--mss-ink-muted)" }}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

export const MobileBottomSheet = BottomSheet;
