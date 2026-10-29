import { describe, expect, it, vi } from 'vitest';
import { createGraphApi } from '../../src/graph/graphApi';
import {
  INFINITE_EXTENT,
  constrainViewport,
  flowRectFromScreenRect,
  getNodeIdsInsideRect,
  getRectsBounds,
  getViewportForBounds,
  interpolateViewport,
  panOnScrollDelta,
  wheelZoomFactor,
  zoomAroundPoint,
} from '../../src/graph/viewportMath';

// The useReactFlow() replacement (plans/g6-port-contract.md §7) and the
// React Flow viewport maths GraphCanvas reproduces on top of G6's camera.

describe('createGraphApi while detached', () => {
  it('answers with identity values and resolved promises', async () => {
    const api = createGraphApi();
    expect(api.isAttached()).toBe(false);
    expect(api.getGraph()).toBeNull();
    expect(api.getViewport()).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(api.getNodes()).toEqual([]);
    expect(api.getEdges()).toEqual([]);
    expect(api.getNode('a')).toBeUndefined();
    expect(api.getEdgeLabelScreenPosition('e1')).toBeNull();
    expect(api.screenToFlowPosition({ x: 3, y: 4 })).toEqual({ x: 3, y: 4 });
    expect(api.flowToScreenPosition({ x: 3, y: 4 })).toEqual({ x: 3, y: 4 });
    await expect(api.setViewport({ x: 1, y: 2, zoom: 3 })).resolves.toBeUndefined();
    await expect(api.fitView()).resolves.toBeUndefined();
    await expect(api.zoomTo(2)).resolves.toBeUndefined();
    expect(() => api.updateNodeInternals('a')).not.toThrow();
  });

  it('keeps every method usable when destructured (App destructures useReactFlow())', () => {
    const api = createGraphApi();
    const { getNode, getNodes, getViewport, setViewport, screenToFlowPosition } = api;
    api._attach({
      graph: {},
      getViewport: () => ({ x: 5, y: 6, zoom: 2 }),
      setViewport: vi.fn(() => Promise.resolve()),
      getNodes: () => [{ id: 'a', position: { x: 0, y: 0 } }, { id: '7', position: { x: 1, y: 1 } }],
      screenToFlowPosition: (point) => ({ x: point.x / 2, y: point.y / 2 }),
    });
    expect(getNode(7)).toEqual({ id: '7', position: { x: 1, y: 1 } });
    expect(getNodes()).toHaveLength(2);
    expect(getViewport()).toEqual({ x: 5, y: 6, zoom: 2 });
    expect(screenToFlowPosition({ x: 10, y: 20 })).toEqual({ x: 5, y: 10 });
    setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 0 });
    expect(api.isAttached()).toBe(true);
  });

  it('never rejects a setter, even when the attachment throws', async () => {
    const api = createGraphApi();
    api._attach({
      graph: {},
      setViewport: () => { throw new Error('destroyed'); },
      fitView: () => Promise.reject(new Error('destroyed')),
      zoomTo: () => Promise.reject(new Error('destroyed')),
    });
    await expect(api.setViewport({ x: 0, y: 0, zoom: 1 })).resolves.toBeUndefined();
    await expect(api.fitView()).resolves.toBeUndefined();
    await expect(api.zoomTo(1)).resolves.toBeUndefined();
  });

  it('deselectEdges is a no-op while detached and delegates once attached', () => {
    const api = createGraphApi();
    const { deselectEdges } = api;
    expect(() => deselectEdges()).not.toThrow();
    const attachment = { graph: {}, deselectEdges: vi.fn() };
    api._attach(attachment);
    deselectEdges();
    expect(attachment.deselectEdges).toHaveBeenCalledTimes(1);
    api._detach(attachment);
    deselectEdges();
    expect(attachment.deselectEdges).toHaveBeenCalledTimes(1);
  });

  it('delivers viewport changes to subscribers until they unsubscribe', () => {
    const api = createGraphApi();
    const listener = vi.fn();
    const unsubscribe = api.onViewportChange(listener);
    api._emitViewportChange({ x: 1, y: 2, zoom: 3 });
    unsubscribe();
    api._emitViewportChange({ x: 4, y: 5, zoom: 6 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ x: 1, y: 2, zoom: 3 });
  });

  it('returns to identity values after detach', () => {
    const api = createGraphApi();
    api._attach({ graph: {}, getViewport: () => ({ x: 5, y: 6, zoom: 2 }) });
    api._detach();
    expect(api.getViewport()).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(api.getGraph()).toBeNull();
  });

  it('only detaches the attachment it was given (StrictMode remounts)', () => {
    const api = createGraphApi();
    const first = { graph: { name: 'first' } };
    const second = { graph: { name: 'second' } };
    api._attach(first);
    api._attach(second);
    api._detach(first);
    expect(api.getGraph()).toBe(second.graph);
  });
});

