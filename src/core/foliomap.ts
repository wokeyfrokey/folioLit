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

import {
  resolveTokenChildId,
  type CharacterConstant,
  type TokenChildId,
} from "./characters";
import {
  deriveTier,
  normalizeTokenDelta,
  type QuestionEntry,
  type ThoughtFormulasDocument,
} from "./thought-formulas";

export const FOLIOMAP_EXTENSION = ".foliomap";
export const FOLIOMAP_FORMAT_VERSION = 1 as const;
/** Seed document for workspaces that enter Map view with no maps yet. */
export const DEFAULT_FOLIOMAP_PATH = `story${FOLIOMAP_EXTENSION}`;

/** Strips whitespace and any repeated trailing `.foliomap` suffix. */
export function normalizeFolioMapStem(raw: string): string {
  return raw.trim().replace(/(?:\.foliomap)+$/gi, "").trim();
}

/** Lowercase hyphenated slug shared by duplicate guards and file naming. */
export function slugifyFolioMapName(raw: string): string {
  return normalizeFolioMapStem(raw).toLowerCase().replace(/\s+/g, "-");
}

export interface FolioMapNameValidation {
  stem: string;
  slug: string;
  fileName: string;
  error: string | null;
}

/**
 * Validates and normalizes a new `.foliomap` name before creation.
 * Strips trailing `.foliomap` first so `"week-1.foliomap"` normalizes cleanly
 * and collides with existing `"week-1.foliomap"` instead of rejecting `.` or
 * generating `.foliomap.foliomap`.
 */
export function validateFolioMapName(
  raw: string,
  existingNames: readonly string[]
): FolioMapNameValidation {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { stem: "", slug: "", fileName: "", error: null };
  }
  const stem = normalizeFolioMapStem(trimmed);
  if (stem === "") {
    return {
      stem: "",
      slug: "",
      fileName: "",
      error: "Enter a map name before .foliomap.",
    };
  }
  if (/[\\/:*?"<>|.]/.test(stem)) {
    return {
      stem: "",
      slug: "",
      fileName: "",
      error: "Use letters, numbers, spaces or - only.",
    };
  }
  const slug = stem.toLowerCase().replace(/\s+/g, "-");
  const fileName = `${slug}${FOLIOMAP_EXTENSION}`;
  const duplicate = existingNames.some(
    (existing) => slugifyFolioMapName(existing) === slug
  );
  if (duplicate) {
    return {
      stem,
      slug,
      fileName,
      error: `A map named "${stem}" already exists.`,
    };
  }
  return { stem, slug, fileName, error: null };
}

/**
 * `"week_flow"` = planning-only Week Flow Map (milestones/gates, hubs,
 * live-projected question beats + combo outcomes). `"agnostic"` = the original
 * generic notes + portal map. New maps default to `"week_flow"`; legacy files
 * without `mode` keep behaving as `"agnostic"`. Reversible from the toolbar.
 */
export type FolioMapMode = "week_flow" | "agnostic";

export type FolioMapNodeType =
  | "note"
  | "dialogueFile"
  | "dialogueFolder"
  | "milestone"
  | "hub"
  | "questionBeat"
  | "comboOutcome";

export interface FolioMapNoteData {
  text: string;
}

export interface FolioMapRefData {
  /** Display name, e.g. "intro.dialogue" or "side_quests". */
  label: string;
  /** Repo path reference, e.g. "chapter_1/intro.dialogue". */
  path: string;
}

/** Week Flow structural anchor (e.g. Week Start / Gab Done / Jas Done / Week Done). */
export interface FolioMapMilestoneData {
  label: string;
  /** Which gate rollup badge to compute. Omitted = plain structural anchor. */
  gate?: "gab" | "jas" | "week";
  /** Stable starter-template role (future Week runtime generator boundary). */
  milestoneKind?: "week_start" | "gab_done" | "jas_done" | "week_done";
}

/** Week Flow condition/loop hub (e.g. "Not done"). */
export interface FolioMapHubData {
  label: string;
  /** Stable starter-template role for the loop hub. */
  hubKind?: "not_done";
}

/** Live projection of a Question from `thought_formulas.folioformula`. */
export interface FolioMapQuestionBeatData {
  questionId: string;
  collapsed?: boolean;
}

/** Live projection of one combo row under an expanded `questionBeat`. */
export interface FolioMapComboOutcomeData {
  questionId: string;
  rowId: string;
}

export interface FolioMapNode {
  id: string;
  type: FolioMapNodeType;
  /** Canvas coordinates (React Flow node space). */
  position: { x: number; y: number };
  data:
    | FolioMapNoteData
    | FolioMapRefData
    | FolioMapMilestoneData
    | FolioMapHubData
    | FolioMapQuestionBeatData
    | FolioMapComboOutcomeData;
}

export interface FolioMapEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
  /** Explicit loop-back tag (e.g. hub "Not done" → earlier beat). Excluded
   *  from forward reachability in gate math. */
  isLoopBack?: boolean;
  role?: string;
  /** Set only on live `branch_links` projections (never persisted: the
   *  serializer allow-lists known fields). */
  projectedBranchLink?: { dialoguePath: string };
}

export interface FolioMapDocument {
  version: number;
  title: string;
  /** Optional; omitted legacy maps behave as `"agnostic"`. */
  mode?: FolioMapMode;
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
  return (
    typeof data === "object" &&
    data !== null &&
    typeof (data as FolioMapRefData).path === "string"
  );
}

