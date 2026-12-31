/**
 * Thought Connections 3-pane authoring workspace:
 * - Center: 3-column Sugiyama React Flow canvas over the active Question
 *   (Col 0 QuestionAnchorNode → Col 1 ThoughtMixNode → Col 2 DialogueBranchNode)
 *   plus sidecar-only FormulaNoteNode cards.
 * - Right: collapsible/resizable Words & Categories Table (`ThoughtCatalogPanel`).
 * - Bottom: collapsible Live Mix Tester & Linter (`ThoughtSimulatorBar`).
 * - Optional Modal: `.tres` Preview & Export Settings (`TresPreviewDrawer`).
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
  AlertTriangle,
  BoxSelect,
  ClipboardPaste,
  Copy,
  FileCode2,
  Hand,
  Lasso,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  MousePointer2,
  PanelRight,
  Play,
  Plus,
  Redo2,
  Scissors,
  StickyNote,
  Trash2,
  Undo2,
  Workflow,
} from "lucide-react";
import { polylinesIntersect, type MapPoint } from "@core/foliomap";
import { resolveTokenChildId } from "@core/characters";
import {
  canonicalizeSlots,
  deleteCategoryTag,
  deleteThought,
  deriveTier,
  generateFormulaUuid,
  lintThoughtFormulas,
  normalizeTokenDelta,
  renameCategoryTag,
  renameThoughtId,
  reorderWithinTier,
  getBranchUsageSummary,
  setBranchNextQuestion,
  suggestBranchFilenameForRow,
  type DerivedTier,
  type ExistingTresMetadata,
  type FormulaExportSettings,
  type FormulaLintDiagnostic,
  type FormulaMapNote,
  type QuestionEntry,
  type RecipeSlot,
  type ThoughtFormulasDocument,
  type ThoughtItem,
  type ThoughtRecipeRow,
} from "@core/thought-formulas";
import { isEditableTarget } from "../utils/is-editable-target";
import { FormulaErrorBoundary } from "./FormulaErrorBoundary";
import { useViewportMode } from "../hooks/useViewportMode";
import { useStudioOverlay } from "../hooks/useStudioOverlay";
import { usePageViewportCache } from "../navigation/PageViewportContext";
import { BottomSheet } from "../ui/BottomSheet";
import { LassoSelectionOverlay } from "../whiteboard/LassoSelectionOverlay";
import { findNodesInLasso, type Point2D } from "../whiteboard/lasso-geometry";
import {
  FormulaActionsProvider,
  SCRIPT_REF_MIME,
  THOUGHT_SLOT_MIME,
  type CastSpeakerOption,
  type CatalogHighlight,
  type FormulaActions,
} from "./FormulaActionsContext";
import { FormulaEdge, type FormulaEdgeData } from "./FormulaEdge";
import {
  DialogueBranchNode,
  FormulaNoteNode,
  QuestionAnchorNode,
  ThoughtMixNode,
  type DialogueBranchNodeData,
  type FormulaNoteNodeData,
  type QuestionAnchorNodeData,
  type ThoughtMixNodeData,
} from "./FormulaNodes";
import {
  BRANCH_NODE_SIZE,
  FORMULA_GRID,
  MIX_NODE_SIZE,
  QUESTION_NODE_SIZE,
  computeFormulaSugiyamaLayout,
} from "./formula-layout-adapter";
import { DialogueBranchPickerSheet } from "./DialogueBranchPickerSheet";
import { EntryBranchesPanel } from "./EntryBranchesPanel";
import { ThoughtBenchmarkSimulator } from "./ThoughtBenchmarkSimulator";
import { ThoughtCatalogPanel } from "./ThoughtCatalogPanel";
import { ThoughtMobileStackView } from "./ThoughtMobileStackView";
import { ThoughtSimulatorBar } from "./ThoughtSimulatorBar";
import { TresPreviewDrawer } from "./TresPreviewDrawer";

/** Module-scoped so React Flow never re-allocates node/edge types on render. */
const formulaNodeTypes = {
  questionAnchor: QuestionAnchorNode,
  thoughtMix: ThoughtMixNode,
  dialogueBranch: DialogueBranchNode,
  formulaNote: FormulaNoteNode,
} as const satisfies NodeTypes;

const formulaEdgeTypes = {
  formulaEdge: FormulaEdge,
} as const satisfies EdgeTypes;

export type FormulaToolMode = "select" | "pan" | "box" | "lasso" | "cut";

const CUT_DRAG_THRESHOLD = 6;
const PASTE_OFFSET_STEP = 32;
const COLLIDE_RADIUS = 40;
const COLLIDE_STEP = 28;

const snap = (v: number) => Math.round(v / FORMULA_GRID) * FORMULA_GRID;

interface FormulaClipboard {
  mixes: Array<{ row: ThoughtRecipeRow; pos: { x: number; y: number } }>;
  notes: FormulaMapNote[];
}

/** Order-insensitive id-list equality (selection ids are unique). */
function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length <= 1) return a[0] === b[0];
  const set = new Set(a);
  for (const id of b) {
    if (!set.has(id)) return false;
  }
  return true;
}

function shortFileName(repoPath: string): string {
  const parts = repoPath.split("/");
  return parts[parts.length - 1] || repoPath;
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

function nudgeForCollision(
  desired: { x: number; y: number },
  occupied: readonly { x: number; y: number }[]
): { x: number; y: number } {
  let x = snap(desired.x);
  let y = snap(desired.y);
  for (let i = 0; i < 16; i++) {
    const collides = occupied.some(
      (p) => Math.hypot(p.x - x, p.y - y) < COLLIDE_RADIUS
    );
    if (!collides) break;
    x = snap(x + COLLIDE_STEP);
    y = snap(y + COLLIDE_STEP);
  }
  return { x, y };
}

/**
 * Default top-Y for a mix card with no saved canvas position: vertically
 * centered against the (taller) Question anchor card. Keeps the first mix
 * comfortably inside the canvas framing instead of tucked under the TopBar.
 */
function defaultMixBaseY(question: QuestionEntry): number {
  return snap(
    question.canvas.questionPos.y +
      Math.max(0, (QUESTION_NODE_SIZE.height - MIX_NODE_SIZE.height) / 2)
  );
}

type NodeDataCache = Map<string, { sig: string; data: Record<string, unknown> }>;

function cachedData<T extends Record<string, unknown>>(
  cache: NodeDataCache | undefined,
  nodeId: string,
  data: T
): T {
  if (!cache) return data;
  const sig = JSON.stringify(data);
  const hit = cache.get(nodeId);
  if (hit && hit.sig === sig) {
    return hit.data as T;
  }
  cache.set(nodeId, { sig, data });
  return data;
}

function buildGraphFromQuestion(
  question: QuestionEntry,
  knownDialoguePaths: ReadonlySet<string>,
  selectedNodeIds: ReadonlySet<string>,
  selectedEdgeIds: ReadonlySet<string>,
  spotlightRowId: string | null,
  nodeDataCache?: NodeDataCache,
  castEntries?: readonly { name: string; token_child_id?: string | null }[]
): { nodes: Node[]; edges: Edge[] } {
  const qNodeId = `q:${question.question_id}`;
  const questionTokenChild = resolveTokenChildId(
    (question.asked_by ?? "").trim() || null,
    castEntries
  );

  // Group mixes by tier to compute explicit `#N` priority labels inside each tier.
  const tierGroups: Record<DerivedTier, ThoughtRecipeRow[]> = {
    T1: [],
    T2: [],
    T3: [],
    draft: [],
  };
  for (const row of question.combinations) {
    tierGroups[deriveTier(row.slotA, row.slotB)].push(row);
  }

  const tierRankMap = new Map<string, { tier: DerivedTier; rank: number; total: number }>();
  for (const tier of ["T1", "T2", "T3", "draft"] as const) {
    const list = tierGroups[tier];
    for (let i = 0; i < list.length; i++) {
      tierRankMap.set(list[i]!.id, { tier, rank: i, total: list.length });
    }
  }

  // Incoming count per dialogue branch path.
  const incomingCounts = new Map<string, number>();
  const portalPathSet = new Set<string>(Object.keys(question.canvas.portalNodes));
  for (const row of question.combinations) {
    const p = row.dialoguePath.trim();
    if (!p) continue;
    portalPathSet.add(p);
    incomingCounts.set(p, (incomingCounts.get(p) ?? 0) + 1);
  }

  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const seenNodeIds = new Set<string>();

  // Col 0: QuestionAnchorNode
  seenNodeIds.add(qNodeId);
  nodes.push({
    id: qNodeId,
    type: "questionAnchor",
    position: { ...question.canvas.questionPos },
    selected: selectedNodeIds.has(qNodeId),
    data: cachedData(nodeDataCache, qNodeId, {
      question_id: question.question_id,
      question_name: question.question_name,
      question_text: question.question_text,
      asked_by: (question.asked_by ?? "").trim() || null,
    } satisfies QuestionAnchorNodeData),
  });

  // Col 1: ThoughtMixNodes
  question.combinations.forEach((row, idx) => {
    const meta = tierRankMap.get(row.id) ?? {
      tier: deriveTier(row.slotA, row.slotB),
      rank: 0,
      total: 1,
    };
    const savedPos = question.canvas.mixPositions[row.id];
    const pos = savedPos ?? {
      x: 448,
      y: snap(defaultMixBaseY(question) + idx * (MIX_NODE_SIZE.height + 32)),
    };
    const mNodeId = `m:${row.id}`;
    seenNodeIds.add(mNodeId);
    nodes.push({
      id: mNodeId,
      type: "thoughtMix",
      position: { ...pos },
      selected: selectedNodeIds.has(mNodeId),
      data: cachedData(nodeDataCache, mNodeId, {
        rowId: row.id,
        tier: meta.tier,
        tierRank: meta.rank,
        tierTotal: meta.total,
        slotA: row.slotA,
        slotB: row.slotB,
        reply_summary: row.reply_summary,
        dialoguePath: row.dialoguePath,
        token_delta: normalizeTokenDelta(row.token_delta),
        tokenChild: questionTokenChild,
      } satisfies ThoughtMixNodeData),
    });

    // Dashed guide wire from Question tier socket → Mix card.
    const guideHandle =
      meta.tier === "T1"
        ? "tier-T1"
        : meta.tier === "T2"
          ? "tier-T2"
          : "tier-T3";
    edges.push({
      id: `guide:${row.id}`,
      type: "formulaEdge",
      source: qNodeId,
      sourceHandle: guideHandle,
      target: mNodeId,
      targetHandle: "in",
      selectable: false,
      focusable: false,
      data: {
        edgeKind: "guide",
        rowId: row.id,
        tier: meta.tier,
      } satisfies FormulaEdgeData,
    });

    // Solid reply wire from Mix card → Dialogue branch portal.
    const p = row.dialoguePath.trim();
    if (p) {
      const eId = `reply:${row.id}`;
      edges.push({
        id: eId,
        type: "formulaEdge",
        source: mNodeId,
        sourceHandle: "reply",
        target: `b:${p}`,
        targetHandle: "in",
        selected: selectedEdgeIds.has(eId),
        data: {
          edgeKind: "reply",
          rowId: row.id,
          isSpotlight: spotlightRowId === row.id,
        } satisfies FormulaEdgeData,
      });
    }
  });

  // Col 2: DialogueBranchNodes
  const sortedPaths = Array.from(portalPathSet).sort();
  sortedPaths.forEach((p, idx) => {
    const savedPos = question.canvas.portalNodes[p];
    const pos = savedPos ?? {
      x: 912,
      y: snap(48 + idx * (BRANCH_NODE_SIZE.height + 24)),
    };
    const bNodeId = `b:${p}`;
    seenNodeIds.add(bNodeId);
    nodes.push({
      id: bNodeId,
      type: "dialogueBranch",
      position: { ...pos },
      selected: selectedNodeIds.has(bNodeId),
      data: cachedData(nodeDataCache, bNodeId, {
        path: p,
        label: shortFileName(p),
        incomingCount: incomingCounts.get(p) ?? 0,
        missing: !knownDialoguePaths.has(p),
      } satisfies DialogueBranchNodeData),
    });
  });

  // Sidecar-only sticky notes
  for (const note of question.canvas.notes) {
    const nNodeId = `n:${note.id}`;
    seenNodeIds.add(nNodeId);
    nodes.push({
      id: nNodeId,
      type: "formulaNote",
      position: { ...note.position },
      selected: selectedNodeIds.has(nNodeId),
      data: cachedData(nodeDataCache, nNodeId, {
        noteId: note.id,
        text: note.text,
      } satisfies FormulaNoteNodeData),
    });
  }

  if (nodeDataCache) {
    for (const k of Array.from(nodeDataCache.keys())) {
      if (!seenNodeIds.has(k)) nodeDataCache.delete(k);
    }
  }

  return { nodes, edges };
}

export interface ThoughtConnectionsWorkspaceProps {
  doc: ThoughtFormulasDocument;
  activeQuestionId: string | null;
  knownDialoguePaths: ReadonlySet<string>;
  dialoguePathsMissingStart?: ReadonlySet<string>;
  /** Canonical `characters.foliocast` entries for the ASKED BY dropdown + lint. */
  castSpeakers?: readonly CastSpeakerOption[];
  /** Live `.dialogue` text keyed by repo path for the token-sync linter
   *  (`MISSING_DIALOGUE_ADD_TOKENS`). Optional / read-only. */
  dialogueContentsByPath?: Readonly<Record<string, string>>;
  /** Opt-in Focus / Declutter mode (collapses sidebar, Words panel + Live Mix
   *  Tester and forces the compact toolbar). Controlled by App so the Left
   *  Sidebar can react too; local fallback when rendered standalone. */
  focusMode?: boolean;
  onFocusModeChange?: (next: boolean) => void;
  existingTresMeta?:
    | ReadonlyMap<string, ExistingTresMetadata>
    | Readonly<Record<string, ExistingTresMetadata>>;
  parseError?: string;
  onResetParseError?: () => void;
  onChange: (
    next: ThoughtFormulasDocument,
    opts?: { coalesceKey?: string }
  ) => void;
  onActiveQuestionIdChange?: (questionId: string) => void;
  /** Fired when a Question's `question_id` is renamed (cascades into maps). */
  onQuestionIdRename?: (oldQuestionId: string, newQuestionId: string) => void;
  onCreateQuestion?: (name: string) => void;
  onOpenScript: (repoPath: string) => void;
  onPlayDialogueBranch?: (repoPath: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  externalTresRequest?: number;
  /** Opens the Words & Categories bank (e.g. from the Sidebar Tag Bank). */
  openWordsRequest?: number;
  /** Teleport focus: highlight a `.dialogue` branch's Next Question picker. */
  branchLinkFocus?: { dialoguePath: string; nonce: number } | null;
}

/** Same repo-relative `.dialogue` key normalization used by `branch_links`. */
function normalizeBranchPath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "")
    .replace(/\/+$/, "");
}

