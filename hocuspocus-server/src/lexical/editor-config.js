/**
 * Shared Lexical editor configuration for headless server-side use.
 *
 * Provides the same node registrations and transformers used by the
 * frontend CollaborativeMarkdownEditor, ensuring serialization parity.
 */

import { createHeadlessEditor } from '@lexical/headless';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { ListNode, ListItemNode } from '@lexical/list';
import { CodeNode } from '@lexical/code';
import { LinkNode } from '@lexical/link';
import { TRANSFORMERS } from '@lexical/markdown';

import { WikiLinkNode } from './wiki-link-node.js';
import { WIKI_LINK } from './wiki-link-transformer.js';

/**
 * All custom + built-in Lexical nodes registered by the wiki editor.
 * Must match the frontend's EDITOR_NODES exactly.
 */
export const EDITOR_NODES = [
  HeadingNode,
  ListNode,
  ListItemNode,
  QuoteNode,
  CodeNode,
  LinkNode,
  WikiLinkNode,
];

/**
 * Built-in markdown transformers plus the custom wiki-link transformer.
 * Must match the frontend's TRANSFORMERS_WITH_WIKI.
 */
export const TRANSFORMERS_WITH_WIKI = [...TRANSFORMERS, WIKI_LINK];

/**
 * Create a fresh headless Lexical editor configured with all wiki nodes.
 *
 * @returns {import('lexical').LexicalEditor}
 */
export function createHeadlessWikiEditor() {
  return createHeadlessEditor({
    nodes: EDITOR_NODES,
    onError: (error) => {
      console.error('[Lexical Headless] Editor error:', error);
    },
  });
}
