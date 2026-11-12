import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createTypeDBSyncExtension, captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { readGraphRecord, replaceGraphType, setGraphField, setGraphPosition } from '../src/graph-records.js';
import { markdownToYDoc } from '../src/lexical/wiki-serializer.js';
import { graphSchema, schemaBackend, entityRecord, edgeRecord } from './graph-fixtures.js';

const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };
const person = (id = 'one', values = {}) => ({ concept_uuid: id, type_name: 'person', label: 'Before', position_x: 1, position_y: 2, birth_year: 1950, ...values });
const emptyChanges = { format_version: 3, concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [], inputs: [] };

function createJournal({ graph = { concepts: [], arrows: [] }, accept } = {}) {
  const batches = [];
  let acceptedSequence = 0;
  return {
    batches,
    async recover() { return { ...graph, checkpoint, accepted_sequence: acceptedSequence }; },
    async accept(kbSlug, base, changes) {
      assert.ok(Object.isFrozen(changes));
      batches.push(structuredClone(changes));
      await accept?.(kbSlug, base, changes);
      if (Object.values(changes).some((value) => Array.isArray(value) && value.length > 0)) acceptedSequence += 1;
      return { kb_id: base.kb_id, data_epoch: base.data_epoch, accepted_sequence: acceptedSequence,
        applied_sequence: 0, batch_id: acceptedSequence ? `batch-${acceptedSequence}` : null, accepted_at: '2026-10-08T12:00:00.000Z' };
    },
  };
}

async function setup(t, options = {}) {
  const journal = createJournal(options);
  const extension = createTypeDBSyncExtension({ journalCoordinator: journal, backendClient: schemaBackend, logError: () => {} });
  const document = new Y.Doc();
  t.after(() => document.destroy());
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  assert.notEqual(document.__graphLoadFailed, true);
  return { journal, document, entities: document.getMap('entities'), edges: document.getMap('edges'),
    accept: () => extension.acceptDocumentChanges('kb-music', document) };
}

// The append boundary is the only controlled promise. Yjs and the capture path
// remain real, including synchronous freezing before the serialized queue.
test('nested label capture remains sparse and a later same-field edit stays pending', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { document, entities, journal, accept } = await setup(t, {
    graph: { concepts: [person(), person('untouched')], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; },
  });
  const entity = entities.get('one');
  assert.ok(entity instanceof Y.Map);
  entity.set('label', 'Captured');
  const first = accept();
  await entered.promise;
  entity.set('label', 'Later');
  waiting.resolve();
  await first;
  assert.equal(document.__acceptedRevision, 1);
  assert.equal(document.__contentRevision, 2);
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', label: 'Captured' }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', label: 'Later' }]);
});

test('a position edit during label append remains pending as a coherent pair', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  const entity = entities.get('one');
  setGraphField(entity, 'label', 'Captured', graphSchema);
  const first = accept();
  await entered.promise;
  setGraphPosition(entity, { x: 40, y: 50 });
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', label: 'Captured' }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', position_x: 40, position_y: 50 }]);
});

test('an optional clear arriving during append stays pending', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  const entity = entities.get('one');
  setGraphField(entity, 'birth_year', 1960, graphSchema);
  const first = accept();
  await entered.promise;
  setGraphField(entity, 'birth_year', null, graphSchema);
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', birth_year: 1960 }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', birth_year: null }]);
});

for (const failEarlier of [false, true]) {
  test(`overlapping pending creations remain full upserts when earlier append ${failEarlier ? 'fails' : 'succeeds'}`, async (t) => {
    const waiting = Promise.withResolvers();
    const entered = Promise.withResolvers();
    let calls = 0;
    const { entities, journal, accept } = await setup(t, { accept: async () => {
      calls += 1;
      if (calls === 1) { entered.resolve(); await waiting.promise; if (failEarlier) throw new Error('Disk full'); }
    } });
    entities.set('one', entityRecord(person('one', { label: 'Initial', tags: ['saved'] })));
    const first = accept();
    const outcome = failEarlier ? assert.rejects(first, /Disk full/) : first;
    await entered.promise;
    setGraphField(entities.get('one'), 'label', 'Second', graphSchema);
    const second = accept();
    setGraphField(entities.get('one'), 'label', 'Third', graphSchema);
    waiting.resolve();
    await outcome;
    await second;
    await accept();
    assert.equal(journal.batches[0].concepts[0].label, 'Initial');
    assert.equal(journal.batches[1].concepts[0].label, 'Second');
    assert.equal(journal.batches[0].concepts[0].type_name, 'person');
    assert.equal(journal.batches[1].concepts[0].type_name, 'person');
    assert.equal(journal.batches[1].concepts[0].birth_year, 1950);
    assert.deepEqual(journal.batches[1].concepts[0].tags, ['saved']);
    assert.equal(journal.batches[1].concepts[0].position_x, 1);
    assert.equal(journal.batches[1].concepts[0].position_y, 2);
    assert.equal('has_wiki' in journal.batches[1].concepts[0], false);
    assert.deepEqual(journal.batches[2].concepts, [{ concept_uuid: 'one', label: 'Third' }]);
  });
}

