import { ElementNode, $applyNodeReplacement, TextNode, $createTextNode } from 'lexical';

const FILTERED_LINK_TITLE = "This concept is outside your team's domains";

export class WikiLinkNode extends ElementNode {
  /** The target page name / title (display fallback, self-heals on rename) */
  __target;

  /**
   * The stable concept UUID this link points at (D-7 Option C).
   * Optional: legacy links and freshly-typed links without a resolved entity
   * have `null` here and fall back to title-based resolution.
   */
  __targetId;

  /** The display text (what user sees). If null, renders the current title */
  __displayText;
  
  /** The entity type for color-coding (set by transform) */
  __entityType;

  /** The resolved hex color for this entity type (set by transform) */
  __color;

  /**
   * Runtime-only link health: 'healthy' | 'filtered' | 'orphaned' | 'broken'.
   * Set by WikiLinkStatusPlugin and reflected as a `data-link-status` DOM
   * attribute for styling / interaction routing. NOT serialized because it is
   * derived from the live graph and active UI projection.
   */
  __linkStatus;

  constructor(target, displayText = null, entityType = null, key, targetId = null) {
    super(key);
    this.__target = target;
    this.__targetId = targetId ?? null;
    this.__displayText = displayText;
    this.__entityType = entityType;
    this.__color = null;
    this.__linkStatus = 'healthy';
  }

  static getType() {
    return 'wiki-link';
  }

  static clone(node) {
    const cloned = new WikiLinkNode(
      node.__target,
      node.__displayText,
      node.__entityType,
      node.__key,
      node.__targetId
    );
    cloned.__color = node.__color;
    cloned.__linkStatus = node.__linkStatus;
    return cloned;
  }

  createDOM() {
    const element = document.createElement('span');
    element.classList.add('wiki-link');
    element.setAttribute('data-wiki-target', this.__target);
    if (this.__targetId) {
      element.setAttribute('data-wiki-target-id', this.__targetId);
    }
    element.setAttribute('role', 'link');
    element.setAttribute('tabindex', '0');
    
    // Set entity type as data attribute for CSS styling
    if (this.__entityType) {
      element.setAttribute('data-entity-type', this.__entityType);
    }

    // Apply resolved color as inline styles
    if (this.__color) {
      this._applyColorStyles(element, this.__color);
    }

    // Reflect runtime health so styling, accessibility and interaction routing
    // share the exact status classified by WikiLinkStatusPlugin.
    this._applyLinkStatusAttributes(element);

    return element;
  }

  updateDOM(prevNode, dom) {
    if (prevNode.__target !== this.__target) {
      dom.setAttribute('data-wiki-target', this.__target);
    }

    if (prevNode.__targetId !== this.__targetId) {
      if (this.__targetId) {
        dom.setAttribute('data-wiki-target-id', this.__targetId);
      } else {
        dom.removeAttribute('data-wiki-target-id');
      }
    }
    
    // Update entity type data attribute
    if (prevNode.__entityType !== this.__entityType) {
      if (this.__entityType) {
        dom.setAttribute('data-entity-type', this.__entityType);
      } else {
        dom.removeAttribute('data-entity-type');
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

    // Update link-health, including filtered-link accessibility semantics.
    if (prevNode.__linkStatus !== this.__linkStatus) {
      this._applyLinkStatusAttributes(dom);
    }

    return false;
  }

  _applyLinkStatusAttributes(element) {
    if (this.__linkStatus && this.__linkStatus !== 'healthy') {
      element.setAttribute('data-link-status', this.__linkStatus);
    } else {
      element.removeAttribute('data-link-status');
    }

    if (this.__linkStatus === 'filtered') {
      element.setAttribute('aria-disabled', 'true');
      element.setAttribute('title', FILTERED_LINK_TITLE);
    } else {
      element.removeAttribute('aria-disabled');
      element.removeAttribute('title');
    }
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

  // Getters
  getTarget() {
    return this.__target;
  }

  getTargetId() {
    return this.__targetId;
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

  getLinkStatus() {
    return this.__linkStatus;
  }

  // Setters (return new node following Lexical immutability)
  setTarget(target) {
    const self = this.getWritable();
    self.__target = target;
    return self;
  }

  setTargetId(targetId) {
    const self = this.getWritable();
    self.__targetId = targetId ?? null;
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

  setLinkStatus(linkStatus) {
    const self = this.getWritable();
    self.__linkStatus = linkStatus ?? 'healthy';
    return self;
  }

  // Serialization for persistence
  exportJSON() {
    return {
      ...super.exportJSON(),
      type: 'wiki-link',
      version: 1,
      target: this.__target,
      targetId: this.__targetId,
      displayText: this.__displayText,
      entityType: this.__entityType,
    };
  }

  static importJSON(serializedNode) {
    // Lexical appends the serialized children itself. Creating the node with
    // $createWikiLinkNode would add a second text child and double the link text.
    const node = $applyNodeReplacement(new WikiLinkNode(
      serializedNode.target,
      serializedNode.displayText ?? null,
      null,
      undefined,
      serializedNode.targetId ?? null,
    ));
    if (serializedNode.entityType) {
      node.setEntityType(serializedNode.entityType);
    }
    return node;
  }
}

// Helper factory function
export function $createWikiLinkNode(target, displayText = null, targetId = null) {
  const text = displayText || target;
  const node = $applyNodeReplacement(
    new WikiLinkNode(target, displayText, null, undefined, targetId)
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
