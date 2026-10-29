import { describe, expect, it } from 'vitest';
import {
  calculateControlOffset,
  getBezierEdgePoints,
  sideOfHandle,
} from '../../src/graph/edgeGeometry';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  createAppliedState,
  edgeStyleOf,
  resolveNodeSize,
  syncGraphData,
} from '../../src/graph/syncGraphData';

// Props → G6 diff (plans/g6-port-contract.md §4). The function is pure: it
// receives the previous and next controlled arrays plus what was last written
// to G6, and returns the minimal set of G6 data calls.

function node(id, fields = {}) {
  return { id, type: 'custom', position: { x: 0, y: 0 }, data: { label: id }, ...fields };
}

function edge(id, source, target, fields = {}) {
  return { id, source, target, label: '', type: 'default', ...fields };
}

const identityColor = (value) => value;

function sync(next, previous = {}, options = {}) {
  return syncGraphData({
    nodes: next.nodes ?? [],
    edges: next.edges ?? [],
    prevNodes: previous.nodes ?? null,
    prevEdges: previous.edges ?? null,
    applied: options.applied ?? createAppliedState(),
    sizes: options.sizes ?? new Map(),
    draggingIds: options.draggingIds ?? new Set(),
    positionOverrides: options.positionOverrides ?? null,
    selectedEdgeIds: options.selectedEdgeIds ?? new Set(),
    resolveColor: options.resolveColor ?? identityColor,
    fontFamily: options.fontFamily ?? 'sans-serif',
    force: options.force ?? false,
  });
}

function emptyDiff(result) {
  return {
    addNodes: result.addNodes.length,
    updateNodes: result.updateNodes.length,
    removeNodeIds: result.removeNodeIds.length,
    addEdges: result.addEdges.length,
    updateEdges: result.updateEdges.length,
    removeEdgeIds: result.removeEdgeIds.length,
    stateChanges: Object.keys(result.stateChanges).length,
  };
}

const NO_WORK = {
  addNodes: 0, updateNodes: 0, removeNodeIds: 0, addEdges: 0, updateEdges: 0, removeEdgeIds: 0, stateChanges: 0,
};

describe('resolveNodeSize', () => {
  it.each([
    ['the host measurement first', node('a', { measured: { width: 10, height: 20 }, width: 30, height: 40 }), { width: 50, height: 60 }, { width: 50, height: 60 }],
    ['the model measurement next', node('a', { measured: { width: 10, height: 20 }, width: 30, height: 40 }), undefined, { width: 10, height: 20 }],
    ['explicit width/height next', node('a', { width: 30, height: 40 }), undefined, { width: 30, height: 40 }],
    ['160 × 80 before any measurement', node('a'), undefined, { width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT }],
    ['the default for a zero-size measurement', node('a', { measured: { width: 0, height: 0 } }), { width: 0, height: 0 }, { width: 160, height: 80 }],
  ])('uses %s', (_name, model, host, expected) => {
    expect(resolveNodeSize(model, host)).toEqual(expected);
  });
});