test('typed replacement supersedes captured old-scope edits and retains source-only clears', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  const entity = entities.get('one');
  setGraphField(entity, 'birth_year', 1960, graphSchema);
  const first = accept();
  await entered.promise;
  replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 });
  setGraphField(entity, 'label', 'Independent', graphSchema);
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', birth_year: 1960 }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', type_name: 'band', formed_year: 1980, birth_year: null, label: 'Independent' }]);
  assert.equal(document.__acceptedRevision, document.__contentRevision);
});

test('multiple unaccepted type replacements preserve all required tombstones', async (t) => {
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] } });
  const entity = entities.get('one');
  replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 });
  replaceGraphType(entity, 'person', graphSchema, { birth_year: 1970 });
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', type_name: 'person', birth_year: 1970, formed_year: null }]);
});

test('a replacement captured during append cannot acknowledge newer typed fields', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  const entity = entities.get('one');
  replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 });
  const first = accept();
  await entered.promise;
  setGraphField(entity, 'formed_year', 1990, graphSchema);
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', type_name: 'band', formed_year: 1980, birth_year: null }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', formed_year: 1990 }]);
});

test('deletion after creation capture remains pending until its own receipt', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { accept: () => { entered.resolve(); return waiting.promise; } });
  entities.set('one', entityRecord(person()));
  const first = accept();
  await entered.promise;
  entities.delete('one');
  waiting.resolve();
  await first;
  await accept();
  assert.equal(journal.batches[0].concepts[0].concept_uuid, 'one');
  assert.deepEqual(journal.batches[1].concepts, []);
  assert.deepEqual(journal.batches[1].deleted_concepts, ['one']);
});

test('a concept and related records created then deleted before capture never append dangling values', async (t) => {
  const { document, entities, edges, journal, accept } = await setup(t);
  document.transact(() => {
    entities.set('one', entityRecord(person()));
    edges.set('edge', edgeRecord({ arrow_uuid: 'edge', source_concept_uuid: 'one', target_concept_uuid: 'one' }));
    markdownToYDoc('# New wiki', document, 'wiki-root-one');
    document.getMap('wikis').set('one', 'registered');
  });
  entities.delete('one');
  await accept();
  assert.deepEqual(journal.batches[0].concepts, []);
  assert.deepEqual(journal.batches[0].wikis, []);
  assert.deepEqual(journal.batches[0].deleted_concepts, ['one']);
  assert.deepEqual(journal.batches[0].arrows, []);
  assert.deepEqual(journal.batches[0].deleted_arrows, ['edge']);
});

test('append failure retains newer graph and wiki values for a fresh capture', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  let attempts = 0;
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: async () => {
    attempts += 1;
    if (attempts === 1) { entered.resolve(); await waiting.promise; throw new Error('Disk full'); }
  } });
  setGraphField(entities.get('one'), 'label', 'Captured', graphSchema);
  markdownToYDoc('# Captured wiki', document, 'wiki-root-one');
  const first = assert.rejects(accept(), /Disk full/);
  await entered.promise;
  setGraphField(entities.get('one'), 'label', 'Later', graphSchema);
  markdownToYDoc('# Later wiki', document, 'wiki-root-one');
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', label: 'Captured' }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', label: 'Later' }]);
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Later wiki' }]);
  assert.notEqual(journal.batches[0].batch_id, journal.batches[1].batch_id);
});

test('acceptance backpressure rejects extra work without dropping newer dirty changes', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { accept: () => { entered.resolve(); return waiting.promise; } });
  entities.set('one', entityRecord(person()));
  const accepted = Array.from({ length: 32 }, accept);
  await entered.promise;
  entities.delete('one');
  await assert.rejects(accept(), (error) => error.code === 'CAPACITY_EXCEEDED');
  waiting.resolve();
  await Promise.all(accepted);
  await accept();
  assert.deepEqual(journal.batches.at(-1).deleted_concepts, ['one']);
});

