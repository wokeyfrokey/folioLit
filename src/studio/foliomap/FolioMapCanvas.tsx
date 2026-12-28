/**
 * The v3.0.0 Narrative Architecture canvas.
 *
 * A macro-level planning view over ONE `.foliomap` document: freeform notes
 * plus portal cards that reference `.dialogue` files/folders by PATH ONLY.
 * The document is the single source of truth; React Flow holds the transient
 * visual state (selection, mid-drag positions) and every committed edit is
 * handed back through `onChange`, which routes into the same project state
 * the Changes popover and push plan already watch.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  findMissingFolioMapRefs,
  nextFolioMapId,
  type FolioMapDocument,
} from "@core/foliomap";
import { MapNoteNode } from "./MapNoteNode";
import {
  DialogueFilePortalNode,
  DialogueFolderPortalNode,
} from "./DialoguePortalNodes";
import { FolioMapActionsProvider } from "./MapActionsContext";

/** Module scope: React Flow must never see a fresh nodeTypes object. */
const mapNodeTypes = {
  note: MapNoteNode,
  dialogueFile: DialogueFilePortalNode,
  dialogueFolder: DialogueFolderPortalNode,
} as const satisfies NodeTypes;

/** Dot-grid pitch: shared by Background, snapToGrid and drop rounding. */
const GRID = 16;
/** Portal cards render at a fixed width; notes have no drop path. */
const PORTAL_SIZE = { w: 240, h: 44 } as const;
/** A node whose anchor sits this close to the drop target counts as buried. */
const COLLIDE_RADIUS = 40;
const COLLIDE_STEP = 28;

const snap = (v: number) => Math.round(v / GRID) * GRID;

function docToNodes(
  doc: FolioMapDocument,
  missing: ReadonlySet<string>
): Node[] {
  return doc.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: { x: n.position.x, y: n.position.y },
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

function docToEdges(doc: FolioMapDocument): Edge[] {
  return doc.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label,
    animated: false,
    style: { stroke: "var(--mss-ink-muted)", strokeWidth: 1.5 },
    labelStyle: { fill: "var(--mss-ink)", fontSize: 11 },
  }));
}

export interface FolioMapCanvasProps {
  mapPath: string;
  doc: FolioMapDocument;
  knownFiles: ReadonlySet<string>;
  knownFolders: ReadonlySet<string>;
  onChange: (next: FolioMapDocument) => void;
  onOpenScript: (repoPath: string) => void;
  onFocusFolder: (repoPath: string) => void;
}

