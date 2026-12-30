/**
 * The v3.0.0 Narrative Architecture canvas.
 *
 * A macro-level planning view over ONE `.foliomap` document: freeform notes
 * plus portal cards that reference `.dialogue` files/folders by PATH ONLY.
 * The document is the single source of truth; React Flow holds the transient
 * visual state (selection, mid-drag positions) and every committed edit is
 * handed back through `onChange`, which routes into the same project state,
 * isolated per-map undo/redo history, Changes popover, and push plan.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeTypes,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  BoxSelect,
  ClipboardPaste,
  Copy,
  Hand,
  Lasso,
  MousePointer2,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Workflow,
} from "lucide-react";
import {
  addFolioMapEdge,
  computeParallelEdgeOffsets,
  copyFolioMapSelection,
  cutFolioMapEdges,
  deleteFolioMapSelection,
  findMissingFolioMapRefs,
  nextFolioMapId,
  pasteFolioMapClipboard,
  polylinesIntersect,
  type FolioMapClipboard,
  type FolioMapDocument,
  type MapPoint,
} from "@core/foliomap";
import { isEditableTarget } from "../utils/is-editable-target";
import { useViewportMode } from "../hooks/useViewportMode";
import { useStudioOverlay } from "../hooks/useStudioOverlay";
import { BottomSheet } from "../ui/BottomSheet";
import { LassoSelectionOverlay } from "../whiteboard/LassoSelectionOverlay";
import { findNodesInLasso, type Point2D } from "../whiteboard/lasso-geometry";
import { computeSugiyamaLayout } from "../whiteboard/layout/sugiyama-layout";
import { MapNoteNode } from "./MapNoteNode";
import {
  DialogueFilePortalNode,
  DialogueFolderPortalNode,
} from "./DialoguePortalNodes";
import { MapEdge } from "./MapEdge";
import { FolioMapActionsProvider } from "./MapActionsContext";

/** Module scope: React Flow must never see a fresh nodeTypes/edgeTypes object. */
const mapNodeTypes = {
  note: MapNoteNode,
  dialogueFile: DialogueFilePortalNode,
  dialogueFolder: DialogueFolderPortalNode,
} as const satisfies NodeTypes;

const mapEdgeTypes = {
  mapEdge: MapEdge,
} as const satisfies EdgeTypes;

export type MapToolMode = "select" | "pan" | "box" | "lasso" | "cut";

/** Dot-grid pitch: shared by Background, snapToGrid and drop rounding. */
const GRID = 16;
/** Portal cards render at a fixed width; notes have no drop path. */
const PORTAL_SIZE = { w: 240, h: 48 } as const;
const NOTE_DEFAULT_SIZE = { w: 240, h: 104 } as const;
/** A node whose anchor sits this close to the drop target counts as buried. */
const COLLIDE_RADIUS = 40;
const COLLIDE_STEP = 28;
const CUT_DRAG_THRESHOLD = 6;
const PASTE_OFFSET_STEP = 32;

const snap = (v: number) => Math.round(v / GRID) * GRID;

function sameIdList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function docToNodes(
  doc: FolioMapDocument,
  missing: ReadonlySet<string>,
  selectedIds: ReadonlySet<string>
): Node[] {
  return doc.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: { x: n.position.x, y: n.position.y },
    selected: selectedIds.has(n.id),
    data:
      n.type === "note"
        ? { text: (n.data as { text: string }).text }
        : {
            label: (n.data as { label: string }).label,
            path: (n.data as { path: string }).path,
            missing: missing.has(n.id),
          },
  }));
}

function docToEdges(
  doc: FolioMapDocument,
  selectedIds: ReadonlySet<string>
): Edge[] {
  const offsets = computeParallelEdgeOffsets(doc.edges, 44);
  return doc.edges.map((e) => ({
    id: e.id,
    type: "mapEdge",
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    label: e.label,
    selected: selectedIds.has(e.id),
    animated: false,
    data: {
      parallelOffset: offsets.get(e.id)?.offset ?? 0,
      edgeLabel: e.label,
    },
  }));
}

function sampleEdgePolyline(
  pathEl: SVGPathElement,
  wrapperRect: DOMRect
): MapPoint[] | null {
  if (
    typeof pathEl.getTotalLength !== "function" ||
    typeof pathEl.getPointAtLength !== "function"
  ) {
    return null;
  }
  const len = pathEl.getTotalLength();
  if (!Number.isFinite(len) || len <= 0) return null;
  const ctm = pathEl.getScreenCTM();
  if (!ctm) return null;
  const steps = Math.max(16, Math.min(48, Math.ceil(len / 12)));
  const pts: MapPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const pt = pathEl.getPointAtLength((i / steps) * len);
    pts.push({
      x: pt.x * ctm.a + pt.y * ctm.c + ctm.e - wrapperRect.left,
      y: pt.x * ctm.b + pt.y * ctm.d + ctm.f - wrapperRect.top,
    });
  }
  return pts;
}

