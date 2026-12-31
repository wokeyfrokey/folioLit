import { describe, expect, it } from "vitest";
import {
  parseDialogueFile,
  registerGodotNathanHoadDialect,
} from "@drivers/dialects/godot-nathan-hoad";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import { buildCanvasGraph } from "@studio/whiteboard/canvas-graph";
import { computeSugiyamaLayout } from "@studio/whiteboard/layout/sugiyama-layout";
import {
  resolveLiveNodeCenter,
  type LiveNavigationLookup,
  type LiveNavigationNode,
} from "@studio/whiteboard/toc-navigation";

registerGodotNathanHoadDialect(undefined, true);

let sequence = 0;
function parse(source: string): ScriptFileAST {
  sequence += 1;
  return parseDialogueFile({
    fileId: `file_toc_${sequence}`,
    folderId: "default",
    folderSlug: "",
    fileName: `Toc${sequence}.dialogue`,
    repoPath: `dialogue/Toc${sequence}.dialogue`,
    baseBlobSha: null,
    rawText: source,
  });
}

function lookupOf(
  userNodes: LiveNavigationNode[],
  internals: Record<
    string,
    { measured?: { width: number; height: number }; internals?: { positionAbsolute?: { x: number; y: number } } }
  > = {}
): LiveNavigationLookup {
  return {
    getNode: (id) => userNodes.find((node) => node.id === id),
    getNodes: () => userNodes,
    getInternalNode: (id) => internals[id],
  };
}

describe("TOC live navigation target resolution", () => {
  it("uses post-Sugiyama live coordinates and measured height, not pre-layout graph coordinates", async () => {
    const file = parse(
      ["~ start", "\tJas: first line", "\tParent: second line", "\t=> END", ""].join("\n")
    );
    const graph = buildCanvasGraph(file);
    const target = graph.nodes.find(
      (node) => node.type === "dialogue_line" && node.data.label === "first line"
    )!;
    expect(target).toBeTruthy();

    const layout = await computeSugiyamaLayout(
      graph.nodes.map((node) => ({
        id: node.id,
        width: node.width,
        height: node.height,
      })),
      graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
      }))
    );
    const placed = layout[target.id]!;
    expect(
      placed.x !== target.position.x || placed.y !== target.position.y
    ).toBe(true);

    // The rendered card grew past the layout estimate after wrapping.
    const measuredHeight = target.height + 96;
    const liveNode: LiveNavigationNode = {
      id: target.id,
      position: { x: placed.x, y: placed.y },
      width: target.width,
      height: target.height,
      measured: { width: target.width, height: measuredHeight },
      data: target.data,
    };
    const center = resolveLiveNodeCenter(
      lookupOf([liveNode], {
        [target.id]: {
          measured: { width: target.width, height: measuredHeight },
          internals: {
            positionAbsolute: { x: placed.x, y: placed.y },
          },
        },
      }),
      target.id
    )!;

    expect(center.nodeId).toBe(target.id);
    expect(center.x).toBe(placed.x + target.width / 2);
    expect(center.y).toBe(placed.y + measuredHeight / 2);
    // The stale deterministic layout center must not be what the TOC jumps to.
    expect(center.x).not.toBe(target.position.x + target.width / 2);
    expect(center.y).not.toBe(target.position.y + target.height / 2);
  });

  it("resolves an inner dialogue-row uid to its grouped card's live node", () => {
    const file = parse(
      ["~ start", "\tJas: one", "\tJas: two", "\tJas: three", "\t=> END", ""].join("\n")
    );
    const graph = buildCanvasGraph(file);
    const card = graph.nodes.find((node) => (node.data.beats?.length ?? 0) === 3)!;
    const innerUid = card.data.beats![1]!.uid;
    expect(innerUid).not.toBe(card.id);

    const liveNode: LiveNavigationNode = {
      id: card.id,
      position: { x: 420, y: 180 },
      width: card.width,
      height: card.height,
      data: card.data,
    };
    const center = resolveLiveNodeCenter(lookupOf([liveNode]), innerUid)!;

    expect(center.nodeId).toBe(card.id);
    expect(center.x).toBe(420 + card.width / 2);
    expect(center.y).toBe(180 + card.height / 2);
  });

  it("returns null until the target card exists in React Flow's live node store", () => {
    expect(resolveLiveNodeCenter(lookupOf([]), "not_rendered")).toBeNull();
  });
});
