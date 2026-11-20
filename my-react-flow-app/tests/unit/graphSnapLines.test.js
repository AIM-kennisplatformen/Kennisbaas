import { describe, expect, it } from 'vitest';
import { resolveSnapLines } from '../../src/utils/graphSnapLines';

const movingBounds = { x: 100, y: 100, width: 40, height: 40 };
const target = (id, x, y, width = 60, height = 40) => ({ id, x, y, width, height });
const resolve = (overrides = {}) => resolveSnapLines({
  movingBounds,
  targets: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  size: { width: 1000, height: 800 },
  ...overrides,
});
const empty = { offset: { x: 0, y: 0 }, snapped: { x: false, y: false }, lines: [] };

describe('screen-pixel border and centre alignment guides', () => {
  it.each([[0.5, 88], [1, 94], [2, 97]])(
    'reveals and attracts together at six screen pixels with zoom %s',
    (zoom, snapX) => {
      const options = { targets: [target('source', 100, 300)], viewport: { x: 0, y: 0, zoom } };
      expect(resolve({ ...options, movingBounds: { ...movingBounds, x: snapX } })).toEqual({
        offset: { x: 6 / zoom, y: 0 }, snapped: { x: true, y: false },
        lines: [{ axis: 'x', coordinate: 100, from: 100, to: 340, sourceId: 'source' }],
      });
    },
  );

  it('neither reveals nor attracts beyond six screen pixels', () => {
    const result = resolve({ movingBounds: { ...movingBounds, x: 93.9 }, targets: [target('source', 100, 300)] });
    expect(result).toEqual(empty);
  });

  it('keeps exact border attraction distinct from no attraction', () => {
    expect(resolve({ targets: [target('source', 100, 300)] })).toEqual({
      offset: { x: 0, y: 0 }, snapped: { x: true, y: false },
      lines: [{ axis: 'x', coordinate: 100, from: 100, to: 340, sourceId: 'source' }],
    });
  });

  it('matches opposite borders without matching a centre to a border', () => {
    expect(resolve({ targets: [target('opposite', 142, 300)] }).offset).toEqual({ x: 2, y: 0 });
    expect(resolve({ targets: [target('centre', 120, 300, 80)] })).toEqual(empty);
  });

  it('aligns vertical centres even when different widths keep every border apart', () => {
    expect(resolve({ targets: [target('centre', 82, 300, 80)] })).toEqual({
      offset: { x: 2, y: 0 }, snapped: { x: true, y: false },
      lines: [{ axis: 'x', coordinate: 122, from: 100, to: 340, sourceId: 'centre' }],
    });
  });

  it('aligns horizontal centres even when different heights keep every border apart', () => {
    expect(resolve({ targets: [target('centre', 400, 82, 60, 80)] })).toEqual({
      offset: { x: 0, y: 2 }, snapped: { x: false, y: true },
      lines: [{ axis: 'y', coordinate: 122, from: 100, to: 460, sourceId: 'centre' }],
    });
  });

  it('resolves both axes independently against the nearest perpendicular border', () => {
    const result = resolve({ targets: [target('vertical', 102, 300), target('horizontal', 400, 97)] });
    expect(result.offset).toEqual({ x: 2, y: -3 });
    expect(result.snapped).toEqual({ x: true, y: true });
    expect(result.lines).toEqual([
      { axis: 'x', coordinate: 102, from: 97, to: 340, sourceId: 'vertical' },
      { axis: 'y', coordinate: 97, from: 102, to: 460, sourceId: 'horizontal' },
      { axis: 'y', coordinate: 117, from: 102, to: 460, sourceId: 'horizontal' },
      { axis: 'y', coordinate: 137, from: 102, to: 460, sourceId: 'horizontal' },
    ]);
  });

  it('releases attraction from the current raw bounds without accumulated offset', () => {
    const options = { targets: [target('source', 102, 300)] };
    expect(resolve(options).offset.x).toBe(2);
    expect(resolve({ ...options, movingBounds: { ...movingBounds, x: 98 } }).offset.x).toBe(4);
    expect(resolve({ ...options, movingBounds: { ...movingBounds, x: 95 } })).toEqual(empty);
  });

  it('accepts partially visible sources and rejects offscreen sources in a panned and zoomed viewport', () => {
    const options = {
      movingBounds: { ...movingBounds, x: 98, y: 300 },
      viewport: { x: 250, y: -100, zoom: 2 },
    };
    expect(resolve({ ...options, targets: [target('visible', 100, 430)] }).lines)
      .toEqual([{ axis: 'x', coordinate: 100, from: 300, to: 470, sourceId: 'visible' }]);
    expect(resolve({ ...options, targets: [target('hidden', 100, 451)] })).toEqual(empty);
    expect(resolve({ targets: [target('touching', 100, 800)] })).toEqual(empty);
  });

  it('measures vertical source distance edge-to-edge against 67 percent of the canvas height', () => {
    const options = {
      movingBounds: { x: 100, y: 0, width: 40, height: 40 },
      size: { width: 1000, height: 200 },
    };
    expect(resolve({ ...options, targets: [target('at-limit', 102, 174)] }).snapped.x).toBe(true);
    expect(resolve({ ...options, targets: [target('too-far', 102, 174.1)] })).toEqual(empty);
  });

  it('measures horizontal source distance against 67 percent of the canvas width, not height', () => {
    const options = {
      movingBounds: { x: 0, y: 100, width: 40, height: 40 },
      size: { width: 200, height: 1000 },
    };
    expect(resolve({ ...options, targets: [target('at-limit', 174, 102)] }).snapped.y).toBe(true);
    expect(resolve({ ...options, targets: [target('too-far', 174.1, 102)] })).toEqual(empty);
  });

  it('suppresses a near-parallel farther source even when its border is closer perpendicularly', () => {
    const result = resolve({ targets: [target('far', 101, 350), target('near', 104, 200)] });
    expect(result).toEqual({
      offset: { x: 4, y: 0 }, snapped: { x: true, y: false },
      lines: [{ axis: 'x', coordinate: 104, from: 100, to: 240, sourceId: 'near' }],
    });
  });

  it('does not suppress parallel lines exactly five screen pixels apart and attracts to the closest survivor', () => {
    const result = resolve({ targets: [target('near', 96, 200, 100), target('far', 101, 350, 100)] });
    expect(result.offset.x).toBe(1);
    expect(result.lines).toEqual([
      { axis: 'x', coordinate: 96, from: 100, to: 240, sourceId: 'near' },
      { axis: 'x', coordinate: 101, from: 100, to: 390, sourceId: 'far' },
    ]);
  });

  it('converts near-parallel suppression to screen pixels at every zoom', () => {
    expect(resolve({
      viewport: { x: 0, y: 0, zoom: 0.5 },
      targets: [target('near', 108, 200, 100), target('far', 100, 350, 100)],
    }).lines).toEqual([{ axis: 'x', coordinate: 108, from: 100, to: 240, sourceId: 'near' }]);
    expect(resolve({
      viewport: { x: 0, y: 0, zoom: 2 },
      targets: [target('near', 103, 200), target('far', 100, 300)],
    }).lines).toEqual([
      { axis: 'x', coordinate: 100, from: 100, to: 340, sourceId: 'far' },
      { axis: 'x', coordinate: 103, from: 100, to: 240, sourceId: 'near' },
    ]);
  });

  it('breaks equal-distance source ties by stable identity independently of target order', () => {
    const a = target('a', 102, 200);
    const b = target('b', 102, 200);
    const expected = [{ axis: 'x', coordinate: 102, from: 100, to: 240, sourceId: 'a' }];
    expect(resolve({ targets: [b, a] }).lines).toEqual(expected);
    expect(resolve({ targets: [a, b] }).lines).toEqual(expected);
  });

  it('ignores nonfinite geometry and invalid canvas measurements', () => {
    expect(resolve({ targets: [target('bad', NaN, 200)] })).toEqual(empty);
    expect(resolve({ movingBounds: { ...movingBounds, x: Infinity } })).toEqual(empty);
    expect(resolve({ viewport: { x: 0, y: 0, zoom: 0 }, targets: [target('a', 102, 200)] })).toEqual(empty);
    expect(resolve({ size: { width: 0, height: 800 }, targets: [target('a', 102, 200)] })).toEqual(empty);
  });
});
