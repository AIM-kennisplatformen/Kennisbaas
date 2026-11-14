import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import { $createHeadingNode } from '@lexical/rich-text';
import { $createLinkNode } from '@lexical/link';
import { createBindingV2__EXPERIMENTAL, syncLexicalUpdateToYjsV2__EXPERIMENTAL } from '@lexical/yjs';

import { EDITOR_NODES } from '../../src/lexical/editorNodes';
import { $createWikiLinkNode } from '../../src/nodes/WikiLinkNode';
import {
  assertWikiSnapshotImportable,
  normalizeWikiSnapshot,
  readWikiSnapshot,
  retitleWikiLinks,
  writeWikiSnapshot,
} from '../../src/clipboard/wikiSnapshot';

const documents = [];
afterEach(() => {
  for (const document of documents.splice(0)) document.destroy();
});

function createDocument() {
  const document = new Y.Doc();
  documents.push(document);
  return document;
}

const PROVIDER = {
  awareness: { getLocalState: () => null, getStates: () => new Map(), on() {}, off() {}, setLocalState() {} },
  on() {}, off() {}, connect() {}, disconnect() {},
};

/** Author a wiki the way the interactive editor does: Lexical nodes synced by a V2 binding. */
function authorWiki(document, conceptId) {
  const rootName = `wiki-root-${conceptId}`;
  const editor = createEditor({ namespace: 'author', nodes: EDITOR_NODES, onError: (error) => { throw error; } });
  const binding = createBindingV2__EXPERIMENTAL(editor, rootName, document, new Map([[rootName, document]]), { rootName });
  const stop = editor.registerUpdateListener(({ prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags }) => {
    syncLexicalUpdateToYjsV2__EXPERIMENTAL(binding, PROVIDER, prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags);
  });
  editor.update(() => {
    const heading = $createHeadingNode('h1');
    heading.append($createTextNode('Miles Davis'));
    const paragraph = $createParagraphNode();
    const bold = $createTextNode('Trumpeter');
    bold.toggleFormat('bold');
    const external = $createLinkNode('https://example.com');
    external.append($createTextNode('site'));
    paragraph.append(
      bold,
      $createTextNode(' who played '),
      $createWikiLinkNode('Jazz', null, 'jazz'),
      $createTextNode(' and '),
      $createWikiLinkNode('Bebop', 'the bebop era', null),
      $createTextNode(' '),
      external,
    );
    $getRoot().append(heading, paragraph);
  }, { discrete: true });
  stop();
}

function linksOf(state) {
  const links = [];
  const walk = (node) => {
    if (node.type === 'wiki-link') links.push(node);
    (node.children ?? []).forEach(walk);
  };
  walk(state.root);
  return links;
}

function textOf(state) {
  const parts = [];
  const walk = (node) => {
    if (node.type === 'text') parts.push(node.text);
    (node.children ?? []).forEach(walk);
  };
  walk(state.root);
  return parts.join('');
}

describe('readWikiSnapshot', () => {
  it('returns null without creating a root when a concept has no wiki', () => {
    const document = createDocument();
    expect(readWikiSnapshot(document, 'none')).toBeNull();
    expect(document.share.has('wiki-root-none')).toBe(false);
  });

  it('reads a wiki that arrived from a collaborator and was never opened here', () => {
    const author = createDocument();
    authorWiki(author, 'miles');
    const replica = createDocument();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(author));
    const updates = [];
    replica.on('update', (update) => updates.push(update));

    expect(textOf(readWikiSnapshot(replica, 'miles'))).toBe('Miles DavisTrumpeter who played Jazz and the bebop era site');
    expect(updates).toHaveLength(0);
  });

  it('returns null for an empty root', () => {
    const document = createDocument();
    document.getXmlElement('wiki-root-empty');
    expect(readWikiSnapshot(document, 'empty')).toBeNull();
  });

  it('reads the wiki as Lexical JSON without writing to the document', () => {
    const document = createDocument();
    authorWiki(document, 'miles');
    const updates = [];
    document.on('update', (update) => updates.push(update));

    const state = readWikiSnapshot(document, 'miles');

    expect(updates).toHaveLength(0);
    expect(state.root.children.map(({ type }) => type)).toEqual(['heading', 'paragraph']);
    expect(textOf(state)).toBe('Miles DavisTrumpeter who played Jazz and the bebop era site');
    expect(linksOf(state).map(({ target, targetId, displayText }) => ({ target, targetId, displayText }))).toEqual([
      { target: 'Jazz', targetId: 'jazz', displayText: null },
      { target: 'Bebop', targetId: null, displayText: 'the bebop era' },
    ]);
  });
});