const EMPTY_BRANCH_LINKS: Readonly<Record<string, never>> = Object.freeze({});

export function ThoughtConnectionsWorkspace(
  props: ThoughtConnectionsWorkspaceProps
) {
  return (
    <ReactFlowProvider>
      <FormulaErrorBoundary>
        <ThoughtConnectionsWorkspaceInner {...props} />
      </FormulaErrorBoundary>
    </ReactFlowProvider>
  );
}

function ThoughtConnectionsWorkspaceInner({
  doc,
  activeQuestionId,
  knownDialoguePaths,
  dialoguePathsMissingStart,
  castSpeakers,
  dialogueContentsByPath,
  focusMode,
  onFocusModeChange,
  existingTresMeta,
  parseError,
  onResetParseError,
  onChange,
  onActiveQuestionIdChange,
  onQuestionIdRename,
  onCreateQuestion,
  onOpenScript,
  onPlayDialogueBranch,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  externalTresRequest,
  openWordsRequest,
  branchLinkFocus,
}: ThoughtConnectionsWorkspaceProps) {
  const { isMobile, isTablet, isDesktop, isTouchDevice } = useViewportMode();
  const isCompact = isMobile || isTablet;
  const { activeOverlay, openOverlay, closeOverlay, toggleOverlay } =
    useStudioOverlay();

  const { screenToFlowPosition, fitView, setCenter, getNodes, getViewport, setViewport } =
    useReactFlow();
  const pageViewportCache = usePageViewportCache();
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const activeQuestion = useMemo<QuestionEntry | null>(() => {
    if (doc.questions.length === 0) return null;
    if (activeQuestionId) {
      const hit = doc.questions.find((q) => q.question_id === activeQuestionId);
      if (hit) return hit;
    }
    return doc.questions[0] ?? null;
  }, [doc.questions, activeQuestionId]);

  const [toolMode, setToolMode] = useState<FormulaToolMode>("select");
  const mobileView = pageViewportCache.thoughtsMobileView;
  const setMobileView = pageViewportCache.setThoughtsMobileView;
  const [branchPickerRowId, setBranchPickerRowId] = useState<string | null>(null);
  const [desktopBenchmarkOpen, setDesktopBenchmarkOpen] = useState(false);
  const [desktopCatalogOpen, setDesktopCatalogOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("foliolit.formulaCatalogOpen");
      if (saved === "0") return false;
      if (saved === "1") return true;
    } catch {
      /* ignore storage errors */
    }
    return true;
  });
  const [desktopPreviewOpen, setDesktopPreviewOpen] = useState(false);
  // Mobile linter sheet clipboard snippet feedback (desktop mirror lives in
  // ThoughtSimulatorBar). Clipboard-only — never mutates `.dialogue`.
  const [copiedLintKey, setCopiedLintKey] = useState<string | null>(null);
  const copiedLintTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copiedLintTimerRef.current !== null) {
        window.clearTimeout(copiedLintTimerRef.current);
      }
    },
    []
  );
  const copyMobileLintSnippet = useCallback((key: string, snippet: string) => {
    try {
      void navigator.clipboard?.writeText(snippet).catch(() => {});
    } catch {
      /* clipboard unavailable — feedback still confirms the snippet text */
    }
    setCopiedLintKey(key);
    if (copiedLintTimerRef.current !== null) {
      window.clearTimeout(copiedLintTimerRef.current);
    }
    copiedLintTimerRef.current = window.setTimeout(() => {
      setCopiedLintKey(null);
      copiedLintTimerRef.current = null;
    }, 1600);
  }, []);

  // Focus / Declutter mode: controlled by App (so the Left Sidebar collapses
  // too); a local fallback keeps the workspace usable standalone.
  const [localFocusMode, setLocalFocusMode] = useState(false);
  const isFocusMode = focusMode ?? localFocusMode;
  const setFocusMode = useCallback(
    (next: boolean) => {
      if (onFocusModeChange) onFocusModeChange(next);
      else setLocalFocusMode(next);
    },
    [onFocusModeChange]
  );
  const toggleFocusMode = useCallback(
    () => setFocusMode(!isFocusMode),
    [setFocusMode, isFocusMode]
  );

  // Compact toolbar preference (persisted): compact keeps the primary tools
  // visible and tucks secondary power tools behind the "⋯ Tools" expander.
  const [toolbarCompactPref, setToolbarCompactPref] = useState<boolean>(() => {
    try {
      if (window.localStorage.getItem("foliolit.formulaToolbarCompact") === "0") {
        return false;
      }
    } catch {
      /* ignore storage errors */
    }
    return true;
  });
  const toolbarCompact = toolbarCompactPref || isFocusMode;
  const toggleToolbarCompact = useCallback(() => {
    setToolbarCompactPref((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "foliolit.formulaToolbarCompact",
          next ? "1" : "0"
        );
      } catch {
        /* ignore storage errors */
      }
      return next;
    });
  }, []);

  // Focus mode collapses the three auxiliary surfaces WITHOUT discarding
  // their underlying open state, so toggling Focus off restores them as-is.
  const catalogOpen = isFocusMode
    ? false
    : isCompact
      ? activeOverlay === "words"
      : desktopCatalogOpen;
  const benchmarkOpen = isFocusMode
    ? false
    : isCompact
      ? activeOverlay === "simulator"
      : desktopBenchmarkOpen;
  const previewOpen = isFocusMode
    ? false
    : isCompact
      ? activeOverlay === "tres"
      : desktopPreviewOpen;

  const toggleCatalog = useCallback(() => {
    if (isFocusMode) {
      // Explicit Words toggle while focused exits Focus and opens the panel.
      setFocusMode(false);
      if (isCompact) {
        openOverlay("words");
      } else {
        setDesktopCatalogOpen(true);
        try {
          window.localStorage.setItem("foliolit.formulaCatalogOpen", "1");
        } catch {
          /* ignore storage errors */
        }
      }
      return;
    }
    if (isCompact) {
      toggleOverlay("words");
      return;
    }
    setDesktopCatalogOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("foliolit.formulaCatalogOpen", next ? "1" : "0");
      } catch {
        /* ignore storage errors */
      }
      return next;
    });
  }, [isFocusMode, setFocusMode, isCompact, toggleOverlay, openOverlay]);

  const openCatalog = useCallback(() => {
    if (isFocusMode) setFocusMode(false);
    if (isCompact) {
      openOverlay("words");
      return;
    }
    setDesktopCatalogOpen(true);
    try {
      window.localStorage.setItem("foliolit.formulaCatalogOpen", "1");
    } catch {
      /* ignore storage errors */
    }
  }, [isFocusMode, setFocusMode, isCompact, openOverlay]);

  useEffect(() => {
    if (openWordsRequest && openWordsRequest > 0) openCatalog();
  }, [openWordsRequest, openCatalog]);

  const setBenchmarkOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      if (isFocusMode) setFocusMode(false);
      if (isCompact) {
        const current = activeOverlay === "simulator";
        const resolved = typeof next === "function" ? next(current) : next;
        if (resolved) openOverlay("simulator");
        else closeOverlay("simulator");
        return;
      }
      setDesktopBenchmarkOpen(next);
    },
    [
      isFocusMode,
      setFocusMode,
      isCompact,
      activeOverlay,
      openOverlay,
      closeOverlay,
    ]
  );

  const setPreviewOpen = useCallback(
    (next: boolean) => {
      if (isFocusMode && next) setFocusMode(false);
      if (isCompact) {
        if (next) openOverlay("tres");
        else closeOverlay("tres");
        return;
      }
      setDesktopPreviewOpen(next);
    },
    [isFocusMode, setFocusMode, isCompact, openOverlay, closeOverlay]
  );

  useEffect(() => {
    if (externalTresRequest && externalTresRequest > 0) {
      setPreviewOpen(true);
    }
  }, [externalTresRequest, setPreviewOpen]);

  // Focus mode dismisses any open compact overlay sheet.
  useEffect(() => {
    if (isFocusMode && isCompact) closeOverlay();
  }, [isFocusMode, isCompact, closeOverlay]);

  // Shift+F toggles Focus / Declutter mode (guarded inside text editors and
  // when a sidebar confirmation dialog owns the keyboard).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.key.toLowerCase() !== "f") return;
      if (isEditableTarget(e.target)) return;
      if (document.querySelector('[data-testid="mss-sidebar-confirm"]')) return;
      e.preventDefault();
      toggleFocusMode();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFocusMode]);

  // Gentle re-frame whenever the canvas area resizes (Focus toggle or the
  // desktop Words & Categories panel) so nodes never stay tucked under a
  // panel edge / clipped portal after a layout change.
  const prevFocusForFitRef = useRef(isFocusMode);
  const prevDesktopCatalogForFitRef = useRef(catalogOpen);
  useEffect(() => {
    const focusChanged = prevFocusForFitRef.current !== isFocusMode;
    const catalogChanged =
      isDesktop && prevDesktopCatalogForFitRef.current !== catalogOpen;
    prevFocusForFitRef.current = isFocusMode;
    prevDesktopCatalogForFitRef.current = catalogOpen;
    if (!focusChanged && !catalogChanged) return;
    const raf = requestAnimationFrame(() => {
      void fitView({ padding: 0.2, duration: 200 });
    });
    return () => cancelAnimationFrame(raf);
  }, [isFocusMode, catalogOpen, isDesktop, fitView]);

  const [highlight, setHighlight] = useState<CatalogHighlight | null>(null);
  const [spotlightRowId, setSpotlightRowId] = useState<string | null>(null);
  const [spotlightBranchPath, setSpotlightBranchPath] = useState<string | null>(null);
  // Teleport/highlight focus for a `.dialogue` path's Next Question picker
  // (combo rows + Entry branches panel share this transient ring).
  const [spotlightBranchLinkPath, setSpotlightBranchLinkPath] = useState<
    string | null
  >(null);
  const [entryPanelOpen, setEntryPanelOpen] = useState(false);
  const [sidebarDragActive, setSidebarDragActive] = useState(false);
  const [canvasDropHint, setCanvasDropHint] = useState<string | null>(null);

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const clipboardRef = useRef<FormulaClipboard | null>(null);
  const pasteCountRef = useRef(0);
  const [hasClipboard, setHasClipboard] = useState(false);

  const [lassoPoints, setLassoPoints] = useState<Point2D[]>([]);
  const lassoRef = useRef<Point2D[]>([]);
  const [cutStroke, setCutStroke] = useState<MapPoint[]>([]);
  const cutStrokeRef = useRef<MapPoint[]>([]);

  const nodeDataCacheRef = useRef<NodeDataCache>(new Map());
  const pendingFocusNodeIdRef = useRef<string | null>(null);
  const pendingRevealMixRef = useRef<string | null>(null);

  const viewportKey = activeQuestion ? `thoughts:${activeQuestion.question_id}` : null;
  const isCanvasMounted = Boolean(activeQuestion) && !(isMobile && mobileView === "stack");
  const initialSavedViewportRef = useRef(
    viewportKey ? pageViewportCache.getViewport(viewportKey) : null
  );
  const prevCanvasKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isCanvasMounted || !viewportKey) return;
    const isFirstMount = prevCanvasKeyRef.current === null;
    prevCanvasKeyRef.current = viewportKey;
    const saved = pageViewportCache.getViewport(viewportKey);
    let raf = 0;
    if (!pendingFocusNodeIdRef.current && !pendingRevealMixRef.current) {
      if (saved) {
        raf = requestAnimationFrame(() => {
          void setViewport(saved, { duration: 0 });
        });
      } else if (!isFirstMount) {
        raf = requestAnimationFrame(() => {
          void fitView({ padding: 0.2, duration: 0 });
        });
      }
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      pageViewportCache.setViewport(viewportKey, getViewport());
    };
  }, [isCanvasMounted, viewportKey, pageViewportCache, setViewport, getViewport, fitView]);

  // Gesture-scoped paint relief (`mss-panning`) covering both drag-pan and wheel-zoom.
  const gestureTimer = useRef<number | null>(null);
  const setGestureActive = useCallback((on: boolean) => {
    const host = wrapperRef.current;
    if (!host) return;
    if (gestureTimer.current !== null) {
      window.clearTimeout(gestureTimer.current);
      gestureTimer.current = null;
    }
    if (on) {
      host.classList.add("mss-panning");
    } else {
      gestureTimer.current = window.setTimeout(() => {
        host.classList.remove("mss-panning");
        gestureTimer.current = null;
      }, 140);
    }
  }, []);
  useEffect(() => {
    const host = wrapperRef.current;
    if (!host) return;
    const onWheel = () => {
      setGestureActive(true);
      setGestureActive(false);
    };
    host.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      host.removeEventListener("wheel", onWheel);
      if (gestureTimer.current !== null) {
        window.clearTimeout(gestureTimer.current);
      }
    };
  }, [setGestureActive]);

  // Reset per-question transient selection & spotlight when switching questions,
  // and execute any pending cross-question linter focus target.
  useEffect(() => {
    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
    setSpotlightRowId(null);
    setSpotlightBranchPath(null);
    setSpotlightBranchLinkPath(null);
    const pendingId = pendingFocusNodeIdRef.current;
    if (!pendingId || !activeQuestion) return;
    pendingFocusNodeIdRef.current = null;
    const raf = requestAnimationFrame(() => {
      const node = getNodes().find((n) => n.id === pendingId);
      if (node) {
        void setCenter(node.position.x + 150, node.position.y + 80, {
          zoom: 1,
          duration: 250,
        });
        setSelectedNodeIds([pendingId]);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeQuestion?.question_id, getNodes, setCenter]);

  // Track global sidebar drag state so drop zones subtly glow.
  useEffect(() => {
    const onDragStart = (e: DragEvent) => {
      if (
        e.dataTransfer &&
        Array.from(e.dataTransfer.types).includes(SCRIPT_REF_MIME)
      ) {
        setSidebarDragActive(true);
      }
    };
    const onDragEnd = () => setSidebarDragActive(false);
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("drop", onDragEnd);
    return () => {
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("drop", onDragEnd);
    };
  }, []);

  const speakerNames = useMemo(
    () => (castSpeakers ? castSpeakers.map((s) => s.name) : undefined),
    [castSpeakers]
  );
  const tokenCastEntries = useMemo(
    () =>
      castSpeakers
        ? castSpeakers.map((s) => ({
            name: s.name,
            token_child_id: s.tokenChildId ?? null,
          }))
        : undefined,
    [castSpeakers]
  );
  const activeQuestionTokenChild = useMemo(
    () =>
      resolveTokenChildId(
        (activeQuestion?.asked_by ?? "").trim() || null,
        tokenCastEntries
      ),
    [activeQuestion?.asked_by, tokenCastEntries]
  );

  const diagnostics = useMemo(
    () =>
      lintThoughtFormulas(doc, knownDialoguePaths, {
        dialoguePathsMissingStart,
        knownSpeakers: speakerNames,
        castEntries: tokenCastEntries,
        dialogueContentsByPath,
      }),
    [
      doc,
      knownDialoguePaths,
      dialoguePathsMissingStart,
      speakerNames,
      tokenCastEntries,
      dialogueContentsByPath,
    ]
  );

  const { lintByRowId, lintByQuestionId } = useMemo(() => {
    const byRow = new Map<string, FormulaLintDiagnostic[]>();
    const byQ = new Map<string, FormulaLintDiagnostic[]>();
    for (const d of diagnostics) {
      if (d.rowId) {
        const list = byRow.get(d.rowId);
        if (list) list.push(d);
        else byRow.set(d.rowId, [d]);
      } else if (d.questionId) {
        const list = byQ.get(d.questionId);
        if (list) list.push(d);
        else byQ.set(d.questionId, [d]);
      }
    }
    return { lintByRowId: byRow, lintByQuestionId: byQ };
  }, [diagnostics]);

  const selectedNodeSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedEdgeSet = useMemo(() => new Set(selectedEdgeIds), [selectedEdgeIds]);

  const graph = useMemo(() => {
    if (!activeQuestion) return { nodes: [], edges: [] };
    return buildGraphFromQuestion(
      activeQuestion,
      knownDialoguePaths,
      selectedNodeSet,
      selectedEdgeSet,
      spotlightRowId,
      nodeDataCacheRef.current,
      tokenCastEntries
    );
  }, [
    activeQuestion,
    knownDialoguePaths,
    selectedNodeSet,
    selectedEdgeSet,
    spotlightRowId,
    tokenCastEntries,
  ]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(graph.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(graph.edges);

  useEffect(() => {
    setNodes(graph.nodes);
  }, [graph.nodes, setNodes]);

  useEffect(() => {
    setEdges(graph.edges);
  }, [graph.edges, setEdges]);

  // Reveal a freshly added mix card: once React Flow has adopted the new node
  // into its store, frame the graph so the new card is never born off-viewport
  // or tucked under the TopBar.
  useEffect(() => {
    const targetId = pendingRevealMixRef.current;
    if (!targetId) return;
    if (!graph.nodes.some((n) => n.id === targetId)) return;
    let raf = 0;
    let tries = 0;
    const tick = () => {
      const adopted = getNodes().some((n) => n.id === targetId);
      if (!adopted && tries < 10) {
        tries += 1;
        raf = requestAnimationFrame(tick);
        return;
      }
      pendingRevealMixRef.current = null;
      void fitView({ padding: 0.2, duration: 200 });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [graph.nodes, getNodes, fitView]);

  /**
   * Selection single-source-of-truth bridge (fixes React #185).
   *
   * `selectedNodeIds` / `selectedEdgeIds` feed the `selected` flags of the
   * derived graph, and the sync effects push that graph back into React
   * Flow. React Flow separately reports its own selection through
   * `onNodesChange` / `onEdgesChange` (`select` changes) and — one commit
   * later — through `onSelectionChange`. If a select change only lands in
   * the local `nodes` state, any doc-driven graph rebuild (e.g. picking a
   * word into Slot A) recomputes the flags from the stale id state and the
   * sync effect overwrites the store selection; `SelectionListener` then
   * reports the previous ids, which rebuilds the graph again… an endless
   * `setNodes` oscillation (`Maximum update depth exceeded` inside
   * `StoreUpdater`). Applying select changes to the id state in the SAME
   * batch keeps both sides consistent so selection converges immediately.
   */
  const onNodesChangeWithSelection = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      onNodesChange(changes);
      if (!changes.some((c) => c.type === "select")) return;
      setSelectedNodeIds((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const c of changes) {
          if (c.type !== "select") continue;
          if (c.selected) {
            if (!next.has(c.id)) {
              next.add(c.id);
              changed = true;
            }
          } else if (next.delete(c.id)) {
            changed = true;
          }
        }
        return changed ? Array.from(next) : prev;
      });
    },
    [onNodesChange]
  );

  const onEdgesChangeWithSelection = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      onEdgesChange(changes);
      if (!changes.some((c) => c.type === "select")) return;
      setSelectedEdgeIds((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const c of changes) {
          if (c.type !== "select" || !c.id.startsWith("reply:")) continue;
          if (c.selected) {
            if (!next.has(c.id)) {
              next.add(c.id);
              changed = true;
            }
          } else if (next.delete(c.id)) {
            changed = true;
          }
        }
        return changed ? Array.from(next) : prev;
      });
    },
    [onEdgesChange]
  );

  // Ref for latest doc & activeQuestion inside callbacks without stale closures.
  const docRef = useRef(doc);
  docRef.current = doc;
  const activeQRef = useRef(activeQuestion);
  activeQRef.current = activeQuestion;

  const updateActiveQuestion = useCallback(
    (
      updater: (q: QuestionEntry) => QuestionEntry,
      opts?: { coalesceKey?: string }
    ) => {
      const currentDoc = docRef.current;
      const q = activeQRef.current;
      if (!q) return;
      const nextQ = updater(q);
      if (nextQ === q) return;
      const questions = currentDoc.questions.map((entry) =>
        entry.question_id === q.question_id ? nextQ : entry
      );
      onChange({ ...currentDoc, questions }, opts);
    },
    [onChange]
  );

  // -------------------------------------------------------------------------
  // Actions exposed to nodes/edges via FormulaActionsContext
  // -------------------------------------------------------------------------

  const onUpdateQuestion = useCallback(
    (patch: {
      question_id?: string;
      question_name?: string;
      question_text?: string;
      asked_by?: string | null;
    }) => {
      const q = activeQRef.current;
      if (!q) return;
      const nextId = patch.question_id?.trim();
      if (
        nextId &&
        nextId !== q.question_id &&
        docRef.current.questions.some(
          (other) =>
            other.question_id.toLowerCase() === nextId.toLowerCase() &&
            other !== q
        )
      ) {
        return;
      }
      // `asked_by` patch: normalize "" / whitespace → null ("Any / Set in Script").
      const askedByPatch =
        patch.asked_by !== undefined
          ? (patch.asked_by ?? "").trim() || null
          : undefined;
      const textCoalesceKind =
        patch.question_name !== undefined
          ? "name"
          : patch.question_text !== undefined
            ? "text"
            : null;
      updateActiveQuestion(
        (prev) => ({
          ...prev,
          ...(nextId ? { question_id: nextId } : {}),
          ...(patch.question_name !== undefined
            ? { question_name: patch.question_name }
            : {}),
          ...(patch.question_text !== undefined
            ? { question_text: patch.question_text }
            : {}),
          ...(askedByPatch !== undefined ? { asked_by: askedByPatch } : {}),
        }),
        {
          coalesceKey:
            nextId || askedByPatch !== undefined || textCoalesceKind === null
              ? undefined
              : `q-meta:${q.question_id}:${textCoalesceKind}`,
        }
      );
      if (nextId && nextId !== q.question_id) {
        onQuestionIdRename?.(q.question_id, nextId);
        onActiveQuestionIdChange?.(nextId);
      }
    },
    [updateActiveQuestion, onActiveQuestionIdChange, onQuestionIdRename]
  );

  const onUpdateMixSlot = useCallback(
    (rowId: string, which: "slotA" | "slotB", value: RecipeSlot | null) => {
      updateActiveQuestion((q) => ({
        ...q,
        combinations: q.combinations.map((r) => {
          if (r.id !== rowId) return r;
          const rawA = which === "slotA" ? value : r.slotA;
          const rawB = which === "slotB" ? value : r.slotB;
          const canon = canonicalizeSlots(rawA, rawB);
          return { ...r, slotA: canon.slotA, slotB: canon.slotB };
        }),
      }));
    },
    [updateActiveQuestion]
  );

  const onUpdateMixSummary = useCallback(
    (rowId: string, summary: string) => {
      updateActiveQuestion(
        (q) => ({
          ...q,
          combinations: q.combinations.map((r) =>
            r.id === rowId ? { ...r, reply_summary: summary } : r
          ),
        }),
        { coalesceKey: `mix-summary:${rowId}` }
      );
    },
    [updateActiveQuestion]
  );

  const onUpdateMixToken = useCallback(
    (rowId: string, value: number | null) => {
      const normalized = normalizeTokenDelta(value);
      updateActiveQuestion((q) => {
        let changed = false;
        const combinations = q.combinations.map((r) => {
          if (r.id !== rowId) return r;
          // No-op guard: clearing then blurring (or retyping the same score)
          // must not clone the question / record a redundant undo snapshot.
          if (normalizeTokenDelta(r.token_delta) === normalized) return r;
          changed = true;
          return { ...r, token_delta: normalized };
        });
        return changed ? { ...q, combinations } : q;
      });
    },
    [updateActiveQuestion]
  );

  const onReorderMix = useCallback(
    (rowId: string, direction: "up" | "down") => {
      updateActiveQuestion((q) => reorderWithinTier(q, rowId, direction));
    },
    [updateActiveQuestion]
  );

  const onAssignMixDialogue = useCallback(
    (rowId: string, dialoguePath: string) => {
      const clean = dialoguePath.trim();
      if (!clean) return;
      updateActiveQuestion((q) => {
        const combinations = q.combinations.map((r) =>
          r.id === rowId ? { ...r, dialoguePath: clean } : r
        );
        const portalNodes = Object.prototype.hasOwnProperty.call(
          q.canvas.portalNodes,
          clean
        )
          ? q.canvas.portalNodes
          : {
              ...q.canvas.portalNodes,
              [clean]: nudgeForCollision(
                {
                  x: 912,
                  y: q.canvas.mixPositions[rowId]?.y ?? 48,
                },
                Object.values(q.canvas.portalNodes)
              ),
            };
        return { ...q, combinations, canvas: { ...q.canvas, portalNodes } };
      });
    },
    [updateActiveQuestion]
  );

  const onClearMixDialogue = useCallback(
    (rowId: string) => {
      updateActiveQuestion((q) => ({
        ...q,
        combinations: q.combinations.map((r) =>
          r.id === rowId ? { ...r, dialoguePath: "" } : r
        ),
      }));
    },
    [updateActiveQuestion]
  );

  const onOpenBranchPicker = useCallback((rowId: string) => {
    setBranchPickerRowId(rowId);
  }, []);

  const handleDeleteMix = useCallback(
    (rowId: string) => {
      updateActiveQuestion((q) => {
        const combinations = q.combinations.filter((r) => r.id !== rowId);
        const mixPositions = { ...q.canvas.mixPositions };
        delete mixPositions[rowId];
        return {
          ...q,
          combinations,
          canvas: { ...q.canvas, mixPositions },
        };
      });
      setSelectedNodeIds((prev) => prev.filter((id) => id !== `m:${rowId}`));
      setSelectedEdgeIds((prev) =>
        prev.filter((id) => id !== `q->m:${rowId}` && id !== `reply:${rowId}`)
      );
    },
    [updateActiveQuestion]
  );

  const referencedPaths = useMemo(() => {
    const set = new Set<string>();
    for (const q of doc.questions) {
      for (const r of q.combinations) {
        const clean = r.dialoguePath.trim();
        if (clean) set.add(clean);
      }
    }
    return set;
  }, [doc.questions]);

  const onUpdateNoteText = useCallback(
    (noteId: string, text: string) => {
      updateActiveQuestion(
        (q) => ({
          ...q,
          canvas: {
            ...q.canvas,
            notes: q.canvas.notes.map((n) =>
              n.id === noteId ? { ...n, text } : n
            ),
          },
        }),
        { coalesceKey: `note:${noteId}` }
      );
    },
    [updateActiveQuestion]
  );

  const handleSpotlightChange = useCallback(
    (rowId: string | null, branchPath: string | null) => {
      setSpotlightRowId((prev) => (prev === rowId ? prev : rowId));
      setSpotlightBranchPath((prev) => (prev === branchPath ? prev : branchPath));
    },
    []
  );

  // Cross-view teleport (Story Map → Thought Connections): jump to the owning
  // Question, ring its row's Next Question picker, and auto-open the Entry
  // panel when the path is a standalone entry branch instead.
  useEffect(() => {
    if (!branchLinkFocus) return;
    const norm = normalizeBranchPath(branchLinkFocus.dialoguePath);
    if (!norm) return;
    const current = docRef.current;
    const owner = current.questions.find((q) =>
      q.combinations.some((r) => normalizeBranchPath(r.dialoguePath) === norm)
    );
    if (owner && owner.question_id !== activeQRef.current?.question_id) {
      onActiveQuestionIdChange?.(owner.question_id);
    }
    if (!owner && current.branch_links?.[norm]?.next_question_id) {
      setEntryPanelOpen(true);
    }
    setSpotlightBranchLinkPath(norm);
    const timer = window.setTimeout(
      () => setSpotlightBranchLinkPath(null),
      2600
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchLinkFocus?.nonce]);

  const existingQuestionIds = useMemo(
    () => new Set(doc.questions.map((q) => q.question_id.toLowerCase())),
    [doc.questions]
  );

  // Branch ⇄ Question continuation graph (`branch_links`, document-wide).
  // Stable empty-object identity keeps the actions memo from thrashing when
  // legacy documents have no `branch_links` key at all.
  const branchLinks = doc.branch_links ?? EMPTY_BRANCH_LINKS;
  const branchUsage = useMemo(() => getBranchUsageSummary(doc), [doc]);
  const questionOptions = useMemo(
    () =>
      doc.questions.map((q) => ({
        question_id: q.question_id,
        question_name: q.question_name,
      })),
    [doc.questions]
  );

  const handleSetBranchNextQuestion = useCallback(
    (dialoguePath: string, nextQuestionId: string | null) => {
      onChange(setBranchNextQuestion(docRef.current, dialoguePath, nextQuestionId), {
        coalesceKey: `branch-next:${normalizeBranchPath(dialoguePath)}`,
      });
    },
    [onChange]
  );

  const handleSelectQuestionFromBranch = useCallback(
    (questionId: string) => {
      if (questionId && questionId !== activeQRef.current?.question_id) {
        onActiveQuestionIdChange?.(questionId);
      }
    },
    [onActiveQuestionIdChange]
  );

  const actions = useMemo<FormulaActions>(
    () => ({
      thoughts: doc.thoughts,
      canonicalTags: doc.canonical_tags,
      castSpeakers: castSpeakers ?? [],
      questions: questionOptions,
      branchLinks,
      branchUsage,
      existingQuestionIds,
      knownDialoguePaths,
      highlight,
      spotlightRowId,
      spotlightBranchPath,
      spotlightBranchLinkPath,
      lintByRowId,
      lintByQuestionId,
      isCutMode: toolMode === "cut",
      sidebarDragActive,
      onUpdateQuestion,
      onUpdateMixSlot,
      onUpdateMixSummary,
      onUpdateMixToken,
      onReorderMix,
      onAssignMixDialogue,
      onClearMixDialogue,
      onOpenBranchPicker,
      onSetBranchNextQuestion: handleSetBranchNextQuestion,
      onSelectQuestion: handleSelectQuestionFromBranch,
      onCutReplyEdge: onClearMixDialogue,
      onUpdateNoteText,
      onOpenScript,
    }),
    [
      doc.thoughts,
      doc.canonical_tags,
      castSpeakers,
      questionOptions,
      branchLinks,
      branchUsage,
      existingQuestionIds,
      knownDialoguePaths,
      highlight,
      spotlightRowId,
      spotlightBranchPath,
      spotlightBranchLinkPath,
      lintByRowId,
      lintByQuestionId,
      toolMode,
      sidebarDragActive,
      onUpdateQuestion,
      onUpdateMixSlot,
      onUpdateMixSummary,
      onUpdateMixToken,
      onReorderMix,
      onAssignMixDialogue,
      onClearMixDialogue,
      onOpenBranchPicker,
      handleSetBranchNextQuestion,
      handleSelectQuestionFromBranch,
      onUpdateNoteText,
      onOpenScript,
    ]
  );

  // -------------------------------------------------------------------------
  // Toolbar mutations (add mix, add note, copy, paste, delete, auto-arrange)
  // -------------------------------------------------------------------------

  const handleAddMix = useCallback(
    (opts?: { slotA?: RecipeSlot | null; position?: { x: number; y: number } }) => {
      const created: { id: string | null } = { id: null };
      updateActiveQuestion((q) => {
        const id = generateFormulaUuid("mix");
        created.id = id;
        const occupied = Object.values(q.canvas.mixPositions);
        const pos = opts?.position
          ? { x: snap(opts.position.x), y: snap(opts.position.y) }
          : nudgeForCollision(
              {
                x: 448,
                y: defaultMixBaseY(q) + q.combinations.length * 48,
              },
              occupied
            );
        const row: ThoughtRecipeRow = {
          id,
          slotA: opts?.slotA ?? null,
          slotB: null,
          reply_summary: "",
          dialoguePath: "",
        };
        return {
          ...q,
          combinations: [...q.combinations, row],
          canvas: {
            ...q.canvas,
            mixPositions: { ...q.canvas.mixPositions, [id]: pos },
          },
        };
      });
      if (created.id) pendingRevealMixRef.current = `m:${created.id}`;
    },
    [updateActiveQuestion]
  );

  const handleAddNote = useCallback(() => {
    updateActiveQuestion((q) => {
      const id = generateFormulaUuid("note");
      const pos = nudgeForCollision(
        { x: 48, y: 280 },
        q.canvas.notes.map((n) => n.position)
      );
      return {
        ...q,
        canvas: {
          ...q.canvas,
          notes: [...q.canvas.notes, { id, text: "", position: pos }],
        },
      };
    });
  }, [updateActiveQuestion]);

  const handleCopy = useCallback(() => {
    const q = activeQRef.current;
    if (!q || selectedNodeIds.length === 0) return;
    const sel = new Set(selectedNodeIds);
    const mixes = q.combinations
      .filter((r) => sel.has(`m:${r.id}`))
      .map((row) => ({
        row: {
          ...row,
          slotA: row.slotA ? { ...row.slotA } : null,
          slotB: row.slotB ? { ...row.slotB } : null,
        },
        pos: { ...(q.canvas.mixPositions[row.id] ?? { x: 448, y: defaultMixBaseY(q) }) },
      }));
    const notes = q.canvas.notes
      .filter((n) => sel.has(`n:${n.id}`))
      .map((n) => ({ ...n, position: { ...n.position } }));
    if (mixes.length === 0 && notes.length === 0) return;
    clipboardRef.current = { mixes, notes };
    pasteCountRef.current = 0;
    setHasClipboard(true);
  }, [selectedNodeIds]);

  const handlePaste = useCallback(() => {
    const clip = clipboardRef.current;
    if (!clip || !activeQRef.current) return;
    pasteCountRef.current += 1;
    const offset = pasteCountRef.current * PASTE_OFFSET_STEP;
    const newSelected: string[] = [];

    updateActiveQuestion((q) => {
      const nextMixes = [...q.combinations];
      const nextMixPositions = { ...q.canvas.mixPositions };
      for (const item of clip.mixes) {
        const newId = generateFormulaUuid("mix");
        nextMixes.push({
          ...item.row,
          id: newId,
          slotA: item.row.slotA ? { ...item.row.slotA } : null,
          slotB: item.row.slotB ? { ...item.row.slotB } : null,
        });
        nextMixPositions[newId] = {
          x: snap(item.pos.x + offset),
          y: snap(item.pos.y + offset),
        };
        newSelected.push(`m:${newId}`);
      }
      const nextNotes = [...q.canvas.notes];
      for (const n of clip.notes) {
        const newId = generateFormulaUuid("note");
        nextNotes.push({
          ...n,
          id: newId,
          position: {
            x: snap(n.position.x + offset),
            y: snap(n.position.y + offset),
          },
        });
        newSelected.push(`n:${newId}`);
      }
      return {
        ...q,
        combinations: nextMixes,
        canvas: {
          ...q.canvas,
          mixPositions: nextMixPositions,
          notes: nextNotes,
        },
      };
    });

    if (newSelected.length > 0) {
      setSelectedNodeIds(newSelected);
      setSelectedEdgeIds([]);
    }
  }, [updateActiveQuestion]);

  const handleDeleteSelection = useCallback(() => {
    if (selectedNodeIds.length === 0 && selectedEdgeIds.length === 0) return;
    const nodeSel = new Set(selectedNodeIds);
    const edgeSel = new Set(selectedEdgeIds);

    updateActiveQuestion((q) => {
      // Cutting reply edges clears `row.dialoguePath` without deleting the portal/mix.
      const cutRowIds = new Set<string>();
      for (const eId of edgeSel) {
        if (eId.startsWith("reply:")) cutRowIds.add(eId.slice("reply:".length));
      }

      // Deleting mix cards removes the rows and their stored coordinates.
      const deletedMixIds = new Set<string>();
      for (const nId of nodeSel) {
        if (nId.startsWith("m:")) deletedMixIds.add(nId.slice(2));
      }

      // Deleting portal cards unlinks incoming mixes and removes portalNodes key.
      const deletedBranchPaths = new Set<string>();
      for (const nId of nodeSel) {
        if (nId.startsWith("b:")) deletedBranchPaths.add(nId.slice(2));
      }

      // Deleting sidecar notes removes them from `canvas.notes`.
      const deletedNoteIds = new Set<string>();
      for (const nId of nodeSel) {
        if (nId.startsWith("n:")) deletedNoteIds.add(nId.slice(2));
      }

      if (
        cutRowIds.size === 0 &&
        deletedMixIds.size === 0 &&
        deletedBranchPaths.size === 0 &&
        deletedNoteIds.size === 0
      ) {
        return q;
      }

      const combinations = q.combinations
        .filter((r) => !deletedMixIds.has(r.id))
        .map((r) => {
          if (
            cutRowIds.has(r.id) ||
            (r.dialoguePath.trim() && deletedBranchPaths.has(r.dialoguePath.trim()))
          ) {
            return { ...r, dialoguePath: "" };
          }
          return r;
        });

      const mixPositions: Record<string, { x: number; y: number }> = {};
      for (const [k, v] of Object.entries(q.canvas.mixPositions)) {
        if (!deletedMixIds.has(k)) mixPositions[k] = v;
      }

      const portalNodes: Record<string, { x: number; y: number }> = {};
      for (const [k, v] of Object.entries(q.canvas.portalNodes)) {
        if (!deletedBranchPaths.has(k)) portalNodes[k] = v;
      }

      const notes = q.canvas.notes.filter((n) => !deletedNoteIds.has(n.id));

      return {
        ...q,
        combinations,
        canvas: { ...q.canvas, mixPositions, portalNodes, notes },
      };
    });

    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
  }, [selectedNodeIds, selectedEdgeIds, updateActiveQuestion]);

  const handleAutoArrange = useCallback(async () => {
    const q = activeQRef.current;
    if (!q) return;
    const measured: Record<string, { width: number; height: number }> = {};
    for (const n of getNodes()) {
      const w = n.measured?.width ?? n.width;
      const h = n.measured?.height ?? n.height;
      if (w && h) measured[n.id] = { width: w, height: h };
    }
    const laid = await computeFormulaSugiyamaLayout(q, measured);
    updateActiveQuestion((prev) => ({
      ...prev,
      canvas: {
        ...prev.canvas,
        questionPos: laid.questionPos,
        mixPositions: laid.mixPositions,
        portalNodes: laid.portalNodes,
      },
    }));
    requestAnimationFrame(() => {
      void fitView({ padding: 0.15, duration: 250 });
    });
  }, [getNodes, updateActiveQuestion, fitView]);

  // -------------------------------------------------------------------------
  // React Flow event handlers
  // -------------------------------------------------------------------------

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      // Enforce max 1 outgoing reply wire per ThoughtMixNode → DialogueBranchNode.
      if (conn.source.startsWith("m:") && conn.target.startsWith("b:")) {
        const rowId = conn.source.slice(2);
        const path = conn.target.slice(2);
        onAssignMixDialogue(rowId, path);
      } else if (conn.source.startsWith("b:") && conn.target.startsWith("m:")) {
        const rowId = conn.target.slice(2);
        const path = conn.source.slice(2);
        onAssignMixDialogue(rowId, path);
      }
    },
    [onAssignMixDialogue]
  );

  const handleNodeDragStop = useCallback(
    (_e: unknown, _node: Node, draggedNodes: Node[]) => {
      const list = draggedNodes.length > 0 ? draggedNodes : [_node];
      updateActiveQuestion((q) => {
        let questionPos = q.canvas.questionPos;
        let mixPositions = q.canvas.mixPositions;
        let portalNodes = q.canvas.portalNodes;
        let notes = q.canvas.notes;
        let touched = false;

        for (const n of list) {
          const snapped = { x: snap(n.position.x), y: snap(n.position.y) };
          if (n.id.startsWith("q:")) {
            questionPos = snapped;
            touched = true;
          } else if (n.id.startsWith("m:")) {
            const rowId = n.id.slice(2);
            mixPositions = { ...mixPositions, [rowId]: snapped };
            touched = true;
          } else if (n.id.startsWith("b:")) {
            const path = n.id.slice(2);
            portalNodes = { ...portalNodes, [path]: snapped };
            touched = true;
          } else if (n.id.startsWith("n:")) {
            const noteId = n.id.slice(2);
            notes = notes.map((entry) =>
              entry.id === noteId ? { ...entry, position: snapped } : entry
            );
            touched = true;
          }
        }
        return touched
          ? {
              ...q,
              canvas: { questionPos, mixPositions, portalNodes, notes },
            }
          : q;
      });
    },
    [updateActiveQuestion]
  );

  const handleSelectionChange = useCallback(
    ({ nodes: selNodes, edges: selEdges }: OnSelectionChangeParams) => {
      const nIds = selNodes.map((n) => n.id);
      const eIds = selEdges.map((e) => e.id).filter((id) => id.startsWith("reply:"));
      // Order-insensitive comparison: the listener walks `nodeLookup`
      // insertion order while the id state keeps click order — without this,
      // an unchanged selection could still look "different" and ping-pong.
      setSelectedNodeIds((prev) => (sameIdSet(prev, nIds) ? prev : nIds));
      setSelectedEdgeIds((prev) => (sameIdSet(prev, eIds) ? prev : eIds));
    },
    []
  );

  const handleEdgeClick = useCallback(
    (_e: React.MouseEvent, edge: Edge) => {
      if (toolMode === "cut" && edge.id.startsWith("reply:")) {
        onClearMixDialogue(edge.id.slice("reply:".length));
      }
    },
    [toolMode, onClearMixDialogue]
  );

  // Canvas drag-over & drop for sidebar `.dialogue` files and Words rows.
  const handleCanvasDragOver = useCallback((e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    if (!types.includes(SCRIPT_REF_MIME) && !types.includes(THOUGHT_SLOT_MIME)) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  const handleCanvasDrop = useCallback(
    (e: React.DragEvent) => {
      const scriptRaw = e.dataTransfer.getData(SCRIPT_REF_MIME);
      const slotRaw = e.dataTransfer.getData(THOUGHT_SLOT_MIME);
      if (!scriptRaw && !slotRaw) return;
      e.preventDefault();
      setSidebarDragActive(false);

      const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });

      if (scriptRaw) {
        try {
          const parsed = JSON.parse(scriptRaw) as { path?: string; kind?: string };
          if (parsed.kind !== "file" || !parsed.path) {
            setCanvasDropHint("Drop a .dialogue file, not a folder.");
            setTimeout(() => setCanvasDropHint(null), 1800);
            return;
          }
          const clean = parsed.path.trim();
          updateActiveQuestion((q) => {
            if (Object.prototype.hasOwnProperty.call(q.canvas.portalNodes, clean)) {
              return q;
            }
            const pos = nudgeForCollision(
              flowPos,
              Object.values(q.canvas.portalNodes)
            );
            return {
              ...q,
              canvas: {
                ...q.canvas,
                portalNodes: { ...q.canvas.portalNodes, [clean]: pos },
              },
            };
          });
        } catch {
          /* ignore malformed drag payload */
        }
        return;
      }

      if (slotRaw) {
        try {
          const parsed = JSON.parse(slotRaw) as RecipeSlot;
          if (
            (parsed.kind !== "thought" && parsed.kind !== "category") ||
            !parsed.value
          ) {
            return;
          }
          handleAddMix({
            slotA: { kind: parsed.kind, value: parsed.value },
            position: nudgeForCollision(
              flowPos,
              Object.values(activeQRef.current?.canvas.mixPositions ?? {})
            ),
          });
        } catch {
          /* ignore malformed drag payload */
        }
      }
    },
    [screenToFlowPosition, updateActiveQuestion, handleAddMix]
  );

  // -------------------------------------------------------------------------
  // Lasso & Knife-Cut overlays
  // -------------------------------------------------------------------------

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };

    if (toolMode === "lasso") {
      e.currentTarget.setPointerCapture(e.pointerId);
      lassoRef.current = [pt];
      setLassoPoints([pt]);
    } else if (toolMode === "cut") {
      e.currentTarget.setPointerCapture(e.pointerId);
      cutStrokeRef.current = [pt];
      setCutStroke([pt]);
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };

    if (toolMode === "lasso" && lassoRef.current.length > 0) {
      lassoRef.current = [...lassoRef.current, pt];
      setLassoPoints(lassoRef.current);
    } else if (toolMode === "cut" && cutStrokeRef.current.length > 0) {
      cutStrokeRef.current = [...cutStrokeRef.current, pt];
      setCutStroke(cutStrokeRef.current);
    }
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = wrapperRef.current?.getBoundingClientRect();

    if (toolMode === "lasso" && lassoRef.current.length > 0) {
      const pts = lassoRef.current;
      lassoRef.current = [];
      setLassoPoints([]);
      if (rect) {
        const flowPoly = pts.map((p) =>
          screenToFlowPosition({ x: p.x + rect.left, y: p.y + rect.top })
        );
        const rectNodes = getNodes().map((n) => ({
          id: n.id,
          position: n.position,
          width: n.measured?.width ?? n.width ?? 280,
          height: n.measured?.height ?? n.height ?? 120,
        }));
        const matched = findNodesInLasso(rectNodes, flowPoly);
        setSelectedNodeIds(matched);
        setSelectedEdgeIds([]);
      }
      return;
    }

    if (toolMode === "cut" && cutStrokeRef.current.length > 0) {
      const stroke = cutStrokeRef.current;
      cutStrokeRef.current = [];
      setCutStroke([]);
      if (!rect) return;

      const start = stroke[0]!;
      const end = stroke[stroke.length - 1]!;
      const span = Math.hypot(end.x - start.x, end.y - start.y);

      if (span < CUT_DRAG_THRESHOLD) {
        // Click fallback: temporarily check element under pointer.
        const el = e.currentTarget;
        const prev = el.style.pointerEvents;
        el.style.pointerEvents = "none";
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        el.style.pointerEvents = prev;
        const edgePath = hit
          ?.closest(".react-flow__edge")
          ?.querySelector<SVGPathElement>(".mss-formula-reply-edge");
        const rowId = edgePath?.dataset.rowId;
        if (rowId) onClearMixDialogue(rowId);
        return;
      }

      // Knife-slice all intersected reply edges in ONE atomic undoable update.
      const pathEls =
        wrapperRef.current?.querySelectorAll<SVGPathElement>(
          ".mss-formula-reply-edge"
        ) ?? [];
      const cutRowIds = new Set<string>();
      pathEls.forEach((pathEl) => {
        const rowId = pathEl.dataset.rowId;
        if (!rowId) return;
        const poly = sampleEdgePolyline(pathEl, rect);
        if (poly && polylinesIntersect(stroke, poly)) {
          cutRowIds.add(rowId);
        }
      });
      if (cutRowIds.size > 0) {
        updateActiveQuestion((q) => ({
          ...q,
          combinations: q.combinations.map((r) =>
            cutRowIds.has(r.id) ? { ...r, dialoguePath: "" } : r
          ),
        }));
      }
    }
  };

  // -------------------------------------------------------------------------
  // Global canvas keyboard shortcuts (guarded against inputs & open dialogs)
  // -------------------------------------------------------------------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (previewOpen) return;
      if (isEditableTarget(e.target)) return;
      if (document.querySelector('[data-testid="mss-sidebar-confirm"]')) return;

      const mod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();

      if (mod && lower === "c") {
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          handleCopy();
        }
        return;
      }
      if (mod && lower === "v") {
        if (clipboardRef.current) {
          e.preventDefault();
          handlePaste();
        }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedNodeIds.length > 0 || selectedEdgeIds.length > 0) {
          e.preventDefault();
          handleDeleteSelection();
        }
        return;
      }
      if (!mod && !e.altKey) {
        if (lower === "v") setToolMode("select");
        else if (lower === "h") setToolMode("pan");
        else if (lower === "b") setToolMode("box");
        else if (lower === "l") setToolMode("lasso");
        else if (lower === "x") setToolMode("cut");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    previewOpen,
    selectedNodeIds,
    selectedEdgeIds,
    handleCopy,
    handlePaste,
    handleDeleteSelection,
  ]);

  // -------------------------------------------------------------------------
  // Catalog CRUD callbacks
  // -------------------------------------------------------------------------

  const handleAddThought = useCallback(
    (item: ThoughtItem) => {
      onChange({ ...docRef.current, thoughts: [...docRef.current.thoughts, item] });
    },
    [onChange]
  );

  const handleUpdateThought = useCallback(
    (
      oldId: string,
      patch: { thought_id?: string; thought_name?: string; tags?: string[] }
    ) => {
      let next = docRef.current;
      if (patch.thought_id && patch.thought_id !== oldId) {
        next = renameThoughtId(next, oldId, patch.thought_id);
      }
      const targetId = patch.thought_id ?? oldId;
      if (patch.thought_name !== undefined || patch.tags !== undefined) {
        let canonical_tags = next.canonical_tags;
        let normalizedTags = patch.tags;
        if (patch.tags !== undefined) {
          const canonMap = new Map<string, string>();
          for (const tag of canonical_tags) {
            canonMap.set(tag.trim().toLowerCase(), tag);
          }
          const addedCanon: string[] = [];
          const seenOnThought = new Set<string>();
          const resolved: string[] = [];
          for (const raw of patch.tags) {
            const clean = raw.trim();
            if (!clean) continue;
            const key = clean.toLowerCase();
            if (seenOnThought.has(key)) continue;
            seenOnThought.add(key);
            const existing = canonMap.get(key);
            if (existing) {
              resolved.push(existing);
            } else {
              canonMap.set(key, clean);
              addedCanon.push(clean);
              resolved.push(clean);
            }
          }
          normalizedTags = resolved;
          if (addedCanon.length > 0) {
            canonical_tags = [...canonical_tags, ...addedCanon];
          }
        }
        next = {
          ...next,
          canonical_tags,
          thoughts: next.thoughts.map((t) =>
            t.thought_id === targetId
              ? {
                  ...t,
                  ...(patch.thought_name !== undefined
                    ? { thought_name: patch.thought_name }
                    : {}),
                  ...(normalizedTags !== undefined
                    ? { tags: normalizedTags }
                    : {}),
                }
              : t
          ),
        };
      }
      onChange(next, {
        coalesceKey:
          patch.thought_id === undefined && patch.thought_name !== undefined
            ? `thought-name:${targetId}`
            : undefined,
      });
    },
    [onChange]
  );

  const handleDeleteThought = useCallback(
    (thoughtId: string) => {
      onChange(deleteThought(docRef.current, thoughtId));
      if (
        highlight?.kind === "thought" &&
        highlight.value.toLowerCase() === thoughtId.toLowerCase()
      ) {
        setHighlight(null);
      }
    },
    [onChange, highlight]
  );

  const handleAddTag = useCallback(
    (tag: string) => {
      const clean = tag.trim();
      if (!clean) return;
      if (
        docRef.current.canonical_tags.some(
          (t) => t.toLowerCase() === clean.toLowerCase()
        )
      ) {
        return;
      }
      onChange({
        ...docRef.current,
        canonical_tags: [...docRef.current.canonical_tags, clean],
      });
    },
    [onChange]
  );

  const handleRenameTag = useCallback(
    (oldTag: string, newTag: string) => {
      onChange(renameCategoryTag(docRef.current, oldTag, newTag));
    },
    [onChange]
  );

  const handleDeleteTag = useCallback(
    (tag: string) => {
      onChange(deleteCategoryTag(docRef.current, tag));
      if (
        highlight?.kind === "category" &&
        highlight.value.toLowerCase() === tag.toLowerCase()
      ) {
        setHighlight(null);
      }
    },
    [onChange, highlight]
  );

  const handleToggleThoughtInQuestion = useCallback(
    (questionId: string, thoughtId: string) => {
      const currentDoc = docRef.current;
      onChange({
        ...currentDoc,
        questions: currentDoc.questions.map((q) => {
          if (q.question_id !== questionId) return q;
          const prev = q.available_thoughts ?? [];
          const has = prev.some(
            (id) => id.toLowerCase() === thoughtId.toLowerCase()
          );
          return {
            ...q,
            available_thoughts: has
              ? prev.filter((id) => id.toLowerCase() !== thoughtId.toLowerCase())
              : [...prev, thoughtId],
          };
        }),
      });
    },
    [onChange]
  );

  const handleUpdateExportSettings = useCallback(
    (patch: Partial<FormulaExportSettings>) => {
      const currentDoc = docRef.current;
      onChange({
        ...currentDoc,
        export_settings: { ...currentDoc.export_settings, ...patch },
      });
    },
    [onChange]
  );

  const handleFocusIssue = useCallback(
    (diag: FormulaLintDiagnostic) => {
      const targetId = diag.rowId
        ? `m:${diag.rowId}`
        : diag.dialoguePath
          ? `b:${diag.dialoguePath}`
          : diag.questionId
            ? `q:${diag.questionId}`
            : null;
      if (diag.questionId && diag.questionId !== activeQRef.current?.question_id) {
        pendingFocusNodeIdRef.current = targetId;
        onActiveQuestionIdChange?.(diag.questionId);
        return;
      }
      if (!targetId) return;
      const node = getNodes().find((n) => n.id === targetId);
      if (node) {
        void setCenter(
          node.position.x + 150,
          node.position.y + 80,
          { zoom: 1, duration: 250 }
        );
        setSelectedNodeIds([targetId]);
      }
    },
    [getNodes, setCenter, onActiveQuestionIdChange]
  );

  const handleFocusRow = useCallback(
    (rowId: string) => {
      const targetId = `m:${rowId}`;
      const node = getNodes().find((n) => n.id === targetId);
      if (node) {
        void setCenter(
          node.position.x + 150,
          node.position.y + 80,
          { zoom: 1, duration: 250 }
        );
        setSelectedNodeIds([targetId]);
        setSelectedEdgeIds([]);
      }
    },
    [getNodes, setCenter]
  );

  /**
   * Compare-across-questions row click: switch to the target question (the
   * question-change effect consumes `pendingFocusNodeIdRef` to center + select
   * the node after the new graph mounts) or focus the node in place when that
   * question is already active.
   */
  const handleFocusQuestionRow = useCallback(
    (questionId: string, rowId: string | null) => {
      const targetId = rowId ? `m:${rowId}` : `q:${questionId}`;
      if (questionId !== activeQRef.current?.question_id) {
        pendingFocusNodeIdRef.current = targetId;
        onActiveQuestionIdChange?.(questionId);
        return;
      }
      const node = getNodes().find((n) => n.id === targetId);
      if (node) {
        void setCenter(
          node.position.x + 150,
          node.position.y + 80,
          { zoom: 1, duration: 250 }
        );
        setSelectedNodeIds([targetId]);
        setSelectedEdgeIds([]);
      }
    },
    [getNodes, setCenter, onActiveQuestionIdChange]
  );

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const isPanMode = toolMode === "pan";
  const isOverlayMode = toolMode === "lasso" || toolMode === "cut";
  const hasSelection = selectedNodeIds.length > 0 || selectedEdgeIds.length > 0;
  const wrapperModeClass = `${isTouchDevice && isPanMode ? "mss-canvas-touch-pan" : ""} ${
    toolMode === "cut" ? "mss-map-cut-mode" : ""
  }`.trim();

  // Entry / Standalone Branches strip (branch_links authoring; collapses).
  const entryPanel = (
    <EntryBranchesPanel
      questions={questionOptions}
      knownDialoguePaths={knownDialoguePaths}
      branchLinks={branchLinks}
      branchUsage={branchUsage}
      spotlightBranchLinkPath={spotlightBranchLinkPath}
      open={entryPanelOpen}
      onToggleOpen={() => setEntryPanelOpen((o) => !o)}
      onSetBranchNextQuestion={handleSetBranchNextQuestion}
      onOpenScript={onOpenScript}
      onSelectQuestion={handleSelectQuestionFromBranch}
    />
  );

  return (
    <div
      data-testid="mss-formula-workspace"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ background: "var(--mss-canvas-bg)", color: "var(--mss-ink)" }}
    >
      {parseError && (
        <div
          data-testid="mss-formula-parse-error"
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
          style={{
            background: "var(--mss-pill-neg-bg)",
            borderColor: "#e11d48",
            color: "var(--mss-pill-neg-ink)",
          }}
        >
          <span className="min-w-0 flex-1 font-medium">{parseError}</span>
          {onResetParseError && (
            <button
              type="button"
              onClick={onResetParseError}
              className="shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-semibold hover:opacity-85"
              style={{
                borderColor: "#e11d48",
                color: "var(--mss-pill-neg-ink)",
                background: "var(--mss-card-bg)",
              }}
            >
              Reset to empty
            </button>
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Center pane: Vertical Recipe Stack on mobile default, 3-column canvas otherwise */}
        {isMobile && mobileView === "stack" && activeQuestion ? (
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {entryPanel}
          <ThoughtMobileStackView
            question={activeQuestion}
            thoughts={doc.thoughts}
            canonicalTags={doc.canonical_tags}
            castSpeakers={castSpeakers ?? []}
            existingQuestionIds={existingQuestionIds}
            knownDialoguePaths={knownDialoguePaths}
            lintByRowId={lintByRowId}
            lintByQuestionId={lintByQuestionId}
            diagnosticsCount={diagnostics.length}
            hasLintErrors={diagnostics.some((d) => d.severity === "error")}
            onOpenLinter={() => toggleOverlay("linter")}
            onOpenTresPreview={() => setPreviewOpen(true)}
            onUpdateQuestion={onUpdateQuestion}
            onAddMix={() => handleAddMix()}
            onUpdateMixSlot={onUpdateMixSlot}
            onUpdateMixSummary={onUpdateMixSummary}
            onUpdateMixToken={onUpdateMixToken}
            tokenChild={activeQuestionTokenChild}
            onReorderMix={onReorderMix}
            onDeleteMix={handleDeleteMix}
            onOpenBranchPicker={onOpenBranchPicker}
            onClearMixDialogue={onClearMixDialogue}
            onOpenScript={onOpenScript}
            branchLinks={branchLinks}
            branchUsage={branchUsage}
            branchQuestions={questionOptions}
            onSetBranchNextQuestion={handleSetBranchNextQuestion}
            onSelectQuestion={handleSelectQuestionFromBranch}
          />
          </div>
        ) : (
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {entryPanel}
        <div
          ref={wrapperRef}
          className={`relative min-h-0 flex-1 overflow-hidden ${wrapperModeClass}`}
          onDragOver={handleCanvasDragOver}
          onDrop={handleCanvasDrop}
        >
          {activeQuestion ? (
            <FormulaActionsProvider value={actions}>
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={formulaNodeTypes}
                edgeTypes={formulaEdgeTypes}
                onNodesChange={onNodesChangeWithSelection}
                onEdgesChange={onEdgesChangeWithSelection}
                onConnect={handleConnect}
                onNodeDragStop={handleNodeDragStop}
                onSelectionChange={handleSelectionChange}
                onEdgeClick={handleEdgeClick}
                onMoveStart={() => setGestureActive(true)}
                onMoveEnd={(_evt, vp) => {
                  setGestureActive(false);
                  if (viewportKey) pageViewportCache.setViewport(viewportKey, vp);
                }}
                connectionMode={ConnectionMode.Loose}
                connectionRadius={52}
                onlyRenderVisibleElements={nodes.length > 40}
                snapToGrid
                snapGrid={[FORMULA_GRID, FORMULA_GRID]}
                deleteKeyCode={null}
                panOnDrag={
                  toolMode === "pan" || toolMode === "select" ? true : [1, 2]
                }
                selectionOnDrag={toolMode === "box"}
                selectionMode={SelectionMode.Partial}
                nodesDraggable={
                  toolMode === "cut" || toolMode === "lasso"
                    ? false
                    : toolMode === "pan"
                      ? isTouchDevice
                      : true
                }
                nodesConnectable={toolMode !== "cut" && toolMode !== "lasso"}
                elementsSelectable={toolMode !== "cut" && toolMode !== "lasso"}
                fitView={!initialSavedViewportRef.current}
                fitViewOptions={{ padding: 0.2 }}
                minZoom={0.25}
                maxZoom={2}
                proOptions={{ hideAttribution: true }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={FORMULA_GRID}
                  size={1}
                  color="var(--mss-dot-grid)"
                />
              </ReactFlow>
            </FormulaActionsProvider>
          ) : (
            <div
              className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm"
              style={{ color: "var(--mss-ink-muted)" }}
            >
              <p>
                Create or select a Question under{" "}
                <strong className="mx-1">THOUGHT CONNECTIONS</strong> in the
                left sidebar to start mixing words.
              </p>
              {onCreateQuestion && (
                <button
                  type="button"
                  data-testid="mss-formula-empty-create"
                  onClick={() => onCreateQuestion("New Question")}
                  className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1.5 rounded-lg px-4 py-2 sm:px-3 sm:py-1.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
                  style={{
                    background: "var(--mss-cta)",
                    color: "var(--mss-cta-ink)",
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Question
                </button>
              )}
            </div>
          )}

          {/* Freehand lasso / knife-cut pointer overlay */}
          {isOverlayMode && activeQuestion && (
            <div
              data-testid={
                toolMode === "cut"
                  ? "mss-formula-cut-overlay"
                  : "mss-formula-lasso-overlay"
              }
              className="absolute inset-0 z-20 cursor-crosshair touch-none"
              onPointerDown={handleOverlayPointerDown}
              onPointerMove={handleOverlayPointerMove}
              onPointerUp={handleOverlayPointerUp}
              onPointerCancel={handleOverlayPointerUp}
            >
              {toolMode === "lasso" && (
                <LassoSelectionOverlay points={lassoPoints} />
              )}
              {toolMode === "cut" && cutStroke.length >= 2 && (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                >
                  <polyline
                    points={cutStroke.map((p) => `${p.x},${p.y}`).join(" ")}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </div>
          )}

          {/* Floating canvas toolbar */}
          {(!isMobile || activeQuestion) && (
          <div
            data-testid="mss-formula-toolbar"
            data-compact={toolbarCompact ? "true" : "false"}
            className={`absolute left-1/2 top-3 z-30 flex -translate-x-1/2 flex-nowrap items-center gap-0.5 overflow-x-auto rounded-xl border px-1.5 py-1 shadow-lg ${
              isMobile ? "max-w-[calc(100%-1rem)]" : "max-w-[calc(100%-1.5rem)]"
            }`}
            style={{
              background: "var(--mss-card-bg)",
              borderColor: "var(--mss-border)",
            }}
          >
            {!isMobile && (
              <>
                <ToolBtn
                  label="Focus Mode (Shift+F)"
                  icon={
                    isFocusMode ? (
                      <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )
                  }
                  text="Focus"
                  active={isFocusMode}
                  onClick={toggleFocusMode}
                  testId="mss-focus-toggle"
                />
                <Divider />
              </>
            )}
            {/* Primary tools: always visible */}
            <ToolBtn
              label="+ Mix Card"
              icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => handleAddMix()}
              disabled={!activeQuestion}
              testId="mss-formula-add-mix"
            />
            <ToolBtn
              label="Select (V)"
              icon={<MousePointer2 className="h-3.5 w-3.5" aria-hidden="true" />}
              active={toolMode === "select"}
              onClick={() => setToolMode("select")}
            />
            <ToolBtn
              label="Pan (H)"
              icon={<Hand className="h-3.5 w-3.5" aria-hidden="true" />}
              active={toolMode === "pan"}
              onClick={() => setToolMode("pan")}
            />
            <Divider />
            <ToolBtn
              label="Sugiyama Auto-Arrange"
              icon={<Workflow className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void handleAutoArrange()}
              disabled={!activeQuestion}
              testId="mss-formula-arrange"
            />
            <Divider />
            <ToolBtn
              label="Undo (Ctrl+Z)"
              icon={<Undo2 className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => onUndo?.()}
              disabled={!canUndo}
              testId="mss-formula-undo"
            />
            <ToolBtn
              label="Redo (Ctrl+Shift+Z)"
              icon={<Redo2 className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => onRedo?.()}
              disabled={!canRedo}
              testId="mss-formula-redo"
            />
            {!isMobile && (
              <>
                <Divider />
                <ToolBtn
                  label="Words & Categories"
                  icon={<PanelRight className="h-3.5 w-3.5" aria-hidden="true" />}
                  active={catalogOpen}
                  onClick={toggleCatalog}
                  testId="mss-formula-words-toggle"
                />
                <ToolBtn
                  label="Play / Benchmark"
                  icon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}
                  active={benchmarkOpen}
                  onClick={() => setBenchmarkOpen((v) => !v)}
                  disabled={!activeQuestion}
                  testId="mss-formula-benchmark-toggle"
                />
              </>
            )}
            {/* Secondary power tools: inline when expanded, tucked behind
                the "⋯ Tools" expander in compact mode / Focus mode */}
            {!toolbarCompact && (
              <>
                <Divider />
                <ToolBtn
                  label="Note"
                  icon={<StickyNote className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleAddNote}
                  disabled={!activeQuestion}
                  testId="mss-formula-add-note"
                />
                <ToolBtn
                  label="Box Select (B)"
                  icon={<BoxSelect className="h-3.5 w-3.5" aria-hidden="true" />}
                  active={toolMode === "box"}
                  onClick={() => setToolMode("box")}
                />
                <ToolBtn
                  label="Lasso (L)"
                  icon={<Lasso className="h-3.5 w-3.5" aria-hidden="true" />}
                  active={toolMode === "lasso"}
                  onClick={() => setToolMode("lasso")}
                />
                <ToolBtn
                  label="Cut Reply Wire (X)"
                  icon={<Scissors className="h-3.5 w-3.5" aria-hidden="true" />}
                  active={toolMode === "cut"}
                  onClick={() => setToolMode("cut")}
                  danger={toolMode === "cut"}
                  testId="mss-formula-cut-tool"
                />
                <Divider />
                <ToolBtn
                  label="Copy (Ctrl+C)"
                  icon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleCopy}
                  disabled={!hasSelection}
                />
                <ToolBtn
                  label="Paste (Ctrl+V)"
                  icon={<ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handlePaste}
                  disabled={!hasClipboard}
                />
                <ToolBtn
                  label="Delete Selected"
                  icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleDeleteSelection}
                  disabled={!hasSelection}
                  danger
                />
                {isMobile ? (
                  <>
                    <Divider />
                    <ToolBtn
                      label={`Formula linter (${diagnostics.length} issues)`}
                      icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => toggleOverlay("linter")}
                      danger={diagnostics.some((d) => d.severity === "error")}
                      testId="mss-formula-mobile-linter-btn"
                    />
                    <ToolBtn
                      label=".tres Preview & Settings"
                      icon={<FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => setPreviewOpen(true)}
                      testId="mss-formula-tres-preview-btn"
                    />
                  </>
                ) : (
                  <>
                    <Divider />
                    <ToolBtn
                      label=".tres Preview & Settings"
                      icon={<FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />}
                      onClick={() => setPreviewOpen(true)}
                      testId="mss-formula-tres-preview-btn"
                    />
                  </>
                )}
              </>
            )}
            {!isFocusMode && (
              <>
                <Divider />
                <ToolBtn
                  label={toolbarCompact ? "More tools" : "Compact toolbar"}
                  icon={
                    <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  }
                  text={toolbarCompact ? "Tools" : "Compact"}
                  active={!toolbarCompact}
                  onClick={toggleToolbarCompact}
                  testId="mss-formula-tools-toggle"
                />
              </>
            )}
          </div>
          )}

          {canvasDropHint && (
            <div
              className="absolute bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border px-3 py-1 text-xs font-medium shadow"
              style={{
                background: "var(--mss-pill-neg-bg)",
                borderColor: "#e11d48",
                color: "var(--mss-pill-neg-ink)",
              }}
            >
              {canvasDropHint}
            </div>
          )}
        </div>
        </div>
        )}

        {/* Right Words & Categories panel */}
        {catalogOpen && (
          <ThoughtCatalogPanel
            doc={doc}
            activeQuestion={activeQuestion}
            highlight={highlight}
            onHighlightChange={setHighlight}
            onAddThought={handleAddThought}
            onUpdateThought={handleUpdateThought}
            onDeleteThought={handleDeleteThought}
            onAddTag={handleAddTag}
            onRenameTag={handleRenameTag}
            onDeleteTag={handleDeleteTag}
            onToggleThoughtInQuestion={handleToggleThoughtInQuestion}
            onClose={toggleCatalog}
          />
        )}
      </div>

      {/* Bottom: Playable 1:1 Benchmark Simulator OR compact Live Mix Tester & Linter */}
      {isMobile ? (
        <>
          {benchmarkOpen && (
            <ThoughtBenchmarkSimulator
              question={activeQuestion}
              thoughts={doc.thoughts}
              knownDialoguePaths={knownDialoguePaths}
              onSpotlightChange={handleSpotlightChange}
              onOpenScript={onOpenScript}
              onPlayDialogueBranch={onPlayDialogueBranch}
              onFocusRow={handleFocusRow}
              onClose={() => setBenchmarkOpen(false)}
            />
          )}
          {activeOverlay === "linter" && (
            <BottomSheet
              ariaLabel="Formula Linter"
              testId="mss-formula-linter-sheet"
              dockBetweenChrome
              onClose={() => closeOverlay("linter")}
            >
              <div className="flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold">
                    Formula Linter ({diagnostics.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => closeOverlay("linter")}
                    className="mss-pill border px-2.5 py-1 text-xs"
                    style={{ borderColor: "var(--mss-border)" }}
                  >
                    Close
                  </button>
                </div>
                {diagnostics.length === 0 ? (
                  <p
                    className="py-6 text-center text-xs"
                    style={{ color: "var(--mss-ink-muted)" }}
                  >
                    Zero linter issues across all questions.
                  </p>
                ) : (
                  <div className="max-h-[55dvh] space-y-1.5 overflow-y-auto">
                    {diagnostics.map((d, i) => {
                      const key = `${d.code}-${d.questionId ?? ""}-${d.rowId ?? ""}-${i}`;
                      return (
                        <div key={key} className="space-y-1">
                          <button
                            type="button"
                            onClick={() => {
                              handleFocusIssue(d);
                              setMobileView("graph");
                              closeOverlay("linter");
                            }}
                            className="flex min-h-[44px] w-full flex-col items-start justify-center rounded-xl border px-3 py-2 text-left text-xs"
                            style={{
                              borderColor:
                                d.severity === "error" ? "#e11d48" : "#d97706",
                              background:
                                d.severity === "error"
                                  ? "var(--mss-pill-neg-bg)"
                                  : "var(--mss-pill-condition-bg)",
                              color:
                                d.severity === "error"
                                  ? "var(--mss-pill-neg-ink)"
                                  : "var(--mss-pill-condition-ink)",
                            }}
                          >
                            <span className="font-mono text-[10px] font-bold uppercase">
                              {d.code}
                            </span>
                            <span>{d.message}</span>
                          </button>
                          {d.copySnippet && (
                            <div
                              className="flex flex-wrap items-center gap-1.5 rounded-xl border px-3 py-1.5"
                              style={{
                                borderColor: "var(--mss-border)",
                                background: "var(--mss-surface-elevated)",
                              }}
                            >
                              <code
                                data-testid="mss-lint-snippet"
                                className="min-w-0 flex-1 truncate font-mono text-[10px]"
                                style={{ color: "var(--mss-ink)" }}
                                title={d.copySnippet}
                              >
                                {d.copySnippet}
                              </code>
                              <button
                                type="button"
                                data-testid="mss-lint-copy-snippet"
                                onClick={() =>
                                  copyMobileLintSnippet(key, d.copySnippet!)
                                }
                                className="mss-pill inline-flex shrink-0 items-center gap-1 border px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  borderColor: "var(--mss-cta)",
                                  color: "var(--mss-cta)",
                                }}
                              >
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                {copiedLintKey === key ? "Copied" : "Copy snippet"}
                              </button>
                              {d.placementHint && (
                                <span
                                  className="w-full text-[10px]"
                                  style={{ color: "var(--mss-ink-muted)" }}
                                >
                                  {d.placementHint}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </BottomSheet>
          )}
        </>
      ) : benchmarkOpen ? (
        <ThoughtBenchmarkSimulator
          question={activeQuestion}
          thoughts={doc.thoughts}
          knownDialoguePaths={knownDialoguePaths}
          onSpotlightChange={handleSpotlightChange}
          onOpenScript={onOpenScript}
          onPlayDialogueBranch={onPlayDialogueBranch}
          onFocusRow={handleFocusRow}
          onClose={() => setBenchmarkOpen(false)}
        />
      ) : (
        <ThoughtSimulatorBar
          question={activeQuestion}
          doc={doc}
          collapsed={isFocusMode}
          castEntries={tokenCastEntries}
          onSelectQuestion={(questionId) => {
            if (questionId && questionId !== activeQRef.current?.question_id) {
              onActiveQuestionIdChange?.(questionId);
            }
          }}
          onFocusQuestionRow={handleFocusQuestionRow}
          thoughts={doc.thoughts}
          diagnostics={diagnostics}
          knownDialoguePaths={knownDialoguePaths}
          onSpotlightChange={handleSpotlightChange}
          onOpenScript={onOpenScript}
          onFocusIssue={handleFocusIssue}
          onFocusRow={handleFocusRow}
          onOpenBenchmark={() => setBenchmarkOpen(true)}
        />
      )}

      {previewOpen && (
        <TresPreviewDrawer
          doc={doc}
          existingTresMeta={existingTresMeta}
          onUpdateExportSettings={handleUpdateExportSettings}
          onClose={() => setPreviewOpen(false)}
        />
      )}

      {(() => {
        const branchPickerRow =
          branchPickerRowId && activeQuestion
            ? activeQuestion.combinations.find((r) => r.id === branchPickerRowId) ?? null
            : null;
        if (!branchPickerRow) return null;
        return (
          <DialogueBranchPickerSheet
            currentPath={branchPickerRow.dialoguePath}
            knownDialoguePaths={knownDialoguePaths}
            orphanScanFolder={doc.export_settings.orphanScanFolder}
            referencedPaths={referencedPaths}
            suggestedBranchName={
              activeQuestion
                ? suggestBranchFilenameForRow(activeQuestion, branchPickerRow)
                : undefined
            }
            onSelect={(path) => {
              if (path) onAssignMixDialogue(branchPickerRow.id, path);
              else onClearMixDialogue(branchPickerRow.id);
              setBranchPickerRowId(null);
            }}
            onClose={() => setBranchPickerRowId(null)}
          />
        );
      })()}
    </div>
  );
}

function Divider() {
  return (
    <span
      className="mx-0.5 h-5 w-px shrink-0"
      style={{ background: "var(--mss-border)" }}
      aria-hidden="true"
    />
  );
}

function ToolBtn({
  label,
  icon,
  active,
  disabled,
  danger,
  onClick,
  testId,
  text,
}: {
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
  testId?: string;
  /** Optional short visible caption (hidden on phone widths). */
  text?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-7 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-35 hover:opacity-85 ${
        text ? "gap-1 px-1.5" : "w-7"
      }`}
      style={
        active
          ? {
              background: danger ? "#e11d48" : "var(--mss-cta)",
              color: "#fff",
            }
          : {
              color: danger ? "#e11d48" : "var(--mss-ink)",
            }
      }
    >
      {icon}
      {text && (
        <span className="hidden text-[10px] font-semibold sm:inline">{text}</span>
      )}
    </button>
  );
}
