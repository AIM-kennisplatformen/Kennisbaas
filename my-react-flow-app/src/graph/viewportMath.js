/**
 * React Flow viewport maths, reproduced for GraphCanvas (pure, unit-tested).
 *
 * Vocabulary (plans/g6-port-contract.md §1): a viewport is `{ x, y, zoom }`
 * with `screen = flow * zoom + { x, y }`, where "screen" is relative to the
 * canvas container's top-left corner.
 */

export const INFINITE_EXTENT = [[-Infinity, -Infinity], [Infinity, Infinity]];

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

const noNegativeZero = (value) => value || 0;

/**
 * d3-zoom's default `constrain`: keep the visible flow rectangle inside
 * `translateExtent`, centring the extent when the view is larger than it.
 * React Flow applies this to user gestures only (wheel, pinch, drag-pan), never
 * to programmatic `setViewport`/`fitView`.
 */
export function constrainViewport(viewport, size, translateExtent = INFINITE_EXTENT) {
  const { x, y, zoom } = viewport;
  const [[minX, minY], [maxX, maxY]] = translateExtent ?? INFINITE_EXTENT;
  const dx0 = (0 - x) / zoom - minX;
  const dx1 = (size.width - x) / zoom - maxX;
  const dy0 = (0 - y) / zoom - minY;
  const dy1 = (size.height - y) / zoom - maxY;
  const dx = dx1 > dx0 ? (dx0 + dx1) / 2 : Math.min(0, dx0) || Math.max(0, dx1);
  const dy = dy1 > dy0 ? (dy0 + dy1) / 2 : Math.min(0, dy0) || Math.max(0, dy1);
  return { x: x + zoom * dx, y: y + zoom * dy, zoom };
}

/** React Flow's `parsePadding`: a number is a fraction of the viewport extent. */
export function parsePadding(padding, extent) {
  if (typeof padding === 'number') return Math.floor((extent - extent / (1 + padding)) * 0.5);
  if (typeof padding === 'string' && padding.endsWith('px')) {
    const value = Number.parseFloat(padding);
    if (!Number.isNaN(value)) return Math.floor(value);
  }
  if (typeof padding === 'string' && padding.endsWith('%')) {
    const value = Number.parseFloat(padding);
    if (!Number.isNaN(value)) return Math.floor(extent * value * 0.01);
  }
  return 0;
}

function parsePaddings(padding, width, height) {
  if (typeof padding === 'string' || typeof padding === 'number') {
    const y = parsePadding(padding, height);
    const x = parsePadding(padding, width);
    return { top: y, right: x, bottom: y, left: x, x: x * 2, y: y * 2 };
  }
  if (padding && typeof padding === 'object') {
    const top = parsePadding(padding.top ?? padding.y ?? 0, height);
    const bottom = parsePadding(padding.bottom ?? padding.y ?? 0, height);
    const left = parsePadding(padding.left ?? padding.x ?? 0, width);
    const right = parsePadding(padding.right ?? padding.x ?? 0, width);
    return { top, right, bottom, left, x: left + right, y: top + bottom };
  }
  return { top: 0, right: 0, bottom: 0, left: 0, x: 0, y: 0 };
}

/** React Flow 12.8 `getViewportForBounds`, including asymmetric padding. */
export function getViewportForBounds(bounds, width, height, minZoom, maxZoom, padding) {
  const p = parsePaddings(padding, width, height);
  const xZoom = (width - p.x) / bounds.width;
  const yZoom = (height - p.y) / bounds.height;
  const zoom = clamp(Math.min(xZoom, yZoom), minZoom, maxZoom);
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const x = width / 2 - centerX * zoom;
  const y = height / 2 - centerY * zoom;
  const left = Math.floor(bounds.x * zoom + x);
  const top = Math.floor(bounds.y * zoom + y);
  const right = Math.floor(width - ((bounds.x + bounds.width) * zoom + x));
  const bottom = Math.floor(height - ((bounds.y + bounds.height) * zoom + y));
  const offset = {
    left: Math.min(left - p.left, 0),
    top: Math.min(top - p.top, 0),
    right: Math.min(right - p.right, 0),
    bottom: Math.min(bottom - p.bottom, 0),
  };
  return {
    x: x - offset.left + offset.right,
    y: y - offset.top + offset.bottom,
    zoom,
  };
}

