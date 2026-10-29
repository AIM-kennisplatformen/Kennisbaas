import { useMemo, useRef } from 'react';
import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { CustomNode } from '@/components/CustomNode';
import { NodeMeasurementProvider } from '@/contexts/NodeMeasurementContext';
import { YjsProvider } from '@/contexts/YjsContext';
import ConnectionLayerDefault, { ConnectionLayer } from '@/graph/connection/ConnectionLayer';
import { entityAtomFamily } from '@/store/knowledgeGraphAtoms';

// Deterministic DOM mechanics of the handle-drag gesture (contract §5). The
// business stories (hover, preview, drop on handle / empty canvas, self
// connection, collaboration) stay with Playwright in
// e2e/features/connectable-node-handles.feature.

const ROOT = { width: 400, height: 280 };
const CARDS = { a: { x: 30, y: 40 }, b: { x: 240, y: 170 } };
const HANDLE_SIZE = 10;

function FakeHandle({ nodeId, type, position, style }) {
  const handleId = type === 'source' ? position : `target-${position}`;
  return (
    <div
      data-handle
      data-handle-type={type}
      data-handle-position={position}
      data-handleid={handleId}
      data-testid={`${nodeId}-${handleId}`}
      style={{ position: 'absolute', width: HANDLE_SIZE, height: HANDLE_SIZE, transform: 'translate(-50%, -50%)', ...style }}
    />
  );
}

// A stand-in for a GraphCanvas node host with a card inside: source handle on
// the right border, target handle on the left border.
function FakeNode({ id, x, y }) {
  return (
    <div data-graph-node data-id={id} data-testid={`node-${id}`} style={{ position: 'absolute', left: x, top: y, width: 120, height: 60 }}>
      <div data-testid={`card-${id}`} style={{ width: '100%', height: '100%', background: '#ddd' }}>{id}</div>
      <FakeHandle nodeId={id} type="target" position="left" style={{ left: 0, top: '50%' }} />
      <FakeHandle nodeId={id} type="source" position="right" style={{ left: '100%', top: '50%' }} />
    </div>
  );
}

function Canvas({ enabled = true, callbacks, children, api }) {
  const rootRef = useRef(null);
  return (
    <div ref={rootRef} data-testid="root" style={{ position: 'relative', width: ROOT.width, height: ROOT.height, overflow: 'hidden' }}>
      <div data-testid="pane" style={{ position: 'absolute', inset: 0, background: '#fafafa' }} />
      {children ?? Object.entries(CARDS).map(([id, at]) => <FakeNode key={id} id={id} {...at} />)}
      <ConnectionLayer containerRef={rootRef} api={api} enabled={enabled} {...callbacks} />
    </div>
  );
}

function recorder({ isValidConnection = (connection) => connection.source !== connection.target } = {}) {
  const calls = [];
  return {
    calls,
    kinds: () => calls.map(([kind]) => kind),
    callbacks: {
      onConnectStart: vi.fn((event, params) => calls.push(['start', event, params])),
      onConnect: vi.fn((connection) => calls.push(['connect', connection])),
      onConnectEnd: vi.fn((event, state) => calls.push(['end', event, state])),
      isValidConnection: vi.fn((connection) => {
        calls.push(['validate', connection]);
        return isValidConnection(connection);
      }),
    },
  };
}

const byTestId = (testId) => document.querySelector(`[data-testid="${testId}"]`);

function centerOf(element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// Pointer coordinates are whole pixels, as a mouse delivers them; expected
// values are rounded the same way so comparisons stay exact.
function roundPoint(point) {
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

function containerPoint(point) {
  const rect = byTestId('root').getBoundingClientRect();
  return { x: point.x - rect.left, y: point.y - rect.top };
}

function firePointer(type, target, point) {
  const at = roundPoint(point);
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: at.x,
    clientY: at.y,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: type === 'pointermove' ? -1 : 0,
    buttons: type === 'pointerup' ? 0 : 1,
  });
  target.dispatchEvent(event);
  return event;
}

const pointerDownOn = (element) => firePointer('pointerdown', element, centerOf(element));
// Moves and releases are delivered to whatever is under the pointer, as a
// browser does without pointer capture.
const pointerMoveTo = (point) => firePointer('pointermove', document.elementFromPoint(point.x, point.y) ?? document.body, point);
const pointerUpAt = (point) => firePointer('pointerup', document.elementFromPoint(point.x, point.y) ?? document.body, point);

