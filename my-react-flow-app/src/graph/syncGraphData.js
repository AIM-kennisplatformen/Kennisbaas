/**
 * Props → G6 data diff (plans/g6-port-contract.md §4). Pure: no G6, no DOM.
 *
 * `GraphCanvas` keeps the React-Flow-shaped `nodes`/`edges` arrays as the
 * model and G6 as a renderer. Every React commit it calls `syncGraphData` with
 * the previous and next arrays plus what it last wrote to G6 (`applied`), and
 * applies the returned calls before one `graph.draw()`.
 *
 * Edges are drawn as React Flow's default bezier (`flowBezierEdge.js`): they
 * leave and enter the cards perpendicular to the sides named by
 * `sourceHandle` / `targetHandle`, which `graphProjection.projectEdges`
 * re-chooses per geometry change.
 *
 * Coordinates: the model's `node.position` is the card's top-left corner
 * (React Flow); G6 positions a node by its centre. The html node therefore gets
 * `x = position.x + w/2`, `y = position.y + h/2` and `dx = -w/2`, `dy = -h/2`,
 * which puts the html container's top-left back on `position`.
 */

import { DEFAULT_CURVATURE, sideOfHandle } from './edgeGeometry';
import { FLOW_BEZIER_EDGE } from './flowBezierEdgeType';

export const DEFAULT_NODE_WIDTH = 160;
export const DEFAULT_NODE_HEIGHT = 80;

/** React Flow's default edge colour (`defaultMarkerColor` / edge stroke). */
const DEFAULT_EDGE_STROKE = '#b1b1b7';
/** React Flow's default `interactionWidth` is a 20 px invisible hit path. */
const EDGE_HIT_WIDTH = 18;
const LABEL_MAX_WIDTH = 100000;

const Z_INDEX_DEFAULT = 0;
const Z_INDEX_SELECTED = 1;
const Z_INDEX_DRAGGING = 2;

