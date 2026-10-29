import type { Locator, Page } from '@playwright/test';

/**
 * Graph canvas helpers (AntV G6).
 *
 * The editor and the public site render through `src/graph/GraphCanvas.jsx`
 * (plans/g6-port-contract.md §6–§7). Node cards are React DOM inside G6 html
 * nodes; edges, edge labels, the viewport and empty-canvas hit testing live on
 * a `<canvas>`. Tests therefore read the viewport and edges from the globals
 * GraphCanvas exposes (`window.__graphApi`, `window.__graph`) instead of from
 * DOM transforms or SVG elements, which no longer exist.
 *
 * Every reader fails closed: a missing or detached graph throws instead of
 * returning an identity viewport or an empty edge list.
 */

// ─────────────────────────────────────────────────
// DOM contract (plans/g6-port-contract.md §6)
// ─────────────────────────────────────────────────

/** The GraphCanvas root element. */
export const GRAPH_CANVAS = '[data-testid="graph-canvas"]';
/** The GraphCanvas root once its first draw completed. */
export const GRAPH_CANVAS_READY = '[data-testid="graph-canvas"][data-graph-ready="true"]';
/** The main-layer `<canvas>` G6 renders into; a hit on it is a hit on empty canvas or an edge. */
export const GRAPH_PANE = '[data-testid="graph-pane"]';
/** A node host element (one per node; the card renders inside it). */
export const GRAPH_NODE = '[data-graph-node]';
/** A selected node host. */
export const SELECTED_GRAPH_NODE = '[data-graph-node][data-selected="true"]';
/** A connection handle on a card. */
export const GRAPH_HANDLE = '[data-handle]';
export const SOURCE_HANDLE = '[data-handle][data-handle-type="source"]';
export const TARGET_HANDLE = '[data-handle][data-handle-type="target"]';
/** The SVG overlay drawn while a connection drag is active. */
export const CONNECTION_PREVIEW = '[data-testid="connection-preview"]';
/** The DOM marquee drawn during a selection drag. */
export const SELECTION_BOX = '[data-testid="selection-box"]';
/** Zoom/fit buttons rendered by `<GraphCanvas controls>` (public site). */
export const GRAPH_CONTROLS = '[data-testid="graph-controls"]';

export function graphNodeSelector(id: string): string {
  return `${GRAPH_NODE}[data-id="${id}"]`;
}

export function sourceHandleSelector(handleId: string): string {
  return `${SOURCE_HANDLE}[data-handleid="${handleId}"]`;
}

export function targetHandleSelector(handleId: string): string {
  return `${TARGET_HANDLE}[data-handleid="${handleId}"]`;
}

// ─────────────────────────────────────────────────
// Browser globals exposed by GraphCanvas
// ─────────────────────────────────────────────────

/** Viewport in flow semantics: `screen = flow * zoom + { x, y }`, relative to the canvas. */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** The model node GraphCanvas received as a prop (not G6's datum). */
export interface GraphModelNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  selected?: boolean;
  dragging?: boolean;
  measured?: { width: number; height: number };
  width?: number;
  height?: number;
  data?: Record<string, unknown>;
}

export interface GraphModelEdge {
  id: string;
  source: string;
  target: string;
  label?: unknown;
}

/** The subset of the §7 `GraphApi` the E2E suite calls. */
export interface E2EGraphApi {
  isAttached(): boolean;
  getViewport(): Viewport;
  screenToFlowPosition(point: ScreenPoint): ScreenPoint;
  flowToScreenPosition(point: ScreenPoint): ScreenPoint;
  getNodes(): GraphModelNode[];
  getNode(id: string): GraphModelNode | undefined;
  getEdges(): GraphModelEdge[];
  getEdgeLabelScreenPosition(edgeId: string): ScreenPoint | null;
}

/** The subset of the G6 `Graph` instance the E2E suite reads. */
export interface E2EGraphInstance {
  getEdgeData(): Array<{ id?: string; source: string; target: string }>;
  getNodeData(): Array<{ id: string }>;
}

declare global {
  interface Window {
    /** G6 `Graph` of the most recently mounted GraphCanvas; cleared on unmount. */
    __graph?: E2EGraphInstance | null;
    /** Its api object (contract §7); cleared on unmount. */
    __graphApi?: E2EGraphApi | null;
  }
}

// ─────────────────────────────────────────────────
// Pure helpers (unit-tested in tests/unit/graphViewport.test.js)
// ─────────────────────────────────────────────────

export interface ViewportTolerance {
  position: number;
  zoom: number;
}

/** Contract §7 precision for "ends exactly on the requested viewport". */
export const VIEWPORT_TOLERANCE: ViewportTolerance = { position: 0.5, zoom: 0.001 };
export const EXACT_VIEWPORT: ViewportTolerance = { position: 0, zoom: 0 };

