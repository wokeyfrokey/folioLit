import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  useReactFlow,
  useViewport,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { ScriptFileAST } from "@core/ast/narrative-ast";
import type { ReflectedFunction } from "@core/ast/schema-contract";
import {
  studioNodeTypes,
  type QuickInsertKind,
  type StudioNodeData,
} from "./nodes/CustomNodes";
import { studioEdgeTypes, type TransitionEdgeData } from "./edges/TransitionEdge";
import { GameFunctionsDock } from "./function-dock/GameFunctionsDock";

export interface WhiteboardCanvasProps {
  activeFile: ScriptFileAST | null;
  reflectedFunctions: readonly ReflectedFunction[];
  onOpenScriptSheet: (title: string) => void;
  onQuickInsert: (sourceNodeId: string, kind: QuickInsertKind) => void;
  onSpliceFunction?: (sourceNodeId: string, fn: ReflectedFunction) => void;
  onTestStoryLogic: () => void;
}

export function WhiteboardCanvas({
  activeFile,
  reflectedFunctions,
  onOpenScriptSheet,
  onQuickInsert,
  onSpliceFunction,
  onTestStoryLogic,
}: WhiteboardCanvasProps) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const { zoom } = useViewport();
  const [toolMode, setToolMode] = useState<"select" | "pan">("select");
  const [spacePressed, setSpacePressed] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<Node<StudioNodeData>[]>([]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(true);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        void fitView({ duration: 420 });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [fitView]);

  const { nodes, edges } = useMemo(() => {
    if (!activeFile) {
      return { nodes: stickyNotes, edges: [] as Edge<TransitionEdgeData>[] };
    }

    const builtNodes: Node<StudioNodeData>[] = [];
    const builtEdges: Edge<TransitionEdgeData>[] = [];

    activeFile.sections.forEach((section, sIdx) => {
      const baseY = sIdx * 220;
      const titleId = `title_${section.uid}`;
      builtNodes.push({
        id: titleId,
        type: "title",
        position: { x: 40, y: baseY },
        data: {
          label: section.title,
          title: section.title,
          onOpenSheet: onOpenScriptSheet,
        },
      });

      let prevId = titleId;
      section.body.forEach((beat, bIdx) => {
        const nodeId = beat.uid;
        const pos = { x: 320 + bIdx * 400, y: baseY };

        if (beat.kind === "dialogue_line") {
          builtNodes.push({
            id: nodeId,
            type: "dialogue_line",
            position: pos,
            data: {
              label: beat.text,
              speaker: beat.speaker,
              expression: beat.tags.find((t) => t.key === "expression" || t.key === "expr")?.value,
              text: beat.text,
              onQuickInsert,
            },
          });
        } else if (beat.kind === "choice_hub") {
          builtNodes.push({
            id: nodeId,
            type: "choice_hub",
            position: pos,
            data: {
              label: "Choice",
              options: beat.options.map((o) => o.text),
            },
          });
        } else if (beat.kind === "condition") {
          builtNodes.push({
            id: nodeId,
            type: "condition",
            position: pos,
            data: {
              label: beat.branches[0]?.conditionExpr || "if",
              conditionExpr: beat.branches[0]?.conditionExpr || "if ...",
            },
          });
        } else if (beat.kind === "function_call") {
          builtNodes.push({
            id: nodeId,
            type: "function_call",
            position: pos,
            data: {
              label: beat.span.rawText.trim(),
              functionExpr: beat.span.rawText.trim(),
            },
          });
        } else if (beat.kind === "portal_jump") {
          builtNodes.push({
            id: nodeId,
            type: "portal_jump",
            position: pos,
            data: {
              label: beat.targetRaw,
              targetRaw: beat.targetRaw,
            },
          });
        } else if (beat.kind === "end_terminal") {
          builtNodes.push({
            id: nodeId,
            type: "end_terminal",
            position: pos,
            data: { label: beat.span.rawText.trim() || "=> END" },
          });
        }

        builtEdges.push({
          id: `edge_${prevId}_${nodeId}`,
          source: prevId,
          target: nodeId,
          type: "transition",
          data: {
            ...(beat.kind === "choice_hub"
              ? { pillKind: "CHOICE" as const }
              : beat.kind === "condition"
                ? { pillKind: "IF" as const }
                : beat.kind === "function_call"
                  ? { pillKind: "DO" as const }
                  : {}),
            onDropFunction: (sourceId: string, fnJson: string) => {
              try {
                const parsed = JSON.parse(fnJson) as ReflectedFunction;
                onSpliceFunction?.(sourceId, parsed);
              } catch {
                // Ignore malformed drag payload
              }
            },
          },
        });
        prevId = nodeId;
      });
    });

    return {
      nodes: [...builtNodes, ...stickyNotes],
      edges: builtEdges,
    };
  }, [activeFile, stickyNotes, onOpenScriptSheet, onQuickInsert]);

  const handleAddSticky = useCallback(() => {
    const pos = screenToFlowPosition({ x: 400, y: 260 });
    setStickyNotes((prev) => [
      ...prev,
      {
        id: `sticky_${Date.now()}`,
        type: "sticky_note",
        position: pos,
        data: { label: "Writer note (never exported to .dialogue)" },
      },
    ]);
  }, [screenToFlowPosition]);

  const isPanning = toolMode === "pan" || spacePressed;

  return (
    <div
      className="relative h-full w-full flex-1"
      style={{ background: "var(--mss-canvas-bg)" }}
    >
      <GameFunctionsDock
        functions={reflectedFunctions}
        onDragStartFunction={() => undefined}
      />

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={studioNodeTypes}
        edgeTypes={studioEdgeTypes}
        panOnDrag={isPanning}
        selectionOnDrag={!isPanning}
        minZoom={0.25}
        maxZoom={2.0}
        fitView
      >
        {zoom >= 0.45 && (
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1.5}
            color="var(--mss-dot-grid)"
          />
        )}
        <MiniMap
          pannable
          zoomable
          style={{
            background: "var(--mss-surface-elevated)",
            border: "1px solid var(--mss-border)",
            borderRadius: 12,
          }}
        />
      </ReactFlow>

      {/* Floating Bottom Canva Dock */}
      <div
        className="mss-frosted mss-pill absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto border px-3 py-1.5 shadow-lg whitespace-nowrap"
        style={{
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <button
          type="button"
          onClick={() => setToolMode("select")}
          className="mss-pill px-2.5 py-1 text-xs font-medium"
          style={
            toolMode === "select"
              ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
              : undefined
          }
        >
          Select (V)
        </button>
        <button
          type="button"
          onClick={() => setToolMode("pan")}
          className="mss-pill px-2.5 py-1 text-xs font-medium"
          style={
            toolMode === "pan"
              ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
              : undefined
          }
        >
          Pan (H)
        </button>
        <button
          type="button"
          onClick={() => void fitView({ duration: 420 })}
          className="mss-pill px-2.5 py-1 text-xs font-medium"
        >
          Tidy Layout
        </button>
        <button
          type="button"
          onClick={handleAddSticky}
          className="mss-pill px-2.5 py-1 text-xs font-medium"
        >
          📝 Sticky Note
        </button>
        <button
          type="button"
          onClick={onTestStoryLogic}
          className="mss-pill px-3 py-1 text-xs font-semibold"
          style={{
            background: "var(--mss-pill-pos-bg)",
            color: "var(--mss-pill-pos-ink)",
          }}
        >
          ▶ Test Story Logic
        </button>
      </div>
    </div>
  );
}