function dragPath(from, to, steps = 5) {
  for (let step = 1; step <= steps; step += 1) {
    pointerMoveTo({ x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps });
  }
}

const preview = () => byTestId('connection-preview');

function previewEndpoints() {
  const path = preview()?.querySelector('path')?.getAttribute('d');
  if (!path) return null;
  const [x1, y1, x2, y2] = path.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number);
  return { from: { x: x1, y: y1 }, to: { x: x2, y: y2 } };
}

function emptyPoint() {
  const rect = byTestId('root').getBoundingClientRect();
  return roundPoint({ x: rect.left + 200, y: rect.top + 20 });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ConnectionLayer', () => {
  test('exports the same component as default and named export', () => {
    expect(ConnectionLayerDefault).toBe(ConnectionLayer);
  });

  test('a handle drag stops the pointerdown before the node host can start a node drag', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const hostDowns = vi.fn();
    const rootDowns = vi.fn();
    byTestId('node-a').addEventListener('pointerdown', hostDowns);
    byTestId('root').addEventListener('pointerdown', rootDowns);

    const down = pointerDownOn(byTestId('a-right'));

    expect(down.defaultPrevented).toBe(true);
    expect(hostDowns).not.toHaveBeenCalled();
    expect(rootDowns).not.toHaveBeenCalled();
    expect(log.calls).toEqual([]);
    expect(preview()).toBeNull();
    pointerUpAt(centerOf(byTestId('a-right')));
  });

  test('a press elsewhere on the card is left alone', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const hostDowns = vi.fn();
    byTestId('node-a').addEventListener('pointerdown', hostDowns);

    const down = pointerDownOn(byTestId('card-a'));
    dragPath(centerOf(byTestId('card-a')), emptyPoint());
    pointerUpAt(emptyPoint());

    expect(down.defaultPrevented).toBe(false);
    expect(hostDowns).toHaveBeenCalledTimes(1);
    expect(log.calls).toEqual([]);
    expect(preview()).toBeNull();
  });

  test('the preview line runs from the handle centre to the pointer only while dragging', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const handle = byTestId('a-right');
    const start = centerOf(handle);
    expect(preview()).toBeNull();

    const down = pointerDownOn(handle);
    const pointer = roundPoint({ x: start.x + 60, y: start.y + 45 });
    dragPath(start, pointer);

    await expect.poll(() => previewEndpoints()).toEqual({ from: containerPoint(start), to: containerPoint(pointer) });
    const svg = preview();
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg.classList.contains('graph-connection-preview')).toBe(true);
    expect(byTestId('root').contains(svg)).toBe(true);
    const style = getComputedStyle(svg);
    expect(style.pointerEvents).toBe('none');
    expect(style.position).toBe('absolute');
    const path = svg.querySelector('path');
    expect(path.getTotalLength()).toBeGreaterThan(0);
    expect(getComputedStyle(path).stroke).not.toBe('none');
    expect(parseFloat(getComputedStyle(path).strokeWidth)).toBeGreaterThan(0);

    expect(log.calls).toEqual([['start', down, { nodeId: 'a', handleId: 'right', handleType: 'source' }]]);

    const next = { x: pointer.x + 20, y: pointer.y + 10 };
    pointerMoveTo(next);
    await expect.poll(() => previewEndpoints()?.to).toEqual(containerPoint(next));

    pointerUpAt(next);
    await expect.poll(() => preview()).toBeNull();
  });

  test('dropping on another node’s handle connects, then ends with the native pointerup', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const start = centerOf(byTestId('a-right'));
    const drop = roundPoint(centerOf(byTestId('b-target-left')));

    pointerDownOn(byTestId('a-right'));
    dragPath(start, drop, 8);
    const up = pointerUpAt(drop);

    const connection = { source: 'a', sourceHandle: 'right', target: 'b', targetHandle: 'target-left' };
    expect(log.kinds()).toEqual(['start', 'validate', 'connect', 'end']);
    expect(log.calls[2][1]).toEqual(connection);
    const [, endEvent, state] = log.calls[3];
    expect(endEvent).toBe(up);
    expect(endEvent.clientX).toBe(drop.x);
    expect(endEvent.clientY).toBe(drop.y);
    // App's onConnectEnd hit-tests from event.target; it must be the drop node.
    expect(endEvent.target.closest('[data-graph-node]').getAttribute('data-id')).toBe('b');
    expect(state).toMatchObject({ cancelled: false, isValid: true, connection, toNodeId: 'b', toHandleId: 'target-left' });
    await expect.poll(() => preview()).toBeNull();
  });

  test('dropping on another node’s card body connects without a target handle', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const drop = centerOf(byTestId('card-b'));

    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), drop);
    pointerUpAt(drop);

    expect(log.calls.find(([kind]) => kind === 'connect')?.[1]).toEqual({
      source: 'a', sourceHandle: 'right', target: 'b', targetHandle: null,
    });
    expect(log.kinds().at(-1)).toBe('end');
  });

  test('dropping on empty space only ends the connection, at the drop position', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const drop = emptyPoint();

    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), drop);
    const up = pointerUpAt(drop);

    expect(log.kinds()).toEqual(['start', 'end']);
    expect(log.callbacks.onConnect).not.toHaveBeenCalled();
    expect(log.callbacks.isValidConnection).not.toHaveBeenCalled();
    const [, endEvent, state] = log.calls[1];
    expect(endEvent).toBe(up);
    expect(endEvent.target).toBe(byTestId('pane'));
    expect({ x: endEvent.clientX, y: endEvent.clientY }).toEqual(drop);
    expect(state).toMatchObject({ cancelled: false, isValid: false, connection: null, toNodeId: null });
    await expect.poll(() => preview()).toBeNull();
  });

  test('dropping back on the start node is refused by the validity gate', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const drop = centerOf(byTestId('a-target-left'));

    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), drop);
    pointerUpAt(drop);

    expect(log.kinds()).toEqual(['start', 'validate', 'end']);
    expect(log.calls[1][1]).toEqual({ source: 'a', sourceHandle: 'right', target: 'a', targetHandle: 'target-left' });
    expect(log.calls[2][2]).toMatchObject({ isValid: false, toNodeId: 'a' });
  });

  test('dragging from a target handle connects in reverse', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const drop = centerOf(byTestId('a-right'));

    const down = pointerDownOn(byTestId('b-target-left'));
    dragPath(centerOf(byTestId('b-target-left')), drop);
    pointerUpAt(drop);

    expect(log.calls[0]).toEqual(['start', down, { nodeId: 'b', handleId: 'target-left', handleType: 'target' }]);
    expect(log.calls.find(([kind]) => kind === 'connect')?.[1]).toEqual({
      source: 'a', sourceHandle: 'right', target: 'b', targetHandle: 'target-left',
    });
  });

  test('Escape cancels the drag: no connection, the end is still reported, the pointerup is ignored', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const appEscape = vi.fn();
    window.addEventListener('keydown', appEscape);
    const drop = centerOf(byTestId('card-b'));

    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), drop);
    await expect.poll(() => preview()).not.toBeNull();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(escape);
    pointerUpAt(drop);
    window.removeEventListener('keydown', appEscape);

    expect(log.kinds()).toEqual(['start', 'end']);
    expect(log.calls[1][1]).toBe(escape);
    expect(log.calls[1][2]).toMatchObject({ cancelled: true, isValid: false, connection: null });
    // The drag owns Escape while it runs; the app's own Escape handling must not also fire.
    expect(escape.defaultPrevented).toBe(true);
    expect(appEscape).not.toHaveBeenCalled();
    await expect.poll(() => preview()).toBeNull();
  });

  test('a click on a handle without movement is not a connection', async () => {
    const log = recorder();
    await render(<Canvas callbacks={log.callbacks} />);
    const handle = byTestId('a-right');

    pointerDownOn(handle);
    pointerUpAt(centerOf(handle));

    expect(log.calls).toEqual([]);
    expect(preview()).toBeNull();
  });

  test('the preview start follows the handle when the viewport changes mid-drag', async () => {
    const log = recorder();
    const listeners = new Set();
    const api = {
      onViewportChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    };
    await render(<Canvas callbacks={log.callbacks} api={api} />);
    const pointer = emptyPoint();

    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), pointer);
    await expect.poll(() => previewEndpoints()?.from).toEqual(containerPoint(centerOf(byTestId('a-right'))));
    expect(listeners.size).toBe(1);

    // Simulate a pan: the host moves, the pointer stays put.
    byTestId('node-a').style.left = `${CARDS.a.x + 25}px`;
    listeners.forEach((listener) => listener({ x: 25, y: 0, zoom: 1 }));
    await expect.poll(() => previewEndpoints()?.from).toEqual(containerPoint(centerOf(byTestId('a-right'))));
    expect(previewEndpoints().to).toEqual(containerPoint(pointer));

    pointerUpAt(pointer);
    expect(listeners.size).toBe(0);
  });

  test('when disabled it renders nothing and leaves handle presses to the canvas', async () => {
    const log = recorder();
    const screen = await render(<Canvas callbacks={log.callbacks} enabled={false} />);
    const hostDowns = vi.fn();
    byTestId('node-a').addEventListener('pointerdown', hostDowns);

    const down = pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), centerOf(byTestId('card-b')));
    pointerUpAt(centerOf(byTestId('card-b')));

    expect(down.defaultPrevented).toBe(false);
    expect(hostDowns).toHaveBeenCalledTimes(1);
    expect(log.calls).toEqual([]);
    expect(preview()).toBeNull();

    // Re-enabling attaches the listener again.
    await screen.rerender(<Canvas callbacks={log.callbacks} enabled />);
    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), centerOf(byTestId('card-b')));
    pointerUpAt(centerOf(byTestId('card-b')));
    expect(log.kinds()).toEqual(['start', 'validate', 'connect', 'end']);
  });

  test('unmounting mid-drag removes every listener without reporting a drop', async () => {
    const log = recorder();
    const screen = await render(<Canvas callbacks={log.callbacks} />);
    const drop = emptyPoint();
    pointerDownOn(byTestId('a-right'));
    dragPath(centerOf(byTestId('a-right')), drop);
    await expect.poll(() => preview()).not.toBeNull();

    await screen.unmount();
    pointerUpAt(drop);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(log.kinds()).toEqual(['start']);
  });
});

