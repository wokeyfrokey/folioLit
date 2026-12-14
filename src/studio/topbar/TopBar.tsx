import { useStudioTheme, type StudioTheme } from "../theme/ThemeProvider";

export interface TopBarProps {
  repoSlug: string;
  branch: string;
  isSandbox: boolean;
  editedCount: number;
  viewMode: "diagram" | "debug" | "split";
  onChangeViewMode: (mode: "diagram" | "debug" | "split") => void;
  onToggleSidebar: () => void;
  onRefreshApi: () => void;
  hasUpstreamDrift?: boolean;
  onRebaseSync?: () => void;
  onPublishClick: () => void;
}

const THEME_LABELS: Record<StudioTheme, string> = {
  "daylight-paper": "Daylight",
  "warm-cream": "Cream",
  "soft-slate": "Slate",
};

export function TopBar({
  repoSlug,
  branch,
  isSandbox,
  editedCount,
  viewMode,
  onChangeViewMode,
  onToggleSidebar,
  onRefreshApi,
  hasUpstreamDrift,
  onRebaseSync,
  onPublishClick,
}: TopBarProps) {
  const { theme, setTheme } = useStudioTheme();

  return (
    <header
      className="mss-frosted flex h-[52px] shrink-0 items-center justify-between border-b px-3"
      style={{
        borderColor: "var(--mss-border)",
        color: "var(--mss-ink)",
      }}
    >
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onToggleSidebar}
          title="Toggle Folders (Cmd/Ctrl + B)"
          className="rounded-lg border px-2 py-1 text-xs font-medium"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ☰
        </button>
        <span className="text-sm font-semibold tracking-tight">{repoSlug}</span>
        <span
          className="mss-pill border px-2.5 py-0.5 text-xs font-medium"
          style={{
            borderColor: "var(--mss-border)",
            color: "var(--mss-ink-muted)",
          }}
        >
          {branch} · {editedCount > 0 ? `${editedCount} edited` : "Synced ✓"}
        </span>
        {isSandbox && (
          <span
            className="mss-pill px-2.5 py-0.5 text-xs font-medium"
            style={{
              background: "var(--mss-pill-condition-bg)",
              color: "var(--mss-pill-condition-ink)",
            }}
          >
            Sandbox Mode (Local Only)
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div
          className="mss-pill flex items-center border p-0.5 text-xs"
          style={{ borderColor: "var(--mss-border)" }}
        >
          {(["diagram", "split", "debug"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangeViewMode(m)}
              className="mss-pill px-2.5 py-0.5 capitalize"
              style={
                viewMode === m
                  ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                  : { color: "var(--mss-ink-muted)" }
              }
            >
              {m}
            </button>
          ))}
        </div>

        {hasUpstreamDrift && onRebaseSync && (
          <button
            type="button"
            onClick={onRebaseSync}
            className="mss-pill px-3 py-1 text-xs font-semibold"
            style={{
              background: "var(--mss-pill-condition-bg)",
              color: "var(--mss-pill-condition-ink)",
            }}
          >
            ⇄ Rebase &amp; Sync Tree
          </button>
        )}

        <button
          type="button"
          onClick={onRefreshApi}
          className="rounded-lg border px-2.5 py-1 text-xs font-medium"
          style={{ borderColor: "var(--mss-border)" }}
        >
          ↻ Refresh API
        </button>

        <select
          aria-label="Theme"
          value={theme}
          onChange={(e) => setTheme(e.target.value as StudioTheme)}
          className="mss-pill border px-2.5 py-1 text-xs outline-none"
          style={{
            background: "var(--mss-card-bg)",
            borderColor: "var(--mss-border)",
          }}
        >
          {(Object.keys(THEME_LABELS) as StudioTheme[]).map((t) => (
            <option key={t} value={t}>
              {THEME_LABELS[t]}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={onPublishClick}
          className="mss-pill px-3.5 py-1.5 text-xs font-semibold shadow-sm"
          style={{
            background: "var(--mss-cta)",
            color: "var(--mss-cta-ink)",
          }}
        >
          ↑ Publish to GitHub ({editedCount})
        </button>
      </div>
    </header>
  );
}
