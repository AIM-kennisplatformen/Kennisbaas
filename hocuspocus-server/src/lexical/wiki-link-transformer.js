/**
 * Server-side copy of WikiLinkTransformer for headless Lexical serialization.
 *
 * This is a Node.js-compatible copy of:
 *   my-react-flow-app/src/transformers/WikiLinkTransformer.js
 */

import { WikiLinkNode, $createWikiLinkNode, $isWikiLinkNode } from './wiki-link-node.js';

export const WIKI_LINK = {
  dependencies: [WikiLinkNode],

  export: (node) => {
    if (!$isWikiLinkNode(node)) {
      return null;
    }

    const target = node.getTarget();
    const displayText = node.getDisplayText();

    // If display text differs from target, use [[text|target]] syntax
    if (displayText && displayText !== target) {
      return `[[${displayText}|${target}]]`;
    }

    // Otherwise use simple [[target]] syntax
    return `[[${target}]]`;
  },

  // Import regex — matches during markdown → Lexical conversion
  importRegExp: /\[\[([^\]]+)\]\]/,

  // Typing regex — matches at end of text during live editing
  regExp: /\[\[([^\]]+)\]\]$/,

  replace: (textNode, match) => {
    const [, content] = match;

    let target;
    let displayText;

    const lastPipeIndex = content.lastIndexOf('|');

    if (lastPipeIndex !== -1) {
      const beforePipe = content.substring(0, lastPipeIndex).trim();
      const afterPipe = content.substring(lastPipeIndex + 1).trim();

      if (!beforePipe && !afterPipe) {
        target = '';
        displayText = null;
      } else if (!beforePipe) {
        target = afterPipe;
        displayText = null;
      } else if (!afterPipe) {
        target = beforePipe;
        displayText = null;
      } else {
        displayText = beforePipe;
        target = afterPipe;
      }
    } else {
      target = content.trim();
      displayText = null;
    }

    const wikiLinkNode = $createWikiLinkNode(target, displayText);
    textNode.replace(wikiLinkNode);
  },

  trigger: ']',

  type: 'text-match',
};
