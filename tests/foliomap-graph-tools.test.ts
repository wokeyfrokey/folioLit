/**
 * Story Map (`.foliomap`) graph-editing helpers & history contract:
 * - Multiple connections per handle & exact-tuple duplicate blocking
 * - `sourceHandle` / `targetHandle` parse/serialize round-trips & backward compatibility
 * - Deterministic symmetric parallel edge offsets
 * - Edge cutting without deleting connected nodes
 * - Copy/paste cloning internal edges only, remapping IDs, grid-snapped offsets,
 *   and keeping missing portal references intact
 * - Atomic deletion of selected nodes (+ incident edges) and selected edges
 * - Cut-stroke polyline intersection geometry
 * - Per-map Undo/Redo restoration via FolioMapHistoryEngine
 */
import { describe, expect, it } from "vitest";
import {
  addFolioMapEdge,
  computeParallelEdgeOffsets,
  copyFolioMapSelection,
  createEmptyFolioMap,
  cutFolioMapEdges,
  deleteFolioMapSelection,
  dropRefsInFolioMap,
  findMissingFolioMapRefs,
  parseFolioMap,
  pasteFolioMapClipboard,
  polylinesIntersect,
  renameRefInFolioMap,
  segmentsIntersect,
  serializeFolioMap,
  type FolioMapDocument,
} from "@core/foliomap";
import { FolioMapHistoryEngine } from "@studio/hooks/useFolioMapHistory";
import {
  computeSugiyamaLayout,
  layoutOverlaps,
} from "@studio/whiteboard/layout/sugiyama-layout";

function makeSampleDoc(): FolioMapDocument {
  return {
    version: 1,
    title: "Act 1 Map",
    nodes: [
      {
        id: "node_note_1",
        type: "note",
        position: { x: 100, y: 100 },
        data: { text: "Opening hook" },
      },
      {
        id: "node_file_1",
        type: "dialogueFile",
        position: { x: 400, y: 100 },
        data: { label: "intro.dialogue", path: "src/data/dialogue/intro.dialogue" },
      },
      {
        id: "node_folder_1",
        type: "dialogueFolder",
        position: { x: 700, y: 200 },
        data: { label: "week_1", path: "src/data/dialogue/week_1" },
      },
    ],
    edges: [],
  };
}