function cloneFolioMapNodeData(
  data: FolioMapNode["data"]
): FolioMapNode["data"] {
  if (isFolioMapRefData(data)) {
    return { label: data.label, path: data.path };
  }
  const raw = data as unknown as Record<string, unknown>;
  if (typeof raw.text === "string") return { text: raw.text };
  if (typeof raw.questionId === "string") {
    if (typeof raw.rowId === "string") {
      return { questionId: raw.questionId, rowId: raw.rowId };
    }
    return raw.collapsed === true
      ? { questionId: raw.questionId, collapsed: true }
      : { questionId: raw.questionId };
  }
  if (raw.gate === "gab" || raw.gate === "jas" || raw.gate === "week") {
    const out: FolioMapMilestoneData = {
      label: typeof raw.label === "string" ? raw.label : "Milestone",
      gate: raw.gate,
    };
    if (
      raw.milestoneKind === "week_start" ||
      raw.milestoneKind === "gab_done" ||
      raw.milestoneKind === "jas_done" ||
      raw.milestoneKind === "week_done"
    ) {
      out.milestoneKind = raw.milestoneKind;
    }
    return out;
  }
  if (
    raw.milestoneKind === "week_start" ||
    raw.milestoneKind === "gab_done" ||
    raw.milestoneKind === "jas_done" ||
    raw.milestoneKind === "week_done"
  ) {
    return {
      label: typeof raw.label === "string" ? raw.label : "Milestone",
      milestoneKind: raw.milestoneKind,
    };
  }
  if (raw.hubKind === "not_done") {
    return {
      label: typeof raw.label === "string" ? raw.label : "Hub",
      hubKind: "not_done",
    };
  }
  return { label: typeof raw.label === "string" ? raw.label : "Hub" };
}

const WEEK_FLOW_STARTER_POSITIONS = {
  // Story-map skeleton on the 16px grid: `Week Start` on the far left,
  // `Gab Done` / `Jas Done` in the upper/lower lanes, `Not done` centered in
  // the middle return channel between the two lanes (slightly left of the
  // gates) and `Week Done` on the far right. Loop-back wires stay inside the
  // channel and never cross the solid `* Done -> Week Done` wires.
  weekStart: { x: 64, y: 240 },
  gabDone: { x: 416, y: 112 },
  jasDone: { x: 416, y: 368 },
  notDone: { x: 336, y: 240 },
  weekDone: { x: 736, y: 240 },
} as const;

const WEEK_FLOW_STARTER_ROLE_POSITIONS: Record<
  "week_start" | "gab_done" | "jas_done" | "not_done" | "week_done",
  { x: number; y: number }
> = {
  week_start: WEEK_FLOW_STARTER_POSITIONS.weekStart,
  gab_done: WEEK_FLOW_STARTER_POSITIONS.gabDone,
  jas_done: WEEK_FLOW_STARTER_POSITIONS.jasDone,
  not_done: WEEK_FLOW_STARTER_POSITIONS.notDone,
  week_done: WEEK_FLOW_STARTER_POSITIONS.weekDone,
};

/**
 * Empty graph for `agnostic` maps; for `week_flow` maps the starter skeleton
 * (5 anchors + loop-safe starter wires) is pre-seeded on the 16px grid.
 */
export function createEmptyFolioMap(
  title = "Story Map",
  mode: FolioMapMode = "agnostic"
): FolioMapDocument {
  if (mode !== "week_flow") {
    return { version: FOLIOMAP_FORMAT_VERSION, title, mode, nodes: [], edges: [] };
  }
  return {
    version: FOLIOMAP_FORMAT_VERSION,
    title,
    mode: "week_flow",
    nodes: [
      {
        id: "node_milestone_week_start",
        type: "milestone",
        position: { ...WEEK_FLOW_STARTER_POSITIONS.weekStart },
        data: { label: "Week Start", milestoneKind: "week_start" },
      },
      {
        id: "node_milestone_gab_done",
        type: "milestone",
        position: { ...WEEK_FLOW_STARTER_POSITIONS.gabDone },
        data: { label: "Gab Done", gate: "gab", milestoneKind: "gab_done" },
      },
      {
        id: "node_milestone_jas_done",
        type: "milestone",
        position: { ...WEEK_FLOW_STARTER_POSITIONS.jasDone },
        data: { label: "Jas Done", gate: "jas", milestoneKind: "jas_done" },
      },
      {
        id: "node_hub_not_done",
        type: "hub",
        position: { ...WEEK_FLOW_STARTER_POSITIONS.notDone },
        data: { label: "Not done", hubKind: "not_done" },
      },
      {
        id: "node_milestone_week_done",
        type: "milestone",
        position: { ...WEEK_FLOW_STARTER_POSITIONS.weekDone },
        data: { label: "Week Done", gate: "week", milestoneKind: "week_done" },
      },
    ],
    edges: [
      {
        id: "edge_gab_done_week_done",
        source: "node_milestone_gab_done",
        target: "node_milestone_week_done",
        sourceHandle: "right",
        targetHandle: "left",
      },
      {
        id: "edge_jas_done_week_done",
        source: "node_milestone_jas_done",
        target: "node_milestone_week_done",
        sourceHandle: "right",
        targetHandle: "left",
      },
      {
        id: "edge_gab_done_not_done",
        source: "node_milestone_gab_done",
        target: "node_hub_not_done",
        sourceHandle: "bottom",
        targetHandle: "top",
        isLoopBack: true,
        role: "loop_back",
      },
      {
        id: "edge_jas_done_not_done",
        source: "node_milestone_jas_done",
        target: "node_hub_not_done",
        sourceHandle: "top",
        targetHandle: "bottom",
        isLoopBack: true,
        role: "loop_back",
      },
    ],
  };
}

function numOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

const NODE_TYPES: readonly FolioMapNodeType[] = [
  "note",
  "dialogueFile",
  "dialogueFolder",
  "milestone",
  "hub",
  "questionBeat",
  "comboOutcome",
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
  // Recovery from missing/corrupt JSON stays legacy-agnostic (no `mode` key)
  // so a broken old file is never silently rewritten as a Week Flow map.
  const empty: FolioMapDocument = {
    version: FOLIOMAP_FORMAT_VERSION,
    title: fallbackTitle,
    nodes: [],
    edges: [],
  };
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
    } else if (type === "dialogueFile" || type === "dialogueFolder") {
      if (typeof d.path !== "string" || d.path === "") continue;
      const label =
        typeof d.label === "string" && d.label !== ""
          ? d.label
          : d.path.split("/").pop() ?? d.path;
      nodes.push({ id: n.id, type, position, data: { label, path: d.path } });
    } else if (type === "milestone") {
      const label =
        typeof d.label === "string" && d.label !== "" ? d.label : "Milestone";
      const data: FolioMapMilestoneData = { label };
      if (d.gate === "gab" || d.gate === "jas" || d.gate === "week") {
        data.gate = d.gate;
      }
      if (
        d.milestoneKind === "week_start" ||
        d.milestoneKind === "gab_done" ||
        d.milestoneKind === "jas_done" ||
        d.milestoneKind === "week_done"
      ) {
        data.milestoneKind = d.milestoneKind;
      }
      nodes.push({ id: n.id, type, position, data });
    } else if (type === "hub") {
      const label = typeof d.label === "string" && d.label !== "" ? d.label : "Hub";
      const data: FolioMapHubData = { label };
      if (d.hubKind === "not_done") data.hubKind = "not_done";
      nodes.push({ id: n.id, type, position, data });
    } else if (type === "questionBeat") {
      if (typeof d.questionId !== "string" || d.questionId.trim() === "") {
        continue;
      }
      const data: FolioMapQuestionBeatData = { questionId: d.questionId.trim() };
      if (d.collapsed === true) data.collapsed = true;
      nodes.push({ id: n.id, type, position, data });
    } else if (type === "comboOutcome") {
      if (
        typeof d.questionId !== "string" ||
        d.questionId.trim() === "" ||
        typeof d.rowId !== "string" ||
        d.rowId.trim() === ""
      ) {
        continue;
      }
      nodes.push({
        id: n.id,
        type,
        position,
        data: { questionId: d.questionId.trim(), rowId: d.rowId.trim() },
      });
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
    if (e.isLoopBack === true) edge.isLoopBack = true;
    if (typeof e.role === "string" && e.role !== "") edge.role = e.role;
    edges.push(edge);
    seenEdgeIds.add(e.id);
  }

  const out: FolioMapDocument = {
    version:
      typeof obj.version === "number" ? obj.version : FOLIOMAP_FORMAT_VERSION,
    title:
      typeof obj.title === "string" && obj.title !== ""
        ? obj.title
        : fallbackTitle,
    nodes,
    edges,
  };
  if (obj.mode === "week_flow" || obj.mode === "agnostic") {
    out.mode = obj.mode;
  }
  return out;
}

/**
 * Deterministic serialization (fixed key order, 2-space indent, trailing
 * newline). Node/edge arrays keep author order — positions ARE the layout.
 */
