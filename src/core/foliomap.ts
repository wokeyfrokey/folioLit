/**
 * `.foliomap` — the narrative-architecture sidecar document.
 *
 * A foliomap is a macro-level planning canvas: sticky notes plus PORTAL
 * references (path + display name ONLY — never duplicated script prose) to
 * `.dialogue` files and folders, wired together with optional labeled edges.
 * Multiple maps per workspace are legal (one per act/chapter); a fresh repo
 * is seeded with a single root `story.foliomap`.
 *
 * Zero React imports: fully unit-testable, usable from drivers and the studio.
 * Serialization is deterministic (fixed key order, 2-space JSON, trailing
 * newline) so unchanged maps never produce Git churn — same contract as
 * `.folionote` and `characters.foliocast`.
 */

export const FOLIOMAP_EXTENSION = ".foliomap";
export const FOLIOMAP_FORMAT_VERSION = 1 as const;
/** Seed document for workspaces that enter Map view with no maps yet. */
export const DEFAULT_FOLIOMAP_PATH = `story${FOLIOMAP_EXTENSION}`;

export type FolioMapNodeType = "note" | "dialogueFile" | "dialogueFolder";

export interface FolioMapNoteData {
  text: string;
}

export interface FolioMapRefData {
  /** Display name, e.g. "intro.dialogue" or "side_quests". */
  label: string;
  /** Repo path reference, e.g. "chapter_1/intro.dialogue". */
  path: string;
}

export interface FolioMapNode {
  id: string;
  type: FolioMapNodeType;
  /** Canvas coordinates (React Flow node space). */
  position: { x: number; y: number };
  data: FolioMapNoteData | FolioMapRefData;
}

export interface FolioMapEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
}

export interface FolioMapDocument {
  version: number;
  title: string;
  nodes: FolioMapNode[];
  edges: FolioMapEdge[];
}

export function isFolioMapPath(path: string): boolean {
  return path.replace(/\\/g, "/").toLowerCase().endsWith(FOLIOMAP_EXTENSION);
}

/** Type guard for the portal-node data shape (file + folder share it). */
export function isFolioMapRefData(
  data: FolioMapNode["data"]
): data is FolioMapRefData {
  return typeof (data as FolioMapRefData).path === "string";
}

export function createEmptyFolioMap(title = "Story Map"): FolioMapDocument {
  return { version: FOLIOMAP_FORMAT_VERSION, title, nodes: [], edges: [] };
}

function numOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

const NODE_TYPES: readonly FolioMapNodeType[] = [
  "note",
  "dialogueFile",
  "dialogueFolder",
];

/**
 * Tolerant parser: missing, corrupt or foreign-shaped files degrade to an
 * empty document. Individual malformed nodes/edges are skipped while valid
 * siblings survive; edges referencing dropped/unknown nodes are pruned so
 * the view never renders dangling wires.
 */
