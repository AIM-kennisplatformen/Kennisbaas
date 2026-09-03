import { describe, expect, it, vi } from 'vitest';

import {
  getNodesFlowBounds,
  getRelatedNodePlacement,
  hasCompleteStoredLayout,
  worldToScreenPosition,
} from '../../src/utils/flowLayoutGeometry';
import { validateNode } from '../../src/utils/nodeValidation';
import { calculateNodeDistances } from '../../src/utils/graphTraversal';
import { fuzzyFilter, fuzzyMatchIndices } from '../../src/utils/fuzzyMatch';
import { ensureUniqueLabel, formatTypeName } from '../../src/utils/labelUtils';
import { normalizeTeamSlug, getDisplayTeamSlug } from '../../src/utils/teamSlug';
import { COLLABORATOR_COLORS, pickDistinctColor } from '../../src/utils/collaboratorColors';
import { getNodeTitle } from '../../src/utils/wikiLoader';
import { normalizeExternalUrl } from '../../src/utils/urlUtils';


describe('graph geometry and traversal', () => {
  it('handles empty and measured bounds and converts flow coordinates to screen pixels', () => {
    expect(getNodesFlowBounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(getNodesFlowBounds([
      { position: { x: 10, y: 20 }, measured: { width: 100, height: 50 } },
      { position: { x: -10, y: 40 }, measured: { width: 30, height: 20 } },
    ])).toEqual({ x: -10, y: 20, width: 120, height: 50 });
    expect(worldToScreenPosition({ x: 10, y: 20 }, { x: 5, y: -5, zoom: 2 }))
      .toEqual({ x: 25, y: 35 });
  });

  it('places new wiki concepts 160 pixels away using the first visible quadrant', () => {
    const flowToScreen = ({ x, y }) => ({ x, y });

    expect(getRelatedNodePlacement({ x: 400, y: 300 }, {
      flowToScreen,
      visibleArea: { left: 0, top: 0, right: 1000, bottom: 800 },
    })).toEqual({ x: 560, y: 460, quadrant: 'SE' });
    expect(getRelatedNodePlacement({ x: 700, y: 300 }, {
      flowToScreen,
      visibleArea: { left: 0, top: 0, right: 900, bottom: 800 },
    })).toEqual({ x: 540, y: 460, quadrant: 'SW' });
    expect(getRelatedNodePlacement({ x: 400, y: 600 }, {
      flowToScreen,
      visibleArea: { left: 0, top: 0, right: 1000, bottom: 750 },
    })).toEqual({ x: 560, y: 440, quadrant: 'NE' });
    expect(getRelatedNodePlacement({ x: 700, y: 600 }, {
      flowToScreen,
      visibleArea: { left: 0, top: 0, right: 900, bottom: 750 },
    })).toEqual({ x: 540, y: 440, quadrant: 'NW' });
  });

  it('distinguishes partial, complete, single-node, and claimed layouts', () => {
    expect(hasCompleteStoredLayout([
      { position_x: 10, position_y: 20 },
      { position_x: undefined, position_y: 30 },
    ])).toBe(false);
    expect(hasCompleteStoredLayout([
      { position_x: 10, position_y: 20 },
      { position_x: 10, position_y: 20 },
    ])).toBe(false);
    expect(hasCompleteStoredLayout([
      { position_x: 10, position_y: 20 },
      { position_x: 30, position_y: 40 },
    ])).toBe(true);
    expect(hasCompleteStoredLayout([{ position_x: 0, position_y: 0 }])).toBe(true);
    expect(hasCompleteStoredLayout([], { status: 'complete' })).toBe(true);
  });

  it('returns shortest cyclic distances and infinity for unreachable nodes', () => {
    const distances = calculateNodeDistances('a', [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'a' },
    ]);
    expect(Object.fromEntries(distances)).toEqual({ a: 0, b: 1, c: 1, d: Infinity });
  });
});


describe('validation and matching', () => {
  it('reports structural, needed, and multi-value omissions', () => {
    const schema = { concept_types: [{
      type_name: 'person',
      needed_attributes: ['skills'],
      attributes: [{ name: 'skills', label: 'Skills', multi_valued: true }],
    }] };
    expect(validateNode({ type_name: 'person', label: 'Person', has_wiki: true, skills: [] }, schema))
      .toEqual([expect.objectContaining({ field: 'skills', message: 'Skills is needed' })]);
    expect(validateNode({ type_name: 'unidentified_flying_concept', label: '????', has_wiki: false }))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ field: 'type_name' }),
        expect.objectContaining({ field: 'label' }),
        expect.objectContaining({ field: 'has_wiki' }),
      ]));
  });

  it('returns ranked fuzzy results and exact match indices', () => {
    const items = [{ name: 'Guitar' }, { name: 'Guitarist' }, { name: 'Piano' }];
    expect(fuzzyFilter(items, 'guitar', (item) => item.name).map((item) => item.name))
      .toEqual(['Guitar', 'Guitarist']);
    expect(fuzzyMatchIndices('The Neon Collective', 'neon')).toEqual([4, 5, 6, 7]);
  });
});


describe('labels, slugs, colors, URLs, and wiki fallbacks', () => {
  it('normalizes labels and allocates the first free suffix', () => {
    expect(formatTypeName('unidentified_flying_concept')).toBe('unidentified flying concept');
    expect(ensureUniqueLabel('Name', [{ label: 'name' }, { label: 'Name (2)' }])).toBe('Name (3)');
  });

  it('normalizes and presents team slugs', () => {
    expect(normalizeTeamSlug('  Data Team!  ')).toBe('data-team');
    expect(getDisplayTeamSlug('data-team-12345678-1234-1234-1234-123456789abc')).toBe('data-team');
  });

  it('selects an unused collaborator color before reusing the palette', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(pickDistinctColor([COLLABORATOR_COLORS[0]])).toBe(COLLABORATOR_COLORS[1]);
    vi.restoreAllMocks();
  });

  it('uses title and URL fallbacks without inventing values', () => {
    expect(getNodeTitle({ label: '  Exact  ', data: { label: 'Fallback' } })).toBe('Exact');
    expect(getNodeTitle({ data: {} })).toBe('Unknown');
    expect(normalizeExternalUrl('example.com/path')).toBe('https://example.com/path');
    expect(normalizeExternalUrl('not a url')).toBeNull();
  });
});