describe('syncGraphData: nodes', () => {
  it('adds an html node centred on the top-left model position with dx/dy = -size/2', () => {
    const result = sync({ nodes: [node('a', { position: { x: 40, y: 60 }, measured: { width: 100, height: 50 } })] });
    expect(result.addNodes).toEqual([{
      id: 'a',
      type: 'html',
      style: { x: 90, y: 85, size: [100, 50], dx: -50, dy: -25, zIndex: 0, pointerEvents: 'none' },
      states: [],
    }]);
    expect(result.applied.nodes.get('a')).toMatchObject({ x: 90, y: 85, width: 100, height: 50, zIndex: 0, selected: false });
  });

  it('stringifies ids and maps selected to the G6 "selected" state with a raised z-index', () => {
    const result = sync({ nodes: [node(7, { selected: true })] });
    expect(result.addNodes[0]).toMatchObject({ id: '7', states: ['selected'], style: { zIndex: 1 } });
  });

  it('does no work when every node reference is unchanged', () => {
    const nodes = [node('a'), node('b', { position: { x: 300, y: 0 } })];
    const first = sync({ nodes });
    const second = sync({ nodes: [...nodes] }, { nodes }, { applied: first.applied });
    expect(emptyDiff(second)).toEqual(NO_WORK);
  });

  it('does not write a position that equals the current G6 position (echoed drag)', () => {
    const a = node('a', { position: { x: 0, y: 0 } });
    const first = sync({ nodes: [a] });
    // The drag already moved G6 to the new place; the model echo arrives later.
    first.applied.nodes.set('a', { ...first.applied.nodes.get('a'), x: 130, y: 90 });
    const echoed = { ...a, position: { x: 50, y: 50 } };
    const result = sync({ nodes: [echoed] }, { nodes: [a] }, { applied: first.applied });
    expect(emptyDiff(result)).toEqual(NO_WORK);
  });

  it('never writes positions for ids being dragged, even when they differ', () => {
    const a = node('a');
    const first = sync({ nodes: [a] });
    const stale = { ...a, position: { x: -500, y: -500 }, dragging: true };
    const result = sync({ nodes: [stale] }, { nodes: [a] }, { applied: first.applied, draggingIds: new Set(['a']) });
    const patches = result.updateNodes.map((update) => update.style);
    expect(patches.every((style) => !('x' in style) && !('y' in style))).toBe(true);
  });

  it('uses a drag overlay position instead of a model position that has not caught up yet', () => {
    const a = node('a');
    const first = sync({ nodes: [a] });
    first.applied.nodes.set('a', { ...first.applied.nodes.get('a'), x: 180, y: 140, zIndex: 2, dragging: true });
    // The drag just ended; the model still holds the start position.
    const result = sync({ nodes: [a] }, { nodes: [a] }, {
      applied: first.applied, positionOverrides: new Map([['a', { x: 100, y: 100 }]]),
    });
    expect(result.updateNodes).toEqual([{ id: 'a', style: { zIndex: 0 } }]);
  });

  it('writes a changed position as an x/y patch', () => {
    const a = node('a');
    const first = sync({ nodes: [a] });
    const moved = { ...a, position: { x: 20, y: -10 } };
    const result = sync({ nodes: [moved] }, { nodes: [a] }, { applied: first.applied });
    expect(result.updateNodes).toEqual([{ id: 'a', style: { x: 100, y: 30 } }]);
    expect(result.applied.nodes.get('a')).toMatchObject({ x: 100, y: 30 });
  });

  it('recomputes size, dx/dy and the centre when the measurement changes, keeping the top-left fixed', () => {
    const a = node('a', { position: { x: 10, y: 10 } });
    const first = sync({ nodes: [a] });
    const result = sync({ nodes: [a] }, { nodes: [a] }, {
      applied: first.applied, sizes: new Map([['a', { width: 200, height: 100 }]]),
    });
    expect(result.updateNodes).toEqual([{ id: 'a', style: { x: 110, y: 60, size: [200, 100], dx: -100, dy: -50 } }]);
  });

  it('emits a state change (not a style update) when only the selection changes', () => {
    const a = node('a');
    const first = sync({ nodes: [a] });
    const selected = { ...a, selected: true };
    const result = sync({ nodes: [selected] }, { nodes: [a] }, { applied: first.applied });
    expect(result.stateChanges).toEqual({ a: ['selected'] });
    expect(result.updateNodes).toEqual([{ id: 'a', style: { zIndex: 1 } }]);
    const cleared = sync({ nodes: [a] }, { nodes: [selected] }, { applied: result.applied });
    expect(cleared.stateChanges).toEqual({ a: [] });
  });

  it('raises dragging nodes above selected ones', () => {
    const result = sync({ nodes: [node('a', { selected: true, dragging: true }), node('b', { selected: true })] });
    expect(result.addNodes.map((datum) => datum.style.zIndex)).toEqual([2, 1]);
  });

  it('removes nodes that left the array', () => {
    const a = node('a'), b = node('b');
    const first = sync({ nodes: [a, b] });
    const result = sync({ nodes: [b] }, { nodes: [a, b] }, { applied: first.applied });
    expect(result.removeNodeIds).toEqual(['a']);
    expect(result.applied.nodes.has('a')).toBe(false);
  });
});

