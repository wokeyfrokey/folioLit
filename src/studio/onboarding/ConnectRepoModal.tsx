import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { getAuthPalette } from "../theme/accents";
import { useStudioTheme } from "../theme/ThemeProvider";
import { MODAL_TRANSITION, MODAL_VARIANTS } from "../ui/motion-tokens";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import type {
  AccessibleRepoSummary,
  CookieSessionStatus,
  RepositoryDriver,
  RepositorySession,
} from "@core/ports/repository-driver.port";
import { driverRegistry } from "@core/registry/driver-registry";
import {
  buildFilesFromPull,
  buildProjectCast,
  buildProjectFolioMaps,
  buildProjectLineTags,
  buildProjectThoughtFormulas,
} from "../utils/workspace-pull";
import { PullConsole } from "./PullConsole";
import {
  BUILD_INFO,
  formatBuildCopyText,
  formatBuildTimestamp,
  formatBuildTooltip,
} from "../utils/build-info";
import type { PullProgressEvent } from "@core/ports/repository-driver.port";
import {
  SANDBOX_SCHEMA,
  createSandboxProject,
} from "./sandbox-fixture";

/**
 * Hexagonal access to the cookie-session transport. The studio never imports a
 * concrete driver: it reaches the session helpers through the active
 * `RepositoryDriver`, which is registered by the composition root (`main.tsx`).
 * A null return means no repository driver is registered yet — callers fall back
 * to the manual PAT flow exactly as before.
 */
function activeRepoDriver(): RepositoryDriver | null {
  try {
    return driverRegistry.getActiveRepository();
  } catch {
    return null;
  }
}

export interface ConnectRepoModalProps {
  isOpen: boolean;
  onConnected: (payload: {
    project: NarrativeProjectAST;
    schema: ProjectSchema;
    isSandbox: boolean;
    branchProtected: boolean;
    session?: RepositorySession;
    token?: string;
  }) => void;
}

interface FormattedAuthError {
  message: string;
  kind: "401" | "403" | "404" | "other";
}

export function normalizeRepoSlug(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+\/[^/\s?#]+)/i.exec(
    trimmed
  );
  if (urlMatch?.[1]) {
    return urlMatch[1].replace(/\.git$/i, "").replace(/\/+$/, "");
  }
  return trimmed.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
}

function formatGitHubError(err: unknown): FormattedAuthError {
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? (err as { status?: number }).status
      : undefined;
  const rawMsg = err instanceof Error ? err.message : String(err ?? "");

  if (status === 401 || rawMsg.includes("401") || rawMsg.toLowerCase().includes("expired")) {
    return {
      kind: "401",
      message:
        "Your GitHub token expired or is invalid (401). Please re-enter a valid Fine-Grained PAT or sign in again.",
    };
  }
  if (status === 403 || rawMsg.includes("403")) {
    if (rawMsg.toLowerCase().includes("rate limit")) {
      return {
        kind: "403",
        message:
          "GitHub API rate limit exceeded (403). You can switch to Offline Sandbox to keep writing safely.",
      };
    }
    return {
      kind: "403",
      message:
        "Missing repository permissions (403). Ensure your account has Contents: Read & Write and Pull requests: Read & Write.",
    };
  }
  if (status === 404 || rawMsg.includes("404") || rawMsg.toLowerCase().includes("not found")) {
    return {
      kind: "404",
      message:
        "Repository or Dialogue Folder not found (404). Check the Repository (owner/repo) and Dialogue Folder fields below.",
    };
  }
  return {
    kind: "other",
    message: rawMsg || "Failed to connect to GitHub.",
  };
}

/** GitHub OAuth redirect payload carried in the URL hash. */
export interface OAuthHandoff {
  token: string | null;
  error: string | null;
}

/**
 * Scrubs any legacy `#github_token=` / `#github_oauth_error=` handoff left in
 * the address bar by older Worker deploys. The token value is DISCARDED (the
 * Worker now persists sessions as an HttpOnly cookie, so credentials must
 * never enter JS memory or storage from the URL); only error strings survive
 * so they can be surfaced. Scrubbing keeps stray values out of history and
 * screenshots, so this must run exactly once per mount and cache its result.
 */
