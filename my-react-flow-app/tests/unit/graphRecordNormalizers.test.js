import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createEdgeRecordIndex } from '../../src/utils/edgeRecordIndex';

import { normalizeEdgeRecord, normalizeEntityRecord } from '../../src/utils/graphRecordNormalizers';
import { createEdgeRecord } from '../../src/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';

function edgeRecord(id, fields) {
  return createEdgeRecord({ arrow_uuid: id, type_name: 'generic_arrow', ...fields }, schema);
}


describe('legacy graph record defaults', () => {
  it('adds is_unplaced=false to a legacy entity without changing its identity', () => {
    expect(normalizeEntityRecord('entity-a', { label: 'Legacy', position_x: 4, position_y: 8 }))
      .toMatchObject({ concept_uuid: 'entity-a', label: 'Legacy', is_unplaced: false });
  });

  it('adds flipped_direction=false to a legacy edge without changing its players', () => {
    expect(normalizeEdgeRecord('edge-a', {
      source_concept_uuid: 'entity-a',
      target_concept_uuid: 'entity-b',
    })).toEqual(expect.objectContaining({
      arrow_uuid: 'edge-a',
      source_concept_uuid: 'entity-a',
      target_concept_uuid: 'entity-b',
      flipped_direction: false,
    }));
  });
});

describe('incremental relationship records', () => {
  it('applies a remote label and endpoint change without replacing unrelated records', () => {
    const doc = new Y.Doc();
    const edges = doc.getMap('edges');
    edges.set('a', edgeRecord('a', { source_concept_uuid: 'one', target_concept_uuid: 'two', label_forward: 'before' }));
    edges.set('b', edgeRecord('b', { source_concept_uuid: 'two', target_concept_uuid: 'three', label_forward: 'stable' }));
    const index = createEdgeRecordIndex(edges);
    const original = index.update();
    let latest = original;
    edges.observeDeep((events) => { latest = index.update(events); });

    doc.transact(() => {
      edges.get('a').set('target_concept_uuid', 'four');
      edges.get('a').set('label_forward', 'after');
      edges.get('a').set('flipped_direction', true);
    });

    expect(latest[0]).toMatchObject({ arrow_uuid: 'a', target_concept_uuid: 'four', label_forward: 'after', flipped_direction: true });
    expect(latest[1]).toBe(original[1]);
    doc.destroy();
  });

  it('removes deleted records and normalizes new records in a mixed transaction', () => {
    const doc = new Y.Doc();
    const edges = doc.getMap('edges');
    edges.set('a', edgeRecord('a', { source_concept_uuid: 'one', target_concept_uuid: 'two' }));
    edges.set('b', edgeRecord('b', { source_concept_uuid: 'two', target_concept_uuid: 'three' }));
    const index = createEdgeRecordIndex(edges);
    const original = index.update();
    let latest = original;
    edges.observeDeep((events) => { latest = index.update(events); });

    doc.transact(() => {
      edges.delete('a');
      edges.set('c', edgeRecord('c', { source_concept_uuid: 'three', target_concept_uuid: 'four', label_backward: 'reverse' }));
    });

    expect(latest.map((edge) => edge.arrow_uuid)).toEqual(['b', 'c']);
    expect(latest[0]).toBe(original[1]);
    expect(latest[1]).toMatchObject({ source_concept_uuid: 'three', target_concept_uuid: 'four', label_backward: 'reverse' });
    doc.destroy();
  });
});
