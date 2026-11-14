import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { createEntityAndEdgeTransaction, insertGraphFragmentTransaction } from '../../src/yjs/graphTransactions';
import { getEntityIds, readGraphRecord } from '../../src/yjs/graphRecords';
import { readWikiSnapshot, writeWikiSnapshot } from '../../src/clipboard/wikiSnapshot';

import schema from '../fixtures/musicSchema.json';

it('publishes a wiki-created entity, edge, and empty wiki registry as one Y.js update', () => {
  const ydoc = new Y.Doc();
  const updates = [];
  ydoc.on('update', (update) => updates.push(update));

  createEntityAndEdgeTransaction(
    ydoc,
    {
      concept_uuid: 'new-concept',
      type_name: 'genre',
      label: 'Jazz Fusion',
      description: '',
      position_x: 560,
      position_y: 460,
      has_wiki: false,
      is_unplaced: true,
    },
    {
      arrow_uuid: 'new-edge',
      type_name: 'generic_arrow',
      source_concept_uuid: 'miles-davis',
      target_concept_uuid: 'new-concept',
      label_forward: '????',
    },
    { registerWiki: true, schema },
  );

  expect(updates).toHaveLength(1);
  expect(getEntityIds(ydoc.getMap('entities'))).toEqual(['new-concept']);
  const entity = ydoc.getMap('entities').get('new-concept');
  const edge = ydoc.getMap('edges').get('new-edge');
  expect(entity).toBeInstanceOf(Y.Map);
  expect(entity.get('label')).toBe('Jazz Fusion');
  expect(entity.get('position')).toEqual({ x: 560, y: 460 });
  expect(entity.get('is_unplaced')).toBe(true);
  expect(entity.get('typed').get('type_name')).toBe('genre');
  expect(edge).toBeInstanceOf(Y.Map);
  expect(edge.get('source_concept_uuid')).toBe('miles-davis');
  expect(edge.get('target_concept_uuid')).toBe('new-concept');
  expect(edge.get('label_forward')).toBe('????');
  expect(edge.get('typed').get('type_name')).toBe('generic_arrow');
  expect(ydoc.getMap('wikis').get('new-concept')).toBe('registered');
  expect(ydoc.getXmlElement('wiki-root-new-concept').length).toBe(0);

  ydoc.destroy();
});

it.each([
  { nodes: 4_999, edges: 5_000, allowed: false, total: 9_999 },
  { nodes: 4_999, edges: 4_999, allowed: true, total: 10_000 },
])('creates a node and edge only when both fit ($nodes nodes, $edges edges)', ({ nodes, edges, allowed, total }) => {
  const ydoc = new Y.Doc();
  try {
    ydoc.transact(() => {
      for (let i = 0; i < nodes; i += 1) ydoc.getMap('entities').set(`n${i}`, new Y.Map());
      for (let i = 0; i < edges; i += 1) ydoc.getMap('edges').set(`e${i}`, new Y.Map());
    });
    const result = createEntityAndEdgeTransaction(
      ydoc,
      { concept_uuid: 'new', type_name: 'unidentified_flying_concept', label: 'New', description: '' },
      { arrow_uuid: 'new-edge', type_name: 'generic_arrow', source_concept_uuid: 'n0', target_concept_uuid: 'new' },
      { registerWiki: true, schema },
    );
    expect(result).toBe(allowed);
    expect(ydoc.getMap('entities').has('new')).toBe(allowed);
    expect(ydoc.getMap('edges').has('new-edge')).toBe(allowed);
    expect(ydoc.getMap('wikis').has('new')).toBe(allowed);
    expect(ydoc.getMap('entities').size + ydoc.getMap('edges').size).toBe(total);
  } finally {
    ydoc.destroy();
  }
});

function paragraphState(text) {
  return {
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [{
        type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '',
        children: [{ type: 'text', version: 1, text, format: 0, style: '', mode: 'normal', detail: 0 }],
      }],
    },
  };
}

function textOf(state) {
  return state?.root.children.map((paragraph) => paragraph.children.map((child) => child.text).join('')).join('\n') ?? null;
}

function fragment(overrides = {}) {
  return {
    entities: [
      { concept_uuid: 'copy-a', type_name: 'genre', label: 'Jazz (copy)', position_x: 10, position_y: 20, has_wiki: true, is_unplaced: false },
      { concept_uuid: 'copy-b', type_name: 'genre', label: 'Bebop (copy)', position_x: 210, position_y: 20, has_wiki: false, is_unplaced: false },
    ],
    edges: [{
      arrow_uuid: 'copy-edge', type_name: 'generic_arrow', source_concept_uuid: 'copy-a', target_concept_uuid: 'copy-b',
      label_forward: 'includes', label_backward: '', flipped_direction: false, description: '',
    }],
    wikis: [{ conceptId: 'copy-a', keepExistingRoot: false, state: paragraphState('Copied wiki') }],
    ...overrides,
  };
}