describe('writeWikiSnapshot', () => {
  it('writes a wiki into a new root inside the caller’s single transaction', () => {
    const document = createDocument();
    authorWiki(document, 'miles');
    const sourceBefore = document.getXmlElement('wiki-root-miles').toString();
    const state = readWikiSnapshot(document, 'miles');
    const transactions = [];
    document.on('afterTransaction', (transaction) => transactions.push(transaction.origin));

    document.transact(() => {
      document.getMap('entities').set('copy', { concept_uuid: 'copy' });
      writeWikiSnapshot(document, 'copy', state);
    }, 'graph:paste');

    expect(transactions).toEqual(['graph:paste']);
    expect(document.getXmlElement('wiki-root-miles').toString()).toBe(sourceBefore);
    const copied = readWikiSnapshot(document, 'copy');
    expect(textOf(copied)).toBe(textOf(state));
    expect(linksOf(copied)).toEqual(linksOf(state));
  });

  it('stores wiki links in the V2 layout the collaborative editor reads', () => {
    const document = createDocument();
    authorWiki(document, 'miles');
    const state = readWikiSnapshot(document, 'miles');
    linksOf(state)[0].targetId = 'jazz-copy';
    linksOf(state)[0].target = 'Jazz (copy)';
    linksOf(state)[0].children[0].text = 'Jazz (copy)';

    document.transact(() => writeWikiSnapshot(document, 'copy', state));

    expect(document.getXmlElement('wiki-root-copy').toString())
      .toContain('<wiki-link __target="Jazz (copy)" __targetId="jazz-copy">Jazz (copy)</wiki-link>');
  });

  it('replaces whatever a root already contained', () => {
    const document = createDocument();
    authorWiki(document, 'miles');
    authorWiki(document, 'target');
    const state = {
      root: {
        type: 'root', version: 1, direction: null, format: '', indent: 0,
        children: [{
          type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '',
          children: [{ type: 'text', version: 1, text: 'Only this', format: 0, style: '', mode: 'normal', detail: 0 }],
        }],
      },
    };

    document.transact(() => writeWikiSnapshot(document, 'target', state));

    expect(textOf(readWikiSnapshot(document, 'target'))).toBe('Only this');
  });

  it('round-trips a wiki into a second document through a Y.js update', () => {
    const document = createDocument();
    authorWiki(document, 'miles');
    const state = readWikiSnapshot(document, 'miles');
    document.transact(() => writeWikiSnapshot(document, 'copy', state));

    const replica = createDocument();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(document));

    expect(textOf(readWikiSnapshot(replica, 'copy'))).toBe(textOf(state));
  });
});

describe('assertWikiSnapshotImportable', () => {
  it('accepts a wiki read from the editor', () => {
    const document = createDocument();
    authorWiki(document, 'miles');
    expect(() => assertWikiSnapshotImportable(readWikiSnapshot(document, 'miles'))).not.toThrow();
  });

  it('rejects a node type the editor does not register, without touching any document', () => {
    expect(() => assertWikiSnapshotImportable({
      root: { type: 'root', children: [{ type: 'evil-node', version: 1, children: [] }] },
    })).toThrow();
  });
});

describe('normalizeWikiSnapshot', () => {
  it('returns the editor\u2019s own export of the imported wiki', () => {
    const text = { type: 'text', version: 1, text: 'Plain', format: 0, style: '', mode: 'normal', detail: 0 };
    const normalized = normalizeWikiSnapshot({
      root: {
        type: 'root', version: 1, direction: null, format: '', indent: 0,
        children: [{
          type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
          children: [{ ...text, notALexicalField: 'dropped' }],
        }],
      },
    });
    expect(normalized.root.children[0].children[0]).toEqual({
      type: 'text', version: 1, text: 'Plain', format: 0, style: '', mode: 'normal', detail: 0,
    });
  });

  it('throws for content the editor cannot hold, such as text directly under the root', () => {
    expect(() => normalizeWikiSnapshot({ root: { type: 'root', children: [{ type: 'text', text: 'loose' }] } })).toThrow();
  });
});

describe('retitleWikiLinks', () => {
  const textRun = (text, format = 0) => ({ type: 'text', version: 1, text, format, style: '', mode: 'normal', detail: 0 });

  /** A wiki whose only content is one link to Jazz, by UUID, with the given text runs. */
  function writeJazzLink(document, runs, displayText = null) {
    const state = normalizeWikiSnapshot({
      root: {
        type: 'root', version: 1, direction: null, format: '', indent: 0,
        children: [{
          type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
          children: [{
            type: 'wiki-link', version: 1, target: 'Jazz', targetId: 'jazz', displayText, entityType: null,
            direction: null, format: '', indent: 0, children: runs,
          }],
        }],
      },
    });
    document.transact(() => writeWikiSnapshot(document, 'miles', state));
  }

  it('replaces a title split over formatted runs with the new title as one run in the first run’s format', () => {
    const document = createDocument();
    writeJazzLink(document, [textRun('Ja', 2), textRun('zz', 1)]);

    document.transact(() => retitleWikiLinks(document, [{ id: 'jazz', from: 'Jazz', to: 'Jazz (copy)' }]));

    const [link] = linksOf(readWikiSnapshot(document, 'miles'));
    expect(link.target).toBe('Jazz (copy)');
    expect(link.children).toEqual([textRun('Jazz (copy)', 2)]);
  });

  it('leaves link text that is not the old title as it is', () => {
    const document = createDocument();
    writeJazzLink(document, [textRun('Jazzy')]);

    document.transact(() => retitleWikiLinks(document, [{ id: 'jazz', from: 'Jazz', to: 'Jazz (copy)' }]));

    const [link] = linksOf(readWikiSnapshot(document, 'miles'));
    expect(link.target).toBe('Jazz (copy)');
    expect(link.children).toEqual([textRun('Jazzy')]);
  });
});
