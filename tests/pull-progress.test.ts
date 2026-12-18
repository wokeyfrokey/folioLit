import { describe, expect, it } from "vitest";
import type { PullProgressEvent } from "@core/ports/repository-driver.port";
import { pullGitHubWorkspace, type OctokitLike } from "@drivers/repositories/github-octokit/index";

const SESSION = {
  driverId: "github-octokit",
  owner: "acct",
  repo: "game",
  branch: "main",
  connectedAtIso: "2026-12-18T00:00:00Z",
};

const DIARY = "~ start\n\tGab: Hello.\n\t=> END\n";
const NOTES = "~ start\n\tGab: Notes.\n\t=> END\n";

function b64(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64");
}

/** Minimal fake client covering exactly the pull read-path. */
function makeClient(opts?: { failRef?: boolean }): OctokitLike {
  return {
    git: {
      getRef: async () => {
        if (opts?.failRef) throw Object.assign(new Error("Not Found"), { status: 404 });
        return { data: { object: { sha: "head1234567" } } };
      },
      getCommit: async () => ({ data: { tree: { sha: "treeA" } } }),
      getTree: async () => ({
        data: {
          truncated: false,
          tree: [
            { path: "project.godot", type: "blob", sha: "blobCfg", mode: "100644" },
            {
              path: "Scripts/Dialogue/intro.dialogue",
              type: "blob",
              sha: "blobIntro",
              mode: "100644",
            },
            {
              path: "Scripts/Dialogue/notes.dialogue",
              type: "blob",
              sha: "blobNotes",
              mode: "100644",
            },
            { path: "Scripts/state.gd", type: "blob", sha: "blobGd", mode: "100644" },
          ],
        },
      }),
      getBlob: async ({ file_sha }: { file_sha: string }) => ({
        data: {
          encoding: "base64",
          content: file_sha === "blobIntro" ? b64(DIARY) : b64(NOTES),
        },
      }),
    },
  } as unknown as OctokitLike;
}

describe("pullGitHubWorkspace progress reporting", () => {
  it("emits milestones in real order with honest file counts", async () => {
    const events: PullProgressEvent[] = [];
    const pulled = await pullGitHubWorkspace(
      makeClient(),
      SESSION,
      "Scripts/Dialogue",
      (e) => events.push(e)
    );
    expect(pulled.files).toHaveLength(2);

    const steps = events.map((e) => e.step);
    expect(steps[0]).toBe("auth");
    expect(steps[1]).toBe("branch");
    expect(events[1]!.message).toContain("main @ head123");
    expect(steps[2]).toBe("tree");
    // 2 dialogue + 1 cfg + 1 gd = 4 blobs; tree message counts them honestly.
    expect(events[2]!.message).toMatch(/4 files \(2 .dialogue, 1 .gd\)/);
    expect(steps.filter((s) => s === "fetch")).toHaveLength(4); // 2 dialogue + project.godot + state.gd
    const fetches = events.filter((e) => e.step === "fetch");
    expect(fetches.map((f) => f.current)).toEqual([1, 2, 3, 4]);
    expect(fetches.every((f) => f.total !== undefined)).toBe(true);
    expect(fetches.every((f) => f.detail)).toBe(true);
    const done = events[events.length - 1]!;
    expect(done.step).toBe("done");
    expect(done.message).toMatch(/^Pulled 2 dialogue files in \d+\.\d+s$/);
    expect(events.every((e) => e.timestamp > 0)).toBe(true);
  });

  it("works unchanged when onProgress is omitted (non-breaking contract)", async () => {
    const pulled = await pullGitHubWorkspace(makeClient(), SESSION, "Scripts/Dialogue");
    expect(pulled.baseCommitSha).toBe("head1234567");
    expect(pulled.files.map((f) => f.fileName)).toEqual([
      "intro.dialogue",
      "notes.dialogue",
    ]);
  });

  it("emits an error milestone (404 wording) and still throws", async () => {
    const events: PullProgressEvent[] = [];
    await expect(
      pullGitHubWorkspace(makeClient({ failRef: true }), SESSION, "Scripts/Dialogue", (e) =>
        events.push(e)
      )
    ).rejects.toThrow();
    const last = events[events.length - 1]!;
    expect(last.step).toBe("error");
    expect(last.message).toMatch(/not found/i);
  });
});