describe("foliomap graph editing tools", () => {
  it("allows multiple connections per handle, reverse edges, and distinct-handle parallel edges while blocking exact duplicates", () => {
    let doc = makeSampleDoc();
    // Fan-out from note right handle to both file and folder portals
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_folder_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    // Exact duplicate is blocked (returns identical reference)
    const dup = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    expect(dup).toBe(doc);

    // Opposite-direction edge between the same pair is allowed
    doc = addFolioMapEdge(doc, {
      source: "node_file_1",
      target: "node_note_1",
      sourceHandle: "left",
      targetHandle: "right",
    });
    // Parallel edge using different handle combination is allowed
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "left",
      targetHandle: "right",
      label: "alt path",
    });
    // Self-loop and missing endpoint are blocked
    expect(
      addFolioMapEdge(doc, {
        source: "node_note_1",
        target: "node_note_1",
        sourceHandle: "right",
        targetHandle: "left",
      })
    ).toBe(doc);
    expect(
      addFolioMapEdge(doc, {
        source: "node_note_1",
        target: "node_ghost",
        sourceHandle: "right",
        targetHandle: "left",
      })
    ).toBe(doc);

    expect(doc.edges).toHaveLength(4);

    // Round-trip preserves sourceHandle, targetHandle, and label deterministically
    const serialized = serializeFolioMap(doc);
    const reparsed = parseFolioMap(serialized);
    expect(reparsed).toEqual(doc);
    expect(serializeFolioMap(reparsed)).toBe(serialized);
  });

  it("omits sourceHandle and targetHandle during serialization when absent (backward compatibility)", () => {
    const legacy: FolioMapDocument = {
      ...makeSampleDoc(),
      edges: [{ id: "edge_1", source: "node_note_1", target: "node_file_1" }],
    };
    const raw = serializeFolioMap(legacy);
    expect(raw).not.toContain("sourceHandle");
    expect(raw).not.toContain("targetHandle");
  });

  it("computes deterministic symmetric offsets for 1, 2, and 3 parallel edges", () => {
    const single = computeParallelEdgeOffsets([
      { id: "e1", source: "a", target: "b" },
    ]);
    expect(single.get("e1")?.offset).toBe(0);

    const pair = computeParallelEdgeOffsets(
      [
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "b", target: "a" },
      ],
      28
    );
    expect(pair.get("e1")?.offset).toBe(-14);
    expect(pair.get("e2")?.offset).toBe(14);

    const trio = computeParallelEdgeOffsets(
      [
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "a", target: "b", sourceHandle: "left", targetHandle: "right" },
        { id: "e3", source: "b", target: "a" },
      ],
      28
    );
    expect(trio.get("e1")?.offset).toBe(-28);
    expect(trio.get("e2")?.offset).toBe(0);
    expect(trio.get("e3")?.offset).toBe(28);
  });

  it("cuts edges between notes, file portals, and folder portals without deleting nodes", () => {
    let doc = makeSampleDoc();
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_file_1",
      target: "node_folder_1",
      sourceHandle: "right",
      targetHandle: "left",
    });

    const cutOne = cutFolioMapEdges(doc, ["edge_1"]);
    expect(cutOne.nodes).toEqual(doc.nodes);
    expect(cutOne.edges.map((e) => e.id)).toEqual(["edge_2"]);

    // No-op cut returns identical reference
    expect(cutFolioMapEdges(cutOne, ["edge_missing"])).toBe(cutOne);
  });

  it("detects segment and polyline intersections accurately for drag-slice cutting", () => {
    expect(
      segmentsIntersect(
        { x: 0, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
        { x: 100, y: 0 }
      )
    ).toBe(true);
    expect(
      segmentsIntersect(
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 20 },
        { x: 100, y: 20 }
      )
    ).toBe(false);
    // Collinear overlap counts as intersection
    expect(
      segmentsIntersect(
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 25, y: 0 },
        { x: 75, y: 0 }
      )
    ).toBe(true);

    const curvedEdge = [
      { x: 100, y: 100 },
      { x: 200, y: 140 },
      { x: 300, y: 100 },
    ];
    expect(
      polylinesIntersect(
        [
          { x: 190, y: 80 },
          { x: 210, y: 180 },
        ],
        curvedEdge
      )
    ).toBe(true);
    expect(
      polylinesIntersect(
        [
          { x: 10, y: 10 },
          { x: 40, y: 40 },
        ],
        curvedEdge
      )
    ).toBe(false);
  });

  it("copies and pastes selected nodes + internal edges only, remapping IDs and preserving missing portal refs", () => {
    let doc = makeSampleDoc();
    // Internal edge between note_1 and file_1
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
      label: "internal",
    });
    // External edge from selected file_1 to unselected folder_1
    doc = addFolioMapEdge(doc, {
      source: "node_file_1",
      target: "node_folder_1",
      sourceHandle: "right",
      targetHandle: "left",
      label: "external",
    });

    const clip = copyFolioMapSelection(
      doc,
      new Set(["node_note_1", "node_file_1"])
    );
    expect(clip.nodes.map((n) => n.id)).toEqual(["node_note_1", "node_file_1"]);
    // Only the internal edge is captured
    expect(clip.edges).toHaveLength(1);
    expect(clip.edges[0]?.label).toBe("internal");

    // Mutate clipboard source after copy should not mutate doc
    (clip.nodes[0]!.data as { text: string }).text = "Cloned note";

    const pasted = pasteFolioMapClipboard(doc, clip, {
      offsetX: 32,
      offsetY: 32,
      grid: 16,
    });
    expect(pasted.pastedNodeIds).toHaveLength(2);
    expect(pasted.pastedEdgeIds).toHaveLength(1);
    expect(pasted.doc.nodes).toHaveLength(5);
    expect(pasted.doc.edges).toHaveLength(3);

    const [pNoteId, pFileId] = pasted.pastedNodeIds;
    expect(pNoteId).not.toBe("node_note_1");
    expect(pFileId).not.toBe("node_file_1");

    const pNote = pasted.doc.nodes.find((n) => n.id === pNoteId)!;
    const pFile = pasted.doc.nodes.find((n) => n.id === pFileId)!;
    // 100 + 32 = 132 -> snapped to 16px grid = 128; 400 + 32 = 432
    expect(pNote.position).toEqual({ x: 128, y: 128 });
    expect(pFile.position).toEqual({ x: 432, y: 128 });
    // Portal reference cloned cleanly (same path/label, distinct map node ID)
    expect(pFile.data).toEqual({
      label: "intro.dialogue",
      path: "src/data/dialogue/intro.dialogue",
    });

    const pEdge = pasted.doc.edges.find((e) => e.id === pasted.pastedEdgeIds[0])!;
    expect(pEdge.source).toBe(pNoteId);
    expect(pEdge.target).toBe(pFileId);
    expect(pEdge.sourceHandle).toBe("right");
    expect(pEdge.targetHandle).toBe("left");
    expect(pEdge.label).toBe("internal");

    // External edge remains untouched on the original file_1 -> folder_1 pair
    const ext = pasted.doc.edges.find((e) => e.label === "external")!;
    expect(ext.source).toBe("node_file_1");
    expect(ext.target).toBe("node_folder_1");

    // If the underlying file is missing, both original and pasted portals flag cleanly
    const missing = findMissingFolioMapRefs(pasted.doc, new Set(), new Set());
    expect(missing).toContain("node_file_1");
    expect(missing).toContain(pFileId);
  });

  it("deletes selected edges without touching nodes, and deletes selected nodes with incident edges", () => {
    let doc = makeSampleDoc();
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_file_1",
      target: "node_folder_1",
      sourceHandle: "right",
      targetHandle: "left",
    });

    // Edge-only delete preserves all nodes
    const edgeOnly = deleteFolioMapSelection(doc, [], ["edge_1"]);
    expect(edgeOnly.nodes).toHaveLength(3);
    expect(edgeOnly.edges.map((e) => e.id)).toEqual(["edge_2"]);

    // Node delete removes node_file_1 and BOTH incident edges
    const nodeDel = deleteFolioMapSelection(doc, ["node_file_1"], []);
    expect(nodeDel.nodes.map((n) => n.id)).toEqual([
      "node_note_1",
      "node_folder_1",
    ]);
    expect(nodeDel.edges).toEqual([]);
  });

  it("restores cuts, pastes, and deletions cleanly via FolioMapHistoryEngine", () => {
    const history = new FolioMapHistoryEngine();
    const mapPath = "src/data/dialogue/story.foliomap";

    const s0 = addFolioMapEdge(makeSampleDoc(), {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    // Cut
    const s1 = cutFolioMapEdges(s0, ["edge_1"]);
    history.record(mapPath, s0);
    // Paste
    const clip = copyFolioMapSelection(s1, new Set(["node_note_1"]));
    const s2 = pasteFolioMapClipboard(s1, clip).doc;
    history.record(mapPath, s1);
    // Delete
    const s3 = deleteFolioMapSelection(s2, ["node_file_1"], []);
    history.record(mapPath, s2);

    const u1 = history.undo(mapPath, s3)!;
    expect(u1).toEqual(s2);
    const u2 = history.undo(mapPath, u1)!;
    expect(u2).toEqual(s1);
    const u3 = history.undo(mapPath, u2)!;
    expect(u3).toEqual(s0);
    expect(u3.edges).toHaveLength(1);

    const r1 = history.redo(mapPath, u3)!;
    expect(r1).toEqual(s1);
  });

  it("lays out multi-edge story maps via computeSugiyamaLayout without error", async () => {
    let doc = makeSampleDoc();
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "left",
      targetHandle: "right",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_file_1",
      target: "node_note_1",
      sourceHandle: "left",
      targetHandle: "right",
    });
    const layout = await computeSugiyamaLayout(
      doc.nodes.map((n) => ({ id: n.id, width: 240, height: 64 })),
      doc.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
      }))
    );
    expect(Object.keys(layout).sort()).toEqual([
      "node_file_1",
      "node_folder_1",
      "node_note_1",
    ]);
  });

  it("applies progressive grid-snapped offsets on repeated pastes and pastes missing portals safely into an empty map", () => {
    const source = makeSampleDoc();
    const clip = copyFolioMapSelection(source, new Set(["node_note_1", "node_file_1"]));
    let doc = source;
    const pastedPositions: Array<{ x: number; y: number }> = [];

    for (let step = 1; step <= 3; step++) {
      const offset = 32 * step;
      const res = pasteFolioMapClipboard(doc, clip, {
        offsetX: offset,
        offsetY: offset,
        grid: 16,
      });
      doc = res.doc;
      const pastedNote = doc.nodes.find((n) => n.id === res.pastedNodeIds[0])!;
      pastedPositions.push(pastedNote.position);
    }

    // 100 + 32/64/96 snapped to 16px grid -> 128, 160, 192
    expect(pastedPositions).toEqual([
      { x: 128, y: 128 },
      { x: 160, y: 160 },
      { x: 192, y: 192 },
    ]);

    // Paste into a brand-new empty canvas whose referenced portal path does not exist.
    const empty = createEmptyFolioMap("Empty");
    const intoEmpty = pasteFolioMapClipboard(empty, clip);
    expect(intoEmpty.doc.nodes).toHaveLength(2);
    const missing = findMissingFolioMapRefs(intoEmpty.doc, new Set(), new Set());
    expect(missing).toEqual([intoEmpty.pastedNodeIds[1]]);
  });

  it("keeps duplicated file and folder portal nodes synced across rename, delete, and missing-ref checks", () => {
    let doc = makeSampleDoc();
    // Duplicate file portal and folder portal so 2 map nodes point to each path.
    const clip = copyFolioMapSelection(
      doc,
      new Set(["node_file_1", "node_folder_1"])
    );
    const pasted = pasteFolioMapClipboard(doc, clip);
    doc = pasted.doc;
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: pasted.pastedNodeIds[0]!,
      sourceHandle: "right",
      targetHandle: "left",
    });

    // Renaming updates BOTH original and pasted file portals.
    const renamed = renameRefInFolioMap(
      doc,
      "src/data/dialogue/intro.dialogue",
      "src/data/dialogue/opening.dialogue",
      "opening.dialogue"
    );
    const filePortals = renamed.nodes.filter((n) => n.type === "dialogueFile");
    expect(filePortals).toHaveLength(2);
    for (const portal of filePortals) {
      expect(portal.data).toEqual({
        label: "opening.dialogue",
        path: "src/data/dialogue/opening.dialogue",
      });
    }

    // Missing-ref check flags ALL copies when the underlying path is absent.
    const missingFiles = findMissingFolioMapRefs(
      renamed,
      new Set(),
      new Set(["src/data/dialogue/week_1"])
    );
    expect(missingFiles).toHaveLength(2);

    // Deleting a file ref drops ALL copies and prunes incident edges cleanly.
    const dropped = dropRefsInFolioMap(
      renamed,
      "src/data/dialogue/opening.dialogue",
      false
    );
    expect(dropped.nodes.filter((n) => n.type === "dialogueFile")).toHaveLength(0);
    expect(dropped.edges).toHaveLength(0);
    expect(dropped.nodes.find((n) => n.id === "node_note_1")).toBeDefined();

    // Deleting a folder ref drops BOTH folder portal copies.
    const droppedFolder = dropRefsInFolioMap(
      dropped,
      "src/data/dialogue/week_1",
      true
    );
    expect(droppedFolder.nodes.map((n) => n.id)).toEqual(["node_note_1"]);
  });

  it("produces finite, non-overlapping Sugiyama layouts for empty, single, disconnected, and loose multi-edge maps", async () => {
    // (a) Empty map
    const emptyLayout = await computeSugiyamaLayout([], []);
    expect(emptyLayout).toEqual({});

    // (b) Single node
    const singleLayout = await computeSugiyamaLayout(
      [{ id: "only", width: 240, height: 104 }],
      []
    );
    expect(Number.isFinite(singleLayout.only?.x)).toBe(true);
    expect(Number.isFinite(singleLayout.only?.y)).toBe(true);

    // (c) Disconnected floating notes alongside a connected subgraph + (d) parallel/reverse multi-edges
    let doc = makeSampleDoc();
    doc.nodes.push({
      id: "node_note_2",
      type: "note",
      position: { x: 0, y: 0 },
      data: { text: "Floating note" },
    });
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "right",
      targetHandle: "left",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_file_1",
      target: "node_note_1",
      sourceHandle: "left",
      targetHandle: "right",
    });
    doc = addFolioMapEdge(doc, {
      source: "node_note_1",
      target: "node_file_1",
      sourceHandle: "left",
      targetHandle: "right",
    });

    // Mirrors FolioMapCanvas handleAutoArrange passing null handles for loose-mode safety.
    const layout = await computeSugiyamaLayout(
      doc.nodes.map((n) => ({
        id: n.id,
        width: 240,
        height: n.type === "note" ? 104 : 48,
      })),
      doc.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: null,
        targetHandle: null,
      }))
    );

    expect(Object.keys(layout).sort()).toEqual([
      "node_file_1",
      "node_folder_1",
      "node_note_1",
      "node_note_2",
    ]);
    for (const placed of Object.values(layout)) {
      expect(Number.isFinite(placed.x)).toBe(true);
      expect(Number.isFinite(placed.y)).toBe(true);
    }
    expect(layoutOverlaps(layout)).toEqual([]);
  });
});