/** Validate a viewport read from the browser; never invent an identity value. */
export function parseViewport(value: unknown): Viewport {
  if (typeof value === 'object' && value !== null) {
    const { x, y, zoom } = value as Record<string, unknown>;
    if (
      typeof x === 'number' && Number.isFinite(x)
      && typeof y === 'number' && Number.isFinite(y)
      && typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0
    ) {
      return { x, y, zoom };
    }
  }
  throw new Error(`Invalid graph viewport: ${JSON.stringify(value)}`);
}

export function viewportsEqual(
  a: Viewport,
  b: Viewport,
  tolerance: ViewportTolerance = VIEWPORT_TOLERANCE,
): boolean {
  return Math.abs(a.x - b.x) <= tolerance.position
    && Math.abs(a.y - b.y) <= tolerance.position
    && Math.abs(a.zoom - b.zoom) <= tolerance.zoom;
}

export interface FractionRange {
  from: number;
  to: number;
  step: number;
}

/**
 * Points of a box sampled at fractional offsets, row by row (y outer, x inner),
 * inclusive of `to` up to floating-point accumulation — the same order the
 * empty-canvas scans have always used.
 */
export function fractionGridPoints(
  box: { x: number; y: number; width: number; height: number },
  xRange: FractionRange,
  yRange: FractionRange,
): ScreenPoint[] {
  if (xRange.step <= 0 || yRange.step <= 0) throw new Error('Grid steps must be positive');
  const points: ScreenPoint[] = [];
  for (let fy = yRange.from; fy <= yRange.to; fy += yRange.step) {
    for (let fx = xRange.from; fx <= xRange.to; fx += xRange.step) {
      points.push({ x: box.x + box.width * fx, y: box.y + box.height * fy });
    }
  }
  return points;
}

// ─────────────────────────────────────────────────
// Viewport
// ─────────────────────────────────────────────────

type BrowserRead<T> = { ok: true; value: T } | { ok: false; reason: string };

async function readViewport(page: Page): Promise<BrowserRead<unknown>> {
  return page.evaluate(() => {
    const api = window.__graphApi;
    if (!api) return { ok: false as const, reason: 'window.__graphApi is not set (no GraphCanvas is mounted)' };
    if (!api.isAttached()) return { ok: false as const, reason: 'window.__graphApi is not attached to a G6 graph' };
    return { ok: true as const, value: api.getViewport() };
  });
}

/** The current viewport of the mounted GraphCanvas, in flow semantics. */
export async function getViewport(page: Page): Promise<Viewport> {
  const read = await readViewport(page);
  if (!read.ok) throw new Error(`Cannot read the graph viewport: ${read.reason}`);
  return parseViewport(read.value);
}

export interface StableViewportOptions {
  timeout?: number;
  intervalMs?: number;
  /** Consecutive equal reads after the first one. */
  requiredStableReads?: number;
  tolerance?: ViewportTolerance;
  description?: string;
}

/**
 * Poll the api viewport until it stops changing. A read while the graph is
 * detached counts as unstable; the wait throws when the timeout expires.
 */
export async function waitForStableViewport(page: Page, options: StableViewportOptions = {}): Promise<Viewport> {
  const {
    timeout = 2000,
    intervalMs = 100,
    requiredStableReads = 3,
    tolerance = VIEWPORT_TOLERANCE,
    description = 'Graph viewport',
  } = options;
  const start = Date.now();
  let previous: Viewport | null = null;
  let stableReads = 0;
  let lastReason = 'no read completed';

  for (;;) {
    const read = await readViewport(page);
    if (read.ok) {
      const current = parseViewport(read.value);
      if (previous !== null && viewportsEqual(previous, current, tolerance)) {
        stableReads += 1;
        if (stableReads >= requiredStableReads) return current;
      } else {
        stableReads = 0;
      }
      previous = current;
      lastReason = `last viewport ${JSON.stringify(current)}`;
    } else {
      previous = null;
      stableReads = 0;
      lastReason = read.reason;
    }
    if (Date.now() - start >= timeout) break;
    await page.waitForTimeout(intervalMs);
  }

  throw new Error(`${description} did not stabilize within ${timeout}ms (${lastReason})`);
}

/**
 * Wait for a viewport animation (fitView, setViewport with duration, layout
 * focus) to finish: three consecutive reads 100 ms apart within ±0.5 px and
 * ±0.001 zoom. Throws when the timeout expires first.
 */
export async function waitForAnimationComplete(page: Page, timeout = 2000): Promise<void> {
  await waitForStableViewport(page, {
    timeout,
    intervalMs: 100,
    requiredStableReads: 3,
    tolerance: VIEWPORT_TOLERANCE,
    description: 'Graph viewport animation',
  });
}

