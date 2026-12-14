import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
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
import { FunctionParamConfigurator } from "./function-dock/FunctionParamConfigurator";
import { parseCallExpression } from "@core/reflection/typed-params";

export interface WhiteboardCanvasProps {
  activeFile: ScriptFileAST | null;
  reflectedFunctions: readonly ReflectedFunction[];
  stateSingletons?: readonly string[];
  onOpenScriptSheet: (title: string) => void;
  onQuickInsert: (sourceNodeId: string, kind: QuickInsertKind) => void;
  onSpliceFunction?: (
    sourceNodeId: string,
    fn: ReflectedFunction,
    callExpression?: string,
    position?: "before" | "after"
  ) => void;
  /** Re-applies the configurator's call expression to an existing `do` beat. */
  onReplaceFunction?: (beatUid: string, callExpression: string) => void;
  onAddChoiceOption?: (hubNodeId: string) => void;
  onAddConditionBranch?: (conditionNodeId: string) => void;
  onAddConditionBranchOfType?: (
    conditionNodeId: string,
    keyword: "elif" | "else"
  ) => void;
  onRemoveConditionBranch?: (conditionNodeId: string, branchIndex: number) => void;
  onEditConditionBranch?: (
    conditionNodeId: string,
    branchIndex: number,
    expr: string
  ) => void;
  /** Autocomplete hints for condition expressions (reflected state/flags). */
  conditionHints?: readonly string[];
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
      className="mss-frosted mss-pill absolute bottom-20 left-4 z-30 flex items-center gap-1 border px-2 py-1.5 shadow-lg"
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

function WhiteboardCanvasInner({
  activeFile,
  reflectedFunctions,
  stateSingletons,
  onOpenScriptSheet,
  onQuickInsert,
  onSpliceFunction,
  onReplaceFunction,
  onAddChoiceOption,
  onAddConditionBranch,
  onAddConditionBranchOfType,
  onRemoveConditionBranch,
  onEditConditionBranch,
  conditionHints,
  onJumpPortal,
  onTestStoryLogic,
}: WhiteboardCanvasProps) {
  const { screenToFlowPosition, fitView, zoomTo, getZoom } = useReactFlow();
  const { zoom } = useViewport();
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [toolMode, setToolMode] = useState<"select" | "pan">("select");
  const [spacePressed, setSpacePressed] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<Node<StudioNodeData>[]>([]);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set()
  );

