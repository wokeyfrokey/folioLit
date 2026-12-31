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
  type EdgeChange,
  type EdgeTypes,
  type Node,
  type NodeChange,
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
  Map as MapIcon,
  MoreHorizontal,
  MousePointer2,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Workflow,
} from "lucide-react";
import {
  addFolioMapEdge,
  BRANCH_LINK_EDGE_PREFIX,
  computeParallelEdgeOffsets,
  computeWeekFlowArrangement,
  computeWeekFlowGates,
  copyFolioMapSelection,
  cutFolioMapEdges,
  deleteFolioMapSelection,
  findMissingFolioMapRefs,
  isWeekFlowRowHandle,
  milestoneGateKind,
  nextFolioMapId,
  pasteFolioMapClipboard,
  polylinesIntersect,
  projectWeekFlowBranchLinkEdges,
  projectWeekFlowQuestion,
  pruneDanglingWeekFlowRowEdges,
  WEEK_FLOW_ROW_HANDLE_PREFIX,
  type FolioMapClipboard,
  type FolioMapDocument,
  type FolioMapMilestoneData,
  type FolioMapMode,
  type FolioMapNode,
  type FolioMapQuestionBeatData,
  type MapPoint,
  type WeekFlowCastEntry,
  type WeekFlowGateRollup,
  type WeekFlowQuestionProjection,
} from "@core/foliomap";
import type { ThoughtFormulasDocument } from "@core/thought-formulas";
import { isEditableTarget } from "../utils/is-editable-target";
import { useLiveTextDraft } from "../hooks/useLiveTextDraft";
import { useViewportMode } from "../hooks/useViewportMode";
import { useStudioOverlay } from "../hooks/useStudioOverlay";
import { usePageViewportCache } from "../navigation/PageViewportContext";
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
import {
  ComboOutcomeNode,
  HubNode,
  MilestoneNode,
  QuestionBeatNode,
  type ComboOutcomeNodeData,
  type HubNodeData,
  type MilestoneNodeData,
  type QuestionBeatNodeData,
  type QuestionBeatRowData,
} from "./WeekFlowNodes";
import {
  resolveMilestoneAnchorKind,
  WEEK_FLOW_GATE_PALETTE_ITEMS,
  WEEK_FLOW_HUB_PALETTE_ITEM,
  WEEK_FLOW_QUESTION_ICON,
} from "./weekFlowMeta";

/** Module scope: React Flow must never see a fresh nodeTypes/edgeTypes object. */
const mapNodeTypes = {
  note: MapNoteNode,
  dialogueFile: DialogueFilePortalNode,
  dialogueFolder: DialogueFolderPortalNode,
  milestone: MilestoneNode,
  hub: HubNode,
  questionBeat: QuestionBeatNode,
  comboOutcome: ComboOutcomeNode,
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

/** Drag-and-drop MIME payloads for the Week Flow palette. */
const MIME_MAP_QUESTION = "application/x-foliolit-map-question";
const MIME_MAP_GATE = "application/x-foliolit-map-gate";
const MIME_MAP_HUB = "application/x-foliolit-map-hub";

function defaultNodeSize(type: string): { w: number; h: number } {
  switch (type) {
    case "note":
      return NOTE_DEFAULT_SIZE;
    case "milestone":
      return { w: 220, h: 96 };
    case "hub":
      return { w: 180, h: 72 };
    case "questionBeat":
      return { w: 360, h: 112 };
    case "comboOutcome":
      return { w: 260, h: 56 };
    default:
      return PORTAL_SIZE;
  }
}

function sameIdSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) {
    if (!b.has(id)) return false;
  }
  return true;
}

function sameIdListSet(list: readonly string[], set: ReadonlySet<string>): boolean {
  if (list.length !== set.size) return false;
  for (const id of list) {
    if (!set.has(id)) return false;
  }
  return true;
}

interface WeekFlowDerived {
  /** Live projection per question_id (shared by beats + combo outcomes). */
  byQuestion: Map<string, WeekFlowQuestionProjection>;
  /** Per-questionBeat node id → deterministic track label (`Gab 1`, `Jas 2`). */
  trackLabels: Map<string, string>;
  /** Per-milestone node id → cyclic-safe gate rollup. */
  rollups: Record<string, WeekFlowGateRollup>;
}

const EMPTY_DERIVED: WeekFlowDerived = {
  byQuestion: new Map(),
  trackLabels: new Map(),
  rollups: {},
};

function deriveWeekFlow(
  doc: FolioMapDocument,
  formulas: ThoughtFormulasDocument | null | undefined,
  castEntries: readonly WeekFlowCastEntry[] | undefined
): WeekFlowDerived {
  const rollups = computeWeekFlowGates(doc, formulas, castEntries);
  const byQuestion = new Map<string, WeekFlowQuestionProjection>();
  for (const q of formulas?.questions ?? []) {
    if (!byQuestion.has(q.question_id)) {
      byQuestion.set(
        q.question_id,
        projectWeekFlowQuestion(formulas, q.question_id, castEntries)
      );
    }
  }
  const trackLabels = new Map<string, string>();
  let gab = 0;
  let jas = 0;
  for (const n of doc.nodes) {
    if (n.type !== "questionBeat") continue;
    const questionId = (n.data as { questionId?: string }).questionId ?? "";
    if (!byQuestion.has(questionId)) {
      byQuestion.set(
        questionId,
        projectWeekFlowQuestion(formulas, questionId, castEntries)
      );
    }
    const proj = byQuestion.get(questionId)!;
    if (proj.child === "gab") {
      gab += 1;
      trackLabels.set(n.id, `Gab ${gab}`);
    } else if (proj.child === "jas") {
      jas += 1;
      trackLabels.set(n.id, `Jas ${jas}`);
    }
  }
  return { byQuestion, trackLabels, rollups };
}

/**
 * Node ids hidden by a collapsed question beat (single-question collapse keyed
 * by questionId). Selection sync and lasso hit-testing reuse this set so
 * collapsed combo cards can never be invisibly selected or deleted.
 */
function hiddenComboNodeIds(doc: FolioMapDocument): Set<string> {
  const collapsedQuestions = new Set<string>();
  for (const n of doc.nodes) {
    if (n.type !== "questionBeat") continue;
    const d = n.data as FolioMapQuestionBeatData;
    if (d.collapsed === true) collapsedQuestions.add(d.questionId);
  }
  const hidden = new Set<string>();
  if (collapsedQuestions.size === 0) return hidden;
  for (const n of doc.nodes) {
    if (n.type !== "comboOutcome") continue;
    const d = n.data as { questionId?: string };
    if (d.questionId && collapsedQuestions.has(d.questionId)) {
      hidden.add(n.id);
    }
  }
  return hidden;
}

/** React Flow id prefix marking render-only `branch_links` projection edges. */
const PROJECTED_EDGE_PREFIX = "projected-branch:";

interface BranchLinkView {
  links: Readonly<Record<string, { next_question_id: string | null }>>;
  nameById: ReadonlyMap<string, string>;
}

