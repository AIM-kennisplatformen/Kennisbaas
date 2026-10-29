import { StrictMode, useCallback, useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphApiProvider } from '@/graph/GraphApiContext';
import { GraphCanvas } from '@/graph/GraphCanvas';
import { createGraphApi } from '@/graph/graphApi';
import { getRectsBounds, getViewportForBounds } from '@/graph/viewportMath';
import { applyNodeChanges } from '@/utils/flowNodeChanges';

// GraphCanvas contract on a real G6 canvas in Chromium
// (plans/g6-port-contract.md §3–§7). App-level selection/CCN stories stay in
// tests/component/features/selection-model.feature; this file owns the
// canvas mechanics they rely on.

const ROOT = { width: 800, height: 600 };
const CARD = { width: 120, height: 60 };

function TestCard({ id, data, selected }) {
  return (
    <div
      data-testid={`card-${id}`}
      data-card-selected={selected ? 'true' : 'false'}
      style={{
        width: data?.width ?? CARD.width,
        height: data?.height ?? CARD.height,
        boxSizing: 'border-box',
        border: '1px solid #999',
        background: '#eee',
      }}
    >
      {data?.label ?? id}
      {data?.withInput ? <input aria-label={`Rename ${id}`} className="nodrag" defaultValue={id} /> : null}
    </div>
  );
}

const NODE_TYPES = { card: TestCard };

function node(id, x, y, fields = {}) {
  return { id, type: 'card', position: { x, y }, data: { label: id }, ...fields };
}

const DEFAULT_NODES = [node('a', 40, 60), node('b', 400, 300)];
const DEFAULT_EDGES = [{
  id: 'e1',
  source: 'a',
  target: 'b',
  label: 'member of',
  type: 'default',
  sourceHandle: 'right',
  targetHandle: 'target-left',
  markerEnd: { type: 'arrowclosed', color: '#6b5e54' },
  style: { stroke: '#6b5e54', strokeWidth: 2 },
  labelStyle: { fill: '#666', fontSize: '10px', fontWeight: 'normal', opacity: 1 },
  labelBgStyle: { fill: 'white', fillOpacity: 0.8 },
}];

function Harness({ initialNodes, initialEdges, log, callbacks, canvasProps, controls }) {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);
  const [size, setSize] = useState(ROOT);
  controls.setNodes = setNodes;
  controls.setEdges = setEdges;
  controls.setSize = setSize;
  const onNodesChange = useCallback((changes) => {
    log.nodeChanges.push(changes);
    setNodes((current) => applyNodeChanges(changes, current));
  }, [log]);
  const onEdgesChange = useCallback((changes) => {
    log.edgeChanges.push(changes);
    const removed = new Set(changes.filter((change) => change.type === 'remove').map((change) => change.id));
    if (removed.size) setEdges((current) => current.filter((edge) => !removed.has(edge.id)));
  }, [log]);
  return (
    <div data-testid="harness" style={{ width: size.width, height: size.height }}>
      <GraphCanvas
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        {...callbacks}
        {...canvasProps}
      />
    </div>
  );
}

function recorder() {
  const log = { nodeChanges: [], edgeChanges: [], order: [] };
  const track = (name, impl) => vi.fn((...args) => {
    log.order.push(name);
    return impl?.(...args);
  });
  const callbacks = {
    onPaneClick: track('paneClick'),
    onDoubleClick: track('doubleClick'),
    onNodeDoubleClick: track('nodeDoubleClick'),
    onEdgeDoubleClick: track('edgeDoubleClick'),
    onPaneContextMenu: track('paneContextMenu', (event) => event.preventDefault()),
    onNodeContextMenu: track('nodeContextMenu', (event) => event.preventDefault()),
    onEdgeContextMenu: track('edgeContextMenu', (event) => event.preventDefault()),
    onSelectionStart: track('selectionStart'),
    onSelectionEnd: track('selectionEnd'),
    onNodeDragStart: track('dragStart'),
    onNodeDragStop: track('dragStop'),
    onNodesDelete: track('nodesDelete'),
    onMove: track('move'),
  };
  return { log, callbacks };
}

async function mount({
  nodes = DEFAULT_NODES,
  edges = DEFAULT_EDGES,
  canvasProps = {},
  callbacks: extraCallbacks = {},
} = {}) {
  const api = createGraphApi();
  const { log, callbacks } = recorder();
  const controls = {};
  const screen = await render(
    <StrictMode>
      <GraphApiProvider api={api}>
        <Harness
          initialNodes={nodes}
          initialEdges={edges}
          log={log}
          callbacks={{ ...callbacks, ...extraCallbacks }}
          canvasProps={canvasProps}
          controls={controls}
        />
      </GraphApiProvider>
    </StrictMode>,
  );
  await expect.poll(() => root()?.getAttribute('data-graph-ready')).toBe('true');
  // Every card measured and reported before a test starts.
  await expect.poll(() => nodes.every((item) => sizeOf(item.id) !== null)).toBe(true);
  await nextFrame();
  log.nodeChanges.length = 0;
  log.edgeChanges.length = 0;
  log.order.length = 0;
  Object.values(callbacks).forEach((fn) => fn.mockClear());
  return { screen, api, log, callbacks, controls };
}

