import { describe, expect, it } from 'vitest';

import { getUnmentionedRelations } from '../../src/components/UnmentionedRelations';

const entities = [
  { concept_uuid: 'a', label: 'Alpha', type_name: 'topic' },
  { concept_uuid: 'b', label: 'Beta', type_name: 'topic' },
  { concept_uuid: 'c', label: 'Gamma', type_name: 'topic' },
  { concept_uuid: 'unresolved', label: '????', type_name: 'topic' },
];
const edge = (id, source, target, forward = '', backward = '') => ({
  arrow_uuid: id,
  source_concept_uuid: source,
  target_concept_uuid: target,
  label_forward: forward,
  label_backward: backward,
});

describe('getUnmentionedRelations', () => {
  it('returns exact UUIDs once across forward, reverse, labelled, and duplicate edges', () => {
    const result = getUnmentionedRelations({
      entities,
      ccnId: 'a',
      edges: [
        edge('forward', 'a', 'b', 'references'),
        edge('duplicate-reverse', 'b', 'a', '', 'referenced by'),
        edge('reverse', 'c', 'a', '', 'supports'),
      ],
    });
    expect(result).toEqual([
      { conceptId: 'b', title: 'Beta', relationLabel: 'references', typeName: 'topic' },
      { conceptId: 'c', title: 'Gamma', relationLabel: 'supports', typeName: 'topic' },
    ]);
  });

  it('excludes self, unrelated, unresolved, and deleted targets', () => {
    const result = getUnmentionedRelations({
      entities,
      ccnId: 'a',
      edges: [
        edge('self', 'a', 'a'),
        edge('unrelated', 'b', 'c'),
        edge('unresolved', 'a', 'unresolved'),
        edge('deleted', 'a', 'missing'),
      ],
    });
    expect(result).toEqual([]);
  });

  it('excludes filtered UUIDs from the active projection', () => {
    expect(getUnmentionedRelations({
      entities,
      ccnId: 'a',
      edges: [edge('forward', 'a', 'b')],
      visibleEntityIds: new Set(['a']),
    })).toEqual([]);
  });

  it('excludes links already mentioned by UUID or legacy title', () => {
    const edges = [edge('b', 'a', 'b'), edge('c', 'a', 'c')];
    expect(getUnmentionedRelations({
      entities,
      edges,
      ccnId: 'a',
      mentionedIds: new Set(['b']),
      mentionedTitles: new Set(['gamma']),
    })).toEqual([]);
  });
});