/** @returns {{ nodes: Map<string, object>, edges: Map<string, object> }} */
export function createAppliedState() {
  return { nodes: new Map(), edges: new Map() };
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * Size G6 uses for a node: the host's own measurement (the DOM is the truth),
 * then the model's `measured`, then explicit `width`/`height`, then 160 × 80.
 * Zero sizes (a detached or hidden host) are ignored.
 */
export function resolveNodeSize(node, hostSize) {
  const width = positiveNumber(hostSize?.width) ?? positiveNumber(node?.measured?.width)
    ?? positiveNumber(node?.width) ?? DEFAULT_NODE_WIDTH;
  const height = positiveNumber(hostSize?.height) ?? positiveNumber(node?.measured?.height)
    ?? positiveNumber(node?.height) ?? DEFAULT_NODE_HEIGHT;
  return { width, height };
}

function nodeZIndex(selected, dragging) {
  if (dragging) return Z_INDEX_DRAGGING;
  return selected ? Z_INDEX_SELECTED : Z_INDEX_DEFAULT;
}

function nodeRecord(node, size, dragging, override) {
  const position = override ?? node.position;
  const x = Number(position?.x ?? 0);
  const y = Number(position?.y ?? 0);
  const selected = node.selected === true;
  return {
    id: String(node.id),
    x: x + size.width / 2,
    y: y + size.height / 2,
    width: size.width,
    height: size.height,
    zIndex: nodeZIndex(selected, dragging),
    selected,
    dragging,
  };
}

function nodeStyle(record) {
  return {
    x: record.x,
    y: record.y,
    size: [record.width, record.height],
    dx: -record.width / 2,
    dy: -record.height / 2,
    zIndex: record.zIndex,
    // The html wrapper must not swallow clicks outside the card: the host div
    // inside it re-enables pointer events for the card itself.
    pointerEvents: 'none',
  };
}

function statesOf(selected) {
  return selected ? ['selected'] : [];
}

function parseFontSize(value, fallback) {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : fallback;
}

function parseDash(value) {
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parts = value.split(/[\s,]+/).map(Number).filter(Number.isFinite);
  return parts.length ? parts : undefined;
}

function arrowStyle(prefix, marker, fallbackColor, resolveColor) {
  if (!marker) return { [prefix]: false };
  const color = resolveColor(marker.color ?? fallbackColor);
  return {
    [prefix]: true,
    [`${prefix}Type`]: 'triangle',
    [`${prefix}Size`]: 8,
    [`${prefix}Fill`]: color,
    [`${prefix}Stroke`]: color,
  };
}

/**
 * G6 style for a React-Flow-shaped edge (what `graphProjection.projectEdges`
 * emits). `sourceHandle`/`targetHandle` pick the card sides the bezier leaves
 * and enters (React Flow's defaults without handles: bottom → top).
 */
export function edgeStyleOf(edge, { resolveColor, fontFamily }) {
  const stroke = resolveColor(edge.style?.stroke ?? DEFAULT_EDGE_STROKE);
  const labelText = edge.label == null ? '' : String(edge.label);
  const hasLabel = labelText.length > 0;
  const labelStyle = edge.labelStyle ?? {};
  const labelBgStyle = edge.labelBgStyle ?? {};
  const [padX, padY] = Array.isArray(edge.labelBgPadding) ? edge.labelBgPadding : [2, 4];
  const style = {
    sourceSide: sideOfHandle(edge.sourceHandle, 'bottom'),
    targetSide: sideOfHandle(edge.targetHandle, 'top'),
    curvature: DEFAULT_CURVATURE,
    stroke,
    lineWidth: Number(edge.style?.strokeWidth ?? 1),
    ...arrowStyle('endArrow', edge.markerEnd, stroke, resolveColor),
    ...arrowStyle('startArrow', edge.markerStart, stroke, resolveColor),
    label: hasLabel,
    labelText,
    labelFill: resolveColor(labelStyle.fill ?? '#222'),
    labelFontSize: parseFontSize(labelStyle.fontSize, 10),
    labelFontWeight: labelStyle.fontWeight ?? 'normal',
    labelFontFamily: fontFamily,
    labelOpacity: labelStyle.opacity ?? 1,
    labelPlacement: 'center',
    labelAutoRotate: false,
    labelOffsetX: 0,
    labelOffsetY: 0,
    labelMaxWidth: LABEL_MAX_WIDTH,
    labelTextAlign: 'center',
    labelTextBaseline: 'middle',
    labelBackground: hasLabel,
    labelBackgroundFill: resolveColor(labelBgStyle.fill ?? 'white'),
    labelBackgroundFillOpacity: labelBgStyle.fillOpacity ?? 1,
    labelBackgroundRadius: edge.labelBgBorderRadius ?? 2,
    labelPadding: [padY, padX, padY, padX],
    increasedLineWidthForHitTesting: EDGE_HIT_WIDTH,
    cursor: 'pointer',
  };
  const lineDash = parseDash(edge.style?.strokeDasharray);
  if (lineDash) style.lineDash = lineDash;
  if (edge.style?.opacity != null) style.opacity = Number(edge.style.opacity);
  return style;
}

function shallowPatch(previous, next) {
  const patch = {};
  let changed = false;
  for (const key of Object.keys(next)) {
    const a = previous?.[key];
    const b = next[key];
    const same = Array.isArray(a) && Array.isArray(b)
      ? a.length === b.length && a.every((value, index) => value === b[index])
      : a === b;
    if (!same) {
      patch[key] = b;
      changed = true;
    }
  }
  return changed ? patch : null;
}

function byId(items) {
  const map = new Map();
  if (!items) return map;
  for (const item of items) map.set(String(item.id), item);
  return map;
}

/**
 * @param {object} input
 * @param {object[]} input.nodes - next controlled nodes
 * @param {object[]} input.edges - next controlled edges
 * @param {object[]|null} input.prevNodes - nodes of the previous sync (identity shortcut)
 * @param {object[]|null} input.prevEdges
 * @param {{nodes: Map, edges: Map}} input.applied - what G6 currently holds (see createAppliedState)
 * @param {Map<string, {width: number, height: number}>} input.sizes - host measurements
 * @param {Set<string>} input.draggingIds - ids G6 is moving right now; their x/y are not written
 * @param {Map<string, {x: number, y: number}>|null} [input.positionOverrides] - positions a
 *   finished drag left on screen while the model has not answered yet
 * @param {Set<string>} input.selectedEdgeIds - GraphCanvas-internal edge selection
 * @param {(value: string) => string} input.resolveColor - resolves `var(--…)`
 * @param {string} input.fontFamily
 * @param {boolean} [input.force] - re-evaluate unchanged edge references (theme change)
 */
export function syncGraphData({
  nodes,
  edges,
  prevNodes,
  prevEdges,
  applied,
  sizes,
  draggingIds,
  positionOverrides = null,
  selectedEdgeIds,
  resolveColor,
  fontFamily,
  force = false,
}) {
  const result = {
    addNodes: [],
    updateNodes: [],
    removeNodeIds: [],
    addEdges: [],
    updateEdges: [],
    removeEdgeIds: [],
    stateChanges: {},
    applied: { nodes: new Map(), edges: new Map() },
  };

  const previousNodes = byId(prevNodes);
  for (const node of nodes) {
    const id = String(node.id);
    if (result.applied.nodes.has(id)) continue; // duplicate ids: first wins, like a Map
    const current = applied.nodes.get(id);
    const isDragging = draggingIds.has(id) || node.dragging === true;
    const size = resolveNodeSize(node, sizes.get(id));
    if (current && previousNodes.get(id) === node && current.width === size.width
      && current.height === size.height && current.dragging === isDragging) {
      result.applied.nodes.set(id, current);
      continue;
    }
    const record = nodeRecord(node, size, isDragging, positionOverrides?.get(id));
    if (!current) {
      result.addNodes.push({ id, type: 'html', style: nodeStyle(record), states: statesOf(record.selected) });
      result.applied.nodes.set(id, record);
      continue;
    }
    if (draggingIds.has(id)) {
      // G6 owns the position while it drags this node.
      record.x = current.x;
      record.y = current.y;
    }
    const patch = {};
    if (record.x !== current.x) patch.x = record.x;
    if (record.y !== current.y) patch.y = record.y;
    if (record.width !== current.width || record.height !== current.height) {
      Object.assign(patch, {
        x: record.x, y: record.y, size: [record.width, record.height], dx: -record.width / 2, dy: -record.height / 2,
      });
    }
    if (record.zIndex !== current.zIndex) patch.zIndex = record.zIndex;
    if (Object.keys(patch).length) result.updateNodes.push({ id, style: patch });
    if (record.selected !== current.selected) result.stateChanges[id] = statesOf(record.selected);
    result.applied.nodes.set(id, record);
  }
  for (const id of applied.nodes.keys()) {
    if (!result.applied.nodes.has(id)) result.removeNodeIds.push(id);
  }

  const previousEdges = byId(prevEdges);
  for (const edge of edges) {
    const id = String(edge.id);
    if (result.applied.edges.has(id)) continue;
    const source = String(edge.source);
    const target = String(edge.target);
    // React Flow does not render an edge whose endpoint is not rendered.
    if (!result.applied.nodes.has(source) || !result.applied.nodes.has(target)) continue;
    const current = applied.edges.get(id);
    const selected = selectedEdgeIds.has(id) || edge.selected === true;
    if (!force && current && previousEdges.get(id) === edge && current.selected === selected
      && current.source === source && current.target === target) {
      result.applied.edges.set(id, current);
      continue;
    }
    const record = { id, source, target, selected, style: edgeStyleOf(edge, { resolveColor, fontFamily }) };
    if (!current) {
      result.addEdges.push({ id, source, target, type: FLOW_BEZIER_EDGE, style: record.style, states: statesOf(selected) });
      result.applied.edges.set(id, record);
      continue;
    }
    const update = { id };
    if (current.source !== source || current.target !== target) Object.assign(update, { source, target });
    const stylePatch = shallowPatch(current.style, record.style);
    if (stylePatch) update.style = stylePatch;
    if (Object.keys(update).length > 1) result.updateEdges.push(update);
    if (current.selected !== selected) result.stateChanges[id] = statesOf(selected);
    result.applied.edges.set(id, record);
  }
  for (const id of applied.edges.keys()) {
    if (!result.applied.edges.has(id)) result.removeEdgeIds.push(id);
  }

  return result;
}
