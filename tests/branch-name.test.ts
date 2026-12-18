import { describe, expect, it } from "vitest";
import {
  normalizeBranchInput,
  sanitizeBranchName,
  validateBranchName,
} from "@studio/utils/branch-name";

describe("branch-name (branch picker hygiene)", () => {
  it("normalizes refs/heads prefixes and edge slashes", () => {
    expect(normalizeBranchInput("  refs/heads/feat/x/ ")).toBe("feat/x");
  });

  it("sanitizes keystrokes Git would refuse", () => {
    expect(sanitizeBranchName("my feature  branch")).toBe("my-feature-branch");
    expect(sanitizeBranchName("a\\b:c?d*e[f]g~h^i")).toBe("abcdefghi");
    expect(sanitizeBranchName("feat//double///slash")).toBe("feat/double/slash");
    expect(sanitizeBranchName("...leading.dots...")).toBe("leading.dots");
    expect(sanitizeBranchName("topic.lock")).toBe("topic");
    expect(sanitizeBranchName("keep/legal-chars.+@1")).toBe("keep/legal-chars.+@1");
  });

  it("accepts everyday healthy names", () => {
    for (const name of ["main", "feat/dialogue-polish", "fix-3.2", "release/v2"]) {
      expect(validateBranchName(name)).toBeNull();
    }
  });

  it("rejects dangerous names with plain-English reasons", () => {
    expect(validateBranchName("")).toMatch(/Enter a branch name/);
    expect(validateBranchName("..")).toMatch(/cannot be named/);
    expect(validateBranchName("has space")).toMatch(/spaces/);
    expect(validateBranchName("-dash-first")).toMatch(/cannot start/);
    expect(validateBranchName("trail-slash/")).toMatch(/cannot end/);
    expect(validateBranchName("a.lock")).toMatch(/\.lock/);
    expect(validateBranchName("bad~char")).toMatch(/cannot contain/);
  });

  it("sanitized output always validates (sanitize-then-validate invariant)", () => {
    const nasty = " ..refs/heads// weird name: [x]* .lock";
    const clean = sanitizeBranchName(nasty);
    expect(clean).not.toBe("");
    expect(validateBranchName(clean)).toBeNull();
  });
});
