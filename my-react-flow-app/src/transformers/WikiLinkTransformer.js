import { WikiLinkNode, $createWikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';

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
  
  // Import regex - matches during markdown -> Lexical conversion
  importRegExp: /\[\[([^\]]+)\]\]/,
  
  // Typing regex - matches at end of text during live editing
  regExp: /\[\[([^\]]+)\]\]$/,
  
  replace: (textNode, match) => {
    const [, content] = match;
    
    let target;
    let displayText;
    
    // Check if there's a pipe in the content
    const lastPipeIndex = content.lastIndexOf('|');
    
    if (lastPipeIndex !== -1) {
      // Split on last pipe: [[a|b|c]] -> display="a|b", target="c"
      const beforePipe = content.substring(0, lastPipeIndex).trim();
      const afterPipe = content.substring(lastPipeIndex + 1).trim();
      
      // Handle edge cases: [[|target]] or [[text|]]
      if (!beforePipe && !afterPipe) {
        // [[|]] - both empty, use empty string for both
        target = '';
        displayText = null;
      } else if (!beforePipe) {
        // [[|target]] - use target for both
        target = afterPipe;
        displayText = null;
      } else if (!afterPipe) {
        // [[text|]] - use text for both
        target = beforePipe;
        displayText = null;
      } else {
        // [[text|target]] - normal case
        displayText = beforePipe;
        target = afterPipe;
      }
    } else {
      // No pipe: [[target]] format
      target = content.trim();
      displayText = null;
    }
    
    const wikiLinkNode = $createWikiLinkNode(target, displayText);
    textNode.replace(wikiLinkNode);
  },
  
  trigger: ']',
  
  type: 'text-match',
};