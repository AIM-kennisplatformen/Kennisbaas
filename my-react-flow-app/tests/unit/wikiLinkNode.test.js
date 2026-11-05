import { expect, it } from 'vitest';
import { $getRoot, $createParagraphNode, $parseSerializedNode, createEditor } from 'lexical';

import { $createWikiLinkNode, $isWikiLinkNode, WikiLinkNode } from '../../src/nodes/WikiLinkNode';

function createTestEditor() {
  return createEditor({ namespace: 'wiki-link-node-test', nodes: [WikiLinkNode], onError: (error) => { throw error; } });
}

it('imports a serialized wiki link with exactly its serialized children', () => {
  const editor = createTestEditor();
  let serializedLink;
  editor.update(() => {
    const paragraph = $createParagraphNode();
    paragraph.append($createWikiLinkNode('Jazz', 'the jazz genre', 'jazz-uuid'));
    $getRoot().append(paragraph);
  }, { discrete: true });
  editor.getEditorState().read(() => {
    serializedLink = $getRoot().getFirstChild().getFirstChild().exportJSON();
    serializedLink.children = $getRoot().getFirstChild().getFirstChild().getChildren().map((child) => child.exportJSON());
  });

  const imported = createTestEditor();
  imported.update(() => {
    const paragraph = $createParagraphNode();
    paragraph.append($parseSerializedNode(serializedLink));
    $getRoot().append(paragraph);
  }, { discrete: true });

  imported.getEditorState().read(() => {
    const link = $getRoot().getFirstChild().getFirstChild();
    expect($isWikiLinkNode(link)).toBe(true);
    expect(link.getTarget()).toBe('Jazz');
    expect(link.getTargetId()).toBe('jazz-uuid');
    expect(link.getDisplayText()).toBe('the jazz genre');
    expect(link.getChildrenSize()).toBe(1);
    expect(link.getTextContent()).toBe('the jazz genre');
  });
});

it('keeps the serialized entity type and defaults a missing target id to null', () => {
  const editor = createTestEditor();
  editor.update(() => {
    const paragraph = $createParagraphNode();
    paragraph.append($parseSerializedNode({
      type: 'wiki-link',
      version: 1,
      target: 'Bebop',
      displayText: null,
      entityType: 'genre',
      children: [{ type: 'text', version: 1, text: 'Bebop', format: 0, style: '', mode: 'normal', detail: 0 }],
      direction: null,
      format: '',
      indent: 0,
    }));
    $getRoot().append(paragraph);
  }, { discrete: true });

  editor.getEditorState().read(() => {
    const link = $getRoot().getFirstChild().getFirstChild();
    expect(link.getTargetId()).toBeNull();
    expect(link.getEntityType()).toBe('genre');
    expect(link.getTextContent()).toBe('Bebop');
  });
});