describe('syncGraphData: edges', () => {
  const nodes = [node('a'), node('b', { position: { x: 400, y: 0 } })];

  it('maps a projected React Flow edge to a G6 bezier edge anchored on its handle sides', () => {
    const projected = edge('e1', 'a', 'b', {
      label: 'member of',
      sourceHandle: 'right',
      targetHandle: 'target-left',
      markerEnd: { type: 'arrowclosed', color: '#6b5e54' },
      style: { stroke: '#6b5e54', strokeWidth: 2 },
      labelStyle: { fill: '#666', fontSize: '10px', fontWeight: 'normal', opacity: 1 },
      labelBgStyle: { fill: 'white', fillOpacity: 0.8 },
    });
    const result = sync({ nodes, edges: [projected] });
    expect(result.addEdges).toEqual([{
      id: 'e1',
      source: 'a',
      target: 'b',
      type: 'flow-bezier',
      style: edgeStyleOf(projected, { resolveColor: identityColor, fontFamily: 'sans-serif' }),
      states: [],
    }]);
    expect(result.addEdges[0].style).toMatchObject({
      sourceSide: 'right',
      targetSide: 'left',
      curvature: 0.25,
      stroke: '#6b5e54',
      lineWidth: 2,
      endArrow: true,
      endArrowType: 'triangle',
      endArrowFill: '#6b5e54',
      startArrow: false,
      label: true,
      labelText: 'member of',
      labelFill: '#666',
      labelFontSize: 10,
      labelFontWeight: 'normal',
      labelOpacity: 1,
      labelBackground: true,
      labelBackgroundFill: 'white',
      labelBackgroundFillOpacity: 0.8,
      labelPlacement: 'center',
      labelAutoRotate: false,
      labelFontFamily: 'sans-serif',
    });
    expect(result.addEdges[0].style.increasedLineWidthForHitTesting).toBeGreaterThanOrEqual(12);
  });

  it('patches only the sides when the projection picks other handles', () => {
    const e1 = edge('e1', 'a', 'b', { sourceHandle: 'right', targetHandle: 'target-left' });
    const first = sync({ nodes, edges: [e1] });
    const turned = { ...e1, sourceHandle: 'bottom', targetHandle: 'target-top' };
    const result = sync({ nodes, edges: [turned] }, { nodes, edges: [e1] }, { applied: first.applied });
    expect(result.updateEdges).toEqual([{ id: 'e1', style: { sourceSide: 'bottom', targetSide: 'top' } }]);
  });

  it('falls back to React Flow\'s bottom → top sides for an edge without handles', () => {
    const style = sync({ nodes, edges: [edge('e1', 'a', 'b')] }).addEdges[0].style;
    expect(style).toMatchObject({ sourceSide: 'bottom', targetSide: 'top' });
  });

  it('draws the arrow at the source for a flipped edge (markerStart)', () => {
    const flipped = edge('e1', 'a', 'b', { markerStart: { type: 'arrowclosed', color: '#a8a29e' } });
    const style = sync({ nodes, edges: [flipped] }).addEdges[0].style;
    expect(style).toMatchObject({ startArrow: true, startArrowFill: '#a8a29e', endArrow: false });
  });

  it('resolves CSS custom properties through the supplied resolver', () => {
    const distant = edge('e1', 'a', 'b', { style: { stroke: 'var(--distant-edge-color)', strokeWidth: 1.5 } });
    const resolveColor = (value) => (value === 'var(--distant-edge-color)' ? 'rgb(230, 230, 230)' : value);
    const style = sync({ nodes, edges: [distant] }, {}, { resolveColor }).addEdges[0].style;
    expect(style.stroke).toBe('rgb(230, 230, 230)');
  });

  it('hides the label and its background for an empty label', () => {
    const style = sync({ nodes, edges: [edge('e1', 'a', 'b', { label: '' })] }).addEdges[0].style;
    expect(style).toMatchObject({ label: false, labelBackground: false });
  });

  it('skips edges whose endpoints are not rendered', () => {
    const result = sync({ nodes, edges: [edge('e1', 'a', 'missing')] });
    expect(result.addEdges).toEqual([]);
  });

  it('does no work for unchanged edge references and patches only changed style keys', () => {
    const e1 = edge('e1', 'a', 'b', { label: 'x' });
    const first = sync({ nodes, edges: [e1] });
    const same = sync({ nodes, edges: [e1] }, { nodes, edges: [e1] }, { applied: first.applied });
    expect(emptyDiff(same)).toEqual(NO_WORK);
    const relabeled = { ...e1, label: 'y' };
    const changed = sync({ nodes, edges: [relabeled] }, { nodes, edges: [e1] }, { applied: first.applied });
    expect(changed.updateEdges).toEqual([{ id: 'e1', style: { labelText: 'y' } }]);
  });

  it('re-targets an edge whose endpoints changed', () => {
    const c = node('c', { position: { x: 0, y: 400 } });
    const e1 = edge('e1', 'a', 'b');
    const first = sync({ nodes: [...nodes, c], edges: [e1] });
    const moved = { ...e1, target: 'c' };
    const result = sync({ nodes: [...nodes, c], edges: [moved] }, { nodes: [...nodes, c], edges: [e1] }, { applied: first.applied });
    expect(result.updateEdges).toEqual([{ id: 'e1', source: 'a', target: 'c' }]);
  });

  it('maps internal edge selection to the G6 "selected" state', () => {
    const e1 = edge('e1', 'a', 'b');
    const first = sync({ nodes, edges: [e1] });
    const result = sync({ nodes, edges: [e1] }, { nodes, edges: [e1] }, {
      applied: first.applied, selectedEdgeIds: new Set(['e1']),
    });
    expect(result.stateChanges).toEqual({ e1: ['selected'] });
  });

  it('re-resolves every edge when forced (theme change)', () => {
    const e1 = edge('e1', 'a', 'b', { style: { stroke: 'var(--distant-edge-color)' } });
    const themed = (color) => (value) => (value.startsWith('var(') ? color : value);
    const first = sync({ nodes, edges: [e1] }, {}, { resolveColor: themed('rgb(1, 1, 1)') });
    const result = sync({ nodes, edges: [e1] }, { nodes, edges: [e1] }, {
      applied: first.applied, resolveColor: themed('rgb(2, 2, 2)'), force: true,
    });
    expect(result.updateEdges).toEqual([{ id: 'e1', style: { stroke: 'rgb(2, 2, 2)' } }]);
  });

  it('removes edges that left the array and edges of removed nodes', () => {
    const e1 = edge('e1', 'a', 'b'), e2 = edge('e2', 'b', 'a');
    const first = sync({ nodes, edges: [e1, e2] });
    const result = sync({ nodes: [nodes[0]], edges: [e2] }, { nodes, edges: [e1, e2] }, { applied: first.applied });
    expect(result.removeEdgeIds.sort()).toEqual(['e1', 'e2']);
    expect(result.removeNodeIds).toEqual(['b']);
  });
});