export interface FolioMapCanvasProps {
  mapPath: string;
  doc: FolioMapDocument;
  knownFiles: ReadonlySet<string>;
  knownFolders: ReadonlySet<string>;
  onChange: (next: FolioMapDocument) => void;
  onOpenScript: (repoPath: string) => void;
  onFocusFolder: (repoPath: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

/** `useReactFlow` (screen→flow coordinate conversion) needs a provider
 * ancestor, so the canvas is split into a thin wrapper + inner. */
export function FolioMapCanvas(props: FolioMapCanvasProps) {
  return (
    <ReactFlowProvider>
      <FolioMapCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function FolioMapCanvasInner({
  mapPath,
  doc,
  knownFiles,
  knownFolders,
  onChange,
  onOpenScript,
  onFocusFolder,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: FolioMapCanvasProps) {
  const { screenToFlowPosition, flowToScreenPosition, fitView, getNodes } =
    useReactFlow();
  const { isMobile, isTouchDevice: isTouch } = useViewportMode();
  const { activeOverlay, closeOverlay } = useStudioOverlay();
  const defaultToolMode: MapToolMode = isTouch ? "pan" : "select";

  const [toolMode, setToolMode] = useState<MapToolMode>(defaultToolMode);
  const [portalSearch, setPortalSearch] = useState("");
  const [clipboard, setClipboard] = useState<FolioMapClipboard | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [arranging, setArranging] = useState(false);

  const [lassoPoints, setLassoPoints] = useState<Point2D[]>([]);
  const lassoClientRef = useRef<Point2D[]>([]);
  const lassoActiveRef = useRef(false);

  const [cutPoints, setCutPoints] = useState<MapPoint[]>([]);
  const cutDragRef = useRef<{
    pointerId: number;
    origin: MapPoint;
    points: MapPoint[];
    dragging: boolean;
  } | null>(null);
  const justSlicedRef = useRef(false);
  const pasteCountRef = useRef(0);

  const selectedNodeIdsRef = useRef<Set<string>>(new Set());
  const selectedEdgeIdsRef = useRef<Set<string>>(new Set());
  const pendingSelectionRef = useRef<{
    nodeIds: Set<string>;
    edgeIds: Set<string>;
  } | null>(null);
  const prevMapPathRef = useRef(mapPath);
  const [labelDraft, setLabelDraft] = useState<{
    edgeId: string;
    value: string;
  } | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;

  const missingIds = useMemo(
    () => new Set(findMissingFolioMapRefs(doc, knownFiles, knownFolders)),
    [doc, knownFiles, knownFolders]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(
    docToNodes(doc, missingIds, selectedNodeIdsRef.current)
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    docToEdges(doc, selectedEdgeIdsRef.current)
  );

  // Re-sync transient RF state whenever the committed document changes
  // (edits from any path: toolbar, nodes, undo/redo, sidebar map switching),
  // while preserving selection for surviving IDs or applying pending paste selection.
  useEffect(() => {
    const mapChanged = prevMapPathRef.current !== mapPath;
    if (mapChanged) {
      prevMapPathRef.current = mapPath;
      selectedNodeIdsRef.current = new Set();
      selectedEdgeIdsRef.current = new Set();
      pendingSelectionRef.current = null;
      cutDragRef.current = null;
      lassoActiveRef.current = false;
      lassoClientRef.current = [];
      pasteCountRef.current = 0;
      setCutPoints([]);
      setLassoPoints([]);
      setLabelDraft(null);
    }

    const validNodes = new Set(doc.nodes.map((n) => n.id));
    const validEdges = new Set(doc.edges.map((e) => e.id));

    if (!mapChanged) {
      setLabelDraft((prev) =>
        prev && !validEdges.has(prev.edgeId) ? null : prev
      );
    }

    const sourceNodeSel = mapChanged
      ? new Set<string>()
      : (pendingSelectionRef.current?.nodeIds ?? selectedNodeIdsRef.current);
    const sourceEdgeSel = mapChanged
      ? new Set<string>()
      : (pendingSelectionRef.current?.edgeIds ?? selectedEdgeIdsRef.current);
    pendingSelectionRef.current = null;

    const nextNodeSel = new Set<string>();
    for (const id of sourceNodeSel) {
      if (validNodes.has(id)) nextNodeSel.add(id);
    }
    const nextEdgeSel = new Set<string>();
    for (const id of sourceEdgeSel) {
      if (validEdges.has(id)) nextEdgeSel.add(id);
    }

    selectedNodeIdsRef.current = nextNodeSel;
    selectedEdgeIdsRef.current = nextEdgeSel;

    const nextNodeList = Array.from(nextNodeSel);
    const nextEdgeList = Array.from(nextEdgeSel);
    setSelectedNodeIds((prev) =>
      sameIdList(prev, nextNodeList) ? prev : nextNodeList
    );
    setSelectedEdgeIds((prev) =>
      sameIdList(prev, nextEdgeList) ? prev : nextEdgeList
    );

    setNodes(docToNodes(doc, missingIds, nextNodeSel));
    setEdges(docToEdges(doc, nextEdgeSel));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, missingIds, mapPath]);

  const handleSelectionChange = useCallback(
    ({ nodes: selNodes, edges: selEdges }: OnSelectionChangeParams) => {
      const nIds = selNodes.map((n) => n.id);
      const eIds = selEdges.map((e) => e.id);
      selectedNodeIdsRef.current = new Set(nIds);
      selectedEdgeIdsRef.current = new Set(eIds);
      setSelectedNodeIds((prev) => (sameIdList(prev, nIds) ? prev : nIds));
      setSelectedEdgeIds((prev) => (sameIdList(prev, eIds) ? prev : eIds));
    },
    []
  );

  const commit = useCallback(
    (mutate: (d: FolioMapDocument) => FolioMapDocument) => {
      const current = docRef.current;
      const next = mutate(current);
      if (next !== current) {
        onChange(next);
      }
    },
    [onChange]
  );

  const onNoteText = useCallback(
    (nodeId: string, text: string) => {
      commit((d) => {
        const target = d.nodes.find((n) => n.id === nodeId);
        if (
          !target ||
          target.type !== "note" ||
          (target.data as { text: string }).text === text
        ) {
          return d;
        }
        return {
          ...d,
          nodes: d.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: { text } } : n
          ),
        };
      });
    },
    [commit]
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: Node, draggedNodes?: Node[]) => {
      const moved =
        draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node];
      const byId = new Map(
        moved.map((m) => [
          m.id,
          { x: Math.round(m.position.x), y: Math.round(m.position.y) },
        ])
      );
      commit((d) => {
        let changed = false;
        const nextNodes = d.nodes.map((n) => {
          const pos = byId.get(n.id);
          if (!pos) return n;
          if (n.position.x === pos.x && n.position.y === pos.y) return n;
          changed = true;
          return { ...n, position: pos };
        });
        return changed ? { ...d, nodes: nextNodes } : d;
      });
    },
    [commit]
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target) return;
      commit((d) =>
        addFolioMapEdge(d, {
          source: c.source,
          target: c.target,
          sourceHandle: c.sourceHandle,
          targetHandle: c.targetHandle,
        })
      );
    },
    [commit]
  );

