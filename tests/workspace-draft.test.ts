/**
 * WD — local workspace-draft model (`src/core/workspace-draft.ts`):
 * scope keys, safe validation, dirty comparison, snapshot isolation, and the
 * atomic revert-to-HEAD invariants behind Discard All Changes.
 */
import { describe, expect, it } from "vitest";
import type { NarrativeProjectAST, ScriptFileAST } from "@core/ast/narrative-ast";
import type { FolioMapDocument } from "@core/foliomap";
import { serializeFolioMap } from "@core/foliomap";
import { parseCharacterRegistry } from "@core/characters";
import { parseLineTags } from "@core/line-tags";
import { parseThoughtFormulas } from "@core/thought-formulas";
import {
  LOCAL_SANDBOX_SCOPE_KEY,
  WORKSPACE_DRAFT_VERSION,
  buildDraftScopeKey,
  hasDraftChanges,
  projectFromSnapshot,
  revertWorkspaceToBaseline,
  snapshotWorkspace,
  validateWorkspaceDraft,
  type WorkspaceDraftRecord,
} from "@core/workspace-draft";
import type { DialectDriver } from "@core/ports/dialect-driver.port";

// -- fixtures -----------------------------------------------------------------

function makeFile(
  id: string,
  extra: Record<string, unknown> = {}
): ScriptFileAST {
  return {
    fileId: id,
    folderId: "root",
    fileName: `${id}.dialogue`,
    repoPath: `Dialogue/${id}.dialogue`,
    baseBlobSha: `blob-${id}`,
    sections: [],
    ...extra,
  } as unknown as ScriptFileAST;
}

const CAST_BASELINE = JSON.stringify({ version: 1, characters: [] });
const TAGS_BASELINE = JSON.stringify({ version: 1, types: [], categories: [] });
const FORMULA_BASELINE = JSON.stringify({
  schema_version: 1,
  canonical_categories: [],
  thoughts: [],
  questions: [],
});
const MAP_CLEAN: FolioMapDocument = {
  version: 1,
  title: "Story",
  nodes: [],
  edges: [],
};
const MAP_BASELINE = serializeFolioMap(MAP_CLEAN);

function makeProject(
  overrides: Record<string, unknown> = {}
): NarrativeProjectAST {
  return {
    projectId: "p1",
    repoSlug: "acme/story",
    branch: "main",
    baseCommitSha: "abc123def4567890",
    targetDialogueDir: "Dialogue",
    folders: [
      {
        id: "root",
        name: "Dialogue",
        slug: "",
        isDefault: true,
        isImmutable: true,
        order: 0,
      },
    ],
    files: {
      edited: makeFile("edited", {
        baselineText: "HEAD TEXT",
        sections: [{ title: "live edit" }],
      }),
      fresh: makeFile("fresh", { sections: [{ title: "brand new" }] }),
      removed: makeFile("removed", {
        baselineText: "KEEP ME",
        pendingDelete: true,
      }),
    },
    folioMaps: {
      "story.foliomap": { ...MAP_CLEAN, title: "Story (edited)" },
      "draft.foliomap": MAP_CLEAN,
    },
    folioMapsBaseline: { "story.foliomap": MAP_BASELINE },
    characterRegistry: { version: 1, characters: [{ name: "Gab" }] },
    characterRegistryBaseline: CAST_BASELINE,
    lineTagsBaseline: TAGS_BASELINE,
    thoughtFormulasBaseline: FORMULA_BASELINE,
    thoughtFormulasParseError: "boom",
    ...overrides,
  } as unknown as NarrativeProjectAST;
}

/** Deterministic fake: re-parsing always records the exact text it received. */
const fakeDialect = {
  parseFile: (input: {
    fileId: string;
    folderId: string;
    folderSlug: string;
    fileName: string;
    repoPath: string;
    baseBlobSha?: string;
    rawText: string;
  }) => ({
    fileId: input.fileId,
    folderId: input.folderId,
    fileName: input.fileName,
    repoPath: input.repoPath,
    baseBlobSha: input.baseBlobSha,
    sections: [{ title: `re-parsed:${input.rawText}` }],
  }),
} as unknown as DialectDriver;

function makeDraft(project: NarrativeProjectAST): WorkspaceDraftRecord {
  return {
    version: WORKSPACE_DRAFT_VERSION,
    scopeKey: buildDraftScopeKey(project.repoSlug, project.branch),
    repoSlug: project.repoSlug,
    branch: project.branch,
    baseCommitSha: project.baseCommitSha,
    savedAt: 1_700_000_000_000,
    baseline: snapshotWorkspace(revertWorkspaceToBaseline(project, fakeDialect)),
    working: snapshotWorkspace(project),
  };
}

// -- tests --------------------------------------------------------------------

