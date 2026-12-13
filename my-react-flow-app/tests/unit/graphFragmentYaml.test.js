import { describe, expect, it } from 'vitest';
import { payloadFromPortableGraph } from '../../src/clipboard/graphFragmentYaml';

const concept = (id, position, extra = {}) => ({
  id, type: 'observation', label: id, description: '', position, attributes: {}, ...extra,
});

function graph(concepts, arrows = []) {
  return { scope: 'fragment', concepts, arrows };
}

const arrow = (source, target) => ({
  id: 'arrow', type: 'generic_arrow', source, target,
  label_forward: 'from', label_backward: 'to', flipped_direction: true, description: '', attributes: { visible: false },
});

describe('normalized portable records in the canvas paste planner', () => {
  it('keeps stored types, record topology and relative positions without moving unplaced records', () => {
    const attributes = { count: 0, active: false, dates: [], values: [0, 3], notes: 'x'.repeat(65_537) };
    const input = graph([
      concept('one', { x: 100, y: 30 }, { attributes }),
      concept('two', { x: 150, y: 38 }),
      concept('three', { x: -900, y: 500 }, { unplaced: true }),
      concept('four', undefined, { unplaced: true }),
    ], [arrow('one', 'two')]);
    const payload = payloadFromPortableGraph(input);
    expect(payload.concepts).toEqual([
      expect.objectContaining({ id: 'one', x: 0, y: 0, is_unplaced: false, attributes }),
      expect.objectContaining({ id: 'two', x: 50, y: 8, is_unplaced: false }),
      expect.objectContaining({ id: 'three', x: -900, y: 500, is_unplaced: true }),
      expect.objectContaining({ id: 'four', x: 0, y: 0, is_unplaced: true }),
    ]);
    expect(payload.size).toEqual({ width: 210, height: 88 });
    expect(payload.relations).toEqual([expect.objectContaining({
      source: 'one', target: 'two', flipped_direction: true, attributes: { visible: false },
    })]);
  });

  it('refuses an incomplete arrow rather than dropping it', () => {
    expect(() => payloadFromPortableGraph(graph([concept('one', { x: 0, y: 0 })], [arrow('one', 'unknown')]))).toThrow(/arrow/);
  });

  it('rejects a position span that cannot be translated to a finite canvas position', () => {
    expect(() => payloadFromPortableGraph(graph([
      concept('one', { x: -Number.MAX_VALUE, y: 0 }),
      concept('two', { x: Number.MAX_VALUE, y: 0 }),
    ]))).toThrow(/position/i);
  });
});
