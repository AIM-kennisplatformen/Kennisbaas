import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createTypeDBSyncExtension } from '../src/extensions/typedb-sync.js';

const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };

function createJournal({ graph = { concepts: [], arrows: [] }, accept } = {}) {
  const batches = [];
  let acceptedSequence = 0;
  return {
    batches,
    async recover() { return { ...graph, checkpoint, accepted_sequence: acceptedSequence }; },
    async accept(kbSlug, base, changes) {
      batches.push(structuredClone(changes));
      await accept?.(kbSlug, base, changes);
      if (Object.values(changes).some((value) => Array.isArray(value) && value.length > 0)) {
        acceptedSequence += 1;
      }
      return {
        kb_id: base.kb_id, data_epoch: base.data_epoch,
        accepted_sequence: acceptedSequence, applied_sequence: 0,
        batch_id: acceptedSequence ? `batch-${acceptedSequence}` : null,
        accepted_at: '2026-10-08T12:00:00.000Z',
      };
    },
  };
}

function createExtension(journalCoordinator) {
  return createTypeDBSyncExtension({
    journalCoordinator,
    backendClient: { async fetchConceptTemplates() { return { concept_types: [] }; } },
    logError: () => {},
  });
}

test('journal acceptance captures only touched records before awaiting and preserves later delete-only edits', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const journal = createJournal({
    graph: {
      concepts: [
        { concept_uuid: 'changed', label: 'Before', x: 1, attributes: { tags: ['kept'] } },
        { concept_uuid: 'untouched', label: 'Untouched' },
      ],
      arrows: [],
    },
    accept: () => blocked,
  });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  const entities = document.getMap('entities');
  entities.set('changed', { ...entities.get('changed'), x: 2 });

  const first = extension.acceptDocumentChanges('kb-music', document);
  entities.delete('changed');
  release();
  await first;
  await extension.acceptDocumentChanges('kb-music', document);

  assert.equal(journal.batches[0].concepts.length, 1);
  assert.equal(journal.batches[0].concepts[0].concept_uuid, 'changed');
  assert.equal(journal.batches[0].concepts[0].x, 2);
  assert.equal('has_wiki' in journal.batches[0].concepts[0], false);
  assert.deepEqual(journal.batches[1].concepts, []);
  assert.deepEqual(journal.batches[1].deleted_concepts, ['changed']);
  document.destroy();
});

test('hydration and derived has_wiki changes do not append semantic work', async () => {
  const journal = createJournal({ graph: { concepts: [{ concept_uuid: 'one', label: 'One', wiki_content: '# Stored' }], arrows: [] } });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.getMap('entities').set('one', { ...document.getMap('entities').get('one'), has_wiki: false });
  const receipt = await extension.acceptDocumentChanges('kb-music', document);
  assert.equal(receipt.accepted_sequence, 0);
  assert.deepEqual(journal.batches[0], { concepts: [], arrows: [], wikis: [], deleted_concepts: [], deleted_arrows: [] });
  document.destroy();
});

test('changed and cleared wiki roots share the same accepted batch as related graph changes', async () => {
  const { markdownToYDoc } = await import('../src/lexical/wiki-serializer.js');
  const journal = createJournal({ graph: {
    concepts: [{ concept_uuid: 'one', label: 'One', wiki_content: '# Stored' }, { concept_uuid: 'two', label: 'Two', wiki_content: '# Kept' }],
    arrows: [{ arrow_uuid: 'edge', source_concept_uuid: 'one', target_concept_uuid: 'two' }],
  } });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.transact(() => {
    markdownToYDoc('', document, 'wiki-root-one');
    document.getMap('edges').set('edge', { ...document.getMap('edges').get('edge'), label: null, attributes: { tags: [] } });
  });
  await extension.acceptDocumentChanges('kb-music', document);
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '' }]);
  assert.equal(journal.batches[0].arrows[0].label, null);
  assert.deepEqual(journal.batches[0].arrows[0].attributes, { tags: [] });
  assert.deepEqual(journal.batches[0].concepts, []);
  document.destroy();
});

