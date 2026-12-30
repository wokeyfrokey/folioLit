import { useCallback, useEffect, useRef, useState } from "react";

export type StudioPage = "script" | "map" | "thoughts" | "files";

/** Left-to-right spatial order used for directional page glide transitions. */
export const STUDIO_PAGE_ORDER: Readonly<Record<StudioPage, number>> = {
  script: 0,
  map: 1,
  thoughts: 2,
  files: 3,
};

/**
 * Parse a studio hash route (`#/script`, `#/map`, `#/thoughts`).
 * Ignores OAuth handoff hashes (`#github_token=...`, `#github_oauth_error=...`)
 * so login/error scrubbing is never interfered with.
 */
export function parseStudioHash(hash: string): StudioPage | null {
  if (!hash || !hash.startsWith("#/")) return null;
  const seg = hash.slice(2).split(/[/?#]/)[0]?.toLowerCase() ?? "";
  if (seg === "script") return "script";
  if (seg === "map") return "map";
  if (seg === "thoughts") return "thoughts";
  if (seg === "files") return "files";
  return null;
}

export function formatStudioHash(page: StudioPage): string {
  return `#/${page}`;
}

export interface StudioRouteState {
  page: StudioPage;
  /** -1 = gliding left (e.g. thoughts -> script), 1 = gliding right, 0 = initial/same */
  direction: -1 | 0 | 1;
  navigate: (nextPage: StudioPage, opts?: { replace?: boolean }) => void;
}

/**
 * Lightweight hash-based router (`#/script`, `#/map`, `#/thoughts`) synced to
 * browser History (`pushState` / `popstate` / `hashchange`) with zero server
 * or Cloudflare Worker changes required.
 */
export function useStudioRoute(enabled: boolean): StudioRouteState {
  const [page, setPage] = useState<StudioPage>(() => {
    if (typeof window === "undefined") return "script";
    return parseStudioHash(window.location.hash) ?? "script";
  });
  const [direction, setDirection] = useState<-1 | 0 | 1>(0);
  const pageRef = useRef<StudioPage>(page);
  pageRef.current = page;

  // Stamp the active route hash once the workspace opens, preserving any query
  // params (`?repo=...&branch=...&dir=...`) and never overwriting OAuth hashes.
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const currentHash = window.location.hash;
    if (
      currentHash.includes("github_token=") ||
      currentHash.includes("github_oauth_error=")
    ) {
      return;
    }
    const parsed = parseStudioHash(currentHash);
    if (parsed) {
      if (parsed !== pageRef.current) {
        setPage(parsed);
      }
      return;
    }
    const targetUrl = `${window.location.pathname}${window.location.search}${formatStudioHash(pageRef.current)}`;
    window.history.replaceState(null, "", targetUrl);
  }, [enabled]);

  // Listen for browser Back/Forward & smartphone edge-swipe history steps.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromLocation = () => {
      const parsed = parseStudioHash(window.location.hash);
      if (!parsed) return;
      const prev = pageRef.current;
      if (parsed === prev) return;
      const delta = STUDIO_PAGE_ORDER[parsed] - STUDIO_PAGE_ORDER[prev];
      setDirection(delta > 0 ? 1 : delta < 0 ? -1 : 0);
      setPage(parsed);
    };
    window.addEventListener("popstate", syncFromLocation);
    window.addEventListener("hashchange", syncFromLocation);
    return () => {
      window.removeEventListener("popstate", syncFromLocation);
      window.removeEventListener("hashchange", syncFromLocation);
    };
  }, []);

  const navigate = useCallback(
    (nextPage: StudioPage, opts?: { replace?: boolean }) => {
      const prev = pageRef.current;
      if (typeof window !== "undefined") {
        const targetHash = formatStudioHash(nextPage);
        const currentHash = window.location.hash;
        if (currentHash !== targetHash) {
          const targetUrl = `${window.location.pathname}${window.location.search}${targetHash}`;
          if (opts?.replace) {
            window.history.replaceState(null, "", targetUrl);
          } else {
            window.history.pushState({ studioPage: nextPage }, "", targetUrl);
          }
        }
      }
      if (nextPage !== prev) {
        const delta = STUDIO_PAGE_ORDER[nextPage] - STUDIO_PAGE_ORDER[prev];
        setDirection(delta > 0 ? 1 : delta < 0 ? -1 : 0);
        setPage(nextPage);
      }
    },
    []
  );

  return { page, direction, navigate };
}
