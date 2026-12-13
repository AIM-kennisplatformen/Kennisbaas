import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { createControlRequestHandler } from '../src/control-server.js';
import { createJournalCoordinator } from '../src/journal-coordinator.js';
import { convertWikis, WIKI_TRANSFER_LIMITS } from '../src/kb-transfer-wiki.js';
import { markdownToYDoc, yDocToMarkdown } from '../src/lexical/wiki-serializer.js';

const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch-1', applied_sequence: 0, applied_batch_id: null };
const wikiChange = (concept, wiki_content) => ({
  concepts: [], arrows: [], wikis: [{ concept_uuid: concept, wiki_content }], deleted_concepts: [], deleted_arrows: [],
});

async function mountControl(t, overrides = {}, withAddress = false) {
  const handler = createControlRequestHandler({
    documents: overrides.documents ?? new Map(), isReady: () => true, serviceToken: 'service-token',
    backendClient: {}, verifyToken: async () => ({ kb_id: 'kb-id' }),
    acceptDocumentChanges: async () => { throw new Error('a read-only transfer operation must not accept room edits'); },
    journalCoordinator: {},
    ...overrides,
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (url, options) => fetch(`http://127.0.0.1:${server.address().port}${url}`, options);
  return withAddress ? { request, address: server.address() } : request;
}
function post(body, token = 'service-token') {
  return { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
async function realJournal(t, { applied = checkpoint } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kb-transfer-'));
  const journal = createJournalCoordinator({
    path: join(directory, 'journal.sqlite'), retryMs: 60_000,
    backendClient: {
      fetchGraph: async () => ({
        concepts: [{ concept_uuid: 'a', label: 'Stored in TypeDB', type_name: 'note', wiki_content: 'old' },
          { concept_uuid: 'b', label: 'Other', type_name: 'note' }],
        arrows: [{ arrow_uuid: 'x', source_concept_uuid: 'a', target_concept_uuid: 'b', type_name: 'related' }],
        checkpoint: applied,
      }),
      applyDelta: async () => { throw new Error('TypeDB projection lags'); },
    },
  });
  t.after(async () => { await journal.close(); await rm(directory, { recursive: true, force: true }); });
  return journal;
}

// ---------------------------------------------------------------------------
// Accepted graph snapshot
// ---------------------------------------------------------------------------

test('accepted snapshot is internal-key only and never accepts KB-entry credentials', async (t) => {
  const request = await mountControl(t, { journalCoordinator: { async recover() { throw new Error('must not read'); } } });
  const body = { kb_id: 'kb-id', data_epoch: 'epoch-1' };
  assert.equal((await request('/accepted-snapshot/kb-music', { method: 'POST', body: JSON.stringify(body) })).status, 401);
  assert.equal((await request('/accepted-snapshot/kb-music', post(body, 'kb-token'))).status, 401);
  assert.equal((await request('/accepted-snapshot/team-music', post(body))).status, 400);
});

test('accepted snapshot overlays the durable journal tail on a lagging TypeDB snapshot without a room', async (t) => {
  const journal = await realJournal(t);
  await journal.accept('music', checkpoint, wikiChange('a', 'newer wiki'));
  const accepted = await journal.accept('music', checkpoint, {
    concepts: [{ concept_uuid: 'a', label: 'Renamed in journal' }], arrows: [], wikis: [],
    deleted_concepts: ['b'], deleted_arrows: [],
  });
  assert.equal(accepted.accepted_sequence, 2);
  const request = await mountControl(t, { journalCoordinator: journal });
  const response = await request('/accepted-snapshot/kb-music', post({
    kb_id: 'kb-id', data_epoch: 'epoch-1',
    receipt: { kb_id: 'kb-id', data_epoch: 'epoch-1', accepted_sequence: 2 },
  }));
  assert.equal(response.status, 200);
  const snapshot = await response.json();
  assert.equal(snapshot.status, 'ok');
  assert.equal(snapshot.accepted_sequence, 2);
  assert.deepEqual(snapshot.checkpoint, checkpoint);
  assert.deepEqual(snapshot.concepts, [{ concept_uuid: 'a', label: 'Renamed in journal', type_name: 'note', wiki_content: 'newer wiki' }]);
  assert.deepEqual(snapshot.arrows, [], 'a deleted concept removes its arrows, exactly as the room recovery does');
});

test('accepted snapshot with a loaded room does not flush, accept or disturb that room', async (t) => {
  const journal = await realJournal(t);
  const document = new Y.Doc();
  const documents = new Map([['kb-music', document]]);
  const request = await mountControl(t, { documents, journalCoordinator: journal });
  const response = await request('/accepted-snapshot/kb-music', post({ kb_id: 'kb-id', data_epoch: 'epoch-1' }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).concepts.length, 2);
  assert.equal(documents.get('kb-music'), document);
  assert.equal(document.isDestroyed, false);
  document.destroy();
});

test('accepted snapshot requires the same immutable stream identity and a reached receipt', async (t) => {
  const journal = await realJournal(t);
  const request = await mountControl(t, { journalCoordinator: journal });
  const identity = { kb_id: 'kb-id', data_epoch: 'epoch-1' };
  const otherEpoch = await request('/accepted-snapshot/kb-music', post({ ...identity, data_epoch: 'epoch-2' }));
  assert.equal(otherEpoch.status, 409);
  assert.deepEqual(await otherEpoch.json(), { status: 'error', errorCode: 'CHECKPOINT_MISMATCH' });
  const otherKb = await request('/accepted-snapshot/kb-music', post({ ...identity, kb_id: 'replacement-kb' }));
  assert.equal(otherKb.status, 409);
  const ahead = await request('/accepted-snapshot/kb-music', post({
    ...identity, receipt: { ...identity, accepted_sequence: 3 },
  }));
  assert.equal(ahead.status, 409);
  assert.deepEqual(await ahead.json(), { status: 'error', errorCode: 'RECEIPT_NOT_REACHED' });
  const foreign = await request('/accepted-snapshot/kb-music', post({
    ...identity, receipt: { ...identity, data_epoch: 'epoch-2', accepted_sequence: 0 },
  }));
  assert.equal(foreign.status, 409);
});

test('accepted snapshot rejects malformed or unknown request fields before reading', async (t) => {
  let reads = 0;
  const request = await mountControl(t, { journalCoordinator: { async recover() { reads += 1; } } });
  for (const body of [
    {}, { kb_id: 'kb-id' }, { kb_id: '', data_epoch: 'epoch' }, { kb_id: 'kb-id', data_epoch: 'epoch', extra: true },
    { kb_id: 'kb-id', data_epoch: 'epoch', receipt: { kb_id: 'kb-id', data_epoch: 'epoch', accepted_sequence: -1 } },
    { kb_id: 'kb-id', data_epoch: 'epoch', receipt: { kb_id: 'kb-id', data_epoch: 'epoch', accepted_sequence: 1.5 } },
    { kb_id: 'kb-id', data_epoch: 'epoch', receipt: [] },
  ]) {
    const response = await request('/accepted-snapshot/kb-music', post(body));
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  assert.equal(reads, 0);
});

test('accepted snapshot refuses stream maintenance and hides storage failure details', async (t) => {
  const maintenanceOwnership = new Map([['kb-id', { documentName: 'kb-music', ownership_id: 'owner' }]]);
  const request = await mountControl(t, { maintenanceOwnership, journalCoordinator: { async recover() { throw new Error('read'); } } });
  const blocked = await request('/accepted-snapshot/kb-music', post({ kb_id: 'kb-id', data_epoch: 'epoch-1' }));
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).errorCode, 'MAINTENANCE_IN_PROGRESS');
  const failing = await mountControl(t, { journalCoordinator: { async recover() { throw new Error('postgres://secret-host/db'); } } });
  const failed = await failing('/accepted-snapshot/kb-music', post({ kb_id: 'kb-id', data_epoch: 'epoch-1' }));
  assert.equal(failed.status, 503);
  const text = await failed.text();
  assert.equal(text.includes('secret-host'), false);
  assert.equal(JSON.parse(text).status, 'error');
});

// ---------------------------------------------------------------------------
// Headless wiki conversion
// ---------------------------------------------------------------------------

const exportTargets = [
  { id: 'uuid-alpha', title: 'Alpha', file_id: 'c1' },
  { id: 'uuid-beta', title: 'Beta', file_id: 'c2' },
  { id: 'uuid-hidden', title: 'Hidden', file_id: null },
  { id: 'uuid-twin-1', title: 'Twin', file_id: 'c3' },
  { id: 'uuid-twin-2', title: 'twin', file_id: null },
  { id: 'uuid-secret', title: 'Never Mentioned Secret', file_id: null },
];
async function exportWiki(markdown, targets = exportTargets) {
  const result = await convertWikis({ direction: 'export', documents: [{ id: 'uuid-alpha', markdown }], targets });
  assert.equal(result.documents.length, 1);
  return result.documents[0];
}
const importTargets = [
  { title: 'Alpha (copy)', file_id: 'c1' },
  { title: 'Beta', file_id: 'c2' },
  { title: 'Existing', file_id: null },
];
async function importWiki(markdown, targets = importTargets) {
  const result = await convertWikis({ direction: 'import', documents: [{ id: 'c1', markdown }], targets });
  assert.equal(result.documents.length, 1);
  return result.documents[0];
}
const codes = (list) => list.map((entry) => entry.code);

test('export rewrites resolved wiki links to file-local references and keeps custom text', async () => {
  const document = await exportWiki('# Notes\n\nSee [[Alpha]], [[a custom phrase|beta]] and **bold**.\n\n- [[Alpha]]');
  assert.equal(document.status, 'ok');
  assert.equal(document.id, 'uuid-alpha');
  assert.match(document.markdown, /\[Alpha\]\(#concept-c1\)/);
  assert.match(document.markdown, /\[a custom phrase\]\(#concept-c2\)/);
  assert.match(document.markdown, /\*\*bold\*\*/);
  assert.match(document.markdown, /^# Notes/m);
  assert.deepEqual(document.errors, []);
  assert.equal(document.links_converted, 3);
});

test('export keeps visible text for excluded, unresolved and ambiguous links and says which', async () => {
  const document = await exportWiki('[[Hidden]] [[Nowhere|Missing]] [[Twin]] [[shown|Hidden]]');
  assert.equal(document.status, 'ok');
  assert.equal(document.markdown.includes('#concept-'), false);
  assert.match(document.markdown, /^Hidden Nowhere Twin shown/);
  const byCode = Object.groupBy(document.warnings, (warning) => warning.code);
  assert.equal(byCode.link_excluded.length, 2);
  assert.equal(byCode.link_excluded[0].target, 'Hidden');
  assert.equal(byCode.link_excluded[0].target_id, 'uuid-hidden');
  assert.equal(byCode.link_unresolved.length, 1);
  assert.equal(byCode.link_unresolved[0].target, 'Missing');
  assert.equal(byCode.link_ambiguous.length, 1);
  assert.equal(byCode.link_ambiguous[0].target, 'Twin');
  assert.equal(document.links_converted, 0);
});

test('export never reveals target facts the requested wiki does not mention', async () => {
  const result = await convertWikis({ direction: 'export', targets: exportTargets,
    documents: [{ id: 'uuid-alpha', markdown: '[[Alpha]] and [[Hidden]]' }] });
  const text = JSON.stringify(result);
  assert.equal(text.includes('Never Mentioned Secret'), false);
  assert.equal(text.includes('uuid-secret'), false);
  assert.equal(result.documents.length, 1, 'only requested wikis are returned');
});

test('export resolves titles case-insensitively but preserves the visible text as written', async () => {
  const document = await exportWiki('[[ALPHA]]');
  assert.equal(document.markdown.trim(), '[ALPHA](#concept-c1)');
});

test('literal code and literal HTML are never converted and are reported separately', async () => {
  const document = await exportWiki('Inline `[[Alpha]]` stays, <b>not html</b> too.\n\n```\n[[Beta]]\n```\n\n[[Beta]]');
  assert.equal(document.status, 'ok');
  assert.match(document.markdown, /`\[\[Alpha\]\]`/);
  assert.match(document.markdown, /```\n\[\[Beta\]\]\n```/);
  assert.match(document.markdown, /\[Beta\]\(#concept-c2\)/);
  assert.equal(/(^|[^\\])<b>/.test(document.markdown), false, 'HTML text must be escaped so no importer reads it as markup');
  assert.deepEqual(codes(document.warnings).sort(), ['literal_code', 'literal_html']);
  const back = await importWiki(document.markdown);
  assert.equal(back.status, 'ok');
  assert.match(back.markdown, /<b>not html<\/b>/);
  assert.match(back.markdown, /`\[\[Alpha\]\]`/);
});

test('export keeps supported external links and reduces unsupported or reserved links to their text', async () => {
  const document = await exportWiki('[web](https://example.com/a_b) [rel](../file.md) [reserved](#concept-c2) [[Beta]]');
  assert.equal(document.status, 'ok');
  assert.match(document.markdown, /\[web\]\(https:\/\/example\.com\/a_b\)/);
  assert.equal(document.markdown.includes('../file.md'), false);
  assert.equal(document.markdown.includes('(#concept-c2)'), true, 'only the wiki link to Beta may reference c2');
  assert.equal(document.markdown.match(/#concept-/g).length, 1);
  assert.equal(codes(document.warnings).filter((code) => code === 'link_url_unsupported').length, 2);
});

test('export reports wiki text that the portable format cannot carry instead of changing it', async () => {
  const literal = await exportWiki('Literal \\[\\[Alpha\\]\\] text');
  assert.equal(literal.status, 'error');
  assert.equal(literal.markdown, null);
  assert.deepEqual(codes(literal.errors), ['literal_wiki_syntax']);
});

test('import converts file-local references to the final exact titles and keeps custom text', async () => {
  const document = await importWiki('See [Alpha (copy)](#concept-c1), [my words](#concept-c2) and [Beta](#concept-c2).');
  assert.equal(document.status, 'ok');
  assert.equal(document.id, 'c1');
  assert.equal(document.markdown.trim(), 'See [[Alpha (copy)]], [[my words|Beta]] and [[Beta]].');
  assert.equal(document.links_converted, 3);
});

test('import retains code and example text that merely looks like a reference', async () => {
  const document = await importWiki('`[x](#concept-c1)`\n\n```\n[y](#concept-c2)\n```\n\n[z](#concept-c2)');
  assert.equal(document.status, 'ok');
  assert.match(document.markdown, /`\[x\]\(#concept-c1\)`/);
  assert.match(document.markdown, /```\n\[y\]\(#concept-c2\)\n```/);
  assert.match(document.markdown, /\[\[z\|Beta\]\]/);
  assert.ok(codes(document.warnings).includes('literal_code'));
});

test('import reports missing, ambiguous and unsaveable references per document', async () => {
  const missing = await importWiki('[gone](#concept-nope)');
  assert.equal(missing.status, 'error');
  assert.equal(missing.markdown, null);
  assert.deepEqual(codes(missing.errors), ['missing_reference']);
  assert.equal(missing.errors[0].target, 'nope');

  const ambiguous = await importWiki('[x](#concept-c2)', [...importTargets, { title: 'BETA', file_id: null }]);
  assert.deepEqual(codes(ambiguous.errors), ['ambiguous_title']);
  const twins = await importWiki('[x](#concept-c2)', [{ title: 'Beta', file_id: 'c2' }, { title: 'beta', file_id: 'c9' }]);
  assert.deepEqual(codes(twins.errors), ['ambiguous_title']);

  for (const title of ['A|B', 'Close]Bracket', ' padded ', '', 'Two\nLines']) {
    const unsaveable = await importWiki('[x](#concept-c2)', [{ title, file_id: 'c2' }]);
    assert.equal(unsaveable.status, 'error', JSON.stringify(title));
    assert.deepEqual(codes(unsaveable.errors), ['title_not_linkable'], JSON.stringify(title));
  }
});

test('import reports unsupported constructs and never interprets HTML, images or other schemes', async () => {
  const cases = {
    unsupported_markdown: ['<script>x</script>', '![alt](https://a.example/i.png)', '~~~\ncode\n~~~', '```\nunclosed', '[ref][1]\n\n[1]: https://a.example', '---', '<!-- hidden -->'],
    invalid_url: ['[x](javascript:alert)', '[x](file:///etc/passwd)', '[x](#other)'],
    literal_wiki_syntax: ['literal \\[\\[Beta\\]\\] text'],
    unsupported_link_text: ['[**bold** link](#concept-c2)'],
  };
  for (const [code, markdowns] of Object.entries(cases)) {
    for (const markdown of markdowns) {
      const document = await importWiki(markdown);
      assert.equal(document.status, 'error', markdown);
      assert.equal(document.markdown, null, markdown);
      assert.ok(codes(document.errors).includes(code), `${markdown} -> ${JSON.stringify(document.errors)}`);
    }
  }
});

test('import refuses markdown the room cannot store losslessly instead of changing it', async () => {
  const document = await importWiki('1\\. not a list item');
  assert.equal(document.status, 'error');
  assert.deepEqual(codes(document.errors), ['not_representable']);
});

test('one failing document does not discard its neighbours', async () => {
  const result = await convertWikis({ direction: 'import', targets: importTargets, documents: [
    { id: 'good', markdown: '[x](#concept-c2)' }, { id: 'bad', markdown: '[x](#concept-zzz)' }, { id: 'empty', markdown: '' },
  ] });
  assert.deepEqual(result.documents.map((entry) => [entry.id, entry.status]), [['good', 'ok'], ['bad', 'error'], ['empty', 'ok']]);
  assert.equal(result.documents[2].markdown, '');
});

test('portable wiki survives export, import and the live room reader with its final titles', async () => {
  const stored = '# Heading\n\nSee [[the first|Alpha]] and [[Beta]] with **bold** and `code`.\n\n> quote\n\n1. one\n2. two';
  const exported = await exportWiki(stored);
  assert.equal(exported.status, 'ok');
  const imported = await importWiki(exported.markdown, [
    { title: 'Alpha', file_id: 'c1' }, { title: 'Beta', file_id: 'c2' },
  ]);
  assert.equal(imported.status, 'ok', JSON.stringify(imported.errors));
  assert.equal(imported.markdown.trim(), stored);
  const room = new Y.Doc();
  markdownToYDoc(imported.markdown, room, 'wiki-root-new');
  assert.equal(yDocToMarkdown(room, 'wiki-root-new').trim(), stored, 'the room reads and stores exactly this Markdown');
  room.destroy();
});

test('conversion validates its request and bounds its work', async () => {
  const bad = [
    { direction: 'sideways', documents: [], targets: [] },
    { direction: 'export', documents: 'x', targets: [] },
    { direction: 'export', documents: [], targets: {} },
    { direction: 'export', documents: [{ id: 'a', markdown: 1 }], targets: [] },
    { direction: 'export', documents: [{ id: 'a', markdown: '' }, { id: 'a', markdown: '' }], targets: [] },
    { direction: 'export', documents: [{ id: 'a', markdown: '', extra: 1 }], targets: [] },
    { direction: 'import', documents: [], targets: [{ title: 'x', file_id: 'c1' }, { title: 'y', file_id: 'c1' }] },
    { direction: 'import', documents: [], targets: [{ file_id: 'c1' }] },
    { direction: 'export', documents: [{ id: 'a', markdown: 'x'.repeat(WIKI_TRANSFER_LIMITS.maxMarkdownBytes + 1) }], targets: [] },
    { direction: 'export', documents: Array.from({ length: WIKI_TRANSFER_LIMITS.maxDocuments + 1 }, (_, index) => ({ id: String(index), markdown: '' })), targets: [] },
    { direction: 'export', documents: [], targets: [], extra: true },
  ];
  for (const request of bad) {
    await assert.rejects(convertWikis(request), (error) => error.code === 'INVALID_REQUEST');
  }
});

test('wiki conversion route is internal-key only and maps invalid or oversized bodies', async (t) => {
  const { request, address } = await mountControl(t, {}, true);
  const body = { direction: 'import', targets: importTargets, documents: [{ id: 'c1', markdown: '[x](#concept-c2)' }] };
  assert.equal((await request('/wiki-conversion', { method: 'POST', body: JSON.stringify(body) })).status, 401);
  assert.equal((await request('/wiki-conversion', post(body, 'kb-token'))).status, 401);
  const response = await request('/wiki-conversion', post(body));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.status, 'ok');
  assert.equal(result.direction, 'import');
  assert.equal(result.documents[0].markdown.trim(), '[[x|Beta]]');
  const invalid = await request('/wiki-conversion', post({ direction: 'nope', documents: [], targets: [] }));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).errorCode, 'INVALID_REQUEST');
  const malformed = await request('/wiki-conversion', { method: 'POST', headers: { Authorization: 'Bearer service-token' }, body: '{' });
  assert.equal(malformed.status, 400);
  const huge = await new Promise((resolve, reject) => {
    const client = http.request({ host: '127.0.0.1', port: address.port, path: '/wiki-conversion', method: 'POST',
      headers: { Authorization: 'Bearer service-token', 'Content-Length': String(512 * 1024 * 1024) } }, (response) => {
      response.resume();
      resolve(response.statusCode);
      client.destroy();
    });
    client.on('error', (error) => { if (error.code !== 'ECONNRESET') reject(error); });
    client.write('{');
  });
  assert.equal(huge, 413);
});
