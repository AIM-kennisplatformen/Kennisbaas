import { TextNode, $applyNodeReplacement } from 'lexical';

export class WikiLinkNode extends TextNode {
  /** The target page name (what to navigate to) */
  __target;
  
  /** The display text (what user sees). If null, uses __target */
  __displayText;

  constructor(target, displayText = null, text, key) {
    // TextNode expects text content
    super(text || displayText || target, key);
    this.__target = target;
    this.__displayText = displayText;
  }

  static getType() {
    return 'wiki-link';
  }

  static clone(node) {
    return new WikiLinkNode(
      node.__target,
      node.__displayText,
      node.__text,
      node.__key
    );
  }

  createDOM(config) {
    // Get the span element from TextNode parent
    const element = super.createDOM(config);
    // Add wiki-link class and attributes to make it look and act like a link
    element.classList.add('wiki-link');
    element.setAttribute('data-wiki-target', this.__target);
    element.setAttribute('role', 'link');
    element.setAttribute('tabindex', '0');
    return element;
  }

  updateDOM(prevNode, dom, config) {
    const isUpdated = super.updateDOM(prevNode, dom, config);
    
    if (prevNode.__target !== this.__target) {
      dom.setAttribute('data-wiki-target', this.__target);
    }
    
    return isUpdated;
  }

  // Getters
  getTarget() {
    return this.__target;
  }

  getDisplayText() {
    return this.__displayText;
  }

  // Setters (return new node following Lexical immutability)
  setTarget(target) {
    const self = this.getWritable();
    self.__target = target;
    return self;
  }

  setDisplayText(displayText) {
    const self = this.getWritable();
    self.__displayText = displayText;
    return self;
  }

  // Serialization for persistence
  exportJSON() {
    return {
      ...super.exportJSON(),
      type: 'wiki-link',
      version: 1,
      target: this.__target,
      displayText: this.__displayText,
    };
  }

  static importJSON(serializedNode) {
    const node = $createWikiLinkNode(
      serializedNode.target,
      serializedNode.displayText
    );
    node.setFormat(serializedNode.format);
    node.setDetail(serializedNode.detail);
    node.setMode(serializedNode.mode);
    node.setStyle(serializedNode.style);
    return node;
  }

  // Make it non-editable inline
  isSegmented() {
    return false;
  }

  // Override to maintain single node when editing
  isToken() {
    return true;
  }
}

// Helper factory function
export function $createWikiLinkNode(target, displayText = null) {
  const text = displayText || target;
  return $applyNodeReplacement(
    new WikiLinkNode(target, displayText, text)
  );
}

// Type guard
export function $isWikiLinkNode(node) {
  return node instanceof WikiLinkNode;
}