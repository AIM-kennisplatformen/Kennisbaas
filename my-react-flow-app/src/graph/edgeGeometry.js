/**
 * React Flow's default (bezier) edge geometry, reproduced for the G6 canvas.
 * Pure; `flowBezierEdge.js` feeds it the live card rectangles.
 *
 * An edge leaves the source card perpendicular to the side of its
 * `sourceHandle` and enters the target card perpendicular to the side of its
 * `targetHandle`, both anchored at the middle of that side
 * (`@xyflow/system` `getBezierPath` / `getControlWithCurvature`).
 */

export const DEFAULT_CURVATURE = 0.25;
const SIDES = new Set(['top', 'right', 'bottom', 'left']);

/** `'right'` → right, `'target-left'` → left; anything else → `fallback`. */
export function sideOfHandle(handleId, fallback) {
  if (typeof handleId !== 'string') return fallback;
  const side = handleId.startsWith('target-') ? handleId.slice('target-'.length) : handleId;
  return SIDES.has(side) ? side : fallback;
}

/** Middle of one side of a `{x, y, width, height}` rectangle. */
export function sideCenter(rect, side) {
  switch (side) {
    case 'top': return { x: rect.x + rect.width / 2, y: rect.y };
    case 'right': return { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
    case 'bottom': return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
    case 'left': return { x: rect.x, y: rect.y + rect.height / 2 };
    default: return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }
}

/** React Flow `calculateControlOffset`: forward half the gap, backwards a √-bulge. */
export function calculateControlOffset(distance, curvature) {
  if (distance >= 0) return 0.5 * distance;
  return curvature * 25 * Math.sqrt(-distance);
}

/** React Flow `getControlWithCurvature` for the endpoint `point` on `side`. */
function controlPoint(point, side, other, curvature) {
  switch (side) {
    case 'left': return { x: point.x - calculateControlOffset(point.x - other.x, curvature), y: point.y };
    case 'right': return { x: point.x + calculateControlOffset(other.x - point.x, curvature), y: point.y };
    case 'top': return { x: point.x, y: point.y - calculateControlOffset(point.y - other.y, curvature) };
    case 'bottom': return { x: point.x, y: point.y + calculateControlOffset(other.y - point.y, curvature) };
    default: return { ...point };
  }
}

/**
 * The four points of the cubic bezier from `source` (rect) on `sourceSide` to
 * `target` (rect) on `targetSide`.
 */
export function getBezierEdgePoints({ source, sourceSide, target, targetSide, curvature = DEFAULT_CURVATURE }) {
  const sourcePoint = sideCenter(source, sourceSide);
  const targetPoint = sideCenter(target, targetSide);
  return {
    sourcePoint,
    sourceControl: controlPoint(sourcePoint, sourceSide, targetPoint, curvature),
    targetControl: controlPoint(targetPoint, targetSide, sourcePoint, curvature),
    targetPoint,
  };
}