// The real card: its handles carry the DOM contract the layer and the e2e
// helpers rely on, and a drag between two real cards connects them.
function CardHost({ id, x, y, children }) {
  return (
    <div className="graph-node" data-graph-node data-id={id} data-testid="graph-node" style={{ position: 'absolute', left: x, top: y }}>
      {children}
    </div>
  );
}

function RealCards({ store, callbacks, layerEnabled = true }) {
  const rootRef = useRef(null);
  const yjs = useMemo(() => ({
    updateEntityField: (id, field, value) => store.set(entityAtomFamily(id), { ...store.get(entityAtomFamily(id)), [field]: value }),
    persistenceState: 'accepted',
  }), [store]);
  return (
    <Provider store={store}>
      <YjsProvider value={yjs}>
        <NodeMeasurementProvider refresh={() => {}}>
          <div ref={rootRef} data-testid="root" style={{ position: 'relative', width: ROOT.width, height: ROOT.height }}>
            <div data-testid="pane" style={{ position: 'absolute', inset: 0 }} />
            <CardHost id="card-1" x={30} y={30}><CustomNode id="card-1" data={{ label: 'One' }} selected={false} /></CardHost>
            <CardHost id="card-2" x={210} y={170}><CustomNode id="card-2" data={{ label: 'Two' }} selected={false} /></CardHost>
            <ConnectionLayer containerRef={rootRef} enabled={layerEnabled} {...callbacks} />
          </div>
        </NodeMeasurementProvider>
      </YjsProvider>
    </Provider>
  );
}