/** Same repo-relative key normalization used by `branch_links`. */
function normalizeBranchKey(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "")
    .replace(/\/+$/, "");
}

/** Read-only continuation state of a `.dialogue` path in `branch_links`. */
function resolveBranchNext(
  branchView: BranchLinkView,
  dialoguePath: string
): { state: "linked" | "end" | "missing"; label: string } {
  const next =
    branchView.links[normalizeBranchKey(dialoguePath)]?.next_question_id ?? null;
  if (!next) return { state: "end", label: "" };
  const name = branchView.nameById.get(next);
  return name
    ? { state: "linked", label: name }
    : { state: "missing", label: next };
}

function docToNodes(
  doc: FolioMapDocument,
  missing: ReadonlySet<string>,
  selectedIds: ReadonlySet<string>,
  derived: WeekFlowDerived,
  knownFiles?: ReadonlySet<string>,
  branchView?: BranchLinkView | null
): Node[] {
  const hiddenIds = hiddenComboNodeIds(doc);
  const knownPaths = new Set(
    Array.from(knownFiles ?? []).map((p) => p.replace(/\\/g, "/"))
  );
  return doc.nodes.map((n) => {
    const base = {
      id: n.id,
      type: n.type,
      position: { x: n.position.x, y: n.position.y },
      selected: selectedIds.has(n.id),
    };
    if (n.type === "note") {
      return { ...base, data: { text: (n.data as { text: string }).text } };
    }
    if (n.type === "dialogueFile" || n.type === "dialogueFolder") {
      const ref = n.data as { label: string; path: string };
      const next =
        branchView && n.type === "dialogueFile"
          ? resolveBranchNext(branchView, ref.path)
          : null;
      return {
        ...base,
        data: {
          label: ref.label,
          path: ref.path,
          missing: missing.has(n.id),
          branchNext:
            next && next.state !== "end"
              ? { label: next.label, state: next.state }
              : null,
        },
      };
    }
    if (n.type === "milestone") {
      const md = n.data as FolioMapMilestoneData;
      const gate = milestoneGateKind(md);
      const rollup = derived.rollups[n.id];
      const data: MilestoneNodeData = {
        label: md.label,
        anchorKind: resolveMilestoneAnchorKind({
          gate: gate ?? undefined,
          milestoneKind: md.milestoneKind,
          label: md.label,
        }),
      };
      if (gate) data.gate = gate;
      if (rollup) {
        data.gabMin = rollup.gab.min;
        data.gabMax = rollup.gab.max;
        data.jasMin = rollup.jas.min;
        data.jasMax = rollup.jas.max;
        data.incomplete = rollup.incomplete;
        data.issueCount = rollup.issues.length;
      }
      return { ...base, data };
    }
    if (n.type === "hub") {
      const hd = n.data as { label: string };
      const data: HubNodeData = { label: hd.label, anchorKind: "not_done" };
      return { ...base, data };
    }
    if (n.type === "questionBeat") {
      const qd = n.data as FolioMapQuestionBeatData;
      const proj = derived.byQuestion.get(qd.questionId);
      const rows: QuestionBeatRowData[] = (proj?.rows ?? []).map((row) => ({
        rowId: row.rowId,
        label: row.label,
        ...(row.slotAKind
          ? { slotAKind: row.slotAKind, slotALabel: row.slotALabel }
          : {}),
        ...(row.slotBKind
          ? { slotBKind: row.slotBKind, slotBLabel: row.slotBLabel }
          : {}),
        tier: row.tier,
        tokenDelta: row.tokenDelta,
        child: row.child,
        dialoguePath: row.dialoguePath,
        replySummary: row.replySummary,
        dialogueMissing:
          row.dialoguePath !== "" && !knownPaths.has(row.dialoguePath),
        ...(branchView && row.dialoguePath
          ? (() => {
              const next = resolveBranchNext(branchView, row.dialoguePath);
              return {
                nextQuestionState: next.state,
                ...(next.state === "linked" || next.state === "missing"
                  ? { nextQuestionLabel: next.label }
                  : {}),
              };
            })()
          : {}),
      }));
      const data: QuestionBeatNodeData = {
        nodeId: n.id,
        questionId: qd.questionId,
        exists: Boolean(proj?.exists),
        questionName: proj?.questionName ?? "Missing Question",
        trackLabel: derived.trackLabels.get(n.id) ?? null,
        child: proj?.child ?? null,
        speaker: proj?.speaker ?? null,
        collapsed: qd.collapsed === true,
        rowCount: rows.length,
        rows,
        min: proj?.range?.min ?? null,
        max: proj?.range?.max ?? null,
        unscoredCount: proj?.unscoredRowIds.length ?? 0,
      };
      return { ...base, data };
    }
    // comboOutcome
    const cd = n.data as { questionId: string; rowId: string };
    const proj = derived.byQuestion.get(cd.questionId);
    const row = proj?.rows.find((r) => r.rowId === cd.rowId);
    const data: ComboOutcomeNodeData = {
      questionId: cd.questionId,
      rowId: cd.rowId,
      questionExists: Boolean(proj?.exists),
      rowExists: Boolean(row),
      label: row?.label ?? "",
      tier: row?.tier ?? "",
      tokenDelta: row?.tokenDelta ?? null,
      child: proj?.child ?? null,
      dialoguePath: row?.dialoguePath ?? "",
      unscored: row ? !row.scored : true,
    };
    return {
      ...base,
      hidden: hiddenIds.has(n.id),
      data,
    };
  });
}