test('append failure retains touched graph and wiki values for retry', async () => {
  const { markdownToYDoc } = await import('../src/lexical/wiki-serializer.js');
  let attempts = 0;
  const journal = createJournal({ accept: () => {
    attempts += 1;
    if (attempts === 1) throw new Error('Disk full');
  } });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  markdownToYDoc('# Retry wiki', document, 'wiki-root-one');
  await assert.rejects(extension.acceptDocumentChanges('kb-music', document), /Disk full/);
  const receipt = await extension.acceptDocumentChanges('kb-music', document);
  assert.equal(receipt.accepted_sequence, 1);
  assert.deepEqual(journal.batches[1].concepts, [{ concept_uuid: 'one', label: 'One' }]);
  assert.deepEqual(journal.batches[0].concepts, [{ concept_uuid: 'one', label: 'One' }]);
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '# Retry wiki' }]);
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Retry wiki' }]);
  document.destroy();
});

test('acceptance backpressure rejects extra work without dropping dirty changes', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const journal = createJournal({ accept: () => blocked });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
  const accepted = Array.from({ length: 32 }, () => extension.acceptDocumentChanges('kb-music', document));
  document.getMap('entities').delete('one');
  await assert.rejects(extension.acceptDocumentChanges('kb-music', document), (error) => error.code === 'CAPACITY_EXCEEDED');
  release();
  await Promise.all(accepted);
  await extension.acceptDocumentChanges('kb-music', document);
  assert.deepEqual(journal.batches.at(-1).deleted_concepts, ['one']);
  document.destroy();
});

test('registry removal clears a surviving wiki root without scanning or retaining registry metadata', async () => {
  const journal = createJournal({ graph: { concepts: [{ concept_uuid: 'one', label: 'One', wiki_content: '# Stored' }], arrows: [] } });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.getMap('wikis').delete('one');
  await extension.acceptDocumentChanges('kb-music', document);
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '' }]);
  document.destroy();
});

test('a concept and related records created then deleted before capture never append dangling values', async () => {
  const { markdownToYDoc } = await import('../src/lexical/wiki-serializer.js');
  const journal = createJournal();
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  document.transact(() => {
    document.getMap('entities').set('one', { concept_uuid: 'one', label: 'One' });
    document.getMap('edges').set('edge', { arrow_uuid: 'edge', source_concept_uuid: 'one', target_concept_uuid: 'one' });
    markdownToYDoc('# New wiki', document, 'wiki-root-one');
    document.getMap('wikis').set('one', 'registered');
  });
  document.getMap('entities').delete('one');
  await extension.acceptDocumentChanges('kb-music', document);
  assert.deepEqual(journal.batches[0].concepts, []);
  assert.deepEqual(journal.batches[0].wikis, []);
  assert.deepEqual(journal.batches[0].deleted_concepts, ['one']);
  assert.deepEqual(journal.batches[0].arrows, []);
  assert.deepEqual(journal.batches[0].deleted_arrows, ['edge']);
  document.destroy();
});

test('wiki edits arriving during append stay unconfirmed until their own captured batch commits', async () => {
  const { markdownToYDoc } = await import('../src/lexical/wiki-serializer.js');
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const journal = createJournal({ graph: { concepts: [{ concept_uuid: 'one', label: 'One', wiki_content: '# Before' }], arrows: [] }, accept: () => blocked });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  markdownToYDoc('# Captured', document, 'wiki-root-one');
  const first = extension.acceptDocumentChanges('kb-music', document);
  markdownToYDoc('# Later', document, 'wiki-root-one');
  release();
  await first;
  await extension.acceptDocumentChanges('kb-music', document);
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '# Captured' }]);
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Later' }]);
  document.destroy();
});

test('restoring a wiki registry entry during acceptance supersedes the captured clear', async () => {
  const blocked = Promise.withResolvers();
  const journal = createJournal({
    graph: { concepts: [{ concept_uuid: 'one', label: 'One', wiki_content: '# Stored' }], arrows: [] },
    accept: () => blocked.promise,
  });
  const extension = createExtension(journal);
  const document = new Y.Doc();
  await extension.onLoadDocument({ document, documentName: 'kb-music' });
  const registry = document.getMap('wikis');
  const entry = registry.get('one');
  registry.delete('one');
  const clearing = extension.acceptDocumentChanges('kb-music', document);
  registry.set('one', entry);
  blocked.resolve();
  await clearing;
  await extension.acceptDocumentChanges('kb-music', document);
  assert.deepEqual(journal.batches[0].wikis, [{ concept_uuid: 'one', wiki_content: '' }]);
  assert.deepEqual(journal.batches[1].wikis, [{ concept_uuid: 'one', wiki_content: '# Stored' }]);
  document.destroy();
});
