import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  markdownEqualsTemplate,
  markdownHasVisibleText,
  markdownToYDoc,
  wikiRootHasVisibleText,
  yDocToMarkdown,
} from '../src/lexical/wiki-serializer.js';
import {
  getKnowledgebaseSlug,
  populateYDocFromGraph,
} from '../src/extensions/typedb-sync.js';
import { graphSchema, entityRecord } from './graph-fixtures.js';
import { readGraphRecord } from '../src/graph-records.js';

test('knowledgebase room parsing accepts kb names and rejects legacy or empty names', () => {
  assert.equal(getKnowledgebaseSlug('kb-music'), 'music');
  assert.throws(() => getKnowledgebaseSlug('team-music'), /Invalid knowledgebase document name/);
  assert.throws(() => getKnowledgebaseSlug('kb-'), /slug is empty/);
  assert.throws(() => getKnowledgebaseSlug('kb-   '), /slug is empty/);
});

test('heading, bold text, and wiki links survive a real Y.Doc round trip', () => {
  const document = new Y.Doc();
  const rootName = 'wiki-root-concept-1';
  markdownToYDoc('# Heading\n\n**Bold** and [[Miles Davis|Miles]]', document, rootName);

  const markdown = yDocToMarkdown(document, rootName);
  assert.match(markdown, /^# Heading/m);
  assert.match(markdown, /\*\*Bold\*\*/);
  assert.match(markdown, /\[\[Miles Davis\|Miles\]\]/);
  document.destroy();
});

test('reading a wiki root leaves the live document untouched and does not copy the other roots', () => {
  const document = new Y.Doc();
  markdownToYDoc('# Alpha\n\nFirst article', document, 'wiki-root-alpha');
  markdownToYDoc('# Beta\n\nSecond article', document, 'wiki-root-beta');
  document.getMap('entities').set('alpha', entityRecord({ concept_uuid: 'alpha', label: 'Alpha' }));
  const before = Buffer.from(Y.encodeStateAsUpdate(document));

  const observedDocs = new Set();
  const trackDoc = (event) => observedDocs.add(event.transaction.doc);
  document.getMap('entities').observe(trackDoc);

  assert.match(yDocToMarkdown(document, 'wiki-root-alpha'), /^# Alpha/m);
  assert.match(yDocToMarkdown(document, 'wiki-root-beta'), /^# Beta/m);

  // Reading must not write to the live document (no new items, no tombstones)...
  assert.ok(before.equals(Buffer.from(Y.encodeStateAsUpdate(document))));
  // ...and must not run any transaction on it at all.
  assert.equal(observedDocs.size, 0);
  document.destroy();
});

test('reading one wiki root costs the same in a large document as in a small one', () => {
  const ROOTS = 300;
  const medianReadMs = (document, rootName, samples = 15) => {
    const timings = [];
    for (let i = 0; i < samples; i += 1) {
      const started = process.hrtime.bigint();
      yDocToMarkdown(document, rootName);
      timings.push(Number(process.hrtime.bigint() - started) / 1e6);
    }
    return timings.sort((a, b) => a - b)[Math.floor(samples / 2)];
  };

  const small = new Y.Doc();
  markdownToYDoc('# Only\n\nA short article', small, 'wiki-root-only');

  const large = new Y.Doc();
  large.transact(() => {
    for (let i = 0; i < ROOTS; i += 1) {
      markdownToYDoc(`# Article ${i}\n\nBody of article ${i} with **bold** text`, large, `wiki-root-${i}`);
    }
  });

  const smallMs = medianReadMs(small, 'wiki-root-only');
  const largeMs = medianReadMs(large, 'wiki-root-0');

  // Cloning the whole document per read made this ratio scale with ROOTS (hundreds of times
  // slower). Reading the root directly keeps it flat; 8x leaves ample room for noisy CI.
  assert.ok(
    largeMs < Math.max(smallMs * 8, 2),
    `reading one root in a ${ROOTS}-root document took ${largeMs.toFixed(2)} ms vs ${smallMs.toFixed(2)} ms in a single-root document`,
  );
  small.destroy();
  large.destroy();
});

test('wiki classification distinguishes empty, formatting-only, template-only, and authored content', () => {
  assert.equal(markdownHasVisibleText(''), false);
  assert.equal(markdownHasVisibleText('# \n\n***\n\n** **'), false);
  assert.equal(markdownEqualsTemplate('  # Template\n', '# Template'), true);
  assert.equal(markdownEqualsTemplate('# Authored', '# Template'), false);
  assert.equal(markdownHasVisibleText('# Authored'), true);
});

test('checking a missing wiki root does not mutate the Y.Doc', () => {
  const document = new Y.Doc();
  assert.equal(document.share.size, 0);
  assert.equal(wikiRootHasVisibleText(document, 'wiki-root-missing'), false);
  assert.equal(document.share.size, 0);
  document.destroy();
});

test('graph hydration preserves concept and arrow UUID identity', () => {
  const document = new Y.Doc();
  document.__graphSchema = graphSchema;
  populateYDocFromGraph(document, [{ concept_uuid: 'concept-uuid', type_name: 'person', label: 'Alice', position_x: 12 }], [{
    arrow_uuid: 'arrow-uuid', type_name: 'generic_arrow', source_concept_uuid: 'concept-uuid', target_concept_uuid: 'other-uuid',
  }]);
  assert.equal(document.getMap('entities').get('concept-uuid').get('concept_uuid'), 'concept-uuid');
  assert.equal(document.getMap('edges').get('arrow-uuid').get('arrow_uuid'), 'arrow-uuid');
  assert.equal(readGraphRecord(document.getMap('entities').get('concept-uuid')).position_x, 12);
  assert.equal(document.getMap('edges').get('arrow-uuid').get('source_concept_uuid'), 'concept-uuid');
  assert.equal(document.getMap('edges').get('arrow-uuid').get('target_concept_uuid'), 'other-uuid');
  document.destroy();
});

test('wiki_content is projected to has_wiki and omitted from the structured Y.js entity', () => {
  const document = new Y.Doc();
  document.__graphSchema = graphSchema;
  populateYDocFromGraph(document, [{
    concept_uuid: 'concept-uuid',
    type_name: 'person',
    label: 'Alice',
    wiki_content: '# Biography',
  }], []);

  const storedEntity = document.getMap('entities').get('concept-uuid');
  assert.equal(storedEntity.get('has_wiki'), true);
  assert.equal(storedEntity.has('wiki_content'), false);

  document.destroy();
});


test('an explicit empty markdown import clears existing wiki content', () => {
  const document = new Y.Doc();
  markdownToYDoc('# Existing wiki', document, 'wiki-root-one');
  markdownToYDoc('', document, 'wiki-root-one');
  assert.equal(yDocToMarkdown(document, 'wiki-root-one'), '');
  document.destroy();
});