test('two queued captures retain their frozen values despite a third live edit', async (t) => {
  // Intentionally mutate before append entry: this test covers synchronous
  // capture-to-queue isolation, rather than edits during an in-flight append.
  const waiting = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: () => waiting.promise });
  const entity = entities.get('one');
  setGraphField(entity, 'label', 'A', graphSchema);
  const first = accept();
  setGraphField(entity, 'label', 'B', graphSchema);
  const second = accept();
  setGraphField(entity, 'label', 'C', graphSchema);
  waiting.resolve();
  await Promise.all([first, second]);
  await accept();
  assert.deepEqual(journal.batches.map((batch) => batch.concepts), [
    [{ concept_uuid: 'one', label: 'A' }], [{ concept_uuid: 'one', label: 'B' }], [{ concept_uuid: 'one', label: 'C' }],
  ]);
});

test('hydration, derived has_wiki, read-only metadata and semantic no-ops do not append content', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Stored' })], arrows: [] } });
  const entity = entities.get('one');
  document.transact(() => {
    entity.set('has_wiki', false);
    entity.set('updated_at', '2026-11-05T00:00:00Z');
    entity.set('label', 'Before');
    entity.set('position', { x: 1, y: 2 });
  });
  await accept();
  assert.equal(document.__contentRevision, 0);
  assert.deepEqual(journal.batches[0], emptyChanges);
});

test('mixed child edits and root membership changes count one persistable transaction', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person(), person('deleted')], arrows: [] } });
  const deleted = entities.get('deleted');
  document.transact(() => {
    setGraphField(entities.get('one'), 'label', 'Changed', graphSchema);
    setGraphField(entities.get('one'), 'tags', [], graphSchema);
    deleted.set('label', 'Must not resurrect');
    entities.delete('deleted');
    entities.set('created', entityRecord(person('created', { label: 'Created' })));
  });
  assert.equal(document.__contentRevision, 1);
  await accept();
  assert.deepEqual(journal.batches[0].concepts.find((value) => value.concept_uuid === 'one'), { concept_uuid: 'one', label: 'Changed', tags: [] });
  assert.equal(journal.batches[0].concepts.find((value) => value.concept_uuid === 'created').label, 'Created');
  assert.deepEqual(journal.batches[0].deleted_concepts, ['deleted']);
});

test('events encoded against a superseded typed scope do not dirty the active record', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] } });
  const replica = new Y.Doc();
  t.after(() => replica.destroy());
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(document));
  const oldScope = replica.getMap('entities').get('one').get('typed');
  replaceGraphType(entities.get('one'), 'band', graphSchema, { formed_year: 1980 });
  await accept();
  oldScope.set('birth_year', 2000);
  Y.applyUpdate(document, Y.encodeStateAsUpdate(replica));
  await accept();
  assert.equal(document.__contentRevision, 1);
  assert.deepEqual(journal.batches[1], emptyChanges);
});

test('changed and cleared wiki roots share the batch with sparse independent edge fields', async (t) => {
  const { document, edges, journal, accept } = await setup(t, { graph: {
    concepts: [person('one', { wiki_content: '# Stored' }), person('two', { wiki_content: '# Kept' })],
    arrows: [{ arrow_uuid: 'edge', type_name: 'generic_arrow', source_concept_uuid: 'one', target_concept_uuid: 'two', tags: ['old'] }],
  } });
  document.transact(() => {
    markdownToYDoc('', document, 'wiki-root-one');
    setGraphField(edges.get('edge'), 'label_forward', 'Related', graphSchema);
    setGraphField(edges.get('edge'), 'tags', [], graphSchema);
  });
  await accept();
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '' }]);
  assert.deepEqual(journal.batches[0].arrows, [{ arrow_uuid: 'edge', label_forward: 'Related', tags: [] }]);
  assert.deepEqual(journal.batches[0].concepts, []);
});

test('wiki edits arriving during append stay unconfirmed until their own captured batch commits', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { document, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Before' })], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  markdownToYDoc('# Captured', document, 'wiki-root-one');
  const first = accept();
  await entered.promise;
  markdownToYDoc('# Later', document, 'wiki-root-one');
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '# Captured' }]);
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Later' }]);
});

test('restoring a wiki registry entry during acceptance supersedes the captured clear', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { document, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Stored' })], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  const registry = document.getMap('wikis');
  const entry = registry.get('one');
  registry.delete('one');
  const clearing = accept();
  await entered.promise;
  registry.set('one', entry);
  waiting.resolve();
  await clearing;
  await accept();
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '' }]);
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Stored' }]);
});

