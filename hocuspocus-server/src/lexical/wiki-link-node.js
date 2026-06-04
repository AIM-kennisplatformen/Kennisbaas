/**
 * Server-side copy of WikiLinkNode for headless Lexical serialization.
 *
 * This is a Node.js-compatible copy of:
 *   my-react-flow-app/src/nodes/WikiLinkNode.js
 *
 * The createDOM() / updateDOM() methods reference `document` but are never
 * called in headless mode, so this is safe for server use.
 */

import { ElementNode, $applyNodeReplacement, $createTextNode, $isRangeSelection } from 'lexical';

export class WikiLinkNode extends ElementNode {
  /** The target page name (what to navigate to) */
  __target;

  /** The display text (what user sees). If null, uses __target */
  __displayText;

  /** The entity type for color-coding (set by transform) */
  __entityType;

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
      node.__key,
    );
    cloned.__linkStatus = node.__linkStatus;
    return cloned;
  }

  // NOTE: createDOM uses `document` which is unavailable in Node.js.
  // This is safe because headless mode never calls createDOM().
  createDOM() {
    const element = document.createElement('span');
    element.classList.add('wiki-link');
    element.setAttribute('data-wiki-target', this.__target);
    element.setAttribute('role', 'link');
    element.setAttribute('tabindex', '0');

    if (this.__entityType) {
      element.setAttribute('data-entity-type', this.__entityType);
    }
    if (this.__targetId) {
      element.setAttribute('data-entity-id', this.__targetId);
    }
    if (this.__linkStatus) {
      element.setAttribute('data-link-status', this.__linkStatus);
    }

    return element;
  }

  updateDOM(prevNode, dom) {
    if (prevNode.__target !== this.__target) {
      dom.setAttribute('data-wiki-target', this.__target);
    }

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

    return false;
  }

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

  getTarget() {
    return this.__target;
  }

  getDisplayText() {
    return this.__displayText;
  }

  getEntityType() {
    return this.__entityType;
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

  // version 2 adds targetId/targetTitle (hybrid UUID+title model, decision D-7).
  // Must match the client WikiLinkNode.exportJSON schema exactly.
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
      serializedNode.displayText,
    );
    if (serializedNode.entityType) {
      node.setEntityType(serializedNode.entityType);
    }
    if (serializedNode.targetId) {
      node.setTargetId(serializedNode.targetId);
    }
    if (serializedNode.targetTitle) {
      node.setTargetTitle(serializedNode.targetTitle);
    }
    return node;
  }
}

export function $createWikiLinkNode(target, displayText = null) {
  const text = displayText || target;
  const node = $applyNodeReplacement(
    new WikiLinkNode(target, displayText, null),
  );
  const textNode = $createTextNode(text);
  node.append(textNode);
  return node;
}

export function $isWikiLinkNode(node) {
  return node instanceof WikiLinkNode;
}
