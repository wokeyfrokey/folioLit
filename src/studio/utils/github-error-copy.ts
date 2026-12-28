import {
  isAuthExpiredError,
  isMergeConflictError,
} from "@core/ports/repository-driver.port";

export type GitHubErrorCategory =
  | "auth_expired"
  | "non_fast_forward"
  | "offline"
  | "rate_limit"
  | "merge_conflict"
  | "unknown";

export interface FormattedGitHubError {
  category: GitHubErrorCategory;
  message: string;
}

function rawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? "");
}

/** True when an error reflects an offline device or unreachable network host. */
export function isOfflineNetworkError(err: unknown): boolean {
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.onLine === "boolean" &&
    navigator.onLine === false
  ) {
    return true;
  }
  const msg = rawErrorMessage(err);
  return /failed to fetch|networkerror|load failed|network request failed|err_internet_disconnected|err_name_not_resolved|econnrefused|enotfound|offline|timeout/i.test(
    msg
  );
}

/** True when GitHub rejected a push because the remote branch moved ahead. */
export function isNonFastForwardError(err: unknown): boolean {
  const msg = rawErrorMessage(err);
  return /not a fast.?forward|stale info|reference.*(behind|changed)|has new commits|update is not a fast forward|422.*fast/i.test(
    msg
  );
}

/** True when GitHub throttled the API request (rate limit / secondary limit). */
export function isRateLimitError(err: unknown): boolean {
  const msg = rawErrorMessage(err);
  return /rate limit|secondary rate limit|abuse detection|too many requests|429/i.test(
    msg
  );
}

/**
 * Turns low-level GitHub / fetch exceptions into plain-English recovery steps
 * so writers always know their drafts are safe and exactly what to click next.
 */
export function formatGitHubSyncError(
  err: unknown,
  action: "push" | "pull" | "branch" | "merge" = "push"
): FormattedGitHubError {
  if (isAuthExpiredError(err)) {
    const what =
      action === "push"
        ? "nothing was pushed"
        : action === "pull"
          ? "nothing was overwritten"
          : "no changes were lost";
    return {
      category: "auth_expired",
      message: `GitHub session expired · ${what}. Your local drafts are safe — click Reconnect to sign in again, then retry.`,
    };
  }

  if (isOfflineNetworkError(err)) {
    return {
      category: "offline",
      message:
        "You appear to be offline or GitHub could not be reached — your local drafts are safe in this workspace. Check your internet connection and try again.",
    };
  }

  if (isNonFastForwardError(err)) {
    return {
      category: "non_fast_forward",
      message:
        "The remote branch has newer commits, so this push was rejected — nothing was overwritten. Click “Pull latest” in the top bar first (or “Merge & Pull” to keep your local edits), then push again.",
    };
  }

  if (isRateLimitError(err)) {
    return {
      category: "rate_limit",
      message:
        "GitHub API rate limit reached — your local drafts are safe. Wait a minute and try again.",
    };
  }

  if (isMergeConflictError(err)) {
    const raw = rawErrorMessage(err);
    return {
      category: "merge_conflict",
      message: `Merge conflict · ${raw || "GitHub could not auto-merge these branches."}`,
    };
  }

  const raw = rawErrorMessage(err).trim();
  return {
    category: "unknown",
    message:
      raw ||
      "GitHub could not complete that request — your local drafts are safe. Please try again.",
  };
}
