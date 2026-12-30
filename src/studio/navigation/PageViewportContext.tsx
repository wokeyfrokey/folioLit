import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

export interface SavedCanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface PageViewportCacheValue {
  getViewport: (key: string) => SavedCanvasViewport | null;
  setViewport: (key: string, vp: SavedCanvasViewport) => void;
  getScrollTop: (key: string) => number;
  setScrollTop: (key: string, top: number) => void;
  thoughtsMobileView: "stack" | "graph";
  setThoughtsMobileView: (mode: "stack" | "graph") => void;
}

const DEFAULT_CACHE: PageViewportCacheValue = {
  getViewport: () => null,
  setViewport: () => {},
  getScrollTop: () => 0,
  setScrollTop: () => {},
  thoughtsMobileView: "stack",
  setThoughtsMobileView: () => {},
};

const PageViewportContext = createContext<PageViewportCacheValue>(DEFAULT_CACHE);

/**
 * Persistent shell-level cache for per-page React Flow camera viewports,
 * mobile stack scroll offsets, and Thoughts Stack|Graph mode so unmounted
 * pages restore instantaneously when revisited.
 */
export function PageViewportProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const viewportsRef = useRef<Map<string, SavedCanvasViewport>>(new Map());
  const scrollsRef = useRef<Map<string, number>>(new Map());
  const [thoughtsMobileView, setThoughtsMobileView] = useState<"stack" | "graph">("stack");

  const getViewport = useCallback((key: string): SavedCanvasViewport | null => {
    return viewportsRef.current.get(key) ?? null;
  }, []);

  const setViewport = useCallback((key: string, vp: SavedCanvasViewport) => {
    if (
      !Number.isFinite(vp.x) ||
      !Number.isFinite(vp.y) ||
      !Number.isFinite(vp.zoom) ||
      vp.zoom <= 0
    ) {
      return;
    }
    viewportsRef.current.set(key, { x: vp.x, y: vp.y, zoom: vp.zoom });
  }, []);

  const getScrollTop = useCallback((key: string): number => {
    return scrollsRef.current.get(key) ?? 0;
  }, []);

  const setScrollTop = useCallback((key: string, top: number) => {
    if (!Number.isFinite(top) || top < 0) return;
    scrollsRef.current.set(key, top);
  }, []);

  const value = useMemo<PageViewportCacheValue>(
    () => ({
      getViewport,
      setViewport,
      getScrollTop,
      setScrollTop,
      thoughtsMobileView,
      setThoughtsMobileView,
    }),
    [getViewport, setViewport, getScrollTop, setScrollTop, thoughtsMobileView]
  );

  return (
    <PageViewportContext.Provider value={value}>
      {children}
    </PageViewportContext.Provider>
  );
}

export function usePageViewportCache(): PageViewportCacheValue {
  return useContext(PageViewportContext);
}