/** `useReactFlow` (screen→flow coordinate conversion in `onDrop`) needs a
 * provider ancestor, so the canvas is split into a thin wrapper + inner. */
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
}: FolioMapCanvasProps) {
  const { screenToFlowPosition } = useReactFlow();
  const missingIds = useMemo(
    () =>
      new Set(findMissingFolioMapRefs(doc, knownFiles, knownFolders)),
    [doc, knownFiles, knownFolders]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(
    docToNodes(doc, missingIds)
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(docToEdges(doc));

  // Re-sync transient RF state whenever the committed document changes
  // (edits from any path: toolbar, nodes, sidebar map switching).
  useEffect(() => {
    setNodes(docToNodes(doc, missingIds));
    setEdges(docToEdges(doc));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const commit = useCallback(
    (mutate: (d: FolioMapDocument) => FolioMapDocument) => {
      onChange(mutate(doc));
    },
    [doc, onChange]
  );

  const onNoteText = useCallback(
    (nodeId: string, text: string) => {
      commit((d) => ({
        ...d,
        nodes: d.nodes.map((n) =>
          n.id === nodeId ? { ...n, data: { text } } : n
        ),
      }));
    },
    [commit]
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      commit((d) => ({
        ...d,
        nodes: d.nodes.map((n) =>
          n.id === node.id
            ? { ...n, position: { x: Math.round(node.position.x), y: Math.round(node.position.y) } }
            : n
        ),
      }));
    },
    [commit]
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      commit((d) => {
        // Loose connection mode lets a pair be wired from either side in any
        // direction: collapse A↔B duplicates instead of stacking ghosts.
        const dup = d.edges.some(
          (e) =>
            (e.source === c.source && e.target === c.target) ||
            (e.source === c.target && e.target === c.source)
        );
        if (dup) return d;
        return {
          ...d,
          edges: [
            ...d.edges,
            {
              id: nextFolioMapId(
                d.edges.map((e) => e.id),
                "edge"
              ),
              source: c.source!,
              target: c.target!,
            },
          ],
        };
      });
    },
    [commit]
  );

  const onNodesDelete = useCallback(
    (deleted: Node[]) => {
      const ids = new Set(deleted.map((n) => n.id));
      commit((d) => ({
        ...d,
        nodes: d.nodes.filter((n) => !ids.has(n.id)),
        edges: d.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
      }));
    },
    [commit]
  );

  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      const ids = new Set(deleted.map((e) => e.id));
      commit((d) => ({ ...d, edges: d.edges.filter((e) => !ids.has(e.id)) }));
    },
    [commit]
  );

  /* Edge label editor: double-click an edge opens a tiny inline input. */
  const [labelDraft, setLabelDraft] = useState<{
    edgeId: string;
    value: string;
  } | null>(null);
  const labelRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (labelDraft) labelRef.current?.focus();
  }, [labelDraft]);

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
            position: { x: 80 + (jitter % 320), y: 80 + (jitter % 240) },
            data: { text: "" },
          },
        ],
      };
    });
  }, [commit]);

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
      // Flow coordinates (pan/zoom aware) so the card lands under the cursor,
      // centred on the drop point, then snapped onto the visible dot grid.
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
    () => ({ onNoteText, onOpenScript, onFocusFolder }),
    [onNoteText, onOpenScript, onFocusFolder]
  );

  return (
    <FolioMapActionsProvider value={actions}>
      <div
        ref={flowWrapRef}
        data-testid="mss-foliomap-canvas"
        className="relative h-full w-full"
        onDrop={onDrop}
        onDragOver={(e) => {
          // Accept drops anywhere on the viewport wrapper — but only for our
          // payload, and advertise `copy` so the OS cursor stops forbidding it.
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
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onNodesDelete={onNodesDelete}
          onEdgesDelete={onEdgesDelete}
          onMoveStart={() => setGestureActive(true)}
          onMoveEnd={() => setGestureActive(false)}
          onEdgeDoubleClick={(_, edge) =>
            setLabelDraft({
              edgeId: edge.id,
              value: typeof edge.label === "string" ? edge.label : "",
            })
          }
          connectionMode={ConnectionMode.Loose}
          connectionRadius={52}
          onlyRenderVisibleElements={nodes.length > 40}
          snapToGrid
          snapGrid={[GRID, GRID]}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
          deleteKeyCode={["Backspace", "Delete"]}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={GRID}
            size={1.1}
            color="var(--mss-grid-dot, rgba(0,0,0,0.08))"
          />
        </ReactFlow>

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

        {/* Floating toolbar: title, add-note, drop hint. */}
        <div
          className="mss-pill absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs shadow-sm"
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
            className="absolute left-1/2 top-14 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-lg border p-1.5 shadow-lg"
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
                if (e.key === "Enter") commitLabel();
                if (e.key === "Escape") setLabelDraft(null);
              }}
              className="w-44 rounded border px-2 py-1 text-xs outline-none"
              style={{ borderColor: "var(--mss-border)" }}
            />
            <button
              type="button"
              data-testid="mss-map-edge-label-save"
              onClick={commitLabel}
              className="mss-pill px-2 py-1 text-xs font-semibold"
              style={{
                background: "var(--mss-cta)",
                color: "var(--mss-cta-ink)",
              }}
            >
              Save
            </button>
          </div>
        )}
      </div>
    </FolioMapActionsProvider>
  );
}