function docToEdges(
  doc: FolioMapDocument,
  selectedIds: ReadonlySet<string>,
  formulas?: ThoughtFormulasDocument | null,
  branchView?: BranchLinkView | null
): Edge[] {
  // Render-time narrowing only: dangling `row:<deletedCombination>` wires are
  // ignored, collapsed question cards temporarily project row wires onto their
  // visible `out` handle, and persisted `.foliomap` edges are never mutated.
  const renderDoc = pruneDanglingWeekFlowRowEdges(doc, formulas);
  const offsets = computeParallelEdgeOffsets(renderDoc.edges, 44);
  const nodeById = new Map(renderDoc.nodes.map((n) => [n.id, n]));
  const hubIds = new Set(
    renderDoc.nodes.filter((n) => n.type === "hub").map((n) => n.id)
  );
  const collapsedBeatIds = new Set(
    renderDoc.nodes
      .filter(
        (n) =>
          n.type === "questionBeat" &&
          (n.data as FolioMapQuestionBeatData).collapsed === true
      )
      .map((n) => n.id)
  );
  const edges: Edge[] = renderDoc.edges.map((e) => {
    const loopBack =
      e.isLoopBack === true || e.role === "loop_back" || hubIds.has(e.source);
    const sourceNode = nodeById.get(e.source);
    const targetNode = nodeById.get(e.target);
    let sourceHandle = e.sourceHandle;
    if (sourceNode?.type === "questionBeat") {
      if (
        typeof sourceHandle === "string" &&
        sourceHandle.startsWith("row:") &&
        collapsedBeatIds.has(sourceNode.id)
      ) {
        sourceHandle = "out";
      } else if (!sourceHandle || sourceHandle === "right") {
        sourceHandle = "out";
      }
    }
    let targetHandle = e.targetHandle;
    if (
      targetNode?.type === "questionBeat" &&
      (!targetHandle || targetHandle === "left")
    ) {
      targetHandle = "in";
    }
    return {
      id: e.id,
      type: "mapEdge",
      source: e.source,
      target: e.target,
      sourceHandle,
      targetHandle,
      label: e.label,
      selected: selectedIds.has(e.id),
      animated: false,
      data: {
        parallelOffset: offsets.get(e.id)?.offset ?? 0,
        edgeLabel: e.label,
        isLoopBack: loopBack,
      },
    };
  });

  // Live `branch_links` row → beat wires: one dashed green edge per combo row
  // whose `.dialogue` carries a `next_question_id` pointing at a beat present
  // on this map. Render-only (never persisted), selectable and cuttable —
  // cutting syncs `next_question_id` back to END. Already deduped against
  // identical persisted wires by the core projection.
  for (const pe of projectWeekFlowBranchLinkEdges(renderDoc, formulas)) {
    const dialoguePath = pe.projectedBranchLink?.dialoguePath ?? "";
    edges.push({
      id: pe.id,
      type: "mapEdge",
      source: pe.source,
      target: pe.target,
      sourceHandle: pe.sourceHandle,
      targetHandle: pe.targetHandle,
      label: "→ NEXT",
      animated: false,
      data: {
        parallelOffset: 0,
        edgeLabel: "→ NEXT",
        projectedFromBranchLink: true,
        branchLinkPath: dialoguePath,
      },
    });
  }

  // Read-only Thought Connections continuation projection: dashed portal →
  // beat edges sourced from `branch_links`. Render-only (never persisted),
  // non-selectable, cut-immune; skipped when a manual edge already connects
  // the same pair so writers' wires are never shadowed.
  if (branchView) {
    const beatByQuestion = new Map<string, string>();
    const portals: { id: string; path: string }[] = [];
    for (const n of renderDoc.nodes) {
      if (n.type === "questionBeat") {
        beatByQuestion.set(
          (n.data as FolioMapQuestionBeatData).questionId,
          n.id
        );
      } else if (n.type === "dialogueFile") {
        portals.push({
          id: n.id,
          path: normalizeBranchKey((n.data as { path: string }).path),
        });
      }
    }
    const connected = new Set(
      renderDoc.edges.map((e) => `${e.source}->${e.target}`)
    );
    for (const portal of portals) {
      const next = branchView.links[portal.path]?.next_question_id ?? null;
      if (!next) continue;
      const beatId = beatByQuestion.get(next);
      if (!beatId) continue;
      if (
        connected.has(`${portal.id}->${beatId}`) ||
        connected.has(`${beatId}->${portal.id}`)
      ) {
        continue;
      }
      const name = branchView.nameById.get(next);
      const label = `→ ${name ?? "missing"}`;
      edges.push({
        id: `${PROJECTED_EDGE_PREFIX}${portal.path}->${beatId}`,
        type: "mapEdge",
        source: portal.id,
        target: beatId,
        sourceHandle: "right",
        targetHandle: "in",
        label,
        selectable: false,
        focusable: false,
        animated: false,
        data: {
          parallelOffset: 0,
          edgeLabel: label,
          projectedFromFormula: true,
          branchPath: portal.path,
        },
      });
    }
  }
  return edges;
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
  /** Live `thought_formulas.folioformula` document for Week Flow projections. */
  formulas?: ThoughtFormulasDocument | null;
  /** Canonical cast entries (`token_child_id`) used to resolve token tracks. */
  castEntries?: readonly WeekFlowCastEntry[];
  /** Teleport from a Week Flow question beat into Thought Connections. */
  onOpenQuestion?: (questionId: string) => void;
  /** Read-only `branch_links` teleport: focus that `.dialogue` path's Next
   *  Question picker in Thought Connections. */
  onOpenBranchLink?: (dialoguePath: string) => void;
  /** Two-way `branch_links` sync: Story Map row-handle wires write
   *  `branch_links[path].next_question_id` as the single source of truth
   *  (`null` = END). Optional `mapNext` commits the paired `.foliomap`
   *  mutation in the same undoable step. */
  onSetBranchLinkNextQuestion?: (
    dialoguePath: string,
    nextQuestionId: string | null,
    mapNext?: FolioMapDocument
  ) => void;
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
  formulas,
  castEntries,
  onOpenQuestion,
  onOpenBranchLink,
  onSetBranchLinkNextQuestion,
  onChange,
  onOpenScript,
  onFocusFolder,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: FolioMapCanvasProps) {
  const mode: FolioMapMode = doc.mode ?? "agnostic";
  const { screenToFlowPosition, flowToScreenPosition, fitView, getNodes, getViewport, setViewport } =
    useReactFlow();
  const { isMobile, isTouchDevice: isTouch } = useViewportMode();
  const { activeOverlay, closeOverlay, toggleOverlay } = useStudioOverlay();
  const pageViewportCache = usePageViewportCache();
  const defaultToolMode: MapToolMode = isTouch ? "pan" : "select";
  const initialSavedViewport = useRef(pageViewportCache.getViewport(`map:${mapPath}`));

  useEffect(() => {
    const key = `map:${mapPath}`;
    const saved = pageViewportCache.getViewport(key);
    if (saved) {
      const raf = requestAnimationFrame(() => {
        void setViewport(saved, { duration: 0 });
      });
      return () => {
        cancelAnimationFrame(raf);
        pageViewportCache.setViewport(key, getViewport());
      };
    }
    return () => {
      pageViewportCache.setViewport(key, getViewport());
    };
  }, [mapPath, pageViewportCache, setViewport, getViewport]);

  const [toolMode, setToolMode] = useState<MapToolMode>(defaultToolMode);
  const [portalSearch, setPortalSearch] = useState("");
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);
  const [clipboard, setClipboard] = useState<FolioMapClipboard | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [arranging, setArranging] = useState(false);
  /** Transient toast pill for `branch_links` wire feedback (sync / hints). */
  const [wireHint, setWireHint] = useState<string | null>(null);
  const wireHintTimer = useRef<number | null>(null);
  const showWireHint = useCallback((message: string) => {
    setWireHint(message);
    if (wireHintTimer.current !== null) {
      window.clearTimeout(wireHintTimer.current);
    }
    wireHintTimer.current = window.setTimeout(() => {
      setWireHint(null);
      wireHintTimer.current = null;
    }, 2400);
  }, []);
  useEffect(
    () => () => {
      if (wireHintTimer.current !== null) {
        window.clearTimeout(wireHintTimer.current);
      }
    },
    []
  );

  /** Normalized `.dialogue` path bound to a combo row of a formula question. */
  const rowDialoguePath = useCallback(
    (questionId: string, rowId: string): string => {
      for (const q of formulas?.questions ?? []) {
        if (q.question_id !== questionId) continue;
        const row = q.combinations.find((r) => r.id === rowId);
        return row ? normalizeBranchKey(row.dialoguePath) : "";
      }
      return "";
    },
    [formulas]
  );

  /** Question id carried by a `questionBeat` node (`""` when absent). */
  const beatQuestionId = (node: FolioMapNode | undefined): string =>
    node?.type === "questionBeat"
      ? ((node.data as FolioMapQuestionBeatData).questionId ?? "")
      : "";

  useEffect(() => {
    setMobilePaletteOpen(false);
  }, [mapPath, mode]);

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

  const weekFlow = useMemo(
    () =>
      mode === "week_flow"
        ? deriveWeekFlow(doc, formulas, castEntries)
        : EMPTY_DERIVED,
    [mode, doc, formulas, castEntries]
  );

  // Week Flow only: read-only `branch_links` projection source for row
  // badges, portal pills, and dashed continuation edges.
  const branchView = useMemo<BranchLinkView | null>(() => {
    if (mode !== "week_flow" || !formulas?.branch_links) return null;
    const nameById = new Map<string, string>();
    for (const q of formulas.questions) {
      nameById.set(q.question_id, q.question_name || q.question_id);
    }
    return { links: formulas.branch_links, nameById };
  }, [mode, formulas]);

  const [nodes, setNodes, onNodesChange] = useNodesState(
    docToNodes(
      doc,
      missingIds,
      selectedNodeIdsRef.current,
      weekFlow,
      knownFiles,
      branchView
    )
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    docToEdges(doc, selectedEdgeIdsRef.current, formulas, branchView)
  );

  // Selection-loop immunity: sync selection refs + React state in the SAME
  // batch as RF's node/edge change events so doc-driven resyncs (live Week
  // Flow projections, edits) never see a stale ref and bounce a selection
  // change back into React Flow (#185 class of loops).
  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => {
      onNodesChange(changes);
      let nextSel: Set<string> | null = null;
      for (const ch of changes) {
        if (ch.type === "select") {
          nextSel ??= new Set(selectedNodeIdsRef.current);
          if (ch.selected) nextSel.add(ch.id);
          else nextSel.delete(ch.id);
        }
      }
      if (nextSel && !sameIdSet(selectedNodeIdsRef.current, nextSel)) {
        selectedNodeIdsRef.current = nextSel;
        const list = Array.from(nextSel);
        setSelectedNodeIds((prev) =>
          sameIdListSet(prev, nextSel!) ? prev : list
        );
      }
    },
    [onNodesChange]
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      onEdgesChange(changes);
      let nextSel: Set<string> | null = null;
      for (const ch of changes) {
        if (ch.type === "select") {
          nextSel ??= new Set(selectedEdgeIdsRef.current);
          if (ch.selected) nextSel.add(ch.id);
          else nextSel.delete(ch.id);
        }
      }
      if (nextSel && !sameIdSet(selectedEdgeIdsRef.current, nextSel)) {
        selectedEdgeIdsRef.current = nextSel;
        const list = Array.from(nextSel);
        setSelectedEdgeIds((prev) =>
          sameIdListSet(prev, nextSel!) ? prev : list
        );
      }
    },
    [onEdgesChange]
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

    const hiddenIds = hiddenComboNodeIds(doc);
    const validNodes = new Set(
      doc.nodes.filter((n) => !hiddenIds.has(n.id)).map((n) => n.id)
    );
    const renderEdges = pruneDanglingWeekFlowRowEdges(doc, formulas).edges;
    const validEdges = new Set(
      renderEdges
        .filter((e) => !hiddenIds.has(e.source) && !hiddenIds.has(e.target))
        .map((e) => e.id)
    );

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
      sameIdListSet(prev, nextNodeSel) ? prev : nextNodeList
    );
    setSelectedEdgeIds((prev) =>
      sameIdListSet(prev, nextEdgeSel) ? prev : nextEdgeList
    );

    setNodes(
      docToNodes(doc, missingIds, nextNodeSel, weekFlow, knownFiles, branchView)
    );
    setEdges(docToEdges(doc, nextEdgeSel, formulas, branchView));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, missingIds, mapPath, weekFlow, knownFiles, formulas, branchView]);

  const handleSelectionChange = useCallback(
    ({ nodes: selNodes, edges: selEdges }: OnSelectionChangeParams) => {
      const nextNodeSel = new Set(selNodes.map((n) => n.id));
      const nextEdgeSel = new Set(selEdges.map((e) => e.id));
      const nodeChanged = !sameIdSet(selectedNodeIdsRef.current, nextNodeSel);
      const edgeChanged = !sameIdSet(selectedEdgeIdsRef.current, nextEdgeSel);
      if (!nodeChanged && !edgeChanged) return;
      if (nodeChanged) {
        selectedNodeIdsRef.current = nextNodeSel;
        const list = Array.from(nextNodeSel);
        setSelectedNodeIds((prev) =>
          sameIdListSet(prev, nextNodeSel) ? prev : list
        );
      }
      if (edgeChanged) {
        selectedEdgeIdsRef.current = nextEdgeSel;
        const list = Array.from(nextEdgeSel);
        setSelectedEdgeIds((prev) =>
          sameIdListSet(prev, nextEdgeSel) ? prev : list
        );
      }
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

  const titleDraft = useLiveTextDraft(doc.title, (next) =>
    commit((d) => ({ ...d, title: next }))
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
      const d = docRef.current;
      let sourceId = c.source;
      let targetId = c.target;
      let sourceHandle = c.sourceHandle;
      let targetHandle = c.targetHandle;
      if (
        !isWeekFlowRowHandle(sourceHandle) &&
        isWeekFlowRowHandle(targetHandle) &&
        d.nodes.find((n) => n.id === targetId)?.type === "questionBeat"
      ) {
        const tmpId = sourceId;
        sourceId = targetId;
        targetId = tmpId;
        const tmpH = sourceHandle;
        sourceHandle = targetHandle;
        targetHandle = tmpH;
      }
      const src = d.nodes.find((n) => n.id === sourceId);
      const tgt = d.nodes.find((n) => n.id === targetId);
      const weekFlowMode = (d.mode ?? "agnostic") === "week_flow";
      // Loop-back tagging: hub incoming/outgoing edges are loop/condition
      // returns; in Week Flow, non-milestone edges jumping strictly leftward
      // to an earlier rank column are also loop-backs.
      const loopBack = Boolean(
        src &&
          (src.type === "hub" ||
            tgt?.type === "hub" ||
            (weekFlowMode &&
              tgt &&
              tgt.type !== "milestone" &&
              tgt.position.x + 48 < src.position.x))
      );

      // Live `branch_links` wire: a `row:<comboId>` handle dragged onto a
      // question beat writes the sidecar (single source of truth) instead of
      // persisting a duplicate `.foliomap` edge. The card-level `out` header
      // handle stays a map-only convenience wire.
      if (
        onSetBranchLinkNextQuestion &&
        isWeekFlowRowHandle(sourceHandle) &&
        src?.type === "questionBeat" &&
        tgt?.type === "questionBeat"
      ) {
        const rowId = (sourceHandle as string).slice(
          WEEK_FLOW_ROW_HANDLE_PREFIX.length
        );
        const dialoguePath = rowDialoguePath(beatQuestionId(src), rowId);
        const nextQuestionId = beatQuestionId(tgt);
        if (dialoguePath && nextQuestionId) {
          // Strip a redundant legacy persisted wire on the same triple so the
          // projection never shadows a writer's manual edge twice.
          const dup = d.edges.find(
            (e) =>
              e.source === src.id &&
              e.target === tgt.id &&
              (e.sourceHandle ===
                `${WEEK_FLOW_ROW_HANDLE_PREFIX}${rowId}` ||
                e.sourceHandle === "out" ||
                !e.sourceHandle)
          );
          const mapNext = dup ? cutFolioMapEdges(d, [dup.id]) : undefined;
          onSetBranchLinkNextQuestion(dialoguePath, nextQuestionId, mapNext);
          showWireHint("NEXT linked — branch_links updated");
          return;
        }
        if (!dialoguePath) {
          showWireHint("Assign a .dialogue file to sync NEXT:");
        }
      }
      commit((dd) =>
        addFolioMapEdge(dd, {
          source: sourceId,
          target: targetId,
          sourceHandle,
          targetHandle,
          ...(loopBack ? { isLoopBack: true, role: "loop_back" } : {}),
        })
      );
    },
    [commit, onSetBranchLinkNextQuestion, rowDialoguePath, showWireHint]
  );

  /**
   * Delete/cut sync for `branch_links` wires. Projected `branchlink:` edges
   * only clear `next_question_id` (nothing is persisted); legacy persisted
   * row→beat duplicates whose triple matches the live link are removed from
   * `.foliomap` inside the same paired undo step. Returns the handled edge
   * ids so callers skip their own commit for them.
   */
  const syncBranchLinkCuts = useCallback(
    (edgeIds: readonly string[]): Set<string> => {
      const handled = new Set<string>();
      if (!onSetBranchLinkNextQuestion || edgeIds.length === 0) return handled;
      const d = docRef.current;
      const byId = new Map(
        projectWeekFlowBranchLinkEdges(d, formulas).map((e) => [e.id, e])
      );
      const legacyIds: string[] = [];
      const legacyPaths: string[] = [];
      for (const id of edgeIds) {
        const pe = byId.get(id);
        if (pe) {
          if (pe.projectedBranchLink) {
            onSetBranchLinkNextQuestion(
              pe.projectedBranchLink.dialoguePath,
              null
            );
            showWireHint("NEXT cleared — wire cut back to END");
          }
          handled.add(id);
          continue;
        }
        if (id.startsWith(BRANCH_LINK_EDGE_PREFIX)) {
          handled.add(id);
          continue;
        }
        const e = d.edges.find((x) => x.id === id);
        if (!e || !isWeekFlowRowHandle(e.sourceHandle)) continue;
        const src = d.nodes.find((n) => n.id === e.source);
        const nextQuestionId = beatQuestionId(
          d.nodes.find((n) => n.id === e.target)
        );
        if (src?.type !== "questionBeat" || !nextQuestionId) continue;
        const rowId = (e.sourceHandle as string).slice(
          WEEK_FLOW_ROW_HANDLE_PREFIX.length
        );
        const dialoguePath = rowDialoguePath(beatQuestionId(src), rowId);
        if (!dialoguePath) continue;
        const linked =
          (formulas?.branch_links?.[dialoguePath]?.next_question_id ?? null) ===
          nextQuestionId;
        if (linked) {
          legacyIds.push(id);
          legacyPaths.push(dialoguePath);
        }
      }
      if (legacyIds.length > 0) {
        legacyIds.forEach((id) => handled.add(id));
        const mapNext = cutFolioMapEdges(d, legacyIds);
        legacyPaths.forEach((path, i) => {
          onSetBranchLinkNextQuestion(
            path,
            null,
            i === legacyPaths.length - 1 ? mapNext : undefined
          );
        });
        showWireHint("NEXT cleared — wire cut back to END");
      }
      return handled;
    },
    [formulas, onSetBranchLinkNextQuestion, rowDialoguePath, showWireHint]
  );

  const onToggleBeatCollapse = useCallback(
    (nodeId: string) => {
      commit((d) => {
        let changed = false;
        const nodes = d.nodes.map((n) => {
          if (n.id !== nodeId || n.type !== "questionBeat") return n;
          const cur = n.data as FolioMapQuestionBeatData;
          changed = true;
          const nextData: FolioMapQuestionBeatData = cur.collapsed
            ? { questionId: cur.questionId }
            : { questionId: cur.questionId, collapsed: true };
          return { ...n, data: nextData };
        });
        return changed ? { ...d, nodes } : d;
      });
    },
    [commit]
  );

  const toggleMode = useCallback(() => {
    commit((d) => ({
      ...d,
      mode: (d.mode ?? "agnostic") === "week_flow" ? "agnostic" : "week_flow",
    }));
  }, [commit]);

  const onCutEdge = useCallback(
    (edgeId: string) => {
      // Render-only portal `branch_links` projections are cut-immune (their
      // source of truth stays in Thought Connections Entry links).
      if (edgeId.startsWith(PROJECTED_EDGE_PREFIX)) return;
      const handled = syncBranchLinkCuts([edgeId]);
      if (handled.has(edgeId)) return;
      commit((d) => cutFolioMapEdges(d, [edgeId]));
    },
    [commit, syncBranchLinkCuts]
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
      const ids = deleted
        .map((e) => e.id)
        .filter((id) => !id.startsWith(PROJECTED_EDGE_PREFIX));
      if (ids.length === 0) return;
      const handled = syncBranchLinkCuts(ids);
      const remaining = ids.filter((id) => !handled.has(id));
      if (remaining.length === 0) return;
      commit((d) => cutFolioMapEdges(d, remaining));
    },
    [commit, syncBranchLinkCuts]
  );

  const handleDeleteSelected = useCallback(() => {
    const nIds = Array.from(selectedNodeIdsRef.current);
    const eIds = Array.from(selectedEdgeIdsRef.current);
    if (nIds.length === 0 && eIds.length === 0) return;
    const handled = syncBranchLinkCuts(eIds);
    const remainingEdgeIds = eIds.filter((id) => !handled.has(id));
    if (nIds.length === 0 && remainingEdgeIds.length === 0) return;
    commit((d) => deleteFolioMapSelection(d, nIds, remainingEdgeIds));
  }, [commit, syncBranchLinkCuts]);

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
      if ((current.mode ?? "agnostic") === "week_flow") {
        // Track-aware deterministic arrangement: spine gates/hubs on top,
        // Gab/Jas/other bands in parallel columns, combo outcomes right of
        // their beat so loop-backs route below without crossing cards.
        const positions = computeWeekFlowArrangement(
          current,
          formulas,
          castEntries
        );
        let changed = false;
        const nextNodes = current.nodes.map((n) => {
          const placed = positions[n.id];
          if (!placed) return n;
          const x = snap(placed.x);
          const y = snap(placed.y);
          if (n.position.x === x && n.position.y === y) return n;
          changed = true;
          return { ...n, position: { x, y } };
        });
        if (changed) onChange({ ...current, nodes: nextNodes });
        window.requestAnimationFrame(() => {
          void fitView({ padding: 0.2, duration: 200 });
        });
        return;
      }
      const validNodeIds = new Set(current.nodes.map((n) => n.id));
      const rfById = new Map(getNodes().map((n) => [n.id, n]));
      const specs = current.nodes.map((n) => {
        const rf = rfById.get(n.id);
        const fallback = defaultNodeSize(n.type);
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
  }, [arranging, castEntries, fitView, formulas, getNodes, onChange]);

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

  /* Sidebar → canvas drop (v3.0.1) + Week Flow palette drop: real flow
   * coordinates, grid-aligned, centred under the cursor, never buried. */
  const [dragOver, setDragOver] = useState(false);
  const carriesDropPayload = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    return (
      types.includes("application/x-foliolit-scriptref") ||
      types.includes(MIME_MAP_QUESTION) ||
      types.includes(MIME_MAP_GATE) ||
      types.includes(MIME_MAP_HUB)
    );
  };

  const nudgeFree = (
    d: FolioMapDocument,
    startX: number,
    startY: number
  ): { x: number; y: number } => {
    let x = snap(startX);
    let y = snap(startY);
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
    return { x, y };
  };

  const paletteInsertCenter = useCallback(() => {
    const rect = flowWrapRef.current?.getBoundingClientRect();
    if (!rect) return { x: 400, y: 300 };
    return screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  }, [screenToFlowPosition]);

  /** Create one unified `questionBeat` card (stacked rows live in the card). */
  const addQuestionBeatAt = useCallback(
    (questionId: string, startX: number, startY: number) => {
      const qid = questionId.trim();
      if (!qid) return;
      commit((d) => {
        const { x: bx, y: by } = nudgeFree(d, startX, startY);
        const beatId = nextFolioMapId(
          d.nodes.map((n) => n.id),
          "node_question"
        );
        const beatNode: FolioMapNode = {
          id: beatId,
          type: "questionBeat",
          position: { x: bx, y: by },
          data: { questionId: qid },
        };
        return { ...d, nodes: [...d.nodes, beatNode] };
      });
    },
    [commit]
  );

  const addGateAt = useCallback(
    (
      label: string,
      gate: "gab" | "jas" | "week" | undefined,
      startX: number,
      startY: number
    ) => {
      commit((d) => {
        const { x, y } = nudgeFree(d, startX, startY);
        const node: FolioMapNode = {
          id: nextFolioMapId(
            d.nodes.map((n) => n.id),
            "node_gate"
          ),
          type: "milestone",
          position: {
            x: snap(x),
            y: snap(y),
          },
          data: gate ? { label, gate } : { label },
        };
        return { ...d, nodes: [...d.nodes, node] };
      });
    },
    [commit]
  );

  const addHubAt = useCallback(
    (label: string, startX: number, startY: number) => {
      commit((d) => {
        const { x, y } = nudgeFree(d, startX, startY);
        const node: FolioMapNode = {
          id: nextFolioMapId(
            d.nodes.map((n) => n.id),
            "node_hub"
          ),
          type: "hub",
          position: {
            x: snap(x),
            y: snap(y),
          },
          data: { label },
        };
        return { ...d, nodes: [...d.nodes, node] };
      });
    },
    [commit]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const cursor = screenToFlowPosition({ x: e.clientX, y: e.clientY });

      // 1) Week Flow palette: Questions → unified questionBeat card.
      const questionPayload = e.dataTransfer.getData(MIME_MAP_QUESTION).trim();
      if (questionPayload) {
        addQuestionBeatAt(questionPayload, cursor.x - 130, cursor.y - 56);
        return;
      }

      // 2) Week Flow palette: gate (milestone) drag item.
      const gateRaw = e.dataTransfer.getData(MIME_MAP_GATE);
      if (gateRaw) {
        let payload: {
          label?: string;
          gate?: "gab" | "jas" | "week";
        } | null = null;
        try {
          payload = JSON.parse(gateRaw) as {
            label?: string;
            gate?: "gab" | "jas" | "week";
          };
        } catch {
          payload = null;
        }
        const label =
          payload && typeof payload.label === "string" && payload.label.trim()
            ? payload.label.trim()
            : "Milestone";
        const gate =
          payload &&
          (payload.gate === "gab" ||
            payload.gate === "jas" ||
            payload.gate === "week")
            ? payload.gate
            : undefined;
        addGateAt(label, gate, cursor.x - 110, cursor.y - 48);
        return;
      }

      // 3) Week Flow palette: hub drag item.
      const hubRaw = e.dataTransfer.getData(MIME_MAP_HUB);
      if (hubRaw) {
        let label = "Not done";
        try {
          const payload = JSON.parse(hubRaw) as { label?: string };
          if (typeof payload?.label === "string" && payload.label.trim()) {
            label = payload.label.trim();
          }
        } catch {
          /* keep fallback label */
        }
        addHubAt(label, cursor.x - 90, cursor.y - 36);
        return;
      }

      // 4) Sidebar script/folder portal drop (original agnostic behavior).
      const raw = e.dataTransfer.getData("application/x-foliolit-scriptref");
      if (!raw) return;
      let payload: { path: string; kind: "file" | "folder"; label: string };
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      commit((d) => {
        const { x, y } = nudgeFree(
          d,
          cursor.x - PORTAL_SIZE.w / 2,
          cursor.y - PORTAL_SIZE.h / 2
        );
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
    [addQuestionBeatAt, commit, screenToFlowPosition]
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
    const hiddenIds = hiddenComboNodeIds(docRef.current);
    const rects = docRef.current.nodes
      .filter((n) => !hiddenIds.has(n.id))
      .map((n) => {
        const rf = rfById.get(n.id);
        const fallback = defaultNodeSize(n.type);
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
          // Dashed `branch_links` projections are render-only: slice-immune.
          if (!edgeId || pathEl.hasAttribute("data-projected-edge")) return;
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
          const sSize = defaultNodeSize(sn.type);
          const tSize = defaultNodeSize(tn.type);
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
      onOpenQuestion: (questionId: string) => onOpenQuestion?.(questionId),
      onOpenBranchLink: (dialoguePath: string) =>
        onOpenBranchLink?.(dialoguePath),
      onToggleBeatCollapse,
      isCutMode: toolMode === "cut",
    }),
    [
      onNoteText,
      onOpenScript,
      onFocusFolder,
      onCutEdge,
      onEditEdgeLabel,
      onOpenQuestion,
      onOpenBranchLink,
      onToggleBeatCollapse,
      toolMode,
    ]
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
        data-map-mode={mode}
        className={`relative h-full w-full ${canvasModeClass}`}
        onPointerDown={handleWrapPointerDown}
        onPointerMove={handleWrapPointerMove}
        onPointerUp={handleWrapPointerUp}
        onPointerCancel={handleWrapPointerCancel}
        onDrop={onDrop}
        onDragOver={(e) => {
          if (!carriesDropPayload(e)) return;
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
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onSelectionChange={handleSelectionChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onNodesDelete={onNodesDelete}
          onEdgesDelete={onEdgesDelete}
          onMoveStart={() => setGestureActive(true)}
          onMoveEnd={() => {
            setGestureActive(false);
            pageViewportCache.setViewport(`map:${mapPath}`, getViewport());
          }}
          onEdgeClick={(_, edge) => {
            const ed = (edge.data ?? {}) as {
              projectedFromFormula?: boolean;
              branchPath?: string;
            };
            if (ed.projectedFromFormula) {
              if (!justSlicedRef.current && ed.branchPath) {
                onOpenBranchLink?.(ed.branchPath);
              }
              return;
            }
            if (toolMode === "cut" && !justSlicedRef.current) {
              onCutEdge(edge.id);
            }
          }}
          onEdgeDoubleClick={(_, edge) => {
            const ed = (edge.data ?? {}) as {
              projectedFromFormula?: boolean;
              branchPath?: string;
            };
            if (ed.projectedFromFormula) {
              if (ed.branchPath) onOpenBranchLink?.(ed.branchPath);
              return;
            }
            if (toolMode === "cut") return;
            setLabelDraft({
              edgeId: edge.id,
              value: typeof edge.label === "string" ? edge.label : "",
            });
          }}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={52}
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
          fitView={!initialSavedViewport.current}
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
            {mode === "week_flow"
              ? "Drop to place it on the Week Flow map"
              : "Drop to place a portal here"}
          </div>
        )}

        {wireHint && (
          <div
            data-testid="mss-map-wire-hint"
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm"
            style={{
              borderColor: "#059669",
              background: "color-mix(in srgb, #059669 10%, var(--mss-card-bg))",
              color: "#047857",
            }}
          >
            {wireHint}
          </div>
        )}

        {/* Top-left floating bar: title, add-note, drop hint. */}
        <div
          data-testid="mss-map-top-bar"
          className="mss-pill absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs shadow-sm"
          style={{
            borderColor: "var(--mss-border)",
            background: "var(--mss-card-bg)",
          }}
        >
          <MapIcon
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--mss-ink-muted)" }}
            aria-hidden="true"
          />
          <input
            ref={titleDraft.ref}
            aria-label="Story map title"
            data-testid="mss-map-title"
            defaultValue={titleDraft.defaultValue}
            onChange={titleDraft.onChange}
            onFocus={titleDraft.onFocus}
            onBlur={titleDraft.onBlur}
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
          <button
            type="button"
            data-testid="mss-map-mode-toggle"
            data-map-mode={mode}
            aria-pressed={mode === "week_flow"}
            title={
              mode === "week_flow"
                ? "Switch to Normal Story Map (notes + dialogue portals)"
                : "Switch to Week Template (game architecture flow, planning only)"
            }
            onClick={toggleMode}
            className="mss-pill min-h-[34px] sm:min-h-0 whitespace-nowrap border px-2.5 py-0.5 font-semibold"
            style={
              mode === "week_flow"
                ? {
                    borderColor: "var(--mss-cta)",
                    background: "var(--accent-soft)",
                    color: "var(--mss-cta)",
                  }
                : {
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-ink)",
                  }
            }
          >
            {mode === "week_flow" ? "Week Flow" : "Notes"}
          </button>
          <span className="hidden md:inline" style={{ color: "var(--mss-ink-muted)" }}>
            {mode === "week_flow"
              ? "drag Questions / gates from the palette"
              : "add notes or drag scripts/folders from the sidebar here"}
          </span>
        </div>

        {/* Week Flow palette: drag Questions (live projections) + gate/hub anchors. */}
        {mode === "week_flow" && isMobile && (
          <button
            type="button"
            data-testid="mss-map-week-palette-toggle"
            aria-expanded={mobilePaletteOpen}
            aria-controls="mss-map-week-palette-panel"
            onClick={() => setMobilePaletteOpen((prev) => !prev)}
            className="mss-pill absolute left-3 top-[4.25rem] z-20 inline-flex min-h-[36px] items-center gap-1.5 border px-3 py-1 text-[11px] font-semibold shadow-sm"
            style={{
              borderColor: mobilePaletteOpen
                ? "var(--mss-cta)"
                : "var(--mss-border)",
              background: mobilePaletteOpen
                ? "var(--accent-soft)"
                : "var(--mss-card-bg)",
              color: mobilePaletteOpen ? "var(--mss-cta)" : "var(--mss-ink)",
            }}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Palette</span>
          </button>
        )}
        {mode === "week_flow" && (!isMobile || mobilePaletteOpen) && (
          <aside
            id="mss-map-week-palette-panel"
            data-testid="mss-map-week-palette"
            aria-label="Week Flow palette"
            className={`absolute bottom-[4.5rem] left-3 z-20 w-[220px] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border p-2.5 text-[11px] shadow-sm ${
              isMobile ? "top-[6.9rem]" : "top-16 sm:top-14"
            }`}
            style={{
              borderRadius: 14,
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
          >
            <div
              className="mb-1 text-[10px] font-bold uppercase tracking-wide"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              Week Flow palette
            </div>
            <div
              className="mb-1 text-[10px] font-semibold"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              {isMobile ? "Tap + to place on map" : "Questions — drag onto the map"}
            </div>
            <div className="mb-2 space-y-1">
              {(formulas?.questions ?? []).map((q) => {
                const proj = weekFlow.byQuestion.get(q.question_id);
                const child = proj?.child ?? null;
                const color =
                  child === "gab"
                    ? "#059669"
                    : child === "jas"
                      ? "#0284c7"
                      : "var(--mss-ink-muted)";
                return (
                  <div
                    key={q.question_id}
                    draggable
                    data-testid="mss-map-palette-question"
                    data-question-id={q.question_id}
                    data-child={child ?? "none"}
                    title={`Drag "${q.question_name || q.question_id}" onto the map to add a live Question beat`}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(MIME_MAP_QUESTION, q.question_id);
                      e.dataTransfer.setData("text/plain", q.question_id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="flex cursor-grab items-center gap-1.5 rounded border px-1.5 py-1 select-none"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    <WEEK_FLOW_QUESTION_ICON
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--mss-ink-muted)" }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {q.question_name || q.question_id}
                    </span>
                    <span
                      className="shrink-0 text-[9px] font-bold uppercase"
                      style={{ color }}
                    >
                      {child === "gab" ? "Gab" : child === "jas" ? "Jas" : "—"}
                    </span>
                    <button
                      type="button"
                      aria-label={`Add ${q.question_name || q.question_id} to map`}
                      title="Place at canvas center"
                      onClick={(e) => {
                        e.stopPropagation();
                        const center = paletteInsertCenter();
                        addQuestionBeatAt(
                          q.question_id,
                          center.x - 130,
                          center.y - 56
                        );
                        if (isMobile) setMobilePaletteOpen(false);
                      }}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition-opacity hover:opacity-80"
                      style={{
                        borderColor: "var(--mss-border)",
                        color: "var(--mss-cta)",
                      }}
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
              {(formulas?.questions?.length ?? 0) === 0 && (
                <p
                  className="text-[10px]"
                  style={{ color: "var(--mss-ink-muted)" }}
                >
                  No Questions yet — create one in Thought Connections.
                </p>
              )}
            </div>
            <div
              className="space-y-1 border-t pt-2"
              style={{ borderColor: "var(--mss-border)" }}
            >
              <div
                className="text-[10px] font-semibold"
                style={{ color: "var(--mss-ink-muted)" }}
              >
                {isMobile ? "Anchors — tap + to place" : "Anchors — drag onto the map"}
              </div>
              {WEEK_FLOW_GATE_PALETTE_ITEMS.map((item) => (
                <div
                  key={item.label}
                  draggable
                  data-testid="mss-map-palette-gate"
                  data-label={item.label}
                  data-gate={item.gate ?? ""}
                  title={`Drag "${item.label}" onto the map`}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      MIME_MAP_GATE,
                      JSON.stringify({ label: item.label, gate: item.gate })
                    );
                    e.dataTransfer.setData("text/plain", item.label);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  className="flex cursor-grab items-center gap-1.5 rounded border px-1.5 py-1 select-none"
                  style={{ borderColor: "var(--mss-border)" }}
                >
                  <item.icon
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: item.accent }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {item.label}
                  </span>
                  <button
                    type="button"
                    aria-label={`Add ${item.label} to map`}
                    title="Place at canvas center"
                    onClick={(e) => {
                      e.stopPropagation();
                      const center = paletteInsertCenter();
                      addGateAt(
                        item.label,
                        item.gate,
                        center.x - 110,
                        center.y - 48
                      );
                      if (isMobile) setMobilePaletteOpen(false);
                    }}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition-opacity hover:opacity-80"
                    style={{
                      borderColor: "var(--mss-border)",
                      color: "var(--mss-cta)",
                    }}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
              <div
                draggable
                data-testid="mss-map-palette-hub"
                data-label="Not done"
                title='Drag "Not done" condition hub onto the map'
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    MIME_MAP_HUB,
                    JSON.stringify({ label: "Not done" })
                  );
                  e.dataTransfer.setData("text/plain", "Not done");
                  e.dataTransfer.effectAllowed = "copy";
                }}
                className="flex cursor-grab items-center gap-1.5 rounded border px-1.5 py-1 select-none"
                style={{ borderColor: "var(--mss-border)" }}
              >
                <WEEK_FLOW_HUB_PALETTE_ITEM.icon
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: WEEK_FLOW_HUB_PALETTE_ITEM.accent }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  Not done
                </span>
                <button
                  type="button"
                  aria-label="Add Not done hub to map"
                  title="Place at canvas center"
                  onClick={(e) => {
                    e.stopPropagation();
                    const center = paletteInsertCenter();
                    addHubAt("Not done", center.x - 90, center.y - 36);
                    if (isMobile) setMobilePaletteOpen(false);
                  }}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition-opacity hover:opacity-80"
                  style={{
                    borderColor: "var(--mss-border)",
                    color: "var(--mss-cta)",
                  }}
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          </aside>
        )}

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
        {isMobile ? (
          <div
            data-testid="mss-map-toolbar"
            role="toolbar"
            aria-label="Story map editing tools"
            className="mss-frosted mss-pill absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 border px-2 py-1 text-xs shadow-lg whitespace-nowrap"
            style={{
              borderColor: "var(--mss-border)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
          >
            <button
              type="button"
              data-testid="mss-map-tool-pan"
              aria-label="Pan tool"
              aria-pressed={toolMode === "pan"}
              onClick={() => setToolMode("pan")}
              className="mss-pill inline-flex min-h-[36px] shrink-0 items-center gap-1 px-2.5 py-1 font-medium"
              style={modeBtnStyle(toolMode === "pan")}
            >
              <Hand className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pan</span>
            </button>
            <button
              type="button"
              data-testid="mss-map-tool-select"
              aria-label="Select tool"
              aria-pressed={toolMode === "select"}
              onClick={() => setToolMode("select")}
              className="mss-pill inline-flex min-h-[36px] shrink-0 items-center gap-1 px-2.5 py-1 font-medium"
              style={modeBtnStyle(toolMode === "select")}
            >
              <MousePointer2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Select</span>
            </button>
            <button
              type="button"
              data-testid="mss-map-tool-cut"
              aria-label="Cut connection tool"
              aria-pressed={toolMode === "cut"}
              onClick={() =>
                setToolMode((prev) => (prev === "cut" ? defaultToolMode : "cut"))
              }
              className="mss-pill inline-flex min-h-[36px] shrink-0 items-center gap-1 px-2.5 py-1 font-medium"
              style={modeBtnStyle(toolMode === "cut", true)}
            >
              <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cut</span>
            </button>
            <button
              type="button"
              data-testid="mss-map-arrange"
              aria-label="Auto-arrange story map"
              disabled={doc.nodes.length === 0 || arranging}
              onClick={() => void handleAutoArrange()}
              className="mss-pill inline-flex min-h-[36px] shrink-0 items-center gap-1 px-2 py-1 font-medium disabled:opacity-35"
            >
              <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Arrange</span>
            </button>
            <button
              type="button"
              data-testid="mss-map-toolbar-more"
              aria-label="More map tools"
              aria-pressed={activeOverlay === "map-tools"}
              onClick={() => toggleOverlay("map-tools")}
              className="mss-pill inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center px-2 py-1 font-medium"
              style={modeBtnStyle(activeOverlay === "map-tools")}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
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
        )}

        {doc.nodes.length === 0 && (
          <div
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
            style={{ color: "var(--mss-ink-muted)" }}
          >
            <p className="max-w-sm text-center text-sm leading-relaxed">
              {mode === "week_flow" ? (
                <>
                  Plan the Week Flow for <b>{mapPath}</b>: add a note, or drag
                  Questions / gates / anchors from the Week Flow palette.
                  Double-click a portal to jump straight to it.
                </>
              ) : (
                <>
                  Plan the story in <b>{mapPath}</b>: add a note, or drag a
                  script / folder from the left sidebar to drop a portal onto
                  the map. Connect notes and portals with labeled wires, and
                  double-click a portal to jump straight to it.
                </>
              )}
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
