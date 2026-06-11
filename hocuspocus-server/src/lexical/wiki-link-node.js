/**
 * Server-side copy of WikiLinkNode for headless Lexical serialization.
 *
 * This is a Node.js-compatible copy of:
 *   my-react-flow-app/src/nodes/WikiLinkNode.js
 *
 * The createDOM() / updateDOM() methods reference `document` but are never
 * called in headless mode, so this is safe for server use.
 */

import { ElementNode, $applyNodeReplacement, $createTextNode } from 'lexical';

export class WikiLinkNode extends ElementNode {
  /** The target page name / title (display fallback, self-heals on rename) */
  __target;

  /** Stable concept UUID this link points at (D-7 Option C). Optional. */
  __targetId;

  /** The display text (what user sees). If null, uses __target */
  __displayText;

  /** The entity type for color-coding (set by transform) */
  __entityType;

  constructor(target, displayText = null, entityType = null, key, targetId = null) {
    super(key);
    this.__target = target;
    this.__targetId = targetId ?? null;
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
      node.__key,
      node.__targetId,
    );
  }

  // NOTE: createDOM uses `document` which is unavailable in Node.js.
  // This is safe because headless mode never calls createDOM().
  createDOM() {
    const element = document.createElement('span');
    element.classList.add('wiki-link');
    element.setAttribute('data-wiki-target', this.__target);
    if (this.__targetId) {
      element.setAttribute('data-wiki-target-id', this.__targetId);
    }
    element.setAttribute('role', 'link');
    element.setAttribute('tabindex', '0');

    if (this.__entityType) {
      element.setAttribute('data-entity-type', this.__entityType);
    }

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

    if (prevNode.__entityType !== this.__entityType) {
      if (this.__entityType) {
        dom.setAttribute('data-entity-type', this.__entityType);
      } else {
        dom.removeAttribute('data-entity-type');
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
    const node = $createWikiLinkNode(
      serializedNode.target,
      serializedNode.displayText,
      serializedNode.targetId ?? null,
    );
    if (serializedNode.entityType) {
      node.setEntityType(serializedNode.entityType);
    }
    return node;
  }
}

export function $createWikiLinkNode(target, displayText = null, targetId = null) {
  const text = displayText || target;
  const node = $applyNodeReplacement(
    new WikiLinkNode(target, displayText, null, undefined, targetId),
  );
  const textNode = $createTextNode(text);
  node.append(textNode);
  return node;
}

export function $isWikiLinkNode(node) {
  return node instanceof WikiLinkNode;
}