describe('constrainViewport (d3-zoom translateExtent semantics)', () => {
  const size = { width: 500, height: 400 };
  const extent = [[0, 0], [1000, 1000]];

  it('leaves the viewport alone for an infinite extent', () => {
    expect(constrainViewport({ x: 123, y: -45, zoom: 0.7 }, size, INFINITE_EXTENT)).toEqual({ x: 123, y: -45, zoom: 0.7 });
  });

  it('pulls the left/top edge back onto the extent', () => {
    expect(constrainViewport({ x: 100, y: 50, zoom: 1 }, size, extent)).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('pulls the right/bottom edge back onto the extent', () => {
    expect(constrainViewport({ x: -800, y: -900, zoom: 1 }, size, extent)).toEqual({ x: -500, y: -600, zoom: 1 });
  });

  it('centres the extent when the view is larger than it', () => {
    expect(constrainViewport({ x: 0, y: 0, zoom: 0.25 }, size, extent)).toEqual({ x: 125, y: 75, zoom: 0.25 });
  });
});

describe('getViewportForBounds (React Flow fitView maths)', () => {
  it('fits with padding as a fraction of the viewport, centred', () => {
    expect(getViewportForBounds({ x: 0, y: 0, width: 1000, height: 500 }, 1000, 500, 0.5, 2, 0.1))
      .toEqual({ x: 45, y: 22.5, zoom: 0.91 });
  });

  it('clamps the zoom to maxZoom and centres small content', () => {
    expect(getViewportForBounds({ x: 100, y: 100, width: 100, height: 50 }, 1000, 500, 0.5, 1, 0.1))
      .toEqual({ x: 350, y: 125, zoom: 1 });
  });

  it('honours minZoom 0 for very wide content', () => {
    const viewport = getViewportForBounds({ x: 0, y: 0, width: 100000, height: 10 }, 1000, 500, 0, 1, 0.1);
    expect(viewport.zoom).toBeCloseTo(0.0091, 6);
  });
});

describe('selection geometry', () => {
  const rects = [
    { id: 'a', x: 0, y: 0, width: 100, height: 50 },
    { id: 'b', x: 200, y: 0, width: 100, height: 50 },
  ];

  it('bounds a set of rectangles', () => {
    expect(getRectsBounds(rects)).toEqual({ x: 0, y: 0, width: 300, height: 50 });
  });

  it('selects nodes that partially overlap the box and not ones that only touch it', () => {
    expect(getNodeIdsInsideRect(rects, { x: 90, y: 40, width: 20, height: 20 })).toEqual(['a']);
    expect(getNodeIdsInsideRect(rects, { x: 100, y: 0, width: 100, height: 50 })).toEqual([]);
    expect(getNodeIdsInsideRect(rects, { x: 50, y: 10, width: 200, height: 5 })).toEqual(['a', 'b']);
  });

  it('converts a container-relative box into flow coordinates', () => {
    expect(flowRectFromScreenRect({ x: 110, y: 70, width: 40, height: 20 }, { x: 10, y: 20, zoom: 2 }))
      .toEqual({ x: 50, y: 25, width: 20, height: 10 });
  });
});

describe('wheel and zoom maths (React Flow panOnScroll / pinch)', () => {
  it('pans by half the wheel delta in screen pixels', () => {
    expect(panOnScrollDelta({ deltaX: 10, deltaY: 40, deltaMode: 0, shiftKey: false }, { isMac: true }))
      .toEqual({ x: -5, y: -20 });
    expect(panOnScrollDelta({ deltaX: 0, deltaY: 2, deltaMode: 1, shiftKey: false }, { isMac: true }))
      .toEqual({ x: 0, y: -20 });
  });

  it('turns shift+wheel into horizontal panning off macOS', () => {
    expect(panOnScrollDelta({ deltaX: 0, deltaY: 40, deltaMode: 0, shiftKey: true }, { isMac: false }))
      .toEqual({ x: -20, y: 0 });
  });

  it('zooms by 2^(-deltaY·0.002), ten times faster for a macOS pinch', () => {
    expect(wheelZoomFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false }, { isMac: true })).toBeCloseTo(2 ** 0.2, 10);
    expect(wheelZoomFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true }, { isMac: true })).toBeCloseTo(2 ** 0.2, 10);
    expect(wheelZoomFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true }, { isMac: false })).toBeCloseTo(2 ** 0.02, 10);
  });

  it('keeps the flow point under the pointer fixed while zooming', () => {
    const next = zoomAroundPoint({ x: 10, y: 20, zoom: 1 }, 2, { x: 110, y: 120 });
    expect(next).toEqual({ x: -90, y: -80, zoom: 2 });
  });

  it('interpolates between viewports and lands exactly on both ends', () => {
    const from = { x: 0, y: 0, zoom: 1 };
    const to = { x: -300, y: 120, zoom: 2.5 };
    const size = { width: 800, height: 600 };
    expect(interpolateViewport(from, to, 0, size)).toEqual(from);
    expect(interpolateViewport(from, to, 1, size)).toEqual(to);
    const middle = interpolateViewport(from, to, 0.5, size);
    expect(middle.zoom).toBeGreaterThan(1);
    expect(middle.zoom).toBeLessThan(2.5);
  });
});