export function serializeFolioMap(doc: FolioMapDocument): string {
  const nodes = doc.nodes.map((node) => {
    return {
      id: node.id,
      type: node.type,
      position: { x: node.position.x, y: node.position.y },
      data: cloneFolioMapNodeData(node.data),
    };
  });
  const edges = doc.edges
    // Live `branch_links` projections are render-only: never let a merged
    // working document leak them into the persisted `.foliomap`.
    .filter(
      (edge) =>
        edge.projectedBranchLink === undefined &&
        !isProjectedBranchLinkEdgeId(edge.id)
    )
    .map((edge) => {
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
    if (edge.isLoopBack === true) out.isLoopBack = true;
    if (edge.role !== undefined && edge.role !== "") out.role = edge.role;
    return out;
  });
  const payload: Record<string, unknown> = {
    version: doc.version,
    title: doc.title,
  };
  // Legacy/agnostic maps omit `mode` so pre-Week-Flow JSON stays byte-stable.
  if (doc.mode === "week_flow") {
    payload.mode = "week_flow";
  }
  payload.nodes = nodes;
  payload.edges = edges;
  return `${JSON.stringify(payload, null, 2)}\n`;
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
    if (!isFolioMapRefData(node.data)) return node;
    const ref = node.data;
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
    if (!isFolioMapRefData(node.data)) return true;
    const p = node.data.path.replace(/\\/g, "/").replace(/\/+$/, "");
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
    if (node.type !== "dialogueFile" && node.type !== "dialogueFolder") continue;
    if (!isFolioMapRefData(node.data)) continue;
    const p = node.data.path.replace(/\\/g, "/").replace(/\/+$/, "");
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
    isLoopBack?: boolean;
    role?: string;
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
  if (input.isLoopBack === true) edge.isLoopBack = true;
  if (input.role !== undefined && input.role !== "") edge.role = input.role;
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
  return cloneFolioMapNodeData(data);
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
  if (type === "milestone") return "node_gate";
  if (type === "hub") return "node_hub";
  if (type === "questionBeat") return "node_question";
  if (type === "comboOutcome") return "node_combo";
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
    if (edge.isLoopBack === true) remapped.isLoopBack = true;
    if (edge.role !== undefined && edge.role !== "") remapped.role = edge.role;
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

/* ===========================================================================
 * Week Flow Map — live projections, cyclic-safe gate math & track layout
 * ========================================================================= */

export type WeekFlowCastEntry = Pick<CharacterConstant, "name" | "token_child_id">;

/** One complete combo row projected read-only from `thought_formulas`. */
export interface WeekFlowComboProjection {
  rowId: string;
  label: string;
  slotA: string;
  slotB: string;
  slotAKind?: "thought" | "category";
  slotALabel?: string;
  slotBKind?: "thought" | "category";
  slotBLabel?: string;
  tier: "T1" | "T2" | "T3";
  tokenDelta: number | null;
  scored: boolean;
  child: TokenChildId | null;
  dialoguePath: string;
  replySummary: string;
}

/** Live projection of a Question for `questionBeat` / `comboOutcome` cards. */
export interface WeekFlowQuestionProjection {
  questionId: string;
  exists: boolean;
  questionName: string;
  speaker: string | null;
  child: TokenChildId | null;
  rows: WeekFlowComboProjection[];
  unscoredRowIds: string[];
  range: { min: number; max: number } | null;
  incomplete: boolean;
}

export type WeekFlowGateKind = "gab" | "jas" | "week";

export interface WeekFlowGateIssue {
  beatId: string;
  questionId: string | null;
  rowId?: string;
  reason:
    | "missing_question"
    | "unmapped_speaker"
    | "unscored_row"
    | "no_scored_rows";
}

export interface WeekFlowGateRange {
  min: number;
  max: number;
  beatIds: string[];
  scoredRowCount: number;
}

export interface WeekFlowGateRollup {
  nodeId: string;
  label: string;
  gate: WeekFlowGateKind;
  gab: WeekFlowGateRange;
  jas: WeekFlowGateRange;
  beatIds: string[];
  incomplete: boolean;
  issues: WeekFlowGateIssue[];
}

/**
 * Question-id rename cascade for Week Flow nodes: updates every
 * `questionBeat` / `comboOutcome` referencing `oldQuestionId`. Deleted
 * questions are intentionally NOT rewritten — the live projection shows a
 * non-crashing "Missing Question" badge instead.
 */
export function renameQuestionRefInFolioMap(
  doc: FolioMapDocument,
  oldQuestionId: string,
  newQuestionId: string
): FolioMapDocument {
  const from = oldQuestionId.trim();
  const to = newQuestionId.trim();
  if (!from || !to || from === to) return doc;
  let touched = false;
  const nodes = doc.nodes.map((node) => {
    if (node.type !== "questionBeat" && node.type !== "comboOutcome") return node;
    const d = node.data as { questionId?: string };
    if (d.questionId !== from) return node;
    touched = true;
    return {
      ...node,
      data: {
        ...(node.data as unknown as Record<string, unknown>),
        questionId: to,
      },
    } as FolioMapNode;
  });
  return touched ? { ...doc, nodes } : doc;
}

/**
 * Read-only projection of one Question from `thought_formulas.folioformula`:
 * complete combo rows with token deltas, resolved child, min–max range and
 * incomplete flag. Missing questions degrade to `exists: false`.
 */
export function projectWeekFlowQuestion(
  formulas: ThoughtFormulasDocument | null | undefined,
  questionId: string,
  castEntries?: readonly WeekFlowCastEntry[]
): WeekFlowQuestionProjection {
  const q: QuestionEntry | undefined | null = formulas?.questions.find(
    (item) => item.question_id === questionId
  );
  if (!q) {
    return {
      questionId,
      exists: false,
      questionName: "Missing Question",
      speaker: null,
      child: null,
      rows: [],
      unscoredRowIds: [],
      range: null,
      incomplete: true,
    };
  }
  const speaker = (q.asked_by ?? "").trim() || null;
  const child = resolveTokenChildId(speaker, castEntries);
  const thoughtNameById = new Map<string, string>();
  for (const t of formulas?.thoughts ?? []) {
    thoughtNameById.set(t.thought_id, t.thought_name || t.thought_id);
  }
  const slotMeta = (
    slot: { kind: "thought" | "category"; value: string } | null
  ): { kind?: "thought" | "category"; label?: string } => {
    if (!slot) return {};
    if (slot.kind === "thought") {
      return {
        kind: "thought",
        label: thoughtNameById.get(slot.value) ?? slot.value,
      };
    }
    return {
      kind: "category",
      label: slot.value.startsWith("#") ? slot.value : `#${slot.value}`,
    };
  };
  const rows: WeekFlowComboProjection[] = [];
  for (const row of q.combinations) {
    const tier = deriveTier(row.slotA, row.slotB);
    if (tier === "draft") continue;
    const a = row.slotA?.value ?? "";
    const b = row.slotB?.value ?? "";
    const metaA = slotMeta(row.slotA);
    const metaB = slotMeta(row.slotB);
    const tokenDelta = normalizeTokenDelta(row.token_delta);
    rows.push({
      rowId: row.id,
      label: `${a} + ${b}`,
      slotA: a,
      slotB: b,
      ...(metaA.kind ? { slotAKind: metaA.kind, slotALabel: metaA.label } : {}),
      ...(metaB.kind ? { slotBKind: metaB.kind, slotBLabel: metaB.label } : {}),
      tier,
      tokenDelta,
      scored: tokenDelta !== null,
      child,
      dialoguePath: row.dialoguePath.replace(/\\/g, "/").trim(),
      replySummary: row.reply_summary,
    });
  }
  const unscoredRowIds = rows.filter((r) => !r.scored).map((r) => r.rowId);
  const scoredRows = rows.filter(
    (r): r is WeekFlowComboProjection & { tokenDelta: number } =>
      r.tokenDelta !== null
  );
  let range: { min: number; max: number } | null = null;
  if (scoredRows.length > 0) {
    const deltas = scoredRows.map((r) => r.tokenDelta);
    range = { min: Math.min(...deltas), max: Math.max(...deltas) };
  }
  return {
    questionId: q.question_id,
    exists: true,
    questionName: q.question_name || q.question_id,
    speaker,
    child,
    rows,
    unscoredRowIds,
    range,
    incomplete: unscoredRowIds.length > 0 || scoredRows.length === 0,
  };
}

/** Prefix for per-combination-row source handles on a `questionBeat` card. */
export const WEEK_FLOW_ROW_HANDLE_PREFIX = "row:";

export function isWeekFlowRowHandle(
  handle: string | null | undefined
): handle is string {
  return (
    typeof handle === "string" &&
    handle.startsWith(WEEK_FLOW_ROW_HANDLE_PREFIX) &&
    handle.length > WEEK_FLOW_ROW_HANDLE_PREFIX.length
  );
}

/**
 * Pure, render-safe pruning of edges whose `row:<comboId>` source handle no
 * longer exists in `thought_formulas.folioformula` (deleted/reordered rows).
 * Legacy/agnostic edges and edges from old `comboOutcome` nodes are untouched.
 */
export function pruneDanglingWeekFlowRowEdges(
  doc: FolioMapDocument,
  formulas: ThoughtFormulasDocument | null | undefined
): FolioMapDocument {
  if (!formulas) return doc;
  const rowsByQuestion = new Map<string, Set<string>>();
  const rowsFor = (questionId: string): Set<string> => {
    const existing = rowsByQuestion.get(questionId);
    if (existing) return existing;
    const rows = new Set(
      projectWeekFlowQuestion(formulas, questionId).rows.map((r) => r.rowId)
    );
    rowsByQuestion.set(questionId, rows);
    return rows;
  };
  const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));
  let changed = false;
  const edges = doc.edges.filter((edge) => {
    if (!isWeekFlowRowHandle(edge.sourceHandle)) return true;
    const source = nodeById.get(edge.source);
    if (!source || source.type !== "questionBeat") return true;
    const qid =
      (source.data as { questionId?: string }).questionId ?? "";
    const rowId = edge.sourceHandle.slice(WEEK_FLOW_ROW_HANDLE_PREFIX.length);
    const alive = rowsFor(qid).has(rowId);
    if (!alive) changed = true;
    return alive;
  });
  return changed ? { ...doc, edges } : doc;
}