const root = () => document.querySelector('[data-testid="graph-canvas"]');
const pane = () => document.querySelector('[data-testid="graph-pane"]');
const host = (id) => document.querySelector(`[data-graph-node][data-id="${id}"]`);
const card = (id) => document.querySelector(`[data-testid="card-${id}"]`);
const graph = () => window.__graph;

function sizeOf(id) {
  const datum = graph()?.getNodeData().find((item) => item.id === id);
  const size = datum?.style?.size;
  return Array.isArray(size) && size[0] === CARD.width && size[1] === CARD.height ? size : null;
}

/** The drawn edge path (edges have no DOM): its key shape in flow coordinates. */
function edgePath(id) {
  return graph().context.element.getElement(id).getShape('key');
}

/** `[['M', x, y], ['C', c1x, c1y, c2x, c2y, x, y]]` as plain numbers. */
function edgeSegments(id) {
  const { d } = edgePath(id).attributes;
  if (Array.isArray(d)) return d.map((segment) => [...segment]);
  const numbers = String(d).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number);
  return [['M', numbers[0], numbers[1]], ['C', ...numbers.slice(2, 8)]];
}

function expectSegments(actual, expected, tolerance = 0.01) {
  expect(actual.map((segment) => segment[0])).toEqual(expected.map((segment) => segment[0]));
  actual.forEach((segment, i) => segment.slice(1).forEach((value, j) => {
    expect(Math.abs(value - expected[i][j + 1])).toBeLessThanOrEqual(tolerance);
  }));
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function selectedIds() {
  return [...document.querySelectorAll('[data-graph-node][data-selected="true"]')].map((element) => element.getAttribute('data-id')).sort();
}

function flattenChanges(batches, type) {
  return batches.flat().filter((change) => change.type === type);
}

function clientOfFlow(api, point) {
  return api.flowToScreenPosition(point);
}

function panePosition(clientPoint) {
  const rect = pane().getBoundingClientRect();
  return { x: clientPoint.x - rect.left, y: clientPoint.y - rect.top };
}

function centerOf(element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function firePointer(type, target, point, init = {}) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: Math.round(point.x),
    clientY: Math.round(point.y),
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: init.button ?? (type === 'pointermove' ? -1 : 0),
    buttons: type === 'pointerup' ? 0 : init.buttons ?? 1,
    shiftKey: init.shiftKey ?? false,
  });
  target.dispatchEvent(event);
  return event;
}

const targetAt = (point) => document.elementFromPoint(Math.round(point.x), Math.round(point.y)) ?? document.body;

/**
 * The element a gesture starts on. The browser test viewport is narrower than
 * the 800 px harness, and `elementFromPoint` returns null outside it; a press
 * delivered to <body> would never reach the canvas.
 */
function pressTargetAt(point) {
  const element = document.elementFromPoint(Math.round(point.x), Math.round(point.y));
  if (!element) throw new Error(`Gesture start (${point.x}, ${point.y}) is outside the visible test viewport`);
  return element;
}

/** A mouse drag delivered the way a browser does without pointer capture. */
function drag(from, to, { steps = 10, button = 0, shiftKey = false } = {}) {
  const buttons = button === 1 ? 4 : 1;
  firePointer('pointerdown', pressTargetAt(from), from, { button, buttons, shiftKey });
  for (let step = 1; step <= steps; step += 1) {
    const point = { x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps };
    firePointer('pointermove', targetAt(point), point, { buttons, shiftKey });
  }
  firePointer('pointerup', targetAt(to), to, { button, shiftKey });
}

function wheel(point, init) {
  const event = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    clientX: Math.round(point.x),
    clientY: Math.round(point.y),
    deltaMode: 0,
    ...init,
  });
  pressTargetAt(point).dispatchEvent(event);
  return event;
}

async function shiftClick(element, options) {
  await userEvent.keyboard('{Shift>}');
  await userEvent.click(element, options);
  await userEvent.keyboard('{/Shift}');
}

function expectViewport(actual, expected, pixels = 0.5, zoom = 0.001) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(pixels);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(pixels);
  expect(Math.abs(actual.zoom - expected.zoom)).toBeLessThanOrEqual(zoom);
}

/**
 * A point on empty canvas, far from both default cards and their edge, and
 * inside the browser test viewport (about 333 px wide, narrower than ROOT).
 */
const EMPTY_FLOW_POINT = { x: 60, y: 480 };

function expectPaneAt(point) {
  expect(document.elementFromPoint(Math.round(point.x), Math.round(point.y))).toBe(pane());
}