test('a deleted concept re-created with the same uuid persists its surviving wiki text again', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Stored' })], arrows: [] } });
  // The frontend delete command removes only the entity records; the wiki root and registry entry stay in the live document.
  entities.delete('one');
  await accept();
  assert.deepEqual(journal.batches[0].deleted_concepts, ['one']);
  entities.set('one', entityRecord(person('one')));
  await accept();
  assert.equal(journal.batches[1].concepts[0].concept_uuid, 'one');
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Stored' }]);
  assert.equal(document.getMap('wikis').get('one'), 'registered');
});

test('a delete undone by a peer UndoManager persists the surviving wiki text again', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Stored' })], arrows: [] } });
  const peer = new Y.Doc();
  t.after(() => peer.destroy());
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  const undoManager = new Y.UndoManager(peer.getMap('entities'));
  const relay = (source, target) => {
    const vector = Y.encodeStateVector(target);
    Y.applyUpdate(target, Y.encodeStateAsUpdate(source, vector), 'peer');
  };
  peer.getMap('entities').delete('one');
  relay(peer, document);
  await accept();
  assert.equal(entities.has('one'), false);
  assert.deepEqual(journal.batches[0].deleted_concepts, ['one']);
  undoManager.undo();
  relay(peer, document);
  assert.equal(entities.has('one'), true);
  await accept();
  assert.equal(journal.batches[1].concepts[0].concept_uuid, 'one');
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Stored' }]);
});

test('an ordinary creation without a wiki root sends no wiki content', async (t) => {
  const { entities, journal, accept } = await setup(t);
  entities.set('one', entityRecord(person('one')));
  await accept();
  assert.equal(journal.batches[0].concepts[0].concept_uuid, 'one');
  assert.deepEqual(journal.batches[0].wikis, []);
});

test('an intentionally cleared wiki stays empty when its deleted concept is re-created', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Stored' })], arrows: [] } });
  entities.delete('one');
  await accept();
  document.getMap('wikis').delete('one');
  entities.set('one', entityRecord(person('one')));
  await accept();
  assert.equal(journal.batches[1].concepts[0].concept_uuid, 'one');
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '' }]);
});

test('replacing an entity record during hydration does not mark its registered wiki dirty', async (t) => {
  const { document, entities, journal, accept } = await setup(t, { graph: { concepts: [person('one', { wiki_content: '# Stored' })], arrows: [] } });
  const revision = document.__contentRevision;
  document.transact(() => { entities.set('one', entityRecord(person('one'))); }, 'typedb:hydrate');
  await accept();
  assert.deepEqual(journal.batches[0], emptyChanges);
  assert.equal(document.__contentRevision, revision);
});

test('captures are deeply frozen without retaining mutable live JSON values', async (t) => {
  const { document, entities, edges } = await setup(t, { graph: {
    concepts: [person()],
    arrows: [{ arrow_uuid: 'edge', type_name: 'generic_arrow', source_concept_uuid: 'one', target_concept_uuid: 'one' }],
  } });
  setGraphField(entities.get('one'), 'tags', ['captured'], graphSchema);
  setGraphField(edges.get('edge'), 'tags', ['captured edge'], graphSchema);
  markdownToYDoc('# Captured', document, 'wiki-root-one');
  const liveTags = entities.get('one').get('typed').get('tags');
  const liveEdgeTags = edges.get('edge').get('typed').get('tags');
  const captured = captureDocumentChanges(document);
  assert.notEqual(captured.changes.concepts[0].tags, liveTags);
  assert.notEqual(captured.changes.arrows[0].tags, liveEdgeTags);
  liveTags.push('mutated live array');
  liveEdgeTags.push('mutated live edge array');
  setGraphField(entities.get('one'), 'tags', ['later'], graphSchema);
  markdownToYDoc('# Later', document, 'wiki-root-one');
  assert.ok(Object.isFrozen(captured.changes));
  assert.ok(Object.isFrozen(captured.changes.concepts));
  assert.ok(Object.isFrozen(captured.changes.arrows));
  assert.ok(Object.isFrozen(captured.changes.wikis));
  assert.ok(Object.isFrozen(captured.changes.deleted_concepts));
  assert.ok(Object.isFrozen(captured.changes.deleted_arrows));
  assert.ok(Object.isFrozen(captured.changes.concepts[0]));
  assert.ok(Object.isFrozen(captured.changes.arrows[0]));
  assert.ok(Object.isFrozen(captured.changes.wikis[0]));
  assert.ok(Object.isFrozen(captured.changes.concepts[0].tags));
  assert.ok(Object.isFrozen(captured.changes.arrows[0].tags));
  assert.throws(() => { captured.changes.concepts[0].concept_uuid = 'changed'; }, TypeError);
  assert.throws(() => { captured.changes.arrows[0].arrow_uuid = 'changed'; }, TypeError);
  assert.throws(() => { captured.changes.wikis[0].concept_uuid = 'changed'; }, TypeError);
  assert.throws(() => captured.changes.concepts.push({ concept_uuid: 'injected' }), TypeError);
  assert.throws(() => captured.changes.concepts[0].tags.push('injected'), TypeError);
  assert.deepEqual(captured.changes.concepts, [{ concept_uuid: 'one', tags: ['captured'] }]);
  assert.deepEqual(captured.changes.arrows, [{ arrow_uuid: 'edge', tags: ['captured edge'] }]);
  assert.deepEqual(captured.changes.wikis, [{ concept_uuid: 'one', wiki_content: '# Captured' }]);
});