// ─────────────────────────────────────────────────
// Empty-canvas hit testing
// ─────────────────────────────────────────────────

/** Half-size of the square around a point that must show no canvas drawing (edges, edge labels). */
export const EMPTY_CANVAS_CLEARANCE_PX = 12;

export interface EmptyCanvasOptions {
  /**
   * The point and its four neighbours at this distance must all hit the pane
   * (no node card, panel or control above the canvas). 0 checks the point only.
   */
  margin?: number;
  /** Half-size of the square that must be fully transparent on the pane canvas. */
  clearance?: number;
}

/**
 * Return the first candidate (client coordinates) that is empty canvas.
 *
 * Edges have no DOM, so `elementFromPoint` alone cannot tell an edge from
 * empty canvas: both return the `<canvas>`. A point therefore counts as empty
 * only when (1) the point and its margin neighbours hit `[data-testid="graph-pane"]`
 * and (2) every pane pixel in a square around it is fully transparent, i.e. no
 * edge stroke, arrow, label or halo is drawn there. G6 draws edges and their
 * labels on this main layer and keeps it transparent elsewhere; a background
 * colour or grid lives on a separate background-layer canvas.
 */
export async function findEmptyCanvasPoint(
  page: Page,
  candidates: ScreenPoint[],
  options: EmptyCanvasOptions = {},
): Promise<ScreenPoint | null> {
  const margin = options.margin ?? 0;
  const clearance = options.clearance ?? EMPTY_CANVAS_CLEARANCE_PX;
  const result = await page.evaluate(({ points, neighbourMargin, halfSize }) => {
    const pane = document.querySelector('[data-testid="graph-pane"]');
    if (!(pane instanceof HTMLCanvasElement)) {
      return { ok: false as const, reason: '[data-testid="graph-pane"] is not a mounted <canvas>' };
    }
    const context = pane.getContext('2d');
    if (!context) return { ok: false as const, reason: 'The graph pane canvas has no 2D context to inspect' };
    const rect = pane.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { ok: false as const, reason: 'The graph pane has no size' };
    const scaleX = pane.width / rect.width;
    const scaleY = pane.height / rect.height;

    const hitsPane = (x: number, y: number) => document.elementFromPoint(x, y) === pane;
    const domClear = (x: number, y: number) => hitsPane(x, y) && (neighbourMargin === 0 || (
      hitsPane(x - neighbourMargin, y) && hitsPane(x + neighbourMargin, y)
      && hitsPane(x, y - neighbourMargin) && hitsPane(x, y + neighbourMargin)
    ));
    const pixelsClear = (x: number, y: number) => {
      const left = Math.floor((x - halfSize - rect.left) * scaleX);
      const top = Math.floor((y - halfSize - rect.top) * scaleY);
      const width = Math.ceil(2 * halfSize * scaleX) + 1;
      const height = Math.ceil(2 * halfSize * scaleY) + 1;
      if (left < 0 || top < 0 || left + width > pane.width || top + height > pane.height) return false;
      const { data } = context.getImageData(left, top, width, height);
      for (let alpha = 3; alpha < data.length; alpha += 4) {
        if (data[alpha] !== 0) return false;
      }
      return true;
    };

    for (const point of points) {
      if (domClear(point.x, point.y) && pixelsClear(point.x, point.y)) {
        return { ok: true as const, point };
      }
    }
    return { ok: true as const, point: null };
  }, { points: candidates, neighbourMargin: margin, halfSize: clearance });

  if (!result.ok) throw new Error(`Cannot hit-test the graph canvas: ${result.reason}`);
  return result.point;
}

/** True when the point hits the pane `<canvas>` itself (no DOM above it). */
export async function isPaneAt(page: Page, point: ScreenPoint): Promise<boolean> {
  return page.evaluate(({ x, y }) => {
    const pane = document.querySelector('[data-testid="graph-pane"]');
    return pane !== null && document.elementFromPoint(x, y) === pane;
  }, point);
}

// ─────────────────────────────────────────────────
// Viewport gestures (interaction matrix, contract §3)
// ─────────────────────────────────────────────────

/**
 * Zoom around a point with Ctrl + wheel. A plain wheel pans the graph.
 * Positive `deltaY` zooms out.
 */
export async function zoomViewport(
  page: Page,
  deltaY: number,
  centerX?: number,
  centerY?: number,
): Promise<void> {
  const box = await page.locator(GRAPH_CANVAS).boundingBox();
  if (!box) throw new Error('Could not find the graph canvas');

  await page.mouse.move(centerX ?? box.x + box.width / 2, centerY ?? box.y + box.height / 2);
  await page.keyboard.down('Control');
  try {
    await page.mouse.wheel(0, deltaY);
  } finally {
    await page.keyboard.up('Control');
  }
}