describe('GraphCanvas DOM and test contract (§6)', () => {
  test('renders the root, the main-layer pane, one host per node and the test globals', async () => {
    const { api } = await mount();
    expect(root().getAttribute('data-graph-ready')).toBe('true');
    const main = graph().getCanvas().getLayer('main').getContextService().getDomElement();
    expect(pane()).toBe(main);
    expect(pane().tagName).toBe('CANVAS');
    expect(getComputedStyle(pane()).pointerEvents).not.toBe('none');
    for (const id of ['a', 'b']) {
      expect(host(id).getAttribute('data-testid')).toBe('graph-node');
      expect(host(id).getAttribute('data-selected')).toBe('false');
      expect(host(id).getAttribute('data-dragging')).toBe('false');
      expect(host(id).getAttribute('data-node-type')).toBe('card');
      expect(getComputedStyle(host(id)).pointerEvents).toBe('auto');
      expect(host(id).contains(card(id))).toBe(true);
    }
    expect(window.__graph).toBe(api.getGraph());
    expect(window.__graphApi).toBe(api);
    expect(api.isAttached()).toBe(true);
    expect(graph().getEdgeData().map(({ id, source, target }) => ({ id, source, target })))
      .toEqual([{ id: 'e1', source: 'a', target: 'b' }]);
  });

  test('clears the globals and detaches the api on unmount', async () => {
    const { api, screen } = await mount();
    await screen.unmount();
    expect(window.__graph).toBeUndefined();
    expect(window.__graphApi).toBeUndefined();
    expect(api.isAttached()).toBe(false);
    expect(api.getViewport()).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe('coordinates (§1/§7)', () => {
  test('puts each card top-left on its model position at any viewport', async () => {
    const { api } = await mount();
    for (const viewport of [null, { x: 37, y: -21, zoom: 1.5 }, { x: -120, y: 80, zoom: 0.6 }]) {
      if (viewport) {
        await api.setViewport(viewport);
        await nextFrame();
      }
      for (const item of DEFAULT_NODES) {
        const bounds = graph().getElementRenderBounds(item.id);
        expect(Math.abs(bounds.min[0] - item.position.x)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(bounds.min[1] - item.position.y)).toBeLessThanOrEqual(0.5);
        const rect = host(item.id).getBoundingClientRect();
        const expected = api.flowToScreenPosition(item.position);
        expect(Math.abs(rect.left - expected.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(rect.top - expected.y)).toBeLessThanOrEqual(1);
        const back = api.screenToFlowPosition({ x: rect.left, y: rect.top });
        expect(Math.abs(back.x - item.position.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(back.y - item.position.y)).toBeLessThanOrEqual(1);
      }
    }
  });

  test('draws React Flow\'s bezier between the handle sides and follows a handle change', async () => {
    const { controls } = await mount();
    // a (40, 60) and b (400, 300), both 120 × 60; handles right → target-left.
    expectSegments(edgeSegments('e1'), [['M', 160, 90], ['C', 280, 90, 280, 330, 400, 330]]);
    const start = edgePath('e1').getPoint(0, true);
    const end = edgePath('e1').getPoint(1, true);
    expect([start.x, start.y]).toEqual([160, 90]);
    expect([end.x, end.y]).toEqual([400, 330]);

    controls.setEdges((current) => current.map((item) => ({ ...item, sourceHandle: 'bottom', targetHandle: 'target-top' })));
    await expect.poll(() => edgeSegments('e1')[0].slice(1)).toEqual([100, 120]);
    expectSegments(edgeSegments('e1'), [['M', 100, 120], ['C', 100, 210, 460, 210, 460, 300]]);
  });

  test('keeps the bezier attached while a card is dragged', async () => {
    await mount();
    const from = centerOf(card('a'));
    drag(from, { x: from.x + 60, y: from.y + 20 });
    // a now at (100, 80): its right side centre is (220, 110).
    await expect.poll(() => edgeSegments('e1')[0].slice(1)).toEqual([220, 110]);
    expectSegments(edgeSegments('e1'), [['M', 220, 110], ['C', 310, 110, 310, 330, 400, 330]]);
  });

  test('returns the edge label centre between the two cards', async () => {
    const { api } = await mount();
    const label = api.getEdgeLabelScreenPosition('e1');
    const a = centerOf(card('a'));
    const b = centerOf(card('b'));
    expect(Math.abs(label.x - (a.x + b.x) / 2)).toBeLessThanOrEqual(3);
    expect(Math.abs(label.y - (a.y + b.y) / 2)).toBeLessThanOrEqual(3);
    expect(api.getEdgeLabelScreenPosition('missing')).toBeNull();
  });
});

describe('measurement (§4 dimensions)', () => {
  test('reports host size changes and resizes the G6 node around a fixed top-left, keeping edges attached', async () => {
    // b sits level with a, so the edge leaves a through its right side.
    const { api, controls, log } = await mount({
      nodes: [node('a', 40, 60), node('b', 400, 60)],
      edges: [{ ...DEFAULT_EDGES[0], label: '' }],
    });
    controls.setNodes((current) => current.map((item) => (
      item.id === 'a' ? { ...item, data: { ...item.data, width: 200, height: 90 } } : item
    )));
    await expect.poll(() => flattenChanges(log.nodeChanges, 'dimensions'))
      .toContainEqual({ id: 'a', type: 'dimensions', dimensions: { width: 200, height: 90 } });
    await expect.poll(() => graph().getNodeData('a').style.size).toEqual([200, 90]);
    await nextFrame();
    expect(api.getNode('a').measured).toEqual({ width: 200, height: 90 });
    const bounds = graph().getElementRenderBounds('a');
    expect(Math.abs(bounds.min[0] - 40)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(bounds.max[0] - 240)).toBeLessThanOrEqual(0.5);
    // The edge leaves the middle of card a's new right side and enters the
    // middle of card b's left side (render bounds would include the hit-test
    // stroke, so read the path). React Flow bezier: controls half the gap out.
    await expect.poll(() => edgeSegments('e1')[0].slice(1).map(Math.round)).toEqual([240, 105]);
    expectSegments(edgeSegments('e1'), [['M', 240, 105], ['C', 320, 105, 320, 90, 400, 90]]);
  });

  test('updateNodeInternals re-measures a host and emits only real changes', async () => {
    const { api, log } = await mount();
    api.updateNodeInternals(['a']);
    expect(flattenChanges(log.nodeChanges, 'dimensions')).toEqual([]);
    card('a').style.width = '150px';
    api.updateNodeInternals('a');
    expect(flattenChanges(log.nodeChanges, 'dimensions'))
      .toEqual([{ id: 'a', type: 'dimensions', dimensions: { width: 150, height: 60 } }]);
  });
});

describe('selection gestures (§3 interaction matrix)', () => {
  test('a click selects only that card; Shift-click toggles one card', async () => {
    const { log } = await mount({ nodes: [node('a', 40, 60, { selected: true }), node('b', 400, 300)] });
    await userEvent.click(card('b'));
    expect(log.nodeChanges.at(-1)).toEqual(expect.arrayContaining([
      { id: 'b', type: 'select', selected: true },
      { id: 'a', type: 'select', selected: false },
    ]));
    await expect.poll(selectedIds).toEqual(['b']);
    await shiftClick(card('a'));
    expect(log.nodeChanges.at(-1)).toEqual([{ id: 'a', type: 'select', selected: true }]);
    await expect.poll(selectedIds).toEqual(['a', 'b']);
    await shiftClick(card('b'));
    expect(log.nodeChanges.at(-1)).toEqual([{ id: 'b', type: 'select', selected: false }]);
    await expect.poll(selectedIds).toEqual(['a']);
  });

  test('a click on an already selected card changes nothing (React Flow handleNodeClick)', async () => {
    const { log } = await mount({ nodes: [node('a', 40, 60, { selected: true }), node('b', 400, 300, { selected: true })] });
    await userEvent.click(card('a'));
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);
    expect(selectedIds()).toEqual(['a', 'b']);
  });

  test('a click on empty canvas deselects every card first, then calls onPaneClick', async () => {
    const { api, log, callbacks } = await mount({ nodes: [node('a', 40, 60, { selected: true }), node('b', 400, 300, { selected: true })] });
    log.order.length = 0;
    const deselectedBeforeClick = [];
    callbacks.onPaneClick.mockImplementation(() => deselectedBeforeClick.push(...flattenChanges(log.nodeChanges, 'select')));
    await userEvent.click(pane(), { position: panePosition(clientOfFlow(api, EMPTY_FLOW_POINT)) });
    expect(callbacks.onPaneClick).toHaveBeenCalledTimes(1);
    expect(deselectedBeforeClick).toEqual([
      { id: 'a', type: 'select', selected: false },
      { id: 'b', type: 'select', selected: false },
    ]);
    await expect.poll(selectedIds).toEqual([]);
    expect(callbacks.onSelectionStart).not.toHaveBeenCalled();
  });

  test('a left-drag on empty canvas draws the marquee and selects partially covered cards incrementally', async () => {
    const { api, log, callbacks } = await mount();
    const start = clientOfFlow(api, { x: 10, y: 30 });
    firePointer('pointerdown', targetAt(start), start);
    const step = (flowPoint) => {
      const point = clientOfFlow(api, flowPoint);
      firePointer('pointermove', targetAt(point), point);
    };
    step({ x: 20, y: 40 });
    expect(callbacks.onSelectionStart).toHaveBeenCalledTimes(1);
    const box = document.querySelector('[data-testid="selection-box"]');
    expect(box).not.toBeNull();
    expect(box.getBoundingClientRect().width).toBeGreaterThan(5);
    expect(getComputedStyle(box).visibility).toBe('visible');
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);

    step({ x: 60, y: 80 });
    expect(log.nodeChanges.at(-1)).toEqual([{ id: 'a', type: 'select', selected: true }]);
    step({ x: 420, y: 320 });
    expect(log.nodeChanges.at(-1)).toEqual([{ id: 'b', type: 'select', selected: true }]);
    step({ x: 60, y: 80 });
    expect(log.nodeChanges.at(-1)).toEqual([{ id: 'b', type: 'select', selected: false }]);

    const end = clientOfFlow(api, { x: 60, y: 80 });
    firePointer('pointerup', targetAt(end), end);
    expect(callbacks.onSelectionEnd).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="selection-box"]')).toBeNull();
    expect(callbacks.onPaneClick).not.toHaveBeenCalled();
    await expect.poll(selectedIds).toEqual(['a']);
  });

  test('a Shift + left-drag on empty canvas neither selects nor pans', async () => {
    const { api, log, callbacks } = await mount();
    const before = api.getViewport();
    drag(clientOfFlow(api, { x: 10, y: 30 }), clientOfFlow(api, { x: 450, y: 350 }), { shiftKey: true });
    expect(callbacks.onSelectionStart).not.toHaveBeenCalled();
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);
    expect(api.getViewport()).toEqual(before);
    expect(callbacks.onPaneClick).not.toHaveBeenCalled();
  });
});

describe('node drag (§3)', () => {
  test('emits position changes for the dragged card, then onNodeDragStop with the moved model node', async () => {
    const { api, log, callbacks } = await mount();
    const from = centerOf(card('a'));
    drag(from, { x: from.x + 100, y: from.y + 50 });
    expect(callbacks.onNodeDragStart).toHaveBeenCalledTimes(1);
    expect(callbacks.onNodeDragStart.mock.calls[0][1].id).toBe('a');
    const positions = flattenChanges(log.nodeChanges, 'position');
    expect(positions.length).toBeGreaterThan(2);
    expect(positions.every((change) => change.id === 'a')).toBe(true);
    expect(positions.slice(0, -1).every((change) => change.dragging === true)).toBe(true);
    expect(positions.at(-1)).toEqual({ id: 'a', type: 'position', position: { x: 140, y: 110 }, dragging: false });
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);
    expect(callbacks.onNodeDragStop).toHaveBeenCalledTimes(1);
    const [stopEvent, stoppedNode] = callbacks.onNodeDragStop.mock.calls[0];
    expect(stopEvent.type).toBe('pointerup');
    expect(stoppedNode).toMatchObject({ id: 'a', position: { x: 140, y: 110 } });
    // The App reads getNodes() inside onNodeDragStop; it must already see the final position.
    expect(log.order.indexOf('dragStop')).toBeGreaterThan(-1);
    expect(api.getNode('a').position).toEqual({ x: 140, y: 110 });
    await nextFrame();
    const bounds = graph().getElementRenderBounds('a');
    expect(Math.abs(bounds.min[0] - 140)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(bounds.min[1] - 110)).toBeLessThanOrEqual(0.5);
    expect(host('a').getAttribute('data-dragging')).toBe('false');
  });

  test('moves every selected card when the dragged card is selected, and only it otherwise', async () => {
    const { log } = await mount({
      nodes: [node('a', 40, 60, { selected: true }), node('b', 400, 300, { selected: true }), node('c', 40, 400)],
    });
    const from = centerOf(card('a'));
    drag(from, { x: from.x + 30, y: from.y + 20 });
    const finals = flattenChanges(log.nodeChanges, 'position').filter((change) => change.dragging === false);
    expect(finals.map((change) => change.id).sort()).toEqual(['a', 'b']);
    expect(finals.find((change) => change.id === 'b').position).toEqual({ x: 430, y: 320 });

    log.nodeChanges.length = 0;
    const fromC = centerOf(card('c'));
    drag(fromC, { x: fromC.x + 30, y: fromC.y });
    const onlyC = flattenChanges(log.nodeChanges, 'position');
    expect(new Set(onlyC.map((change) => change.id))).toEqual(new Set(['c']));
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);
  });

  test('drags in flow units at any zoom and swallows the click that ends a drag', async () => {
    const { api, log } = await mount();
    await api.setViewport({ x: 0, y: 0, zoom: 2 });
    await nextFrame();
    const from = centerOf(card('a'));
    drag(from, { x: from.x + 100, y: from.y - 40 });
    expect(flattenChanges(log.nodeChanges, 'position').at(-1).position).toEqual({ x: 90, y: 40 });
    card('a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: from.x + 100, clientY: from.y - 40 }));
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);
  });

  test('never starts a drag from a nodrag element such as the rename input', async () => {
    const { log, callbacks } = await mount({ nodes: [node('a', 40, 60, { data: { label: 'a', withInput: true } }), node('b', 400, 300)] });
    const input = document.querySelector('input[aria-label="Rename a"]');
    const from = centerOf(input);
    drag(from, { x: from.x + 80, y: from.y + 40 });
    expect(callbacks.onNodeDragStart).not.toHaveBeenCalled();
    expect(flattenChanges(log.nodeChanges, 'position')).toEqual([]);
  });

  test('raises selected cards above the others', async () => {
    await mount({ nodes: [node('a', 40, 60, { selected: true }), node('b', 100, 80)] });
    const zIndexOf = (id) => Number.parseInt(getComputedStyle(host(id).parentElement).zIndex, 10) || 0;
    expect(zIndexOf('a')).toBeGreaterThan(zIndexOf('b'));
  });
});

