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
  extractGraphFromYDoc,
  getKnowledgebaseSlug,
  graphFingerprint,
  populateYDocFromGraph,
} from '../src/extensions/typedb-sync.js';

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

test('graph populate and extract preserve concept and arrow UUID identity', () => {
  const document = new Y.Doc();
  const concept = {
    concept_uuid: 'concept-uuid',
    type_name: 'person',
    label: 'Alice',
    position_x: 12,
    position_y: 34,
  };
  const arrow = {
    arrow_uuid: 'arrow-uuid',
    type_name: 'knows',
    source_concept_uuid: 'concept-uuid',
    target_concept_uuid: 'other-uuid',
  };

  populateYDocFromGraph(document, [concept], [arrow]);
  const graph = extractGraphFromYDoc(document);
  assert.equal(graph.concepts[0].concept_uuid, 'concept-uuid');
  assert.equal(graph.arrows[0].arrow_uuid, 'arrow-uuid');
  assert.equal(graph.arrows[0].source_concept_uuid, 'concept-uuid');
  assert.equal(graph.arrows[0].target_concept_uuid, 'other-uuid');
  document.destroy();
});

test('graph extraction ignores duplicate entity index entries after a reconnect', () => {
  const document = new Y.Doc();
  document.getMap('entities').set('concept-uuid', {
    concept_uuid: 'concept-uuid',
    type_name: 'person',
    label: 'Alice',
  });
  document.getArray('entityIds').push(['concept-uuid', 'concept-uuid']);

  const graph = extractGraphFromYDoc(document);

  assert.deepEqual(graph.concepts.map((concept) => concept.concept_uuid), ['concept-uuid']);
  document.destroy();
});

test('wiki_content is projected to has_wiki and omitted from the structured Y.js entity', () => {
  const document = new Y.Doc();
  populateYDocFromGraph(document, [{
    concept_uuid: 'concept-uuid',
    type_name: 'person',
    label: 'Alice',
    wiki_content: '# Biography',
  }], []);

  const storedEntity = document.getMap('entities').get('concept-uuid');
  assert.equal(storedEntity.has_wiki, true);
  assert.equal('wiki_content' in storedEntity, false);

  const [persistedConcept] = extractGraphFromYDoc(document).concepts;
  assert.equal('has_wiki' in persistedConcept, false);
  assert.equal('wiki_content' in persistedConcept, false);
  document.destroy();
});

test('graph fingerprint changes when structured graph content changes', () => {
  const initial = graphFingerprint({ concepts: [], arrows: [] });
  const changed = graphFingerprint({
    concepts: [{ concept_uuid: 'concept-uuid', label: 'Changed' }],
    arrows: [],
  });
  assert.notEqual(initial, changed);
});