function cardStore() {
  const store = createStore();
  store.set(entityAtomFamily('card-1'), { concept_uuid: 'card-1', type_name: 'musician', label: 'One', has_wiki: true });
  store.set(entityAtomFamily('card-2'), { concept_uuid: 'card-2', type_name: 'musician', label: 'Two', has_wiki: true });
  return store;
}

const POSITIONS = ['top', 'right', 'bottom', 'left'];

describe('CustomNode inside a node host', () => {
  test('eight handles sit centred on the card border, hidden until the card is hovered', async () => {
    const screen = await render(<RealCards store={cardStore()} callbacks={recorder().callbacks} />);
    await expect.element(screen.getByText('One')).toBeVisible();
    const host = document.querySelector('[data-graph-node][data-id="card-1"]');
    const card = host.querySelector('[data-testid="node-drag-handle"]');
    const handles = [...host.querySelectorAll('[data-handle]')];
    expect(handles).toHaveLength(8);

    for (const type of ['source', 'target']) {
      for (const position of POSITIONS) {
        const handleId = type === 'source' ? position : `target-${position}`;
        const handle = host.querySelector(`[data-handle][data-handle-type="${type}"][data-handle-position="${position}"]`);
        expect(handle, `${type} ${position}`).not.toBeNull();
        expect(handle.getAttribute('data-handleid')).toBe(handleId);
        expect(handle.getAttribute('data-testid')).toBe(`node-${type}-handle-${position}`);
        const rect = handle.getBoundingClientRect();
        expect(rect.width).toBeCloseTo(10, 0);
        expect(rect.height).toBeCloseTo(10, 0);
        expect(parseFloat(getComputedStyle(handle).opacity)).toBeLessThan(0.01);
        const centre = centerOf(handle);
        const box = card.getBoundingClientRect();
        const expected = {
          top: { x: box.left + box.width / 2, y: box.top },
          right: { x: box.right, y: box.top + box.height / 2 },
          bottom: { x: box.left + box.width / 2, y: box.bottom },
          left: { x: box.left, y: box.top + box.height / 2 },
        }[position];
        expect(centre.x, `${type} ${position} x`).toBeCloseTo(expected.x, 0);
        expect(centre.y, `${type} ${position} y`).toBeCloseTo(expected.y, 0);
      }
    }

    await userEvent.hover(card);
    await expect.poll(() => handles.every((handle) => parseFloat(getComputedStyle(handle).opacity) > 0.99)).toBe(true);
  });

  test('the handle a pointer lands on is the source handle, so a drag runs from the grabbed card', async () => {
    await render(<RealCards store={cardStore()} callbacks={recorder().callbacks} />);
    const host = document.querySelector('[data-graph-node][data-id="card-1"]');
    for (const position of POSITIONS) {
      const centre = centerOf(host.querySelector(`[data-testid="node-source-handle-${position}"]`));
      expect(document.elementFromPoint(centre.x, centre.y).getAttribute('data-handleid')).toBe(position);
    }
  });

  test('a handle press never reaches the node host, even without the connection layer', async () => {
    await render(<RealCards store={cardStore()} callbacks={recorder().callbacks} layerEnabled={false} />);
    const host = document.querySelector('[data-graph-node][data-id="card-1"]');
    const hostDowns = vi.fn();
    host.addEventListener('pointerdown', hostDowns);
    host.addEventListener('mousedown', hostDowns);
    const handle = host.querySelector('[data-testid="node-source-handle-top"]');
    const point = centerOf(handle);
    const pointerDown = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, button: 0 });
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, button: 0 });
    handle.dispatchEvent(pointerDown);
    handle.dispatchEvent(mouseDown);
    expect(hostDowns).not.toHaveBeenCalled();
    expect(mouseDown.defaultPrevented).toBe(false);
  });

  test('presses inside the rename input never reach the node host', async () => {
    const screen = await render(<RealCards store={cardStore()} callbacks={recorder().callbacks} layerEnabled={false} />);
    const host = document.querySelector('[data-graph-node][data-id="card-1"]');
    const hostEvents = vi.fn();
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) host.addEventListener(type, hostEvents);

    window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId: 'card-1' } }));
    const input = screen.getByRole('textbox', { name: 'Rename One' });
    await expect.element(input).toHaveFocus();
    const element = input.element();
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      const EventType = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      element.dispatchEvent(new EventType(type, { bubbles: true, cancelable: true, button: 0 }));
    }

    expect(hostEvents).not.toHaveBeenCalled();
    await expect.element(input).toBeInTheDocument();
  });

  test('dragging from one real card to another connects them through the layer', async () => {
    const log = recorder();
    await render(<RealCards store={cardStore()} callbacks={log.callbacks} />);
    const from = document.querySelector('[data-graph-node][data-id="card-1"] [data-testid="node-source-handle-bottom"]');
    const to = document.querySelector('[data-graph-node][data-id="card-2"] [data-testid="node-target-handle-top"]');
    const drop = centerOf(to);

    pointerDownOn(from);
    dragPath(centerOf(from), drop, 10);
    pointerUpAt(drop);

    expect(log.calls[0][2]).toEqual({ nodeId: 'card-1', handleId: 'bottom', handleType: 'source' });
    expect(log.calls.find(([kind]) => kind === 'connect')?.[1]).toEqual({
      source: 'card-1', sourceHandle: 'bottom', target: 'card-2', targetHandle: 'target-top',
    });
    expect(log.kinds().at(-1)).toBe('end');
  });
});