describe('clicks, double clicks and context menus on cards, edges and empty canvas', () => {
  test('double click on empty canvas calls onDoubleClick with the native event and never zooms', async () => {
    const { api, callbacks } = await mount();
    const before = api.getViewport();
    await userEvent.dblClick(pane(), { position: panePosition(clientOfFlow(api, EMPTY_FLOW_POINT)) });
    expect(callbacks.onDoubleClick).toHaveBeenCalledTimes(1);
    const [event] = callbacks.onDoubleClick.mock.calls[0];
    expect(event.target).toBe(pane());
    expect(event.type).toBe('dblclick');
    expect(api.getViewport()).toEqual(before);
    expect(callbacks.onNodeDoubleClick).not.toHaveBeenCalled();
  });

  test('double click on a card calls onNodeDoubleClick with the model node', async () => {
    const { callbacks } = await mount();
    await userEvent.dblClick(card('b'));
    expect(callbacks.onNodeDoubleClick).toHaveBeenCalledTimes(1);
    expect(callbacks.onNodeDoubleClick.mock.calls[0][1]).toMatchObject({ id: 'b', position: { x: 400, y: 300 } });
    expect(callbacks.onDoubleClick).not.toHaveBeenCalled();
  });

  test('a click on an edge selects it internally, reports it and clears the node selection', async () => {
    const { api, log } = await mount({ nodes: [node('a', 40, 60, { selected: true }), node('b', 400, 300)] });
    const label = api.getEdgeLabelScreenPosition('e1');
    await userEvent.click(pane(), { position: panePosition(label) });
    expect(log.edgeChanges.at(-1)).toEqual([{ id: 'e1', type: 'select', selected: true }]);
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([{ id: 'a', type: 'select', selected: false }]);
    await expect.poll(() => graph().getElementState('e1')).toContain('selected');
    await userEvent.click(pane(), { position: panePosition(clientOfFlow(api, EMPTY_FLOW_POINT)) });
    expect(log.edgeChanges.at(-1)).toEqual([{ id: 'e1', type: 'select', selected: false }]);
    await expect.poll(() => graph().getElementState('e1')).not.toContain('selected');
  });

  test('api.deselectEdges() clears a clicked edge, reports it and removes the halo', async () => {
    const { api, log } = await mount();
    await userEvent.click(pane(), { position: panePosition(api.getEdgeLabelScreenPosition('e1')) });
    await expect.poll(() => graph().getElementState('e1')).toContain('selected');
    log.edgeChanges.length = 0;
    api.deselectEdges();
    expect(log.edgeChanges).toEqual([[{ id: 'e1', type: 'select', selected: false }]]);
    await expect.poll(() => graph().getElementState('e1')).not.toContain('selected');
    api.deselectEdges();
    expect(log.edgeChanges).toHaveLength(1);
  });

  test('double click and right click on an edge reach the edge callbacks', async () => {
    const { api, callbacks } = await mount();
    const label = api.getEdgeLabelScreenPosition('e1');
    await userEvent.dblClick(pane(), { position: panePosition(label) });
    expect(callbacks.onEdgeDoubleClick).toHaveBeenCalledTimes(1);
    expect(callbacks.onEdgeDoubleClick.mock.calls[0][1]).toMatchObject({ id: 'e1', source: 'a', target: 'b' });
    expect(callbacks.onDoubleClick).not.toHaveBeenCalled();
    await userEvent.click(pane(), { button: 'right', position: panePosition(label) });
    expect(callbacks.onEdgeContextMenu).toHaveBeenCalledTimes(1);
    expect(callbacks.onPaneContextMenu).not.toHaveBeenCalled();
  });

  test('right click on a card and on empty canvas reach their callbacks without changing selection', async () => {
    const { api, log, callbacks } = await mount();
    await userEvent.click(card('a'), { button: 'right' });
    expect(callbacks.onNodeContextMenu).toHaveBeenCalledTimes(1);
    expect(callbacks.onNodeContextMenu.mock.calls[0][1]).toMatchObject({ id: 'a' });
    await userEvent.click(pane(), { button: 'right', position: panePosition(clientOfFlow(api, EMPTY_FLOW_POINT)) });
    expect(callbacks.onPaneContextMenu).toHaveBeenCalledTimes(1);
    const [event] = callbacks.onPaneContextMenu.mock.calls[0];
    expect(typeof event.clientX).toBe('number');
    expect(flattenChanges(log.nodeChanges, 'select')).toEqual([]);
  });
});

