/**
 * Deterministic, React-free dialogue-tree layout.
 *
 * The whiteboard reads like a screenplay: a beat sequence runs **downward** and
 * every fork (choice option, `if`/`elif`/`else` branch) opens a **lane to the
 * right**. Lanes are packed side by side using each lane's true recursive
 * bounding width (Reingold-Tilford thinking, flattened for a staircase tree),
 * so sibling branches never share a column and no card is ever dropped on top
 * of another. Because a chain step reserves the full height of the deepest lane
 * it spawns, nested wires fan out instead of crossing back through intermediate
 * dialogue cards.
 *
 * Everything here is pure arithmetic on boxes: `src/studio` may import it, and
 * unit tests can assert zero overlap without a DOM or React Flow.
 */

/** Minimum clear space between two sibling lanes (choice options / branches). */
export const SIBLING_GAP_X = 96;
/** Minimum clear space between two sequential beats in the same chain. */
export const SEQUENCE_GAP_Y = 110;
/**
 * Space between a fork card and the lanes it opens. Wide enough to hold an edge
 * pill badge with clearance on both sides, so wire labels never sit on a card.
 */
export const PARENT_TO_LANE_GAP_X = 120;
/** A fork with an empty body still gets a stub so its handle is reachable. */
export const EMPTY_LANE_WIDTH = 168;
export const EMPTY_LANE_HEIGHT = 58;
/**
 * Dedicated vertical corridor for cross-section `=> target` wires: how far right
 * of a section's last card the first corridor runs, and how much each additional
 * parallel jump is offset so corridors never share a line.
 */
export const JUMP_CHANNEL_OFFSET = 96;
export const JUMP_CHANNEL_WIDTH = 40;
/** Auto-fit clamp so a small script is never microscopic or blown up. */
export const FIT_ZOOM_MIN = 0.65;
export const FIT_ZOOM_MAX = 1.0;

export interface LayoutNode {
  /** Canvas node id (beat uid, or `title_<sectionUid>`). */
  id: string;
  width: number;
  height: number;
  /**
   * Forks hanging off this node. Each entry becomes its own vertical lane,
   * ordered left to right, keyed by the source handle it wires from
   * (`option-0`, `branch-1`, ...).
   */
  lanes?: readonly (readonly LayoutNode[])[];
}

export interface PlacedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Marker for an internal empty-fork reservation, never a rendered card. */
export const STUB_MARKER = "__reserved__";

export interface ChainLayout {
  /** id -> placed box for every node in the chain (nested lanes included). */
  boxes: Map<string, PlacedBox>;
  /** Bounding box of the real cards only (stubs excluded). */
  bounds: Bounds;
  /**
   * Bounding box including the reserved stub columns of empty forks, so a
   * section never advances so far that the next lane's unwired `option-N`
   * handle has nowhere to point.
   */
  extent: Bounds;
  /** x where this chain's lanes start (used to keep sibling columns aligned). */
  laneX: number;
}

function unionBounds(boxes: Iterable<PlacedBox>): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Public helper: bounding box of an arbitrary set of placed boxes. */
export function boundsOf(boxes: Iterable<PlacedBox>): Bounds {
  return unionBounds(boxes);
}

/** `true` when an internal stub reservation, not a real card. */
export function isStubKey(id: string): boolean {
  return id.includes(STUB_MARKER);
}

/**
 * Lays out one sequence of beats.
 *
 * @param chain ordered beats; each may fork into lanes
 * @param x     left edge of this chain's column
 * @param y     top edge where the first beat starts
 */
