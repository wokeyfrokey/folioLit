import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  getNodesBounds,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { BeatNode, ScriptFileAST } from "@core/ast/narrative-ast";
import {
  FOLIONOTE_FORMAT_VERSION,
  type FolioNote,
  type FolioNoteFile,
} from "@core/folionote";
import { STICKY_PALETTE_ORDER, stickyTint } from "./nodes/node-types";
import {
  collectFileSpeakers,
  getSpeakerOptions,
  mergeSpeakerNames,
  type CharacterConstant,
  type CharacterRegistryFile,
} from "@core/characters";
import {
  createDefaultLineTagsDocument,
  type LineTagType,
  type LineTagsDocument,
  type WorkspaceTagInventory,
} from "@core/line-tags";
import { isProtectedStartBeat } from "@core/beat-mutations";
import type { ReflectedFunction } from "@core/ast/schema-contract";
import { isStagedNodeId, type StagedNode } from "@studio/types/staged-nodes";
import { LassoSelectionOverlay } from "./LassoSelectionOverlay";
import { pickNearestSlot, type SlotCandidate } from "./drop-magnet";
import { findNodesInLasso, type Point2D } from "./lasso-geometry";
import { buildTableOfContents, buildCanvasGraph, titleNodeId, type CanvasEdgeSpec } from "./canvas-graph";
import { TableOfContentsPanel } from "./TableOfContentsPanel";
import { resolveLiveNodeCenter } from "./toc-navigation";
import {
  applyLocalFlowReflow,
  type RemovedLocalLink,
} from "./layout/local-reflow";
import {
  studioNodeTypes,
  type StudioNodeData,
} from "./nodes/CustomNodes";
import { studioEdgeTypes, type TransitionEdgeData } from "./edges/TransitionEdge";
import { GameFunctionsDock } from "./function-dock/GameFunctionsDock";
import { FunctionParamConfigurator } from "./function-dock/FunctionParamConfigurator";
import { fitZoomForBounds } from "./tree-layout";
import { computeSugiyamaLayout } from "./layout/sugiyama-layout";
import { parseCallExpression } from "@core/reflection/typed-params";
import { isEditableTarget } from "../utils/is-editable-target";
import {
  WhiteboardActionsProvider,
  type WhiteboardActions,
} from "./WhiteboardActionsContext";
import type { BeatMutationActions } from "./useBeatMutations";
import type { QuickCreateTarget } from "@core/beat-mutations";
import type { QuickInsertKind } from "./beat-factories";
import { NodeQuickCreateMenu, type QuickCreateSource } from "./NodeQuickCreateMenu";
import { AnimatePresence, m } from "motion/react";
import {
  DRAWER_TRANSITION,
  EASE_OUT_EXPO,
  HOVER_LIFT,
  PANEL_LEFT_VARIANTS,
  SPRING_TACTILE,
  TAP_DETENT,
  prefersReducedMotion,
} from "../ui/motion-tokens";
import { useViewportMode } from "../hooks/useViewportMode";
import { useStudioOverlay } from "../hooks/useStudioOverlay";
import { usePageViewportCache } from "../navigation/PageViewportContext";
import { BottomSheet } from "../ui/BottomSheet";

export interface WhiteboardCanvasProps {
  activeFile: ScriptFileAST | null;
  reflectedFunctions: readonly ReflectedFunction[];
  stateSingletons?: readonly string[];
  /**
   * The single beat-mutation surface (built by App's `useBeatMutations`).
   * Cards receive it through `WhiteboardActionsContext`, never as props.
   */
  beatActions: BeatMutationActions;
  /** Autocomplete hints for condition expressions (reflected state/flags). */
  conditionHints?: readonly string[];
  /** `Name:` values to suggest in the speaker combobox. */
  knownSpeakers?: readonly string[];
  /** Workspace `.foliocast` registry backing the speaker dropdown. */
  characterRegistry?: CharacterRegistryFile;
  /** Registers a new cast constant (from the node dropdown "＋ New character"). */
  registerCharacter?: (rawName: string) => CharacterConstant | null;
  /** Portrait expressions to suggest in the expression pill. */
  knownExpressions?: readonly string[];
  /** Repo-global structured tag definitions (`tags.foliotags`). */
  lineTagsDoc?: LineTagsDocument;
  /** Live derived workspace tag inventory for `+ Tag` suggestions. */
  tagInventory?: WorkspaceTagInventory;
  /** Registers a custom tag type from the inline `+ Tag` popover. */
  registerTagType?: (input: {
    key: string;
    label: string;
    color?: string;
    description?: string;
  }) => LineTagType | null;
  /** Opens the shared workspace Tags Manager modal. */
  onOpenTagsManager?: () => void;
  onOpenScriptSheet: (title: string) => void;
  /**
   * Persists the active script's sticky notes to its `.folionote` sidecar
   * (workspace state → dirty tracking → GitHub push). Never touches the
   * `.dialogue` text.
   */
  onFolioNotesChange?: (fileId: string, notes: FolioNoteFile) => void;
  onJumpPortal?: (targetRaw: string) => void;
  onTestStoryLogic: () => void;
  /** Studio-wide undo/redo, passed through from App so canvas UI can expose it. */
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  stagedNodes?: readonly StagedNode[];
  manualPositions?: Readonly<Record<string, { x: number; y: number }>>;
  onUpdateManualPositions?: (updates: Record<string, { x: number; y: number }>) => void;
  /** Drop remembered positions for node uids that no longer exist. */
  onPruneManualPositions?: (staleNodeIds: readonly string[]) => void;
  onClearManualPositions?: () => void;
  onDetachNode?: (targetUid: string, position: { x: number; y: number }) => void;
  onPromoteStagedNode?: (
    stagedId: string,
    anchor: { sourceBeatUid: string; sourceHandle?: string | null }
  ) => void;
  onUpdateStagedNode?: (stagedId: string, beats: BeatNode[]) => void;
  onRemoveStagedNode?: (stagedId: string) => void;
  onClearStagedNodes?: () => void;
  onMoveStagedNode?: (stagedId: string, position: { x: number; y: number }) => void;
  onBatchDuplicate?: (
    selected: readonly { id: string; position: { x: number; y: number } }[]
  ) => string[];
  onBatchDetach?: (
    selected: readonly { id: string; position: { x: number; y: number } }[]
  ) => { detachedCount: number; skippedProtectedStart: boolean };
  onBatchDelete?: (
    selectedIds: readonly string[]
  ) => {
    deletedCount: number;
    nestedBeatsDeleted: number;
    skippedProtectedStart: boolean;
  };
  /**
   * Undo/Redo arrival cue: the beat uid touched by the last history step and a
   * monotonically increasing nonce so repeated hits on the same beat re-pulse.
   */
  arrivalBeat?: { uid: string; nonce: number; centerCamera?: boolean } | null;
  /**
   * Cross-file / workspace-changes camera teleport request.
   */
  teleportRequest?: TeleportRequest | null;
}

export interface TeleportRequest {
  fileId: string;
  beatUid: string | null;
  sectionTitle: string | null;
  lineNumber: number | null;
  nonce: number;
}

/** Structural edit waiting for the post-mutation graph projection. */
type PendingLocalReflow =
  | {
      kind: "insert";
      createdBeatUid: string;
      previousNodeIds: readonly string[];
      anchorNodeId?: string | null;
    }
  | {
      kind: "delete";
      removedLinks: readonly RemovedLocalLink[];
    }
  | {
      kind: "cut";
      affectedNodeIds: readonly string[];
    };

/** Deep enough that `Fit View` can show a whole multi-section tree at once. */
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 2.0;
const ZOOM_STEP = 1.25;
/**
 * Width the glass left rail (Game Functions + Table of Contents) steals from
 * the canvas: `left-4` (16px) + 300px panel + a 16px breathing gutter.
 */
const RAIL_INSET = 332;
/** Teleporting from the table of contents never zooms below this. */
const TOC_MIN_ZOOM = 0.85;
/** How long a teleport target stays ringed. */
const FLASH_MS = 900;

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

/**
 * Floating magnifier widget: zoom out / live percentage / zoom in / fit view.
 * Anchored bottom-left with >= 40px touch targets, above the canvas and beside
 * the bottom tool dock so nothing is ever obscured.
 */
function DotGrid() {
  const zoom = useStore((s) => s.transform[2]);
  if (zoom < 0.45) return null;
  return (
    <Background
      variant={BackgroundVariant.Dots}
      gap={24}
      size={1.5}
      color="var(--mss-dot-grid)"
    />
  );
}

export function CanvasZoomControls({
  onZoomIn,
  onZoomOut,
  onFitView,
  onResetZoom,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onResetZoom: () => void;
}) {
  // Zoom-only store slice: a pure pan never re-renders this widget, and the
  // subscription lives here (a 4-button leaf) instead of WhiteboardCanvasInner,
  // whose whole ~2k-line render body used to re-run every viewport tick.
  const zoom = useStore((s) => s.transform[2]);
  const percent = Math.round(zoom * 100);
  return (
    <m.div
      role="group"
      aria-label="Canvas zoom controls"
      data-testid="mss-zoom-widget"
      initial={{ y: 36, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 36, opacity: 0 }}
      transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
      className="mss-frosted mss-pill absolute bottom-20 left-4 z-30 flex items-center gap-1 border px-2 py-1.5 shadow-lg"
      style={{ borderColor: "var(--mss-border)", color: "var(--mss-ink)" }}
    >
      <span aria-hidden className="px-1 text-sm leading-none">
        🔍
      </span>
      <m.button
        type="button"
        aria-label="Zoom out canvas"
        title="Zoom out"
        onClick={onZoomOut}
        whileHover={HOVER_LIFT}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="mss-pill flex min-h-[40px] min-w-[40px] items-center justify-center border text-sm font-bold active:opacity-70"
        style={{ borderColor: "var(--mss-border)" }}
      >
        −
      </m.button>
      <m.button
        type="button"
        aria-label={`Zoom level ${percent} percent (reset to 100%)`}
        title="Reset zoom to 100%"
        onClick={onResetZoom}
        data-testid="mss-zoom-readout"
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="mss-pill min-h-[40px] min-w-[58px] border px-2 text-center font-mono text-xs font-semibold tabular-nums"
        style={{ borderColor: "var(--mss-border)" }}
      >
        {percent}%
      </m.button>
      <m.button
        type="button"
        aria-label="Zoom in canvas"
        title="Zoom in"
        onClick={onZoomIn}
        whileHover={HOVER_LIFT}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="mss-pill flex min-h-[40px] min-w-[40px] items-center justify-center border text-sm font-bold active:opacity-70"
        style={{ borderColor: "var(--mss-border)" }}
      >
        +
      </m.button>
      <m.button
        type="button"
        aria-label="Fit dialogue tree to view"
        title="Fit View (Ctrl/Cmd + Shift + L)"
        onClick={onFitView}
        data-testid="mss-zoom-fit"
        whileHover={HOVER_LIFT}
        whileTap={TAP_DETENT}
        transition={SPRING_TACTILE}
        className="mss-pill min-h-[40px] px-2.5 text-xs font-medium active:opacity-70"
        style={{
          background: "var(--mss-pill-choice-bg)",
          color: "var(--mss-pill-choice-ink)",
        }}
      >
        Fit View
      </m.button>
    </m.div>
  );
}