/** Bounding box of `{x, y, width, height}` rectangles. */
export function getRectsBounds(rects) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const rect of rects) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function getOverlappingArea(a, b) {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return Math.ceil(xOverlap * yOverlap);
}

/**
 * Ids of the rectangles a marquee selects. React Flow's partial mode selects a
 * node as soon as the overlap area is positive; full mode needs the whole node.
 */
export function getNodeIdsInsideRect(rects, selectionRect, partially = true) {
  const ids = [];
  for (const rect of rects) {
    const overlap = getOverlappingArea(selectionRect, rect);
    const area = rect.width * rect.height;
    if ((partially && overlap > 0) || (!partially && overlap >= area)) ids.push(rect.id);
  }
  return ids;
}

/** Container-relative screen rectangle → flow rectangle. */
export function flowRectFromScreenRect(rect, viewport) {
  return {
    x: (rect.x - viewport.x) / viewport.zoom,
    y: (rect.y - viewport.y) / viewport.zoom,
    width: rect.width / viewport.zoom,
    height: rect.height / viewport.zoom,
  };
}

/** React Flow's `wheelDelta`: the base-2 exponent of one wheel zoom step. */
export function wheelZoomExponent(event, { isMac }) {
  const factor = event.ctrlKey && isMac ? 10 : 1;
  const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
  return -event.deltaY * unit * factor;
}

export function wheelZoomFactor(event, options) {
  return 2 ** wheelZoomExponent(event, options);
}

/**
 * React Flow `panOnScroll` (speed 0.5): the screen-space shift of the viewport
 * for one wheel event.
 */
export function panOnScrollDelta(event, { isMac, speed = 0.5 }) {
  const normalize = event.deltaMode === 1 ? 20 : 1;
  let deltaX = event.deltaX * normalize;
  let deltaY = event.deltaY * normalize;
  // Shift + wheel scrolls horizontally on Windows/Linux.
  if (!isMac && event.shiftKey) {
    deltaX = event.deltaY * normalize;
    deltaY = 0;
  }
  return { x: noNegativeZero(-deltaX * speed), y: noNegativeZero(-deltaY * speed) };
}

/** Zoom to `zoom` keeping the flow point under `point` (container coords) fixed. */
export function zoomAroundPoint(viewport, zoom, point) {
  const flowX = (point.x - viewport.x) / viewport.zoom;
  const flowY = (point.y - viewport.y) / viewport.zoom;
  return { x: point.x - flowX * zoom, y: point.y - flowY * zoom, zoom };
}

/**
 * Viewport `t` ∈ [0, 1] of the way from `from` to `to`: the flow point at the
 * container centre moves linearly while the zoom changes geometrically, which
 * reads as one smooth camera move. The ends are returned exactly.
 */
export function interpolateViewport(from, to, t, size) {
  if (t <= 0) return { ...from };
  if (t >= 1) return { ...to };
  const cx = size.width / 2;
  const cy = size.height / 2;
  const fromCenter = { x: (cx - from.x) / from.zoom, y: (cy - from.y) / from.zoom };
  const toCenter = { x: (cx - to.x) / to.zoom, y: (cy - to.y) / to.zoom };
  const zoom = from.zoom > 0 && to.zoom > 0
    ? from.zoom * (to.zoom / from.zoom) ** t
    : from.zoom + (to.zoom - from.zoom) * t;
  const centerX = fromCenter.x + (toCenter.x - fromCenter.x) * t;
  const centerY = fromCenter.y + (toCenter.y - fromCenter.y) * t;
  return { x: cx - centerX * zoom, y: cy - centerY * zoom, zoom };
}

export function viewportsEqual(a, b, epsilon = 1e-9) {
  return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon && Math.abs(a.zoom - b.zoom) <= epsilon;
}
