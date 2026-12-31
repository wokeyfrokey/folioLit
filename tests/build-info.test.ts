import { describe, expect, it } from "vitest";
import {
  formatBuildCopyText,
  formatBuildTimestamp,
  formatBuildTooltip,
  type BuildInfo,
} from "@studio/utils/build-info";

const INFO: BuildInfo = {
  version: "3.2.2",
  commitSha: "a1b2c3d",
  commitMessage: "Polish whiteboard local reflow",
  commitDate: "2027-01-01T03:00:00.000Z",
  builtAt: "2027-01-01T03:05:00.000Z",
};

describe("build info formatting", () => {
  it("formats the exact click-to-copy debug payload", () => {
    expect(formatBuildCopyText(INFO)).toBe(
      "FolioLit v3.2.2 (a1b2c3d) — Polish whiteboard local reflow [built 2027-01-01T03:05:00.000Z]"
    );
  });

  it("formats a compact local build timestamp", () => {
    const local = new Date(2027, 0, 1, 3, 5, 0);
    expect(formatBuildTimestamp(local.toISOString())).toBe("Built Jan 1, 03:05");
    expect(formatBuildTimestamp("")).toBe("Built —");
  });

  it("includes the full commit subject and exact timestamps in the tooltip", () => {
    expect(formatBuildTooltip(INFO)).toBe(
      [
        "Polish whiteboard local reflow",
        "Commit: 2027-01-01T03:00:00.000Z",
        "Built: 2027-01-01T03:05:00.000Z",
      ].join("\n")
    );
  });
});
