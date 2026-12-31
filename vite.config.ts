import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface BuildInfo {
  version: string;
  commitSha: string;
  commitMessage: string;
  commitDate: string;
  builtAt: string;
}

/**
 * Build-time metadata stamp so the deployed bundle can show exactly which
 * commit/version it was built from. Every step is best-effort: a checkout
 * without `.git` (CI tarball, Cloudflare Pages shallow export) still builds
 * cleanly with safe fallbacks.
 */
function readBuildInfo(): BuildInfo {
  const builtAt = new Date().toISOString();

  let version = "0.0.0";
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("./package.json", import.meta.url), "utf8")
    ) as { version?: string };
    if (pkg.version) {
      version = String(pkg.version);
    }
  } catch {
    // Keep the safe fallback version.
  }

  const git = (args: readonly string[]): string => {
    try {
      return execFileSync("git", [...args], {
        cwd: fileURLToPath(new URL(".", import.meta.url)),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "";
    }
  };

  const envSha =
    process.env.CF_PAGES_COMMIT_SHA?.trim() ||
    process.env.CF_COMMIT_SHA?.trim() ||
    "";
  const commitSha = (git(["rev-parse", "--short", "HEAD"]) || envSha)
    .slice(0, 7)
    .trim() || "dev";
  const commitMessage =
    git(["log", "-1", "--pretty=%s"]) || "Local development build";
  const commitDate = git(["log", "-1", "--pretty=%cI"]) || builtAt;

  return { version, commitSha, commitMessage, commitDate, builtAt };
}

const buildInfo = readBuildInfo();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __FOLIOLIT_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  resolve: {
    alias: {
      "@core": fileURLToPath(new URL("./src/core", import.meta.url)),
      "@drivers": fileURLToPath(new URL("./src/drivers", import.meta.url)),
      "@studio": fileURLToPath(new URL("./src/studio", import.meta.url)),
    },
  },
});