export function parseFolioMap(
  rawJson: string | null | undefined,
  fallbackTitle = "Story Map"
): FolioMapDocument {
  const empty = createEmptyFolioMap(fallbackTitle);
  if (rawJson === null || rawJson === undefined || rawJson.trim() === "") {
    return empty;
  }
  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch {
    return empty;
  }
  if (typeof data !== "object" || data === null) return empty;
  const obj = data as Record<string, unknown>;

  const nodes: FolioMapNode[] = [];
  const seenIds = new Set<string>();
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  for (const raw of rawNodes) {
    if (typeof raw !== "object" || raw === null) continue;
    const n = raw as Record<string, unknown>;
    if (typeof n.id !== "string" || n.id === "" || seenIds.has(n.id)) continue;
    if (!NODE_TYPES.includes(n.type as FolioMapNodeType)) continue;
    const pos = (typeof n.position === "object" && n.position !== null
      ? n.position
      : {}) as Record<string, unknown>;
    const position = { x: numOr(pos.x, 0), y: numOr(pos.y, 0) };
    const type = n.type as FolioMapNodeType;
    const d = (typeof n.data === "object" && n.data !== null
      ? n.data
      : {}) as Record<string, unknown>;
    if (type === "note") {
      if (typeof d.text !== "string") continue;
      nodes.push({ id: n.id, type, position, data: { text: d.text } });
    } else {
      if (typeof d.path !== "string" || d.path === "") continue;
      const label =
        typeof d.label === "string" && d.label !== ""
          ? d.label
          : d.path.split("/").pop() ?? d.path;
      nodes.push({ id: n.id, type, position, data: { label, path: d.path } });
    }
    seenIds.add(n.id);
  }

  const edges: FolioMapEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
  for (const raw of rawEdges) {
    if (typeof raw !== "object" || raw === null) continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.id !== "string" || e.id === "" || seenEdgeIds.has(e.id)) {
      continue;
    }
    if (
      typeof e.source !== "string" ||
      typeof e.target !== "string" ||
      !seenIds.has(e.source) ||
      !seenIds.has(e.target) ||
      e.source === e.target
    ) {
      continue;
    }
    const edge: FolioMapEdge = { id: e.id, source: e.source, target: e.target };
    if (typeof e.sourceHandle === "string" && e.sourceHandle !== "") {
      edge.sourceHandle = e.sourceHandle;
    }
    if (typeof e.targetHandle === "string" && e.targetHandle !== "") {
      edge.targetHandle = e.targetHandle;
    }
    if (typeof e.label === "string" && e.label !== "") edge.label = e.label;
    edges.push(edge);
    seenEdgeIds.add(e.id);
  }

  return {
    version:
      typeof obj.version === "number" ? obj.version : FOLIOMAP_FORMAT_VERSION,
    title:
      typeof obj.title === "string" && obj.title !== ""
        ? obj.title
        : fallbackTitle,
    nodes,
    edges,
  };
}

/**
 * Deterministic serialization (fixed key order, 2-space indent, trailing
 * newline). Node/edge arrays keep author order — positions ARE the layout.
 */
export function serializeFolioMap(doc: FolioMapDocument): string {
  const nodes = doc.nodes.map((node) => {
    const data = isFolioMapRefData(node.data)
      ? { label: node.data.label, path: node.data.path }
      : { text: (node.data as FolioMapNoteData).text };
    return {
      id: node.id,
      type: node.type,
      position: { x: node.position.x, y: node.position.y },
      data,
    };
  });
  const edges = doc.edges.map((edge) => {
    const out: Record<string, unknown> = {
      id: edge.id,
      source: edge.source,
      target: edge.target,
    };
    if (edge.sourceHandle !== undefined && edge.sourceHandle !== "") {
      out.sourceHandle = edge.sourceHandle;
    }
    if (edge.targetHandle !== undefined && edge.targetHandle !== "") {
      out.targetHandle = edge.targetHandle;
    }
    if (edge.label !== undefined && edge.label !== "") out.label = edge.label;
    return out;
  });
  return `${JSON.stringify(
    {
      version: doc.version,
      title: doc.title,
      nodes,
      edges,
    },
    null,
    2
  )}\n`;
}

