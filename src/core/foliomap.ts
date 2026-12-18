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