test('a captured replacement receipt cannot clear a newer replacement scope', async (t) => {
  const waiting = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] }, accept: () => { entered.resolve(); return waiting.promise; } });
  const entity = entities.get('one');
  replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 });
  const first = accept();
  await entered.promise;
  replaceGraphType(entity, 'person', graphSchema, { birth_year: 1970 });
  waiting.resolve();
  await first;
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', type_name: 'band', formed_year: 1980, birth_year: null }]);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', type_name: 'person', birth_year: 1970, formed_year: null }]);
});

test('a pending optional clear survives a later typed replacement before capture', async (t) => {
  const { entities, journal, accept } = await setup(t, { graph: { concepts: [person()], arrows: [] } });
  const entity = entities.get('one');
  setGraphField(entity, 'birth_year', null, graphSchema);
  replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 });
  await accept();
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', type_name: 'band', formed_year: 1980, birth_year: null }]);
});

for (const failEarlier of [false, true]) {
  for (const mutation of ['optional clear', 'type replacement']) {
    test(`pending creation captures retain ${mutation} when earlier append ${failEarlier ? 'fails' : 'succeeds'}`, async (t) => {
      const waiting = Promise.withResolvers();
      const entered = Promise.withResolvers();
      let calls = 0;
      const { document, entities, journal, accept } = await setup(t, { accept: async () => {
        calls += 1;
        if (calls === 1) { entered.resolve(); await waiting.promise; if (failEarlier) throw new Error('Earlier append failed'); }
      } });
      entities.set('one', entityRecord(person('one', { label: 'New record', birth_year: 1970 })));
      const first = accept();
      const firstOutcome = failEarlier ? assert.rejects(first, /Earlier append failed/) : first;
      await entered.promise;
      if (mutation === 'optional clear') setGraphField(entities.get('one'), 'birth_year', null, graphSchema);
      else replaceGraphType(entities.get('one'), 'band', graphSchema, { formed_year: 1980 });
      const second = accept();
      waiting.resolve();
      await firstOutcome;
      await second;
      assert.equal(journal.batches[0].concepts[0].birth_year, 1970);
      assert.equal(journal.batches[1].concepts[0].birth_year, null);
      assert.equal(journal.batches[1].concepts[0].label, 'New record');
      assert.equal(journal.batches[1].concepts[0].position_x, 1);
      assert.equal(journal.batches[1].concepts[0].position_y, 2);
      if (mutation === 'optional clear') assert.equal(journal.batches[1].concepts[0].type_name, 'person');
      else {
        assert.equal(journal.batches[1].concepts[0].type_name, 'band');
        assert.equal(journal.batches[1].concepts[0].formed_year, 1980);
      }
      assert.equal(document.__acceptedRevision, document.__contentRevision);
      await accept();
      assert.deepEqual(journal.batches[2], emptyChanges);
    });
  }
}


