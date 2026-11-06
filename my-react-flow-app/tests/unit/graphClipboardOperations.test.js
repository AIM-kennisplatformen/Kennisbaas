import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { buildCopyFragment, cutSourceSignature, preparePaste } from '../../src/clipboard/graphClipboardOperations';
import { extractClipboardPayload } from '../../src/clipboard/graphClipboardFormat';
import { readWikiSnapshot, writeWikiSnapshot } from '../../src/clipboard/wikiSnapshot';
import { insertGraphFragmentTransaction } from '../../src/yjs/graphTransactions';

const SCHEMA = {
  concept_types: [
    { type_name: 'musician', attributes: [{ name: 'instrument', value_type: 'string', multi_valued: false }] },
    { type_name: 'genre', attributes: [] },
  ],
  arrow_types: [{
    type_name: 'generic_arrow',
    attributes: ['label_forward', 'label_backward', 'description'].map((name) => ({ name, value_type: 'string' }))
      .concat([{ name: 'flipped_direction', value_type: 'boolean' }]),
  }],
};
const NO_SUBSET = { fieldName: null, assignedValues: [] };

const documents = [];
afterEach(() => {
  for (const document of documents.splice(0)) document.destroy();
});

function wikiLinkingTo(targetId, target) {
  return {
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [{
        type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '',
        children: [
          { type: 'text', version: 1, text: 'Plays ', format: 0, style: '', mode: 'normal', detail: 0 },
          {
            type: 'wiki-link', version: 1, target, targetId, displayText: null, entityType: null,
            direction: null, format: '', indent: 0,
            children: [{ type: 'text', version: 1, text: target, format: 0, style: '', mode: 'normal', detail: 0 }],
          },
        ],
      }],
    },
  };
}

/** Miles → Jazz (both copied) and Rock → Jazz (Rock stays behind). Miles' wiki links to Jazz. */
function createGraph() {
  const ydoc = new Y.Doc();
  documents.push(ydoc);
  ydoc.transact(() => {
    const entities = ydoc.getMap('entities');
    for (const entity of [
      { concept_uuid: 'miles', type_name: 'musician', label: 'Miles Davis', instrument: 'trumpet', position_x: 0, position_y: 0, has_wiki: true, created_at: '2020-01-01T00:00:00Z' },
      { concept_uuid: 'jazz', type_name: 'genre', label: 'Jazz', position_x: 300, position_y: 100, has_wiki: false },
      { concept_uuid: 'rock', type_name: 'genre', label: 'Rock', position_x: 600, position_y: 0, has_wiki: false },
    ]) entities.set(entity.concept_uuid, entity);
    ydoc.getArray('entityIds').push(['miles', 'jazz', 'rock']);
    const edges = ydoc.getMap('edges');
    edges.set('miles-jazz', { arrow_uuid: 'miles-jazz', type_name: 'generic_arrow', source_concept_uuid: 'miles', target_concept_uuid: 'jazz', label_forward: 'plays', label_backward: '', flipped_direction: false, description: '' });
    edges.set('rock-jazz', { arrow_uuid: 'rock-jazz', type_name: 'generic_arrow', source_concept_uuid: 'rock', target_concept_uuid: 'jazz', label_forward: 'grew from', label_backward: '', flipped_direction: false, description: '' });
    ydoc.getMap('wikis').set('miles', 'registered');
    writeWikiSnapshot(ydoc, 'miles', wikiLinkingTo(null, 'Jazz'));
  });
  return ydoc;
}

function flowNodes(ydoc) {
  return [...ydoc.getMap('entities').values()].map((entity) => ({
    id: entity.concept_uuid,
    position: { x: entity.position_x + 5, y: entity.position_y + 5 },
    measured: { width: 160, height: 60 },
  }));
}

