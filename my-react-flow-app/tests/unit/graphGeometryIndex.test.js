import { describe, expect, it } from 'vitest';
import { createGraphGeometryIndex } from '../../src/utils/graphGeometryIndex';
import { getNodesFlowBounds } from '../../src/utils/flowLayoutGeometry';

function node(id, x, y, extra = {}) {
  return { id, position: { x, y }, measured: { width: 10, height: 20 }, ...extra };
}

function trackReads(value) {
  let reads = 0;
  const tracked = { ...value };
  for (const key of ['position', 'measured', 'selected', 'hidden']) {
    Object.defineProperty(tracked, key, {
      get() { reads += 1; return value[key]; },
      enumerable: true,
    });
  }
  return { node: tracked, get reads() { return reads; } };
}

describe('per-canvas graph geometry index', () => {
  it('updates extrema inward and outward without retaining obsolete coordinates', () => {
    const index = createGraphGeometryIndex();
    const left = node('left', -100, -50);
    const middle = node('middle', 0, 0);
    const right = node('right', 100, 50);
    expect(index.update([left, middle, right]).bounds)
      .toEqual({ x: -100, y: -50, width: 210, height: 120 });

    const inwardLeft = node('left', 10, 10);
    const inwardRight = node('right', 20, 20);
    expect(index.update([inwardLeft, middle, inwardRight]).bounds)
      .toEqual({ x: 0, y: 0, width: 30, height: 40 });
    expect(index.update([node('left', -200, -80), middle, inwardRight]).bounds)
      .toEqual({ x: -200, y: -80, width: 230, height: 120 });
  });

  it('uses measured dimensions before explicit dimensions and updates a measured resize', () => {
    const index = createGraphGeometryIndex();
    const measured = node('a', 5, 8, { width: 999, height: 999 });
    expect(index.update([measured]).bounds)
      .toEqual({ x: 5, y: 8, width: 10, height: 20 });
    expect(index.update([{ ...measured, measured: { width: 40, height: 60 } }]).bounds)
      .toEqual({ x: 5, y: 8, width: 40, height: 60 });
    expect(index.update([{ ...measured, measured: undefined, width: 30, height: 50 }]).bounds)
      .toEqual({ x: 5, y: 8, width: 30, height: 50 });
    expect(index.update([{ id: 'a', position: { x: 5, y: 8 } }]).bounds)
      .toEqual({ x: 5, y: 8, width: 160, height: 80 });
  });

  it('removes hidden nodes from bounds and restores their current geometry when unhidden', () => {
    const index = createGraphGeometryIndex();
    const a = node('a', 0, 0);
    const b = node('b', 100, 100, { selected: true });
    index.update([a, b]);
    expect(index.update([a, { ...b, hidden: true }]))
      .toEqual({ bounds: { x: 0, y: 0, width: 10, height: 20 }, selectedCount: 1 });
    expect(index.update([a, node('b', 200, 200, { hidden: true, selected: true })]).bounds)
      .toEqual({ x: 0, y: 0, width: 10, height: 20 });
    expect(index.update([a, node('b', 200, 200, { selected: true })]).bounds)
      .toEqual({ x: 0, y: 0, width: 210, height: 220 });
  });

  it('matches existing missing, nonfinite, zero and negative dimension semantics', () => {
    const index = createGraphGeometryIndex();
    const nodes = [
      null,
      { id: 'missing' },
      { id: 'numeric', position: { x: '-10', y: '30' }, width: '40', height: '0' },
      { id: 'negative', position: { x: 200, y: 300 }, measured: { width: -20, height: -30 } },
      node('hidden', -500, -500, { hidden: true }),
      node('bad-position', NaN, 0),
      node('bad-size', -1000, -1000, { measured: { width: Infinity, height: 10 } }),
    ];
    expect(index.update(nodes).bounds).toEqual(getNodesFlowBounds(nodes));
    expect(index.update([node('overflow', Number.MAX_VALUE, 0, {
      measured: { width: Number.MAX_VALUE, height: 20 },
    })]).bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(index.update([node('invalid', Infinity, 0)]).bounds)
      .toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('removes extrema, resets an empty graph and replaces a room with the same node IDs', () => {
    const index = createGraphGeometryIndex();
    const a = node('a', -100, -100, { selected: true });
    const b = node('b', 100, 100, { selected: true });
    index.update([a, b]);
    expect(index.update([b]))
      .toEqual({ bounds: { x: 100, y: 100, width: 10, height: 20 }, selectedCount: 1 });
    expect(index.update([node('b', -20, -30)]))
      .toEqual({ bounds: { x: -20, y: -30, width: 10, height: 20 }, selectedCount: 0 });
    expect(index.update([]))
      .toEqual({ bounds: { x: 0, y: 0, width: 0, height: 0 }, selectedCount: 0 });
    expect(index.update([a])).toEqual({
      bounds: { x: -100, y: -100, width: 10, height: 20 }, selectedCount: 1,
    });
  });

  it('handles equal-size projection replacement, duplicate extrema and reordered nodes', () => {
    const index = createGraphGeometryIndex();
    const a = node('a', -10, -10, { selected: true });
    const b = node('b', -10, -10);
    const c = node('c', 50, 50);
    index.update([a, b, c]);
    const replaced = index.update([b, c, node('d', 100, 100, { selected: true })]);
    expect(replaced).toEqual({
      bounds: { x: -10, y: -10, width: 120, height: 130 }, selectedCount: 1,
    });
    expect(index.update([node('d', 100, 100, { selected: true }), c, b]))
      .toBe(replaced);
    expect(index.update([c, node('d', 100, 100)]).bounds)
      .toEqual({ x: 50, y: 50, width: 60, height: 70 });
  });

  it('publishes exact bounds for a multi-node layout or remote position update', () => {
    const index = createGraphGeometryIndex();
    index.update([node('a', 0, 0), node('b', 100, 100), node('c', 200, 200)]);
    expect(index.update([node('a', 400, -200), node('b', -300, 100), node('c', 0, 500)]).bounds)
      .toEqual({ x: -300, y: -200, width: 710, height: 720 });
  });

  it('retains bounds and snapshot identities when interior geometry or unrelated data changes', () => {
    const index = createGraphGeometryIndex();
    const left = node('left', -100, -100);
    const right = node('right', 100, 100);
    const first = index.update([left, node('middle', 0, 0), right]);
    expect(index.update([left, node('middle', 5, 5), right])).toBe(first);
    expect(index.update([left, node('middle', 5, 5, { data: { title: 'updated' } }), right]))
      .toBe(first);
  });

  it('changes multi-selection independently of geometry and preserves selection through movement', () => {
    const index = createGraphGeometryIndex();
    const a = node('a', 0, 0);
    const b = node('b', 100, 100);
    const first = index.update([a, b]);
    const selected = index.update([{ ...a, selected: true }, { ...b, selected: true }]);
    expect(selected.bounds).toBe(first.bounds);
    expect(selected.selectedCount).toBe(2);
    expect(index.update([node('a', -200, -200, { selected: true }), { ...b, selected: true }])
      .selectedCount).toBe(2);
    expect(index.update([node('a', -200, -200), { ...b, selected: true }]).selectedCount).toBe(1);
    expect(index.update([node('a', -200, -200), b]).selectedCount).toBe(0);
  });

  it('does not reread unchanged geometry or selections during a one-node position update', () => {
    const index = createGraphGeometryIndex();
    const untouched = trackReads(node('untouched', 100, 100, { selected: true }));
    const moving = node('moving', 0, 0, { selected: true });
    const initialNodes = [moving, untouched.node];
    const initial = index.update(initialNodes);
    const initialReads = untouched.reads;
    expect(index.update(initialNodes)).toBe(initial);
    expect(index.update([node('moving', -10, -10, { selected: true }), untouched.node]))
      .toEqual({ bounds: { x: -10, y: -10, width: 120, height: 130 }, selectedCount: 2 });
    expect(untouched.reads).toBe(initialReads);
  });

  it('keeps independent canvases isolated even when they use the same IDs', () => {
    const first = createGraphGeometryIndex();
    const second = createGraphGeometryIndex();
    const secondNodes = [node('a', 100, 100, { selected: true })];
    const secondSnapshot = second.update(secondNodes);
    first.update([node('a', 0, 0)]);
    first.update([]);
    expect(second.update(secondNodes)).toBe(secondSnapshot);
    expect(secondSnapshot).toEqual({
      bounds: { x: 100, y: 100, width: 10, height: 20 }, selectedCount: 1,
    });
    expect(first.update([node('a', -100, -100)]).selectedCount).toBe(0);
  });
});
