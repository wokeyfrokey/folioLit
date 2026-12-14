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
import { buildCanvasGraph, type CanvasEdgeSpec } from "./canvas-graph";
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
  stateSingletons?: readonly string[];
  onOpenScriptSheet: (title: string) => void;
  onQuickInsert: (sourceNodeId: string, kind: QuickInsertKind) => void;
  onSpliceFunction?: (sourceNodeId: string, fn: ReflectedFunction) => void;
  onAddChoiceOption?: (hubNodeId: string) => void;
  onAddConditionBranch?: (conditionNodeId: string) => void;
  onJumpPortal?: (targetRaw: string) => void;
  onTestStoryLogic: () => void;
}

/** Deep enough that `Fit View` can show a whole multi-section tree at once. */
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 2.0;
const ZOOM_STEP = 1.25;

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

/**
 * Floating magnifier widget: zoom out / live percentage / zoom in / fit view.
 * Anchored bottom-left with >= 40px touch targets, above the canvas and beside
 * the bottom tool dock so nothing is ever obscured.
 */
export function CanvasZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onFitView,
  onResetZoom,
}: {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onResetZoom: () => void;
}) {
  const percent = Math.round(zoom * 100);
  return (
    <div
      role="group"
      aria-label="Canvas zoom controls"
      data-testid="mss-zoom-widget"
      className="mss-frosted mss-pill absolute bottom-4 left-4 z-30 flex items-center gap-1 border px-2 py-1.5 shadow-lg"
      style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
    >
      <span aria-hidden className="px-1 text-sm leading-none">
        🔍
      </span>
      <button
        type="button"
        aria-label="Zoom out canvas"
        title="Zoom out"
        onClick={onZoomOut}
        className="mss-pill flex min-h-[40px] min-w-[40px] items-center justify-center border text-sm font-bold active:opacity-70"
        style={{ borderColor: "var(--mss-border)" }}
      >
        −
      </button>
      <button
        type="button"
        aria-label={`Zoom level ${percent} percent (reset to 100%)`}
        title="Reset zoom to 100%"
        onClick={onResetZoom}
        data-testid="mss-zoom-readout"
        className="mss-pill min-h-[40px] min-w-[58px] border px-2 text-center font-mono text-xs font-semibold tabular-nums"
        style={{ borderColor: "var(--mss-border)" }}
      >
        {percent}%
      </button>
      <button
        type="button"
        aria-label="Zoom in canvas"
        title="Zoom in"
        onClick={onZoomIn}
        className="mss-pill flex min-h-[40px] min-w-[40px] items-center justify-center border text-sm font-bold active:opacity-70"
        style={{ borderColor: "var(--mss-border)" }}
      >
        +
      </button>
      <button
        type="button"
        aria-label="Fit dialogue tree to view"
        title="Fit View (Ctrl/Cmd + Shift + L)"
        onClick={onFitView}
        data-testid="mss-zoom-fit"
        className="mss-pill min-h-[40px] px-2.5 text-xs font-medium active:opacity-70"
        style={{
          background: "var(--mss-pill-choice-bg)",
          color: "var(--mss-pill-choice-ink)",
        }}
      >
        Fit View
      </button>
    </div>
  );
}

