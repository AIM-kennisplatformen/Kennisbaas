import { describe, expect, it } from 'vitest';

import { getViewportToReveal } from '@/utils/flowLayoutGeometry';
import { applyNodesSelection } from '@/utils/flowNodeChanges';

const SIZE = { width: 1000, height: 600 };
const at = (viewport, bounds, extra = {}) => getViewportToReveal({ bounds, viewport, size: SIZE, ...extra });

describe('getViewportToReveal', () => {
  const home = { x: 0, y: 0, zoom: 1 };

  it('leaves the viewport alone when the nodes are fully on screen', () => {
    expect(at(home, { x: 100, y: 100, width: 160, height: 80 })).toBeNull();
    expect(at({ x: -500, y: -300, zoom: 2 }, { x: 300, y: 200, width: 160, height: 80 })).toBeNull();
  });

  it('centres nodes that are off screen without changing the zoom', () => {
    const viewport = at(home, { x: 4000, y: 3000, width: 160, height: 80 });
    expect(viewport).toEqual({ x: 500 - 4080, y: 300 - 3040, zoom: 1 });
  });

  it('moves the viewport also when the nodes are only partly visible', () => {
    expect(at(home, { x: 900, y: 100, width: 160, height: 80 })).not.toBeNull();
  });

  it('zooms out, never in, when the nodes do not fit at the current zoom', () => {
    const viewport = at(home, { x: 0, y: 0, width: 3000, height: 300 });
    expect(viewport.zoom).toBeCloseTo((1000 - 80) / 3000);
    expect(viewport.zoom).toBeLessThan(1);
    expect(at({ x: 0, y: 0, zoom: 0.1 }, { x: 20000, y: 20000, width: 160, height: 80 }).zoom).toBe(0.1);
  });

  it('treats the part of the canvas that a panel covers as off screen and centres in the rest', () => {
    const covered = { x: 100, y: 100, width: 160, height: 80 };
    expect(at(home, covered, { insetLeft: 400 })).toEqual({ x: 400 + 300 - 180, y: 300 - 140, zoom: 1 });
  });
});

describe('applyNodesSelection', () => {
  const nodes = [{ id: 'a', selected: true }, { id: 'b' }, { id: 'c', selected: false }];

  it('selects exactly the given nodes and deselects the others', () => {
    expect(applyNodesSelection(nodes, ['b', 'c']).map(({ id, selected }) => [id, Boolean(selected)]))
      .toEqual([['a', false], ['b', true], ['c', true]]);
  });

  it('ignores ids that are not nodes and keeps unchanged node objects and the array', () => {
    const same = [{ id: 'a', selected: true }, { id: 'b', selected: false }];
    expect(applyNodesSelection(same, ['a', 'gone'])).toBe(same);
    const next = applyNodesSelection(nodes, ['a']);
    expect(next[0]).toBe(nodes[0]);
    expect(next[1]).toBe(nodes[1]);
  });
});
