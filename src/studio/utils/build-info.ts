/**
 * Typed access to the build-time metadata injected by Vite (`define` in
 * `vite.config.ts`). Pure formatting helpers are exported separately so the
 * modal strip and its unit tests share one source of truth.
 */

export interface BuildInfo {
  version: string;
  commitSha: string;
  commitMessage: string;
  commitDate: string;
  builtAt: string;
}

const FALLBACK_BUILD_INFO: BuildInfo = {
  version: "0.0.0",
  commitSha: "dev",
  commitMessage: "Local development build",
  commitDate: "",
  builtAt: "",
};

function resolveBuildInfo(): BuildInfo {
  try {
    if (
      typeof __FOLIOLIT_BUILD_INFO__ !== "undefined" &&
      __FOLIOLIT_BUILD_INFO__
    ) {
      const injected = __FOLIOLIT_BUILD_INFO__;
      return {
        version: injected.version || FALLBACK_BUILD_INFO.version,
        commitSha: injected.commitSha || FALLBACK_BUILD_INFO.commitSha,
        commitMessage:
          injected.commitMessage || FALLBACK_BUILD_INFO.commitMessage,
        commitDate:
          injected.commitDate ||
          injected.builtAt ||
          FALLBACK_BUILD_INFO.commitDate,
        builtAt: injected.builtAt || FALLBACK_BUILD_INFO.builtAt,
      };
    }
  } catch {
    // Fall through to the safe defaults (e.g. non-Vite test harnesses).
  }
  return FALLBACK_BUILD_INFO;
}

export const BUILD_INFO: BuildInfo = resolveBuildInfo();

/** Exact clipboard payload for quick debugging in issues/chat. */
export function formatBuildCopyText(info: BuildInfo): string {
  return `FolioLit v${info.version} (${info.commitSha}) — ${info.commitMessage} [built ${info.builtAt}]`;
}

/** Compact local-time label, e.g. `Built Jan 1, 03:00`. */
export function formatBuildTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Built —";
  }
  const month = date.toLocaleString("en-US", { month: "short" });
  const day = date.getDate();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `Built ${month} ${day}, ${hours}:${minutes}`;
}

/** Full tooltip: complete commit subject plus exact timestamps. */
export function formatBuildTooltip(info: BuildInfo): string {
  return [
    info.commitMessage,
    `Commit: ${info.commitDate || "unknown"}`,
    `Built: ${info.builtAt || "unknown"}`,
  ].join("\n");
}