describe('delete flow (§3)', () => {
  test('Delete asks onBeforeDelete, then removes the selected cards and their incident edges', async () => {
    const onBeforeDelete = vi.fn(async () => true);
    const { log, callbacks } = await mount({
      nodes: [node('a', 40, 60, { selected: true }), node('b', 400, 300)],
      callbacks: { onBeforeDelete },
    });
    root().focus();
    await userEvent.keyboard('{Delete}');
    await expect.poll(() => callbacks.onNodesDelete.mock.calls.length).toBe(1);
    expect(onBeforeDelete).toHaveBeenCalledTimes(1);
    const [{ nodes, edges }] = onBeforeDelete.mock.calls[0];
    expect(nodes.map((item) => item.id)).toEqual(['a']);
    expect(edges.map((item) => item.id)).toEqual(['e1']);
    expect(callbacks.onNodesDelete.mock.calls[0][0].map((item) => item.id)).toEqual(['a']);
    expect(flattenChanges(log.nodeChanges, 'remove')).toEqual([{ id: 'a', type: 'remove' }]);
    expect(flattenChanges(log.edgeChanges, 'remove')).toEqual([{ id: 'e1', type: 'remove' }]);
    await expect.poll(() => host('a')).toBeNull();
    await expect.poll(() => graph().getNodeData().map((item) => item.id)).toEqual(['b']);
    expect(graph().getEdgeData()).toEqual([]);
  });

  test('a false onBeforeDelete keeps everything; Backspace inside an input deletes nothing', async () => {
    const onBeforeDelete = vi.fn(async () => false);
    const { log, callbacks } = await mount({
      nodes: [node('a', 40, 60, { selected: true, data: { label: 'a', withInput: true } }), node('b', 400, 300)],
      callbacks: { onBeforeDelete },
    });
    root().focus();
    await userEvent.keyboard('{Backspace}');
    await expect.poll(() => onBeforeDelete.mock.calls.length).toBe(1);
    await nextFrame();
    expect(callbacks.onNodesDelete).not.toHaveBeenCalled();
    expect(flattenChanges(log.nodeChanges, 'remove')).toEqual([]);

    onBeforeDelete.mockClear();
    document.querySelector('input[aria-label="Rename a"]').focus();
    await userEvent.keyboard('{Backspace}');
    await nextFrame();
    expect(onBeforeDelete).not.toHaveBeenCalled();
  });
});

