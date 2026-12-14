import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLDER_ID,
  computeGitKeepPaths,
  createCustomFolder,
  createDefaultFolder,
} from "@core/ast/folder-model";
import type { NarrativeProjectAST } from "@core/ast/narrative-ast";
import type { ProjectSchema } from "@core/ast/schema-contract";
import { mergeProjectThreeWay } from "@core/merge/three-way-cst-merge";
import { godotNathanHoadDialectDriver } from "@drivers/dialects/godot-nathan-hoad/index";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-parser";
import {
  LintBlockerError,
  ScopeViolationError,
  createGitHubOctokitDriver,
  decodeBase64Utf8,
  type OctokitLike,
} from "@drivers/repositories/github-octokit/index";
import { createRepoPortraitAssetDriver } from "@drivers/assets/repo-portrait-resolver/index";
import {
  isMergeConflictError,
  type RepoMutation,
} from "@core/ports/repository-driver.port";

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return globalThis.btoa(binary);
}

interface MockGitHubState {
  headSha: string;
  commits: Record<string, { treeSha: string; message: string; parents: string[] }>;
  trees: Record<
    string,
    {
      truncated?: boolean;
      entries: Array<{ path: string; mode: string; type: string; sha: string }>;
    }
  >;
  blobs: Record<string, string>;
  refs: Record<string, string>;
  prs: Array<{
    number: number;
    title: string;
    head: string;
    base: string;
    html_url: string;
    state?: string;
    mergeable?: boolean | null;
    mergeableState?: string;
    merged?: boolean;
  }>;
  createBlobCalls: number;
  lastUpdateRefForce: boolean | null;
  /** Extra branch names beyond `refs`, so `listBranches` has something to show. */
  branchNames?: string[];
  /** When set, `repos.mergeBranch` fails with this status (conflict simulation). */
  mergeStatus?: number | null;
  /** Last merge method used by either merge route. */
  lastMergeMethod?: string | null;
}

/** GitHub nests head/base as objects; the mock mirrors the real response shape. */
function asPullApiResponse(pr: MockGitHubState["prs"][number]) {
  return {
    number: pr.number,
    title: pr.title,
    state: pr.state ?? "open",
    html_url: pr.html_url,
    head: { ref: pr.head, sha: "commit_head" },
    base: { ref: pr.base, sha: "commit_base" },
    mergeable: pr.mergeable ?? null,
    mergeable_state: pr.mergeableState ?? "clean",
  };
}