/** Next free `prefix_N` id (1-based) — deterministic, collision-safe. */
export function nextFolioMapId(existing: readonly string[], prefix: string): string {
  let max = 0;
  const re = new RegExp(`^${prefix}_(\\d+)$`);
  for (const id of existing) {
    const m = re.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}_${max + 1}`;
}

/**
 * Rewire every portal reference from `oldPath` to `newPath` (and relabel the
 * DIRECT reference to `newLabel`). Folder renames cascade into nested child
 * references (`old/**` → `new/**`); their labels stay untouched because the
 * file name itself did not change.
 */
export function renameRefInFolioMap(
  doc: FolioMapDocument,
  oldPath: string,
  newPath: string,
  newLabel?: string
): FolioMapDocument {
  const old = oldPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const next = newPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const prefix = `${old}/`;
  let touched = false;
  const nodes = doc.nodes.map((node) => {
    if (node.type === "note") return node;
    const ref = node.data as FolioMapRefData;
    const p = ref.path.replace(/\\/g, "/").replace(/\/+$/, "");
    if (p === old) {
      touched = true;
      return {
        ...node,
        data: { label: newLabel ?? ref.label, path: next },
      };
    }
    if (p.startsWith(prefix)) {
      touched = true;
      return { ...node, data: { ...ref, path: next + p.slice(old.length) } };
    }
    return node;
  });
  return touched ? { ...doc, nodes } : doc;
}

/**
 * Remove every node touching `path` (exact, or inside a renamed/deleted
 * folder when `cascade`) plus all edges connected to removed nodes. The
 * document is left with clean, dangling-free wiring.
 */
export function dropRefsInFolioMap(
  doc: FolioMapDocument,
  path: string,
  cascade: boolean
): FolioMapDocument {
  const target = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const prefix = `${target}/`;
  const removed = new Set<string>();
  const nodes = doc.nodes.filter((node) => {
    if (node.type === "note") return true;
    const p = (node.data as FolioMapRefData).path
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    const gone = p === target || (cascade && p.startsWith(prefix));
    if (gone) removed.add(node.id);
    return !gone;
  });
  if (removed.size === 0) return doc;
  const edges = doc.edges.filter(
    (e) => !removed.has(e.source) && !removed.has(e.target)
  );
  return { ...doc, nodes, edges };
}

/**
 * Which portal nodes currently reference something that no longer exists?
 * `knownFiles`/`knownFolders` are repo paths (slash-normalized, no trailing
 * slash). Purely informational: the view shows a warning badge and blocks
 * teleport instead of crashing.
 */
export function findMissingFolioMapRefs(
  doc: FolioMapDocument,
  knownFiles: ReadonlySet<string>,
  knownFolders: ReadonlySet<string>
): string[] {
  const missing: string[] = [];
  for (const node of doc.nodes) {
    if (node.type === "note") continue;
    const p = (node.data as FolioMapRefData).path
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    if (node.type === "dialogueFile") {
      if (!knownFiles.has(p)) missing.push(node.id);
    } else if (
      !knownFolders.has(p) &&
      ![...knownFiles].some((f) => f.startsWith(`${p}/`))
    ) {
      missing.push(node.id);
    }
  }
  return missing;
}

function normalizeHandle(handle?: string | null): string | undefined {
  return typeof handle === "string" && handle !== "" ? handle : undefined;
}

/**
 * Append a new edge between two existing nodes. Allows multiple connections
 * per handle, opposite-direction edges, and parallel edges between distinct
 * handles; blocks only self-loops, missing endpoints, and exact
 * `(source, sourceHandle, target, targetHandle)` duplicates.
 */
export function addFolioMapEdge(
  doc: FolioMapDocument,
  input: {
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    label?: string;
  }
): FolioMapDocument {
  if (!input.source || !input.target || input.source === input.target) {
    return doc;
  }
  const nodeIds = new Set(doc.nodes.map((n) => n.id));
  if (!nodeIds.has(input.source) || !nodeIds.has(input.target)) {
    return doc;
  }
  const sourceHandle = normalizeHandle(input.sourceHandle);
  const targetHandle = normalizeHandle(input.targetHandle);
  const dup = doc.edges.some(
    (e) =>
      e.source === input.source &&
      e.target === input.target &&
      (e.sourceHandle ?? "") === (sourceHandle ?? "") &&
      (e.targetHandle ?? "") === (targetHandle ?? "")
  );
  if (dup) return doc;

  const edge: FolioMapEdge = {
    id: nextFolioMapId(
      doc.edges.map((e) => e.id),
      "edge"
    ),
    source: input.source,
    target: input.target,
  };
  if (sourceHandle) edge.sourceHandle = sourceHandle;
  if (targetHandle) edge.targetHandle = targetHandle;
  if (input.label !== undefined && input.label !== "") {
    edge.label = input.label;
  }
  return { ...doc, edges: [...doc.edges, edge] };
}

/** Remove only the specified edges, leaving all nodes intact. */
export function cutFolioMapEdges(
  doc: FolioMapDocument,
  edgeIds: Iterable<string>
): FolioMapDocument {
  const drop = new Set(edgeIds);
  if (drop.size === 0) return doc;
  const edges = doc.edges.filter((e) => !drop.has(e.id));
  if (edges.length === doc.edges.length) return doc;
  return { ...doc, edges };
}

/**
 * Remove the selected nodes (plus all incident edges attached to them) and
 * any additional explicitly selected edges in a single atomic transition.
 */
export function deleteFolioMapSelection(
  doc: FolioMapDocument,
  nodeIds: Iterable<string>,
  edgeIds: Iterable<string>
): FolioMapDocument {
  const dropNodes = new Set(nodeIds);
  const dropEdges = new Set(edgeIds);
  if (dropNodes.size === 0 && dropEdges.size === 0) return doc;

  const nodes = doc.nodes.filter((n) => !dropNodes.has(n.id));
  const edges = doc.edges.filter(
    (e) =>
      !dropEdges.has(e.id) &&
      !dropNodes.has(e.source) &&
      !dropNodes.has(e.target)
  );
  if (nodes.length === doc.nodes.length && edges.length === doc.edges.length) {
    return doc;
  }
  return { ...doc, nodes, edges };
}

export interface FolioMapClipboard {
  nodes: FolioMapNode[];
  edges: FolioMapEdge[];
}

function cloneMapNodeData(data: FolioMapNode["data"]): FolioMapNode["data"] {
  if (isFolioMapRefData(data)) {
    return { label: data.label, path: data.path };
  }
  return { text: (data as FolioMapNoteData).text };
}

/**
 * Deep-clone selected map nodes and ONLY internal edges (edges whose source
 * AND target are both inside `selectedNodeIds`). Portal references clone
 * only `{ label, path }` — never underlying `.dialogue` files on disk.
 */
export function copyFolioMapSelection(
  doc: FolioMapDocument,
  selectedNodeIds: ReadonlySet<string>
): FolioMapClipboard {
  if (selectedNodeIds.size === 0) {
    return { nodes: [], edges: [] };
  }
  const nodes = doc.nodes
    .filter((n) => selectedNodeIds.has(n.id))
    .map((n) => ({
      id: n.id,
      type: n.type,
      position: { x: n.position.x, y: n.position.y },
      data: cloneMapNodeData(n.data),
    }));
  const copiedIds = new Set(nodes.map((n) => n.id));
  const edges = doc.edges
    .filter((e) => copiedIds.has(e.source) && copiedIds.has(e.target))
    .map((e) => ({ ...e }));
  return { nodes, edges };
}

function idPrefixForNodeType(type: FolioMapNodeType): string {
  if (type === "dialogueFile") return "node_file";
  if (type === "dialogueFolder") return "node_folder";
  return "node_note";
}

/**
 * Paste a clipboard snapshot into `doc` with fresh collision-safe IDs,
 * grid-snapped position offsets, and remapped internal edges.
 */
export function pasteFolioMapClipboard(
  doc: FolioMapDocument,
  clipboard: FolioMapClipboard,
  options?: { offsetX?: number; offsetY?: number; grid?: number }
): {
  doc: FolioMapDocument;
  pastedNodeIds: string[];
  pastedEdgeIds: string[];
} {
  if (clipboard.nodes.length === 0) {
    return { doc, pastedNodeIds: [], pastedEdgeIds: [] };
  }
  const offsetX = options?.offsetX ?? 32;
  const offsetY = options?.offsetY ?? 32;
  const grid = options?.grid ?? 16;
  const snapCoord = (v: number) =>
    grid > 0 ? Math.round(v / grid) * grid : Math.round(v);

  const usedNodeIds = doc.nodes.map((n) => n.id);
  const idMap = new Map<string, string>();
  const newNodes: FolioMapNode[] = [];
  const pastedNodeIds: string[] = [];

  for (const node of clipboard.nodes) {
    const newId = nextFolioMapId(usedNodeIds, idPrefixForNodeType(node.type));
    usedNodeIds.push(newId);
    idMap.set(node.id, newId);
    pastedNodeIds.push(newId);
    newNodes.push({
      id: newId,
      type: node.type,
      position: {
        x: snapCoord(node.position.x + offsetX),
        y: snapCoord(node.position.y + offsetY),
      },
      data: cloneMapNodeData(node.data),
    });
  }

  const usedEdgeIds = doc.edges.map((e) => e.id);
  const newEdges: FolioMapEdge[] = [];
  const pastedEdgeIds: string[] = [];

  for (const edge of clipboard.edges) {
    const source = idMap.get(edge.source);
    const target = idMap.get(edge.target);
    if (!source || !target || source === target) continue;
    const newId = nextFolioMapId(usedEdgeIds, "edge");
    usedEdgeIds.push(newId);
    pastedEdgeIds.push(newId);
    const remapped: FolioMapEdge = { id: newId, source, target };
    const sh = normalizeHandle(edge.sourceHandle);
    const th = normalizeHandle(edge.targetHandle);
    if (sh) remapped.sourceHandle = sh;
    if (th) remapped.targetHandle = th;
    if (edge.label !== undefined && edge.label !== "") {
      remapped.label = edge.label;
    }
    newEdges.push(remapped);
  }

  return {
    doc: {
      ...doc,
      nodes: [...doc.nodes, ...newNodes],
      edges: [...doc.edges, ...newEdges],
    },
    pastedNodeIds,
    pastedEdgeIds,
  };
}

/**
 * Deterministic symmetric curve offsets for edges sharing the same unordered
 * node pair `{source, target}` so parallel and bidirectional wires never stack.
 */
export function computeParallelEdgeOffsets(
  edges: readonly FolioMapEdge[],
  spacing = 28
): Map<string, { index: number; total: number; offset: number }> {
  const groups = new Map<string, FolioMapEdge[]>();
  for (const edge of edges) {
    const key =
      edge.source < edge.target
        ? `${edge.source}\u0000${edge.target}`
        : `${edge.target}\u0000${edge.source}`;
    const list = groups.get(key);
    if (list) list.push(edge);
    else groups.set(key, [edge]);
  }
  const result = new Map<
    string,
    { index: number; total: number; offset: number }
  >();
  for (const group of groups.values()) {
    const total = group.length;
    for (let index = 0; index < total; index++) {
      const edge = group[index]!;
      const offset = total <= 1 ? 0 : (index - (total - 1) / 2) * spacing;
      result.set(edge.id, { index, total, offset });
    }
  }
  return result;
}

export interface MapPoint {
  x: number;
  y: number;
}

function cross(a: MapPoint, b: MapPoint, c: MapPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: MapPoint, b: MapPoint, p: MapPoint): boolean {
  const eps = 1e-9;
  return (
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

/** Robust 2D line-segment intersection test including collinear overlaps. */
export function segmentsIntersect(
  a1: MapPoint,
  a2: MapPoint,
  b1: MapPoint,
  b2: MapPoint
): boolean {
  const eps = 1e-9;
  const o1 = cross(a1, a2, b1);
  const o2 = cross(a1, a2, b2);
  const o3 = cross(b1, b2, a1);
  const o4 = cross(b1, b2, a2);

  if (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  ) {
    return true;
  }
  if (Math.abs(o1) <= eps && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) <= eps && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) <= eps && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) <= eps && onSegment(b1, b2, a2)) return true;
  return false;
}

/** Returns true if any segment of `stroke` intersects any segment of `edgePolyline`. */
export function polylinesIntersect(
  stroke: readonly MapPoint[],
  edgePolyline: readonly MapPoint[]
): boolean {
  if (stroke.length < 2 || edgePolyline.length < 2) return false;
  for (let i = 0; i < stroke.length - 1; i++) {
    const a1 = stroke[i]!;
    const a2 = stroke[i + 1]!;
    for (let j = 0; j < edgePolyline.length - 1; j++) {
      const b1 = edgePolyline[j]!;
      const b2 = edgePolyline[j + 1]!;
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}