describe('viewport (§7)', () => {
  test('setViewport without a duration applies synchronously and is not clamped', async () => {
    const { api, callbacks } = await mount({ canvasProps: { minZoom: 0.5, maxZoom: 2, translateExtent: [[0, 0], [100, 100]] } });
    api.setViewport({ x: 12.25, y: -40.5, zoom: 0.1 }, { duration: 0 });
    // Exact round-trip although G's camera stores float32.
    expect(api.getViewport()).toEqual({ x: 12.25, y: -40.5, zoom: 0.1 });
    api.setViewport({ x: -3000, y: 900, zoom: 4 });
    expect(api.getViewport()).toEqual({ x: -3000, y: 900, zoom: 4 });
    const flow = api.screenToFlowPosition(api.flowToScreenPosition({ x: 123.5, y: -77.25 }));
    expect(Math.abs(flow.x - 123.5)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(flow.y + 77.25)).toBeLessThanOrEqual(1e-9);
    expect(callbacks.onMove).toHaveBeenCalled();
    expect(callbacks.onMove.mock.calls.at(-1)[1]).toEqual(api.getViewport());
    // Reading twice without a change gives bit-identical numbers.
    expect(api.getViewport()).toEqual(api.getViewport());
  });

  test('an animated setViewport moves through intermediate frames and lands exactly', async () => {
    const { api, callbacks } = await mount();
    const viewportChanges = [];
    const unsubscribe = api.onViewportChange((viewport) => viewportChanges.push(viewport));
    await api.setViewport({ x: -150, y: 75, zoom: 1.75 }, { duration: 150, easing: (t) => t * (2 - t) });
    unsubscribe();
    expectViewport(api.getViewport(), { x: -150, y: 75, zoom: 1.75 });
    expect(viewportChanges.length).toBeGreaterThan(2);
    expect(callbacks.onMove.mock.calls.length).toBeGreaterThan(2);
  });

  test('fitView honours padding, maxZoom 1 by default and minZoom 0 when asked', async () => {
    const spread = [node('a', 0, 0), node('b', 6000, 3000)];
    const { api } = await mount({ nodes: spread, edges: [] });
    const rects = spread.map((item) => ({ ...item.position, ...CARD }));
    const bounds = getRectsBounds(rects);
    await api.fitView({ padding: 0.1, minZoom: 0 });
    expectViewport(api.getViewport(), getViewportForBounds(bounds, ROOT.width, ROOT.height, 0, 1, 0.1));
    expect(api.getViewport().zoom).toBeLessThan(0.5);
    await api.fitView({ nodes: [{ id: 'a' }] });
    expectViewport(api.getViewport(), getViewportForBounds({ x: 0, y: 0, ...CARD }, ROOT.width, ROOT.height, 0.5, 1, 0.1));
  });

  test('the fitView prop fits the first drawn cards once', async () => {
    const spread = [node('a', 0, 0), node('b', 1500, 700)];
    const { api } = await mount({ nodes: spread, edges: [], canvasProps: { fitView: true } });
    const bounds = getRectsBounds(spread.map((item) => ({ ...item.position, ...CARD })));
    expectViewport(api.getViewport(), getViewportForBounds(bounds, ROOT.width, ROOT.height, 0.5, 1, 0.1));
  });

  test('wheel pans by half the delta, Ctrl+wheel zooms around the pointer within the zoom range', async () => {
    const { api } = await mount({ canvasProps: { minZoom: 0.5, maxZoom: 2 } });
    const point = clientOfFlow(api, EMPTY_FLOW_POINT);
    expectPaneAt(point);
    const event = wheel(point, { deltaX: 20, deltaY: 60 });
    expect(event.defaultPrevented).toBe(true);
    expectViewport(api.getViewport(), { x: -10, y: -30, zoom: 1 }, 1e-6);

    const flowUnderPointer = api.screenToFlowPosition(point);
    wheel(point, { deltaY: -10, ctrlKey: true });
    const zoomed = api.getViewport();
    expect(zoomed.zoom).toBeGreaterThan(1);
    const stillUnderPointer = api.screenToFlowPosition(point);
    expect(Math.abs(stillUnderPointer.x - flowUnderPointer.x)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(stillUnderPointer.y - flowUnderPointer.y)).toBeLessThanOrEqual(0.01);
    for (let i = 0; i < 40; i += 1) wheel(point, { deltaY: -50, ctrlKey: true });
    expect(api.getViewport().zoom).toBe(2);
    for (let i = 0; i < 80; i += 1) wheel(point, { deltaY: 50, ctrlKey: true });
    expect(api.getViewport().zoom).toBe(0.5);
  });

  test('wheel panning stops at the translate extent', async () => {
    const { api } = await mount({ canvasProps: { translateExtent: [[-100, -100], [1000, 800]] } });
    const point = clientOfFlow(api, EMPTY_FLOW_POINT);
    expectPaneAt(point);
    for (let i = 0; i < 20; i += 1) wheel(point, { deltaY: -200 });
    // The top edge of the view may not go above flow y = -100.
    expectViewport(api.getViewport(), { x: 0, y: 100, zoom: 1 }, 1e-6);
  });

  test('middle-button drag and Space + drag pan the canvas; a plain drag does not', async () => {
    const { api, callbacks } = await mount();
    // One fixed client point: still empty canvas after both pans.
    const start = clientOfFlow(api, EMPTY_FLOW_POINT);
    expectPaneAt(start);
    drag(start, { x: start.x + 50, y: start.y - 30 }, { button: 1 });
    expectViewport(api.getViewport(), { x: 50, y: -30, zoom: 1 }, 1e-6);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    expect(root().getAttribute('data-space-pan')).toBe('true');
    expectPaneAt(start);
    drag(start, { x: start.x + 20, y: start.y + 20 });
    document.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
    expectViewport(api.getViewport(), { x: 70, y: -10, zoom: 1 }, 1e-6);
    expect(callbacks.onSelectionStart).not.toHaveBeenCalled();
    expect(callbacks.onPaneClick).not.toHaveBeenCalled();
  });

  test('a container resize keeps the viewport anchored at the top-left', async () => {
    const { api, controls } = await mount();
    await api.setViewport({ x: 25, y: 35, zoom: 1.25 });
    controls.setSize({ width: 500, height: 400 });
    await expect.poll(() => graph().getSize()).toEqual([500, 400]);
    expectViewport(api.getViewport(), { x: 25, y: 35, zoom: 1.25 });
  });
});

