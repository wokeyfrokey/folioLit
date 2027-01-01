/**
 * `.foliomap` core-module contract: deterministic round-trips, tolerant
 * parsing, reference-sync helpers, and the guarantee that macro-planning
 * data can never leak into `.dialogue` CST handling.
 */
import { describe, expect, it } from "vitest";
import {
  addFolioMapEdge,
  BRANCH_LINK_EDGE_PREFIX,
  computeWeekFlowArrangement,
  computeWeekFlowGates,
  createEmptyFolioMap,
  cutFolioMapEdges,
  dropRefsInFolioMap,
  findMissingFolioMapRefs,
  isFolioMapPath,
  mergeWeekFlowBranchLinkEdges,
  nextFolioMapId,
  normalizeFolioMapStem,
  parseFolioMap,
  projectWeekFlowBranchLinkEdges,
  projectWeekFlowQuestion,
  pruneDanglingWeekFlowRowEdges,
  renameQuestionRefInFolioMap,
  renameRefInFolioMap,
  serializeFolioMap,
  slugifyFolioMapName,
  validateFolioMapName,
  type FolioMapDocument,
  type FolioMapNode,
} from "@core/foliomap";
import {
  DEFAULT_FORMULA_EXPORT_SETTINGS,
  createEmptyQuestionCanvas,
  type QuestionEntry,
  type ThoughtFormulasDocument,
} from "@core/thought-formulas";
import { parseDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-parser";
import { emitDialogueFile } from "@drivers/dialects/godot-nathan-hoad/cst-emitter";

const DOC: FolioMapDocument = {
  version: 1,
  title: "Main Story Architecture",
  nodes: [
    {
      id: "node_note_1",
      type: "note",
      position: { x: 120, y: 80 },
      data: { text: "Act 1 hook: player arrives at the station" },
    },
    {
      id: "node_file_1",
      type: "dialogueFile",
      position: { x: 460, y: 80 },
      data: { label: "intro.dialogue", path: "chapter_1/intro.dialogue" },
    },
    {
      id: "node_folder_1",
      type: "dialogueFolder",
      position: { x: 460, y: 260 },
      data: { label: "side_quests", path: "chapter_1/side_quests" },
    },
  ],
  edges: [
    {
      id: "edge_1",
      source: "node_note_1",
      target: "node_file_1",
      label: "leads into",
    },
  ],
};

describe("foliomap core", () => {
  it("FM-01: serialize → parse round-trips byte-stable documents", () => {
    const json = serializeFolioMap(DOC);
    const reparsed = parseFolioMap(json);
    expect(serializeFolioMap(reparsed)).toBe(json);
    expect(reparsed).toEqual(DOC);
  });

  it("FM-02: serialization is deterministic (2-space, trailing newline, fixed key order)", () => {
    const a = serializeFolioMap(DOC);
    const b = serializeFolioMap(parseFolioMap(serializeFolioMap(DOC)));
    expect(a).toBe(b);
    expect(a.endsWith("\n")).toBe(true);
    expect(a.split("\n")[1]).toBe('  "version": 1,');
  });

  it("FM-03: malformed / missing / empty input degrades to an empty doc", () => {
    for (const raw of [null, undefined, "", "   ", "{oops", "[]", "42"]) {
      const doc = parseFolioMap(raw as string | null, "Fallback");
      expect(doc.nodes).toEqual([]);
      expect(doc.edges).toEqual([]);
      expect(doc.title).toBe("Fallback");
    }
  });

  it("FM-04: bad individual entries are skipped while siblings survive", () => {
    const doc = parseFolioMap(
      JSON.stringify({
        version: 1,
        title: "T",
        nodes: [
          { id: "ok", type: "note", position: { x: 1, y: 2 }, data: { text: "hi" } },
          { id: "badtype", type: "portal", data: {} },
          { id: "nodata", type: "note" },
          { id: "emptyref", type: "dialogueFile", data: { label: "x", path: "" } },
          { id: "ok", type: "note", data: { text: "dupe" } },
        ],
        edges: [
          { id: "e1", source: "ok", target: "ghost" },
          { id: "e2", source: "ok", target: "ok" },
          { id: "e3", source: "ok", target: "ok2" },
        ],
      })
    );
    expect(doc.nodes.map((n) => n.id)).toEqual(["ok"]);
    expect(doc.nodes[0]?.position).toEqual({ x: 1, y: 2 });
    expect(doc.edges).toEqual([]);
  });

  it("FM-05: ref-less nodes default their label from the path tail", () => {
    const doc = parseFolioMap(
      JSON.stringify({
        nodes: [
          {
            id: "n",
            type: "dialogueFile",
            position: { x: 0, y: 0 },
            data: { path: "a/b/intro.dialogue" },
          },
        ],
      })
    );
    expect(doc.nodes[0]?.data).toEqual({
      label: "intro.dialogue",
      path: "a/b/intro.dialogue",
    });
  });

  it("FM-06: renaming a file updates path AND label of the direct ref only", () => {
    const out = renameRefInFolioMap(
      DOC,
      "chapter_1/intro.dialogue",
      "chapter_1/opening.dialogue",
      "opening.dialogue"
    );
    const file = out.nodes.find((n) => n.id === "node_file_1");
    expect(file?.data).toEqual({
      label: "opening.dialogue",
      path: "chapter_1/opening.dialogue",
    });
    // untouched nodes keep their exact object identity (memo-friendly)
    expect(out.nodes[0]).toBe(DOC.nodes[0]);
    expect(out.nodes[2]).toBe(DOC.nodes[2]);
  });

  it("FM-07: renaming a folder cascades into nested child paths, labels survive", () => {
    const doc: FolioMapDocument = {
      ...DOC,
      nodes: [
        ...DOC.nodes,
        {
          id: "node_file_2",
          type: "dialogueFile",
          position: { x: 0, y: 0 },
          data: { label: "errand.dialogue", path: "chapter_1/side_quests/errand.dialogue" },
        },
      ],
    };
    const out = renameRefInFolioMap(
      doc,
      "chapter_1/side_quests",
      "chapter_1/sidequests_renamed"
    );
    const folder = out.nodes.find((n) => n.id === "node_folder_1");
    const child = out.nodes.find((n) => n.id === "node_file_2");
    expect((folder?.data as { path: string }).path).toBe(
      "chapter_1/sidequests_renamed"
    );
    // folder rename keeps its own label (newLabel omitted) — display intent
    expect((folder?.data as { label: string }).label).toBe("side_quests");
    expect((child?.data as { path: string; label: string }).path).toBe(
      "chapter_1/sidequests_renamed/errand.dialogue"
    );
    expect((child?.data as { label: string }).label).toBe("errand.dialogue");
  });

  it("FM-08: no-match renames return the identical document object", () => {
    expect(renameRefInFolioMap(DOC, "ghost.dialogue", "x.dialogue")).toBe(DOC);
  });

  it("FM-09: dropping a deleted file prunes its edges; cascade covers folders", () => {
    const withEdge: FolioMapDocument = {
      ...DOC,
      edges: [...DOC.edges, { id: "edge_2", source: "node_file_1", target: "node_folder_1" }],
    };
    const pruned = dropRefsInFolioMap(withEdge, "chapter_1/intro.dialogue", false);
    expect(pruned.nodes.map((n) => n.id)).toEqual(["node_note_1", "node_folder_1"]);
    // edge_1 (note→file) and edge_2 (file→folder) both touched the removed node
    expect(pruned.edges).toEqual([]);

    const cascaded = dropRefsInFolioMap(withEdge, "chapter_1", true);
    expect(cascaded.nodes.map((n) => n.id)).toEqual(["node_note_1"]);
    expect(cascaded.edges).toEqual([]);
    // nothing removed → identical object
    expect(dropRefsInFolioMap(withEdge, "elsewhere.dialogue", false)).toBe(withEdge);
  });

  it("FM-10: missing-ref detection flags dead files and orphaned folders", () => {
    const doc: FolioMapDocument = {
      ...DOC,
      nodes: [
        ...DOC.nodes,
        {
          id: "node_file_2",
          type: "dialogueFile",
          position: { x: 0, y: 0 },
          data: { label: "ghost.dialogue", path: "chapter_1/ghost.dialogue" },
        },
      ],
    };
    const missing = findMissingFolioMapRefs(
      doc,
      new Set(["chapter_1/intro.dialogue", "chapter_1/side_quests/errand.dialogue"]),
      // folder set empty on purpose: the folder ref must survive via the
      // known-file prefix fallback
      new Set()
    );
    // only the ghost file is missing
    expect(missing).toEqual(["node_file_2"]);

    const both = findMissingFolioMapRefs(doc, new Set(), new Set());
    expect(both).toEqual(["node_file_1", "node_folder_1", "node_file_2"]);
  });

  it("FM-11: id helper yields collision-free sequential ids", () => {
    expect(nextFolioMapId(["node_1", "node_7", "x"], "node")).toBe("node_8");
    expect(nextFolioMapId([], "edge")).toBe("edge_1");
  });

  it("FM-12: .foliomap paths are recognized; empty doc serializes cleanly", () => {
    expect(isFolioMapPath("story.foliomap")).toBe(true);
    expect(isFolioMapPath("A\\B\\MAP.FOLIOMAP")).toBe(true);
    expect(isFolioMapPath("intro.dialogue")).toBe(false);
    const empty = createEmptyFolioMap();
    expect(empty.mode).toBe("agnostic");
    expect(serializeFolioMap(empty)).toBe(
      '{\n  "version": 1,\n  "title": "Story Map",\n  "nodes": [],\n  "edges": []\n}\n'
    );
  });

  it("FM-12b: createEmptyFolioMap keeps explicit agnostic/week_flow modes distinct", () => {
    const normal = createEmptyFolioMap("act-2", "agnostic");
    expect(normal.mode).toBe("agnostic");
    expect(serializeFolioMap(normal)).toBe(
      '{\n  "version": 1,\n  "title": "act-2",\n  "nodes": [],\n  "edges": []\n}\n'
    );
    expect(serializeFolioMap(normal)).not.toContain('"mode"');
    const parsedNormal = parseFolioMap(serializeFolioMap(normal));
    expect(parsedNormal.mode).toBeUndefined();
    expect(parsedNormal.mode ?? "agnostic").toBe("agnostic");

    const week = createEmptyFolioMap("week-1", "week_flow");
    expect(week.mode).toBe("week_flow");
    expect(week.nodes.map((n) => (n.data as { label?: string }).label)).toEqual(
      ["Week Start", "Gab Done", "Jas Done", "Not done", "Week Done"]
    );
    const byLabel = new Map(
      week.nodes.map((n) => [
        (n.data as { label?: string }).label ?? "",
        n,
      ])
    );
    expect(byLabel.get("Week Start")!.data).toMatchObject({
      label: "Week Start",
      milestoneKind: "week_start",
    });
    expect(byLabel.get("Gab Done")!.data).toMatchObject({
      gate: "gab",
      milestoneKind: "gab_done",
    });
    expect(byLabel.get("Jas Done")!.data).toMatchObject({
      gate: "jas",
      milestoneKind: "jas_done",
    });
    expect(byLabel.get("Week Done")!.data).toMatchObject({
      gate: "week",
      milestoneKind: "week_done",
    });
    expect(byLabel.get("Not done")!.type).toBe("hub");
    expect(byLabel.get("Not done")!.data).toMatchObject({ hubKind: "not_done" });
    // Every starter anchor snaps to the 16px canvas grid, left-to-right.
    for (const n of week.nodes) {
      expect(n.position.x % 16).toBe(0);
      expect(n.position.y % 16).toBe(0);
    }
    expect(byLabel.get("Week Start")!.position.x).toBeLessThan(
      byLabel.get("Gab Done")!.position.x
    );
    expect(byLabel.get("Gab Done")!.position.x).toBeLessThan(
      byLabel.get("Week Done")!.position.x
    );
    // Middle return channel: `Not done` sits horizontally left of the two
    // gates and vertically centered BETWEEN the Gab (top) and Jas (bottom)
    // lanes, so loop-back wires never cross the `* Done -> Week Done` wires.
    expect(byLabel.get("Not done")!.position.x).toBeLessThan(
      byLabel.get("Gab Done")!.position.x
    );
    expect(byLabel.get("Not done")!.position.x).toBeLessThan(
      byLabel.get("Jas Done")!.position.x
    );
    expect(byLabel.get("Gab Done")!.position.y).toBeLessThan(
      byLabel.get("Not done")!.position.y
    );
    expect(byLabel.get("Not done")!.position.y).toBeLessThan(
      byLabel.get("Jas Done")!.position.y
    );
    expect(byLabel.get("Week Done")!.position.y).toBe(
      byLabel.get("Not done")!.position.y
    );
    expect(week.edges).toHaveLength(4);
    expect(
      week.edges.filter((e) => !e.isLoopBack).map((e) => [e.source, e.target])
    ).toEqual([
      ["node_milestone_gab_done", "node_milestone_week_done"],
      ["node_milestone_jas_done", "node_milestone_week_done"],
    ]);
    // Forward gates exit right into Week Done's left handle.
    expect(
      week.edges
        .filter((e) => !e.isLoopBack)
        .every(
          (e) =>
            e.sourceHandle === "right" && e.targetHandle === "left"
        )
    ).toBe(true);
    // Loop-backs meet in the middle channel via vertical handles.
    expect(
      week.edges
        .filter((e) => e.target === "node_hub_not_done")
        .every((e) => e.isLoopBack === true && e.role === "loop_back")
    ).toBe(true);
    const loopBySource = new Map(
      week.edges
        .filter((e) => e.target === "node_hub_not_done")
        .map((e) => [e.source, e])
    );
    expect(loopBySource.get("node_milestone_gab_done")).toMatchObject({
      sourceHandle: "bottom",
      targetHandle: "top",
    });
    expect(loopBySource.get("node_milestone_jas_done")).toMatchObject({
      sourceHandle: "top",
      targetHandle: "bottom",
    });

    const weekJson = serializeFolioMap(week);
    expect(weekJson).toContain('"mode": "week_flow"');
    expect(weekJson).toContain('"milestoneKind": "week_start"');
    expect(weekJson).toContain('"hubKind": "not_done"');
    const roundTripped = parseFolioMap(weekJson);
    expect(roundTripped).toEqual(week);
    expect(serializeFolioMap(roundTripped)).toBe(weekJson);
    // Auto-arrange reproduces the clean starter skeleton instead of stacking
    // every anchor on the top spine.
    const arranged = computeWeekFlowArrangement(week);
    for (const n of week.nodes) expect(arranged[n.id]).toEqual(n.position);
  });

  it("FM-13: foliomap data cannot affect .dialogue parse/emit fidelity", () => {
    const source = `title: Opening
---
Jas: hello there
=> next_section
`;
    const input = {
      fileId: "fm-file",
      folderId: "__default__",
      folderSlug: "",
      fileName: "a.dialogue",
      repoPath: "a.dialogue",
      baseBlobSha: null,
      rawText: source,
    };
    const parsed = parseDialogueFile(input);
    expect(emitDialogueFile(parsed)).toBe(source);
    // A map doc round-trips through its own parser without ever touching
    // the dialogue pipeline (prose-free schema by construction).
    const json = serializeFolioMap(DOC);
    expect(parseFolioMap(json).nodes).toHaveLength(3);
    expect(emitDialogueFile(parseDialogueFile(input))).toBe(source);
  });
});

function wfQuestion(
  questionId: string,
  askedBy: string | null,
  rows: Array<{ id: string; a: string; b: string | null; delta?: number | null; path?: string }>
): QuestionEntry {
  return {
    question_id: questionId,
    question_name: questionId.toUpperCase(),
    question_text: "",
    asked_by: askedBy,
    combinations: rows.map((r) => ({
      id: r.id,
      slotA: { kind: "thought", value: r.a },
      slotB: r.b ? { kind: "thought", value: r.b } : null,
      reply_summary: `${r.a}+${r.b}`,
      dialoguePath: r.path ?? "",
      ...(r.delta !== undefined ? { token_delta: r.delta } : {}),
    })),
    canvas: createEmptyQuestionCanvas(),
  };
}

function wfDoc(questions: QuestionEntry[]): ThoughtFormulasDocument {
  return {
    schema_version: 1,
    export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
    canonical_categories: [],
    thoughts: [
      { thought_id: "psp", thought_name: "Console", categories: [] },
      { thought_id: "tired", thought_name: "Tired", categories: [] },
      { thought_id: "mom", thought_name: "Mom", categories: [] },
    ],
    questions,
  };
}

const CAST = [
  { name: "Gabriel", token_child_id: "gab" as const },
  { name: "Jasmine", token_child_id: "jas" as const },
  { name: "Dad", token_child_id: null },
];

function wfNode(
  id: string,
  type: FolioMapNode["type"],
  data: FolioMapNode["data"],
  x = 0
): FolioMapNode {
  return { id, type, position: { x, y: 0 }, data };
}

describe("Week Flow Map schema, live projections & gate math", () => {
  it("WF-01: legacy .foliomap without mode parses as legacy (mode undefined) and serializes byte-stably", () => {
    const legacyJson =
      '{\n  "version": 1,\n  "title": "Legacy",\n  "nodes": [\n    {\n      "id": "node_note_1",\n      "type": "note",\n      "position": {\n        "x": 10,\n        "y": 20\n      },\n      "data": {\n        "text": "hi"\n      }\n    }\n  ],\n  "edges": []\n}\n';
    const parsed = parseFolioMap(legacyJson, "legacy.foliomap");
    expect(parsed.mode).toBeUndefined();
    expect(parsed.title).toBe("Legacy");
    expect(serializeFolioMap(parsed)).toBe(legacyJson);

    // Agnostic mode is written only in memory — serialization omits `mode`
    // so switching back to agnostic keeps pre-Week-Flow JSON stable.
    const agnostic = parseFolioMap(legacyJson);
    agnostic.mode = "agnostic";
    expect(serializeFolioMap(agnostic)).toBe(legacyJson);
    // Explicit legacy agnostic mode also round-trips without being dropped.
    const explicit = parseFolioMap(
      JSON.stringify({
        version: 1,
        title: "Explicit",
        mode: "agnostic",
        nodes: [],
        edges: [],
      })
    );
    expect(explicit.mode).toBe("agnostic");
    expect(serializeFolioMap(explicit)).not.toContain('"mode"');
  });

  it("WF-08: corrupt/empty .foliomap parse recovery and new maps default safely to agnostic", () => {
    for (const raw of ["", "   ", "{not-json", "[]", "null"]) {
      const fallback = parseFolioMap(raw, "Recovered");
      expect(fallback.mode).toBeUndefined();
      expect(fallback.title).toBe("Recovered");
      expect(fallback.nodes).toEqual([]);
      expect(fallback.edges).toEqual([]);
      expect(serializeFolioMap(fallback)).toBe(
        '{\n  "version": 1,\n  "title": "Recovered",\n  "nodes": [],\n  "edges": []\n}\n'
      );
    }
    // A brand-new empty map defaults safely to Normal Story Map (agnostic).
    expect(createEmptyFolioMap("Fresh").mode).toBe("agnostic");
  });

  it("WF-02: Week Flow node types + loop-back edges round-trip deterministically and tolerate junk", () => {
    const doc: FolioMapDocument = {
      version: 1,
      title: "Week 1 Flow",
      mode: "week_flow",
      nodes: [
        wfNode("n_gate", "milestone", { label: "Gab Done", gate: "gab" }),
        wfNode("n_start", "milestone", { label: "Week Start" }),
        wfNode("n_hub", "hub", { label: "Not done" }),
        wfNode("n_beat", "questionBeat", { questionId: "q1", collapsed: true }),
        wfNode("n_combo", "comboOutcome", { questionId: "q1", rowId: "mix_1" }),
      ],
      edges: [
        {
          id: "edge_1",
          source: "n_beat",
          target: "n_gate",
          isLoopBack: true,
          role: "loop_back",
          label: "retry",
        },
      ],
    };
    const parsed = parseFolioMap(serializeFolioMap(doc));
    expect(parsed).toEqual(doc);
    expect(serializeFolioMap(parsed)).toBe(serializeFolioMap(doc));

    // Blank questionBeat ids / missing rowIds are dropped; siblings survive;
    // unknown gate strings degrade to a plain milestone label.
    const junky = parseFolioMap(
      JSON.stringify({
        version: 1,
        title: "Junk",
        mode: "week_flow",
        nodes: [
          { id: "a", type: "questionBeat", position: { x: 0, y: 0 }, data: { questionId: "  " } },
          { id: "b", type: "comboOutcome", position: { x: 0, y: 0 }, data: { questionId: "q1" } },
          { id: "c", type: "milestone", position: { x: 0, y: 0 }, data: { label: "Odd", gate: "bogus" } },
          { id: "d", type: "hub", position: { x: 0, y: 0 }, data: {} },
          { id: "e", type: "questionBeat", position: { x: 0, y: 0 }, data: { questionId: " q2 " } },
        ],
        edges: [],
      })
    );
    expect(junky.nodes.map((n) => n.id)).toEqual(["c", "d", "e"]);
    expect((junky.nodes[0]!.data as { gate?: string }).gate).toBeUndefined();
    expect(junky.nodes[1]!.data).toEqual({ label: "Hub" });
    expect(junky.nodes[2]!.data).toEqual({ questionId: "q2" });
  });

  it("WF-03: live question projection resolves child strictly via cast mapping and computes min/max + incomplete flags", () => {
    const formulas = wfDoc([
      wfQuestion("q_gab", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: -2 },
        { id: "r2", a: "psp", b: "mom", delta: 1 },
        { id: "r3", a: "tired", b: "mom" }, // unscored
        { id: "r_draft", a: "mom", b: null, delta: 5 }, // draft ignored
      ]),
      wfQuestion("q_mapped", "Dad", [
        { id: "r1", a: "psp", b: "tired", delta: 4 },
      ]),
      wfQuestion("q_none", null, [
        { id: "r1", a: "psp", b: "tired", delta: 3 },
      ]),
    ]);

    const gab = projectWeekFlowQuestion(formulas, "q_gab", CAST);
    expect(gab.exists).toBe(true);
    expect(gab.child).toBe("gab");
    expect(gab.rows.map((r) => r.rowId)).toEqual(["r1", "r2", "r3"]);
    expect(gab.unscoredRowIds).toEqual(["r3"]);
    expect(gab.range).toEqual({ min: -2, max: 1 });
    expect(gab.incomplete).toBe(true);

    // Internal cast name is never guessed — unmapped returns null child.
    expect(projectWeekFlowQuestion(formulas, "q_mapped", CAST).child).toBeNull();
    expect(projectWeekFlowQuestion(formulas, "q_none", CAST).child).toBeNull();
    // No cast supplied at all → still null (strictly explicit).
    expect(projectWeekFlowQuestion(formulas, "q_gab", []).child).toBeNull();

    // Missing question degrades gracefully.
    const missing = projectWeekFlowQuestion(formulas, "does_not_exist", CAST);
    expect(missing.exists).toBe(false);
    expect(missing.questionName).toBe("Missing Question");
    expect(missing.rows).toEqual([]);
    expect(missing.range).toBeNull();
    expect(missing.incomplete).toBe(true);

    // Live projection picks up an edited delta without mutating the document.
    const updated = wfDoc([
      wfQuestion("q_gab", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: -4 },
        { id: "r2", a: "psp", b: "mom", delta: 2 },
      ]),
    ]);
    expect(projectWeekFlowQuestion(updated, "q_gab", CAST).range).toEqual({
      min: -4,
      max: 2,
    });
  });

  it("WF-04: cyclic gate math terminates, excludes loop-back/hub edges, sums per-beat ranges and separates gab/jas", () => {
    const formulas = wfDoc([
      // per-beat range: min -2, max +1
      wfQuestion("q1", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: -2 },
        { id: "r2", a: "psp", b: "mom", delta: 1 },
      ]),
      // per-beat range: min +1, max +3
      wfQuestion("q2", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: 1 },
        { id: "r2", a: "psp", b: "mom", delta: 3 },
      ]),
      wfQuestion("q_jas", "Jasmine", [
        { id: "r1", a: "psp", b: "tired", delta: -1 },
      ]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Week",
      mode: "week_flow",
      nodes: [
        wfNode("start", "milestone", { label: "Week Start" }),
        wfNode("g1", "questionBeat", { questionId: "q1" }),
        wfNode("g2", "questionBeat", { questionId: "q2" }),
        wfNode("j1", "questionBeat", { questionId: "q_jas" }),
        wfNode("gabDone", "milestone", { label: "Gab Done", gate: "gab" }),
        wfNode("jasDone", "milestone", { label: "Jas Done", gate: "jas" }),
        wfNode("weekDone", "milestone", { label: "Week Done", gate: "week" }),
        wfNode("notDone", "hub", { label: "Not done" }),
      ],
      edges: [
        { id: "e1", source: "start", target: "g1" },
        { id: "e2", source: "g1", target: "g2" },
        { id: "e3", source: "g2", target: "gabDone" },
        // loop: Gab Done → Not done → Gab 1 (hub outgoing edges are loop-backs)
        { id: "e4", source: "gabDone", target: "notDone" },
        { id: "e5", source: "notDone", target: "g1" },
        { id: "e6", source: "start", target: "j1" },
        { id: "e7", source: "j1", target: "jasDone" },
        { id: "e8", source: "gabDone", target: "weekDone" },
        { id: "e9", source: "jasDone", target: "weekDone" },
        // Explicit loop-back tag must also be ignored by reachability.
        { id: "e10", source: "g1", target: "gabDone", isLoopBack: true, role: "loop_back" },
      ],
    };
    const rollups = computeWeekFlowGates(map, formulas, CAST);
    const gabDone = rollups.gabDone!;
    expect(gabDone.gate).toBe("gab");
    expect(gabDone.beatIds.sort()).toEqual(["g1", "g2"]);
    expect(gabDone.gab.min).toBe(-2 + 1); // (-2) + (+1)
    expect(gabDone.gab.max).toBe(1 + 3); // (+1) + (+3)
    expect(gabDone.gab.beatIds.sort()).toEqual(["g1", "g2"]);
    expect(gabDone.jas.min).toBe(0);
    expect(gabDone.jas.max).toBe(0);
    expect(gabDone.incomplete).toBe(false);

    // Explicit loop-back g1→gabDone does not add g1 twice, and Week Done
    // keeps separate Gab and Jas rollups (diamond paths dedupe beats).
    const weekDone = rollups.weekDone!;
    expect(weekDone.gate).toBe("week");
    expect(weekDone.gab.min).toBe(-1);
    expect(weekDone.gab.max).toBe(4);
    expect(weekDone.jas.min).toBe(-1);
    expect(weekDone.jas.max).toBe(-1);
    expect(weekDone.beatIds.filter((b) => b === "g1")).toHaveLength(1);
    expect(weekDone.incomplete).toBe(false);
    // Plain structural anchors never produce rollups.
    expect(rollups.start).toBeUndefined();
  });

  it("WF-05: gate math flags incomplete gates for unscored rows, unmapped speakers and missing questions without dropping scored rows", () => {
    const formulas = wfDoc([
      wfQuestion("q_partial", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: 2 },
        { id: "r2", a: "psp", b: "mom" }, // unscored
      ]),
      wfQuestion("q_unmapped", "Dad", [
        { id: "r1", a: "psp", b: "tired", delta: 5 },
      ]),
      wfQuestion("q_allnull", "Gabriel", [
        { id: "r1", a: "psp", b: "tired" },
      ]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Incomplete",
      mode: "week_flow",
      nodes: [
        wfNode("p", "questionBeat", { questionId: "q_partial" }),
        wfNode("u", "questionBeat", { questionId: "q_unmapped" }),
        wfNode("z", "questionBeat", { questionId: "q_allnull" }),
        wfNode("m", "questionBeat", { questionId: "q_missing" }),
        wfNode("gate", "milestone", { label: "Gab Done", gate: "gab" }),
      ],
      edges: [
        { id: "e1", source: "p", target: "gate" },
        { id: "e2", source: "u", target: "gate" },
        { id: "e3", source: "z", target: "gate" },
        { id: "e4", source: "m", target: "gate" },
      ],
    };
    const gate = computeWeekFlowGates(map, formulas, CAST).gate!;
    expect(gate.incomplete).toBe(true);
    // Scored row 2 is still summed; null row excluded; unmapped excluded.
    expect(gate.gab.min).toBe(2);
    expect(gate.gab.max).toBe(2);
    expect(gate.gab.beatIds).toEqual(["p"]);
    const reasons = gate.issues.map((i) => i.reason).sort();
    expect(reasons).toContain("unscored_row");
    expect(reasons).toContain("unmapped_speaker");
    expect(reasons).toContain("missing_question");
    // Incomplete gates still terminate deterministically when recomputed.
    expect(computeWeekFlowGates(map, formulas, CAST).gate!.issues).toHaveLength(
      gate.issues.length
    );
  });

  it("WF-06: track-aware arrangement is deterministic and keeps combo outcomes right of their beat in lane bands", () => {
    const formulas = wfDoc([
      wfQuestion("q1", "Gabriel", [{ id: "r1", a: "psp", b: "tired", delta: 1 }]),
      wfQuestion("q2", "Jasmine", [{ id: "r1", a: "psp", b: "tired", delta: -1 }]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Layout",
      mode: "week_flow",
      nodes: [
        wfNode("start", "milestone", { label: "Week Start" }),
        wfNode("b1", "questionBeat", { questionId: "q1" }),
        wfNode("c1", "comboOutcome", { questionId: "q1", rowId: "r1" }),
        wfNode("b2", "questionBeat", { questionId: "q2" }),
        wfNode("done", "milestone", { label: "Week Done", gate: "week" }),
      ],
      edges: [
        { id: "e1", source: "start", target: "b1" },
        { id: "e2", source: "b1", target: "c1" },
        { id: "e3", source: "b1", target: "b2" },
        { id: "e4", source: "b2", target: "done" },
      ],
    };
    const a = computeWeekFlowArrangement(map, formulas, CAST);
    const b = computeWeekFlowArrangement(map, formulas, CAST);
    expect(a).toEqual(b);
    expect(a.c1!.x).toBeGreaterThan(a.b1!.x);
    expect(a.b2!.y).toBeGreaterThan(a.b1!.y);
    expect(a.start!.y).toBeLessThan(a.b1!.y);
    // Every node receives a position.
    for (const n of map.nodes) expect(a[n.id]).toBeDefined();
  });

  it("WF-09: gate math traverses out + row:* wires while deduplicating a 10-row Question once", () => {
    const tenRows = Array.from({ length: 10 }, (_, i) => ({
      id: `r${i + 1}`,
      a: "psp",
      b: "tired",
      delta: i % 2 === 0 ? -3 : 1,
    }));
    const formulas = wfDoc([
      wfQuestion("q1", "Gabriel", tenRows),
      wfQuestion("q2", "Jasmine", [{ id: "j1", a: "psp", b: "mom", delta: 2 }]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Row handles",
      mode: "week_flow",
      nodes: [
        wfNode("b1", "questionBeat", { questionId: "q1" }),
        wfNode("b2", "questionBeat", { questionId: "q2" }),
        wfNode("gabDone", "milestone", { label: "Gab Done", gate: "gab" }),
        wfNode("jasDone", "milestone", { label: "Jas Done", gate: "jas" }),
        wfNode("weekDone", "milestone", { label: "Week Done", gate: "week" }),
        wfNode("notDone", "hub", { label: "Not done" }),
      ],
      edges: [
        // 10 separate per-row wires from the same Question into b2.
        ...Array.from({ length: 10 }, (_, i) => ({
          id: `row_edge_${i + 1}`,
          source: "b1",
          target: "b2",
          sourceHandle: `row:r${i + 1}`,
        })),
        { id: "b2_gab", source: "b2", target: "gabDone", sourceHandle: "out" },
        { id: "b2_jas", source: "b2", target: "jasDone", sourceHandle: "out" },
        { id: "gab_week", source: "gabDone", target: "weekDone", sourceHandle: "out" },
        { id: "jas_week", source: "jasDone", target: "weekDone", sourceHandle: "out" },
        // Hub outgoing edge loops back toward b1; traversal must terminate and ignore it.
        { id: "gab_loop", source: "gabDone", target: "notDone", isLoopBack: true, role: "loop_back" },
        { id: "hub_loop", source: "notDone", target: "b1" },
      ],
    };
    const rollups = computeWeekFlowGates(map, formulas, CAST);
    const gabDone = rollups.gabDone!;
    expect(gabDone.beatIds.sort()).toEqual(["b1", "b2"]);
    expect(gabDone.gab.min).toBe(-3);
    expect(gabDone.gab.max).toBe(1);
    expect(gabDone.gab.beatIds).toEqual(["b1"]); // 10 row wires => counted once
    expect(gabDone.incomplete).toBe(false);
    const weekDone = rollups.weekDone!;
    expect(weekDone.beatIds.filter((id) => id === "b1")).toHaveLength(1);
    expect(weekDone.gab.min).toBe(-3);
    expect(weekDone.gab.max).toBe(1);
    expect(weekDone.jas.min).toBe(2);
    expect(weekDone.jas.max).toBe(2);
    expect(weekDone.incomplete).toBe(false);
  });

  it("WF-10: week-flow arrangement scales questionBeat height to stacked row count (no overlap)", () => {
    const tenRows = Array.from({ length: 10 }, (_, i) => ({
      id: `r${i + 1}`,
      a: "psp",
      b: "tired",
      delta: 1,
    }));
    const formulas = wfDoc([
      wfQuestion("q1", "Gabriel", tenRows),
      wfQuestion("q2", "Gabriel", [{ id: "r1", a: "psp", b: "mom", delta: 1 }]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Tall cards",
      mode: "week_flow",
      nodes: [
        wfNode("b1", "questionBeat", { questionId: "q1" }),
        wfNode("b2", "questionBeat", { questionId: "q2" }),
      ],
      edges: [],
    };
    const pos = computeWeekFlowArrangement(map, formulas, CAST);
    // Both beats share the same (gab, rank 0) bucket; the 10-row card reserves
    // header 104 + 10*52 = 624px + 28px gap before the next card starts.
    expect(pos.b2!.y - pos.b1!.y).toBeGreaterThanOrEqual(104 + 10 * 52 + 28);

    const collapsed: FolioMapDocument = {
      ...map,
      nodes: map.nodes.map((n) =>
        n.id === "b1"
          ? { ...n, data: { questionId: "q1", collapsed: true } }
          : n
      ),
    };
    const collapsedPos = computeWeekFlowArrangement(collapsed, formulas, CAST);
    expect(pos.b2!.y - pos.b1!.y).toBeGreaterThan(
      collapsedPos.b2!.y - collapsedPos.b1!.y
    );
  });

  it("WF-11: dangling row:<deletedComboId> edges are pruned purely without mutating the input", () => {
    const formulas = wfDoc([
      wfQuestion("q1", "Gabriel", [{ id: "r1", a: "psp", b: "tired", delta: 1 }]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Prune",
      mode: "week_flow",
      nodes: [
        wfNode("b1", "questionBeat", { questionId: "q1" }),
        wfNode("done", "milestone", { label: "Week Done", gate: "week" }),
      ],
      edges: [
        { id: "e_row_alive", source: "b1", target: "done", sourceHandle: "row:r1" },
        { id: "e_row_dead", source: "b1", target: "done", sourceHandle: "row:r_deleted" },
        { id: "e_out", source: "b1", target: "done", sourceHandle: "out" },
      ],
    };
    const snapshot = JSON.stringify(map);
    const pruned = pruneDanglingWeekFlowRowEdges(map, formulas);
    expect(pruned.edges.map((e) => e.id)).toEqual(["e_row_alive", "e_out"]);
    expect(JSON.stringify(map)).toBe(snapshot);
    // Without a formulas document we cannot prove a row is gone: keep as-is.
    expect(pruneDanglingWeekFlowRowEdges(map, null)).toBe(map);
  });

  it("WF-07: question-id rename cascade rewrites beats + combo outcomes only", () => {
    const doc: FolioMapDocument = {
      version: 1,
      title: "Rename",
      mode: "week_flow",
      nodes: [
        wfNode("b1", "questionBeat", { questionId: "old_q" }),
        wfNode("c1", "comboOutcome", { questionId: "old_q", rowId: "r1" }),
        wfNode("n1", "note", { text: "keep" }),
        wfNode("h1", "hub", { label: "Not done" }),
      ],
      edges: [],
    };
    const next = renameQuestionRefInFolioMap(doc, "old_q", "new_q");
    expect(next).not.toBe(doc);
    expect((next.nodes[0]!.data as { questionId: string }).questionId).toBe("new_q");
    expect((next.nodes[1]!.data as { questionId: string }).questionId).toBe("new_q");
    expect(next.nodes[2]).toBe(doc.nodes[2]);
    expect(next.nodes[3]).toBe(doc.nodes[3]);
    // No matches / blank input → same document object.
    expect(renameQuestionRefInFolioMap(doc, "nope", "new_q")).toBe(doc);
    expect(renameQuestionRefInFolioMap(doc, "old_q", "   ")).toBe(doc);
    expect(renameQuestionRefInFolioMap(doc, "old_q", "old_q")).toBe(doc);
    // Deleting a question is intentionally NOT rewritten by the rename helper.
    expect(next.nodes.length).toBe(4);
  });

  it("WF-12: gate math traverses intermediate dialogue portals + mixed out/row:* wires and excludes dangling row wires", () => {
    const formulas = wfDoc([
      wfQuestion("q1", "Gabriel", [
        { id: "c1", a: "psp", b: "tired", delta: -2 },
        { id: "c2", a: "psp", b: "mom", delta: 3 },
      ]),
      wfQuestion("q2", "Gabriel", [{ id: "c3", a: "psp", b: "tired", delta: 1 }]),
      wfQuestion("q_ghost", "Gabriel", [{ id: "alive", a: "psp", b: "mom", delta: 10 }]),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Portal Traversal",
      mode: "week_flow",
      nodes: [
        wfNode("b1", "questionBeat", { questionId: "q1" }),
        wfNode("portal", "dialogueFile", { label: "reply.dialogue", path: "reply.dialogue" }),
        wfNode("b2", "questionBeat", { questionId: "q2" }),
        wfNode("ghost", "questionBeat", { questionId: "q_ghost" }),
        wfNode("gabDone", "milestone", { label: "Gab Done", gate: "gab" }),
        wfNode("notDone", "hub", { label: "Not done", hubKind: "not_done" }),
      ],
      edges: [
        // Row wire + out wire converging through portal into b2 => b1 counted ONCE.
        { id: "e_r1", source: "b1", target: "portal", sourceHandle: "row:c1" },
        { id: "e_r2", source: "b1", target: "portal", sourceHandle: "row:c2" },
        { id: "e_out", source: "b1", target: "b2", sourceHandle: "out" },
        { id: "e_p_b2", source: "portal", target: "b2" },
        { id: "e_b2_gab", source: "b2", target: "gabDone", sourceHandle: "out" },
        // Dangling row wire from deleted combo must NOT feed ghost into Gab Done.
        { id: "e_ghost_dead", source: "ghost", target: "gabDone", sourceHandle: "row:deleted_combo" },
        // Loop-back cycle via hub terminates cleanly.
        { id: "e_loop_in", source: "gabDone", target: "notDone", isLoopBack: true, role: "loop_back" },
        { id: "e_loop_out", source: "notDone", target: "b1" },
      ],
    };
    const rollups = computeWeekFlowGates(map, formulas, CAST);
    const gab = rollups.gabDone!;
    expect(gab.beatIds.sort()).toEqual(["b1", "b2"]);
    expect(gab.gab.min).toBe(-1); // (-2) + 1
    expect(gab.gab.max).toBe(4); // (+3) + 1
    expect(gab.gab.beatIds.sort()).toEqual(["b1", "b2"]);
    expect(gab.incomplete).toBe(false);
  });

  it("WF-13: projectWeekFlowQuestion emits structured Thought (human name) and #Category pill metadata", () => {
    const formulas: ThoughtFormulasDocument = {
      schema_version: 1,
      export_settings: { ...DEFAULT_FORMULA_EXPORT_SETTINGS },
      canonical_categories: ["Object", "Feeling", "Positive"],
      thoughts: [
        { thought_id: "psp", thought_name: "Console", categories: ["Object"] },
        { thought_id: "joy", thought_name: "Joy", categories: ["Feeling", "Positive"] },
      ],
      questions: [
        {
          question_id: "hru",
          question_name: "How are you?",
          question_text: "How are you?",
          asked_by: "Gabriel",
          combinations: [
            {
              id: "r_t2",
              slotA: { kind: "thought", value: "psp" },
              slotB: { kind: "category", value: "Positive" },
              reply_summary: "Mixed",
              dialoguePath: "",
              token_delta: 2,
            },
          ],
          canvas: createEmptyQuestionCanvas(),
        },
      ],
    };
    const proj = projectWeekFlowQuestion(formulas, "hru", CAST);
    expect(proj.rows).toHaveLength(1);
    expect(proj.rows[0]?.slotAKind).toBe("thought");
    expect(proj.rows[0]?.slotALabel).toBe("Console");
    expect(proj.rows[0]?.slotBKind).toBe("category");
    expect(proj.rows[0]?.slotBLabel).toBe("#Positive");
  });

  it("WF-14: dynamic band arrangement prevents cross-band overlaps for 12-row Gab and Jas beats", () => {
    const twelveRows = (prefix: string) =>
      Array.from({ length: 12 }, (_, i) => ({
        id: `${prefix}${i + 1}`,
        a: "psp",
        b: "tired",
        delta: 1,
      }));
    const formulas = wfDoc([
      wfQuestion("qg", "Gabriel", twelveRows("g")),
      wfQuestion("qj", "Jasmine", twelveRows("j")),
    ]);
    const map: FolioMapDocument = {
      version: 1,
      title: "Dense Bands",
      mode: "week_flow",
      nodes: [
        wfNode("start", "milestone", { label: "Week Start", milestoneKind: "week_start" }),
        wfNode("bg", "questionBeat", { questionId: "qg" }),
        wfNode("bj", "questionBeat", { questionId: "qj" }),
        wfNode("portal", "dialogueFile", { label: "end.dialogue", path: "end.dialogue" }),
      ],
      edges: [],
    };
    const pos = computeWeekFlowArrangement(map, formulas, CAST);
    const estExpanded = 108 + 12 * 56;
    for (const coord of Object.values(pos)) {
      expect(Number.isFinite(coord.x)).toBe(true);
      expect(Number.isFinite(coord.y)).toBe(true);
      expect(coord.x % 16).toBe(0);
      expect(coord.y % 16).toBe(0);
    }
    expect(pos.bg!.y + estExpanded).toBeLessThan(pos.bj!.y);
    expect(pos.bj!.y + estExpanded).toBeLessThan(pos.portal!.y);

    const collapsedGab: FolioMapDocument = {
      ...map,
      nodes: map.nodes.map((n) =>
        n.id === "bg" ? { ...n, data: { questionId: "qg", collapsed: true } } : n
      ),
    };
    const posCollapsed = computeWeekFlowArrangement(collapsedGab, formulas, CAST);
    expect(posCollapsed.bj!.y).toBeLessThan(pos.bj!.y);
  });

  it("WF-15: shared map name validation strips .foliomap suffix, blocks duplicates/invalid names, and avoids double extensions", () => {
    expect(normalizeFolioMapStem("Week 1.foliomap")).toBe("Week 1");
    expect(normalizeFolioMapStem("week-1.foliomap.FOLIOMAP")).toBe("week-1");
    expect(slugifyFolioMapName("Week 1.foliomap")).toBe("week-1");

    const existing = ["Week 1", "week-1.foliomap"];
    for (const candidate of ["Week 1", "week-1", "week-1.foliomap", "Week 1.foliomap"]) {
      const res = validateFolioMapName(candidate, existing);
      expect(res.error).toMatch(/already exists/i);
    }
    expect(validateFolioMapName(".foliomap", existing).error).toMatch(/before \.foliomap/i);
    expect(validateFolioMapName("bad/name", existing).error).toMatch(/letters, numbers/i);
    expect(validateFolioMapName("bad.name", existing).error).toMatch(/letters, numbers/i);

    const ok = validateFolioMapName("Act 2.foliomap", existing);
    expect(ok.error).toBeNull();
    expect(ok.stem).toBe("Act 2");
    expect(ok.slug).toBe("act-2");
    expect(ok.fileName).toBe("act-2.foliomap");
  });

  it("WF-16: corrupt JSON falls back agnostic, Normal Story Map omits mode on disk, Week Template round-trips skeleton", () => {
    const corrupt = parseFolioMap("{bad json", "Fallback");
    expect(corrupt.mode).toBeUndefined();
    expect(corrupt.nodes).toEqual([]);
    expect(corrupt.edges).toEqual([]);

    const agnosticJson = serializeFolioMap(createEmptyFolioMap("Notes", "agnostic"));
    expect(JSON.parse(agnosticJson).mode).toBeUndefined();

    const weekDoc = createEmptyFolioMap("Week 1", "week_flow");
    const parsedWeek = parseFolioMap(serializeFolioMap(weekDoc), "Week 1");
    expect(parsedWeek.mode).toBe("week_flow");
    expect(parsedWeek.nodes).toHaveLength(5);
    expect(parsedWeek.edges).toHaveLength(4);
    expect(parsedWeek.nodes.map((n) => (n.data as { milestoneKind?: string; hubKind?: string }).milestoneKind ?? (n.data as { hubKind?: string }).hubKind)).toEqual([
      "week_start",
      "gab_done",
      "jas_done",
      "not_done",
      "week_done",
    ]);
  });

  it("WF-17: adding out wire never overwrites row:* wires, cutting one edge preserves siblings, and legacy comboOutcome survives pruning", () => {
    const formulas = wfDoc([
      wfQuestion("q1", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: 1 },
        { id: "r2", a: "psp", b: "mom", delta: 2 },
      ]),
    ]);
    let doc: FolioMapDocument = {
      version: 1,
      title: "Collapsed Safety",
      mode: "week_flow",
      nodes: [
        wfNode("b1", "questionBeat", { questionId: "q1", collapsed: true }),
        wfNode("legacy", "comboOutcome", { questionId: "q1", rowId: "r1" }),
        wfNode("done", "milestone", { label: "Gab Done", gate: "gab" }),
      ],
      edges: [
        { id: "e_r1", source: "b1", target: "done", sourceHandle: "row:r1" },
        { id: "e_r2", source: "b1", target: "done", sourceHandle: "row:r2" },
        { id: "e_leg", source: "legacy", target: "done" },
      ],
    };
    doc = addFolioMapEdge(doc, { source: "b1", target: "done", sourceHandle: "out" });
    expect(doc.edges.map((e) => e.sourceHandle ?? "")).toEqual(["row:r1", "row:r2", "", "out"]);
    const afterCut = cutFolioMapEdges(doc, ["e_r1"]);
    expect(afterCut.edges.map((e) => e.id)).toEqual(["e_r2", "e_leg", afterCut.edges[2]!.id]);
    const pruned = pruneDanglingWeekFlowRowEdges(afterCut, formulas);
    expect(pruned.nodes.some((n) => n.id === "legacy")).toBe(true);
    expect(pruned.edges.some((e) => e.id === "e_leg")).toBe(true);
  });
});

describe("WF-BL: branch_links row→beat live projection (map↔sidecar sync)", () => {
  function blFormulas(
    links: Record<string, { next_question_id: string | null }>,
    withDraft = false
  ): ThoughtFormulasDocument {
    const questions = [
      wfQuestion("q1", "Gabriel", [
        { id: "r1", a: "psp", b: "tired", delta: 1, path: "data/a.dialogue" },
      ]),
      // Same `.dialogue` shared across questions (Shared ×2).
      wfQuestion("q2", "Gabriel", [
        { id: "r2", a: "psp", b: "mom", delta: 3, path: "data/a.dialogue" },
      ]),
      wfQuestion("q3", "Gabriel", [
        { id: "r3", a: "psp", b: "tired", delta: 2, path: "data/b.dialogue" },
      ]),
    ];
    if (withDraft) {
      // Half-filled row ⇒ draft tier: no `row:` handle is ever rendered.
      questions.push(
        wfQuestion("q4", "Gabriel", [
          { id: "r4", a: "psp", b: null, delta: 0, path: "data/c.dialogue" },
        ])
      );
    }
    const doc = wfDoc(questions);
    doc.branch_links = links;
    return doc;
  }

  function blMap(collapsedFirst = false, withQ4 = false): FolioMapDocument {
    return {
      version: 1,
      title: "BL",
      mode: "week_flow",
      nodes: [
        wfNode(
          "b1",
          "questionBeat",
          collapsedFirst ? { questionId: "q1", collapsed: true } : { questionId: "q1" }
        ),
        wfNode("b2", "questionBeat", { questionId: "q2" }),
        wfNode("b3", "questionBeat", { questionId: "q3" }),
        ...(withQ4 ? [wfNode("b4", "questionBeat", { questionId: "q4" })] : []),
        wfNode("gabDone", "milestone", { label: "Gab Done", gate: "gab" }),
      ],
      edges: [],
    };
  }
  function blMapWithGate(): FolioMapDocument {
    return blMap();
  }

  it("BL-01: one wire per owning row (Shared ×N) with branchlink: ids", () => {
    const formulas = blFormulas({ "data/a.dialogue": { next_question_id: "q3" } });
    const edges = projectWeekFlowBranchLinkEdges(blMap(), formulas);
    expect(edges.map((e) => e.id).sort()).toEqual([
      `${BRANCH_LINK_EDGE_PREFIX}b1:row:r1->b3`,
      `${BRANCH_LINK_EDGE_PREFIX}b2:row:r2->b3`,
    ]);
    const bySource = new Map(edges.map((e) => [e.source, e]));
    expect(bySource.get("b1")!.sourceHandle).toBe("row:r1");
    expect(bySource.get("b2")!.sourceHandle).toBe("row:r2");
    expect(edges.every((e) => e.projectedBranchLink?.dialoguePath === "data/a.dialogue")).toBe(true);
  });

  it("BL-02: dedupes against identical persisted triples (writer wins)", () => {
    const formulas = blFormulas({ "data/a.dialogue": { next_question_id: "q3" } });
    const map = blMap();
    map.edges.push({
      id: "e_legacy",
      source: "b1",
      sourceHandle: "row:r1",
      target: "b3",
    });
    const edges = projectWeekFlowBranchLinkEdges(map, formulas);
    expect(edges.map((e) => e.id)).toEqual([
      `${BRANCH_LINK_EDGE_PREFIX}b2:row:r2->b3`,
    ]);
  });

  it("BL-03: collapsed beats and draft rows remap onto the card `out` handle", () => {
    const formulas = blFormulas(
      {
        "data/a.dialogue": { next_question_id: "q3" },
        "data/c.dialogue": { next_question_id: "q3" },
      },
      true
    );
    const edges = projectWeekFlowBranchLinkEdges(blMap(true, true), formulas);
    expect(edges.find((e) => e.source === "b1")!.sourceHandle).toBe("out");
    expect(edges.find((e) => e.source === "b4")!.sourceHandle).toBe("out");
    expect(edges.find((e) => e.source === "b2")!.sourceHandle).toBe("row:r2");
  });

  it("BL-04: END (null), unknown targets and unmapped paths emit nothing", () => {
    const map = blMap();
    expect(
      projectWeekFlowBranchLinkEdges(map, blFormulas({
        "data/a.dialogue": { next_question_id: null },
      }))
    ).toEqual([]);
    expect(
      projectWeekFlowBranchLinkEdges(map, blFormulas({
        "data/a.dialogue": { next_question_id: "ghost" },
      }))
    ).toEqual([]);
    expect(
      projectWeekFlowBranchLinkEdges(map, blFormulas({
        "data/zzz.dialogue": { next_question_id: "q3" },
      }))
    ).toEqual([]);
  });

  it("BL-05: gate math traverses merged projected wires", () => {
    const formulas = blFormulas({ "data/a.dialogue": { next_question_id: "q3" } });
    const map = blMapWithGate();
    map.edges.push({ id: "e_b3_gate", source: "b3", target: "gabDone" });
    const rollups = computeWeekFlowGates(map, formulas, CAST);
    // b1/b2 reach gabDone ONLY through the projected b1/b2 → b3 wires.
    expect(rollups.gabDone!.beatIds.sort()).toEqual(["b1", "b2", "b3"]);
    expect(rollups.gabDone!.gab.min).toBe(1 + 3 + 2);
    expect(rollups.gabDone!.gab.max).toBe(1 + 3 + 2);
  });

  it("BL-06: projected wires never persist into .foliomap", () => {
    const formulas = blFormulas({ "data/a.dialogue": { next_question_id: "q3" } });
    const merged = mergeWeekFlowBranchLinkEdges(blMap(), formulas);
    expect(merged.edges.some((e) => e.id.startsWith(BRANCH_LINK_EDGE_PREFIX))).toBe(true);
    const json = serializeFolioMap(merged);
    expect(json).not.toContain(BRANCH_LINK_EDGE_PREFIX);
    expect(json).not.toContain("projectedBranchLink");
    // Round-trip of a normal doc is untouched by the new edge field.
    const plain = blMap();
    expect(serializeFolioMap(plain)).toContain('"edges": []');
    expect(parseFolioMap(serializeFolioMap(plain))).toEqual(plain);
  });
});