for (const failEarlier of [false, true]) {
  test(`authenticated action prefix acknowledgments retain later edits when first append ${failEarlier ? 'fails' : 'succeeds'}`, async (t) => {
    const waiting = Promise.withResolvers();
    const entered = Promise.withResolvers();
    let appends = 0;
    const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
    const aliceId = '1f50f919-6ef8-4673-b20e-21b92e311271';
    const bobId = 'b737b10e-cb07-43ef-9a32-a644f1bc1272';
    const { document, entities, journal, accept } = await setup(t, {
      graph: { concepts: [person(conceptId, { label: 'Miles Davis', position_x: 12, position_y: 34 })], arrows: [] },
      accept: async () => {
        appends += 1;
        if (appends === 1) {
          entered.resolve();
          await waiting.promise;
          if (failEarlier) throw new Error('First attributed append failed');
        }
      },
    });
    const origin = (userId) => ({
      source: 'connection',
      connection: { context: {
        user: { name: 'Alex Morgan', kbSlug: 'music' },
        auth: { user_id: userId, kb_id: checkpoint.kb_id, username: 'Alex Morgan', kb_slug: 'music', schema_name: 'music',
          team_id: 'ce11d96d-ff85-4f74-b849-e94667021270', is_admin_context: false },
      } },
    });
    const alice = origin(aliceId);
    const bob = origin(bobId);
    document.transact(() => {
      assert.equal(setGraphPosition(entities.get(conceptId), { x: 22, y: 34 }), true);
    }, alice);
    const first = accept();
    const firstOutcome = failEarlier ? assert.rejects(first, /First attributed append failed/) : first;
    await entered.promise;
    document.transact(() => {
      assert.equal(setGraphField(entities.get(conceptId), 'label', 'Miles renamed', graphSchema), true);
    }, bob);
    const second = accept();
    document.transact(() => {
      assert.equal(setGraphPosition(entities.get(conceptId), { x: 37, y: 34 }), true);
    }, alice);
    waiting.resolve();
    await firstOutcome;
    await second;
    await accept();

    assert.equal(journal.batches.length, 3);
    const [a, b, c] = journal.batches;
    assert.equal(a.format_version, 3);
    assert.equal(b.format_version, 3);
    assert.equal(c.format_version, 3);
    assert.deepEqual(a.concepts, [{ concept_uuid: conceptId, position_x: 22, position_y: 34 }]);
    assert.deepEqual(b.concepts, [{ concept_uuid: conceptId, position_x: 22, position_y: 34, label: 'Miles renamed' }]);
    assert.deepEqual(c.concepts, [{ concept_uuid: conceptId, position_x: 37, position_y: 34 }]);
    const describe = (action) => ({
      actor_id: action.actor.user_id, actor_name: action.actor.name,
      command_kind: action.command_kind, target_ids: action.target_ids, changes: action.changes,
    });
    const expectedFirst = {
      actor_id: aliceId, actor_name: 'Alex Morgan', command_kind: 'move', target_ids: [conceptId],
      changes: [{ object_id: conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position',
        before: { x: 12, y: 34 }, after: { x: 22, y: 34 } }],
    };
    const expectedSecond = {
      actor_id: bobId, actor_name: 'Alex Morgan', command_kind: 'set-field', target_ids: [conceptId],
      changes: [{ object_id: conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'label',
        before: 'Miles Davis', after: 'Miles renamed' }],
    };
    const expectedThird = {
      actor_id: aliceId, actor_name: 'Alex Morgan', command_kind: 'move', target_ids: [conceptId],
      changes: [{ object_id: conceptId, object_kind: 'concept', label: 'Miles renamed', property: 'position',
        before: { x: 22, y: 34 }, after: { x: 37, y: 34 } }],
    };
    assert.deepEqual(a.inputs.map(describe), [expectedFirst]);
    assert.deepEqual(b.inputs.map(describe), [expectedFirst, expectedSecond]);
    assert.deepEqual(c.inputs.map(describe), [expectedThird]);
    assert.deepEqual(a.inputs[0], b.inputs[0]);
    assert.deepEqual(a.inputs.map((action) => action.capture_ordinal), [1]);
    assert.deepEqual(b.inputs.map((action) => action.capture_ordinal), [1, 2]);
    assert.deepEqual(c.inputs.map((action) => action.capture_ordinal), [3]);
    const individual = [a.inputs[0], b.inputs[1], c.inputs[0]];
    assert.equal(new Set(individual.map((action) => action.capture_id)).size, 1);
    assert.equal(new Set(individual.map((action) => action.action_id)).size, 3);
    assert.equal(new Set(individual.map((action) => action.command_id)).size, 3);
    const final = readGraphRecord(entities.get(conceptId));
    assert.equal(final.label, 'Miles renamed');
    assert.deepEqual([final.position_x, final.position_y], [37, 34]);
  });
}


function authenticatedGraphOrigin(userId, username = 'Alex Morgan') {
  return { source: 'connection', connection: { context: {
    user: { name: username, kbSlug: 'music' },
    auth: { user_id: userId, kb_id: checkpoint.kb_id, username, kb_slug: 'music', schema_name: 'music',
      team_id: 'ce11d96d-ff85-4f74-b849-e94667021270', is_admin_context: false },
  } } };
}


