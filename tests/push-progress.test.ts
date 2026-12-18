import { describe, expect, it } from "vitest";
import type { PushProgressEvent } from "@core/ports/repository-driver.port";
import {
  pushGitHubBatch,
  type OctokitLike,
} from "@drivers/repositories/github-octokit/index";

const SESSION = {
  driverId: "github-octokit",
  owner: "acct",
  repo: "game",
  branch: "main",
  connectedAtIso: "2026-12-18T00:00:00Z",
};

const REQUEST = {
  baseCommitSha: "abcdef1234567890",
  targetDialogueDir: "Scripts/Dialogue",
  commitMessage: "feat(dialogue): update scripts",
  mode: "direct" as const,
  mutations: [
    {
      kind: "upsert" as const,
      repoPath: "Scripts/Dialogue/Intro.dialogue",
      content: "~ start\n\tGab: Hello.\n\t=> END\n",
    },
    {
      kind: "delete" as const,
      repoPath: "Scripts/Dialogue/Old.dialogue",
      sidecarPaths: ["Scripts/Dialogue/Old.dialogue.uid"],
    },
  ],
};

/** Minimal fake client covering exactly the push write-path. */
function makeClient(opts?: { failUpdateRef?: boolean }): OctokitLike {
  return {
    git: {
      getCommit: async () => ({ data: { tree: { sha: "treeBase" } } }),
      createBlob: async () => ({ data: { sha: "blobNew" } }),
      createTree: async () => ({ data: { sha: "treeNew" } }),
      createCommit: async () => ({ data: { sha: "commitNew7890" } }),
      updateRef: async () => {
        if (opts?.failUpdateRef) throw new Error("ref stuck");
        return { data: { object: { sha: "commitNew7890" } } };
      },
      getRef: async () => ({ data: { object: { sha: "prHead" } } }),
      createRef: async () => ({ data: { ref: "refs/heads/x" } }),
    },
    pulls: {
      list: async () => ({ data: [] }),
      create: async () => ({
        data: { html_url: "https://github.com/acct/game/pull/7", number: 7 },
      }),
    },
  } as unknown as OctokitLike;
}

function record(): { events: PushProgressEvent[]; onProgress: (e: PushProgressEvent) => void } {
  const events: PushProgressEvent[] = [];
  return {
    events,
    onProgress: (e) => {
      events.push(e);
    },
  };
}

describe("pushGitHubBatch progress reporting", () => {
  it("emits the real write milestones in order for a direct push", async () => {
    const { events, onProgress } = record();
    await pushGitHubBatch(makeClient(), SESSION, REQUEST, { onProgress });

    expect(events.map((e) => e.step)).toEqual([
      "scope",
      "base",
      "blob",
      "blob",
      "tree",
      "commit",
      "ref",
      "done",
    ]);
    expect(events[0]!.message).toContain("2 changes");
    expect(events[1]!.message).toContain("abcdef1");
  });

  it("tracks per-file progress with determinate current/total and leaf details", async () => {
    const { events, onProgress } = record();
    await pushGitHubBatch(makeClient(), SESSION, REQUEST, { onProgress });

    const blobs = events.filter((e) => e.step === "blob");
    expect(blobs[0]).toMatchObject({
      current: 1,
      total: 2,
      detail: "Scripts/Dialogue/Intro.dialogue",
    });
    expect(blobs[0]!.message).toBe("Uploaded Intro.dialogue");
    // Deletes announce their sidecar cleanup too.
    expect(blobs[1]!.message).toBe("Removed Old.dialogue (+1 sidecar)");
    expect(blobs[1]).toMatchObject({ current: 2, total: 2 });
  });

  it("emits pr + done in pull-request mode with the PR url as detail", async () => {
    const { events, onProgress } = record();
    await pushGitHubBatch(
      makeClient(),
      SESSION,
      { ...REQUEST, mode: "pull-request" },
      { onProgress, dateProvider: () => new Date("2026-12-18T00:00:00Z") }
    );

    const pr = events.find((e) => e.step === "pr");
    expect(pr?.message).toContain("https://github.com/acct/game/pull/7");
    expect(pr?.detail).toBe("https://github.com/acct/game/pull/7");
    expect(events[events.length - 1]?.step).toBe("done");
  });

  it("a throwing listener never breaks the push", async () => {
    const result = await pushGitHubBatch(makeClient(), SESSION, REQUEST, {
      onProgress: () => {
        throw new Error("listener exploded");
      },
    });
    expect(result.newCommitSha).toBe("commitNew7890");
  });

  it("stops emitting before done when the ref update fails", async () => {
    const { events, onProgress } = record();
    await expect(
      pushGitHubBatch(makeClient({ failUpdateRef: true }), SESSION, REQUEST, {
        onProgress,
      })
    ).rejects.toThrow("ref stuck");
    expect(events.map((e) => e.step)).not.toContain("done");
    expect(events.map((e) => e.step)).toContain("commit");
  });

  it("works with no listener at all (onProgress optional)", async () => {
    const result = await pushGitHubBatch(makeClient(), SESSION, REQUEST);
    expect(result.committedPaths).toEqual([
      "Scripts/Dialogue/Intro.dialogue",
    ]);
    expect(result.deletedPaths).toEqual([
      "Scripts/Dialogue/Old.dialogue",
      "Scripts/Dialogue/Old.dialogue.uid",
    ]);
  });
});