  const onCutEdge = useCallback(
    (edgeId: string) => {
      commit((d) => cutFolioMapEdges(d, [edgeId]));
    },
    [commit]
  );

  const onNodesDelete = useCallback(
    (deleted: Node[]) => {
      const ids = deleted.map((n) => n.id);
      commit((d) => deleteFolioMapSelection(d, ids, []));
    },
    [commit]
  );

  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      const ids = deleted.map((e) => e.id);
      commit((d) => cutFolioMapEdges(d, ids));
    },
    [commit]
  );

  const handleDeleteSelected = useCallback(() => {
    const nIds = Array.from(selectedNodeIdsRef.current);
    const eIds = Array.from(selectedEdgeIdsRef.current);
    if (nIds.length === 0 && eIds.length === 0) return;
    commit((d) => deleteFolioMapSelection(d, nIds, eIds));
  }, [commit]);

  const handleCopy = useCallback(() => {
    const sel = selectedNodeIdsRef.current;
    if (sel.size === 0) return;
    const snapClip = copyFolioMapSelection(docRef.current, sel);
    if (snapClip.nodes.length === 0) return;
    setClipboard(snapClip);
    pasteCountRef.current = 0;
    try {
      void navigator.clipboard
        ?.writeText?.(JSON.stringify(snapClip))
        .catch(() => {});
    } catch {
      /* ignore clipboard permission issues in sandboxed browsers */
    }
  }, []);

  const handlePaste = useCallback(() => {
    if (!clipboard || clipboard.nodes.length === 0) return;
    pasteCountRef.current += 1;
    const offset = PASTE_OFFSET_STEP * pasteCountRef.current;
    const res = pasteFolioMapClipboard(docRef.current, clipboard, {
      offsetX: offset,
      offsetY: offset,
      grid: GRID,
    });
    if (res.pastedNodeIds.length === 0) return;
    pendingSelectionRef.current = {
      nodeIds: new Set(res.pastedNodeIds),
      edgeIds: new Set(res.pastedEdgeIds),
    };
    onChange(res.doc);
  }, [clipboard, onChange]);

  const handleDuplicate = useCallback(() => {
    const sel = selectedNodeIdsRef.current;
    if (sel.size === 0) return;
    const snapClip = copyFolioMapSelection(docRef.current, sel);
    if (snapClip.nodes.length === 0) return;
    setClipboard(snapClip);
    pasteCountRef.current = 1;
    const res = pasteFolioMapClipboard(docRef.current, snapClip, {
      offsetX: PASTE_OFFSET_STEP,
      offsetY: PASTE_OFFSET_STEP,
      grid: GRID,
    });
    if (res.pastedNodeIds.length === 0) return;
    pendingSelectionRef.current = {
      nodeIds: new Set(res.pastedNodeIds),
      edgeIds: new Set(res.pastedEdgeIds),
    };
    onChange(res.doc);
  }, [onChange]);

  const handleAutoArrange = useCallback(async () => {
    const current = docRef.current;
    if (current.nodes.length === 0 || arranging) return;
    setArranging(true);
    try {
      const validNodeIds = new Set(current.nodes.map((n) => n.id));
      const rfById = new Map(getNodes().map((n) => [n.id, n]));
      const specs = current.nodes.map((n) => {
        const rf = rfById.get(n.id);
        const fallback =
          n.type === "note" ? NOTE_DEFAULT_SIZE : PORTAL_SIZE;
        return {
          id: n.id,
          width: rf?.measured?.width || fallback.w,
          height: rf?.measured?.height || fallback.h,
        };
      });
      const layout = await computeSugiyamaLayout(
        specs,
        current.edges
          .filter(
            (e) =>
              e.source !== e.target &&
              validNodeIds.has(e.source) &&
              validNodeIds.has(e.target)
          )
          .map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            // Pass null handles so loose-mode left/right sockets reused for
            // both incoming and outgoing edges never collide in ELK port plans.
            sourceHandle: null,
            targetHandle: null,
          }))
      );
      let changed = false;
      const nextNodes = current.nodes.map((n) => {
        const placed = layout[n.id];
        if (!placed || !Number.isFinite(placed.x) || !Number.isFinite(placed.y)) {
          return n;
        }
        const x = snap(placed.x);
        const y = snap(placed.y);
        if (n.position.x === x && n.position.y === y) return n;
        changed = true;
        return { ...n, position: { x, y } };
      });
      if (changed) {
        onChange({ ...current, nodes: nextNodes });
      }
      window.requestAnimationFrame(() => {
        void fitView({ padding: 0.2, duration: 200 });
      });
    } finally {
      setArranging(false);
    }
  }, [arranging, fitView, getNodes, onChange]);

  /* Edge label editor: double-click an edge opens a tiny inline input. */
  const labelRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (labelDraft) labelRef.current?.focus();
  }, [labelDraft]);

  const onEditEdgeLabel = useCallback((edgeId: string, currentLabel: string) => {
    setLabelDraft({ edgeId, value: currentLabel });
  }, []);

  const commitLabel = useCallback(() => {
    if (!labelDraft) return;
    commit((d) => ({
      ...d,
      edges: d.edges.map((e) =>
        e.id === labelDraft.edgeId
          ? labelDraft.value === ""
            ? { ...e, label: undefined }
            : { ...e, label: labelDraft.value }
          : e
      ),
    }));
    setLabelDraft(null);
  }, [commit, labelDraft]);

  const addNote = useCallback(() => {
    commit((d) => {
      const id = nextFolioMapId(
        d.nodes.map((n) => n.id),
        "node_note"
      );
      const jitter = d.nodes.length * 24;
      return {
        ...d,
        nodes: [
          ...d.nodes,
          {
            id,
            type: "note",
            position: { x: snap(80 + (jitter % 320)), y: snap(80 + (jitter % 240)) },
            data: { text: "" },
          },
        ],
      };
    });
  }, [commit]);

  const addPortalFromSheet = useCallback(
    (repoPath: string) => {
      const label = repoPath.split("/").pop() ?? repoPath;
      commit((d) => {
        const jitter = d.nodes.length * 24;
        let x = snap(100 + (jitter % 280));
        let y = snap(100 + (jitter % 240));
        for (
          let i = 0;
          i < 24 &&
          d.nodes.some(
            (n) => Math.hypot(n.position.x - x, n.position.y - y) < COLLIDE_RADIUS
          );
          i++
        ) {
          x = snap(x + COLLIDE_STEP);
          y = snap(y + COLLIDE_STEP);
        }
        return {
          ...d,
          nodes: [
            ...d.nodes,
            {
              id: nextFolioMapId(
                d.nodes.map((n) => n.id),
                "node_file"
              ),
              type: "dialogueFile",
              position: { x, y },
              data: { label, path: repoPath },
            },
          ],
        };
      });
    },
    [commit]
  );

  /* Sidebar → canvas drop (v3.0.1): real flow coordinates, grid-aligned,
   * centred under the cursor, and never buried under an existing card. */
  const [dragOver, setDragOver] = useState(false);
  const carriesScriptRef = (e: React.DragEvent) =>
    Array.from(e.dataTransfer.types).includes("application/x-foliolit-scriptref");

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const raw = e.dataTransfer.getData("application/x-foliolit-scriptref");
      if (!raw) return;
      let payload: { path: string; kind: "file" | "folder"; label: string };
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      const cursor = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      commit((d) => {
        let x = snap(cursor.x - PORTAL_SIZE.w / 2);
        let y = snap(cursor.y - PORTAL_SIZE.h / 2);
        for (
          let i = 0;
          i < 24 &&
          d.nodes.some(
            (n) => Math.hypot(n.position.x - x, n.position.y - y) < COLLIDE_RADIUS
          );
          i++
        ) {
          x = snap(x + COLLIDE_STEP);
          y = snap(y + COLLIDE_STEP);
        }
        return {
          ...d,
          nodes: [
            ...d.nodes,
            {
              id: nextFolioMapId(
                d.nodes.map((n) => n.id),
                payload.kind === "folder" ? "node_folder" : "node_file"
              ),
              type: payload.kind === "folder" ? "dialogueFolder" : "dialogueFile",
              position: { x, y },
              data: { label: payload.label, path: payload.path },
            },
          ],
        };
      });
    },
    [commit, screenToFlowPosition]
  );

  const flowWrapRef = useRef<HTMLDivElement | null>(null);

  /* Freehand lasso selection handlers. */
  const finishLasso = useCallback(() => {
    if (!lassoActiveRef.current) return;
    lassoActiveRef.current = false;
    const clientPts = lassoClientRef.current;
    lassoClientRef.current = [];
    setLassoPoints([]);
    if (clientPts.length < 3) return;
    const flowPoly = clientPts.map((pt) => screenToFlowPosition(pt));
    const rfById = new Map(getNodes().map((n) => [n.id, n]));
    const rects = docRef.current.nodes.map((n) => {
      const rf = rfById.get(n.id);
      const fallback = n.type === "note" ? NOTE_DEFAULT_SIZE : PORTAL_SIZE;
      return {
        id: n.id,
        position: n.position,
        width: rf?.measured?.width || fallback.w,
        height: rf?.measured?.height || fallback.h,
      };
    });
    const matched = findNodesInLasso(rects, flowPoly);
    const matchedSet = new Set(matched);
    const internalEdgeSet = new Set(
      docRef.current.edges
        .filter((e) => matchedSet.has(e.source) && matchedSet.has(e.target))
        .map((e) => e.id)
    );
    selectedNodeIdsRef.current = matchedSet;
    selectedEdgeIdsRef.current = internalEdgeSet;
    const matchedEdgeIds = Array.from(internalEdgeSet);
    setSelectedNodeIds(matched);
    setSelectedEdgeIds(matchedEdgeIds);
    setNodes((prev) =>
      prev.map((n) => ({ ...n, selected: matchedSet.has(n.id) }))
    );
    setEdges((prev) =>
      prev.map((e) => ({ ...e, selected: internalEdgeSet.has(e.id) }))
    );
  }, [getNodes, screenToFlowPosition, setEdges, setNodes]);

  const cancelLasso = useCallback(() => {
    lassoActiveRef.current = false;
    lassoClientRef.current = [];
    setLassoPoints([]);
  }, []);

  /* Cut-stroke slicing handlers (works on both mouse and touch). */
  const finishCutStroke = useCallback(
    (stroke: readonly MapPoint[]) => {
      const host = flowWrapRef.current;
      if (!host || stroke.length < 2) return;
      const wrapperRect = host.getBoundingClientRect();
      const hitIds = new Set<string>();

      const pathByEdgeId = new Map<string, SVGPathElement>();
      host
        .querySelectorAll<SVGPathElement>("path.mss-map-edge-path[data-edge-id]")
        .forEach((pathEl) => {
          const edgeId = pathEl.getAttribute("data-edge-id");
          if (edgeId) pathByEdgeId.set(edgeId, pathEl);
        });

      const nodeMap = new Map(docRef.current.nodes.map((n) => [n.id, n]));
      for (const e of docRef.current.edges) {
        const pathEl = pathByEdgeId.get(e.id);
        let poly = pathEl ? sampleEdgePolyline(pathEl, wrapperRect) : null;
        if (!poly) {
          const sn = nodeMap.get(e.source);
          const tn = nodeMap.get(e.target);
          if (!sn || !tn) continue;
          const sSize = sn.type === "note" ? NOTE_DEFAULT_SIZE : PORTAL_SIZE;
          const tSize = tn.type === "note" ? NOTE_DEFAULT_SIZE : PORTAL_SIZE;
          const p1 = flowToScreenPosition({
            x: sn.position.x + sSize.w / 2,
            y: sn.position.y + sSize.h / 2,
          });
          const p2 = flowToScreenPosition({
            x: tn.position.x + tSize.w / 2,
            y: tn.position.y + tSize.h / 2,
          });
          poly = [
            { x: p1.x - wrapperRect.left, y: p1.y - wrapperRect.top },
            { x: p2.x - wrapperRect.left, y: p2.y - wrapperRect.top },
          ];
        }
        if (polylinesIntersect(stroke, poly)) {
          hitIds.add(e.id);
        }
      }

      if (hitIds.size > 0) {
        commit((d) => cutFolioMapEdges(d, hitIds));
      }
    },
    [commit, flowToScreenPosition]
  );

  const handleWrapPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (toolMode !== "cut" || e.button !== 0) return;
      if (!e.isPrimary) {
        cutDragRef.current = null;
        setCutPoints([]);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "[data-testid='mss-map-toolbar'], [data-testid='mss-map-top-bar'], [data-testid='mss-map-cut-banner'], [data-testid='mss-map-edge-cut'], button, input, textarea, .react-flow__handle, [role='dialog'], [role='alertdialog']"
        )
      ) {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const pt: MapPoint = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
      cutDragRef.current = {
        pointerId: e.pointerId,
        origin: pt,
        points: [pt],
        dragging: false,
      };
    },
    [toolMode]
  );

  const handleWrapPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = cutDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pt: MapPoint = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
      if (!drag.dragging) {
        const dist = Math.hypot(pt.x - drag.origin.x, pt.y - drag.origin.y);
        if (dist < CUT_DRAG_THRESHOLD) return;
        drag.dragging = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore synthetic pointer capture failures */
        }
      }
      drag.points.push(pt);
      setCutPoints([...drag.points]);
    },
    []
  );

  const handleWrapPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = cutDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      cutDragRef.current = null;
      if (drag.dragging) {
        const stroke = [...drag.points];
        setCutPoints([]);
        justSlicedRef.current = true;
        window.setTimeout(() => {
          justSlicedRef.current = false;
        }, 120);
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        finishCutStroke(stroke);
      }
    },
    [finishCutStroke]
  );

  const handleWrapPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = cutDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      cutDragRef.current = null;
      setCutPoints([]);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    },
    []
  );

  // Guarded canvas keyboard shortcuts (never hijack text inputs/textareas/modals).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        labelDraft ||
        isEditableTarget(e.target) ||
        targetEl?.closest?.('[role="alertdialog"], [role="menu"]') ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }
      const key = e.key.toLowerCase();

      if (e.metaKey || e.ctrlKey) {
        if (key === "c") {
          if (selectedNodeIdsRef.current.size > 0) {
            e.preventDefault();
            handleCopy();
          }
        } else if (key === "v") {
          if (clipboard && clipboard.nodes.length > 0) {
            e.preventDefault();
            handlePaste();
          }
        } else if (key === "d") {
          if (selectedNodeIdsRef.current.size > 0) {
            e.preventDefault();
            handleDuplicate();
          }
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === "Delete" || e.key === "Backspace") {
        if (
          selectedNodeIdsRef.current.size > 0 ||
          selectedEdgeIdsRef.current.size > 0
        ) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (e.key === "Escape") {
        cutDragRef.current = null;
        setCutPoints([]);
        lassoActiveRef.current = false;
        lassoClientRef.current = [];
        setLassoPoints([]);
        if (toolMode !== defaultToolMode) {
          setToolMode(defaultToolMode);
        }
        return;
      }

      if (key === "v") setToolMode("select");
      else if (key === "h") setToolMode("pan");
      else if (key === "b") setToolMode("box");
      else if (key === "l") setToolMode("lasso");
      else if (key === "x") setToolMode("cut");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    clipboard,
    defaultToolMode,
    handleCopy,
    handleDeleteSelected,
    handleDuplicate,
    handlePaste,
    labelDraft,
    toolMode,
  ]);

  // Gesture-scoped paint relief (mirrors WhiteboardCanvas): backdrop blurs
  // and ambient animations pause while the camera moves. See tokens.css
  // `.mss-panning` rules.
  const gestureTimer = useRef<number | null>(null);
  const setGestureActive = useCallback((on: boolean) => {
    const host = flowWrapRef.current;
    if (!host) return;
    if (gestureTimer.current !== null) {
      window.clearTimeout(gestureTimer.current);
      gestureTimer.current = null;
    }
    if (on) host.classList.add("mss-panning");
    else
      gestureTimer.current = window.setTimeout(() => {
        host.classList.remove("mss-panning");
        gestureTimer.current = null;
      }, 140);
  }, []);
  useEffect(
    () => () => {
      if (gestureTimer.current !== null)
        window.clearTimeout(gestureTimer.current);
    },
    []
  );

  const actions = useMemo(
    () => ({
      onNoteText,
      onOpenScript,
      onFocusFolder,
      onCutEdge,
      onEditEdgeLabel,
      isCutMode: toolMode === "cut",
    }),
    [onNoteText, onOpenScript, onFocusFolder, onCutEdge, onEditEdgeLabel, toolMode]
  );

  const hasSelection = selectedNodeIds.length > 0 || selectedEdgeIds.length > 0;
  const hasNodeSelection = selectedNodeIds.length > 0;
  const canPaste = Boolean(clipboard && clipboard.nodes.length > 0);
  const cutPolylineAttr =
    cutPoints.length >= 2
      ? cutPoints.map((p) => `${p.x},${p.y}`).join(" ")
      : "";

  const canvasModeClass =
    toolMode === "cut"
      ? "mss-map-cut-mode touch-none"
      : toolMode === "lasso"
        ? "touch-none"
        : toolMode === "pan"
          ? isTouch
            ? "mss-canvas-touch-pan"
            : "mss-canvas-pan"
          : "mss-canvas-select";

  const modeBtnStyle = (active: boolean, danger = false) =>
    active
      ? {
          background: danger ? "#e11d48" : "var(--mss-cta)",
          color: danger ? "#ffffff" : "var(--mss-cta-ink)",
        }
      : { color: "var(--mss-ink)" };

  return (
    <FolioMapActionsProvider value={actions}>
      <div
        ref={flowWrapRef}
        data-testid="mss-foliomap-canvas"
        data-tool-mode={toolMode}
        className={`relative h-full w-full ${canvasModeClass}`}
        onPointerDown={handleWrapPointerDown}
        onPointerMove={handleWrapPointerMove}
        onPointerUp={handleWrapPointerUp}
        onPointerCancel={handleWrapPointerCancel}
        onDrop={onDrop}
        onDragOver={(e) => {
          if (!carriesScriptRef(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          const next = e.relatedTarget as globalThis.Node | null;
          if (!e.currentTarget.contains(next)) setDragOver(false);
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={mapNodeTypes}
          edgeTypes={mapEdgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onSelectionChange={handleSelectionChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onNodesDelete={onNodesDelete}
          onEdgesDelete={onEdgesDelete}
          onMoveStart={() => setGestureActive(true)}
          onMoveEnd={() => setGestureActive(false)}
          onEdgeClick={(_, edge) => {
            if (toolMode === "cut" && !justSlicedRef.current) {
              onCutEdge(edge.id);
            }
          }}
          onEdgeDoubleClick={(_, edge) => {
            if (toolMode === "cut") return;
            setLabelDraft({
              edgeId: edge.id,
              value: typeof edge.label === "string" ? edge.label : "",
            });
          }}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={52}
          onlyRenderVisibleElements={nodes.length > 40}
          panOnDrag={
            toolMode === "pan" || toolMode === "select"
              ? true
              : [1, 2]
          }
          selectionOnDrag={toolMode === "box"}
          selectionMode={SelectionMode.Partial}
          nodesDraggable={
            toolMode === "cut" || toolMode === "lasso"
              ? false
              : toolMode === "pan"
                ? isTouch
                : true
          }
          nodesConnectable={toolMode !== "cut" && toolMode !== "lasso"}
          elementsSelectable={toolMode !== "cut" && toolMode !== "lasso"}
          edgesFocusable
          snapToGrid
          snapGrid={[GRID, GRID]}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
          deleteKeyCode={null}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={GRID}
            size={1.1}
            color="var(--mss-grid-dot, rgba(0,0,0,0.08))"
          />
        </ReactFlow>

        {/* Freehand lasso capture overlay */}
        {toolMode === "lasso" && (
          <div
            data-testid="mss-map-lasso-surface"
            className="absolute inset-0 z-10 cursor-crosshair touch-none"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              if (!e.isPrimary) {
                cancelLasso();
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              lassoActiveRef.current = true;
              const local = { x: e.clientX - rect.left, y: e.clientY - rect.top };
              lassoClientRef.current = [{ x: e.clientX, y: e.clientY }];
              setLassoPoints([local]);
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* ignore synthetic capture failures */
              }
            }}
            onPointerMove={(e) => {
              if (!lassoActiveRef.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const local = { x: e.clientX - rect.left, y: e.clientY - rect.top };
              lassoClientRef.current.push({ x: e.clientX, y: e.clientY });
              setLassoPoints((prev) => [...prev, local]);
            }}
            onPointerUp={(e) => {
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                /* ignore */
              }
              finishLasso();
            }}
            onPointerCancel={cancelLasso}
          />
        )}

        <LassoSelectionOverlay points={lassoPoints} />

        {/* Live knife / slice stroke overlay in Cut Connection mode */}
        {cutPolylineAttr && (
          <svg
            data-testid="mss-map-cut-overlay"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible"
          >
            <polyline
              points={cutPolylineAttr}
              fill="none"
              stroke="#e11d48"
              strokeWidth={2.5}
              strokeDasharray="6 4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {dragOver && (
          <div
            data-testid="mss-map-drop-hint"
            aria-hidden
            className="pointer-events-none absolute inset-1 z-20 flex items-end justify-center rounded-xl border-2 border-dashed pb-4 text-xs font-semibold"
            style={{
              borderColor: "var(--mss-cta)",
              background:
                "color-mix(in srgb, var(--mss-cta) 7%, transparent)",
              color: "var(--mss-cta)",
            }}
          >
            Drop to place a portal here
          </div>
        )}

        {/* Top-left floating bar: title, add-note, drop hint. */}
        <div
          data-testid="mss-map-top-bar"
          className="mss-pill absolute left-3 top-3 z-20 flex max-w-[calc(100%-7.25rem)] sm:max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs shadow-sm"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
          }}
        >
          <span aria-hidden>🗺️</span>
          <input
            aria-label="Story map title"
            data-testid="mss-map-title"
            value={doc.title}
            onChange={(e) => commit((d) => ({ ...d, title: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
            className="min-w-0 w-[130px] sm:w-[180px] bg-transparent font-semibold outline-none"
          />
          <button
            type="button"
            data-testid="mss-map-add-note"
            onClick={addNote}
            className="mss-pill min-h-[34px] sm:min-h-0 whitespace-nowrap border px-2.5 py-0.5 font-medium"
            style={{ borderColor: "var(--mss-cta)", color: "var(--mss-cta)" }}
          >
            + Note
          </button>
          <span className="hidden md:inline" style={{ color: "var(--mss-ink-muted)" }}>
            drag scripts/folders from the sidebar here
          </span>
        </div>

        {/* Active Cut Connection mode hint banner */}
        {toolMode === "cut" && (
          <div
            data-testid="mss-map-cut-banner"
            className="mss-pill absolute left-1/2 top-[4.25rem] sm:top-14 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 border px-3 py-1 text-xs font-medium shadow-md whitespace-nowrap"
            style={{
              borderColor: "#e11d48",
              background: "var(--mss-card-bg)",
              color: "#e11d48",
            }}
          >
            <Scissors className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">
              Click or drag across connections to cut them
            </span>
            <span className="sm:hidden">Tap or slice wires to cut</span>
            <button
              type="button"
              onClick={() => setToolMode(defaultToolMode)}
              className="mss-pill ml-1 shrink-0 border px-2 py-0.5 text-[11px] font-semibold"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-ink)",
              }}
            >
              Done
            </button>
          </div>
        )}

        {/* Bottom-center consolidated Story Map editing toolbar */}
        <div
          data-testid="mss-map-toolbar"
          role="toolbar"
          aria-label="Story map editing tools"
          className="mss-frosted mss-pill absolute bottom-3 sm:bottom-4 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto border px-2 py-1.5 text-xs shadow-lg whitespace-nowrap"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
            color: "var(--mss-ink)",
          }}
        >
          <button
            type="button"
            data-testid="mss-map-tool-select"
            aria-label="Select tool"
            aria-pressed={toolMode === "select"}
            title="Select (V)"
            onClick={() => setToolMode("select")}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-colors hover:opacity-90"
            style={modeBtnStyle(toolMode === "select")}
          >
            <MousePointer2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Select</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-tool-pan"
            aria-label="Pan tool"
            aria-pressed={toolMode === "pan"}
            title="Pan (H)"
            onClick={() => setToolMode("pan")}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-colors hover:opacity-90"
            style={modeBtnStyle(toolMode === "pan")}
          >
            <Hand className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Pan</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-tool-box"
            aria-label="Box select"
            aria-pressed={toolMode === "box"}
            title="Box Lasso Select (B)"
            onClick={() => setToolMode("box")}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-colors hover:opacity-90"
            style={modeBtnStyle(toolMode === "box")}
          >
            <BoxSelect className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Box</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-tool-lasso"
            aria-label="Freehand lasso select"
            aria-pressed={toolMode === "lasso"}
            title="Freehand Lasso Select (L)"
            onClick={() => setToolMode("lasso")}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-colors hover:opacity-90"
            style={modeBtnStyle(toolMode === "lasso")}
          >
            <Lasso className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Lasso</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-tool-cut"
            aria-label="Cut connection tool"
            aria-pressed={toolMode === "cut"}
            title="Cut Connection (X) — click or slice across wires without deleting nodes"
            onClick={() =>
              setToolMode((prev) =>
                prev === "cut" ? defaultToolMode : "cut"
              )
            }
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-colors hover:opacity-90"
            style={modeBtnStyle(toolMode === "cut", true)}
          >
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Cut</span>
          </button>

          <span
            aria-hidden="true"
            className="mx-0.5 h-5 w-px shrink-0"
            style={{ background: "var(--mss-border)" }}
          />

          <button
            type="button"
            data-testid="mss-map-copy"
            aria-label="Copy selected nodes"
            title="Copy (Ctrl/Cmd+C)"
            disabled={!hasNodeSelection}
            onClick={handleCopy}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-opacity disabled:opacity-35"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">Copy</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-paste"
            aria-label="Paste copied nodes"
            title="Paste (Ctrl/Cmd+V)"
            disabled={!canPaste}
            onClick={handlePaste}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-opacity disabled:opacity-35"
          >
            <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">Paste</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-delete-selected"
            aria-label="Delete selected"
            title="Delete Selected (Delete/Backspace) — never deletes .dialogue files on disk"
            disabled={!hasSelection}
            onClick={handleDeleteSelected}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-opacity disabled:opacity-35"
            style={hasSelection ? { color: "#e11d48" } : undefined}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">Delete</span>
          </button>

          <span
            aria-hidden="true"
            className="mx-0.5 h-5 w-px shrink-0"
            style={{ background: "var(--mss-border)" }}
          />

          <button
            type="button"
            data-testid="mss-map-auto-arrange"
            aria-label="Auto-arrange story map"
            title="Sugiyama Auto-Arrange"
            disabled={doc.nodes.length === 0 || arranging}
            onClick={() => void handleAutoArrange()}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center gap-1 px-2 py-1 font-medium transition-opacity disabled:opacity-35"
          >
            <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Arrange</span>
          </button>

          <button
            type="button"
            data-testid="mss-map-undo"
            aria-label="Undo map change"
            title="Undo (Ctrl/Cmd+Z)"
            disabled={!canUndo || !onUndo}
            onClick={() => onUndo?.()}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center px-1.5 py-1 transition-opacity disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="mss-map-redo"
            aria-label="Redo map change"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            disabled={!canRedo || !onRedo}
            onClick={() => onRedo?.()}
            className="mss-pill inline-flex min-h-[36px] sm:min-h-[32px] shrink-0 items-center px-1.5 py-1 transition-opacity disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {doc.nodes.length === 0 && (
          <div
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <p className="max-w-sm text-center text-sm leading-relaxed">
              Plan the architecture of <b>{mapPath}</b>: add a note, or drag a
              script / folder from the left sidebar to drop a portal onto the
              map. Double-click a portal to jump straight to it.
            </p>
          </div>
        )}

        {labelDraft && (
          <div
            role="dialog"
            aria-label="Edit connection label"
            className="absolute left-1/2 top-[4.25rem] sm:top-14 z-30 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 rounded-lg border p-1.5 shadow-lg"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
            }}
          >
            <input
              ref={labelRef}
              data-testid="mss-map-edge-label"
              value={labelDraft.value}
              placeholder="leads into…"
              onChange={(e) =>
                setLabelDraft((d) => (d ? { ...d, value: e.target.value } : d))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.stopPropagation();
                  commitLabel();
                } else if (e.key === "Escape") {
                  e.stopPropagation();
                  setLabelDraft(null);
                } else if (e.key === "Backspace" || e.key === "Delete") {
                  e.stopPropagation();
                }
              }}
              className="min-w-0 w-44 rounded border px-2 py-1 text-xs outline-none"
              style={{ borderColor: "var(--mss-border)" }}
            />
            <button
              type="button"
              data-testid="mss-map-edge-label-save"
              onClick={commitLabel}
              className="mss-pill shrink-0 px-2 py-1 text-xs font-semibold"
              style={{
                background: "var(--mss-cta)",
                color: "var(--mss-cta-ink)",
              }}
            >
              Save
            </button>
          </div>
        )}

        {isMobile && activeOverlay === "map-add" && (
          <BottomSheet
            ariaLabel="Add to Story Map"
            testId="mss-map-add-sheet"
            dockBetweenChrome
            onClose={() => closeOverlay("map-add")}
          >
            <div className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Add to Story Map</h2>
                <button
                  type="button"
                  onClick={() => closeOverlay("map-add")}
                  className="mss-pill border px-2.5 py-1 text-xs"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  Close
                </button>
              </div>
              <button
                type="button"
                data-testid="mss-map-sheet-add-note"
                onClick={() => {
                  addNote();
                  closeOverlay("map-add");
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold"
                style={{
                  background: "var(--mss-cta)",
                  color: "var(--mss-cta-ink)",
                }}
              >
                + Add Note Card
              </button>
              <div
                className="border-t pt-3"
                style={{ borderColor: "var(--mss-border)" }}
              >
                <div
                  className="mb-1.5 text-[11px] font-bold uppercase tracking-wide"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  Link .dialogue Portal
                </div>
                <input
                  type="search"
                  value={portalSearch}
                  onChange={(e) => setPortalSearch(e.target.value)}
                  placeholder="Search dialogue files..."
                  aria-label="Search dialogue files for portal"
                  className="mb-2 min-h-[44px] w-full rounded-lg border bg-transparent px-3 text-sm outline-none"
                  style={{ borderColor: "var(--mss-border)" }}
                />
                <div className="max-h-[40dvh] space-y-1 overflow-y-auto">
                  {Array.from(knownFiles)
                    .sort((a, b) => a.localeCompare(b))
                    .filter((p) =>
                      !portalSearch.trim()
                        ? true
                        : p.toLowerCase().includes(portalSearch.trim().toLowerCase())
                    )
                    .map((p) => {
                      const base = p.split("/").pop() ?? p;
                      return (
                        <button
                          key={p}
                          type="button"
                          data-testid="mss-map-sheet-add-portal"
                          onClick={() => {
                            addPortalFromSheet(p);
                            setPortalSearch("");
                            closeOverlay("map-add");
                          }}
                          className="flex min-h-[44px] w-full flex-col items-start justify-center rounded-lg border px-3 py-1.5 text-left"
                          style={{ borderColor: "var(--mss-border)" }}
                        >
                          <span className="w-full truncate text-xs font-semibold">
                            {base}
                          </span>
                          <span
                            className="w-full truncate font-mono text-[10px]"
                            style={{ color: "var(--mss-ink-muted)" }}
                          >
                            {p}
                          </span>
                        </button>
                      );
                    })}
                  {knownFiles.size === 0 && (
                    <p
                      className="py-4 text-center text-xs"
                      style={{ color: "var(--mss-ink-muted)" }}
                    >
                      No .dialogue files available yet.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </BottomSheet>
        )}

        {isMobile && activeOverlay === "map-tools" && (
          <BottomSheet
            ariaLabel="Story Map Tools"
            testId="mss-map-tools-sheet"
            dockBetweenChrome
            onClose={() => closeOverlay("map-tools")}
          >
            <div className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Map Tools</h2>
                <button
                  type="button"
                  onClick={() => closeOverlay("map-tools")}
                  className="mss-pill border px-2.5 py-1 text-xs"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "select", label: "Select", icon: <MousePointer2 className="h-4 w-4" /> },
                    { id: "pan", label: "Pan", icon: <Hand className="h-4 w-4" /> },
                    { id: "box", label: "Box Select", icon: <BoxSelect className="h-4 w-4" /> },
                    { id: "lasso", label: "Lasso", icon: <Lasso className="h-4 w-4" /> },
                    { id: "cut", label: "Cut Wire", icon: <Scissors className="h-4 w-4" />, danger: true },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={toolMode === item.id}
                    onClick={() => {
                      setToolMode(item.id);
                      closeOverlay("map-tools");
                    }}
                    className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold"
                    style={
                      toolMode === item.id
                        ? modeBtnStyle(true, "danger" in item && item.danger)
                        : { borderColor: "var(--mss-border)", color: "var(--mss-ink)" }
                    }
                  >
                    {item.icon}
                    {item.label}
                  </button>
                ))}
              </div>
              <div
                className="grid grid-cols-2 gap-2 border-t pt-3"
                style={{ borderColor: "var(--mss-border)" }}
              >
                <button
                  type="button"
                  disabled={!hasNodeSelection}
                  onClick={() => {
                    handleCopy();
                    closeOverlay("map-tools");
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold disabled:opacity-35"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <Copy className="h-4 w-4" />
                  Copy
                </button>
                <button
                  type="button"
                  disabled={!canPaste}
                  onClick={() => {
                    handlePaste();
                    closeOverlay("map-tools");
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold disabled:opacity-35"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <ClipboardPaste className="h-4 w-4" />
                  Paste
                </button>
                <button
                  type="button"
                  disabled={!hasSelection}
                  onClick={() => {
                    handleDeleteSelected();
                    closeOverlay("map-tools");
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold disabled:opacity-35"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: hasSelection ? "#e11d48" : undefined,
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
                <button
                  type="button"
                  disabled={doc.nodes.length === 0 || arranging}
                  onClick={() => {
                    void handleAutoArrange();
                    closeOverlay("map-tools");
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold disabled:opacity-35"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <Workflow className="h-4 w-4" />
                  Auto-Arrange
                </button>
              </div>
            </div>
          </BottomSheet>
        )}
      </div>
    </FolioMapActionsProvider>
  );
}
