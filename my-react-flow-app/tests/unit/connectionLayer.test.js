import { describe, expect, it, vi } from 'vitest';
import {
  CONNECTION_DRAG_THRESHOLD_PX,
  buildConnection,
  createConnectionSession,
  hasExceededDragThreshold,
  previewLinePath,
  resolveDropTarget,
  toContainerPoint,
} from '../../src/graph/connection/connectionController';

const fromSourceTop = { nodeId: 'a', handleId: 'top', handleType: 'source' };
const fromTargetTop = { nodeId: 'a', handleId: 'target-top', handleType: 'target' };

function hit(nodeId, handleId = null, handleType = null) {
  return { nodeId, handleId, handleType };
}

function recorder({ valid = true } = {}) {
  const calls = [];
  const callbacks = {
    onConnectStart: vi.fn((event, params) => calls.push(['start', event, params])),
    onConnect: vi.fn((connection) => calls.push(['connect', connection])),
    onConnectEnd: vi.fn((event, state) => calls.push(['end', event, state])),
    isValidConnection: vi.fn((connection) => {
      calls.push(['validate', connection]);
      return typeof valid === 'function' ? valid(connection) : valid;
    }),
  };
  return { calls, callbacks, getCallbacks: () => callbacks };
}

function startSession(from, getCallbacks, startPoint = { x: 100, y: 100 }) {
  const startEvent = { type: 'pointerdown', clientX: startPoint.x, clientY: startPoint.y };
  const session = createConnectionSession({ from, startEvent, startPoint, getCallbacks });
  return { session, startEvent };
}

describe('drop hit resolution', () => {
  it('returns null when nothing under the pointer belongs to a node', () => {
    expect(resolveDropTarget([], 'source')).toBeNull();
    expect(resolveDropTarget([hit(null), hit(null)], 'source')).toBeNull();
  });

  it('takes the topmost node and no handle when the drop is on the card body', () => {
    expect(resolveDropTarget([hit(null), hit('b'), hit('c')], 'source'))
      .toEqual({ nodeId: 'b', handleId: null, handleType: null });
  });

  it('takes the handle under the pointer when it belongs to the hit node', () => {
    expect(resolveDropTarget([hit('b', 'target-left', 'target'), hit('b')], 'source'))
      .toEqual({ nodeId: 'b', handleId: 'target-left', handleType: 'target' });
  });

  it('prefers the opposite handle type where source and target handles overlap', () => {
    const stacked = [hit('b', 'top', 'source'), hit('b', 'target-top', 'target'), hit('b')];
    expect(resolveDropTarget(stacked, 'source')).toEqual({ nodeId: 'b', handleId: 'target-top', handleType: 'target' });
    expect(resolveDropTarget(stacked, 'target')).toEqual({ nodeId: 'b', handleId: 'top', handleType: 'source' });
  });

  it('ignores handles of a node lower in the stack', () => {
    expect(resolveDropTarget([hit('b'), hit('c', 'target-top', 'target')], 'source'))
      .toEqual({ nodeId: 'b', handleId: null, handleType: null });
  });

  it('normalises node and handle ids to strings', () => {
    expect(resolveDropTarget([hit(7, 'top', 'source')], 'target'))
      .toEqual({ nodeId: '7', handleId: 'top', handleType: 'source' });
  });
});

describe('connection construction', () => {
  it('connects from the drag start to the dropped node for a source handle', () => {
    expect(buildConnection(fromSourceTop, { nodeId: 'b', handleId: 'target-left' })).toEqual({
      source: 'a', sourceHandle: 'top', target: 'b', targetHandle: 'target-left',
    });
  });

  it('uses null for a drop on the card body rather than a handle', () => {
    expect(buildConnection(fromSourceTop, { nodeId: 'b', handleId: null })).toEqual({
      source: 'a', sourceHandle: 'top', target: 'b', targetHandle: null,
    });
  });

  it('connects in reverse when the drag started on a target handle', () => {
    expect(buildConnection(fromTargetTop, { nodeId: 'b', handleId: 'right' })).toEqual({
      source: 'b', sourceHandle: 'right', target: 'a', targetHandle: 'target-top',
    });
  });
});

