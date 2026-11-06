import { expect, it } from 'vitest';
import * as Y from 'yjs';

import { createEntityAndEdgeTransaction } from '../../src/yjs/graphTransactions';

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
  expect(ydoc.getArray('entityIds').toArray()).toEqual(['new-concept']);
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
    expect(ydoc.getArray('entityIds').toArray()).toEqual(allowed ? ['new'] : []);
    expect(ydoc.getMap('entities').size + ydoc.getMap('edges').size).toBe(total);
  } finally {
    ydoc.destroy();
  }
});