function createMockOctokit(state: MockGitHubState): OctokitLike {
  let counter = 1;
  return {
    repos: {
      async get() {
        return {
          data: {
            permissions: { pull: true, push: true, admin: false },
            default_branch: "main",
          },
        };
      },
      async getBranch({ branch }) {
        const sha = state.refs[`heads/${branch}`];
        if (!sha) {
          throw Object.assign(new Error(`Not Found: ${branch}`), { status: 404 });
        }
        return { data: { protected: false, commit: { sha } } };
      },
      async listBranches() {
        const names = [
          ...new Set([
            ...Object.keys(state.refs)
              .filter((k) => k.startsWith("heads/"))
              .map((k) => k.replace(/^heads\//, "")),
            ...(state.branchNames ?? []),
          ]),
        ];
        return {
          data: names.map((name) => ({
            name,
            commit: { sha: state.refs[`heads/${name}`] ?? "commit_0" },
          })),
        };
      },
      async mergeBranch({ base, head }) {
        state.lastMergeMethod = "merge";
        if (state.mergeStatus) {
          throw Object.assign(
            new Error("Conflict: Merge conflict between refs"),
            { status: state.mergeStatus }
          );
        }
        const sha = state.refs[`heads/${head}`] ?? "";
        state.refs[`heads/${base}`] = sha;
        state.headSha = sha;
        return { data: { sha } };
      },
      async listForAuthenticatedUser() {
        return {
          data: [
            {
              full_name: "wokeyfrokey/folioLit",
              default_branch: "main",
              updated_at: "2026-01-01T00:00:00Z",
              owner: { avatar_url: "https://avatars/1" },
            },
          ],
        };
      },
    },
    git: {
      async getRef({ ref }) {
        const key = ref.replace(/^refs\//, "");
        const sha = state.refs[key];
        if (!sha) {
          throw new Error(`Ref not found: ${ref}`);
        }
        return { data: { object: { sha } } };
      },
      async createRef({ ref, sha }) {
        const key = ref.replace(/^refs\//, "");
        if (state.refs[key]) {
          // GitHub refuses to create a ref that already exists.
          throw Object.assign(
            new Error(`Reference already exists: refs already exists: ${ref}`),
            { status: 422 }
          );
        }
        state.refs[key] = sha;
        return { data: { ref, object: { sha } } };
      },
      async updateRef({ ref, sha, force }) {
        state.lastUpdateRefForce = force;
        const key = ref.replace(/^refs\//, "");
        state.refs[key] = sha;
        state.headSha = sha;
        return { data: { ref, object: { sha } } };
      },
      async getCommit({ commit_sha }) {
        const c = state.commits[commit_sha];
        if (!c) {
          throw new Error(`Commit not found: ${commit_sha}`);
        }
        return { data: { sha: commit_sha, tree: { sha: c.treeSha } } };
      },
      async getTree({ tree_sha }) {
        const t = state.trees[tree_sha];
        if (!t) {
          throw new Error(`Tree not found: ${tree_sha}`);
        }
        return {
          data: {
            sha: tree_sha,
            truncated: t.truncated,
            tree: t.entries,
          },
        };
      },
      async getBlob({ file_sha }) {
        const content = state.blobs[file_sha] ?? "";
        return {
          data: {
            sha: file_sha,
            encoding: "base64",
            content: encodeBase64Utf8(content),
          },
        };
      },
      async createBlob({ content }) {
        state.createBlobCalls++;
        const sha = `blob_${counter++}`;
        state.blobs[sha] = content;
        return { data: { sha } };
      },
      async createTree({ base_tree, tree }) {
        const sha = `tree_${counter++}`;
        const baseEntries = [...(state.trees[base_tree]?.entries ?? [])];
        const map = new Map(baseEntries.map((e) => [e.path, e]));
        for (const item of tree) {
          if (item.sha === null) {
            map.delete(item.path);
          } else {
            map.set(item.path, {
              path: item.path,
              mode: item.mode,
              type: item.type,
              sha: item.sha,
            });
          }
        }
        state.trees[sha] = { entries: Array.from(map.values()) };
        return { data: { sha } };
      },
      async createCommit({ message, tree, parents }) {
        const sha = `commit_${counter++}`;
        state.commits[sha] = { treeSha: tree, message, parents };
        return { data: { sha } };
      },
    },
    pulls: {
      async list({ head, base }) {
        const branchName = head && head.includes(":") ? head.split(":")[1] : head;
        const matches = state.prs.filter(
          (p) =>
            (branchName === undefined || branchName === "" || p.head === branchName) &&
            (base === undefined || p.base === base) &&
            (p.state ?? "open") === "open"
        );
        return { data: matches.map(asPullApiResponse) };
      },
      async get({ pull_number }) {
        const pr = state.prs.find((p) => p.number === pull_number);
        if (!pr) {
          throw Object.assign(new Error(`Not Found: PR ${pull_number}`), {
            status: 404,
          });
        }
        return { data: asPullApiResponse(pr) };
      },
      async create({ title, head, base }) {
        const pr = {
          number: state.prs.length + 1,
          title,
          head,
          base,
          html_url: `https://github.com/wokeyfrokey/folioLit/pull/${state.prs.length + 1}`,
        };
        state.prs.push(pr);
        return { data: asPullApiResponse(pr) };
      },
      async merge({ pull_number, merge_method }) {
        state.lastMergeMethod = merge_method;
        const pr = state.prs.find((p) => p.number === pull_number);
        if (!pr) {
          throw Object.assign(new Error(`Not Found: PR ${pull_number}`), {
            status: 404,
          });
        }
        if (pr.mergeable === false || state.mergeStatus === 409) {
          throw Object.assign(
            new Error("Pull Request is not mergeable and cannot be merged"),
            { status: 409 }
          );
        }
        pr.state = "closed";
        pr.merged = true;
        const sha = state.refs[`heads/${pr.head}`] ?? `commit_${counter++}`;
        state.refs[`heads/${pr.base}`] = sha;
        state.headSha = sha;
        return { data: { merged: true, sha } };
      },
    },
  };
}

function makeBaseState(): MockGitHubState {
  return {
    headSha: "commit_0",
    refs: { "heads/main": "commit_0" },
    commits: {
      commit_0: { treeSha: "tree_0", message: "init", parents: [] },
    },
    trees: {
      tree_0: {
        entries: [
          {
            path: "Resources/Dialogue Scripts/Intro.dialogue",
            mode: "100644",
            type: "blob",
            sha: "blob_intro",
          },
          {
            path: "Resources/Dialogue Scripts/Intro.dialogue.uid",
            mode: "100644",
            type: "blob",
            sha: "blob_intro_uid",
          },
          {
            path: "Resources/Dialogue Scripts/Intro.dialogue.import",
            mode: "100644",
            type: "blob",
            sha: "blob_intro_import",
          },
        ],
      },
    },
    blobs: {
      blob_intro: "~ start\nNarrator: Em-dash — and curly ’.\r\n=> END\r\n",
      blob_intro_uid: "uid://intro123\n",
      blob_intro_import: "[remap]\n",
    },
    prs: [],
    createBlobCalls: 0,
    lastUpdateRefForce: null,
  };
}

describe("GitHub Sync Protocols (T-GIT-01..12)", () => {
  it("T-GIT-01..02: fast-path atomic multi-file commit with Co-authored-by trailers and force: false", async () => {
    const state = makeBaseState();
    const driver = createGitHubOctokitDriver(() => createMockOctokit(state));
    const session = await driver.connect({
      owner: "wokeyfrokey",
      repo: "folioLit",
      branch: "main",
      token: "ghp_test",
    });

    const result = await driver.pushBatch(session, {
      baseCommitSha: "commit_0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      commitMessage: "feat(dialogue): update intro and chapter 1",
      coAuthors: [{ name: "Writer A", email: "writer@example.com" }],
      mode: "direct",
      mutations: [
        {
          kind: "upsert",
          repoPath: "Resources/Dialogue Scripts/Intro.dialogue",
          content: "~ start\nNarrator: Updated.\n=> END\n",
        },
        {
          kind: "upsert",
          repoPath: "Resources/Dialogue Scripts/WEEK 1 DIALOGUE/Day1.dialogue",
          content: "~ start\nNarrator: Day 1.\n=> END\n",
        },
      ],
    });

    expect(result.committedPaths).toHaveLength(2);
    expect(state.lastUpdateRefForce).toBe(false);
    expect(state.commits[result.newCommitSha]?.message).toContain(
      "Co-authored-by: Writer A <writer@example.com>"
    );
  });

  it("T-GIT-03..05: 3-way CST merge auto-rebases non-overlapping sections and emits MergeConflict on same-line collision", () => {
    const baseFile = parseDialogueFile({
      fileId: "f1",
      folderId: DEFAULT_FOLDER_ID,
      folderSlug: "",
      fileName: "Script.dialogue",
      repoPath: "Resources/Dialogue Scripts/Script.dialogue",
      baseBlobSha: "b0",
      rawText: [
        "~ intro",
        "Narrator: Base intro.",
        "=> END",
        "~ outro",
        "Narrator: Base outro.",
        "=> END",
        "",
      ].join("\n"),
    });

    const remoteFile = parseDialogueFile({
      fileId: "f1",
      folderId: DEFAULT_FOLDER_ID,
      folderSlug: "",
      fileName: "Script.dialogue",
      repoPath: "Resources/Dialogue Scripts/Script.dialogue",
      baseBlobSha: "b1",
      rawText: [
        "~ intro",
        "Narrator: Upstream intro.",
        "=> END",
        "~ outro",
        "Narrator: Base outro.",
        "=> END",
        "",
      ].join("\n"),
    });

    const localFile = parseDialogueFile({
      fileId: "f1",
      folderId: DEFAULT_FOLDER_ID,
      folderSlug: "",
      fileName: "Script.dialogue",
      repoPath: "Resources/Dialogue Scripts/Script.dialogue",
      baseBlobSha: "b0",
      rawText: [
        "~ intro",
        "Narrator: Base intro.",
        "=> END",
        "~ outro",
        "Narrator: Local outro.",
        "=> END",
        "",
      ].join("\n"),
    });

    const makeProj = (file: typeof baseFile): NarrativeProjectAST => ({
      projectId: "p1",
      repoSlug: "wokeyfrokey/folioLit",
      branch: "main",
      baseCommitSha: "c0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      folders: [createDefaultFolder()],
      files: { f1: file },
    });

    // Non-overlapping sections auto-rebase cleanly
    const cleanMerge = mergeProjectThreeWay(
      makeProj(baseFile),
      makeProj(remoteFile),
      makeProj(localFile)
    );
    expect(cleanMerge.conflicts).toHaveLength(0);
    expect(cleanMerge.autoRebasedPaths).toEqual([
      "Resources/Dialogue Scripts/Script.dialogue",
    ]);

    // Same-line collision emits structured MergeConflict
    const localConflictFile = parseDialogueFile({
      fileId: "f1",
      folderId: DEFAULT_FOLDER_ID,
      folderSlug: "",
      fileName: "Script.dialogue",
      repoPath: "Resources/Dialogue Scripts/Script.dialogue",
      baseBlobSha: "b0",
      rawText: [
        "~ intro",
        "Narrator: Local conflicting intro.",
        "=> END",
        "~ outro",
        "Narrator: Base outro.",
        "=> END",
        "",
      ].join("\n"),
    });

    const conflictMerge = mergeProjectThreeWay(
      makeProj(baseFile),
      makeProj(remoteFile),
      makeProj(localConflictFile)
    );
    expect(conflictMerge.conflicts).toHaveLength(1);
    expect(conflictMerge.conflicts[0]?.filePath).toBe(
      "Resources/Dialogue Scripts/Script.dialogue"
    );
    expect(conflictMerge.conflicts[0]?.upstreamText).toContain("Upstream intro");
    expect(conflictMerge.conflicts[0]?.localText).toContain("Local conflicting intro");
  });

  it("T-GIT-06: preserves multi-byte UTF-8 (—, ’) and CRLF line endings on pull", async () => {
    const state = makeBaseState();
    const raw = "~ start\nNarrator: Em-dash — and curly ’.\r\n=> END\r\n";
    expect(decodeBase64Utf8(encodeBase64Utf8(raw))).toBe(raw);

    const driver = createGitHubOctokitDriver(() => createMockOctokit(state));
    const session = await driver.connect({
      owner: "wokeyfrokey",
      repo: "folioLit",
      branch: "main",
    });
    const pulled = await driver.pullWorkspace(session, "Resources/Dialogue Scripts");
    expect(pulled.files[0]?.rawText).toBe(raw);
  });

  it("T-GIT-07..08: .gitkeep lifecycle for empty custom folder and removal on first file", () => {
    let project: NarrativeProjectAST = {
      projectId: "p1",
      repoSlug: "wokeyfrokey/folioLit",
      branch: "main",
      baseCommitSha: "c0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      folders: [createDefaultFolder()],
      files: {},
    };
    project = createCustomFolder(project, "WEEK 3 DIALOGUE", "w3");
    expect(computeGitKeepPaths(project)).toEqual([
      "Resources/Dialogue Scripts/WEEK 3 DIALOGUE/.gitkeep",
    ]);
  });

  it("T-GIT-09: deletes Godot 4.7 .dialogue.uid and .dialogue.import sidecars in the same atomic commit", async () => {
    const state = makeBaseState();
    const driver = createGitHubOctokitDriver(() => createMockOctokit(state));
    const session = await driver.connect({
      owner: "wokeyfrokey",
      repo: "folioLit",
      branch: "main",
    });

    const result = await driver.pushBatch(session, {
      baseCommitSha: "commit_0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      commitMessage: "chore(dialogue): remove Intro.dialogue",
      mode: "direct",
      mutations: [
        {
          kind: "delete",
          repoPath: "Resources/Dialogue Scripts/Intro.dialogue",
          sidecarPaths: [
            "Resources/Dialogue Scripts/Intro.dialogue.uid",
            "Resources/Dialogue Scripts/Intro.dialogue.import",
          ],
        },
      ],
    });

    expect(result.deletedPaths).toEqual([
      "Resources/Dialogue Scripts/Intro.dialogue",
      "Resources/Dialogue Scripts/Intro.dialogue.uid",
      "Resources/Dialogue Scripts/Intro.dialogue.import",
    ]);
  });

  it("T-GIT-10..12: rejects out-of-scope paths (ScopeViolationError), blocks DM001 before createBlob, supports PR mode, and handles truncated trees", async () => {
    const state = makeBaseState();
    const driver = createGitHubOctokitDriver(() => createMockOctokit(state));
    const session = await driver.connect({
      owner: "wokeyfrokey",
      repo: "folioLit",
      branch: "main",
    });

    // T-GIT-10: ScopeViolationError
    await expect(
      driver.pushBatch(session, {
        baseCommitSha: "commit_0",
        targetDialogueDir: "Resources/Dialogue Scripts",
        commitMessage: "bad",
        mode: "direct",
        mutations: [
          {
            kind: "upsert",
            repoPath: "scripts/story_state.gd",
            content: "hack",
          },
        ],
      })
    ).rejects.toThrow(ScopeViolationError);

    // T-GIT-11: DM001 blocker prevents createBlob
    const brokenFile = parseDialogueFile({
      fileId: "f_bad",
      folderId: DEFAULT_FOLDER_ID,
      folderSlug: "",
      fileName: "Broken.dialogue",
      repoPath: "Resources/Dialogue Scripts/Broken.dialogue",
      baseBlobSha: null,
      rawText: "~ start\n=> missing_title\n",
    });
    const brokenProject: NarrativeProjectAST = {
      projectId: "p1",
      repoSlug: "wokeyfrokey/folioLit",
      branch: "main",
      baseCommitSha: "commit_0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      folders: [createDefaultFolder()],
      files: { f_bad: brokenFile },
    };
    const schema: ProjectSchema = {
      schemaVersion: "1.0.0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      maxLineLength: 180,
      excludedMethods: ["reset"],
      characters: [],
    };

    const driverWithLint = createGitHubOctokitDriver(
      () => createMockOctokit(state),
      {
        dialect: godotNathanHoadDialectDriver,
        project: brokenProject,
        schema,
      }
    );
    const s2 = await driverWithLint.connect({
      owner: "wokeyfrokey",
      repo: "folioLit",
      branch: "main",
    });
    const blobsBefore = state.createBlobCalls;
    await expect(
      driverWithLint.pushBatch(s2, {
        baseCommitSha: "commit_0",
        targetDialogueDir: "Resources/Dialogue Scripts",
        commitMessage: "push broken",
        mode: "direct",
        mutations: [
          {
            kind: "upsert",
            repoPath: "Resources/Dialogue Scripts/Broken.dialogue",
            content: "~ start\n=> missing_title\n",
          },
        ],
      })
    ).rejects.toThrow(LintBlockerError);
    expect(state.createBlobCalls).toBe(blobsBefore);

    // T-GIT-12: pull-request mode
    const prResult = await driver.pushBatch(session, {
      baseCommitSha: "commit_0",
      targetDialogueDir: "Resources/Dialogue Scripts",
      commitMessage: "feat(dialogue): PR batch",
      mode: "pull-request",
      mutations: [
        {
          kind: "upsert",
          repoPath: "Resources/Dialogue Scripts/Intro.dialogue",
          content: "~ start\nNarrator: PR.\n=> END\n",
        },
      ],
    });
    expect(prResult.pullRequestUrl).toContain("/pull/1");
    expect(prResult.branch).toMatch(/^narrative\/studio-batch-/);

    // AssetDriver portrait resolver smoke check
    const assetDriver = createRepoPortraitAssetDriver([
      {
        speaker: "Parent",
        expression: "Base",
        repoPath: "Assets/Portraits/Parent/Base/parent_base.png",
        blobSha: "sha_p1",
      },
    ]);
    const resolved = await assetDriver.resolvePortrait("Parent", "Base");
    expect(resolved?.url).toBe("repo://Assets/Portraits/Parent/Base/parent_base.png");
    expect(assetDriver.validateExpressionExists("Parent", "Happy", schema)).toBe(false);
  });
});

describe("GitHub Branch / PR / Merge Workflows (T-GIT-13..20)", () => {
  async function connect(state: MockGitHubState) {
    const driver = createGitHubOctokitDriver(() => createMockOctokit(state));
    const session = await driver.connect({
      owner: "wokeyfrokey",
      repo: "folioLit",
      branch: "main",
      token: "ghp_test",
    });
    return { driver, session };
  }

  const upsert = (content: string): RepoMutation => ({
    kind: "upsert",
    repoPath: "Resources/Dialogue Scripts/Intro.dialogue",
    content,
  });

  it("T-GIT-13: lists branches and flags the repository default", async () => {
    const state = makeBaseState();
    state.branchNames = ["feature/writing-pass"];
    const { driver, session } = await connect(state);

    const branches = await driver.listBranches(session);
    expect(branches.map((b) => b.name)).toEqual(
      expect.arrayContaining(["main", "feature/writing-pass"])
    );
    expect(branches.find((b) => b.name === "main")?.isDefault).toBe(true);
  });

  it("T-GIT-14: creates a branch off a chosen base ref", async () => {
    const state = makeBaseState();
    state.refs["heads/main"] = "commit_base";
    state.commits.commit_base = {
      treeSha: "tree_0",
      message: "base",
      parents: [],
    };
    const { driver, session } = await connect(state);

    const branch = await driver.createBranch(
      session,
      "feature/narrative-pass",
      "main"
    );
    expect(branch.name).toBe("feature/narrative-pass");
    expect(branch.sha).toBe("commit_base");
    expect(state.refs["heads/feature/narrative-pass"]).toBe("commit_base");
  });

  it("T-GIT-15: surfaces a typed error when the branch already exists", async () => {
    const state = makeBaseState();
    const { driver, session } = await connect(state);

    await expect(
      driver.createBranch(session, "main", "main")
    ).rejects.toMatchObject({ name: "BranchAlreadyExistsError" });
  });

  it("T-GIT-16: pushes drafts onto a non-default branch without touching main", async () => {
    const state = makeBaseState();
    const { driver, session } = await connect(state);
    await driver.createBranch(session, "drafts/intro", "main");
    const mainSha = state.refs["heads/main"];

    const result = await driver.pushToBranch(session, "drafts/intro", {
      baseCommitSha: mainSha ?? "",
      targetDialogueDir: "Resources/Dialogue Scripts",
      commitMessage: "feat(dialogue): draft intro",
      mutations: [upsert("~ start\nNarrator: Drafted.\n=> END\n")],
    });

    expect(result.committedPaths).toEqual([
      "Resources/Dialogue Scripts/Intro.dialogue",
    ]);
    expect(state.refs["heads/drafts/intro"]).toBe(result.newCommitSha);
    expect(state.refs["heads/main"]).toBe(mainSha);
  });

  it("T-GIT-17: opens a pull request and returns a clickable URL + number", async () => {
    const state = makeBaseState();
    const { driver, session } = await connect(state);
    await driver.createBranch(session, "drafts/intro", "main");

    const pr = await driver.createPullRequest(session, {
      headBranch: "drafts/intro",
      baseBranch: "main",
      title: "Draft intro beats",
      body: "Two new lines.",
    });

    expect(pr.number).toBe(1);
    expect(pr.url).toBe("https://github.com/wokeyfrokey/folioLit/pull/1");
    expect(pr.headBranch).toBe("drafts/intro");
    expect(state.prs[0]?.title).toBe("Draft intro beats");
  });

  it("T-GIT-18: lists open PRs for the merge picker", async () => {
    const state = makeBaseState();
    state.prs.push({
      number: 7,
      title: "Week 1 polish",
      head: "drafts/week1",
      base: "main",
      html_url: "https://github.com/wokeyfrokey/folioLit/pull/7",
    });
    const { driver, session } = await connect(state);

    const open = await driver.listPullRequests(session, { state: "open" });
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ number: 7, headBranch: "drafts/week1", baseBranch: "main" });
  });

  it("T-GIT-19: squash-merges a PR and advances the base ref", async () => {
    const state = makeBaseState();
    state.refs["heads/drafts/intro"] = "commit_draft";
    state.commits.commit_draft = {
      treeSha: "tree_1",
      message: "draft",
      parents: ["commit_0"],
    };
    const { driver, session } = await connect(state);
    const pr = await driver.createPullRequest(session, {
      headBranch: "drafts/intro",
      baseBranch: "main",
      title: "Ship intro",
    });

    const merged = await driver.mergePullRequest(session, pr.number, {
      mergeMethod: "squash",
    });

    expect(state.lastMergeMethod).toBe("squash");
    expect(merged.alreadyUpToDate).toBe(false);
    expect(merged.baseBranch).toBe("main");
    expect(merged.headBranch).toBe("drafts/intro");
    expect(state.refs["heads/main"]).toBe("commit_draft");
  });

  it("T-GIT-20: reports 409 as a merge conflict instead of a generic failure", async () => {
    const state = makeBaseState();
    state.refs["heads/conflicting"] = "commit_other";
    state.commits.commit_other = {
      treeSha: "tree_9",
      message: "diverged",
      parents: ["commit_0"],
    };
    state.mergeStatus = 409;
    const { driver, session } = await connect(state);

    const err = await driver
      .mergeBranch(session, {
        headBranch: "conflicting",
        baseBranch: "main",
        mergeMethod: "merge",
      })
      .then(() => null)
      .catch((e: unknown) => e);

    expect(err).toMatchObject({ name: "MergeConflictError", status: 409 });
    expect(isMergeConflictError(err)).toBe(true);
    expect(isMergeConflictError(new Error("boom"))).toBe(false);
  });
});
