import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { createGraphCapacityGuard } from '../src/graph-capacity.js';
import { entityRecord, edgeRecord, graphSchema } from './graph-fixtures.js';
import { setGraphField, setGraphPosition } from '../src/graph-records.js';

function graph(nodes, edges) {
  const document = new Y.Doc();
  document.transact(() => {
    for (let i = 0; i < nodes; i += 1) document.getMap('entities').set(`n${i}`, entityRecord({ concept_uuid: `n${i}`, label: `Node ${i}`, birth_year: 1950 }));
    for (let i = 0; i < edges; i += 1) document.getMap('edges').set(`e${i}`, edgeRecord({ arrow_uuid: `e${i}`, source_concept_uuid: 'n0', target_concept_uuid: 'n0', label_forward: 'Related' }));
  });
  return document;
}

function fork(document) {
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(document));
  return client;
}

function change(document, mutate) {
  const vector = Y.encodeStateVector(document);
  document.transact(mutate);
  return Y.encodeStateAsUpdate(document, vector);
}

async function receive(guard, document, payload) {
  const message = { document, connection: {} };
  await guard.beforeHandleMessage(message);
  try {
    // MessageReceiver awaits validation before applying, leaving a check/apply
    // interleaving that the per-document message lock must protect.
    await guard.beforeSync({ document, type: 2, payload });
    Y.applyUpdate(document, payload);
  } finally {
    guard.afterHandleMessage(message);
  }
}

const overLimit = (error) => error.reason === 'GRAPH_LIMIT_EXCEEDED';

test('node-and-edge creation is atomic, the last slot is usable, and existing records remain editable', async () => {
  const document = graph(5_000, 4_999);
  const client = fork(document);
  const guard = createGraphCapacityGuard();
  try {
    const pair = change(client, () => {
      client.getMap('entities').set('new-node', entityRecord({ concept_uuid: 'new-node', label: 'New' }));
      client.getMap('edges').set('new-edge', edgeRecord({ arrow_uuid: 'new-edge', source_concept_uuid: 'n0', target_concept_uuid: 'new-node' }));
    });
    await assert.rejects(receive(guard, document, pair), overLimit);
    assert.equal(document.getMap('entities').has('new-node'), false);
    assert.equal(document.getMap('edges').has('new-edge'), false);

    const validClient = fork(document);
    try {
      await receive(guard, document, change(validClient, () => validClient.getMap('entities').set('last', entityRecord({ concept_uuid: 'last', label: 'Last' }))));
      await receive(guard, document, change(validClient, () => {
        setGraphField(validClient.getMap('entities').get('last'), 'label', 'Renamed', graphSchema);
        setGraphField(validClient.getMap('entities').get('last'), 'tags', ['nested'], graphSchema);
        setGraphPosition(validClient.getMap('entities').get('last'), { x: 40, y: 50 });
        setGraphField(validClient.getMap('edges').get('e0'), 'label_forward', 'Updated', graphSchema);
      }));
      assert.equal(document.getMap('entities').get('last').get('label'), 'Renamed');
      assert.deepEqual(document.getMap('entities').get('last').get('typed').get('tags'), ['nested']);
      assert.deepEqual(document.getMap('entities').get('last').get('position'), { x: 40, y: 50 });
      assert.equal(document.getMap('edges').get('e0').get('label_forward'), 'Updated');
      assert.equal(document.getMap('entities').size + document.getMap('edges').size, 10_000);
    } finally { validClient.destroy(); }
  } finally { client.destroy(); document.destroy(); }
});

test('simultaneous clients cannot both consume the final slot', async () => {
  const document = graph(5_000, 4_999);
  const first = fork(document);
  const second = fork(document);
  const guard = createGraphCapacityGuard();
  try {
    // Both receives start before either resumes from its awaited validation.
    // Without the guard's lock, both validate against 9,999 and then apply.
    const results = await Promise.allSettled([
      receive(guard, document, change(first, () => first.getMap('entities').set('first', entityRecord({ concept_uuid: 'first' })))),
      receive(guard, document, change(second, () => second.getMap('edges').set('second', edgeRecord({ arrow_uuid: 'second', source_concept_uuid: 'n0', target_concept_uuid: 'n0' })))),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.ok(overLimit(results.find((result) => result.status === 'rejected').reason));
    assert.equal(document.getMap('entities').size + document.getMap('edges').size, 10_000);
  } finally { first.destroy(); second.destroy(); document.destroy(); }
});

test('deleting and replacing a record in the same update does not require an extra slot', async () => {
  const document = graph(5_000, 5_000);
  const client = fork(document);
  try {
    await receive(createGraphCapacityGuard(), document, change(client, () => {
      client.getMap('entities').delete('n0');
      client.getMap('edges').set('replacement', edgeRecord({ arrow_uuid: 'replacement', source_concept_uuid: 'n1', target_concept_uuid: 'n1' }));
    }));
    assert.equal(document.getMap('entities').has('n0'), false);
    assert.equal(document.getMap('edges').has('replacement'), true);
    assert.equal(document.getMap('entities').size + document.getMap('edges').size, 10_000);
  } finally { client.destroy(); document.destroy(); }
});

test('out-of-order updates cannot hide additions in pending Yjs structs', async () => {
  const document = graph(5_000, 4_999);
  const client = new Y.Doc();
  const guard = createGraphCapacityGuard();
  try {
    const first = change(client, () => client.getMap('entities').set('first', entityRecord({ concept_uuid: 'first' })));
    const second = change(client, () => client.getMap('entities').set('second', entityRecord({ concept_uuid: 'second' })));
    await receive(guard, document, second);
    await assert.rejects(receive(guard, document, first), overLimit);
    assert.equal(document.getMap('entities').has('first'), false);
    assert.equal(document.getMap('entities').has('second'), false);
  } finally { client.destroy(); document.destroy(); }
});