  /**
   * Live HTML5 drag-and-drop state. `dropHint` is the glowing insertion hairline
   * between beat blocks; `pendingDrop` is the function awaiting parameter input.
   */
  const [dropHint, setDropHint] = useState<{
    nodeId: string;
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const [pendingDrop, setPendingDrop] = useState<{
    fn: ReflectedFunction;
    nodeId: string;
    args?: readonly string[];
    x: number;
    y: number;
    /** "insert" splices a new `do` line, "replace" edits the beat under the gear. */
    mode: "insert" | "replace";
    /** Which side of the anchor block the new line lands on. */
    position: "before" | "after";
  } | null>(null);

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
        onAddBranchOfType: onAddConditionBranchOfType,
        onRemoveBranch: onRemoveConditionBranch,
        onEditBranchCondition: onEditConditionBranch,
        conditionHints,
        onConfigureFunction: (nodeId: string) => {
          const spec = graph.nodes.find((n) => n.id === nodeId);
          const expr = String(spec?.data.functionExpr ?? "");
          const parsed = parseCallExpression(expr);
          if (!parsed) return;
          const reflected =
            reflectedFunctions.find(
              (f) => f.singleton === parsed.owner && f.name === parsed.name
            ) ??
            ({
              name: parsed.name,
              singleton: parsed.owner,
              role: "event-action",
              // Unknown to the reflection: expose the recorded literals as raw
              // parameters so every existing argument stays editable.
              params: parsed.args.map((_, i) => ({
                name: `arg${i}`,
                type: "Variant",
                defaultValue: parsed.args[i],
              })),
              returnType: "void",
              docComment: expr,
              isStatic: false,
            }) satisfies ReflectedFunction;
          setPendingDrop({
            fn: reflected,
            nodeId,
            args: parsed.args,
            x: 200,
            y: 120,
            mode: "replace",
            position: "after",
          });
        },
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
          onDropFunction: (
            sourceId: string,
            fnJson: string,
            point: { x: number; y: number }
          ) => {
            try {
              const parsed = JSON.parse(fnJson) as ReflectedFunction;
              const host = canvasHostRef.current;
              const hostRect = host?.getBoundingClientRect();
              // Route wire drops through the same typed configurator as block drops.
              setPendingDrop({
                fn: parsed,
                nodeId: sourceId,
                x: hostRect ? point.x - hostRect.left : point.x,
                y: hostRect ? point.y - hostRect.top : point.y,
                mode: "insert",
                position: "after",
              });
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
    onReplaceFunction,
    onAddChoiceOption,
    onAddConditionBranch,
    onAddConditionBranchOfType,
    onRemoveConditionBranch,
    onEditConditionBranch,
    conditionHints,
    reflectedFunctions,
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

  /**
   * Reads the `ReflectedFunction` payload a GAME FUNCTIONS pill carries, or null
   * for unrelated drags (files, notes) so they never light up an insert slot.
   */
  const readDragFunction = (e: React.DragEvent): ReflectedFunction | null => {
    if (!Array.from(e.dataTransfer.types).includes("application/mss-function")) {
      return null;
    }
    const raw = e.dataTransfer.getData("application/mss-function");
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ReflectedFunction;
    } catch {
      return null;
    }
  };

  /** Nearest beat node under the cursor, ignoring the wire hit-zone. */
  const resolveNodeUnder = (clientX: number, clientY: number): HTMLElement | null => {
    for (const el of document.elementsFromPoint(clientX, clientY)) {
      const node = el as HTMLElement;
      if (node.classList?.contains("react-flow__edge")) return null;
      if (node.classList?.contains("react-flow__node")) return node;
    }
    return null;
  };

  /**
   * While a pill hovers a beat block, park a glowing hairline on the half of the
   * block under the cursor: top edge inserts before, bottom edge after.
   */
  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes("application/mss-function")) return;
    const host = canvasHostRef.current;
    if (!host) return;
    const nodeEl = resolveNodeUnder(e.clientX, e.clientY);
    if (!nodeEl) {
      if (dropHint) setDropHint(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const nodeRect = nodeEl.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const lowerHalf = e.clientY > nodeRect.top + nodeRect.height / 2;
    setDropHint({
      nodeId: nodeEl.getAttribute("data-id") ?? "",
      top: (lowerHalf ? nodeRect.bottom : nodeRect.top) - hostRect.top,
      left: nodeRect.left - hostRect.left,
      width: nodeRect.width,
    });
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    const host = canvasHostRef.current;
    const fn = readDragFunction(e);
    if (!fn || !host) {
      setDropHint(null);
      return;
    }
    const nodeEl = resolveNodeUnder(e.clientX, e.clientY);
    setDropHint(null);
    if (!nodeEl) return;
    // A wire under the cursor is owned by the edge's own drop handler.
    e.preventDefault();
    e.stopPropagation();
    const nodeId = nodeEl.getAttribute("data-id") ?? "";
    const hostRect = host.getBoundingClientRect();
    const nodeRect = nodeEl.getBoundingClientRect();
    // Cursor in the lower half → land after the block, upper half → before it.
    const lowerHalf = e.clientY > nodeRect.top + nodeRect.height / 2;
    setPendingDrop({
      fn,
      nodeId,
      x: e.clientX - hostRect.left,
      y: e.clientY - hostRect.top,
      mode: "insert",
      position: lowerHalf ? "after" : "before",
    });
  };

  return (
    <div
      ref={canvasHostRef}
      onDragOver={handleCanvasDragOver}
      onDragLeave={() => setDropHint(null)}
      onDrop={handleCanvasDrop}
      className={`relative h-full w-full flex-1 ${
        isPanning ? "mss-canvas-pan" : "mss-canvas-select"
      }`}
      style={{ background: "var(--mss-canvas-bg)" }}
    >
      {dropHint && (
        <div
          aria-hidden
          data-testid="mss-drop-indicator"
          className="mss-drop-indicator pointer-events-none absolute z-30 h-0.5 rounded-full"
          style={{
            top: dropHint.top,
            left: dropHint.left,
            width: dropHint.width,
            background: "var(--mss-cta)",
            boxShadow: "0 0 12px 2px var(--mss-cta)",
          }}
        />
      )}

      {pendingDrop && (
        <FunctionParamConfigurator
          fn={pendingDrop.fn}
          initialArgs={pendingDrop.args}
          position={{
            left: Math.max(8, Math.min(pendingDrop.x, 420)),
            top: Math.max(8, Math.min(pendingDrop.y, 260)),
          }}
          onCancel={() => setPendingDrop(null)}
          onConfirm={(callExpression) => {
            if (pendingDrop.mode === "replace") {
              onReplaceFunction?.(pendingDrop.nodeId, callExpression);
            } else {
              onSpliceFunction?.(
                pendingDrop.nodeId,
                pendingDrop.fn,
                callExpression,
                pendingDrop.position
              );
            }
            setPendingDrop(null);
          }}
        />
      )}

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
          className="hidden md:block !bottom-20 !right-4"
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
        className="mss-frosted mss-pill absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto border px-3 py-1.5 shadow-lg whitespace-nowrap"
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

export function WhiteboardCanvas(props: WhiteboardCanvasProps) {
  return (
    <ReactFlowProvider>
      <WhiteboardCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