/**
 * Prefix for live, render-only edges projected from
 * `thought_formulas.branch_links[dialoguePath].next_question_id`. These edges
 * are NEVER persisted into the `.foliomap` document — the sidecar is the
 * single source of truth for combo-row → next-question flow.
 */
export const BRANCH_LINK_EDGE_PREFIX = "branchlink:";

export function isProjectedBranchLinkEdgeId(id: string): boolean {
  return id.startsWith(BRANCH_LINK_EDGE_PREFIX);
}

/** Mirrors `normalizeRepoPath` in `thought-formulas.ts` (kept local so the
 *  sidecar-key form and row paths agree without exporting internals). */
function normalizeBranchPathKey(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "")
    .replace(/\/+$/, "");
}

/**
 * Pure projection: every `branch_links` entry with a `next_question_id` whose
 * dialogue path is bound to at least one combo row AND whose target question
 * exists as a `questionBeat` node in `map` becomes a live edge
 * `questionBeat(row-owner) --row:<comboId>--> questionBeat(target)`.
 *
 * - Shared paths (same `.dialogue` on N rows, incl. cross-question) emit one
 *   edge per owning row.
 * - When the owner beat is collapsed (or the row is `draft`, so no `row:`
 *   handle is rendered) the wire remaps to the card-level `out` handle.
 * - Drafts already deduped: persisted `.foliomap` edges carrying the exact
 *   same (source, sourceHandle, target) triple are left untouched and no
 *   projected twin is emitted for them.
 */
