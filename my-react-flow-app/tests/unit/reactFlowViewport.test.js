import { describe, expect, it } from 'vitest';

import { parseViewportTransform } from '../../e2e/support/react-flow-helpers';


describe('parseViewportTransform', () => {
  it('parses CSS matrix and matrix3d transforms', () => {
    expect(parseViewportTransform('matrix(0.5, 0, 0, 0.5, 12, -4)'))
      .toEqual({ zoom: 0.5, x: 12, y: -4 });
    expect(parseViewportTransform('matrix3d(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 30, 40, 0, 1)'))
      .toEqual({ zoom: 2, x: 30, y: 40 });
  });

  it('rejects unknown transforms instead of inventing identity', () => {
    expect(() => parseViewportTransform('translate(10px, 20px) scale(2)'))
      .toThrow('Unsupported React Flow viewport transform');
  });
});