function WhiteboardCanvasInner({
  activeFile,
  reflectedFunctions,
  stateSingletons,
  beatActions,
  conditionHints,
  knownSpeakers,
  characterRegistry,
  registerCharacter,
  knownExpressions,
  lineTagsDoc,
  tagInventory,
  registerTagType,
  onOpenTagsManager,
  onOpenScriptSheet,
  onFolioNotesChange,
  onJumpPortal,
  onTestStoryLogic,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  stagedNodes = [],
  manualPositions = {},
  onUpdateManualPositions,
  onPruneManualPositions,
  onClearManualPositions,
  onDetachNode,
  onPromoteStagedNode,
  onUpdateStagedNode,
  onRemoveStagedNode,
  onClearStagedNodes,
  onMoveStagedNode,
  onBatchDuplicate,
  onBatchDetach,
  onBatchDelete,
  arrivalBeat,
  teleportRequest,
}: WhiteboardCanvasProps) {
  const {
    screenToFlowPosition,
    zoomTo,
    getZoom,
    setCenter,
    setViewport,
    getViewport,
    getNode,
    getNodes,
    getInternalNode,
  } = useReactFlow();
  const pageViewportCache = usePageViewportCache();
  const [dockMoreOpen, setDockMoreOpen] = useState(false);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const flashTimer = useRef<number | null>(null);
  const flashRaf = useRef<number | null>(null);
  /**
   * Gesture-scoped paint relief. While the camera moves, the app-wide
   * `.mss-frosted` backdrop blurs (zoom widget, dock, TOC) would otherwise
   * re-blur the moving canvas behind them EVERY frame — the dominant pan
   * cost — and selected/hovered wires keep repainting their infinite dash
   * animation. `mss-panning` on the host kills both for the gesture; a
   * ~140ms grace period lets chained wheel ticks ride out without strobing
   * the blur back on. Imperative class toggle: zero React re-renders added.
   */
  const gestureTimer = useRef<number | null>(null);
  const setGestureActive = useCallback((on: boolean) => {
    const host = canvasHostRef.current;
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
  const handledTeleportNonceRef = useRef<number | null>(null);
  /** Latest laid-out nodes, so `frameGraph` works from camera-only callbacks. */
  const graphNodesRef = useRef<Node<StudioNodeData>[]>([]);
  /**
   * Per-node display-data cache: memoized node components skip re-rendering
   * when their projected data is byte-identical across AST edits (e.g. typing
   * in one condition gate no longer re-renders every dialogue stack).
   */
  const nodeDataCacheRef = useRef(
    new Map<string, { sig: string; data: StudioNodeData }>()
  );
  /** Full node-object cache (React Flow wrapper memos key on object identity). */
  const nodeObjCacheRef = useRef(new Map<string, Node<StudioNodeData>>());
  const edgeDataCacheRef = useRef(
    new Map<string, { sig: string; data: TransitionEdgeData }>()
  );
  /** Same identity-reuse trick for edge wrappers. */
  const edgeObjCacheRef = useRef(new Map<string, Edge<TransitionEdgeData>>());
  /** Local-reflow intents queued right before a structural AST mutation. */
  const pendingLocalReflowsRef = useRef<PendingLocalReflow[]>([]);

  /**
   * Frame the whole tree in the canvas area that is *not* covered by the glass
   * left rail (Game Functions + Table of Contents). Plain `fitView` centres on
   * the full pane, which slides the first section's cards under the overlay and
   * makes their buttons unclickable (the rail eats the pointer events).
   */
  const frameGraph = useCallback(
    (duration = 320) => {
      const host = canvasHostRef.current;
      const nodes = graphNodesRef.current;
      if (!host || nodes.length === 0) {
        return;
      }
      const { width: hostW, height: hostH } = host.getBoundingClientRect();
      // Only desktop-wide canvases can afford to park the tree right of the
      // rail; on phones/tablets the rail is a drawer and centring wins.
      const inset = hostW >= 900 ? RAIL_INSET : 0;
      const areaW = Math.max(240, hostW - inset);
      const bounds = getNodesBounds(nodes);
      const zoom = fitZoomForBounds(bounds, { width: areaW, height: hostH }, 0.14);
      void setViewport(
        {
          x: inset + areaW / 2 - (bounds.x + bounds.width / 2) * zoom,
          y: hostH / 2 - (bounds.y + bounds.height / 2) * zoom,
          zoom,
        },
        { duration: prefersReducedMotion() ? 0 : duration }
      );
    },
    [setViewport]
  );
  const { isMobile, isTouchDevice } = useViewportMode();
  const { activeOverlay, closeOverlay } = useStudioOverlay();
  const isTouchMode = isMobile || isTouchDevice;
  const [toolMode, setToolMode] = useState<"select" | "pan">(() =>
    typeof window !== "undefined" &&
    (window.innerWidth < 768 ||
      window.matchMedia?.("(hover: none), (pointer: coarse)").matches)
      ? "pan"
      : "select"
  );
  const [armedFunction, setArmedFunction] = useState<ReflectedFunction | null>(
    null
  );
  /** Rearranger busy flag: blocks double-runs and paints the active pill. */
  const [rearranging, setRearranging] = useState(false);
  /**
   * Transient tweened overrides while the Rearranger transition is running.
   * Takes priority over `manualPositions` in the node projection and is
   * cleared when the animation commits, so drags mid-flight stay unimpeded.
   */
  const [rearrangeTween, setRearrangeTween] = useState<Record<
    string,
    { x: number; y: number }
  > | null>(null);
  const rearrangeRafRef = useRef<number | null>(null);
  /** Node ids already projected for the current file (see memo below). */
  const knownNodeIdsRef = useRef<{ file: string | null; ids: Set<string> }>({
    file: null,
    ids: new Set(),
  });
  const [selectionMode, setSelectionMode] = useState<"box" | "lasso">("box");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [lassoPoints, setLassoPoints] = useState<Point2D[]>([]);
  const lassoPointsRef = useRef<Point2D[]>([]);
  const lassoActiveRef = useRef(false);
  const lassoAdditiveRef = useRef(false);
  const justFinishedLassoRef = useRef(false);

  const handleSelectToolClick = useCallback(() => {
    if (toolMode === "pan") {
      setToolMode("select");
      return;
    }
    setSelectionMode((prevMode) => (prevMode === "box" ? "lasso" : "box"));
  }, [toolMode]);

  /**
   * On narrow canvases (< 90px of usable room lost is worse than the panels
   * themselves) the rail is collapsed to a chip, so cards stay clickable and
   * `frameGraph` can use the whole pane again. Writers can still pull it up.
   */
  const [railNarrow, setRailNarrow] = useState(false);
  const [railForced, setRailForced] = useState(false);
  // #13 Focus / Zen mode: hides canvas-overlay chrome ONLY. Strictly ephemeral
  // React state — never persisted, never touches the AST or `.dialogue` bytes.
  const [zenMode, setZenMode] = useState(false);
  useEffect(() => {
    if (zenMode || activeOverlay !== "none") setDockMoreOpen(false);
  }, [zenMode, activeOverlay]);
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) {
      return;
    }
    const measure = () => setRailNarrow(host.getBoundingClientRect().width < 900);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const [spacePressed, setSpacePressed] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<Node<StudioNodeData>[]>([]);
  /**
   * Last measured size per sticky note. Re-projecting a sticky note's `data`
   * without its `measured` dimensions makes React Flow flip the node to
   * `visibility: hidden` for one measurement tick, which blurs a focused
   * textarea mid-typing. Carrying the measured box keeps focus stable.
   */
  const stickyNoteSizesRef = useRef<Map<string, { width: number; height: number }>>(
    new Map()
  );
  /* ── Sticky notes ⇄ `.folionote` sidecar persistence ─────────────────────
   * Notes live on the SCRIPT (via App's project state → dirty tracking →
   * push), never in the `.dialogue` text. The canvas mirrors them as flow
   * nodes and commits on every explicit edit (add / text / drag-stop /
   * delete / recolor) — never mid-drag and never on plain file switches. */
  const stickyNotesRef = useRef(stickyNotes);
  useEffect(() => {
    stickyNotesRef.current = stickyNotes;
  }, [stickyNotes]);
  const activeFileRef = useRef(activeFile);
  useEffect(() => {
    activeFileRef.current = activeFile;
  }, [activeFile]);

  const commitStickyNotes = useCallback(
    (list: Node<StudioNodeData>[]) => {
      const file = activeFileRef.current;
      if (!file) return;
      const notes: FolioNote[] = list.map((sn) => {
        const rawId = sn.id.startsWith("sticky_note_")
          ? sn.id.slice("sticky_note_".length)
          : sn.id;
        const note: FolioNote = {
          id: rawId,
          x: Math.round(sn.position.x),
          y: Math.round(sn.position.y),
          text: typeof sn.data.label === "string" ? sn.data.label : "",
          updatedAt: new Date().toISOString(),
        };
        if (sn.data.stickyColor) note.color = sn.data.stickyColor;
        return note;
      });
      onFolioNotesChange?.(file.fileId, {
        version: FOLIONOTE_FORMAT_VERSION,
        scriptRef: file.repoPath,
        notes,
      });
    },
    [onFolioNotesChange]
  );

  // Hydrate per script: sticky notes belong to the file, not the session.
  useEffect(() => {
    const stored = activeFileRef.current?.folioNotes?.notes ?? [];
    setStickyNotes(
      stored.map((n) => ({
        id: `sticky_note_${n.id}`,
        type: "sticky_note",
        position: { x: n.x, y: n.y },
        draggable: true,
        data: { label: n.text, ...(n.color ? { stickyColor: n.color } : {}) },
      }))
    );
    setArmedFunction(null);
    // Intentionally keyed on the file identity only: re-running on every
    // note edit would fight React Flow's local drag state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.fileId]);

  /* Note edit actions (declared before `actionsValue` so the memo can bind
   * them without temporal-dead-zone issues). */
  const setStickyNoteText = useCallback(
    (stickyNodeId: string, text: string) => {
      const next = stickyNotesRef.current.map((sn) =>
        sn.id === stickyNodeId
          ? { ...sn, data: { ...sn.data, label: text } }
          : sn
      );
      setStickyNotes(next);
      commitStickyNotes(next);
    },
    [commitStickyNotes]
  );

  const removeStickyNote = useCallback(
    (stickyNodeId: string) => {
      const next = stickyNotesRef.current.filter(
        (sn) => sn.id !== stickyNodeId
      );
      setStickyNotes(next);
      commitStickyNotes(next);
    },
    [commitStickyNotes]
  );

  const cycleStickyNoteColor = useCallback(
    (stickyNodeId: string) => {
      const next = stickyNotesRef.current.map((sn) => {
        if (sn.id !== stickyNodeId) return sn;
        const idx = STICKY_PALETTE_ORDER.indexOf(stickyTint(sn.data.stickyColor));
        return {
          ...sn,
          data: {
            ...sn.data,
            stickyColor:
              STICKY_PALETTE_ORDER[(idx + 1) % STICKY_PALETTE_ORDER.length] ??
              "yellow",
          },
        };
      });
      setStickyNotes(next);
      commitStickyNotes(next);
    },
    [commitStickyNotes]
  );

  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set()
  );
  /** Beat the writer teleported to: ringed briefly, then marked active. */
  const [flashNodeId, setFlashNodeId] = useState<string | null>(null);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);

  /**
   * Live HTML5 drag-and-drop state. `dropHint` is the glowing insertion hairline
   * between beat blocks (also lit by the drop magnet when the pill hovers the
   * gap near a slot); `pendingDrop` is the function awaiting parameter input.
   */
  const [dropHint, setDropHint] = useState<{
    nodeId: string;
    top: number;
    left: number;
    width: number;
    /** Which side of the anchored card the splice lands on. */
    position: "before" | "after";
  } | null>(null);
  const dropHintRef = useRef(dropHint);
  useEffect(() => {
    dropHintRef.current = dropHint;
  }, [dropHint]);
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
    const isTyping = (target: EventTarget | null): boolean =>
      isEditableTarget(target);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLassoPoints([]);
        lassoActiveRef.current = false;
        setSelectedNodeIds([]);
        setArmedFunction(null);
        return;
      }
      if (isTyping(e.target)) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        handleSelectToolClick();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "h") {
        e.preventDefault();
        setToolMode("pan");
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        frameGraph();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        void zoomTo(clampZoom(getZoom() * ZOOM_STEP), { duration: 160 });
      } else if ((e.metaKey || e.ctrlKey) && e.key === "-") {
        e.preventDefault();
        void zoomTo(clampZoom(getZoom() / ZOOM_STEP), { duration: 160 });
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "\\" || e.code === "Backslash")) {
        // #13 Zen toggle. The isTyping() guard already bails inside editors or
        // focused dialogs; also skip while any modal is mounted at all.
        e.preventDefault();
        if (!document.querySelector('[role="dialog"]')) {
          setZenMode((zen) => !zen);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    const onBlur = () => {
      setSpacePressed(false);
      setLassoPoints([]);
      lassoActiveRef.current = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [frameGraph, zoomTo, getZoom, handleSelectToolClick]);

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
  graphNodesRef.current = graph.nodes;

  // Audit item 6: `manualPositions` accumulated by drag but a beat deletion
  // or re-layout leaves stale uids behind forever. Whenever the projected
  // graph settles, forget remembered positions for nodes that no longer
  // exist (staged ids excluded: their placement lives in the staging model).
  useEffect(() => {
    const keys = Object.keys(manualPositions);
    if (keys.length === 0) return;
    const live = new Set(graph.nodes.map((n) => n.id));
    const stale = keys.filter((k) => !live.has(k) && !isStagedNodeId(k));
    if (stale.length > 0) {
      onPruneManualPositions?.(stale);
    }
  }, [graph, manualPositions, onPruneManualPositions]);

  /** Resolve a beat/row uid to its rendered canvas card id. */
  const canvasNodeForBeat = useCallback(
    (targetUid: string) =>
      graph.nodes.find(
        (node) =>
          node.id === targetUid ||
          node.data.beatUid === targetUid ||
          node.data.lastBeatUid === targetUid ||
          Boolean(node.data.beats?.some((row) => row.uid === targetUid))
      ),
    [graph.nodes]
  );

  /** Pre-delete linear `A -> N -> B` links for anchored gap closing. */
  const captureRemovedLinks = useCallback(
    (targetUid: string): RemovedLocalLink[] => {
      const hit = canvasNodeForBeat(targetUid);
      if (!hit) return [];
      const preds = [
        ...new Set(
          graph.edges
            .filter((edge) => edge.target === hit.id && edge.source !== hit.id)
            .map((edge) => edge.source)
        ),
      ];
      const succs = [
        ...new Set(
          graph.edges
            .filter((edge) => edge.source === hit.id && edge.target !== hit.id)
            .map((edge) => edge.target)
        ),
      ];
      // Only a linear chain has an unambiguous gap to close.
      if (preds.length !== 1 || succs.length !== 1) return [];
      return [
        {
          removedNodeId: hit.id,
          predecessorId: preds[0]!,
          successorId: succs[0]!,
        },
      ];
    },
    [canvasNodeForBeat, graph.edges]
  );

  /**
   * Mutation surface with local-reflow intents queued around structural edits.
   * Full Sugiyama stays manual; these edits only record what changed so the
   * post-render effect can nudge the affected lane without touching upstream
   * cards, unrelated branches, or the camera.
   */
  const reflowBeatActions = useMemo<BeatMutationActions>(
    () => ({
      ...beatActions,
      quickInsertAtTarget: (target, kind, onCreated) => {
        const previousNodeIds = graph.nodes.map((node) => node.id);
        beatActions.quickInsertAtTarget(target, kind, (createdUid) => {
          pendingLocalReflowsRef.current.push({
            kind: "insert",
            createdBeatUid: createdUid,
            previousNodeIds,
            anchorNodeId:
              target.kind === "after_beat" ? target.sourceUid : undefined,
          });
          onCreated?.(createdUid);
        });
      },
      spliceFunction: (
        sourceNodeId,
        fn,
        callExpression,
        position,
        onCreated
      ) => {
        const previousNodeIds = graph.nodes.map((node) => node.id);
        beatActions.spliceFunction(
          sourceNodeId,
          fn,
          callExpression,
          position,
          (createdUid) => {
            if (createdUid) {
              pendingLocalReflowsRef.current.push({
                kind: "insert",
                createdBeatUid: createdUid,
                previousNodeIds,
                anchorNodeId: sourceNodeId,
              });
            }
            onCreated?.(createdUid);
          }
        );
      },
      removeDialogueLine: (beatUid, onMutated) => {
        const links = captureRemovedLinks(beatUid);
        beatActions.removeDialogueLine(beatUid, (changed) => {
          if (changed && links.length > 0) {
            pendingLocalReflowsRef.current.push({
              kind: "delete",
              removedLinks: links,
            });
          }
          onMutated?.(changed);
        });
      },
      splitDialogueLine: (
        beatUid,
        cursorOffset,
        selectionEnd,
        onCreated
      ) => {
        const previousNodeIds = graph.nodes.map((node) => node.id);
        beatActions.splitDialogueLine(
          beatUid,
          cursorOffset,
          selectionEnd,
          (newBeatUid) => {
            pendingLocalReflowsRef.current.push({
              kind: "insert",
              createdBeatUid: newBeatUid,
              previousNodeIds,
            });
            onCreated?.(newBeatUid);
          }
        );
      },
      splitDialogueCard: (anchorBeatUid, splitAfterRowIndex, onMutated) => {
        const previousNodeIds = graph.nodes.map((node) => node.id);
        const card = canvasNodeForBeat(anchorBeatUid);
        const lowerFirstBeatUid =
          card?.data.beats?.[splitAfterRowIndex + 1]?.uid ?? null;
        beatActions.splitDialogueCard(
          anchorBeatUid,
          splitAfterRowIndex,
          (split) => {
            if (split && lowerFirstBeatUid) {
              pendingLocalReflowsRef.current.push({
                kind: "insert",
                createdBeatUid: lowerFirstBeatUid,
                previousNodeIds,
                anchorNodeId: card?.id ?? anchorBeatUid,
              });
            }
            onMutated?.(split);
          }
        );
      },
      deleteNode: (targetUid, onFeedback) => {
        const links = captureRemovedLinks(targetUid);
        beatActions.deleteNode(targetUid, (result) => {
          if (result.deleted && links.length > 0) {
            pendingLocalReflowsRef.current.push({
              kind: "delete",
              removedLinks: links,
            });
          }
          onFeedback?.(result);
        });
      },
    }),
    [beatActions, graph.nodes, canvasNodeForBeat, captureRemovedLinks]
  );

  /* ------------------ socket-wiring view state (Blender-style) ------------------ */

  /**
   * The originator socket during a connection drag. Published through
   * `WhiteboardActionsContext`, so every card/wire can glow compatible
   * targets live — without ever stamping callbacks onto `node.data`.
   */
  const [connectingFrom, setConnectingFrom] = useState<{
    nodeId: string;
    handleId: string | null;
    handleType: "source" | "target" | null;
  } | null>(null);
  const connectingOriginRef = useRef<{
    nodeId: string;
    handleId: string | null;
    handleType: "source" | "target" | null;
  } | null>(null);
  // #14: monotonic nonce so identical successive cues on one socket replay.
  const socketCueSeq = useRef(0);
  const socketCueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [socketCue, setSocketCue] = useState<{
    kind: "reject" | "snap";
    nodeId: string;
    handleId: string | null;
    nonce: number;
  } | null>(null);
  const flashSocketCue = useCallback(
    (kind: "reject" | "snap", nodeId: string, handleId: string | null) => {
      socketCueSeq.current += 1;
      setSocketCue({ kind, nodeId, handleId, nonce: socketCueSeq.current });
      if (socketCueTimer.current) clearTimeout(socketCueTimer.current);
      // Clear just past the longest cue (snap 0.5s) so a stale cue never
      // re-animates a socket that remounts (e.g. after the node re-groups).
      socketCueTimer.current = setTimeout(() => setSocketCue(null), 620);
    },
    []
  );
  useEffect(
    () => () => {
      if (socketCueTimer.current) clearTimeout(socketCueTimer.current);
    },
    []
  );
  // Remembers the wire-drop origin so a completed Quick-Create can snap-pulse
  // the socket the drop started from.
  const quickCreateOriginRef = useRef<{
    nodeId: string;
    handleId: string | null;
  } | null>(null);
  const [quickCreateSource, setQuickCreateSource] =
    useState<QuickCreateSource | null>(null);

  // Audit item 8: Zen hides every auxiliary layer; a quick-create popover left
  // open (or opening) while Zen is active contradicts the mode. Dismiss it on
  // entry — the wheel guard below keeps the canvas quiet too.
  useEffect(() => {
    if (zenMode) {
      setQuickCreateSource(null);
    }
  }, [zenMode]);

  // Audit item 16 companion: xyflow's plain-wheel zoom is off, so restore
  // modifier-only zoom (ctrl/cmd + wheel) on the canvas host. The listener is
  // non-passive ONLY under the modifier, so ordinary scroll intent inside
  // scrollable node bodies keeps its native behavior otherwise.
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      void zoomTo(clampZoom(getZoom() * factor), { duration: 90 });
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, [zoomTo, getZoom]);
  const [pendingFocusBeatUid, setPendingFocusBeatUid] = useState<string | null>(
    null
  );
  /**
   * The selected WIRE. Edges are AST-derived (no `onEdgesChange`), so
   * selection is driven by explicit click handlers and Backspace/Delete is
   * guarded by a capture-phase listener that ignores inline text editing.
   */
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);

  const tocSections = useMemo(
    () => buildTableOfContents(activeFile),
    [activeFile]
  );

  /**
   * Opening (or creating) a file frames its dialogue tree instead of leaving the
   * camera where the previous file was. The zoom is clamped to 0.65–1.0 by the
   * layout contract, so a fresh 3-beat script lands readable and centred rather
   * than microscopic or blown up.
   */
  const fileId = activeFile?.fileId ?? null;
  const lastFramedFileIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!fileId || graph.nodes.length === 0) {
      return;
    }
    if (
      teleportRequest &&
      teleportRequest.fileId === fileId &&
      handledTeleportNonceRef.current !== teleportRequest.nonce
    ) {
      return;
    }
    const isInitialOrSame =
      lastFramedFileIdRef.current === null ||
      lastFramedFileIdRef.current === fileId;
    lastFramedFileIdRef.current = fileId;
    const savedVp = fileId ? pageViewportCache.getViewport(`script:${fileId}`) : null;
    if (isInitialOrSame && savedVp) {
      void setViewport(savedVp, { duration: 0 });
      const frame = requestAnimationFrame(() => {
        void setViewport(savedVp, { duration: 0 });
      });
      return () => cancelAnimationFrame(frame);
    }
    if (isInitialOrSame) {
      frameGraph(0);
      // Ensure framing also catches any late layout resize on first paint.
      const frame = requestAnimationFrame(() => frameGraph(0));
      return () => cancelAnimationFrame(frame);
    }
    // React Flow needs one frame to register the new node dimensions.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => frameGraph(320));
    });
    return () => cancelAnimationFrame(frame);
    // Only on file switches: beat-level edits relayout in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, frameGraph]);

  useEffect(() => {
    const key = fileId ? `script:${fileId}` : null;
    return () => {
      if (key) {
        pageViewportCache.setViewport(key, getViewport());
      }
    };
  }, [fileId, pageViewportCache, getViewport]);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) {
        window.clearTimeout(flashTimer.current);
      }
      if (flashRaf.current !== null) {
        cancelAnimationFrame(flashRaf.current);
      }
    },
    []
  );

  /**
   * Flash a card for `FLASH_MS` and restart the CSS `mss-arrival-ring` even
   * when the same node is targeted twice in a row: drop the class for one
   * animation frame so the browser replays the keyframes.
   */
  const pulseNode = useCallback((nodeId: string) => {
    if (flashTimer.current !== null) {
      window.clearTimeout(flashTimer.current);
      flashTimer.current = null;
    }
    if (flashRaf.current !== null) {
      cancelAnimationFrame(flashRaf.current);
    }
    setFlashNodeId(null);
    flashRaf.current = requestAnimationFrame(() => {
      flashRaf.current = null;
      setFlashNodeId(nodeId);
      flashTimer.current = window.setTimeout(() => {
        setFlashNodeId(null);
        flashTimer.current = null;
      }, FLASH_MS);
    });
  }, []);

  /**
   * Undo/Redo arrival cue from App: ring the beat restored/reapplied by the
   * last history step (matched by beat uid, falling back to node id).
   */
  useEffect(() => {
    if (!arrivalBeat) {
      return;
    }
    const hit = graphNodesRef.current.find((node) => {
      const data = node.data as StudioNodeData;
      return (
        data.beatUid === arrivalBeat.uid ||
        node.id === arrivalBeat.uid ||
        data.lastBeatUid === arrivalBeat.uid ||
        Boolean(data.beats?.some((row) => row.uid === arrivalBeat.uid))
      );
    });
    if (!hit) {
      return;
    }
    setActiveNodeId(hit.id);
    pulseNode(hit.id);
    if (arrivalBeat.centerCamera) {
      const targetId = hit.id;
      const raf = requestAnimationFrame(() => {
        const live = resolveLiveNodeCenter(
          { getNode, getNodes, getInternalNode },
          targetId
        );
        const zoom = Math.max(getZoom(), TOC_MIN_ZOOM);
        void setCenter(
          live?.x ?? hit.position.x + (hit.width ?? 280) / 2,
          live?.y ?? hit.position.y + (hit.height ?? 120) / 2,
          { zoom, duration: 350 }
        );
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [
    arrivalBeat,
    pulseNode,
    getZoom,
    setCenter,
    getNode,
    getNodes,
    getInternalNode,
  ]);

  /**
   * Cross-file or workspace-changes teleport: resolve the target node in the
   * active graph, expand its section if collapsed, center the camera in the
   * unobstructed viewport (to the right of the left rail), and ring it.
   */
  useEffect(() => {
    if (
      !teleportRequest ||
      !fileId ||
      teleportRequest.fileId !== fileId ||
      handledTeleportNonceRef.current === teleportRequest.nonce ||
      graph.nodes.length === 0
    ) {
      return;
    }

    let hit: (typeof graph.nodes)[number] | undefined;
    if (teleportRequest.beatUid) {
      hit = graph.nodes.find((node) => {
        const data = node.data as StudioNodeData;
        return (
          data.beatUid === teleportRequest.beatUid ||
          node.id === teleportRequest.beatUid ||
          data.lastBeatUid === teleportRequest.beatUid ||
          Boolean(data.beats?.some((row) => row.uid === teleportRequest.beatUid))
        );
      });
    }

    if (!hit && teleportRequest.sectionTitle && activeFile) {
      const section = activeFile.sections.find(
        (s) => s.title === teleportRequest.sectionTitle
      );
      if (section) {
        if (collapsedSections.has(section.uid)) {
          setCollapsedSections((prev) => {
            const next = new Set(prev);
            next.delete(section.uid);
            return next;
          });
          return;
        }
        hit =
          graph.nodes.find((node) => node.id === titleNodeId(section.uid)) ??
          graph.nodes.find(
            (node) => (node.data as StudioNodeData).ownerSection === section.uid
          );
      }
    }

    if (!hit) {
      hit = graph.nodes[0];
    }
    if (!hit) {
      return;
    }

    const ownerSection = (hit.data as StudioNodeData).ownerSection;
    if (ownerSection && collapsedSections.has(ownerSection)) {
      setCollapsedSections((prev) => {
        const next = new Set(prev);
        next.delete(ownerSection);
        return next;
      });
      return;
    }

    handledTeleportNonceRef.current = teleportRequest.nonce;
    const targetNode = hit;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const zoom = Math.max(getZoom(), TOC_MIN_ZOOM);
        const hostW = canvasHostRef.current?.clientWidth ?? 0;
        const inset = hostW >= 900 ? RAIL_INSET : 0;
        const live = resolveLiveNodeCenter(
          { getNode, getNodes, getInternalNode },
          targetNode.id
        );
        const centerX =
          (live?.x ?? targetNode.position.x + targetNode.width / 2) -
          inset / (2 * zoom);
        const centerY =
          live?.y ?? targetNode.position.y + targetNode.height / 2;
        void setCenter(centerX, centerY, {
          zoom,
          duration: prefersReducedMotion() ? 0 : 320,
        });
        setActiveNodeId(live?.nodeId ?? targetNode.id);
        pulseNode(live?.nodeId ?? targetNode.id);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    teleportRequest,
    fileId,
    activeFile,
    graph.nodes,
    collapsedSections,
    getZoom,
    setCenter,
    pulseNode,
    getNode,
    getNodes,
    getInternalNode,
  ]);

  /**
   * TOC navigation: pan + zoom the camera onto a card, ring it for a moment and
   * mark it active in the outline. Collapsed sections expand first so the target
   * node actually exists on the canvas.
   */
  const handleTocSelect = useCallback(
    ({ nodeId, sectionUid }: { nodeId: string; sectionUid: string }) => {
      if (collapsedSections.has(sectionUid)) {
        setCollapsedSections((prev) => {
          const next = new Set(prev);
          next.delete(sectionUid);
          return next;
        });
      }
      // Resolve at click time from React Flow's live store: `graph.nodes` only
      // carries pre-Sugiyama deterministic layout coordinates, while Auto-
      // Arrange, manual drags and natural card resizes live in the node store.
      const live = resolveLiveNodeCenter(
        { getNode, getNodes, getInternalNode },
        nodeId
      );
      if (!live) {
        return;
      }
      const zoom = Math.max(getZoom(), TOC_MIN_ZOOM);
      void setCenter(live.x, live.y, {
        zoom,
        duration: prefersReducedMotion() ? 0 : 320,
      });
      setActiveNodeId(live.nodeId);
      pulseNode(live.nodeId);
      if (railNarrow) {
        setRailForced(false);
      }
    },
    [
      collapsedSections,
      getNode,
      getNodes,
      getInternalNode,
      getZoom,
      setCenter,
      pulseNode,
      railNarrow,
    ]
  );

  /** Keeps the outline honest when the writer pans or picks a card by hand. */
  const syncActiveFromCamera = useCallback(() => {
    const host = canvasHostRef.current;
    if (!host || graph.nodes.length === 0) {
      return;
    }
    const rect = host.getBoundingClientRect();
    // Flow coordinate sitting under the middle of the viewport.
    const focus = screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
    let best: { id: string; distance: number } | null = null;
    for (const spec of graph.nodes) {
      const cx = spec.position.x + spec.width / 2;
      const cy = spec.position.y + spec.height / 2;
      const distance = Math.hypot(cx - focus.x, cy - focus.y);
      if (!best || distance < best.distance) {
        best = { id: spec.id, distance };
      }
    }
    if (best) {
      setActiveNodeId(best.id);
    }
  }, [graph.nodes, screenToFlowPosition]);

  /** ⚙ on a function card: re-open the typed configurator with the recorded call. */
  const configureFunction = useCallback(
    (nodeId: string) => {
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
    [graph.nodes, reflectedFunctions]
  );

  /** A GAME FUNCTIONS pill dropped on a wire: queue the configurator there. */
  const requestFunctionDrop = useCallback(
    (sourceId: string, fnJson: string, point: { x: number; y: number }) => {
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
    []
  );

  /* --------------------- socket rewiring (Blender 4-state) --------------------- */

  /**
   * Canvas node id + source handle → the REAL beat a wire originates from.
   * Grouped dialogue cards report their `lastBeatUid` (wiring hangs off the
   * end of the conversation); fork handles keep the hub/gate uid so the
   * engine can resolve `option-<n>` / `branch-<n>` slots exactly.
   */
  const beatOriginOf = (nodeId: string, handleId?: string | null): string => {
    if (
      handleId &&
      (handleId.startsWith("option-") || handleId.startsWith("branch-"))
    ) {
      return nodeId;
    }
    const node = graph.nodes.find((entry) => entry.id === nodeId);
    return node?.data.lastBeatUid ?? nodeId;
  };

  /** END terminals and staged nodes never originate a wire; nothing may loop onto itself. */
  const isSocketValid = (connection: Connection | Edge): boolean => {
    const { source, target } = connection;
    if (!source || !target || source === target) {
      return false;
    }
    if (isStagedNodeId(source)) {
      return false;
    }
    const origin = graph.nodes.find((entry) => entry.id === source);
    if (!origin || origin.type === "end_terminal") {
      return false;
    }
    return true;
  };

  const handleSocketConnect = (connection: Connection) => {
    if (!connection.source || !connection.target) {
      return;
    }
    if (isStagedNodeId(connection.source)) {
      return;
    }
    if (isStagedNodeId(connection.target)) {
      flashSocketCue("snap", connection.target, connection.targetHandle ?? null);
      onPromoteStagedNode?.(connection.target, {
        sourceBeatUid: beatOriginOf(connection.source, connection.sourceHandle),
        sourceHandle: connection.sourceHandle ?? null,
      });
      return;
    }
    flashSocketCue("snap", connection.target, connection.targetHandle ?? null);
    beatActions.rewireConnection({
      sourceNodeId: beatOriginOf(connection.source, connection.sourceHandle),
      sourceHandle: connection.sourceHandle ?? null,
      targetNodeId: connection.target,
    });
  };

  /**
   * Existing wire dragged to a new socket: one atomic re-point. When the
   * originator itself changed, the displaced wire's slot is cleared first, so
   * no duplicate or ghost jump ever survives the swap.
   */
  const handleSocketReconnect = (oldEdge: Edge, newConnection: Connection) => {
    if (!newConnection.source || !newConnection.target) {
      return;
    }
    const moved =
      oldEdge.source !== newConnection.source ||
      (oldEdge.sourceHandle ?? null) !== (newConnection.sourceHandle ?? null);
    flashSocketCue(
      "snap",
      newConnection.target,
      newConnection.targetHandle ?? null
    );
    if (moved) {
      beatActions.disconnectConnection({
        sourceNodeId: beatOriginOf(oldEdge.source, oldEdge.sourceHandle),
        sourceHandle: oldEdge.sourceHandle ?? null,
        targetNodeId: oldEdge.target,
      });
    }
    beatActions.rewireConnection({
      sourceNodeId: beatOriginOf(
        newConnection.source,
        newConnection.sourceHandle
      ),
      sourceHandle: newConnection.sourceHandle ?? null,
      targetNodeId: newConnection.target,
    });
  };

  const resolveQuickCreateTarget = useCallback(
    (nodeId: string, handleId: string | null): QuickCreateTarget | null => {
      const node = graphNodesRef.current.find((entry) => entry.id === nodeId);
      if (!node || node.type === "end_terminal" || node.type === "sticky_note") {
        return null;
      }
      if (handleId?.startsWith("option-") && node.type === "choice_hub") {
        const optionIndex = Number(handleId.slice("option-".length));
        const option = node.data.options?.[optionIndex];
        if (!option) return null;
        return {
          kind: "choice_option",
          hubUid: node.data.beatUid ?? node.id,
          optionUid: option.optionUid,
          optionIndex,
          contextLabel: option.text.trim() || `Option ${optionIndex + 1}`,
        };
      }
      if (handleId?.startsWith("branch-") && node.type === "condition") {
        const branchIndex = Number(handleId.slice("branch-".length));
        const branch = node.data.branches?.[branchIndex];
        if (!branch) return null;
        const contextLabel =
          branch.keyword === "else"
            ? "else"
            : branch.keyword === "random_weight"
              ? `%${branch.weightPercent ?? 100}`
              : `${branch.keyword} ${branch.expr}`.trim();
        return {
          kind: "condition_branch",
          conditionUid: node.data.beatUid ?? node.id,
          branchIndex,
          branchKeyword: branch.keyword,
          conditionExpr: branch.expr,
          contextLabel,
        };
      }
      const sourceUid =
        node.type === "title"
          ? node.id
          : (node.data.lastBeatUid ?? node.data.beatUid ?? node.id);
      const contextLabel =
        node.type === "title"
          ? `~ ${node.data.title ?? node.data.label}`
          : (node.data.speaker || node.data.label || "beat");
      return {
        kind: "after_beat",
        sourceUid,
        contextLabel,
      };
    },
    []
  );

  /** Release on empty canvas space from a source socket opens NodeQuickCreateMenu. */
  const handleConnectEnd = useCallback(
    (
      event: MouseEvent | TouchEvent,
      connectionState?: { isValid?: boolean | null; toNode?: unknown }
    ) => {
      const origin = connectingOriginRef.current;
      connectingOriginRef.current = null;
      setConnectingFrom(null);

      if (!origin || origin.handleType !== "source" || !origin.nodeId) {
        return;
      }
      if (connectionState?.isValid) {
        return;
      }
      if (connectionState?.toNode) {
        // Illegal landing (self-loop, output→output, ephemeral pair, end
        // terminal…): shake the socket that refused the wire.
        //
        // `event.target` during React Flow's connect-end is whatever node the
        // synthetic pointerup hit — often NOT the handle DOM. Resolve the
        // refused socket from the connection state first, then from the
        // element actually under the pointer, so the reject cue always targets
        // the real handle (audit WIG-02 flake).
        const hitTest = (): Element | null => {
          if (event.target instanceof Element) {
            const fromTarget = event.target.closest(".react-flow__handle");
            if (fromTarget) {
              return fromTarget;
            }
          }
          const coords =
            "changedTouches" in event && event.changedTouches.length > 0
              ? event.changedTouches[0]
              : "clientX" in event
                ? event
                : null;
          return (
            (coords &&
              document
                .elementFromPoint(coords.clientX, coords.clientY)
                ?.closest(".react-flow__handle")) ??
            null
          );
        };
        const handleEl = hitTest();
        const csHandleId = (
          connectionState as { toHandle?: { id?: string | null } }
        ).toHandle?.id;
        const toNodeId =
          (connectionState.toNode as { id?: string }).id ??
          handleEl?.getAttribute("data-nodeid") ??
          null;
        const toHandleId =
          csHandleId !== undefined
            ? csHandleId ?? null
            : handleEl?.getAttribute("data-handleid") ?? null;
        if (toNodeId) {
          flashSocketCue("reject", toNodeId, toHandleId);
        }
        return;
      }
      const target = resolveQuickCreateTarget(origin.nodeId, origin.handleId);
      if (!target) {
        return;
      }
      quickCreateOriginRef.current = {
        nodeId: origin.nodeId,
        handleId: origin.handleId ?? null,
      };

      const touch =
        "changedTouches" in event && event.changedTouches.length > 0
          ? event.changedTouches[0]
          : null;
      const clientX = touch ? touch.clientX : (event as MouseEvent).clientX;
      const clientY = touch ? touch.clientY : (event as MouseEvent).clientY;
      const flowPosition = screenToFlowPosition({ x: clientX, y: clientY });

      setQuickCreateSource({
        ...target,
        screenPosition: { x: clientX, y: clientY },
        flowPosition,
        origin: "wire_drop",
      });
    },
    [resolveQuickCreateTarget, screenToFlowPosition]
  );

  /** Existing-edge reconnect released on empty space cancels cleanly. */
  const handleReconnectEnd = useCallback(() => {
    connectingOriginRef.current = null;
    setConnectingFrom(null);
  }, []);

  const handleQuickCreateSelect = useCallback(
    (kind: QuickInsertKind) => {
      if (!quickCreateSource) return;
      const target: QuickCreateTarget =
        quickCreateSource.kind === "after_beat"
          ? {
              kind: "after_beat",
              sourceUid: quickCreateSource.sourceUid,
              contextLabel: quickCreateSource.contextLabel,
            }
          : quickCreateSource.kind === "choice_option"
            ? {
                kind: "choice_option",
                hubUid: quickCreateSource.hubUid,
                optionUid: quickCreateSource.optionUid,
                optionIndex: quickCreateSource.optionIndex,
                contextLabel: quickCreateSource.contextLabel,
              }
            : {
                kind: "condition_branch",
                conditionUid: quickCreateSource.conditionUid,
                branchIndex: quickCreateSource.branchIndex,
                branchKeyword: quickCreateSource.branchKeyword,
                conditionExpr: quickCreateSource.conditionExpr,
                contextLabel: quickCreateSource.contextLabel,
              };

      setQuickCreateSource(null);
      const origin = quickCreateOriginRef.current;
      quickCreateOriginRef.current = null;
      reflowBeatActions.quickInsertAtTarget(target, kind, (createdUid) => {
        setPendingFocusBeatUid(createdUid);
        // The wire locked into the freshly created card: confirm with a
        // snap pulse back on the socket the drop started from.
        if (origin) {
          flashSocketCue("snap", origin.nodeId, origin.handleId);
        }
      });
    },
    [quickCreateSource, reflowBeatActions, flashSocketCue]
  );

  useEffect(() => {
    if (!pendingFocusBeatUid) return;
    const uid = pendingFocusBeatUid;
    const frame = requestAnimationFrame(() => {
      const selector = `[data-beat-uid="${CSS.escape(uid)}"]`;
      const container = document.querySelector(selector);
      if (container) {
        const input =
          container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            'textarea, [data-testid="mss-inline-prose"], .mss-condition-input, [data-testid="mss-inline-option"], [data-testid="mss-inline-function"], [data-testid="mss-inline-jump"], [data-testid="mss-inline-comment"], input[type="text"]'
          );
        if (input) {
          input.focus();
          input.select();
        }
      }
      setPendingFocusBeatUid(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocusBeatUid, graph.nodes]);

  const disconnectWire = useCallback(
    (edgeId: string) => {
      const edge = graph.edges.find((entry) => entry.id === edgeId);
      if (!edge) {
        return;
      }
      // Cutting a wire leaves both cards in place; the local pass only nudges
      // an endpoint if it was already stacked on another card.
      pendingLocalReflowsRef.current.push({
        kind: "cut",
        affectedNodeIds: [edge.source, edge.target],
      });
      beatActions.disconnectConnection({
        sourceNodeId: beatOriginOf(edge.source, edge.sourceHandle),
        sourceHandle: edge.sourceHandle ?? null,
        targetNodeId: edge.target,
      });
      setSelectedWireId(null);
    },
    // beatOriginOf only closes over the current `graph` (already a dep).
    [graph, beatActions]
  );

  // Backspace/Delete on a SELECTED wire clears its jump link. The listener is
  // capture-phase and bails whenever focus sits in an input, textarea or
  // contenteditable, so inline prose editing can never trigger a disconnect.
  useEffect(() => {
    if (!selectedWireId) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Backspace" && event.key !== "Delete") {
        return;
      }
      // Shared guard so a focused native `<select>` (previously leaked: it was
      // only tested via `instanceof HTMLInputElement/HTMLTextAreaElement`) or an
      // ARIA combobox never disconnects the selected wire while it owns typing.
      if (isEditableTarget(event.target ?? document.activeElement)) {
        return;
      }
      event.preventDefault();
      disconnectWire(selectedWireId);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selectedWireId, disconnectWire]);

  const deleteNode = useCallback(
    (targetUid: string) => {
      reflowBeatActions.deleteNode(targetUid);
    },
    [reflowBeatActions]
  );

  const detachNode = useCallback(
    (targetUid: string) => {
      const match = graph.nodes.find(
        (n) =>
          n.id === targetUid ||
          n.data.beatUid === targetUid ||
          n.data.beats?.some((b) => b.uid === targetUid)
      );
      const pos = match
        ? { x: match.position.x + 32, y: match.position.y + 24 }
        : { x: graph.bounds.x + graph.bounds.width + 60, y: graph.bounds.y };
      onDetachNode?.(targetUid, pos);
    },
    [graph.nodes, graph.bounds, onDetachNode]
  );

  const splitCardAtRow = useCallback(
    (
      anchorBeatUid: string,
      splitAfterRowIndex: number,
      lowerFirstBeatUid: string
    ) => {
      reflowBeatActions.splitDialogueCard(anchorBeatUid, splitAfterRowIndex);
      requestAnimationFrame(() => {
        setFlashNodeId(lowerFirstBeatUid);
        if (flashTimer.current !== null) {
          window.clearTimeout(flashTimer.current);
        }
        flashTimer.current = window.setTimeout(() => {
          setFlashNodeId(null);
          flashTimer.current = null;
        }, FLASH_MS);
      });
    },
    [reflowBeatActions]
  );

  const handleTapFunction = useCallback(
    (fn: ReflectedFunction) => {
      setArmedFunction((prev) =>
        prev && prev.singleton === fn.singleton && prev.name === fn.name
          ? null
          : fn
      );
      if (railNarrow) {
        setRailForced(false);
      }
    },
    [railNarrow]
  );

  const insertArmedFunction = useCallback(
    (
      anchorBeatUid: string,
      position: "before" | "after",
      point: { x: number; y: number },
      fromEdge = false
    ) => {
      if (!armedFunction) return;
      const host = canvasHostRef.current;
      const hostRect = host?.getBoundingClientRect();
      const resolvedAnchor = fromEdge
        ? beatOriginOf(anchorBeatUid)
        : anchorBeatUid;
      setPendingDrop({
        fn: armedFunction,
        nodeId: resolvedAnchor,
        x: hostRect ? point.x - hostRect.left : point.x,
        y: hostRect ? point.y - hostRect.top : point.y,
        mode: "insert",
        position,
      });
      setArmedFunction(null);
    },
    // beatOriginOf reads from graph.nodes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [armedFunction, graph.nodes]
  );

  const focusNodeForKeyboard = useCallback(
    (nodeId: string) => {
      if (!isTouchMode) return;
      const host = canvasHostRef.current;
      if (!host) return;
      const spec = graphNodesRef.current.find((n) => n.id === nodeId);
      if (!spec) return;
      const pos = manualPositions[spec.id] ?? spec.position;
      const rect = host.getBoundingClientRect();
      const zoom = Math.max(getZoom(), 0.9);
      const nodeCenterX = pos.x + (spec.width ?? 280) / 2;
      const nodeTopY = pos.y + 36;
      const targetScreenY = Math.max(88, rect.height * 0.24);
      void setViewport(
        {
          x: rect.width / 2 - nodeCenterX * zoom,
          y: targetScreenY - nodeTopY * zoom,
          zoom,
        },
        { duration: prefersReducedMotion() ? 0 : 220 }
      );
    },
    [isTouchMode, manualPositions, getZoom, setViewport]
  );

  /**
   * One stable action surface for every card and wire. `node.data` stays pure
   * serializable display data, so handler churn no longer rebuilds node objects.
   */
  const castOptions = useMemo(
    () =>
      getSpeakerOptions(
        characterRegistry,
        mergeSpeakerNames(
          knownSpeakers ?? [],
          activeFile ? collectFileSpeakers(activeFile) : []
        )
      ),
    [characterRegistry, knownSpeakers, activeFile]
  );
  const resolvedLineTagsDoc = useMemo(
    () => lineTagsDoc ?? createDefaultLineTagsDocument(),
    [lineTagsDoc]
  );
  const resolvedTagInventory = useMemo(
    () =>
      tagInventory ?? {
        types: resolvedLineTagsDoc.types.map((type) => ({
          key: type.key,
          type,
          isUnregistered: false,
          presetCount: 0,
          occurrenceCount: 0,
          scriptCount: 0,
          filePaths: [],
        })),
        tags: [],
        suggestionsByType: {},
        plainSuggestions: [],
      },
    [tagInventory, resolvedLineTagsDoc]
  );
  const actionsValue = useMemo<WhiteboardActions>(
    () => ({
      mutations: reflowBeatActions,
      conditionHints: conditionHints ?? [],
      castOptions,
      registerCharacter: registerCharacter ?? (() => null),
      knownExpressions: knownExpressions ?? [],
      lineTagsDoc: resolvedLineTagsDoc,
      tagInventory: resolvedTagInventory,
      registerTagType: registerTagType ?? (() => null),
      openTagsManager: onOpenTagsManager ?? (() => undefined),
      openScriptSheet: onOpenScriptSheet,
      jumpPortal: onJumpPortal ?? (() => undefined),
      toggleSection,
      configureFunction,
      openQuickCreate: setQuickCreateSource,
      requestFunctionDrop,
      armedFunction,
      insertArmedFunction,
      focusNodeForKeyboard,
      connectingFrom,
      socketCue,
      deleteNode,
      createMissingSection: reflowBeatActions.createMissingSection,
      detachNode,
      updateStagedNode: (stagedId, beats) =>
        onUpdateStagedNode?.(stagedId, beats),
      removeStagedNode: (stagedId) => onRemoveStagedNode?.(stagedId),
      disconnectWire,
      splitCardAtRow,
      setStickyNoteText,
      removeStickyNote,
      cycleStickyNoteColor,
      undo: onUndo,
      redo: onRedo,
      canUndo,
      canRedo,
    }),
    [
      reflowBeatActions,
      conditionHints,
      castOptions,
      registerCharacter,
      knownExpressions,
      resolvedLineTagsDoc,
      resolvedTagInventory,
      registerTagType,
      onOpenTagsManager,
      onOpenScriptSheet,
      onJumpPortal,
      toggleSection,
      configureFunction,
      requestFunctionDrop,
      armedFunction,
      insertArmedFunction,
      focusNodeForKeyboard,
      connectingFrom,
      socketCue,
      deleteNode,
      detachNode,
      onUpdateStagedNode,
      onRemoveStagedNode,
      disconnectWire,
      splitCardAtRow,
      setStickyNoteText,
      removeStickyNote,
      cycleStickyNoteColor,
      onUndo,
      onRedo,
      canUndo,
      canRedo,
    ]
  );

  const selectedIdSet = useMemo(
    () => new Set(selectedNodeIds),
    [selectedNodeIds]
  );

  const { nodes, edges } = useMemo(() => {
    const dataCache = nodeDataCacheRef.current;
    const nodeObjCache = nodeObjCacheRef.current;
    const seenNodeIds = new Set<string>();

    /**
     * Freshly created beats (Quick-Insert, wire-drop, extend) arrive with no
     * manual override, so their raw deterministic coordinates would collide
     * with a canvas whose other cards were moved by lasso/Rearranger. When any
     * override exists, unplaced nodes instead inherit the deterministic
     * parent→child OFFSET around their parent's final position, then nudge
     * downward until the zero-overlap invariant holds.
     */
    const adjustedPositions: Record<string, { x: number; y: number }> = {};
    // Nodes already projected at least once keep their deterministic slot —
    // only genuinely NEW ids (Quick-Insert, wire-drop, …) get parent-anchored
    // placement, so dropping one card never makes untouched cards jump away.
    const known = knownNodeIdsRef.current;
    if (known.file !== fileId) {
      known.file = fileId;
      known.ids = new Set(graph.nodes.map((s) => s.id));
    }
    if (Object.keys(manualPositions).length > 0) {
      const specById = new Map(graph.nodes.map((s) => [s.id, s]));
      const parentOf = new Map<string, string>();
      for (const e of graph.edges) {
        if (!parentOf.has(e.target)) parentOf.set(e.target, e.source);
      }
      interface PlacedBox {
        x: number;
        y: number;
        w: number;
        h: number;
      }
      const boxes: PlacedBox[] = [];
      const boxById = new Map<string, PlacedBox>();
      // Seed immovable obstacles FIRST: every overridden card at its manual
      // slot and every already-known card at its deterministic slot, so an
      // inherited position can never be judged free against cards processed
      // later in graph order.
      for (const s of graph.nodes) {
        const manual = manualPositions[s.id];
        const at = manual ?? (known.ids.has(s.id) ? s.position : null);
        if (!at) continue;
        const box = { x: at.x, y: at.y, w: s.width, h: s.height };
        boxes.push(box);
        boxById.set(s.id, box);
      }
      const collides = (s: (typeof graph.nodes)[number], x: number, y: number) =>
        boxes.some(
          (b) =>
            x < b.x + b.w - 1 &&
            b.x < x + s.width - 1 &&
            y < b.y + b.h - 1 &&
            b.y < y + s.height - 1
        );
      for (const s of graph.nodes) {
        if (manualPositions[s.id] || known.ids.has(s.id)) continue;
        const parentId = parentOf.get(s.id);
        const parentSpec = parentId ? specById.get(parentId) : undefined;
        // Parents precede children in graph order; only offset when the
        // parent has already been resolved (manual or inherited).
        const anchor = parentSpec ? boxById.get(parentSpec.id) : undefined;
        let px = s.position.x;
        let py = s.position.y;
        if (parentSpec && anchor) {
          px = anchor.x + (s.position.x - parentSpec.position.x);
          py = anchor.y + (s.position.y - parentSpec.position.y);
        }
        let guard = 0;
        while (guard < 40 && collides(s, px, py)) {
          py += 56;
          guard += 1;
        }
        adjustedPositions[s.id] = { x: px, y: py };
        const box = { x: px, y: py, w: s.width, h: s.height };
        boxes.push(box);
        boxById.set(s.id, box);
      }
    }

    for (const s of graph.nodes) known.ids.add(s.id);

    const decorated: Node<StudioNodeData>[] = graph.nodes.map((spec) => {
      seenNodeIds.add(spec.id);
      const highlighted = flashNodeId === spec.id;
      const sig = JSON.stringify(spec.data);
      const cached = dataCache.get(spec.id);
      let data: StudioNodeData;
      if (cached && cached.sig === sig && cached.data.isHighlighted === highlighted) {
        data = cached.data;
      } else {
        data = { ...spec.data, isHighlighted: highlighted };
        dataCache.set(spec.id, { sig, data });
      }
      // Free-form movable nodes: the Rearranger tween wins mid-animation,
      // then per-file manual drops, then parent-inherited placement for
      // nodes created after moves, then the deterministic tree layout.
      const position =
        rearrangeTween?.[spec.id] ??
        manualPositions[spec.id] ??
        adjustedPositions[spec.id] ??
        spec.position;
      const selected = selectedIdSet.has(spec.id);
      // Perf: React Flow memoizes node wrappers on OBJECT identity, so even a
      // value-identical rebuild re-renders every card (fatal during marquee
      // select). Reuse the previous object when nothing it carries changed —
      // `data`/`position` refs above are already identity-stable across
      // rebuilds, so this cache actually hits.
      const prevNode = nodeObjCache.get(spec.id);
      if (
        prevNode &&
        prevNode.type === spec.type &&
        prevNode.data === data &&
        prevNode.position === position &&
        prevNode.selected === selected &&
        prevNode.width === spec.width
      ) {
        return prevNode;
      }
      const node: Node<StudioNodeData> = {
        id: spec.id,
        type: spec.type,
        position,
        selected,
        // Pin only the card width. Height is never locked to the layout
        // estimate — the DOM card grows naturally with its stacked rows and
        // React Flow measures it via ResizeObserver.
        width: spec.width,
        // Lasso/manual arrangement: cards stay draggable and their drops are
        // remembered per file in `manualPositions` (App-owned, history-aware).
        draggable: true,
        // Pure display data. Editing/view callbacks arrive through
        // WhiteboardActionsContext, so a handler identity change no longer
        // churns every node object.
        data,
      };
      nodeObjCache.set(spec.id, node);
      return node;
    });
    for (const id of dataCache.keys()) {
      if (!seenNodeIds.has(id)) {
        dataCache.delete(id);
        nodeObjCache.delete(id);
      }
    }

    const STAGED_W = 280;
    const STAGED_H = 170;
    const estimatedHeightById = new Map(
      graph.nodes.map((spec) => [spec.id, spec.height])
    );
    const occupied = decorated.map((n) => ({
      x: n.position.x,
      y: n.position.y,
      w: n.width ?? 280,
      h: n.height ?? n.measured?.height ?? estimatedHeightById.get(n.id) ?? 140,
    }));
    const collides = (x: number, y: number) =>
      occupied.some(
        (b) =>
          x < b.x + b.w + 16 &&
          x + STAGED_W + 16 > b.x &&
          y < b.y + b.h + 16 &&
          y + STAGED_H + 16 > b.y
      );

    for (const staged of stagedNodes) {
      let px = staged.position.x;
      let py = staged.position.y;
      let guard = 0;
      while (collides(px, py) && guard < 20) {
        px = graph.bounds.x + graph.bounds.width + 64 + (guard % 2) * (STAGED_W + 24);
        py = graph.bounds.y + Math.floor(guard / 2) * (STAGED_H + 24);
        guard += 1;
      }
      occupied.push({ x: px, y: py, w: STAGED_W, h: STAGED_H });
      decorated.push({
        id: staged.id,
        type: "staged_node",
        position: { x: px, y: py },
        selected: selectedIdSet.has(staged.id),
        width: STAGED_W,
        height: STAGED_H,
        draggable: true,
        data: {
          label: staged.sourceLabel ?? "Staged",
          stagedNode: staged,
        },
      });
    }

    const nodesById = new Map(graph.nodes.map((spec) => [spec.id, spec]));

    const edgeDataCache = edgeDataCacheRef.current;
    const edgeObjCache = edgeObjCacheRef.current;
    const seenEdgeIds = new Set<string>();
    const mappedEdges: Edge<TransitionEdgeData>[] = graph.edges.map(
      (spec: CanvasEdgeSpec) => {
        seenEdgeIds.add(spec.id);
        const rawData: TransitionEdgeData = {
          ...(spec.pillKind ? { pillKind: spec.pillKind } : {}),
          ...(spec.pillText ? { pillText: spec.pillText } : {}),
          ...(spec.isConvergence ? { isConvergence: true } : {}),
          // Cross-section `=> target` wires route through a side corridor
          // instead of a diagonal bezier that would cut straight through the cards in between.
          ...(spec.isLongJump ? { isLongJump: true } : {}),
          ...(spec.channelX !== undefined ? { channelX: spec.channelX } : {}),
          sourceHandle: spec.sourceHandle ?? null,
          // Only wires that actually express a jump/terminal link offer the
          // disconnect affordance; plain sequence beards never do.
          ...(spec.pillKind === "JUMP" ||
          spec.sourceHandle !== undefined ||
          nodesById.get(spec.source)?.type === "portal_jump" ||
          nodesById.get(spec.target)?.type === "end_terminal"
            ? { canDisconnect: true }
            : {}),
          ...(spec.canMergeDialogue && spec.upperLastBeatUid && spec.lowerFirstBeatUid
            ? {
                canMergeDialogue: true,
                upperLastBeatUid: spec.upperLastBeatUid,
                lowerFirstBeatUid: spec.lowerFirstBeatUid,
              }
            : {}),
        };
        const sig = JSON.stringify(rawData);
        const cached = edgeDataCache.get(spec.id);
        let data: TransitionEdgeData;
        if (cached && cached.sig === sig) {
          data = cached.data;
        } else {
          data = rawData;
          edgeDataCache.set(spec.id, { sig, data });
        }
        // Perf: reuse the identical Edge object across rebuilds when nothing
        // it projects changed (same cached data ref + same endpoints/handles/
        // selection). React Flow's edge wrapper memo is identity-based, so
        // this is what keeps 200 wires from re-routing on every keystroke.
        const prevEdge = edgeObjCache.get(spec.id);
        const selected = spec.id === selectedWireId;
        if (
          prevEdge &&
          prevEdge.data === data &&
          prevEdge.source === spec.source &&
          prevEdge.target === spec.target &&
          prevEdge.sourceHandle === (spec.sourceHandle ?? undefined) &&
          prevEdge.targetHandle === (spec.targetHandle ?? undefined) &&
          prevEdge.selected === selected
        ) {
          return prevEdge;
        }
        const edge: Edge<TransitionEdgeData> = {
          id: spec.id,
          source: spec.source,
          target: spec.target,
          ...(spec.sourceHandle ? { sourceHandle: spec.sourceHandle } : {}),
          ...(spec.targetHandle ? { targetHandle: spec.targetHandle } : {}),
          type: "transition",
          // Wire selection lives here (not in React Flow state) because the
          // edge list is pure CST projection: Backspace/Delete and the × badge
          // both route through `disconnectWire` and rebuild from the AST.
          selected,
          data,
        };
        edgeObjCache.set(spec.id, edge);
        return edge;
      }
    );
    for (const id of edgeDataCache.keys()) {
      if (!seenEdgeIds.has(id)) {
        edgeDataCache.delete(id);
        edgeObjCache.delete(id);
      }
    }

    const stickyNodes = stickyNotes.map((sn) => {
      seenNodeIds.add(sn.id);
      const selected = selectedIdSet.has(sn.id);
      const prevNode = nodeObjCache.get(sn.id);
      const size = stickyNoteSizesRef.current.get(sn.id);
      const measured =
        size ?? (prevNode?.measured?.width && prevNode?.measured?.height
          ? { width: prevNode.measured.width, height: prevNode.measured.height }
          : undefined);
      if (
        prevNode &&
        prevNode.type === sn.type &&
        prevNode.data === sn.data &&
        prevNode.position === sn.position &&
        prevNode.selected === selected &&
        prevNode.measured?.width === measured?.width &&
        prevNode.measured?.height === measured?.height
      ) {
        return prevNode;
      }
      const node: Node<StudioNodeData> = {
        ...sn,
        selected,
        ...(measured ? { measured } : {}),
      };
      nodeObjCache.set(sn.id, node);
      return node;
    });

    return {
      nodes: [...decorated, ...stickyNodes],
      edges: mappedEdges,
    };
  }, [
    graph,
    stagedNodes,
    manualPositions,
    rearrangeTween,
    stickyNotes,
    flashNodeId,
    selectedWireId,
    selectedIdSet,
  ]);

  /**
   * Rearranger: run the Sugiyama + port-constrained ELK pipeline over the
   * visible beat graph, tween cards into the new layering (honoring
   * prefers-reduced-motion), then commit the result as the file's manual
   * position map so subsequent CST edits preserve the arrangement.
   */
  const handleRearrange = useCallback(async () => {
    if (rearranging) return;
    const beatNodes = nodes.filter(
      (n) => !isStagedNodeId(n.id) && !n.id.startsWith("sticky_")
    );
    if (beatNodes.length === 0) return;
    setRearranging(true);
    try {
      const layout = await computeSugiyamaLayout(
        beatNodes.map((n) => ({
          id: n.id,
          width: n.measured?.width ?? n.width ?? 280,
          height: n.measured?.height ?? n.height ?? 140,
        })),
        edges
          .filter(
            (e) =>
              beatNodes.some((n) => n.id === e.source) &&
              beatNodes.some((n) => n.id === e.target)
          )
          .map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            targetHandle: e.targetHandle ?? null,
          }))
      );
      const to: Record<string, { x: number; y: number }> = {};
      const from: Record<string, { x: number; y: number }> = {};
      for (const n of beatNodes) {
        const placed = layout[n.id];
        if (!placed) continue;
        to[n.id] = { x: placed.x, y: placed.y };
        from[n.id] = { x: n.position.x, y: n.position.y };
      }
      const commit = () => {
        onClearManualPositions?.();
        onUpdateManualPositions?.(to);
      };
      setCollapsedSections(new Set());
      if (rearrangeRafRef.current !== null) {
        cancelAnimationFrame(rearrangeRafRef.current);
        rearrangeRafRef.current = null;
      }
      if (prefersReducedMotion()) {
        commit();
        requestAnimationFrame(() => requestAnimationFrame(() => frameGraph(300)));
      } else {
        const DURATION = 320;
        const startedAt = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - startedAt) / DURATION);
          const eased = 1 - (1 - t) ** 3;
          const mix: Record<string, { x: number; y: number }> = {};
          for (const id of Object.keys(to)) {
            const a = from[id] ?? to[id]!;
            const b = to[id]!;
            mix[id] = {
              x: a.x + (b.x - a.x) * eased,
              y: a.y + (b.y - a.y) * eased,
            };
          }
          if (t < 1) {
            setRearrangeTween(mix);
            rearrangeRafRef.current = requestAnimationFrame(step);
          } else {
            rearrangeRafRef.current = null;
            commit();
            setRearrangeTween(null);
            requestAnimationFrame(() => requestAnimationFrame(() => frameGraph(300)));
          }
        };
        rearrangeRafRef.current = requestAnimationFrame(step);
      }
    } finally {
      setRearranging(false);
    }
  }, [
    rearranging,
    nodes,
    edges,
    onClearManualPositions,
    onUpdateManualPositions,
    frameGraph,
  ]);

  useEffect(
    () => () => {
      if (rearrangeRafRef.current !== null) {
        cancelAnimationFrame(rearrangeRafRef.current);
      }
    },
    []
  );

  /**
   * Anchored local reflow consumer: runs after a structural mutation has
   * projected into `graph`, using React Flow's live positions + measured sizes.
   * Only the inserted node and the affected downstream chain are written back
   * to `manualPositions`; upstream cards, unrelated branches and the camera
   * stay exactly where they were.
   */
  useEffect(() => {
    const operations = pendingLocalReflowsRef.current;
    if (operations.length === 0) {
      return;
    }
    pendingLocalReflowsRef.current = [];
    if (graph.nodes.length === 0 || !onUpdateManualPositions) {
      return;
    }
    let workingNodes = graph.nodes.map((spec) => {
      const live = getNode(spec.id);
      const internal = getInternalNode(spec.id);
      const position =
        internal?.internals?.positionAbsolute ??
        live?.position ??
        manualPositions[spec.id] ??
        spec.position;
      const width =
        internal?.measured?.width ??
        live?.measured?.width ??
        live?.width ??
        spec.width;
      const height =
        internal?.measured?.height ??
        live?.measured?.height ??
        live?.height ??
        spec.height;
      return {
        id: spec.id,
        x: position.x,
        y: position.y,
        width,
        height,
      };
    });
    const flowEdges = graph.edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
    }));
    const updates: Record<string, { x: number; y: number }> = {};

    const commitResult = (result: ReturnType<typeof applyLocalFlowReflow>) => {
      const changed = new Set([
        ...result.movedNodeIds,
        ...result.placedNodeIds,
      ]);
      if (changed.size === 0) return;
      workingNodes = workingNodes.map((node) => {
        const next = result.positions[node.id];
        if (!next) return node;
        return { ...node, x: next.x, y: next.y };
      });
      for (const id of changed) {
        const next = result.positions[id];
        if (next) updates[id] = { x: next.x, y: next.y };
      }
    };

    for (const operation of operations) {
      if (operation.kind === "insert") {
        const resolved = canvasNodeForBeat(operation.createdBeatUid);
        if (!resolved) continue;
        const previous = new Set(operation.previousNodeIds);
        // An appended/split dialogue line grouped into an existing card: no
        // new card appeared, so there is nothing to place or shift.
        if (previous.has(resolved.id)) continue;
        commitResult(
          applyLocalFlowReflow(workingNodes, flowEdges, {
            kind: "insert",
            insertedNodeIds: [resolved.id],
            anchorNodeId: operation.anchorNodeId ?? null,
          })
        );
      } else if (operation.kind === "delete") {
        commitResult(
          applyLocalFlowReflow(workingNodes, flowEdges, {
            kind: "delete",
            removedLinks: operation.removedLinks,
          })
        );
      } else {
        commitResult(
          applyLocalFlowReflow(workingNodes, flowEdges, {
            kind: "cut",
            affectedNodeIds: operation.affectedNodeIds,
          })
        );
      }
    }

    if (Object.keys(updates).length > 0) {
      onUpdateManualPositions(updates);
    }
  }, [
    graph,
    manualPositions,
    getNode,
    getInternalNode,
    onUpdateManualPositions,
    canvasNodeForBeat,
  ]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node<StudioNodeData>>[]) => {
      const manualUpdates: Record<string, { x: number; y: number }> = {};
      let hasManual = false;
      let selectChanged = false;
      const nextSelected = new Set(selectedNodeIds);

      for (const ch of changes) {
        if (ch.type === "select") {
          if (justFinishedLassoRef.current) {
            continue;
          }
          selectChanged = true;
          if (ch.selected) {
            nextSelected.add(ch.id);
          } else {
            nextSelected.delete(ch.id);
          }
        } else if (ch.type === "dimensions" && ch.dimensions) {
          if (
            ch.id.startsWith("sticky_note_") &&
            ch.dimensions.width > 0 &&
            ch.dimensions.height > 0
          ) {
            stickyNoteSizesRef.current.set(ch.id, {
              width: ch.dimensions.width,
              height: ch.dimensions.height,
            });
          }
        } else if (ch.type === "position" && ch.position) {
          if (isStagedNodeId(ch.id)) {
            onMoveStagedNode?.(ch.id, ch.position);
          } else if (ch.id.startsWith("sticky_note_")) {
            // Mirror live drag, persist to the sidecar only on drop.
            const updated = stickyNotesRef.current.map((sn) =>
              sn.id === ch.id ? { ...sn, position: ch.position! } : sn
            );
            setStickyNotes(updated);
            if (ch.dragging === false) commitStickyNotes(updated);
          } else {
            manualUpdates[ch.id] = ch.position;
            hasManual = true;
          }
        }
      }

      if (selectChanged) {
        setSelectedNodeIds(Array.from(nextSelected));
      }
      if (hasManual) {
        onUpdateManualPositions?.(manualUpdates);
      }
    },
    [selectedNodeIds, onMoveStagedNode, onUpdateManualPositions]
  );

  const startLassoIfEligible = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (toolMode !== "select" || selectionMode !== "lasso" || spacePressed) {
        return;
      }
      if (e.pointerType !== "touch" && e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          ".react-flow__node, .react-flow__handle, .react-flow__edge, button, input, textarea, select, [data-testid='mss-zoom-widget'], [data-testid='mss-toc'], [data-testid='mss-game-functions'], [data-testid='mss-selection-actions']"
        )
      ) {
        return;
      }
      const host = canvasHostRef.current;
      if (!host) return;
      e.preventDefault();
      const rect = host.getBoundingClientRect();
      lassoActiveRef.current = true;
      lassoAdditiveRef.current = e.shiftKey;
      const startPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      lassoPointsRef.current = [startPt];
      setLassoPoints([startPt]);
    },
    [toolMode, selectionMode, spacePressed]
  );

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!lassoActiveRef.current) return;
      const host = canvasHostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      lassoPointsRef.current = [...lassoPointsRef.current, pt];
      setLassoPoints(lassoPointsRef.current);
    };
    const onPointerUp = () => {
      if (!lassoActiveRef.current) return;
      lassoActiveRef.current = false;
      const currentPoints = lassoPointsRef.current;
      lassoPointsRef.current = [];
      setLassoPoints([]);

      const host = canvasHostRef.current;
      if (host && currentPoints.length >= 3) {
        const rect = host.getBoundingClientRect();
        const flowPolygon = currentPoints.map((pt) =>
          screenToFlowPosition({ x: pt.x + rect.left, y: pt.y + rect.top })
        );
        const matched = findNodesInLasso(nodes, flowPolygon);
        if (matched.length > 0) {
          justFinishedLassoRef.current = true;
          window.setTimeout(() => {
            justFinishedLassoRef.current = false;
          }, 120);
          setSelectedNodeIds((prev) =>
            lassoAdditiveRef.current
              ? Array.from(new Set([...prev, ...matched]))
              : matched
          );
        } else if (!lassoAdditiveRef.current) {
          setSelectedNodeIds([]);
        }
      }
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [nodes, screenToFlowPosition]);

  const handleAddSticky = useCallback(() => {
    const pos = screenToFlowPosition({ x: 400, y: 260 });
    const node: Node<StudioNodeData> = {
      id: `sticky_note_${Date.now().toString(36)}`,
      type: "sticky_note",
      position: pos,
      draggable: true,
      data: { label: "" },
    };
    // Sidecar id keeps the canvas prefix stripped: "note_<base36>".
    const next = [...stickyNotesRef.current, node];
    setStickyNotes(next);
    commitStickyNotes(next);
  }, [screenToFlowPosition, commitStickyNotes]);

  const handleZoomIn = useCallback(() => {
    void zoomTo(clampZoom(getZoom() * ZOOM_STEP), { duration: 160 });
  }, [zoomTo, getZoom]);

  const handleZoomOut = useCallback(() => {
    void zoomTo(clampZoom(getZoom() / ZOOM_STEP), { duration: 160 });
  }, [zoomTo, getZoom]);

  const handleFit = useCallback(() => {
    frameGraph(320);
  }, [frameGraph]);

  const isPanning = toolMode === "pan" || spacePressed;

  /**
   * Every on-screen beat card casts two magnetic insertion slots (before =
   * top edge, after = bottom edge) that the pill drag can snap to from the
   * surrounding gap. Sticky notes are narrative scribbles, not beats.
   */
  const collectSlotCandidates = (host: HTMLElement): SlotCandidate[] => {
    const out: SlotCandidate[] = [];
    for (const el of host.querySelectorAll<HTMLElement>(".react-flow__node")) {
      const id = el.getAttribute("data-id") ?? "";
      if (!id || id.startsWith("sticky_note_")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      out.push(
        { nodeId: id, position: "before", slotY: r.top, left: r.left, right: r.right },
        { nodeId: id, position: "after", slotY: r.bottom, left: r.left, right: r.right }
      );
    }
    return out;
  };

  const nodeElById = (host: HTMLElement, nodeId: string): HTMLElement | null =>
    host.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`
    );

  /** Paints the hairline + pill for a resolved slot in host-local coords. */
  const hintSlot = (host: HTMLElement, nodeId: string, slotY: number, position: "before" | "after") => {
    const el = nodeElById(host, nodeId);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    setDropHint({
      nodeId,
      position,
      top: slotY - hostRect.top,
      left: r.left - hostRect.left,
      width: r.width,
    });
  };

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
   * block under the cursor: top edge inserts before, bottom edge after. When the
   * cursor is in the GAP beside/between cards, the drop magnet snaps the hint to
   * the single nearest slot instead of refusing the drop outright.
   */
  const handleCanvasDragOver = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes("application/mss-function")) return;
    const host = canvasHostRef.current;
    if (!host) return;
    const nodeEl = resolveNodeUnder(e.clientX, e.clientY);
    if (!nodeEl) {
      // A wire under the cursor belongs to TransitionEdge's own (drag-widened)
      // hit path; it stops propagation while pill drags are active.
      for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
        if (el.classList?.contains("react-flow__edge")) return;
      }
      const slot = pickNearestSlot(
        collectSlotCandidates(host),
        e.clientX,
        e.clientY,
        dropHintRef.current
      );
      if (!slot) {
        if (dropHint) setDropHint(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      hintSlot(host, slot.nodeId, slot.slotY, slot.position);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const nodeRect = nodeEl.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const lowerHalf = e.clientY > nodeRect.top + nodeRect.height / 2;
    setDropHint({
      nodeId: nodeEl.getAttribute("data-id") ?? "",
      position: lowerHalf ? "after" : "before",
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
    let nodeEl = resolveNodeUnder(e.clientX, e.clientY);
    let lowerHalf = nodeEl
      ? e.clientY > nodeEl.getBoundingClientRect().top + nodeEl.getBoundingClientRect().height / 2
      : null;
    if (!nodeEl) {
      // Dropped in a gap: honour the magnet's nearest slot (with the same
      // hysteresis the hint used), so "roughly between two lines" inserts.
      const slot = pickNearestSlot(
        collectSlotCandidates(host),
        e.clientX,
        e.clientY,
        dropHintRef.current
      );
      if (!slot) {
        setDropHint(null);
        return;
      }
      nodeEl = nodeElById(host, slot.nodeId);
      if (!nodeEl) {
        setDropHint(null);
        return;
      }
      lowerHalf = slot.position === "after";
    }
    setDropHint(null);
    // A wire under the cursor is owned by the edge's own drop handler.
    e.preventDefault();
    e.stopPropagation();
    const nodeId = nodeEl.getAttribute("data-id") ?? "";
    const hostRect = host.getBoundingClientRect();
    // On a grouped dialogue card the "block end" is its LAST stacked row, so
    // the splice joins the conversation instead of splitting it after line 1.
    const stackLast =
      nodeEl.querySelector("[data-dialogue-stack-last]")?.getAttribute(
        "data-dialogue-stack-last"
      ) ?? "";
    const anchorId =
      lowerHalf && stackLast.length > 0 && stackLast !== nodeId
        ? stackLast
        : nodeId;
    setPendingDrop({
      fn,
      nodeId: anchorId,
      x: e.clientX - hostRect.left,
      y: e.clientY - hostRect.top,
      mode: "insert",
      position: lowerHalf ? "after" : "before",
    });
  };

  return (
    <WhiteboardActionsProvider value={actionsValue}>
      <div
        ref={canvasHostRef}
        onPointerDownCapture={startLassoIfEligible}
        onDragOver={handleCanvasDragOver}
        onDragLeave={(e) => {
          // Leaving a CHILD (row, divider, handle) is not leaving the canvas;
          // clearing per-move would strobe the insertion hint.
          if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
            setDropHint(null);
          }
        }}
        onDrop={handleCanvasDrop}
        className={`relative h-full w-full flex-1 ${
          isPanning
            ? isTouchMode && !spacePressed
              ? "mss-canvas-touch-pan"
              : "mss-canvas-pan"
            : "mss-canvas-select"
        }`}
        style={{ background: "var(--mss-canvas-bg)" }}
      >
      <LassoSelectionOverlay points={lassoPoints} />
      {/* Tap-to-Insert banner for touchscreens & quick insertion */}
      <AnimatePresence>
        {armedFunction && (
          <m.div
            key="tap-insert-banner"
            data-testid="mss-tap-insert-banner"
            initial={{ y: -20, x: "-50%", opacity: 0 }}
            animate={{ y: 0, x: "-50%", opacity: 1 }}
            exit={{ y: -20, x: "-50%", opacity: 0 }}
            transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
            className="mss-frosted mss-pill absolute left-1/2 top-3 z-50 flex max-w-[calc(100%-2rem)] items-center gap-2 border px-3 py-1.5 text-xs font-semibold shadow-lg"
            style={{
              borderColor: "var(--mss-cta)",
              background: "var(--mss-card-bg)",
              color: "var(--mss-ink)",
            }}
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
              style={{
                background: "var(--mss-cta)",
                color: "var(--mss-cta-ink)",
              }}
            >
              +
            </span>
            <span className="truncate">
              Tap a connector <strong>+</strong> to insert{" "}
              <code className="font-mono">ƒ {armedFunction.name}</code>
            </span>
            <button
              type="button"
              data-testid="mss-tap-insert-cancel"
              onClick={() => setArmedFunction(null)}
              className="mss-pill shrink-0 border px-2 py-0.5 text-[11px] font-semibold"
              style={{ borderColor: "var(--mss-border)" }}
            >
              Cancel
            </button>
          </m.div>
        )}
      </AnimatePresence>
      {/*
        Shared arrowhead for every TransitionEdge (BaseEdge markerEnd).
        `context-stroke` makes each arrow adopt its wire's live colour —
        idle, hovered, selected, bleeding or drop-lit — with no per-state
        marker duplicates; userSpaceOnUse keeps the size steady when the
        stroke widens on hover.
      */}
      <svg aria-hidden width="0" height="0" style={{ position: "absolute" }}>
        <defs>
          <marker
            id="mss-edge-arrow"
            viewBox="0 0 12 12"
            refX="10.5"
            refY="6"
            markerWidth="8"
            markerHeight="8"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
          >
            <path d="M 1.5,1.5 L 10.5,6 L 1.5,10.5 Z" fill="context-stroke" />
          </marker>
        </defs>
      </svg>
      {dropHint && (
        <div
          aria-hidden
          data-testid="mss-drop-indicator"
          data-slot={dropHint.position}
          className="pointer-events-none absolute z-30 transition-all duration-150 ease-out"
          style={{
            top: dropHint.top,
            left: dropHint.left,
            width: dropHint.width,
          }}
        >
          {/* Razor-sharp insertion line (the generous band is invisible). */}
          <div
            className="mss-drop-indicator h-0.5 w-full rounded-full"
            style={{
              background: "var(--mss-cta)",
              boxShadow: "0 0 12px 2px var(--mss-cta)",
            }}
          />
          {/* Magnetic snap badge: the slot label, centered on the hairline. */}
          <span
            className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2 py-[3px] text-[9px] font-bold uppercase tracking-wide shadow-md"
            style={{ background: "var(--mss-cta)", color: "#F0FDFA" }}
          >
            ƒ insert here
          </span>
        </div>
      )}

      <AnimatePresence>
        {pendingDrop && (
          <FunctionParamConfigurator
            key="function-param-configurator"
            fn={pendingDrop.fn}
            initialArgs={pendingDrop.args}
            position={{
              left: Math.max(
                8,
                Math.min(
                  pendingDrop.x,
                  Math.max(8, (canvasHostRef.current?.clientWidth ?? 760) - 336)
                )
              ),
              top: Math.max(
                8,
                Math.min(
                  pendingDrop.y,
                  Math.max(8, (canvasHostRef.current?.clientHeight ?? 560) - 320)
                )
              ),
            }}
            onCancel={() => setPendingDrop(null)}
            onConfirm={(callExpression) => {
              if (pendingDrop.mode === "replace") {
                beatActions.replaceFunction(pendingDrop.nodeId, callExpression);
              } else {
                reflowBeatActions.spliceFunction(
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
      </AnimatePresence>

      {/*
        Left rail: the GAME FUNCTIONS tray on top and the scrollable table of
        contents directly beneath it, sharing one glass card width so the writer
        always has navigation in the same place. On narrow canvases it collapses
        to a chip so it never sits on top of the dialogue cards.
      */}
      <AnimatePresence initial={false} mode="wait">
        {zenMode || isMobile ? null : railNarrow && !railForced ? (
          <m.button
            key="rail-collapsed"
            type="button"
            data-testid="mss-rail-toggle"
            aria-label="Show tools and contents"
            onClick={() => setRailForced(true)}
            variants={PANEL_LEFT_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={DRAWER_TRANSITION}
            whileHover={HOVER_LIFT}
            whileTap={TAP_DETENT}
            className="mss-pill absolute left-4 top-4 z-20 px-2.5 py-1 text-xs font-medium"
          >
            ☰ Tools & Contents
          </m.button>
        ) : (
          <m.div
            key="rail-expanded"
            variants={PANEL_LEFT_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={DRAWER_TRANSITION}
            className={`pointer-events-none absolute left-4 top-4 flex w-[300px] max-w-[calc(100vw-3rem)] flex-col gap-2 [&>*]:pointer-events-auto ${
              railNarrow ? "z-50" : "z-20"
            }`}
          >
            {railNarrow && (
              <m.button
                type="button"
                data-testid="mss-rail-close"
                aria-label="Hide tools and contents"
                onClick={() => setRailForced(false)}
                whileTap={TAP_DETENT}
                transition={SPRING_TACTILE}
                className="mss-pill self-start px-2 py-0.5 text-[11px]"
              >
                ✕ Hide panels
              </m.button>
            )}
            <GameFunctionsDock
              inline
              functions={reflectedFunctions}
              stateSingletons={stateSingletons}
              armedFunction={armedFunction}
              onTapFunction={handleTapFunction}
              onDragStartFunction={() => {
                setArmedFunction(null);
              }}
            />
            <TableOfContentsPanel
              sections={tocSections}
              activeNodeId={activeNodeId}
              isSectionExpanded={(sectionUid) => !collapsedSections.has(sectionUid)}
              onSelect={handleTocSelect}
            />
          </m.div>
        )}
      </AnimatePresence>

      {isMobile && activeOverlay === "functions" && (
        <BottomSheet
          ariaLabel="Game Functions"
          testId="mss-functions-sheet"
          dockBetweenChrome
          onClose={() => closeOverlay("functions")}
        >
          <div className="p-3">
            <GameFunctionsDock
              inline
              functions={reflectedFunctions}
              stateSingletons={stateSingletons}
              armedFunction={armedFunction}
              onTapFunction={(fn) => {
                handleTapFunction(fn);
                closeOverlay("functions");
              }}
              onDragStartFunction={() => {
                setArmedFunction(null);
              }}
            />
          </div>
        </BottomSheet>
      )}

      {isMobile && activeOverlay === "contents" && (
        <BottomSheet
          ariaLabel="Table of Contents"
          testId="mss-contents-sheet"
          dockBetweenChrome
          onClose={() => closeOverlay("contents")}
        >
          <div className="p-3">
            <TableOfContentsPanel
              sections={tocSections}
              activeNodeId={activeNodeId}
              isSectionExpanded={(sectionUid) => !collapsedSections.has(sectionUid)}
              onSelect={(target) => {
                handleTocSelect(target);
                closeOverlay("contents");
              }}
            />
          </div>
        </BottomSheet>
      )}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={studioNodeTypes}
        edgeTypes={studioEdgeTypes}
        onNodesChange={handleNodesChange}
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
        onNodeDragStop={(_event, node) => {
          if (isStagedNodeId(node.id)) {
            // Audit item 54: sub-pixel drag positions serialize into jittering
            // diffs and unstable keys; snap the committed position to integers.
            onMoveStagedNode?.(node.id, {
              x: Math.round(node.position.x),
              y: Math.round(node.position.y),
            });
          }
        }}
        onMoveStart={() => setGestureActive(true)}
        onMoveEnd={() => {
          setGestureActive(false);
          if (fileId) {
            pageViewportCache.setViewport(`script:${fileId}`, getViewport());
          }
          // Keeps the outline honest when the writer pans or picks a card.
          syncActiveFromCamera();
        }}
        panOnDrag={isPanning ? true : [1, 2]}
        panOnScroll={!isPanning}
        // Audit item 16: a plain wheel must never hijack node-internal
        // scrolling for canvas zoom; zoom is ctrl/cmd+wheel (handler below)
        // and pinch only.
        zoomOnScroll={false}
        zoomOnPinch
        panActivationKeyCode="Space"
        selectionOnDrag={toolMode === "select" && selectionMode === "box" && !spacePressed}
        // Wires are AST-derived, so React Flow gets no delete key of its own:
        // Backspace/Delete on a selected wire is handled by the guarded
        // capture listener (never while typing in inline editors), and beat
        // cards themselves can only be removed through the CST mutations.
        deleteKeyCode={null}
        onNodeClick={(event, node) => {
          // A socket press is the grab gesture — keep the wire origin selected
          // instead of juggling node focus under the cursor.
          if ((event.target as HTMLElement).closest(".react-flow__handle")) {
            return;
          }
          setActiveNodeId(node.id);
        }}
        onConnectStart={(_event, params) => {
          const origin = {
            nodeId: params.nodeId ?? "",
            handleId: params.handleId ? String(params.handleId) : null,
            handleType: params.handleType ?? null,
          };
          connectingOriginRef.current = origin;
          setConnectingFrom({
            nodeId: origin.nodeId,
            handleId: origin.handleId,
            handleType: origin.handleType,
          });
        }}
        onConnectEnd={handleConnectEnd}
        onConnect={handleSocketConnect}
        edgesReconnectable
        onReconnect={handleSocketReconnect}
        onReconnectStart={(_event, edge) => {
          connectingOriginRef.current = null;
          setConnectingFrom({
            nodeId: edge.source,
            handleId: edge.sourceHandle ?? null,
            handleType: "source",
          });
        }}
        onReconnectEnd={handleReconnectEnd}
        isValidConnection={isSocketValid}
        onEdgeClick={(_event, edge) =>
          setSelectedWireId((prev) => (prev === edge.id ? null : edge.id))
        }
        onPaneClick={() => {
          setSelectedWireId(null);
          if (!justFinishedLassoRef.current) {
            setSelectedNodeIds([]);
          }
        }}
        minZoom={ZOOM_MIN}
        maxZoom={ZOOM_MAX}
        defaultEdgeOptions={{ type: "transition" }}
        // Select `V` mode: cards are free-draggable. Pan `H` mode (or held
        // space) turns desktop left-drag into camera movement, while touch
        // Pan/Edit mode lets 1-finger empty-canvas drag pan AND 1-finger card
        // drag reposition nodes cleanly.
        nodesDraggable={isTouchMode && !spacePressed ? true : !isPanning}
        nodesConnectable
        edgesFocusable
        connectionRadius={isTouchMode ? 52 : 28}
        connectionLineType={ConnectionLineType.Bezier}
        connectionLineStyle={{ stroke: "var(--mss-cta)", strokeWidth: 2, strokeDasharray: "6 4" }}
        elementsSelectable
        proOptions={{ hideAttribution: true }}
      >
        {/*
          The dot grid hides below 45% zoom (dots smear into noise and cost
          fill-rate at that density). This leaf owns the zoom subscription so
          crossing the threshold never re-renders the canvas brain.
        */}
        <DotGrid />
        <MiniMap
          pannable
          zoomable
          position="bottom-right"
          className="hidden md:block !bottom-20 !right-4"
          style={{
            background: "var(--mss-surface-elevated)",
            border: "1px solid var(--mss-border)",
            borderRadius: 12,
            transition: `opacity 200ms cubic-bezier(${EASE_OUT_EXPO.join(",")}), transform 200ms cubic-bezier(${EASE_OUT_EXPO.join(",")})`,
            // Zen: glide down-right and stop swallowing pointer events so the
            // freed corner belongs entirely to the canvas.
            ...(zenMode
              ? {
                  opacity: 0,
                  transform: "translate(16px, 20px) scale(0.94)",
                  pointerEvents: "none",
                }
              : null),
          }}
        />
      </ReactFlow>

      <AnimatePresence initial={false}>
        {!zenMode && !isMobile && (
          <CanvasZoomControls
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onFitView={handleFit}
            onResetZoom={() =>
              void zoomTo(1, { duration: prefersReducedMotion() ? 0 : 200 })
            }
          />
        )}
      </AnimatePresence>

      {/* Floating Bottom Canvas Dock */}
      <AnimatePresence initial={false}>
        {!zenMode && (
          <m.div
            key="canvas-dock"
            data-testid="mss-canvas-dock"
            initial={{ y: 36, x: "-50%", opacity: 0 }}
            animate={{ y: 0, x: "-50%", opacity: 1 }}
            exit={{ y: 36, x: "-50%", opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className={
              isMobile
                ? "mss-frosted mss-pill absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-1rem)] items-center gap-1 overflow-visible border px-1.5 py-1 shadow-lg whitespace-nowrap"
                : "mss-frosted mss-pill absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100%-2rem)] items-center gap-1.5 overflow-x-auto border px-3 py-1.5 shadow-lg whitespace-nowrap"
            }
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            {isMobile ? (
              <>
                <m.button
                  type="button"
                  aria-label="Pan tool"
                  data-testid="mss-tool-pan"
                  onClick={() => {
                    setToolMode("pan");
                    setDockMoreOpen(false);
                  }}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill inline-flex shrink-0 items-center px-2 py-1 text-[11px] font-medium"
                  style={
                    toolMode === "pan"
                      ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                      : undefined
                  }
                >
                  Pan / Edit
                </m.button>
                <m.button
                  type="button"
                  aria-label="Select tool"
                  data-testid="mss-tool-select"
                  title="Click or press V again to cycle Box / Lasso"
                  onClick={() => {
                    handleSelectToolClick();
                    setDockMoreOpen(false);
                  }}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px] font-medium"
                  style={
                    toolMode === "select"
                      ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                      : undefined
                  }
                >
                  {selectionMode === "box" ? (
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeDasharray="3 2"
                      aria-hidden="true"
                    >
                      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
                    </svg>
                  ) : (
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      aria-hidden="true"
                    >
                      <path d="M8 2.5C4.5 2.5 2 4.7 2 7.5c0 2.5 2.1 4.5 5 4.5 1.8 0 3.2-.7 4.2-1.8 1.5-1.6 1.5-4.3-.3-6C9.9 3.1 8.9 2.5 8 2.5Z" />
                      <circle cx="9.5" cy="12.5" r="1.4" />
                    </svg>
                  )}
                  <span>Select</span>
                </m.button>
                <m.button
                  type="button"
                  aria-label="Fit dialogue tree to view"
                  onClick={() => {
                    handleFit();
                    setDockMoreOpen(false);
                  }}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill inline-flex shrink-0 items-center px-2 py-1 text-[11px] font-medium"
                >
                  ⤢ Fit
                </m.button>
                <m.button
                  type="button"
                  aria-label="Rearranger: auto-arrange graph with Sugiyama layered layout"
                  title="Rearranger — Auto-arrange graph (Sugiyama + Port Constraints)"
                  data-testid="mss-rearranger"
                  disabled={rearranging}
                  onClick={() => {
                    setDockMoreOpen(false);
                    void handleRearrange();
                  }}
                  whileTap={rearranging ? undefined : TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill inline-flex shrink-0 items-center px-2 py-1 text-[11px] font-medium"
                  style={rearranging ? { opacity: 0.55, cursor: "progress" } : undefined}
                >
                  {rearranging ? "✦ …" : "✦ Arrange"}
                </m.button>
                <div className="relative shrink-0">
                  <m.button
                    type="button"
                    data-testid="mss-canvas-dock-more"
                    aria-label="More canvas tools"
                    aria-expanded={dockMoreOpen}
                    onClick={() => setDockMoreOpen((v) => !v)}
                    whileTap={TAP_DETENT}
                    transition={SPRING_TACTILE}
                    className="mss-pill inline-flex min-w-[30px] items-center justify-center px-2 py-1 text-xs font-semibold"
                    style={
                      dockMoreOpen
                        ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                        : undefined
                    }
                  >
                    ⋯
                  </m.button>
                  {dockMoreOpen && (
                    <div
                      data-testid="mss-canvas-dock-more-menu"
                      className="mss-frosted absolute bottom-full right-0 mb-2 flex w-44 flex-col gap-1 rounded-xl border p-1.5 shadow-xl"
                      style={{
                        borderColor: "var(--mss-border)",
                        background: "var(--mss-card-bg)",
                        color: "var(--mss-ink)",
                      }}
                    >
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectionMode("box");
                            setToolMode("select");
                            setDockMoreOpen(false);
                          }}
                          className="mss-pill flex-1 px-2 py-1.5 text-[11px] font-semibold"
                          style={
                            toolMode === "select" && selectionMode === "box"
                              ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                              : { color: "var(--mss-ink-muted)" }
                          }
                        >
                          Box
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectionMode("lasso");
                            setToolMode("select");
                            setDockMoreOpen(false);
                          }}
                          className="mss-pill flex-1 px-2 py-1.5 text-[11px] font-semibold"
                          style={
                            toolMode === "select" && selectionMode === "lasso"
                              ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                              : { color: "var(--mss-ink-muted)" }
                          }
                        >
                          Lasso
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCollapsedSections(new Set());
                          setDockMoreOpen(false);
                        }}
                        className="rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:opacity-85"
                      >
                        ⤵ Expand All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleAddSticky();
                          setDockMoreOpen(false);
                        }}
                        className="rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:opacity-85"
                      >
                        📝 Sticky Note
                      </button>
                      <button
                        type="button"
                        data-testid="mss-zen-toggle"
                        onClick={() => {
                          setDockMoreOpen(false);
                          setZenMode(true);
                        }}
                        className="rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:opacity-85"
                      >
                        ◎ Focus Mode
                      </button>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <m.button
                  type="button"
                  aria-label="Select tool"
                  data-testid="mss-tool-select"
                  title="Click or press V again to cycle Box / Lasso"
                  onClick={handleSelectToolClick}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
                  style={
                    toolMode === "select"
                      ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                      : undefined
                  }
                >
                  {selectionMode === "box" ? (
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeDasharray="3 2"
                      aria-hidden="true"
                    >
                      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
                    </svg>
                  ) : (
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      aria-hidden="true"
                    >
                      <path d="M8 2.5C4.5 2.5 2 4.7 2 7.5c0 2.5 2.1 4.5 5 4.5 1.8 0 3.2-.7 4.2-1.8 1.5-1.6 1.5-4.3-.3-6C9.9 3.1 8.9 2.5 8 2.5Z" />
                      <circle cx="9.5" cy="12.5" r="1.4" />
                    </svg>
                  )}
                  <span>
                    {isTouchMode
                      ? selectionMode === "box"
                        ? "Select · Box"
                        : "Select · Lasso"
                      : selectionMode === "box"
                        ? "Select · Box (V)"
                        : "Select · Lasso (V)"}
                  </span>
                  <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                    <span
                      className={`h-1.5 w-1.5 rounded-full transition-opacity ${
                        selectionMode === "box" ? "bg-current opacity-100" : "bg-current opacity-35"
                      }`}
                    />
                    <span
                      className={`h-1.5 w-1.5 rounded-full transition-opacity ${
                        selectionMode === "lasso" ? "bg-current opacity-100" : "bg-current opacity-35"
                      }`}
                    />
                  </span>
                </m.button>
                <m.button
                  type="button"
                  aria-label="Pan tool"
                  data-testid="mss-tool-pan"
                  onClick={() => setToolMode("pan")}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-2.5 py-1 text-xs font-medium"
                  style={
                    toolMode === "pan"
                      ? { background: "var(--mss-cta)", color: "var(--mss-cta-ink)" }
                      : undefined
                  }
                >
                  {isTouchMode ? "Pan / Edit" : "Pan (H)"}
                </m.button>
                <m.button
                  type="button"
                  aria-label="Fit dialogue tree to view"
                  onClick={handleFit}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-2.5 py-1 text-xs font-medium"
                >
                  ⤢ Fit View
                </m.button>
                <m.button
                  type="button"
                  aria-label="Rearranger: auto-arrange graph with Sugiyama layered layout"
                  title="Rearranger — Auto-arrange graph (Sugiyama + Port Constraints)"
                  data-testid="mss-rearranger"
                  disabled={rearranging}
                  onClick={() => void handleRearrange()}
                  whileHover={rearranging ? undefined : HOVER_LIFT}
                  whileTap={rearranging ? undefined : TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-2.5 py-1 text-xs font-medium"
                  style={rearranging ? { opacity: 0.55, cursor: "progress" } : undefined}
                >
                  {rearranging ? "✦ Rearranging…" : "✦ Rearranger"}
                </m.button>
                <m.button
                  type="button"
                  aria-label="Expand all sections"
                  onClick={() => setCollapsedSections(new Set())}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-2.5 py-1 text-xs font-medium"
                >
                  ⤵ Expand All
                </m.button>
                <m.button
                  type="button"
                  aria-label="Add sticky note"
                  onClick={handleAddSticky}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-2.5 py-1 text-xs font-medium"
                >
                  📝 Sticky Note
                </m.button>
                <m.button
                  type="button"
                  onClick={onTestStoryLogic}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-3 py-1 text-xs font-semibold"
                  style={{
                    background: "var(--mss-pill-pos-bg)",
                    color: "var(--mss-pill-pos-ink)",
                  }}
                >
                  ▶ Test Story Logic
                </m.button>
                <m.button
                  type="button"
                  aria-label="Focus mode: hide canvas UI"
                  title="Focus Mode — Hide canvas UI (Ctrl+\)"
                  data-testid="mss-zen-toggle"
                  onClick={() => setZenMode(true)}
                  whileHover={HOVER_LIFT}
                  whileTap={TAP_DETENT}
                  transition={SPRING_TACTILE}
                  className="mss-pill px-2.5 py-1 text-xs font-medium"
                >
                  ◎ Focus
                </m.button>
              </>
            )}
          </m.div>
        )}
      </AnimatePresence>

      {/*
        #13 Zen return pill: the chrome is gone, so this low-profile glass pill
        is the summon handle. Same `mss-zen-toggle` testid, bottom-left safe
        corner, fades up to full opacity on hover.
      */}
      <AnimatePresence initial={false}>
        {zenMode && (
          <m.button
            key="zen-pill"
            type="button"
            aria-label="Show tools and canvas UI"
            title="Show Tools (Ctrl+\)"
            data-testid="mss-zen-toggle"
            onClick={() => setZenMode(false)}
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 0.65 }}
            exit={{ y: 24, opacity: 0 }}
            transition={SPRING_TACTILE}
            whileHover={{ scale: 1.04, opacity: 1 }}
            whileTap={TAP_DETENT}
            className="mss-frosted mss-pill absolute bottom-4 left-4 z-30 flex items-center gap-1.5 border px-3 py-1 text-xs font-semibold shadow-md"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            ◎ Show Tools
            <kbd className="rounded border px-1 text-[9px] opacity-80">Ctrl+\</kbd>
          </m.button>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {!zenMode && stagedNodes.length > 0 && (
          <m.div
            key="staged-counter"
            data-testid="mss-staged-counter"
            initial={{ y: -10, x: 16, scale: 0.94, opacity: 0 }}
            animate={{ y: 0, x: 0, scale: 1, opacity: 1 }}
            exit={{ y: 20, x: 16, scale: 0.94, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            className="mss-frosted mss-pill absolute right-4 top-4 z-30 flex items-center gap-2 border border-amber-500/70 bg-amber-50/90 px-3 py-1 text-xs font-semibold text-amber-900 shadow-md dark:bg-amber-950/90 dark:text-amber-200"
          >
          <span>{stagedNodes.length} staged · not in .dialogue</span>
          {onClearStagedNodes && (
            <button
              type="button"
              onClick={onClearStagedNodes}
              className="mss-pill border border-amber-500/60 px-2 py-0.5 text-[10px] font-bold hover:opacity-80"
            >
              Clear Staged
            </button>
          )}
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {!zenMode && selectedNodeIds.length >= 1 && (() => {
        const selectedItems = nodes.filter((n) => selectedIdSet.has(n.id));
        if (selectedItems.length === 0) return null;
        const onlyProtectedStart =
          Boolean(activeFile) &&
          selectedItems.every(
            (n) => !isStagedNodeId(n.id) && isProtectedStartBeat(activeFile!, n.id)
          );
        const hasDetachableCst = selectedItems.some(
          (n) =>
            !isStagedNodeId(n.id) &&
            !n.id.startsWith("sticky_") &&
            (!activeFile || !isProtectedStartBeat(activeFile, n.id))
        );
        const protectedTooltip =
          "~ start is the script entry point and cannot be deleted or detached";

        return (
          <m.div
            key="selection-actions"
            data-testid="mss-selection-actions"
            initial={{ y: 36, x: "-50%", opacity: 0 }}
            animate={{ y: 0, x: "-50%", opacity: 1 }}
            exit={{ y: 36, x: "-50%", opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
            className="mss-frosted mss-pill absolute bottom-16 left-1/2 z-40 flex items-center gap-1.5 border px-3 py-1.5 text-xs shadow-lg"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink)",
            }}
          >
            <span className="px-1 font-semibold opacity-80">
              {selectedItems.length} selected
            </span>
            <button
              type="button"
              data-testid="mss-selection-duplicate"
              onClick={() => {
                const spawned =
                  onBatchDuplicate?.(
                    selectedItems.map((n) => ({ id: n.id, position: n.position }))
                  ) ?? [];
                if (spawned.length > 0) {
                  setSelectedNodeIds(spawned);
                }
              }}
              className="mss-pill border px-2.5 py-0.5 font-medium transition-transform duration-150 active:scale-95"
              style={{ borderColor: "var(--mss-border)" }}
            >
              Duplicate
            </button>
            <button
              type="button"
              data-testid="mss-selection-detach"
              disabled={onlyProtectedStart || !hasDetachableCst}
              title={onlyProtectedStart ? protectedTooltip : "Detach selected into staged workbench"}
              onClick={() => {
                onBatchDetach?.(
                  selectedItems.map((n) => ({ id: n.id, position: n.position }))
                );
                setSelectedNodeIds([]);
              }}
              className="mss-pill border px-2.5 py-0.5 font-medium transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              style={{ borderColor: "var(--mss-border)" }}
            >
              Detach
            </button>
            <button
              type="button"
              data-testid="mss-selection-delete"
              disabled={onlyProtectedStart}
              title={onlyProtectedStart ? protectedTooltip : "Delete selected nodes safely"}
              onClick={() => {
                onBatchDelete?.(selectedItems.map((n) => n.id));
                setSelectedNodeIds([]);
              }}
              className="mss-pill border px-2.5 py-0.5 font-semibold transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                borderColor: "var(--mss-border)",
                color: "var(--mss-danger, #E11D48)",
              }}
            >
              Delete
            </button>
          </m.div>
        );
      })()}
      </AnimatePresence>

      {quickCreateSource && (
        <NodeQuickCreateMenu
          source={quickCreateSource}
          onSelect={handleQuickCreateSelect}
          onCancel={() => setQuickCreateSource(null)}
        />
      )}
    </div>
    </WhiteboardActionsProvider>
  );
}

export function WhiteboardCanvas(props: WhiteboardCanvasProps) {
  return (
    <ReactFlowProvider>
      <WhiteboardCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
