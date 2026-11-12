import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { seedInitialWikisWhenPopulated } from '../../src/yjs/wikiSeeding';
import { createEntityRecord } from '../../src/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';

const entity = (id) => createEntityRecord({ concept_uuid: id, type_name: 'musician', label: id }, schema);

it('seeds initial wikis once, when the first entity arrives in an initially empty entities map', () => {
  const doc = new Y.Doc();
  const entities = doc.getMap('entities');
  const seededRef = { current: false };
  const calls = [];
  const cleanup = seedInitialWikisWhenPopulated(entities, seededRef, (ids, map) => calls.push({ ids, map }));
  try {
    expect(calls).toEqual([]);
    expect(seededRef.current).toBe(false);

    entities.set('first', entity('first'));
    expect(calls).toEqual([{ ids: ['first'], map: entities }]);
    expect(seededRef.current).toBe(true);

    entities.set('second', entity('second'));
    entities.delete('first');
    expect(calls).toHaveLength(1);
  } finally {
    cleanup();
    doc.destroy();
  }
});

it('seeds immediately from an already populated map and registers no observer', () => {
  const doc = new Y.Doc();
  const entities = doc.getMap('entities');
  entities.set('present', entity('present'));
  const seededRef = { current: false };
  const calls = [];
  const cleanup = seedInitialWikisWhenPopulated(entities, seededRef, (ids) => calls.push(ids));
  try {
    expect(calls).toEqual([['present']]);
    expect(cleanup).toBeUndefined();
    entities.set('later', entity('later'));
    expect(calls).toHaveLength(1);
  } finally {
    doc.destroy();
  }
});

it('stops observing after cleanup', () => {
  const doc = new Y.Doc();
  const entities = doc.getMap('entities');
  const seededRef = { current: false };
  const calls = [];
  const cleanup = seedInitialWikisWhenPopulated(entities, seededRef, (ids) => calls.push(ids));
  try {
    cleanup();
    entities.set('after-cleanup', entity('after-cleanup'));
    expect(calls).toEqual([]);
  } finally {
    doc.destroy();
  }
});