test('authenticated graph capture ignores technical replacements clears metadata and stale-scope writes', async (t) => {
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const actorId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const { document, entities, journal, accept } = await setup(t, {
    graph: { concepts: [person(conceptId, { label: 'Miles Davis', position_x: 12, position_y: 34 })], arrows: [] },
  });
  const entity = entities.get(conceptId);
  const actor = authenticatedGraphOrigin(actorId);
  document.transact(() => { assert.equal(replaceGraphType(entity, 'band', graphSchema), true); }, actor);
  const original = captureDocumentChanges(document).changes;
  assert.deepEqual(original.concepts, [{ concept_uuid: conceptId, type_name: 'band', birth_year: null }]);
  assert.equal(original.inputs.length, 1);
  assert.equal(original.inputs[0].actor.user_id, actorId);
  assert.equal(original.inputs[0].command_kind, 'set-field');
  assert.deepEqual(original.inputs[0].changes, [{
    object_id: conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'typed',
    before: { type_name: 'person', birth_year: 1950 }, after: { type_name: 'band' },
  }]);
  const formerScope = entity.get('typed');
  const relevantValues = Object.fromEntries(formerScope.entries());
  document.transact(() => { assert.equal(replaceGraphType(entity, 'band', graphSchema), true); }, actor);
  assert.notEqual(entity.get('typed'), formerScope);
  assert.deepEqual(Object.fromEntries(entity.get('typed').entries()), relevantValues);
  document.transact(() => {
    assert.equal(setGraphField(entity, 'formed_year', null, graphSchema), true);
    assert.equal(setGraphField(entity, 'formed_year', null, graphSchema), true);
    entity.get('typed').delete('birth_year');
    assert.equal(setGraphPosition(entity, { x: 12, y: 34 }), true);
    entity.set('position', { x: 12, y: 34 });
    entity.set('has_wiki', true);
    entity.set('created_at', '2026-11-01T12:00:00Z');
    entity.set('updated_at', '2026-11-08T12:00:00Z');
  }, actor);
  document.transact(() => {
    assert.equal(setGraphField(entity, 'formed_year', 2000, graphSchema, { expectedTypedScope: formerScope }), false);
  }, actor);
  const current = readGraphRecord(entity);
  assert.equal(current.label, 'Miles Davis');
  assert.equal(current.type_name, 'band');
  assert.equal(Object.hasOwn(current, 'birth_year'), false);
  assert.equal(Object.hasOwn(current, 'formed_year'), false);
  assert.deepEqual([current.position_x, current.position_y], [12, 34]);
  assert.equal(current.has_wiki, true);
  assert.equal(current.updated_at, '2026-11-08T12:00:00Z');
  const repeated = captureDocumentChanges(document).changes;
  assert.deepEqual(repeated.concepts, [{ concept_uuid: conceptId, type_name: 'band', birth_year: null }]);
  assert.deepEqual(repeated.inputs, original.inputs);
  assert.deepEqual(repeated.inputs.map((action) => action.capture_ordinal), [1]);
  await accept();
  assert.deepEqual(journal.batches[0].inputs, original.inputs);
});