describe('insertGraphFragmentTransaction', () => {
  it('publishes concepts, relations, registry entries and wikis as one Y.js update', () => {
    const ydoc = new Y.Doc();
    const updates = [];
    ydoc.on('update', (update) => updates.push(update));

    expect(insertGraphFragmentTransaction(ydoc, fragment(), { schema })).toBe(true);

    expect(updates).toHaveLength(1);
    expect(getEntityIds(ydoc.getMap('entities'))).toEqual(['copy-a', 'copy-b']);
    expect(readGraphRecord(ydoc.getMap('entities').get('copy-a'))).toEqual(expect.objectContaining({
      label: 'Jazz (copy)', type_name: 'genre', position_x: 10, position_y: 20,
    }));
    expect(readGraphRecord(ydoc.getMap('edges').get('copy-edge'))).toEqual(expect.objectContaining({
      source_concept_uuid: 'copy-a', target_concept_uuid: 'copy-b', label_forward: 'includes',
    }));
    expect(ydoc.getMap('wikis').get('copy-a')).toBe('registered');
    expect(ydoc.getMap('wikis').has('copy-b')).toBe(false);
    expect(textOf(readWikiSnapshot(ydoc, 'copy-a'))).toBe('Copied wiki');
    ydoc.destroy();
  });

  it('writes nothing when the fragment does not fit the capacity', () => {
    const ydoc = new Y.Doc();
    ydoc.transact(() => {
      for (let i = 0; i < 9_998; i += 1) ydoc.getMap('entities').set(`n${i}`, new Y.Map());
    });
    const updates = [];
    ydoc.on('update', (update) => updates.push(update));

    expect(insertGraphFragmentTransaction(ydoc, fragment(), { schema })).toBe(false);

    expect(updates).toHaveLength(0);
    expect(ydoc.getMap('entities').has('copy-a')).toBe(false);
    expect(ydoc.share.has('wiki-root-copy-a')).toBe(false);
    ydoc.destroy();
  });

  it('keeps a restored concept\u2019s live wiki and re-registers it so the server stores it again', () => {
    const ydoc = new Y.Doc();
    ydoc.transact(() => writeWikiSnapshot(ydoc, 'copy-a', paragraphState('Latest live text')));
    ydoc.getMap('wikis').set('copy-a', 'registered');
    const registryChanges = [];
    ydoc.getMap('wikis').observe((event) => registryChanges.push(...event.keysChanged));

    insertGraphFragmentTransaction(ydoc, fragment({
      wikis: [{ conceptId: 'copy-a', keepExistingRoot: true, state: paragraphState('Snapshot from the cut') }],
    }), { schema });

    expect(textOf(readWikiSnapshot(ydoc, 'copy-a'))).toBe('Latest live text');
    expect(registryChanges).toEqual(['copy-a']);
    ydoc.destroy();
  });

  it('writes the snapshot of a restored concept whose live wiki is gone', () => {
    const ydoc = new Y.Doc();
    insertGraphFragmentTransaction(ydoc, fragment({
      wikis: [{ conceptId: 'copy-a', keepExistingRoot: true, state: paragraphState('Snapshot from the cut') }],
    }), { schema });
    expect(textOf(readWikiSnapshot(ydoc, 'copy-a'))).toBe('Snapshot from the cut');
    ydoc.destroy();
  });

  it('writes nothing at all when a wiki cannot be imported, not even the concepts before it', () => {
    const ydoc = new Y.Doc();
    const updates = [];
    ydoc.on('update', (update) => updates.push(update));

    const result = insertGraphFragmentTransaction(ydoc, fragment({
      wikis: [
        { conceptId: 'copy-a', keepExistingRoot: false, state: paragraphState('Fine') },
        { conceptId: 'copy-b', keepExistingRoot: false, state: { root: { type: 'root', children: [{ type: 'text', text: 'loose' }] } } },
      ],
    }), { schema });

    expect(result).toBe(false);
    expect(updates).toHaveLength(0);
    expect(ydoc.getMap('entities').size).toBe(0);
    ydoc.destroy();
  });

  it.each([
    ['a concept id is already taken', (ydoc) => insertGraphFragmentTransaction(ydoc, fragment({ edges: [], wikis: [] }), { schema }), fragment()],
    ['a record does not fit the schema', () => {}, fragment({
      entities: [{ concept_uuid: 'copy-a', type_name: 'genre', label: 'Jazz', position_x: 0, position_y: 0, release_year: 1959 }],
      edges: [],
    })],
  ])('writes nothing at all when %s', (_name, prepare, plan) => {
    const ydoc = new Y.Doc();
    prepare(ydoc);
    const updates = [];
    ydoc.on('update', (update) => updates.push(update));

    expect(insertGraphFragmentTransaction(ydoc, plan, { schema })).toBe(false);

    expect(updates).toHaveLength(0);
    expect(ydoc.getMap('edges').size).toBe(0);
    expect(ydoc.share.has('wiki-root-copy-a')).toBe(false);
    ydoc.destroy();
  });
});