export function consumeOAuthHandoff(): OAuthHandoff | null {
  const hash = window.location.hash;
  if (!hash.includes("github_token=") && !hash.includes("github_oauth_error=")) {
    return null;
  }
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const handoff: OAuthHandoff = {
    token: null,
    error: params.get("github_oauth_error"),
  };
  window.history.replaceState(
    null,
    "",
    window.location.pathname + window.location.search
  );
  return handoff.token || handoff.error ? handoff : null;
}

/**
 * Compact build/commit footer so anyone opening FolioLit can confirm at a
 * glance whether Workers/browser cache is serving the latest deployment.
 * Theme-native via `--mss-*` tokens; click the commit pill to copy details.
 */
function BuildInfoStrip() {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    },
    []
  );

  const handleCopyBuild = useCallback(async () => {
    const text = formatBuildCopyText(BUILD_INFO);
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // Clipboard permission denied — try the legacy selection fallback.
    }
    if (!ok) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  }, []);

  return (
    <div
      data-testid="mss-build-info"
      aria-label="Build information"
      className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t pt-3 text-[10px] leading-none"
      style={{
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink-muted)",
      }}
    >
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <span
          aria-hidden
          className="h-1.5 w-1.5 rounded-full"
          style={{ background: "var(--mss-pill-pos-ink)" }}
        />
        <span
          className="mss-pill border px-1.5 py-1 font-mono font-semibold"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
          }}
        >
          v{BUILD_INFO.version}
        </span>
      </span>

      <button
        type="button"
        data-testid="mss-build-commit"
        onClick={() => void handleCopyBuild()}
        title="Copy build details"
        aria-label={
          copied
            ? "Build details copied"
            : `Copy build details for commit ${BUILD_INFO.commitSha}`
        }
        className="mss-pill inline-flex shrink-0 items-center gap-1 border px-2 py-1 font-mono text-[10px] font-semibold transition-opacity hover:opacity-80"
        style={{
          borderColor: copied ? "var(--mss-cta)" : "var(--mss-border)",
          background: copied ? "var(--accent-soft)" : "var(--mss-canvas-bg)",
          color: copied ? "var(--mss-cta)" : "var(--mss-ink)",
        }}
      >
        {copied ? "Copied" : BUILD_INFO.commitSha}
      </button>

      <span
        className="min-w-0 flex-1 basis-32 truncate"
        title={formatBuildTooltip(BUILD_INFO)}
      >
        {BUILD_INFO.commitMessage}
      </span>

      <span
        className="shrink-0 whitespace-nowrap font-mono tabular-nums"
        title={`Built ${BUILD_INFO.builtAt || "unknown"} · Commit ${BUILD_INFO.commitDate || "unknown"}`}
      >
        {formatBuildTimestamp(BUILD_INFO.builtAt)}
      </span>
    </div>
  );
}

