import { describe, expect, it } from 'vitest';
import { arrangeSelectedNodes, snapPositionToGrid } from '../../src/utils/graphLayoutGeometry';

const node = (id, x, y, width = 120, height = 60) => ({
  id, position: { x, y }, measured: { width, height },
});

describe('selection layout geometry', () => {
  it('snaps logical top-left coordinates, including negative coordinates', () => {
    expect(snapPositionToGrid({ x: 41, y: -17 })).toEqual({ x: 36, y: -12 });
    expect(arrangeSelectedNodes([node('a', 41, 61), node('b', -17, -25)], [], { type: 'snap' }))
      .toEqual([{ id: 'a', position: { x: 36, y: 60 } }, { id: 'b', position: { x: -12, y: -24 } }]);
  });

  it('orders rows left-to-right and anchors both axes at the selection top-left', () => {
    const nodes = [node('c', 300, 50, 60), node('b', 100, 200, 96), node('a', 100, 80, 144)];
    const before = structuredClone(nodes);
    expect(arrangeSelectedNodes(nodes, [], { type: 'row' })).toEqual([
      { id: 'c', position: { x: 412, y: 50 } },
      { id: 'b', position: { x: 280, y: 50 } },
      { id: 'a', position: { x: 100, y: 50 } },
    ]);
    expect(nodes).toEqual(before);
  });

  it('orders a one-column arrangement top-to-bottom with measured border-to-border gaps', () => {
    const nodes = [node('c', 300, 50, 60, 48), node('b', 100, 200, 96, 72), node('a', 100, 50, 144, 60)];
    expect(arrangeSelectedNodes(nodes, [], { type: 'grid', columns: 1 })).toEqual([
      { id: 'c', position: { x: 100, y: 146 } },
      { id: 'b', position: { x: 100, y: 230 } },
      { id: 'a', position: { x: 100, y: 50 } },
    ]);
  });

  it('uses reading order and the maximum width per column and height per row in grids', () => {
    const nodes = [node('d', 0, 400, 60, 48), node('c', 400, 200, 72, 96), node('b', 300, 100, 48, 84), node('a', 0, 100, 120, 60)];
    expect(arrangeSelectedNodes(nodes, [], { type: 'grid', columns: 2 })).toEqual([
      { id: 'd', position: { x: 156, y: 220 } },
      { id: 'c', position: { x: 0, y: 220 } },
      { id: 'b', position: { x: 156, y: 100 } },
      { id: 'a', position: { x: 0, y: 100 } },
    ]);
  });

  it('breaks coincident-position ties by stable node identity rather than input order', () => {
    expect(arrangeSelectedNodes([node('b', 0, 0), node('a', 0, 0)], [], { type: 'row' })).toEqual([
      { id: 'b', position: { x: 156, y: 0 } },
      { id: 'a', position: { x: 0, y: 0 } },
    ]);
  });

  it('prefers measured dimensions, falls back per axis and uses rounded card defaults', () => {
    const nodes = [
      { ...node('a', 0, 0, 72, 0), width: 900, height: 48 },
      { id: 'b', position: { x: 200, y: 0 }, measured: { width: NaN }, width: 96 },
      { id: 'c', position: { x: 400, y: 0 } },
      node('d', 600, 0),
    ];
    expect(arrangeSelectedNodes(nodes, [], { type: 'row' })).toEqual([
      { id: 'a', position: { x: 0, y: 0 } },
      { id: 'b', position: { x: 108, y: 0 } },
      { id: 'c', position: { x: 240, y: 0 } },
      { id: 'd', position: { x: 480, y: 0 } },
    ]);
    expect(arrangeSelectedNodes(nodes, [], { type: 'grid', columns: 1 })[1]).toEqual({ id: 'b', position: { x: 0, y: 84 } });
  });

  it('snaps arranged positions only when grid snapping is enabled', () => {
    const nodes = [node('a', 41, 61), node('b', 200, 200)];
    expect(arrangeSelectedNodes(nodes, [], { type: 'row', gridEnabled: true })).toEqual([
      { id: 'a', position: { x: 36, y: 60 } },
      { id: 'b', position: { x: 192, y: 60 } },
    ]);
  });

  it.each(['fcose', 'avsdf'])('translates %s results to the original selection anchor', (type) => {
    const result = arrangeSelectedNodes(
      [node('a', 41, 61), node('b', 300, 120), node('c', 500, 300)],
      [{ id: 'ab', source: 'a', target: 'b' }, { id: 'bc', source: 'b', target: 'c' }],
      { type },
    );
    expect(result.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(Math.min(...result.map(({ position }) => position.x))).toBeCloseTo(41);
    expect(Math.min(...result.map(({ position }) => position.y))).toBeCloseTo(61);
    expect(result.every(({ position }) => Number.isFinite(position.x) && Number.isFinite(position.y))).toBe(true);
  });

  it('handles an empty selection without invoking an algorithm', () => {
    expect(arrangeSelectedNodes([], [], { type: 'fcose' })).toEqual([]);
  });

  it('rejects programmer-invalid layout types and column counts', () => {
    expect(() => arrangeSelectedNodes([node('a', 0, 0)], [], { type: 'unknown' })).toThrow();
    expect(() => arrangeSelectedNodes([node('a', 0, 0)], [], { type: 'grid', columns: 0 })).toThrow();
  });
});