/**
 * Pan with a middle-button drag that starts on empty canvas. A plain
 * left-drag on empty canvas draws a selection marquee instead.
 */
export async function panViewport(page: Page, deltaX: number, deltaY: number): Promise<void> {
  const box = await page.locator(GRAPH_CANVAS).boundingBox();
  if (!box) throw new Error('Could not find the graph canvas');
  const start = await findEmptyCanvasPoint(
    page,
    fractionGridPoints(box, { from: 0.1, to: 0.9, step: 0.1 }, { from: 0.1, to: 0.9, step: 0.1 }),
  );
  if (!start) throw new Error('No empty canvas point is available to start a pan');

  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(start.x + deltaX, start.y + deltaY, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
}

// ─────────────────────────────────────────────────
// Nodes
// ─────────────────────────────────────────────────

/** A node's model position (top-left, flow coordinates) as GraphCanvas received it. */
export async function getNodeFlowPosition(page: Page, nodeId: string): Promise<{ x: number; y: number }> {
  const read = await page.evaluate((id) => {
    const api = window.__graphApi;
    if (!api?.isAttached()) return { ok: false as const, reason: 'window.__graphApi is not attached' };
    const node = api.getNode(id);
    if (!node) return { ok: false as const, reason: `GraphCanvas has no node ${id}` };
    return { ok: true as const, value: { x: node.position.x, y: node.position.y } };
  }, nodeId);
  if (!read.ok) throw new Error(`Cannot read the position of node ${nodeId}: ${read.reason}`);
  return read.value;
}

/** Assert that some part of a node card intersects the browser viewport. */
export async function expectNodeInViewport(page: Page, node: Locator): Promise<void> {
  const box = await node.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error('Cannot measure the node or the browser viewport');
  const isVisible = box.x + box.width > 0
    && box.y + box.height > 0
    && box.x < viewport.width
    && box.y < viewport.height;
  if (!isVisible) throw new Error(`Node is outside the browser viewport: ${JSON.stringify(box)}`);
}

// ─────────────────────────────────────────────────
// Edges (no DOM: read the G6 graph instance)
// ─────────────────────────────────────────────────

export interface RenderedEdge {
  id: string;
  source: string;
  target: string;
}

/** Every edge G6 currently holds for the mounted GraphCanvas. */
export async function getRenderedEdges(page: Page): Promise<RenderedEdge[]> {
  const read = await page.evaluate(() => {
    const graph = window.__graph;
    if (!graph) return { ok: false as const, reason: 'window.__graph is not set (no GraphCanvas is mounted)' };
    return {
      ok: true as const,
      value: graph.getEdgeData().map((edge) => ({
        id: String(edge.id ?? ''),
        source: String(edge.source),
        target: String(edge.target),
      })),
    };
  });
  if (!read.ok) throw new Error(`Cannot read rendered edges: ${read.reason}`);
  return read.value;
}

export async function getRenderedEdgeCount(page: Page): Promise<number> {
  return (await getRenderedEdges(page)).length;
}

/** Whether G6 renders an edge between the two nodes, in either direction unless `directed`. */
export async function renderedEdgeExists(
  page: Page,
  sourceId: string,
  targetId: string,
  { directed = false }: { directed?: boolean } = {},
): Promise<boolean> {
  const edges = await getRenderedEdges(page);
  return edges.some((edge) => (edge.source === sourceId && edge.target === targetId)
    || (!directed && edge.source === targetId && edge.target === sourceId));
}

/** Client coordinates of an edge label's centre (or the edge midpoint when unlabeled). */
export async function getEdgeLabelScreenPosition(page: Page, edgeId: string): Promise<ScreenPoint> {
  const read = await page.evaluate((id) => {
    const api = window.__graphApi;
    if (!api?.isAttached()) return { ok: false as const, reason: 'window.__graphApi is not attached' };
    const point = api.getEdgeLabelScreenPosition(id);
    if (!point) return { ok: false as const, reason: `GraphCanvas has no rendered edge ${id}` };
    return { ok: true as const, value: point };
  }, edgeId);
  if (!read.ok) throw new Error(`Cannot locate the label of edge ${edgeId}: ${read.reason}`);
  return read.value;
}

/** Click an edge label. Labels are drawn on the canvas, so the click goes to its coordinates. */
export async function clickEdgeLabel(page: Page, edgeId: string): Promise<void> {
  const point = await getEdgeLabelScreenPosition(page, edgeId);
  await page.mouse.click(point.x, point.y);
}

export async function doubleClickEdgeLabel(page: Page, edgeId: string): Promise<void> {
  const point = await getEdgeLabelScreenPosition(page, edgeId);
  await page.mouse.dblclick(point.x, point.y);
}
