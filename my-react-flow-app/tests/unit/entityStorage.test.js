import { createStore } from 'jotai';
import { describe, expect, it } from 'vitest';

import {
  allEntitiesAtom,
  entityAtomFamily,
  entityIdsAtom,
  initializeEntitiesAtom,
} from '../../src/store/knowledgeGraphAtoms';


describe('entity storage', () => {
  it('initializes UUID-indexed entities with their public fields', () => {
    const store = createStore();
    const entity = {
      concept_uuid: 'entity-one',
      type_name: 'musician',
      label: 'Luna Rivers',
      position_x: 10,
      position_y: 20,
    };

    store.set(initializeEntitiesAtom, { entities: [entity], relationships: [], edges: [] });

    expect(store.get(entityIdsAtom)).toEqual(['entity-one']);
    expect(store.get(entityAtomFamily('entity-one'))).toEqual(entity);
    expect(store.get(allEntitiesAtom)).toEqual([entity]);
  });
});