describe('flow bezier geometry (React Flow getBezierPath, curvature 0.25)', () => {
  const card = (x, y, width = 100, height = 50) => ({ x, y, width, height });

  it.each([
    ['right', 'right'], ['left', 'left'], ['top', 'top'], ['bottom', 'bottom'],
    ['target-right', 'right'], ['target-left', 'left'], ['target-top', 'top'], ['target-bottom', 'bottom'],
  ])('reads handle %s as side %s', (handle, side) => {
    expect(sideOfHandle(handle, 'top')).toBe(side);
  });

  it('falls back for missing or unknown handles', () => {
    expect(sideOfHandle(undefined, 'bottom')).toBe('bottom');
    expect(sideOfHandle('target-middle', 'top')).toBe('top');
  });

  it('offsets half the distance forwards and 6.25·√distance backwards', () => {
    expect(calculateControlOffset(200, 0.25)).toBe(100);
    expect(calculateControlOffset(0, 0.25)).toBe(0);
    expect(calculateControlOffset(-300, 0.25)).toBeCloseTo(0.25 * 25 * Math.sqrt(300), 10);
  });

  it('leaves the right side and enters the left side perpendicularly', () => {
    expect(getBezierEdgePoints({
      source: card(0, 0), sourceSide: 'right', target: card(300, 100), targetSide: 'left',
    })).toEqual({
      sourcePoint: { x: 100, y: 25 },
      sourceControl: { x: 200, y: 25 },
      targetControl: { x: 200, y: 125 },
      targetPoint: { x: 300, y: 125 },
    });
  });

  it('loops outwards when the target lies behind the source side', () => {
    const points = getBezierEdgePoints({
      source: card(0, 0), sourceSide: 'right', target: card(-200, 100), targetSide: 'left',
    });
    const offset = 0.25 * 25 * Math.sqrt(300);
    expect(points.sourcePoint).toEqual({ x: 100, y: 25 });
    expect(points.sourceControl.x).toBeCloseTo(100 + offset, 10);
    expect(points.targetPoint).toEqual({ x: -200, y: 125 });
    expect(points.targetControl.x).toBeCloseTo(-200 - offset, 10);
  });

  it('uses each endpoint\'s own side for vertical handles', () => {
    expect(getBezierEdgePoints({
      source: card(0, 0), sourceSide: 'bottom', target: card(300, 100), targetSide: 'top',
    })).toEqual({
      sourcePoint: { x: 50, y: 50 },
      sourceControl: { x: 50, y: 75 },
      targetControl: { x: 350, y: 75 },
      targetPoint: { x: 350, y: 100 },
    });
  });
});