export function ConnectRepoModal({
  isOpen,
  onConnected,
}: ConnectRepoModalProps) {
  const { accent } = useStudioTheme();
  const authPalette = getAuthPalette(accent);
  const [step, setStep] = useState<1 | 2>(1);
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [showPatFallback, setShowPatFallback] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<
    "checking" | "enabled" | "unconfigured"
  >("checking");
  const [showOauthGuide, setShowOauthGuide] = useState(false);
  /** Worker cookie session hydrated on startup (`GET /auth/session`). */
  const [ghSession, setGhSession] = useState<CookieSessionStatus | null>(null);
  const [repoSlug, setRepoSlug] = useState("wokeyfrokey/folioLit");
  const [branch, setBranch] = useState("main");
  const [targetDir, setTargetDir] = useState("");
  const [accessibleRepos, setAccessibleRepos] = useState<AccessibleRepoSummary[]>([]);
  const [repoSearch, setRepoSearch] = useState("");
  const [candidateDirs, setCandidateDirs] = useState<string[]>([]);
  const [scanningDirs, setScanningDirs] = useState(false);
  const scanSeqRef = useRef(0);
  const [errorInfo, setErrorInfo] = useState<FormattedAuthError | null>(null);
  const [loading, setLoading] = useState(false);
  // — Live Pull Activity Console state (initial connect + retries) —
  const [pullEvents, setPullEvents] = useState<PullProgressEvent[]>([]);
  const [pullPhase, setPullPhase] = useState<"idle" | "running" | "ready" | "error">(
    "idle"
  );
  const lastConnectRef = useRef<{
    repo: string;
    branch: string;
    dir: string;
    token: string;
  } | null>(null);
  const pushPullEvent = useCallback((e: Omit<PullProgressEvent, "timestamp">) => {
    setPullEvents((prev) => [...prev, { ...e, timestamp: Date.now() }]);
  }, []);
  /**
   * The OAuth redirect hands its payload back in the URL hash, which this
   * component must scrub. The effect below re-runs whenever an identity it
   * depends on changes (App passes an inline `onConnected`), so reading and
   * clearing the hash *inside* the effect is destructive: the second run sees an
   * empty hash and falls through to the "fresh start" branch, wiping the token or
   * error the first round-trip captured. Consume the hash once per mount so every
   * effect run is idempotent.
   */
  const oauthHandoffRef = useRef<OAuthHandoff | null>(null);
  if (oauthHandoffRef.current === null) {
    oauthHandoffRef.current = consumeOAuthHandoff();
  }
  /**
   * Same once-per-mount idempotency trick as `oauthHandoffRef`: this effect
   * re-runs whenever `connectAndHydrate` gets a new identity, and both the
   * session probe and the "fresh start" reset must not fight each other.
   */
  const ghSessionRef = useRef<CookieSessionStatus | null>(null);
  const sessionProbedRef = useRef(false);

  const connectAndHydrate = useCallback(
    async (
      rawRepo: string,
      rawBranch: string,
      rawDir: string,
      authToken: string
    ) => {
      setErrorInfo(null);
      const normalized = normalizeRepoSlug(rawRepo);
      setRepoSlug(normalized);
      const [owner, repo] = normalized.split("/");
      if (!owner || !repo) {
        setErrorInfo({
          kind: "other",
          message: "Enter repository in owner/repo format or paste a GitHub URL.",
        });
        return;
      }

      setLoading(true);
      setPullEvents([]);
      setPullPhase("running");
      lastConnectRef.current = {
        repo: normalized,
        branch: rawBranch,
        dir: rawDir,
        token: authToken,
      };
      try {
        const repoDriver = driverRegistry.getActiveRepository();
        const session = await repoDriver.connect({
          owner: owner.trim(),
          repo: repo.trim(),
          branch: rawBranch.trim() || "main",
          token: authToken.trim(),
        });
        const perms = await repoDriver.checkPermissions(session);
        const pulled = await repoDriver.pullWorkspace(
          session,
          rawDir.trim(),
          (event) => setPullEvents((prev) => [...prev, event])
        );
        const dialect = driverRegistry.getActiveDialect();

        if (pulled.files.length === 0) {
          const branchLabel = rawBranch.trim() || "main";
          const dirLabel = rawDir.trim();
          const detail = dirLabel
            ? `No .dialogue scripts found under “${dirLabel}” or anywhere else on branch “${branchLabel}”.`
            : `No .dialogue scripts found anywhere on branch “${branchLabel}”.`;
          pushPullEvent({
            step: "error",
            message: detail,
          });
          setPullPhase("error");
          setErrorInfo({
            kind: "404",
            message: `${detail} Verify the repository and branch contain .dialogue files.`,
          });
          setLoading(false);
          return;
        }

        // Reflect the actual resolved/auto-detected directory in the modal input.
        setTargetDir(pulled.targetDialogueDir);

        pushPullEvent({
          step: "parse",
          message: `Parsing ${pulled.files.length} .dialogue script(s) into the narrative graph…`,
        });
        const files = buildFilesFromPull(dialect, pulled);

        const metadataMap = new Map(Object.entries(pulled.metadataFiles));
        const schema: ProjectSchema = {
          ...SANDBOX_SCHEMA,
          targetDialogueDir: pulled.targetDialogueDir,
        };
        const apiContract = await dialect.reflectApi(metadataMap, schema);

        pushPullEvent({
          step: "done",
          message: `Graph ready — ${Object.keys(files).length} script(s) loaded.`,
        });
        setPullPhase("ready");
        // Brief hold so the summary is readable before the studio mounts.
        await new Promise((resolve) => setTimeout(resolve, 750));

        onConnected({
          project: {
            projectId: `${owner}/${repo}`,
            repoSlug: `${owner}/${repo}`,
            branch: rawBranch.trim() || "main",
            baseCommitSha: pulled.baseCommitSha,
            targetDialogueDir: pulled.targetDialogueDir,
            folders: pulled.folders,
            files,
            metadataFiles: pulled.metadataFiles,
            ...buildProjectCast(pulled),
            ...buildProjectLineTags(pulled),
            ...buildProjectFolioMaps(pulled),
            ...buildProjectThoughtFormulas(pulled),
          },
          schema: { ...schema, apiContract },
          isSandbox: false,
          branchProtected: perms.isBranchProtected,
          session,
          token: authToken.trim(),
        });
      } catch (err) {
        const fmt = formatGitHubError(err);
        setPullPhase("error");
        // The driver emits its own `error` milestone; only backfill when the
        // failure happened outside `pullWorkspace` (connect, permissions…).
        setPullEvents((prev) =>
          prev[prev.length - 1]?.step === "error"
            ? prev
            : [...prev, { step: "error", message: fmt.message, timestamp: Date.now() }]
        );
        setErrorInfo(fmt);
      } finally {
        setLoading(false);
      }
    },
    [onConnected, pushPullEvent]
  );

  useEffect(() => {
    if (!isOpen) return;

    const searchParams = new URLSearchParams(window.location.search);
    const inviteRepo = searchParams.get("repo");
    const inviteBranch = searchParams.get("branch");
    const inviteDir = searchParams.get("dir");
    if (inviteRepo) setRepoSlug(normalizeRepoSlug(inviteRepo));
    if (inviteBranch) setBranch(inviteBranch);
    if (inviteDir !== null) setTargetDir(inviteDir);

    // The OAuth handoff is consumed once per mount (see `consumeOAuthHandoff`).
    // Re-reading and clearing the hash inside this effect would be destructive:
    // App passes an inline `onConnected`, so `connectAndHydrate` gets a new
    // identity on every render and this effect re-runs. The second run would see
    // an empty hash and fall through to the "fresh start" branch below, wiping the
    // token or error the first round-trip captured.
    const handoff = oauthHandoffRef.current;
    if (handoff?.error) {
      setStep(1);
      setToken("");
      setErrorInfo({
        kind: "other",
        message: `GitHub OAuth failed: ${handoff.error}`,
      });
      return;
    }

    // Hydrated Worker cookie session: keep the repo picker open across the
    // repeated effect runs instead of stomping back to Step 1.
    if (ghSessionRef.current) {
      setStep(2);
      return;
    }

    setStep(1);
    setToken("");
    setShowToken(false);
    setShowPatFallback(false);
    setErrorInfo(null);
    setShowOauthGuide(false);
  }, [isOpen, connectAndHydrate]);

  // Startup hydration: if the Worker reports a valid HttpOnly session cookie,
  // move straight into the repo picker (no tokens ever reach this realm).
  // NOTE: intentionally NOT cancellable via an `active` flag — React 18
  // StrictMode double-mounts effects in dev, and discarding the first probe's
  // result while the ref guard blocks re-probing would strand the modal on
  // Step 1 forever. Applying the session late is idempotent and safe.
  useEffect(() => {
    if (!isOpen || sessionProbedRef.current) return;
    sessionProbedRef.current = true;
    void (activeRepoDriver()?.fetchCookieSession?.() ?? Promise.resolve(null)).then(
      (status) => {
        if (!status?.authenticated) return;
        activeRepoDriver()?.setCookieSessionActive?.(true);
        ghSessionRef.current = status;
      setGhSession(status);
      setErrorInfo(null);
      setStep(2);
      const searchParams = new URLSearchParams(window.location.search);
      const inviteRepo = searchParams.get("repo");
      if (inviteRepo) {
        void connectAndHydrate(
          inviteRepo,
          searchParams.get("branch") ?? "main",
          searchParams.get("dir") ?? "",
          ""
        );
      }
    });
  }, [isOpen, connectAndHydrate]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch("/api/github/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { oauthEnabled: false }))
      .then((data: { oauthEnabled?: boolean }) => {
        if (active) {
          setOauthStatus(data.oauthEnabled ? "enabled" : "unconfigured");
        }
      })
      .catch(() => {
        if (active) setOauthStatus("unconfigured");
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  // Auto-load accessible repositories when entering Step 2 (PAT token or
  // Worker cookie session — the proxy client needs no token).
  useEffect(() => {
    if (!isOpen || step !== 2) return;
    const tokenTrim = token.trim();
    const sessionMode = Boolean(ghSessionRef.current);
    if (!tokenTrim && !sessionMode) return;
    let active = true;
    const repoDriver = driverRegistry.getActiveRepository();
    if (!repoDriver.listAccessibleRepos) return;
    repoDriver
      .listAccessibleRepos(tokenTrim || undefined)
      .then((repos) => {
        if (active) setAccessibleRepos(repos);
      })
      .catch(() => {
        if (active) setAccessibleRepos([]);
      });
    return () => {
      active = false;
    };
  }, [isOpen, step, token, ghSession]);

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return accessibleRepos;
    return accessibleRepos.filter((r) =>
      r.fullName.toLowerCase().includes(q)
    );
  }, [accessibleRepos, repoSearch]);

  const handleSandbox = () => {
    const project = createSandboxProject();
    onConnected({
      project,
      schema: SANDBOX_SCHEMA,
      isSandbox: true,
      branchProtected: false,
    });
  };

  /** Sign out: expire the Worker cookie and drop back to the entry screen. */
  const handleSignOut = async () => {
    await (activeRepoDriver()?.requestCookieLogout?.() ?? Promise.resolve());
    activeRepoDriver()?.setCookieSessionActive?.(false);
    ghSessionRef.current = null;
    sessionProbedRef.current = true;
    setGhSession(null);
    setAccessibleRepos([]);
    setToken("");
    setErrorInfo(null);
    setStep(1);
  };

  const handleContinueStep2 = () => {
    const trimmed = token.trim();
    if (!trimmed || trimmed.length < 8) {
      setErrorInfo({
        kind: "other",
        message: "Please enter a valid GitHub Fine-Grained PAT before continuing.",
      });
      return;
    }
    setErrorInfo(null);
    setStep(2);
  };

  /**
   * Scans the chosen repo/branch for `.dialogue` files and pre-fills the best
   * detected root (e.g. `src/data/dialogue`, `Resources/Dialogue Scripts`, etc.).
   * Guarded by `scanSeqRef` so switching repos rapidly never lets an older scan
   * overwrite the newer repository's folder.
   */
  const scanCandidateFolders = useCallback(
    async (rawRepo: string, rawBranch: string, resetExisting = false) => {
      const normalized = normalizeRepoSlug(rawRepo);
      const [owner, repo] = normalized.split("/");
      if (!owner || !repo) return;
      const seq = ++scanSeqRef.current;
      if (resetExisting) {
        setTargetDir("");
        setCandidateDirs([]);
      }
      setScanningDirs(true);
      try {
        const repoDriver = driverRegistry.getActiveRepository();
        const session = await repoDriver.connect({
          owner: owner.trim(),
          repo: repo.trim(),
          branch: rawBranch.trim() || "main",
          token: token.trim(),
        });
        const dirs = await repoDriver.listCandidateFolders(session);
        if (seq !== scanSeqRef.current) return;
        setCandidateDirs(dirs);
        if (dirs.length > 0) {
          setTargetDir((prev) => {
            if (resetExisting || prev.trim() === "" || !dirs.includes(prev.trim())) {
              return dirs[0]!;
            }
            return prev;
          });
        }
      } catch {
        // Non-fatal: writer can leave blank for pull-time auto-detection or type manually.
      } finally {
        if (seq === scanSeqRef.current) {
          setScanningDirs(false);
        }
      }
    },
    [token]
  );

  const handleSelectRepo = async (repoItem: AccessibleRepoSummary) => {
    const nextBranch = repoItem.defaultBranch || "main";
    setRepoSlug(repoItem.fullName);
    setBranch(nextBranch);
    setErrorInfo(null);
    await scanCandidateFolders(repoItem.fullName, nextBranch, true);
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    await connectAndHydrate(repoSlug, branch, targetDir, token);
  };

  return (
    <AnimatePresence>
      {isOpen && (
    <m.div
      key="connect-repo-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 sm:p-4"
      style={{ background: "rgba(15, 23, 42, 0.45)", backdropFilter: "blur(6px)" }}
    >
      <m.div
        key="connect-repo-card"
        variants={MODAL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
        transition={MODAL_TRANSITION}
        className="w-full max-w-md rounded-2xl border p-4 shadow-2xl sm:p-6"
        style={{
          background: "var(--mss-card-bg)",
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Master Script Studio</h2>
          {/* Auth-screen palette hook: the step badge is the one place this
              gate paints accent color outside the shared --mss-cta tokens. */}
          <span
            className="mss-pill px-2 py-0.5 text-xs font-medium"
            style={{
              color: authPalette.textAccent,
              background: authPalette.softBg,
            }}
          >
            Step {step} of 2
          </span>
        </div>

        {step === 1 ? (
          <div className="space-y-3.5">
            <p className="text-xs sm:text-sm" style={{ color: "var(--mss-ink-muted)" }}>
              Sign in with GitHub to open your Godot narrative repository, or
              explore the Offline Sandbox.
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  if (oauthStatus === "unconfigured") {
                    setShowOauthGuide(true);
                  } else {
                    window.location.assign("/auth/login");
                  }
                }}
                className="min-h-[44px] w-full rounded-lg px-4 py-2 text-sm font-semibold shadow-sm"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                Continue with GitHub
              </button>
              {/* Pre-OAuth warning (audit item 4): the session lives in an
                  HttpOnly cookie, so a browser that blocks cookies for this
                  origin completes the redirect and then silently lands back
                  signed out. Say so up front. */}
              <p
                role="note"
                className="text-[11px] leading-snug"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                Sign-in stores a secure session cookie. If your browser blocks
                cookies for this site (private mode, strict tracking
                protection), GitHub will redirect back without logging you in.
              </p>
              {showOauthGuide && (
                <div
                  role="status"
                  className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-950"
                >
                  1-click GitHub OAuth isn&apos;t configured on this deployment yet.
                  Add <code>GITHUB_CLIENT_ID</code> and{" "}
                  <code>GITHUB_CLIENT_SECRET</code> in Cloudflare Worker →
                  Settings → Variables and Secrets (Callback URL:{" "}
                  <code>{window.location.origin}/api/github/callback</code>), or
                  use a personal access token below.
                </div>
              )}
            </div>

            <div className="text-center">
              <button
                type="button"
                onClick={() => setShowPatFallback((p) => !p)}
                className="text-xs underline"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                {showPatFallback
                  ? "Hide personal access token"
                  : "Using a personal access token instead?"}
              </button>
            </div>

            {showPatFallback && (
              <div className="space-y-3 border-t pt-3" style={{ borderColor: "var(--mss-border)" }}>
                <div
                  className="rounded-lg border p-2.5 text-[11px] leading-relaxed"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink-muted)",
                  }}
                >
                  <div className="font-semibold" style={{ color: "var(--mss-ink)" }}>
                    Required Fine-Grained PAT Scopes:
                  </div>
                  <div>• Contents: Read &amp; Write</div>
                  <div>• Pull requests: Read &amp; Write</div>
                  <div>• Metadata: Read-only</div>
                </div>
                <div>
                  <label
                    htmlFor="mss-pat-input"
                    className="mb-1 block text-xs font-medium"
                  >
                    GitHub Fine-Grained PAT
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="mss-pat-input"
                      type={showToken ? "text" : "password"}
                      autoComplete="off"
                      spellCheck={false}
                      value={token}
                      onChange={(e) => {
                        setToken(e.target.value);
                        if (errorInfo) setErrorInfo(null);
                      }}
                      placeholder="github_pat_..."
                      className="min-h-[40px] w-full rounded-lg border px-3 py-2 text-sm outline-none"
                      style={{
                        background: "var(--mss-canvas-bg)",
                        borderColor: "var(--mss-border)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((p) => !p)}
                      aria-label={showToken ? "Hide PAT" : "Show PAT"}
                      className="min-h-[40px] shrink-0 rounded-lg border px-2.5 text-xs font-medium"
                      style={{ borderColor: "var(--mss-border)" }}
                    >
                      {showToken ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleContinueStep2}
                    className="min-h-[40px] rounded-lg border px-4 py-2 text-xs font-medium sm:text-sm"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    Continue →
                  </button>
                </div>
              </div>
            )}

            {errorInfo && (
              <p className="text-xs text-rose-600" role="alert">
                {errorInfo.message}
              </p>
            )}

            <div className="flex items-center justify-center pt-1">
              <button
                type="button"
                onClick={handleSandbox}
                className="min-h-[40px] w-full rounded-lg border px-3 py-2 text-xs font-medium sm:text-sm"
                style={{ borderColor: "var(--mss-border)" }}
              >
                Try Offline Sandbox
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleConnect} className="space-y-3">
            {ghSession && (
              <div
                data-testid="mss-session-status"
                className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs"
                style={{
                  borderColor: "var(--mss-border)",
                  color: "var(--mss-ink-muted)",
                }}
              >
                <span>
                  GitHub session active
                  {ghSession.login ? ` · ${ghSession.login}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="underline"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Sign out
                </button>
              </div>
            )}
            {accessibleRepos.length > 0 && (
              <div className="space-y-1.5">
                <input
                  type="search"
                  value={repoSearch}
                  onChange={(e) => setRepoSearch(e.target.value)}
                  placeholder="Search your repositories..."
                  className="min-h-[36px] w-full rounded-lg border px-3 py-1.5 text-xs"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                  }}
                />
                <div
                  className="max-h-36 overflow-y-auto rounded-lg border divide-y"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  {filteredRepos.map((r) => (
                    <button
                      key={r.fullName}
                      type="button"
                      onClick={() => void handleSelectRepo(r)}
                      className="flex w-full items-center justify-between px-2.5 py-2 text-left text-xs hover:opacity-80"
                    >
                      <span className="flex items-center gap-2 font-medium truncate">
                        {r.ownerAvatarUrl && (
                          <img
                            src={r.ownerAvatarUrl}
                            alt=""
                            className="h-4 w-4 rounded-full"
                          />
                        )}
                        <span className="truncate">{r.fullName}</span>
                      </span>
                      <span
                        className="shrink-0 text-[10px]"
                        style={{ color: "var(--mss-ink-muted)" }}
                      >
                        {r.defaultBranch}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="mss-repo-input"
                className="mb-1 block text-xs font-medium"
              >
                Repository (owner/repo or GitHub URL)
              </label>
              <input
                id="mss-repo-input"
                type="text"
                value={repoSlug}
                onChange={(e) => setRepoSlug(e.target.value)}
                onBlur={() => {
                  const normalized = normalizeRepoSlug(repoSlug);
                  setRepoSlug(normalized);
                  void scanCandidateFolders(normalized, branch, false);
                }}
                className="min-h-[40px] w-full rounded-lg border px-3 py-2 text-sm"
                style={{
                  background: "var(--mss-canvas-bg)",
                  borderColor:
                    errorInfo?.kind === "404" ? "#E11D48" : "var(--mss-border)",
                }}
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="mss-branch-input"
                  className="mb-1 block text-xs font-medium"
                >
                  Branch
                </label>
                <input
                  id="mss-branch-input"
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  onBlur={() => {
                    void scanCandidateFolders(repoSlug, branch, false);
                  }}
                  className="min-h-[40px] w-full rounded-lg border px-3 py-2 text-sm"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor: "var(--mss-border)",
                  }}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-1">
                  <label
                    htmlFor="mss-dir-input"
                    className="block text-xs font-medium"
                  >
                    Dialogue Folder
                  </label>
                  <span
                    className="text-[10px]"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    {scanningDirs ? "Scanning…" : "Optional · auto-detect"}
                  </span>
                </div>
                <input
                  id="mss-dir-input"
                  type="text"
                  list="mss-candidate-dirs"
                  value={targetDir}
                  placeholder="Auto-detect (e.g. src/data/dialogue)"
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border px-3 py-2 text-sm"
                  style={{
                    background: "var(--mss-canvas-bg)",
                    borderColor:
                      errorInfo?.kind === "404" ? "#E11D48" : "var(--mss-border)",
                  }}
                />
                {candidateDirs.length > 0 && (
                  <datalist id="mss-candidate-dirs">
                    {candidateDirs.map((d) => (
                      <option key={d || "/"} value={d} />
                    ))}
                  </datalist>
                )}
              </div>
            </div>
            {candidateDirs.length > 0 && (
              <div
                data-testid="mss-detected-dirs"
                className="flex flex-wrap items-center gap-1.5 text-[11px]"
              >
                <span style={{ color: "var(--mss-ink-muted)" }}>Detected:</span>
                {candidateDirs.slice(0, 5).map((dir) => {
                  const active = targetDir.trim() === dir;
                  return (
                    <button
                      key={dir || "__root__"}
                      type="button"
                      onClick={() => setTargetDir(dir)}
                      className="mss-pill border px-2 py-0.5 font-mono text-[11px]"
                      style={
                        active
                          ? {
                              borderColor: "var(--mss-cta)",
                              background: "var(--accent-soft)",
                              color: "var(--mss-cta)",
                            }
                          : {
                              borderColor: "var(--mss-border)",
                              color: "var(--mss-ink)",
                            }
                      }
                    >
                      {dir || "/ (repo root)"}
                    </button>
                  );
                })}
              </div>
            )}

            {errorInfo && (
              <div
                className="rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-xs text-rose-800 space-y-2"
                role="alert"
              >
                <p>{errorInfo.message}</p>
                <div className="flex flex-wrap gap-2">
                  {errorInfo.kind === "401" && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep(1);
                      }}
                      className="rounded border border-rose-400 bg-white px-2.5 py-1 font-medium"
                    >
                      Re-enter PAT
                    </button>
                  )}
                  {errorInfo.kind === "403" && (
                    <button
                      type="button"
                      onClick={handleSandbox}
                      className="rounded border border-rose-400 bg-white px-2.5 py-1 font-medium"
                    >
                      Switch to Offline Sandbox
                    </button>
                  )}
                </div>
              </div>
            )}

            {pullPhase !== "idle" && (
              <div className="space-y-2">
                <PullConsole events={pullEvents} phase={pullPhase} />
                {pullPhase === "error" && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="mss-pull-retry"
                      disabled={loading}
                      onClick={() => {
                        const last = lastConnectRef.current;
                        if (last) {
                          void connectAndHydrate(last.repo, last.branch, last.dir, last.token);
                        }
                      }}
                      className="min-h-[36px] rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
                      style={{ background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }}
                    >
                      ↻ Retry Pull
                    </button>
                    <button
                      type="button"
                      data-testid="mss-pull-change-target"
                      onClick={() => {
                        setPullPhase("idle");
                        setPullEvents([]);
                        setErrorInfo(null);
                      }}
                      className="min-h-[36px] rounded-lg border px-3 text-xs font-medium"
                      style={{ borderColor: "var(--mss-border)" }}
                    >
                      Change Branch / Repo
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="min-h-[40px] px-2 text-xs underline"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                ← Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="min-h-[40px] rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                {loading ? "Pulling..." : "Open Narrative Workspace"}
              </button>
            </div>
          </form>
        )}
        <BuildInfoStrip />
      </m.div>
    </m.div>
      )}
    </AnimatePresence>
  );
}