describe("workspace drafts", () => {
  it("WD-01: scope keys isolate per repo::branch and fall back to sandbox", () => {
    expect(buildDraftScopeKey("acme/story", "main")).toBe(
      "repo:acme/story::main"
    );
    expect(buildDraftScopeKey("acme/story", "week-2")).toBe(
      "repo:acme/story::week-2"
    );
    expect(buildDraftScopeKey("acme/story", null)).toBe(LOCAL_SANDBOX_SCOPE_KEY);
    expect(buildDraftScopeKey(null, "main")).toBe(LOCAL_SANDBOX_SCOPE_KEY);
    expect(buildDraftScopeKey()).toBe(LOCAL_SANDBOX_SCOPE_KEY);
  });

  it("WD-02: validateWorkspaceDraft accepts round-trips, rejects corruption", () => {
    const draft = makeDraft(makeProject());
    const roundTripped = JSON.parse(JSON.stringify(draft));
    expect(validateWorkspaceDraft(roundTripped)).not.toBeNull();
    expect(validateWorkspaceDraft(roundTripped)!.scopeKey).toBe(
      draft.scopeKey
    );
    expect(validateWorkspaceDraft(null)).toBeNull();
    expect(validateWorkspaceDraft({})).toBeNull();
    expect(validateWorkspaceDraft({ ...draft, version: 2 })).toBeNull();
    expect(validateWorkspaceDraft({ ...draft, savedAt: "yesterday" })).toBeNull();
    expect(
      validateWorkspaceDraft({ ...draft, working: { ...draft.working, files: [] } })
    ).toBeNull();
    expect(
      validateWorkspaceDraft({
        ...draft,
        working: {
          ...draft.working,
          files: { broken: { fileId: 42 } },
        },
      })
    ).toBeNull();
    expect(validateWorkspaceDraft("<script>alert(1)</script>")).toBeNull();
  });

  it("WD-03: hasDraftChanges ignores savedAt/key order, sees real divergence", () => {
    const project = makeProject();
    const draft = makeDraft(project);
    expect(hasDraftChanges(draft)).toBe(true);

    const clean = makeProject({
      files: {
        only: makeFile("only", {
          baselineText: "SAME",
          sections: [{ title: "re-parsed:SAME" }],
        }),
      },
      folioMaps: { "story.foliomap": MAP_CLEAN },
      characterRegistry: parseCharacterRegistry(CAST_BASELINE),
      thoughtFormulas: parseThoughtFormulas(FORMULA_BASELINE),
      lineTags: parseLineTags(TAGS_BASELINE),
      thoughtFormulasParseError: undefined,
    });
    const cleanDraft = makeDraft(clean);
    expect(hasDraftChanges(cleanDraft)).toBe(false);
    // savedAt is display metadata — never dirt.
    expect(
      hasDraftChanges({ ...cleanDraft, savedAt: Date.now() })
    ).toBe(false);
    // One mutated beat flips it back.
    const mutated = JSON.parse(JSON.stringify(cleanDraft)) as WorkspaceDraftRecord;
    mutated.working.files.only!.fileName = "drift.dialogue";
    expect(hasDraftChanges(mutated)).toBe(true);
  });

  it("WD-04: revertWorkspaceToBaseline restores HEAD state atomically", () => {
    const project = makeProject();
    const reverted = revertWorkspaceToBaseline(project, fakeDialect);

    // Edited script re-parses from baselineText; the sync pointer survives.
    const edited = reverted.files["edited"]!;
    expect(edited).toBeDefined();
    expect(
      (edited.sections[0] as unknown as { title: string }).title
    ).toBe("re-parsed:HEAD TEXT");
    expect(edited.baselineText).toBe("HEAD TEXT");
    expect(edited.pendingDelete).toBe(false);

    // Never-published script is discarded outright.
    expect(reverted.files["fresh"]).toBeUndefined();

    // Soft-deleted tracked script comes back un-deleted.
    const removed = reverted.files["removed"]!;
    expect(removed).toBeDefined();
    expect(removed.pendingDelete).toBe(false);
    expect(
      (removed.sections[0] as unknown as { title: string }).title
    ).toBe("re-parsed:KEEP ME");

    // Maps: baseline maps restored, unpreserved drafts dropped.
    expect(Object.keys(reverted.folioMaps ?? {})).toEqual(["story.foliomap"]);
    expect(reverted.folioMaps?.["story.foliomap"]).toEqual(
      JSON.parse(MAP_BASELINE)
    );

    // Sidecars re-parsed from their verbatim baselines; never-published cleared.
    expect(reverted.characterRegistry).toEqual(
      parseCharacterRegistry(CAST_BASELINE)
    );
    expect(reverted.lineTags).toEqual(parseLineTags(TAGS_BASELINE));
    expect(reverted.thoughtFormulas).toEqual(
      parseThoughtFormulas(FORMULA_BASELINE)
    );
    expect(reverted.thoughtFormulasParseError).toBeUndefined();

    // Identity fields (branch/HEAD pointers) are untouched by a revert.
    expect(reverted.branch).toBe("main");
    expect(reverted.baseCommitSha).toBe("abc123def4567890");
  });

  it("WD-05: snapshots are detached from later live mutations", () => {
    const project = makeProject();
    const snapshot = snapshotWorkspace(project);
    project.files["edited"]!.baselineText = "mutated later";
    expect(snapshot.files["edited"]!.baselineText).toBe("HEAD TEXT");
    expect(JSON.stringify(snapshot)).not.toContain("mutated later");
  });

  it("WD-06: projectFromSnapshot migrates legacy thought-formula drafts to categories", () => {
    const legacyProject = makeProject({
      thoughtFormulas: {
        schema_version: 1,
        canonical_tags: ["Mood"],
        thoughts: [
          { thought_id: "calm", thought_name: "Calm", tags: ["Mood"] },
        ],
        questions: [],
      },
    });
    const restored = projectFromSnapshot(snapshotWorkspace(legacyProject));
    expect(restored.thoughtFormulas?.canonical_categories).toEqual(["Mood"]);
    expect(restored.thoughtFormulas?.thoughts).toEqual([
      { thought_id: "calm", thought_name: "Calm", categories: ["Mood"] },
    ]);
    expect(
      (restored.thoughtFormulas as unknown as Record<string, unknown>)
        .canonical_tags
    ).toBeUndefined();
    // The restored document must be directly iterable by the Thoughts views.
    expect(() =>
      Array.from(restored.thoughtFormulas!.canonical_categories)
    ).not.toThrow();
  });
});
