import { CodeNode } from '@lexical/code';
import { LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';

import { WikiLinkNode } from '../nodes/WikiLinkNode';

/**
 * Lexical node classes registered by every wiki editor, interactive or
 * headless. A wiki can only ever contain these nodes plus Lexical's core ones,
 * so this list is also the allow-list for wiki content that arrives from
 * outside the editor (the graph clipboard).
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

const CORE_NODE_TYPES = ['root', 'paragraph', 'text', 'linebreak', 'tab'];

/** Every serialized `type` a wiki editor state may contain. */
export const EDITOR_NODE_TYPES = new Set([
  ...CORE_NODE_TYPES,
  ...EDITOR_NODES.map((klass) => klass.getType()),
]);
