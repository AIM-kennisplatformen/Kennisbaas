import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';

import { createMemoryDiagnostics } from '../src/memory-diagnostics.js';


test('memory diagnostics report bounded process and document metrics', () => {
  const document = new Y.Doc();
  document.getMap('entities').set('concept-1', { label: 'One' });
  document.getMap('edges').set('arrow-1', { source: 'concept-1' });
  document.getMap('wikis').set('concept-1', 'registered');
  document.getXmlElement('wiki-root-concept-1');
  document.__dirtyWikiRootVersions = new Map([['concept-1', 2]]);

  const lines = [];
  const diagnostics = createMemoryDiagnostics({
    documents: new Map([['kb-music', document]]),
    getConnectionsCount: () => 2,
    log: (line) => lines.push(line),
    memoryUsage: () => ({
      rss: 100 * 1024 * 1024,
      heapTotal: 80 * 1024 * 1024,
      heapUsed: 60 * 1024 * 1024,
      external: 10 * 1024 * 1024,
      arrayBuffers: 5 * 1024 * 1024,
    }),
    heapStatistics: () => ({ heap_size_limit: 120 * 1024 * 1024 }),
  });

  const payload = diagnostics.snapshot('store:start', {
    documentName: 'kb-music',
    document,
    clientsCount: 2,
    dirtyWikiRoots: 1,
  });

  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[MEMORY\] /);
  assert.equal(payload.event, 'store:start');
  assert.deepEqual(payload.memory_mb, {
    rss: 100,
    heap_total: 80,
    heap_used: 60,
    external: 10,
    array_buffers: 5,
    heap_limit: 120,
  });
  assert.equal(payload.heap_used_pct, 50);
  assert.equal(payload.loaded_documents, 1);
  assert.equal(payload.connections, 2);
  assert.deepEqual(payload.document, {
    name: 'kb-music',
    clients: 2,
    entities: 1,
    edges: 1,
    wiki_registrations: 1,
    wiki_roots: 1,
    dirty_wiki_roots: 1,
    shared_types: 4,
  });
  assert.equal(payload.dirtyWikiRoots, 1);

  document.destroy();
});