export function WhiteboardCanvas({
  activeFile,
  reflectedFunctions,
  stateSingletons,
  onOpenScriptSheet,
  onQuickInsert,
  onSpliceFunction,
  onAddChoiceOption,
  onAddConditionBranch,
  onJumpPortal,
  onTestStoryLogic,
}: WhiteboardCanvasProps) {
  const { screenToFlowPosition, fitView, zoomTo, getZoom } = useReactFlow();
  const { zoom } = useViewport();
  const [toolMode, setToolMode] = useState<"select" | "pan">("select");
  const [spacePressed, setSpacePressed] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<Node<StudioNodeData>[]>([]);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set()
  );

  useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) {
        return false;
      }
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable === true;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target)) {
        e.preventDefault();
        setSpacePressed(true);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        void fitView({ duration: 420, padding: 0.12 });
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        void zoomTo(clampZoom(getZoom() * ZOOM_STEP), { duration: 160 });
      } else if ((e.metaKey || e.ctrlKey) && e.key === "-") {
        e.preventDefault();
        void zoomTo(clampZoom(getZoom() / ZOOM_STEP), { duration: 160 });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    const onBlur = () => setSpacePressed(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [fitView, zoomTo, getZoom]);

  const toggleSection = useCallback((sectionUid: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionUid)) {
        next.delete(sectionUid);
      } else {
        next.add(sectionUid);
      }
      return next;
    });
  }, []);

  const graph = useMemo(
    () => buildCanvasGraph(activeFile, { collapsedSections }),
    [activeFile, collapsedSections]
  );

  const { nodes, edges } = useMemo(() => {
    const decorated: Node<StudioNodeData>[] = graph.nodes.map((spec) => ({
      id: spec.id,
      type: spec.type,
      position: spec.position,
      // Dialogue layout is derived from the AST, so beats stay put while the
      // writer drags the canvas itself; only notes are free-floating.
      draggable: spec.type === "sticky_note",
      data: {
        ...spec.data,
        onOpenScriptSheet,
        onQuickInsert,
        onToggleSection: toggleSection,
        onAddOption: onAddChoiceOption,
        onAddBranch: onAddConditionBranch,
        onJumpPortal,
      },
    }));

    const mappedEdges: Edge<TransitionEdgeData>[] = graph.edges.map(
      (spec: CanvasEdgeSpec) => ({
        id: spec.id,
        source: spec.source,
        target: spec.target,
        ...(spec.sourceHandle ? { sourceHandle: spec.sourceHandle } : {}),
        ...(spec.targetHandle ? { targetHandle: spec.targetHandle } : {}),
        type: "transition",
        data: {
          ...(spec.pillKind ? { pillKind: spec.pillKind } : {}),
          ...(spec.pillText ? { pillText: spec.pillText } : {}),
          ...(spec.isConvergence ? { isConvergence: true } : {}),
          onDropFunction: (sourceId: string, fnJson: string) => {
            try {
              const parsed = JSON.parse(fnJson) as ReflectedFunction;
              onSpliceFunction?.(sourceId, parsed);
            } catch {
              // Ignore malformed drag payload
            }
          },
        },
      })
    );

    return { nodes: [...decorated, ...stickyNotes], edges: mappedEdges };
  }, [
    graph,
    stickyNotes,
    onOpenScriptSheet,
    onQuickInsert,
    onSpliceFunction,
    onAddChoiceOption,
    onAddConditionBranch,
    onJumpPortal,
    toggleSection,
  ]);

  const handleAddSticky = useCallback(() => {
    const pos = screenToFlowPosition({ x: 400, y: 260 });
    setStickyNotes((prev) => [
      ...prev,
      {
        id: `sticky_${Date.now()}`,
        type: "sticky_note",
        position: pos,
        draggable: true,
        data: { label: "Writer note (never exported to .dialogue)" },
      },
    ]);
  }, [screenToFlowPosition]);

  const handleZoomIn = useCallback(() => {
    void zoomTo(clampZoom(getZoom() * ZOOM_STEP), { duration: 160 });
  }, [zoomTo, getZoom]);

  const handleZoomOut = useCallback(() => {
    void zoomTo(clampZoom(getZoom() / ZOOM_STEP), { duration: 160 });
  }, [zoomTo, getZoom]);

  const handleFit = useCallback(() => {
    void fitView({ duration: 420, padding: 0.12 });
  }, [fitView]);

  const isPanning = toolMode === "pan" || spacePressed;

  return (
    <div
      className={`relative h-full w-full flex-1 ${
        isPanning ? "mss-canvas-pan" : "mss-canvas-select"
      }`}
      style={{ background: "var(--mss-canvas-bg)" }}
    >
      <GameFunctionsDock
        functions={reflectedFunctions}
        stateSingletons={stateSingletons}
        onDragStartFunction={() => undefined}
      />

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={studioNodeTypes}
        edgeTypes={studioEdgeTypes}
        onNodeDoubleClick={(_event, node) => {
          if (node.type !== "title") {
            return;
          }
          const data = node.data as StudioNodeData;
          const sectionUid = node.id.replace(/^title_/, "");
          // Collapsed sections expand first; expanded ones open the Script Sheet.
          if (data.isExpanded === false) {
            toggleSection(sectionUid);
            return;
          }
          onOpenScriptSheet(String(data.title ?? data.label ?? ""));
        }}
        panOnDrag={isPanning ? true : [1, 2]}
        panOnScroll={!isPanning}
        panActivationKeyCode="Space"
        selectionOnDrag={false}
        minZoom={ZOOM_MIN}
        maxZoom={ZOOM_MAX}
        defaultEdgeOptions={{ type: "transition" }}
        nodesDraggable
        nodesConnectable={false}
        elementsSelectable
        fitView
        fitViewOptions={{ padding: 0.12, includeHiddenNodes: false }}
        proOptions={{ hideAttribution: true }}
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
          position="bottom-right"
          style={{
            background: "var(--mss-surface-elevated)",
            border: "1px solid var(--mss-border)",
            borderRadius: 12,
          }}
        />
      </ReactFlow>

      <CanvasZoomControls
        zoom={zoom}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onFitView={handleFit}
        onResetZoom={() => void zoomTo(1, { duration: 200 })}
      />

      {/* Floating Bottom Canvas Dock */}
      <div
        className="mss-frosted mss-pill absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100vw-20rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto border px-3 py-1.5 shadow-lg whitespace-nowrap"
        style={{
          borderColor: "var(--mss-border)",
          color: "var(--mss-ink)",
        }}
      >
        <button
          type="button"
          aria-label="Select tool"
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
          aria-label="Pan tool"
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
          aria-label="Fit dialogue tree to view"
          onClick={handleFit}
          className="mss-pill px-2.5 py-1 text-xs font-medium"
        >
          ⤢ Fit View
        </button>
        <button
          type="button"
          aria-label="Expand all sections"
          onClick={() => setCollapsedSections(new Set())}
          className="mss-pill px-2.5 py-1 text-xs font-medium"
        >
          ⤵ Expand All
        </button>
        <button
          type="button"
          aria-label="Add sticky note"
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
