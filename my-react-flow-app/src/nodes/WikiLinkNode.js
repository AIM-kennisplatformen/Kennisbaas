import { ElementNode, $applyNodeReplacement, $createTextNode, $isRangeSelection } from 'lexical';

export class WikiLinkNode extends ElementNode {
  /** The target page name (what to navigate to) */
  __target;
  
  /** The display text (what user sees). If null, uses __target */
  __displayText;
  
  /** The entity type for color-coding (set by transform) */
  __entityType;

  /** The resolved hex color for this entity type (set by transform) */
  __color;

  /** Stable concept UUID of the target (resolved at runtime, survives renames) */
  __targetId;

  /** Target concept title at link-resolution time (display fallback) */
  __targetTitle;

  /** Link health: 'healthy' | 'orphaned' | 'broken' | null (set by status plugin) */
  __linkStatus;

  constructor(target, displayText = null, entityType = null, targetId = null, targetTitle = null, key) {
    super(key);
    this.__target = target;
    this.__displayText = displayText;
    this.__entityType = entityType;
    this.__color = null;
    this.__targetId = targetId;
    this.__targetTitle = targetTitle;
    this.__linkStatus = null;
  }

  static getType() {
    return 'wiki-link';
  }

  static clone(node) {
    const cloned = new WikiLinkNode(
      node.__target,
      node.__displayText,
      node.__entityType,
      node.__targetId,
      node.__targetTitle,
      node.__key
    );
    cloned.__color = node.__color;
    cloned.__linkStatus = node.__linkStatus;
    return cloned;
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

    // Stable concept UUID (resolved at runtime); enables UUID-based navigation
    // and link-status classification.
    if (this.__targetId) {
      element.setAttribute('data-entity-id', this.__targetId);
    }
    if (this.__linkStatus) {
      element.setAttribute('data-link-status', this.__linkStatus);
    }

    // Apply resolved color as inline styles
    if (this.__color) {
      this._applyColorStyles(element, this.__color);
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

    if (prevNode.__targetId !== this.__targetId) {
      if (this.__targetId) {
        dom.setAttribute('data-entity-id', this.__targetId);
      } else {
        dom.removeAttribute('data-entity-id');
      }
    }

    if (prevNode.__linkStatus !== this.__linkStatus) {
      if (this.__linkStatus) {
        dom.setAttribute('data-link-status', this.__linkStatus);
      } else {
        dom.removeAttribute('data-link-status');
      }
    }

    // Update inline color styles
    if (prevNode.__color !== this.__color) {
      if (this.__color) {
        this._applyColorStyles(dom, this.__color);
      } else {
        dom.style.removeProperty('color');
        dom.style.removeProperty('background-color');
        dom.style.removeProperty('text-decoration-color');
      }
    }
    
    return false;
  }

  /**
   * Apply entity color as inline styles on the DOM element.
   * Uses a darkened variant for text color (55% of original brightness),
   * light background (12% opacity), and subtle underline (35% opacity).
   */
  _applyColorStyles(element, hexColor) {
    const rgb = this._hexToRgb(hexColor);
    if (!rgb) return;

    // Darken the text color by mixing towards black (55% of original brightness)
    const darkerR = Math.round(rgb.r * 0.55);
    const darkerG = Math.round(rgb.g * 0.55);
    const darkerB = Math.round(rgb.b * 0.55);
    const darkerHex = `#${darkerR.toString(16).padStart(2, '0')}${darkerG.toString(16).padStart(2, '0')}${darkerB.toString(16).padStart(2, '0')}`;

    element.style.color = darkerHex;
    element.style.backgroundColor = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.12)`;
    element.style.textDecorationColor = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.35)`;
  }

  /**
   * Convert a hex color string to { r, g, b } object.
   */
  _hexToRgb(hex) {
    if (!hex || typeof hex !== 'string') return null;
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return null;
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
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

  // Mirrors LinkNode: lets the display text be edited/replaced in place without
  // Lexical extracting the child out of (and deleting) the inline link node.
  extractWithChild(child, selection) {
    if (!$isRangeSelection(selection)) {
      return false;
    }
    const anchorNode = selection.anchor.getNode();
    const focusNode = selection.focus.getNode();
    return (
      this.isParentOf(anchorNode) &&
      this.isParentOf(focusNode) &&
      selection.getTextContent().length > 0
    );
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

  getColor() {
    return this.__color;
  }

  getTargetId() {
    return this.__targetId;
  }

  getTargetTitle() {
    return this.__targetTitle;
  }

  getLinkStatus() {
    return this.__linkStatus;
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

  setColor(color) {
    const self = this.getWritable();
    self.__color = color;
    return self;
  }

  setTargetId(targetId) {
    const self = this.getWritable();
    self.__targetId = targetId;
    return self;
  }

  setTargetTitle(targetTitle) {
    const self = this.getWritable();
    self.__targetTitle = targetTitle;
    return self;
  }

  setLinkStatus(linkStatus) {
    const self = this.getWritable();
    self.__linkStatus = linkStatus;
    return self;
  }

  // Serialization for persistence.
  // version 2 adds targetId/targetTitle (hybrid UUID+title model, decision D-7).
  // __color/__linkStatus are runtime-resolved and intentionally NOT persisted.
  exportJSON() {
    return {
      ...super.exportJSON(),
      type: 'wiki-link',
      version: 2,
      target: this.__target,
      displayText: this.__displayText,
      entityType: this.__entityType,
      targetId: this.__targetId,
      targetTitle: this.__targetTitle,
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
    // Legacy (version 1) nodes have no targetId/targetTitle; they stay null and
    // are re-resolved from the title at runtime by WikiLinkColorPlugin.
    if (serializedNode.targetId) {
      node.setTargetId(serializedNode.targetId);
    }
    if (serializedNode.targetTitle) {
      node.setTargetTitle(serializedNode.targetTitle);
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
