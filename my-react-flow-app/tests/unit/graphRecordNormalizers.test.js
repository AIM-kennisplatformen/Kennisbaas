import { describe, expect, it } from 'vitest';

import { normalizeEdgeRecord, normalizeEntityRecord } from '../../src/utils/graphRecordNormalizers';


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
