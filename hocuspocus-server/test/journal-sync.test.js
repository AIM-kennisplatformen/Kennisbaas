import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createTypeDBSyncExtension, captureDocumentChanges } from '../src/extensions/typedb-sync.js';
import { replaceGraphType, setGraphField, setGraphPosition } from '../src/graph-records.js';
import { markdownToYDoc } from '../src/lexical/wiki-serializer.js';
import { graphSchema, schemaBackend, entityRecord, edgeRecord } from './graph-fixtures.js';

const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };
const person = (id = 'one', values = {}) => ({ concept_uuid: id, type_name: 'person', label: 'Before', position_x: 1, position_y: 2, birth_year: 1950, ...values });
const emptyChanges = { concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] };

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
