/**
 * `.foliomap` core-module contract: deterministic round-trips, tolerant
 * parsing, reference-sync helpers, and the guarantee that macro-planning
 * data can never leak into `.dialogue` CST handling.
 */
import { describe, expect, it } from "vitest";
import {
  createEmptyFolioMap,
  dropRefsInFolioMap,
  findMissingFolioMapRefs,
  isFolioMapPath,
  nextFolioMapId,
  parseFolioMap,
  renameRefInFolioMap,
  serializeFolioMap,
  type FolioMapDocument,
} from "@core/foliomap";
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
    expect(serializeFolioMap(empty)).toBe(
      '{\n  "version": 1,\n  "title": "Story Map",\n  "nodes": [],\n  "edges": []\n}\n'
    );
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
