import { describe, expect, it } from 'vitest';

import {
  EXACT_VIEWPORT,
  VIEWPORT_TOLERANCE,
  fractionGridPoints,
  parseViewport,
  viewportsEqual,
} from '../../e2e/support/graph-helpers';


describe('parseViewport', () => {
  it('accepts a finite viewport with a positive zoom', () => {
    expect(parseViewport({ x: 12, y: -4, zoom: 0.5 })).toEqual({ x: 12, y: -4, zoom: 0.5 });
  });

  it('keeps only the viewport fields', () => {
    expect(parseViewport({ x: 1, y: 2, zoom: 3, extra: true })).toEqual({ x: 1, y: 2, zoom: 3 });
  });

  it.each([
    ['null', null],
    ['a missing zoom', { x: 0, y: 0 }],
    ['a zero zoom', { x: 0, y: 0, zoom: 0 }],
    ['a negative zoom', { x: 0, y: 0, zoom: -1 }],
    ['a NaN coordinate', { x: Number.NaN, y: 0, zoom: 1 }],
    ['an infinite coordinate', { x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 }],
    ['a numeric string', { x: '0', y: 0, zoom: 1 }],
  ])('rejects %s instead of inventing an identity viewport', (_label, value) => {
    expect(() => parseViewport(value)).toThrow('Invalid graph viewport');
  });
});

describe('viewportsEqual', () => {
  const base = { x: 100, y: 50, zoom: 1 };

  it('treats differences up to the contract tolerance as equal', () => {
    expect(VIEWPORT_TOLERANCE).toEqual({ position: 0.5, zoom: 0.001 });
    expect(viewportsEqual(base, { x: 100.5, y: 49.5, zoom: 1.001 })).toBe(true);
  });

  it('treats a larger pan or zoom as a change', () => {
    expect(viewportsEqual(base, { x: 100.6, y: 50, zoom: 1 })).toBe(false);
    expect(viewportsEqual(base, { x: 100, y: 50.6, zoom: 1 })).toBe(false);
    expect(viewportsEqual(base, { x: 100, y: 50, zoom: 1.002 })).toBe(false);
  });

  it('compares exactly with the exact tolerance', () => {
    expect(viewportsEqual(base, { ...base }, EXACT_VIEWPORT)).toBe(true);
    expect(viewportsEqual(base, { x: 100.01, y: 50, zoom: 1 }, EXACT_VIEWPORT)).toBe(false);
  });
});

describe('fractionGridPoints', () => {
  it('samples the box row by row, inclusive of the end fractions', () => {
    const box = { x: 10, y: 20, width: 100, height: 200 };
    expect(fractionGridPoints(box, { from: 0, to: 1, step: 0.5 }, { from: 0, to: 1, step: 1 })).toEqual([
      { x: 10, y: 20 }, { x: 60, y: 20 }, { x: 110, y: 20 },
      { x: 10, y: 220 }, { x: 60, y: 220 }, { x: 110, y: 220 },
    ]);
  });

  it('rejects a non-positive step', () => {
    const box = { x: 0, y: 0, width: 1, height: 1 };
    expect(() => fractionGridPoints(box, { from: 0, to: 1, step: 0 }, { from: 0, to: 1, step: 1 }))
      .toThrow('Grid steps must be positive');
  });
});
