import { useEffect, useState } from "react";

export interface ViewportMode {
  /** Phone viewport: width < 768px. */
  isMobile: boolean;
  /** Tablet viewport: 768px <= width < 1024px. */
  isTablet: boolean;
  /** Desktop viewport: width >= 1024px. */
  isDesktop: boolean;
  /** Compact-desktop / landscape-tablet band: 1024px–1366px (desktop
   *  breakpoint active, but space is tight enough to start panels collapsed). */
  isMediumDesktop: boolean;
  /** True on coarse-pointer / hover:none touchscreens (phones, tablets, touch laptops). */
  isTouchDevice: boolean;
}

function readViewportMode(): ViewportMode {
  if (typeof window === "undefined") {
    return {
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isMediumDesktop: false,
      isTouchDevice: false,
    };
  }
  const w = window.innerWidth;
  const isMobile = w < 768;
  const isTablet = w >= 768 && w < 1024;
  const isDesktop = w >= 1024;
  const isMediumDesktop = w >= 1024 && w <= 1366;
  const isTouchDevice =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(hover: none), (pointer: coarse)").matches
      : false;
  return { isMobile, isTablet, isDesktop, isMediumDesktop, isTouchDevice };
}

/**
 * Reactive breakpoint + pointer-capability detector shared by TopBar,
 * FolderSidebar, popovers/bottom sheets, and touch-native canvas gestures.
 */
export function useViewportMode(): ViewportMode {
  const [mode, setMode] = useState<ViewportMode>(readViewportMode);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      const next = readViewportMode();
      setMode((prev) =>
        prev.isMobile === next.isMobile &&
        prev.isTablet === next.isTablet &&
        prev.isDesktop === next.isDesktop &&
        prev.isMediumDesktop === next.isMediumDesktop &&
        prev.isTouchDevice === next.isTouchDevice
          ? prev
          : next
      );
    };

    const queries =
      typeof window.matchMedia === "function"
        ? [
            window.matchMedia("(max-width: 767px)"),
            window.matchMedia("(min-width: 768px) and (max-width: 1023px)"),
            window.matchMedia("(min-width: 1024px) and (max-width: 1366px)"),
            window.matchMedia("(hover: none), (pointer: coarse)"),
          ]
        : [];

    for (const mq of queries) {
      mq.addEventListener?.("change", update);
    }
    window.addEventListener("resize", update);
    update();

    return () => {
      for (const mq of queries) {
        mq.removeEventListener?.("change", update);
      }
      window.removeEventListener("resize", update);
    };
  }, []);

  return mode;
}