function sequentialIds(prefix) {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}-${next}`;
  };
}

function removeConcepts(ydoc, ids) {
  ydoc.transact(() => {
    for (const [key, edge] of ydoc.getMap('edges').entries()) {
      if (ids.includes(edge.source_concept_uuid) || ids.includes(edge.target_concept_uuid)) ydoc.getMap('edges').delete(key);
    }
    for (const id of ids) ydoc.getMap('entities').delete(id);
    const remaining = ydoc.getArray('entityIds').toArray().filter((id) => !ids.includes(id));
    ydoc.getArray('entityIds').delete(0, ydoc.getArray('entityIds').length);
    ydoc.getArray('entityIds').push(remaining);
  });
}

function linkOf(state) {
  return state.root.children[0].children[1];
}

describe('buildCopyFragment', () => {
  it('copies the targets as seen on the canvas, their internal relation and their wiki', () => {
    const ydoc = createGraph();
    const fragment = buildCopyFragment({
      ydoc, nodes: flowNodes(ydoc), targetIds: ['miles', 'jazz'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });

    expect(fragment.payload.concepts.map(({ id, x, y }) => ({ id, x, y }))).toEqual([
      { id: 'miles', x: 0, y: 0 },
      { id: 'jazz', x: 300, y: 100 },
    ]);
    expect(fragment.origin).toEqual({ x: 5, y: 5 });
    expect(fragment.payload.size).toEqual({ width: 460, height: 160 });
    expect(fragment.payload.concepts[0]).not.toHaveProperty('created_at');
    expect(fragment.payload.relations.map(({ id }) => id)).toEqual(['miles-jazz']);
    expect(linkOf(fragment.payload.concepts[0].wiki).targetId).toBe('jazz');
    expect(fragment.boundaryRelations.map(({ id }) => id)).toEqual(['rock-jazz']);
    expect(extractClipboardPayload(fragment.html)).toEqual({ status: 'ok', payload: fragment.payload });
    expect(fragment.text).toBe('Miles Davis\nJazz');
  });

  it('marks a fragment whose payload pastes back intact as able to travel, even with a long wiki text', () => {
    const ydoc = createGraph();
    ydoc.transact(() => writeWikiSnapshot(ydoc, 'jazz', {
      root: {
        type: 'root', version: 1, direction: null, format: '', indent: 0,
        children: [{
          type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
          children: [{ type: 'text', version: 1, text: 'x'.repeat(65_537), format: 0, style: '', mode: 'normal', detail: 0 }],
        }],
      },
    }));
    const fragment = buildCopyFragment({ ydoc, nodes: flowNodes(ydoc), targetIds: ['jazz'], schema: SCHEMA, kbSlug: 'music' });
    expect(fragment.travels).toBe(true);
  });

  it('marks a fragment the incoming caps would reject as unable to travel', () => {
    const ydoc = createGraph();
    ydoc.getMap('entities').set('jazz', { ...ydoc.getMap('entities').get('jazz'), label: 'J'.repeat(70_000) });
    const fragment = buildCopyFragment({ ydoc, nodes: flowNodes(ydoc), targetIds: ['jazz'], schema: SCHEMA, kbSlug: 'music' });
    expect(fragment.travels).toBe(false);
  });

  it('returns null when none of the targets exists', () => {
    const ydoc = createGraph();
    expect(buildCopyFragment({ ydoc, nodes: [], targetIds: ['gone'], schema: SCHEMA, kbSlug: 'music' })).toBeNull();
  });
});

describe('preparePaste', () => {
  it('pastes a copy with new identities, unique titles and a wiki linking to the copy', () => {
    const ydoc = createGraph();
    const { payload } = buildCopyFragment({
      ydoc, nodes: flowNodes(ydoc), targetIds: ['miles', 'jazz'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });

    const result = preparePaste({
      ydoc, payload, cutRecord: null, kbSlug: 'music', schema: SCHEMA, graphSubset: NO_SUBSET,
      topLeft: { x: 1000, y: 1000 }, createId: sequentialIds('new'),
    });
    expect(result.ok).toBe(true);
    expect(insertGraphFragmentTransaction(ydoc, result.plan)).toBe(true);

    const entities = ydoc.getMap('entities');
    expect(entities.get('new-1')).toEqual(expect.objectContaining({ label: 'Miles Davis (copy)', instrument: 'trumpet', position_x: 1000 }));
    expect(entities.get('new-2')).toEqual(expect.objectContaining({ label: 'Jazz (copy)', position_x: 1300, position_y: 1100 }));
    expect(ydoc.getMap('edges').get('new-3')).toEqual(expect.objectContaining({ source_concept_uuid: 'new-1', target_concept_uuid: 'new-2' }));
    expect(ydoc.getMap('edges').size).toBe(3);
    expect(linkOf(readWikiSnapshot(ydoc, 'new-1'))).toEqual(expect.objectContaining({ targetId: 'new-2', target: 'Jazz (copy)' }));
    expect(linkOf(readWikiSnapshot(ydoc, 'miles')).target).toBe('Jazz');
  });

  it('restores a cut under the original ids with its boundary relation, then copies on the next paste', () => {
    const ydoc = createGraph();
    const wikiBeforeCut = readWikiSnapshot(ydoc, 'miles');
    const fragment = buildCopyFragment({
      ydoc, nodes: flowNodes(ydoc), targetIds: ['miles', 'jazz'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });
    removeConcepts(ydoc, ['miles', 'jazz']);
    expect(fragment.createdAt.concepts).toEqual({ miles: '2020-01-01T00:00:00Z' });
    const cutRecord = {
      payloadId: 'payload-1', kbSlug: 'music', boundaryRelations: fragment.boundaryRelations,
      createdAt: fragment.createdAt, consumed: false,
    };

    const restore = preparePaste({
      ydoc, payload: fragment.payload, cutRecord, kbSlug: 'music', schema: SCHEMA, graphSubset: NO_SUBSET,
      topLeft: { x: 50, y: 50 }, createId: sequentialIds('new'),
    });
    expect(restore.plan.mode).toBe('restore');
    insertGraphFragmentTransaction(ydoc, restore.plan);
    expect(ydoc.getMap('entities').get('miles')).toEqual(expect.objectContaining({
      label: 'Miles Davis', created_at: '2020-01-01T00:00:00Z',
    }));
    expect(ydoc.getMap('edges').get('rock-jazz')).toEqual(expect.objectContaining({ source_concept_uuid: 'rock', target_concept_uuid: 'jazz' }));
    // The live root survived the cut (same room), so it is kept as it was.
    expect(readWikiSnapshot(ydoc, 'miles')).toEqual(wikiBeforeCut);

    const again = preparePaste({
      ydoc, payload: fragment.payload, cutRecord: { ...cutRecord, consumed: true }, kbSlug: 'music', schema: SCHEMA,
      graphSubset: NO_SUBSET, topLeft: { x: 50, y: 50 }, createId: sequentialIds('next'),
    });
    expect(again.plan.mode).toBe('copy');
    expect(again.plan.entities.map(({ label }) => label)).toEqual(['Miles Davis (copy)', 'Jazz (copy)']);
  });

  it('retitles links in kept live wikis when a restored concept had to take a suffix', () => {
    const ydoc = createGraph();
    const link = (target, targetId, displayText = null) => ({
      type: 'wiki-link', version: 1, target, targetId, displayText, entityType: null, direction: null, format: '', indent: 0,
      children: [{ type: 'text', version: 1, text: displayText ?? target, format: 2, style: '', mode: 'normal', detail: 0 }],
    });
    const paragraphOf = (...children) => ({
      root: {
        type: 'root', version: 1, direction: null, format: '', indent: 0,
        children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children }],
      },
    });
    ydoc.transact(() => {
      // Miles (cut) links to Jazz (cut) by UUID, by title only, and with custom text.
      writeWikiSnapshot(ydoc, 'miles', paragraphOf(link('Jazz', 'jazz'), link('Jazz', null), link('Jazz', 'jazz', 'the genre')));
      // Rock (not cut) links to Jazz by UUID and by title only.
      writeWikiSnapshot(ydoc, 'rock', paragraphOf(link('Jazz', 'jazz'), link('Jazz', null)));
      ydoc.getMap('wikis').set('rock', 'registered');
    });
    const fragment = buildCopyFragment({
      ydoc, nodes: flowNodes(ydoc), targetIds: ['miles', 'jazz'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });
    removeConcepts(ydoc, ['miles', 'jazz']);
    // Meanwhile someone creates an unrelated "Jazz".
    ydoc.transact(() => {
      ydoc.getMap('entities').set('new-jazz', { concept_uuid: 'new-jazz', type_name: 'genre', label: 'Jazz', position_x: 0, position_y: 0 });
      ydoc.getArray('entityIds').push(['new-jazz']);
    });

    const { plan } = preparePaste({
      ydoc, payload: fragment.payload, kbSlug: 'music', schema: SCHEMA, graphSubset: NO_SUBSET, topLeft: { x: 0, y: 0 },
      cutRecord: { payloadId: 'payload-1', kbSlug: 'music', boundaryRelations: fragment.boundaryRelations, consumed: false },
    });
    expect(plan.mode).toBe('restore');
    expect(insertGraphFragmentTransaction(ydoc, plan)).toBe(true);

    expect(ydoc.getMap('entities').get('jazz').label).toBe('Jazz (copy)');
    const linksIn = (id) => readWikiSnapshot(ydoc, id).root.children[0].children
      .map(({ target, targetId, displayText, children }) => ({ target, targetId, displayText, text: children[0].text, format: children[0].format }));
    expect(linksIn('miles')).toEqual([
      { target: 'Jazz (copy)', targetId: 'jazz', displayText: null, text: 'Jazz (copy)', format: 2 },
      { target: 'Jazz (copy)', targetId: 'jazz', displayText: null, text: 'Jazz (copy)', format: 2 },
      { target: 'Jazz (copy)', targetId: 'jazz', displayText: 'the genre', text: 'the genre', format: 2 },
    ]);
    expect(linksIn('rock')).toEqual([
      { target: 'Jazz (copy)', targetId: 'jazz', displayText: null, text: 'Jazz (copy)', format: 2 },
      { target: 'Jazz', targetId: null, displayText: null, text: 'Jazz', format: 2 },
    ]);
  });

  it('projects a paste into a knowledgebase with another schema and reports what was left out', () => {
    const source = createGraph();
    const { payload } = buildCopyFragment({
      ydoc: source, nodes: flowNodes(source), targetIds: ['miles'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });
    const target = new Y.Doc();
    documents.push(target);

    const result = preparePaste({
      ydoc: target, payload, cutRecord: null, kbSlug: 'culinary',
      schema: { concept_types: [{ type_name: 'dish', attributes: [] }], arrow_types: [] },
      graphSubset: NO_SUBSET, topLeft: { x: 0, y: 0 }, createId: sequentialIds('new'),
    });

    expect(result.plan.entities[0]).toEqual(expect.objectContaining({ type_name: 'unidentified_flying_concept', label: 'Miles Davis' }));
    expect(result.plan.entities[0]).not.toHaveProperty('instrument');
    expect(result.plan.notices.missingConceptTypes).toEqual([{ typeName: 'musician', count: 1 }]);
    expect(linkOf(result.plan.wikis[0].state).targetId).toBeNull();
  });

  it('plans the wiki exactly as the editor exports it after remapping', () => {
    const ydoc = createGraph();
    const { payload } = buildCopyFragment({
      ydoc, nodes: flowNodes(ydoc), targetIds: ['miles', 'jazz'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });
    linkOf(payload.concepts[0].wiki).notALexicalField = 'dropped';

    const { plan } = preparePaste({
      ydoc, payload, cutRecord: null, kbSlug: 'music', schema: SCHEMA, graphSubset: NO_SUBSET,
      topLeft: { x: 0, y: 0 }, createId: sequentialIds('new'),
    });

    expect(linkOf(plan.wikis[0].state)).not.toHaveProperty('notALexicalField');
    expect(linkOf(plan.wikis[0].state)).toEqual(expect.objectContaining({ targetId: 'new-2', target: 'Jazz (copy)' }));
  });

  it('refuses a payload whose wiki Lexical cannot import, before anything is written', () => {
    const ydoc = createGraph();
    const { payload } = buildCopyFragment({
      ydoc, nodes: flowNodes(ydoc), targetIds: ['miles'], schema: SCHEMA, kbSlug: 'music', createId: () => 'payload-1',
    });
    payload.concepts[0].wiki.root.children[0].type = 'evil-node';

    expect(preparePaste({
      ydoc, payload, cutRecord: null, kbSlug: 'music', schema: SCHEMA, graphSubset: NO_SUBSET, topLeft: { x: 0, y: 0 },
    })).toEqual({ ok: false, reason: 'invalid-wiki' });
  });
});

describe('cutSourceSignature', () => {
  const CUT = ['miles', 'jazz'];
  const relation = (id, source, target, label = 'related') => ({
    arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target,
    label_forward: label, label_backward: '', flipped_direction: false, description: '',
  });

  it.each([
    ['a field of a cut concept changes', (ydoc) => ydoc.getMap('entities').set('jazz', { ...ydoc.getMap('entities').get('jazz'), position_x: 999 })],
    ['a cut concept is deleted', (ydoc) => removeConcepts(ydoc, ['jazz'])],
    ['a relation to a cut concept is added', (ydoc) => ydoc.getMap('edges').set('jazz-rock', relation('jazz-rock', 'jazz', 'rock'))],
    ['a relation of a cut concept changes', (ydoc) => ydoc.getMap('edges').set('rock-jazz', relation('rock-jazz', 'rock', 'jazz', 'became'))],
    ['a relation between cut concepts is deleted', (ydoc) => ydoc.getMap('edges').delete('miles-jazz')],
    ['a cut concept gets its wiki registered', (ydoc) => ydoc.getMap('wikis').set('jazz', 'registered')],
  ])('changes when %s', (_name, change) => {
    const ydoc = createGraph();
    const before = cutSourceSignature(ydoc, CUT);
    change(ydoc);
    expect(cutSourceSignature(ydoc, CUT)).not.toBe(before);
  });

  it.each([
    ['another concept changes', (ydoc) => ydoc.getMap('entities').set('rock', { ...ydoc.getMap('entities').get('rock'), label: 'Punk' })],
    ['a relation between other concepts is added', (ydoc) => ydoc.getMap('edges').set('rock-rock', relation('rock-rock', 'rock', 'rock'))],
    ['another concept gets its wiki registered', (ydoc) => ydoc.getMap('wikis').set('rock', 'registered')],
    // A restore keeps a live wiki root, and a cut never removes one.
    ['the wiki text of a cut concept changes', (ydoc) => ydoc.get('wiki-root-miles', Y.XmlElement).insert(0, [new Y.XmlText('edited')])],
  ])('stays the same when %s', (_name, change) => {
    const ydoc = createGraph();
    const before = cutSourceSignature(ydoc, CUT);
    change(ydoc);
    expect(cutSourceSignature(ydoc, CUT)).toBe(before);
  });
});