export function projectWeekFlowBranchLinkEdges(
  map: FolioMapDocument,
  formulas: ThoughtFormulasDocument | null | undefined
): FolioMapEdge[] {
  const links = formulas?.branch_links;
  if (!formulas || !links || Object.keys(links).length === 0) return [];

  // First questionBeat node per question id owns the projection wire.
  const beatByQuestion = new Map<string, FolioMapNode>();
  for (const node of map.nodes) {
    if (node.type !== "questionBeat") continue;
    const qid = (node.data as { questionId?: unknown }).questionId;
    if (typeof qid !== "string" || !qid) continue;
    if (!beatByQuestion.has(qid)) beatByQuestion.set(qid, node);
  }
  if (beatByQuestion.size === 0) return [];

  // Normalized dialogue path → owning (beat node, combo row) pairs.
  const rowsByPath = new Map<string, { beat: FolioMapNode; rowId: string; draft: boolean }[]>();
  for (const question of formulas.questions) {
    const beat = beatByQuestion.get(question.question_id);
    if (!beat) continue;
    for (const row of question.combinations) {
      const key = normalizeBranchPathKey(row.dialoguePath);
      if (!key) continue;
      const list = rowsByPath.get(key);
      const draft = deriveTier(row.slotA, row.slotB) === "draft";
      if (list) list.push({ beat, rowId: row.id, draft });
      else rowsByPath.set(key, [{ beat, rowId: row.id, draft }]);
    }
  }
  if (rowsByPath.size === 0) return [];

  const persistedTriples = new Set(
    map.edges.map((e) => `${e.source}\u0000${e.sourceHandle ?? ""}\u0000${e.target}`)
  );

  const projected: FolioMapEdge[] = [];
  const seenTriples = new Set<string>();
  for (const [rawPath, entry] of Object.entries(links)) {
    const nextQ =
      typeof entry.next_question_id === "string" && entry.next_question_id.trim()
        ? entry.next_question_id.trim()
        : null;
    if (!nextQ) continue;
    const target = beatByQuestion.get(nextQ);
    if (!target) continue;
    const owners = rowsByPath.get(normalizeBranchPathKey(rawPath));
    if (!owners) continue;
    for (const owner of owners) {
      const ownerCollapsed =
        (owner.beat.data as { collapsed?: unknown }).collapsed === true;
      const handle = ownerCollapsed || owner.draft
        ? "out"
        : `${WEEK_FLOW_ROW_HANDLE_PREFIX}${owner.rowId}`;
      const triple = `${owner.beat.id}\u0000${handle}\u0000${target.id}`;
      if (persistedTriples.has(triple) || seenTriples.has(triple)) continue;
      seenTriples.add(triple);
      projected.push({
        id: `${BRANCH_LINK_EDGE_PREFIX}${owner.beat.id}:row:${owner.rowId}->${target.id}`,
        source: owner.beat.id,
        sourceHandle: handle,
        target: target.id,
        projectedBranchLink: { dialoguePath: normalizeBranchPathKey(rawPath) },
      });
    }
  }
  return projected;
}

/**
 * Map + live `branch_links` wires merged into one render/compute document.
 * Persisted `.foliomap` edges are untouched; projected edges are appended
 * (deduped) so gate math and canvas rendering agree on a single edge set.
 */
export function mergeWeekFlowBranchLinkEdges(
  map: FolioMapDocument,
  formulas: ThoughtFormulasDocument | null | undefined
): FolioMapDocument {
  const projected = projectWeekFlowBranchLinkEdges(map, formulas);
  if (projected.length === 0) return map;
  return { ...map, edges: [...map.edges, ...projected] };
}

/** Resolves the rollup gate kind a milestone carries (explicit or label-based). */
export function milestoneGateKind(
  data: FolioMapNode["data"]
): WeekFlowGateKind | null {
  const raw = data as { gate?: unknown; label?: unknown };
  if (raw.gate === "gab" || raw.gate === "jas" || raw.gate === "week") {
    return raw.gate;
  }
  if (raw.gate === undefined && typeof raw.label === "string") {
    const label = raw.label.toLowerCase();
    if (label.includes("done")) {
      if (label.includes("gab")) return "gab";
      if (label.includes("jas")) return "jas";
      if (label.includes("week")) return "week";
    }
  }
  return null;
}

/**
 * Cyclic-safe min–max gate math for Week Flow milestones.
 *
 * For each milestone gate node, reverse-traverses FORWARD edges only
 * (`isLoopBack === true`, `role === "loop_back"` and every hub-outgoing edge
 * are skipped), using a visited-set so manual cycles always terminate. The
 * unique upstream `questionBeat` set is never double-counted (diamonds and
 * loops included). Upstream beats are grouped by their Question speaker's
 * mapped `token_child_id`; scored rows sum beat mins/maxes per child while
 * `null` rows are excluded from sums and flagged `incomplete: true`.
 */