describe('read-only canvas options (public view)', () => {
  test('panOnDrag pans with a left-drag, zoomOnScroll zooms on a plain wheel, zoomOnDoubleClick doubles the zoom', async () => {
    const { api, callbacks } = await mount({
      canvasProps: {
        elementsSelectable: false,
        nodesDraggable: false,
        nodesConnectable: false,
        panOnDrag: true,
        zoomOnScroll: true,
        zoomOnDoubleClick: true,
      },
    });
    // A click on a card selects nothing and is not a pane click.
    await userEvent.click(card('a'));
    expect(selectedIds()).toEqual([]);
    expect(callbacks.onPaneClick).not.toHaveBeenCalled();

    // A card that cannot be dragged does not block panning.
    const onCard = centerOf(card('a'));
    drag(onCard, { x: onCard.x + 30, y: onCard.y });
    expectViewport(api.getViewport(), { x: 30, y: 0, zoom: 1 }, 1e-6);

    // A left-drag on empty canvas pans instead of drawing a marquee.
    const start = clientOfFlow(api, EMPTY_FLOW_POINT);
    expectPaneAt(start);
    drag(start, { x: start.x + 40, y: start.y + 10 });
    expectViewport(api.getViewport(), { x: 70, y: 10, zoom: 1 }, 1e-6);
    expect(callbacks.onSelectionStart).not.toHaveBeenCalled();

    wheel(start, { deltaY: -100 });
    expect(api.getViewport().zoom).toBeGreaterThan(1);

    await api.setViewport({ x: 0, y: 0, zoom: 0.75 });
    await userEvent.dblClick(pane(), { position: panePosition(clientOfFlow(api, EMPTY_FLOW_POINT)) });
    await expect.poll(() => api.getViewport().zoom).toBeCloseTo(1.5, 6);
    // Each click of the double click was still a pane click.
    expect(callbacks.onPaneClick).toHaveBeenCalledTimes(2);
  });
});

describe('controls (§3)', () => {
  test('zoom buttons step around the centre and fit view frames the cards', async () => {
    const { api } = await mount({ canvasProps: { controls: true } });
    expect(document.querySelector('[data-testid="graph-controls"]')).not.toBeNull();
    await userEvent.click(document.querySelector('[data-testid="graph-zoom-in"]'));
    await expect.poll(() => api.getViewport().zoom).toBeCloseTo(1.2, 6);
    await userEvent.click(document.querySelector('[data-testid="graph-zoom-out"]'));
    await expect.poll(() => api.getViewport().zoom).toBeCloseTo(1, 6);
    await userEvent.click(document.querySelector('[data-testid="graph-fit-view"]'));
    const bounds = getRectsBounds(DEFAULT_NODES.map((item) => ({ ...item.position, ...CARD })));
    await expect.poll(() => api.getViewport().zoom)
      .toBeCloseTo(getViewportForBounds(bounds, ROOT.width, ROOT.height, 0.5, 1, 0.1).zoom, 6);
  });
});
