import { ElementNode, $applyNodeReplacement, TextNode, $createTextNode } from 'lexical';

export class WikiLinkNode extends ElementNode {
  /** The target page name (what to navigate to) */
  __target;
  
  /** The display text (what user sees). If null, uses __target */
  __displayText;
  
  /** The entity type for color-coding (set by transform) */
  __entityType;

  constructor(target, displayText = null, entityType = null, key) {
    super(key);
    this.__target = target;
    this.__displayText = displayText;
    this.__entityType = entityType;
  }

  static getType() {
    return 'wiki-link';
  }

  static clone(node) {
    return new WikiLinkNode(
      node.__target,
      node.__displayText,
      node.__entityType,
      node.__key
    );
  }

  createDOM() {
    const element = document.createElement('span');
    element.classList.add('wiki-link');
    element.setAttribute('data-wiki-target', this.__target);
    element.setAttribute('role', 'link');
    element.setAttribute('tabindex', '0');
    
    // Set entity type as data attribute for CSS styling
    if (this.__entityType) {
      element.setAttribute('data-entity-type', this.__entityType);
    }
    
    return element;
  }

  updateDOM(prevNode, dom) {
    if (prevNode.__target !== this.__target) {
      dom.setAttribute('data-wiki-target', this.__target);
    }
    
    // Update entity type data attribute
    if (prevNode.__entityType !== this.__entityType) {
      if (this.__entityType) {
        dom.setAttribute('data-entity-type', this.__entityType);
      } else {
        dom.removeAttribute('data-entity-type');
      }
    }
    
    return false;
  }

  // ElementNode methods for inline behavior (like LinkNode)
  isInline() {
    return true;
  }

  canInsertTextBefore() {
    return false;
  }

  canInsertTextAfter() {
    return false;
  }

  canBeEmpty() {
    return false;
  }

  // Getters
  getTarget() {
    return this.__target;
  }

  getDisplayText() {
    return this.__displayText;
  }

  getEntityType() {
    return this.__entityType;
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

  setEntityType(entityType) {
    const self = this.getWritable();
    self.__entityType = entityType;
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
      entityType: this.__entityType,
    };
  }

  static importJSON(serializedNode) {
    const node = $createWikiLinkNode(
      serializedNode.target,
      serializedNode.displayText
    );
    if (serializedNode.entityType) {
      node.setEntityType(serializedNode.entityType);
    }
    return node;
  }
}

// Helper factory function
export function $createWikiLinkNode(target, displayText = null) {
  const text = displayText || target;
  const node = $applyNodeReplacement(
    new WikiLinkNode(target, displayText, null)
  );
  // Add the display text as a child TextNode
  const textNode = $createTextNode(text);
  node.append(textNode);
  return node;
}

// Type guard
export function $isWikiLinkNode(node) {
  return node instanceof WikiLinkNode;
}