export function computeWeekFlowGates(
  map: FolioMapDocument,
  formulas?: ThoughtFormulasDocument | null,
  castEntries?: readonly WeekFlowCastEntry[]
): Record<string, WeekFlowGateRollup> {
  const effectiveMap = mergeWeekFlowBranchLinkEdges(
    pruneDanglingWeekFlowRowEdges(map, formulas),
    formulas
  );
  const nodeById = new Map(effectiveMap.nodes.map((n) => [n.id, n]));
  const reverseAdj = new Map<string, string[]>();
  for (const edge of effectiveMap.edges) {
    if (edge.isLoopBack === true || edge.role === "loop_back") continue;
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt) continue;
    // Hub outgoing edges are always loop-backs.
    if (src.type === "hub") continue;
    const list = reverseAdj.get(edge.target);
    if (list) list.push(edge.source);
    else reverseAdj.set(edge.target, [edge.source]);
  }

  const rollups: Record<string, WeekFlowGateRollup> = {};
  for (const node of effectiveMap.nodes) {
    if (node.type !== "milestone") continue;
    const gate = milestoneGateKind(node.data);
    if (!gate) continue;
    const label =
      typeof (node.data as { label?: unknown }).label === "string"
        ? ((node.data as { label: string }).label)
        : "Milestone";

    // Reverse traversal over forward edges with a visited-set cycle guard.
    const visited = new Set<string>([node.id]);
    const stack: string[] = [node.id];
    const beatOrder: string[] = [];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const srcId of reverseAdj.get(cur) ?? []) {
        if (visited.has(srcId)) continue;
        visited.add(srcId);
        const srcNode = nodeById.get(srcId);
        if (!srcNode) continue;
        if (srcNode.type === "questionBeat") beatOrder.push(srcNode.id);
        stack.push(srcId);
      }
    }
    const beatIds = Array.from(new Set(beatOrder));

    const issues: WeekFlowGateIssue[] = [];
    const acc: Record<"gab" | "jas", WeekFlowGateRange> = {
      gab: { min: 0, max: 0, beatIds: [], scoredRowCount: 0 },
      jas: { min: 0, max: 0, beatIds: [], scoredRowCount: 0 },
    };

    for (const beatId of beatIds) {
      const beat = nodeById.get(beatId)!;
      const questionId =
        (beat.data as { questionId?: string }).questionId ?? "";
      const projection = projectWeekFlowQuestion(
        formulas,
        questionId,
        castEntries
      );
      if (!projection.exists) {
        issues.push({
          beatId,
          questionId: questionId || null,
          reason: "missing_question",
        });
        continue;
      }
      for (const rowId of projection.unscoredRowIds) {
        issues.push({
          beatId,
          questionId: projection.questionId,
          rowId,
          reason: "unscored_row",
        });
      }
      const scoredRows = projection.rows.filter(
        (r): r is WeekFlowComboProjection & { tokenDelta: number } =>
          r.tokenDelta !== null
      );
      if (scoredRows.length === 0) {
        if (projection.unscoredRowIds.length === 0) {
          issues.push({
            beatId,
            questionId: projection.questionId,
            reason: "no_scored_rows",
          });
        }
        continue;
      }
      if (projection.child === null) {
        issues.push({
          beatId,
          questionId: projection.questionId,
          reason: "unmapped_speaker",
        });
        continue;
      }
      const deltas = scoredRows.map((r) => r.tokenDelta);
      const range = acc[projection.child];
      range.min += Math.min(...deltas);
      range.max += Math.max(...deltas);
      range.beatIds.push(beatId);
      range.scoredRowCount += scoredRows.length;
    }

    rollups[node.id] = {
      nodeId: node.id,
      label,
      gate,
      gab: acc.gab,
      jas: acc.jas,
      beatIds,
      incomplete: issues.length > 0,
      issues,
    };
  }
  return rollups;
}

const WEEK_FLOW_BAND_Y: Record<"spine" | "gab" | "jas" | "other", number> = {
  spine: 48,
  gab: 320,
  jas: 900,
  other: 1480,
};
const WEEK_FLOW_BAND_ORDER = ["spine", "gab", "jas", "other"] as const;
const WEEK_FLOW_BAND_GAP = 64;
const WEEK_FLOW_ROW_GAP = 28;
const WEEK_FLOW_COL_WIDTH = 432;
const WEEK_FLOW_X0 = 64;

function estimateWeekFlowNodeHeight(
  n: FolioMapNode,
  formulas?: ThoughtFormulasDocument | null,
  castEntries?: readonly WeekFlowCastEntry[]
): number {
  if (n.type === "milestone") return 68;
  if (n.type === "hub") return 60;
  if (n.type === "comboOutcome") return 56;
  if (n.type === "note") return 104;
  if (n.type === "questionBeat") {
    const qd = n.data as FolioMapQuestionBeatData;
    if (qd.collapsed === true) return 96;
    const proj = projectWeekFlowQuestion(formulas, qd.questionId, castEntries);
    const rows = proj.rows.length;
    // Header + one naturally sized stacked cell per live combination row.
    return 108 + (rows > 0 ? rows * 56 : 56);
  }
  return 56;
}

/**
 * Track-aware deterministic arrangement for Week Flow Maps: columns follow
 * forward-edge rank; milestones/hubs ride the top spine; Question beats and
 * their combo outcomes stay in their child track band (gab / jas / other) with
 * sequential band offsets computed from the real tallest card in the preceding
 * band so expanded multi-row cards never overlap across lanes.
 */
type WeekFlowStarterRole = keyof typeof WEEK_FLOW_STARTER_ROLE_POSITIONS;

function weekFlowStarterRole(n: FolioMapNode): WeekFlowStarterRole | null {
  if (n.type === "milestone") {
    const d = n.data as FolioMapMilestoneData;
    if (d.milestoneKind) return d.milestoneKind;
    const gate = milestoneGateKind(d);
    if (gate === "gab") return "gab_done";
    if (gate === "jas") return "jas_done";
    if (gate === "week") return "week_done";
    if ((d.label ?? "").trim().toLowerCase() === "week start") {
      return "week_start";
    }
    return null;
  }
  if (n.type === "hub") {
    const d = n.data as FolioMapHubData;
    if (d.hubKind === "not_done") return "not_done";
    if ((d.label ?? "").trim().toLowerCase() === "not done") {
      return "not_done";
    }
    return null;
  }
  return null;
}

