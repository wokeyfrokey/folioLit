import { describe, expect, it } from "vitest";
import {
  detectDialogueCandidateDirs,
  listGitHubCandidateFolders,
  pullGitHubWorkspace,
  resolveDialogueDir,
  type OctokitLike,
} from "@drivers/repositories/github-octokit";

const SESSION = {
  driverId: "github-octokit",
  owner: "team",
  repo: "rpg",
  branch: "main",
  connectedAtIso: "2026-12-28T00:00:00Z",
};

function b64(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64");
}

function makeMockClient(paths: readonly string[]): OctokitLike {
  const blobs = paths.map((path, idx) => ({
    path,
    type: "blob" as const,
    sha: `sha_${idx}`,
    mode: "100644",
  }));
  return {
    git: {
      getRef: async () => ({ data: { object: { sha: "commit_abc1234" } } }),
      getCommit: async () => ({ data: { tree: { sha: "tree_root" } } }),
      getTree: async () => ({
        data: {
          truncated: false,
          tree: blobs,
        },
      }),
      getBlob: async ({ file_sha }: { file_sha: string }) => {
        const hit = blobs.find((b) => b.sha === file_sha);
        const content = hit?.path.endsWith(".dialogue")
          ? "~ start\n\tNarrator: Loaded.\n\t=> END\n"
          : "";
        return { data: { encoding: "base64", content: b64(content) } };
      },
    },
  } as unknown as OctokitLike;
}

describe("Smart repository-agnostic dialogue folder discovery", () => {
  it("auto-detects src/data/dialogue even when requestedDir is stale 'Resources/Dialogue Scripts'", () => {
    const repoPaths = [
      "project.godot",
      "addons/dialogue_manager/example_balloon/example.dialogue",
      "src/autoload/story_state.gd",
      "src/data/dialogue/intro.dialogue",
      "src/data/dialogue/chapter_1/town.dialogue",
      "src/data/dialogue/chapter_2/forest.dialogue",
      "tests/fixtures/smoke.dialogue",
    ];

    const candidates = detectDialogueCandidateDirs(repoPaths);
    expect(candidates[0]).toBe("src/data/dialogue");
    expect(candidates).not.toContain("addons/dialogue_manager/example_balloon");

    const resolved = resolveDialogueDir(repoPaths, "Resources/Dialogue Scripts");
    expect(resolved.resolvedDir).toBe("src/data/dialogue");
    expect(resolved.autoDetected).toBe(true);
  });

  it("infers common parent root src/data/dialogue when all .dialogue files live inside nested subfolders", () => {
    const repoPaths = [
      "src/data/dialogue/act1/opening.dialogue",
      "src/data/dialogue/act2/climax.dialogue",
    ];

    const candidates = detectDialogueCandidateDirs(repoPaths);
    expect(candidates[0]).toBe("src/data/dialogue");

    const resolved = resolveDialogueDir(repoPaths, "");
    expect(resolved.resolvedDir).toBe("src/data/dialogue");
    expect(resolved.autoDetected).toBe(true);
  });

  it("prefers the dialogue-named parent when all scripts are in one subfolder beneath it", () => {
    const repoPaths = [
      "src/data/dialogue/week1/day1.dialogue",
      "src/data/dialogue/week1/day2.dialogue",
    ];

    const resolved = resolveDialogueDir(repoPaths, "");
    expect(resolved.resolvedDir).toBe("src/data/dialogue");
  });

  it("matches requested directories case-insensitively and adopts exact repo casing", () => {
    const repoPaths = [
      "Src/Data/Dialogue/Intro.dialogue",
      "Src/Data/Dialogue/Outro.dialogue",
    ];

    const resolved = resolveDialogueDir(repoPaths, "src/data/dialogue");
    expect(resolved.resolvedDir).toBe("Src/Data/Dialogue");
    expect(resolved.autoDetected).toBe(true);
  });

  it("supports repositories with .dialogue scripts at the repository root", async () => {
    const repoPaths = [
      "project.godot",
      "intro.dialogue",
      "ending.dialogue",
    ];
    const pulled = await pullGitHubWorkspace(
      makeMockClient(repoPaths),
      SESSION,
      "Resources/Dialogue Scripts"
    );
    expect(pulled.targetDialogueDir).toBe("");
    expect(pulled.files.map((f) => f.repoPath).sort()).toEqual([
      "ending.dialogue",
      "intro.dialogue",
    ]);
  });

  it("pullGitHubWorkspace auto-recovers from stale 'Resources/Dialogue Scripts' and loads src/data/dialogue", async () => {
    const repoPaths = [
      "project.godot",
      "addons/dialogue_manager/example_balloon/example.dialogue",
      "src/data/dialogue/intro.dialogue",
      "src/data/dialogue/act1/scene1.dialogue",
      "src/scripts/game_state.gd",
    ];
    const client = makeMockClient(repoPaths);

    const candidates = await listGitHubCandidateFolders(client, SESSION);
    expect(candidates[0]).toBe("src/data/dialogue");

    const progressMessages: string[] = [];
    const pulled = await pullGitHubWorkspace(
      client,
      SESSION,
      "Resources/Dialogue Scripts",
      (ev) => progressMessages.push(ev.message)
    );

    expect(pulled.targetDialogueDir).toBe("src/data/dialogue");
    expect(pulled.files).toHaveLength(2);
    expect(pulled.files.map((f) => f.repoPath).sort()).toEqual([
      "src/data/dialogue/act1/scene1.dialogue",
      "src/data/dialogue/intro.dialogue",
    ]);
    expect(pulled.folders.map((f) => f.slug)).toContain("act1");
    expect(
      progressMessages.some((m) => m.includes("auto-detected “src/data/dialogue”"))
    ).toBe(true);
  });

  it("returns 0 files cleanly only when the repository truly has no .dialogue files anywhere", async () => {
    const repoPaths = ["README.md", "src/main.gd"];
    const pulled = await pullGitHubWorkspace(
      makeMockClient(repoPaths),
      SESSION,
      ""
    );
    expect(pulled.files).toHaveLength(0);
  });
});
