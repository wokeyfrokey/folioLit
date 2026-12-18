/**
 * Client-side Git ref-name hygiene for the branch picker.
 *
 * Mirrors (and pre-empts) the server-side checks inside
 * `drivers/repositories/github-octokit/branches.ts#createGitHubBranch` so the
 * UI can show a live, final branch name and an inline error BEFORE a doomed
 * API round-trip. The driver stays authoritative — this only refuses names
 * Git itself refuses.
 */

/** `refs/heads/foo` / `  foo/ ` → `foo`; leading/trailing slashes trimmed. */
export function normalizeBranchInput(raw: string): string {
  return raw
    .trim()
    .replace(/^refs\/heads\//i, "")
    .replace(/^\/+|\/+$/g, "");
}

/**
 * Aggressively sanitize keystrokes into something Git can store: whitespace
 * becomes hyphens, illegal ref characters (`~ ^ : ? * [ \` and control bytes)
 * are dropped, repeated slashes/dots collapse to one, and the reserved
 * `.lock` tail plus leading/trailing dots and slashes are cut. Characters
 * that ARE legal (`/ . - + @`) survive untouched.
 */
export function sanitizeBranchName(raw: string): string {
  let name = normalizeBranchInput(raw);
  name = name.replace(/\s+/g, "-");
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\x00-\x1f\x7f~^:?*[\]\\]/g, "");
  name = name.replace(/\/{2,}/g, "/");
  name = name.replace(/\.{2,}/g, ".");
  name = name.replace(/^\.+/g, "").replace(/\.+$/g, "");
  name = name.replace(/\.lock$/i, "");
  name = name.replace(/^\/+|\/+$/g, "");
  name = name.replace(/-+/g, (run) => (run.length > 1 ? "-" : run));
  return name;
}

/**
 * `null` when the (already sanitized) name is a valid Git branch ref, or a
 * plain-English reason the picker shows inline.
 */
export function validateBranchName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a branch name.";
  if (trimmed === "." || trimmed === "..") return 'A branch cannot be named "." or "..".';
  if (/\s/.test(trimmed)) return "Branch names cannot contain spaces.";
  if (/^[-/]/.test(trimmed)) return "Branch names cannot start with “-” or “/”.";
  if (/^\.|\.\/|\.\./.test(trimmed)) {
    return "Branch names cannot start with a dot or contain “..”.";
  }
  if (/[/.\s]$/.test(trimmed)) {
    return "Branch names cannot end with “/”, a space or a dot.";
  }
  if (/\.lock($|\/)/i.test(trimmed)) {
    return "Branch names cannot end with the reserved “.lock” suffix.";
  }
  if (/[~^:?*[\]\\]|@\{/.test(trimmed)) {
    return "Branch names cannot contain ~ ^ : ? * [ \\ or brace sequences.";
  }
  if (trimmed.length > 240) return "Branch names are limited to 240 characters.";
  return null;
}

/** True when the input still differs from its sanitized form (live preview). */
export function branchNameNeedsSanitizing(raw: string): boolean {
  return raw !== sanitizeBranchName(raw);
}
