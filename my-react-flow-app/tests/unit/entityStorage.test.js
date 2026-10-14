import { createStore } from 'jotai';
import { describe, expect, it } from 'vitest';

import {
  allEntitiesAtom,
  entityAtomFamily,
  entityIdsAtom,
  initializeEntitiesAtom,
  applyEntityChangesAtom,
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

  it('applies partial changes without replacing the index or untouched records', () => {
    const store = createStore();
    const first = { concept_uuid: 'first', label: 'Before' };
    const untouched = { concept_uuid: 'untouched', label: 'Keep me' };
    store.set(initializeEntitiesAtom, { entities: [first, untouched] });
    const ids = store.get(entityIdsAtom);

    store.set(applyEntityChangesAtom, [
      { id: 'first', entity: { ...first, label: 'After' } },
      { id: 'not-indexed', entity: { label: 'Not in the index' } },
    ]);

    expect(store.get(entityIdsAtom)).toBe(ids);
    expect(store.get(entityAtomFamily('untouched'))).toBe(untouched);
    expect(store.get(allEntitiesAtom).map((entity) => entity.label)).toEqual(['After', 'Keep me']);
    expect(store.get(entityAtomFamily('not-indexed')).label).toBe('Not in the index');
  });

  it('clears only deleted records without rewriting IDs', () => {
    const store = createStore();
    const untouched = { concept_uuid: 'untouched', label: 'Keep me' };
    store.set(initializeEntitiesAtom, {
      entities: [{ concept_uuid: 'deleted', label: 'Remove me' }, untouched],
    });
    const ids = store.get(entityIdsAtom);

    store.set(applyEntityChangesAtom, [{ id: 'deleted', entity: null }]);

    expect(store.get(entityIdsAtom)).toBe(ids);
    expect(store.get(entityAtomFamily('deleted'))).toBeNull();
    expect(store.get(entityAtomFamily('untouched'))).toBe(untouched);
    expect(store.get(allEntitiesAtom)).toEqual([untouched]);
  });

  it('normalizes numeric IDs and entity fields using the existing record semantics', () => {
    const store = createStore();

    store.set(applyEntityChangesAtom, [
      { id: 42, entity: { position_x: '12', position_y: '3', custom: 'retained' } },
      { id: 43, entity: { concept_uuid: 99, label: '', has_wiki: true, is_unplaced: true } },
      { id: 44, entity: 'invalid record' },
    ]);

    expect(store.get(entityAtomFamily('42'))).toEqual({
      concept_uuid: '42', label: '', type_name: 'unidentified_flying_concept',
      position_x: 12, position_y: 3, has_wiki: false, is_unplaced: false, custom: 'retained',
    });
    expect(store.get(entityAtomFamily('43'))).toEqual({
      concept_uuid: '99', label: '', type_name: 'unidentified_flying_concept',
      position_x: 0, position_y: 0, has_wiki: true, is_unplaced: true,
    });
    expect(store.get(entityAtomFamily('44'))).toBeNull();
    expect(store.get(entityAtomFamily(42))).toBeNull();
    expect(store.get(entityIdsAtom)).toEqual([]);
  });

  it('publishes only the complete multi-entity update and deletion to derived subscribers', () => {
    const store = createStore();
    store.set(initializeEntitiesAtom, {
      entities: [
        { concept_uuid: 'first', label: 'First before' },
        { concept_uuid: 'second', label: 'Second before' },
        { concept_uuid: 'deleted', label: 'Delete me' },
      ],
    });
    const snapshots = [];
    const unsubscribe = store.sub(allEntitiesAtom, () => {
      snapshots.push(store.get(allEntitiesAtom).map((entity) => entity.label));
    });

    store.set(applyEntityChangesAtom, [
      { id: 'first', entity: { label: 'First after' } },
      { id: 'second', entity: { label: 'Second after' } },
      { id: 'deleted', entity: null },
    ]);
    unsubscribe();

    expect(snapshots).toEqual([['First after', 'Second after']]);
  });
});
