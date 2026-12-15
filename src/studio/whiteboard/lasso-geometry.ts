export interface Point2D {
  x: number;
  y: number;
}

export interface RectNode {
  id: string;
  position: Point2D;
  width?: number;
  height?: number;
}

/** Standard even-odd ray-casting point-in-polygon check. */
export function isPointInPolygon(
  point: Point2D,
  polygon: readonly Point2D[]
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i]!;
    const pj = polygon[j]!;
    const intersect =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y || 1e-9) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Rejects tiny clicks/jitter (< 8px span) so normal clicks don't lasso-select. */
export function isLassoSignificant(points: readonly Point2D[]): boolean {
  if (points.length < 3) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return maxX - minX >= 8 || maxY - minY >= 8;
}

function segmentsIntersect(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
    (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
}

function rectIntersectsPolygon(
  x: number,
  y: number,
  w: number,
  h: number,
  polygon: readonly Point2D[]
): boolean {
  if (polygon.length < 3) return false;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const samples: Point2D[] = [
    { x: cx, y: cy },
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  if (samples.some((pt) => isPointInPolygon(pt, polygon))) {
    return true;
  }
  // Check if any polygon vertex is inside the rect
  for (const p of polygon) {
    if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) {
      return true;
    }
  }
  // Check if any polygon edge crosses any rect edge
  const edges: [Point2D, Point2D][] = [
    [samples[1]!, samples[2]!],
    [samples[2]!, samples[3]!],
    [samples[3]!, samples[4]!],
    [samples[4]!, samples[1]!],
  ];
  for (let i = 0; i < polygon.length; i++) {
    const p1 = polygon[i]!;
    const p2 = polygon[(i + 1) % polygon.length]!;
    for (const [r1, r2] of edges) {
      if (segmentsIntersect(p1, p2, r1, r2)) return true;
    }
  }
  return false;
}

/** Returns IDs of nodes whose bounding box intersects or sits inside `polygon`. */
export function findNodesInLasso(
  nodes: readonly RectNode[],
  polygon: readonly Point2D[]
): string[] {
  if (!isLassoSignificant(polygon)) return [];
  const matched: string[] = [];
  for (const node of nodes) {
    const w = node.width ?? 240;
    const h = node.height ?? 100;
    if (rectIntersectsPolygon(node.position.x, node.position.y, w, h, polygon)) {
      matched.push(node.id);
    }
  }
  return matched;
}