export function layoutChain(
  chain: readonly LayoutNode[],
  x = 0,
  y = 0
): ChainLayout {
  if (chain.length === 0) {
    return {
      boxes: new Map(),
      bounds: { x, y, width: 0, height: 0 },
      extent: { x, y, width: 0, height: 0 },
      laneX: x,
    };
  }

  const boxes = new Map<string, PlacedBox>();
  // The column every node in this chain shares: wide enough for the widest card
  // so a later, narrower sibling's lanes never land under an earlier card.
  const columnWidth = Math.max(...chain.map((node) => node.width));
  const laneX = x + columnWidth + PARENT_TO_LANE_GAP_X;
  let cursorY = y;

  for (const node of chain) {
    boxes.set(node.id, { x, y: cursorY, width: node.width, height: node.height });

    const lanes = node.lanes ?? [];
    let laneBottom = cursorY + node.height;
    let laneCursorX = laneX;

    for (const lane of lanes) {
      const laid = layoutChain(lane, laneCursorX, cursorY);
      for (const [id, box] of laid.boxes) {
        boxes.set(id, box);
      }
      if (laid.boxes.size === 0) {
        // Empty fork (a fresh `- Option` with no beats yet): reserve a stub column
        // so sibling handles stay reachable and the next lane never shifts left
        // when the writer fills it in.
        const stub: PlacedBox = {
          x: laneCursorX,
          y: cursorY,
          width: EMPTY_LANE_WIDTH,
          height: EMPTY_LANE_HEIGHT,
        };
        boxes.set(`${node.id}::${STUB_MARKER}@${stub.x},${stub.y}`, stub);
        laneBottom = Math.max(laneBottom, stub.y + stub.height);
        laneCursorX = stub.x + stub.width + SIBLING_GAP_X;
        continue;
      }
      const laidRight = Math.max(
        laid.bounds.x + laid.bounds.width,
        laid.extent.x + laid.extent.width
      );
      laneBottom = Math.max(laneBottom, laid.extent.y + laid.extent.height);
      // Next sibling lane starts right after everything this lane reserved,
      // including the columns its own nested empty forks hold.
      laneCursorX = laidRight + SIBLING_GAP_X;
    }

    // Reserve the whole vertical footprint of the fork before the next beat.
    cursorY = Math.max(cursorY + node.height, laneBottom) + SEQUENCE_GAP_Y;
  }

  const bounds = unionBounds(
    [...boxes.entries()].filter(([id]) => !isStubKey(id)).map(([, box]) => box)
  );
  return { boxes, bounds, extent: unionBounds([...boxes.values()]), laneX };
}

/** Lays out several chains side by side (e.g. two files on one board). */
export function layoutLanes(
  lanes: readonly (readonly LayoutNode[])[],
  origin: { x: number; y: number } = { x: 0, y: 0 },
  gapX: number = SIBLING_GAP_X
): { boxes: Map<string, PlacedBox>; bounds: Bounds; laneX: number } {
  const boxes = new Map<string, PlacedBox>();
  let cursorX = origin.x;
  for (const lane of lanes) {
    const laid = layoutChain(lane, cursorX, origin.y);
    for (const [id, box] of laid.boxes) {
      if (!isStubKey(id)) {
        boxes.set(id, box);
      }
    }
    cursorX =
      Math.max(
        cursorX,
        laid.extent.x + laid.extent.width,
        laid.bounds.x + laid.bounds.width
      ) + gapX;
  }
  return { boxes, bounds: unionBounds(boxes.values()), laneX: cursorX };
}

/** Axis-aligned overlap test between two placed boxes (true = cards collide). */
export function aabbOverlap(a: PlacedBox, b: PlacedBox): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/**
 * Every colliding pair among the real (non-stub) boxes. An empty array is the
 * layout engine's contract: the canvas must never render two overlapping cards.
 */
export function overlappingPairs(
  boxes: ReadonlyMap<string, PlacedBox>
): [string, string][] {
  const entries = [...boxes.entries()].filter(([id]) => !isStubKey(id));
  const out: [string, string][] = [];
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      if (aabbOverlap(entries[i]![1], entries[j]![1])) {
        out.push([entries[i]![0], entries[j]![0]]);
      }
    }
  }
  return out;
}

/**
 * Zoom that frames `bounds` inside a viewport, clamped to
 * [FIT_ZOOM_MIN, FIT_ZOOM_MAX] so a short script stays readable and a huge one
 * never renders cards as specks.
 */
export function fitZoomForBounds(
  bounds: Bounds,
  viewport: { width: number; height: number },
  padding = 0.12
): number {
  if (viewport.width <= 0 || viewport.height <= 0) return FIT_ZOOM_MIN;
  const innerW = Math.max(1, viewport.width * (1 - padding * 2));
  const innerH = Math.max(1, viewport.height * (1 - padding * 2));
  const w = Math.max(1, bounds.width);
  const h = Math.max(1, bounds.height);
  const raw = Math.min(innerW / w, innerH / h);
  // The band is a ceiling, not a floor: a tree that needs less than
  // `FIT_ZOOM_MIN` to be framed entirely is zoomed out anyway, because hiding
  // whole sections past the viewport is worse than small cards. Small scripts
  // (a fresh `+ Script`) land inside 0.65–1.0 regardless.
  return Math.min(FIT_ZOOM_MAX, raw);
}

/** Centre point of a placed box — the camera target for TOC teleporting. */
export function boxCenter(box: PlacedBox): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