test('authenticated graph capture retains last historical deletion values after nested records are destroyed', async (t) => {
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const otherId = '8e7b41f6-20e6-4053-8655-f9fe96b21270';
  const edgeId = '80e452c0-c85d-4df8-b71c-468d56021270';
  const actorId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const { document, entities, edges, journal, accept } = await setup(t, { graph: {
    concepts: [
      person(conceptId, { label: 'Miles Davis', description: 'Trumpeter.', position_x: 12, position_y: 34,
        tags: ['kept'], wiki_content: '# Sensitive current wiki', created_at: '2026-10-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }),
      person(otherId, { label: 'Nina Simone', position_x: 100, position_y: 34 }),
    ],
    arrows: [{ arrow_uuid: edgeId, type_name: 'generic_arrow', source_concept_uuid: conceptId, target_concept_uuid: otherId,
      label_forward: 'performs with', label_backward: 'collaborates with', description: 'Shared performance.',
      flipped_direction: false, code: 'duet', tags: ['historic'], created_at: '2026-10-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }],
  } });
  const entity = entities.get(conceptId);
  const actor = authenticatedGraphOrigin(actorId);
  document.transact(() => { assert.equal(setGraphField(entity, 'label', 'Miles renamed', graphSchema), true); }, actor);
  document.transact(() => { assert.equal(replaceGraphType(entity, 'band', graphSchema, { formed_year: 1980 }), true); }, actor);
  document.transact(() => { assert.equal(setGraphPosition(entity, { x: 42, y: 25 }), true); }, actor);
  const lastValues = readGraphRecord(entity);
  assert.equal(lastValues.label, 'Miles renamed');
  assert.equal(lastValues.type_name, 'band');
  assert.equal(lastValues.formed_year, 1980);
  assert.deepEqual(lastValues.tags, ['kept']);
  assert.deepEqual([lastValues.position_x, lastValues.position_y], [42, 25]);
  document.transact(() => {
    entities.delete(conceptId);
    edges.delete(edgeId);
  }, actor);
  assert.equal(entities.has(conceptId), false);
  assert.equal(edges.has(edgeId), false);
  assert.equal(readGraphRecord(entities.get(otherId)).label, 'Nina Simone');
  const captured = captureDocumentChanges(document).changes;
  assert.deepEqual(captured.concepts, []);
  assert.deepEqual(captured.arrows, []);
  assert.deepEqual(captured.wikis, []);
  assert.deepEqual(captured.deleted_concepts, [conceptId]);
  assert.deepEqual(captured.deleted_arrows, [edgeId]);
  assert.deepEqual(captured.inputs.map((action) => action.capture_ordinal), [1, 2, 3, 4]);
  const deletion = captured.inputs[3];
  assert.equal(deletion.command_kind, 'delete');
  assert.equal(deletion.actor.user_id, actorId);
  assert.equal(deletion.actor.name, 'Alex Morgan');
  assert.deepEqual(deletion.target_ids, [conceptId, edgeId].sort());
  assert.equal(deletion.changes.length, 2);
  assert.deepEqual(deletion.changes.find((change) => change.object_id === conceptId), {
    object_id: conceptId, object_kind: 'concept', label: 'Miles renamed', property: 'record', after: null,
    before: { concept_uuid: conceptId, label: 'Miles renamed', description: 'Trumpeter.', is_unplaced: false,
      position_x: 42, position_y: 25, type_name: 'band', formed_year: 1980, tags: ['kept'] },
  });
  assert.deepEqual(deletion.changes.find((change) => change.object_id === edgeId), {
    object_id: edgeId, object_kind: 'arrow', label: 'performs with', property: 'record', after: null,
    before: { arrow_uuid: edgeId, type_name: 'generic_arrow', source_concept_uuid: conceptId, target_concept_uuid: otherId,
      label_forward: 'performs with', label_backward: 'collaborates with', description: 'Shared performance.',
      flipped_direction: false, code: 'duet', tags: ['historic'] },
  });
  const serialized = JSON.stringify(captured.inputs);
  assert.equal(serialized.includes('Sensitive current wiki'), false);
  for (const field of ['wiki_content', 'has_wiki', 'created_at', 'updated_at']) assert.equal(serialized.includes(`"${field}"`), false);
  await accept();
  assert.deepEqual(journal.batches[0].inputs, captured.inputs);
  assert.deepEqual(journal.batches[0].deleted_concepts, [conceptId]);
  assert.deepEqual(journal.batches[0].deleted_arrows, [edgeId]);
});


test('authenticated capture records rendered initials as well-formed UTF-8 without changing account identity', async (t) => {
  const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
  const actorId = '1f50f919-6ef8-4673-b20e-21b92e311271';
  const { document, entities, journal, accept } = await setup(t, {
    graph: { concepts: [person(conceptId, { label: 'Miles Davis', position_x: 12, position_y: 34 })], arrows: [] },
  });
  document.transact(() => {
    assert.equal(setGraphPosition(entities.get(conceptId), { x: 22, y: 25 }), true);
  }, authenticatedGraphOrigin(actorId, 'A😀lice'));
  await accept();
  const batch = journal.batches[0];
  assert.deepEqual(batch.concepts, [{ concept_uuid: conceptId, position_x: 22, position_y: 25 }]);
  const [action] = batch.inputs;
  assert.equal(batch.inputs.length, 1);
  assert.equal(action.actor.user_id, actorId);
  assert.equal(action.actor.name, 'A😀lice');
  assert.equal(action.actor.avatar.initials, 'A�');
  assert.equal(action.actor.avatar.initials.isWellFormed(), true);
  assert.equal(Buffer.from(action.actor.avatar.initials, 'utf8').toString('utf8'), action.actor.avatar.initials);
  assert.equal(Buffer.from(action.actor.name, 'utf8').toString('utf8'), 'A😀lice');
  assert.equal(action.command_kind, 'move');
  assert.deepEqual(action.target_ids, [conceptId]);
  assert.deepEqual(action.changes, [{
    object_id: conceptId, object_kind: 'concept', label: 'Miles Davis', property: 'position',
    before: { x: 12, y: 34 }, after: { x: 22, y: 25 },
  }]);
  const current = readGraphRecord(entities.get(conceptId));
  assert.equal(current.label, 'Miles Davis');
  assert.deepEqual([current.position_x, current.position_y], [22, 25]);
});