describe('drag threshold', () => {
  it('starts only once the pointer moved further than one pixel', () => {
    expect(CONNECTION_DRAG_THRESHOLD_PX).toBe(1);
    expect(hasExceededDragThreshold({ x: 10, y: 10 }, { x: 11, y: 10 })).toBe(false);
    expect(hasExceededDragThreshold({ x: 10, y: 10 }, { x: 11, y: 11 })).toBe(true);
    expect(hasExceededDragThreshold({ x: 10, y: 10 }, { x: 10, y: 14 }, 5)).toBe(false);
  });
});

describe('connection session call order', () => {
  it('announces the start once, with the pointerdown event and the handle that was grabbed', () => {
    const { calls, getCallbacks } = recorder();
    const { session, startEvent } = startSession(fromSourceTop, getCallbacks);
    expect(session.move({ x: 100.5, y: 100 })).toBe(false);
    expect(calls).toEqual([]);
    expect(session.move({ x: 130, y: 140 })).toBe(true);
    expect(session.move({ x: 150, y: 160 })).toBe(true);
    expect(calls).toEqual([['start', startEvent, { nodeId: 'a', handleId: 'top', handleType: 'source' }]]);
    expect(session.phase).toBe('active');
  });

  it('validates, connects and then ends when dropped on another node', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromSourceTop, getCallbacks);
    session.move({ x: 200, y: 200 });
    const upEvent = { type: 'pointerup', clientX: 300, clientY: 300 };
    const state = session.end(upEvent, { nodeId: 'b', handleId: 'target-top', handleType: 'target' });
    const connection = { source: 'a', sourceHandle: 'top', target: 'b', targetHandle: 'target-top' };
    expect(calls.map(([kind]) => kind)).toEqual(['start', 'validate', 'connect', 'end']);
    expect(calls[2][1]).toEqual(connection);
    expect(calls[3][1]).toBe(upEvent);
    expect(state).toEqual({
      cancelled: false, isValid: true, connection,
      fromNodeId: 'a', fromHandleId: 'top', fromHandleType: 'source', toNodeId: 'b', toHandleId: 'target-top',
    });
    expect(calls[3][2]).toEqual(state);
    expect(session.phase).toBe('ended');
  });

  it('skips onConnect but still ends when the connection is not valid', () => {
    const { calls, getCallbacks } = recorder({ valid: (connection) => connection.source !== connection.target });
    const { session } = startSession(fromSourceTop, getCallbacks);
    session.move({ x: 120, y: 120 });
    const state = session.end({ type: 'pointerup' }, { nodeId: 'a', handleId: 'target-top', handleType: 'target' });
    expect(calls.map(([kind]) => kind)).toEqual(['start', 'validate', 'end']);
    expect(state.isValid).toBe(false);
    expect(state.connection).toEqual({ source: 'a', sourceHandle: 'top', target: 'a', targetHandle: 'target-top' });
  });

  it('only ends, without validating, when dropped on empty canvas', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromSourceTop, getCallbacks);
    session.move({ x: 120, y: 120 });
    const upEvent = { type: 'pointerup', clientX: 40, clientY: 50 };
    const state = session.end(upEvent, null);
    expect(calls.map(([kind]) => kind)).toEqual(['start', 'end']);
    expect(calls[1][1]).toBe(upEvent);
    expect(state).toMatchObject({ cancelled: false, isValid: false, connection: null, toNodeId: null, toHandleId: null });
  });

  it('passes the reversed connection to the validity gate and onConnect for a target-handle drag', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromTargetTop, getCallbacks);
    session.move({ x: 120, y: 120 });
    session.end({ type: 'pointerup' }, { nodeId: 'b', handleId: 'top', handleType: 'source' });
    const reversed = { source: 'b', sourceHandle: 'top', target: 'a', targetHandle: 'target-top' };
    expect(calls[1]).toEqual(['validate', reversed]);
    expect(calls[2]).toEqual(['connect', reversed]);
  });

  it('treats a missing validity gate as always valid', () => {
    const onConnect = vi.fn();
    const onConnectEnd = vi.fn();
    const session = createConnectionSession({
      from: fromSourceTop, startEvent: {}, startPoint: { x: 0, y: 0 },
      getCallbacks: () => ({ onConnect, onConnectEnd }),
    });
    session.move({ x: 10, y: 10 });
    session.end({}, { nodeId: 'b', handleId: null });
    expect(onConnect).toHaveBeenCalledWith({ source: 'a', sourceHandle: 'top', target: 'b', targetHandle: null });
    expect(onConnectEnd).toHaveBeenCalledTimes(1);
  });

  it('reads the latest callbacks at every step', () => {
    const first = recorder();
    const second = recorder();
    let current = first.callbacks;
    const { session } = startSession(fromSourceTop, () => current);
    session.move({ x: 150, y: 150 });
    current = second.callbacks;
    session.end({}, { nodeId: 'b', handleId: null });
    expect(first.calls.map(([kind]) => kind)).toEqual(['start']);
    expect(second.calls.map(([kind]) => kind)).toEqual(['validate', 'connect', 'end']);
  });

  it('fires nothing for a press and release that never passed the threshold', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromSourceTop, getCallbacks);
    session.move({ x: 100, y: 101 });
    expect(session.end({ type: 'pointerup' }, { nodeId: 'b', handleId: null })).toBeNull();
    expect(calls).toEqual([]);
    expect(session.phase).toBe('ended');
  });

  it('cancels without connecting but still ends the connection', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromSourceTop, getCallbacks);
    session.move({ x: 150, y: 150 });
    const escape = { type: 'keydown', key: 'Escape' };
    const state = session.cancel(escape);
    expect(calls.map(([kind]) => kind)).toEqual(['start', 'end']);
    expect(calls[1][1]).toBe(escape);
    expect(state).toMatchObject({ cancelled: true, isValid: false, connection: null, fromNodeId: 'a' });
  });

  it('ignores every step after the session ended', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromSourceTop, getCallbacks);
    session.move({ x: 150, y: 150 });
    session.end({}, null);
    expect(session.move({ x: 200, y: 200 })).toBe(false);
    expect(session.end({}, { nodeId: 'b', handleId: null })).toBeNull();
    expect(session.cancel({})).toBeNull();
    expect(calls.map(([kind]) => kind)).toEqual(['start', 'end']);
  });

  it('cancelling before the threshold fires nothing', () => {
    const { calls, getCallbacks } = recorder();
    const { session } = startSession(fromSourceTop, getCallbacks);
    expect(session.cancel({ type: 'keydown' })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('still ends the connection when onConnect throws, then rethrows', () => {
    const onConnectEnd = vi.fn();
    const failure = new Error('write failed');
    const session = createConnectionSession({
      from: fromSourceTop, startEvent: {}, startPoint: { x: 0, y: 0 },
      getCallbacks: () => ({ onConnect: () => { throw failure; }, onConnectEnd }),
    });
    session.move({ x: 10, y: 10 });
    expect(() => session.end({}, { nodeId: 'b', handleId: null })).toThrow(failure);
    expect(onConnectEnd).toHaveBeenCalledTimes(1);
  });
});

describe('preview geometry', () => {
  it('converts client coordinates to container coordinates', () => {
    expect(toContainerPoint({ x: 150, y: 90 }, { left: 100, top: 40 })).toEqual({ x: 50, y: 50 });
  });

  it('draws a straight line from the handle centre to the pointer', () => {
    expect(previewLinePath({ x: 10, y: 20 }, { x: 110.5, y: 70 })).toBe('M 10 20 L 110.5 70');
  });
});