export function computeWeekFlowArrangement(
  map: FolioMapDocument,
  formulas?: ThoughtFormulasDocument | null,
  castEntries?: readonly WeekFlowCastEntry[]
): Record<string, { x: number; y: number }> {
  // Starter skeleton (only the 5 Week Flow anchors): reproduce the clean
  // middle-channel layout deterministically instead of stacking every anchor
  // on the top spine, so auto-arrange never re-creates crossed loop wires.
  const starterPositions: Record<string, { x: number; y: number }> = {};
  const starterRoles = new Set<WeekFlowStarterRole>();
  let starterOnly = map.nodes.length > 0;
  for (const n of map.nodes) {
    const role = weekFlowStarterRole(n);
    if (!role || starterRoles.has(role)) {
      starterOnly = false;
      break;
    }
    starterRoles.add(role);
    starterPositions[n.id] = { ...WEEK_FLOW_STARTER_ROLE_POSITIONS[role] };
  }
  if (starterOnly && starterRoles.size === 5) return starterPositions;

  const nodeById = new Map(map.nodes.map((n) => [n.id, n]));
  // Forward edges only (skip explicit loop-backs and hub outgoing edges).
  const fwd: Array<{ source: string; target: string }> = [];
  for (const edge of map.edges) {
    if (edge.isLoopBack === true || edge.role === "loop_back") continue;
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt || edge.source === edge.target) continue;
    if (src.type === "hub") continue;
    fwd.push({ source: edge.source, target: edge.target });
  }
  const rank = new Map<string, number>();
  for (const n of map.nodes) rank.set(n.id, 0);
  for (let iter = 0; iter < map.nodes.length; iter++) {
    let changed = false;
    for (const e of fwd) {
      const next = (rank.get(e.source) ?? 0) + 1;
      if (next > (rank.get(e.target) ?? 0) && next < map.nodes.length + 2) {
        rank.set(e.target, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const beatLane = new Map<string, "gab" | "jas" | "other">();
  const beatByQuestion = new Map<string, string>();
  for (const n of map.nodes) {
    if (n.type !== "questionBeat") continue;
    const questionId = (n.data as { questionId?: string }).questionId ?? "";
    const projection = projectWeekFlowQuestion(formulas, questionId, castEntries);
    beatLane.set(n.id, projection.child ?? "other");
    beatByQuestion.set(questionId, n.id);
  }
  const laneOf = (n: FolioMapNode): "spine" | "gab" | "jas" | "other" => {
    if (n.type === "milestone" || n.type === "hub") return "spine";
    if (n.type === "questionBeat") return beatLane.get(n.id) ?? "other";
    if (n.type === "comboOutcome") {
      const qid = (n.data as { questionId?: string }).questionId ?? "";
      const parentId = beatByQuestion.get(qid);
      return parentId ? beatLane.get(parentId) ?? "other" : "other";
    }
    return "other";
  };
  // Ensure combo outcomes sit in the column immediately right of their beat.
  for (const n of map.nodes) {
    if (n.type !== "comboOutcome") continue;
    const qid = (n.data as { questionId?: string }).questionId ?? "";
    const parentId = beatByQuestion.get(qid);
    if (parentId) {
      const want = (rank.get(parentId) ?? 0) + 1;
      if (want > (rank.get(n.id) ?? 0)) rank.set(n.id, want);
    }
  }

  const typeOrder: Record<string, number> = {
    milestone: 0,
    hub: 1,
    questionBeat: 2,
    comboOutcome: 3,
    dialogueFile: 4,
    dialogueFolder: 5,
    note: 6,
  };

  // Group nodes by lane → rank column.
  const laneBuckets = new Map<
    (typeof WEEK_FLOW_BAND_ORDER)[number],
    Map<number, FolioMapNode[]>
  >();
  for (const n of map.nodes) {
    const lane = laneOf(n);
    const col = rank.get(n.id) ?? 0;
    let byCol = laneBuckets.get(lane);
    if (!byCol) {
      byCol = new Map();
      laneBuckets.set(lane, byCol);
    }
    const list = byCol.get(col);
    if (list) list.push(n);
    else byCol.set(col, [n]);
  }

  const positions: Record<string, { x: number; y: number }> = {};
  let prevBandBottom = 0;
  for (const lane of WEEK_FLOW_BAND_ORDER) {
    const byCol = laneBuckets.get(lane);
    if (!byCol || byCol.size === 0) continue;
    const startY =
      prevBandBottom === 0
        ? WEEK_FLOW_BAND_Y[lane]
        : Math.max(
            WEEK_FLOW_BAND_Y[lane],
            Math.ceil((prevBandBottom + WEEK_FLOW_BAND_GAP) / 16) * 16
          );
    let maxBottom = startY;
    for (const [col, list] of byCol) {
      let cursorY = startY;
      const ordered = list
        .slice()
        .sort(
          (a, b) =>
            (typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9) ||
            a.id.localeCompare(b.id)
        );
      for (const n of ordered) {
        const h = estimateWeekFlowNodeHeight(n, formulas, castEntries);
        positions[n.id] = {
          x: WEEK_FLOW_X0 + col * WEEK_FLOW_COL_WIDTH,
          y: cursorY,
        };
        maxBottom = Math.max(maxBottom, cursorY + h);
        cursorY += h + WEEK_FLOW_ROW_GAP;
      }
    }
    prevBandBottom = maxBottom;
  }
  return positions;
}
