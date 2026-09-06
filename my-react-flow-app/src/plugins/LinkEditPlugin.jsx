import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $isLinkNode } from '@lexical/link';
import {
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $setSelection,
} from 'lexical';
import { $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getWikiLinkChipStyle } from '../utils/colorUtils';
import { normalizeExternalUrl } from '../utils/urlUtils';
import { OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND } from './WikiLinkAutocompletePlugin';

const POPOVER_GAP_PX = 8;
const POPOVER_EDGE_MARGIN_PX = 8;
const POPOVER_MIN_WIDTH_PX = 220;

/**
 * Find the nearest LinkNode / WikiLinkNode ancestor (or self) for a node.
 */
function getNearestLinkNode(node) {
  let current = node;

  while (current !== null) {
    if ($isLinkNode(current) || $isWikiLinkNode(current)) {
      return current;
    }
    current = current.getParent();
  }

  return null;
}

function getLinkDomElement(linkKey, editor) {
  const element = editor.getElementByKey(linkKey);
  return element instanceof HTMLElement ? element : null;
}

function isWikiLinkElementEditable(element) {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  const status = element.getAttribute('data-link-status');
  return !status || status === 'healthy';
}

function serializeRect(rect) {
  return {
    top: rect.top,
    left: rect.left,
    bottom: rect.bottom,
    right: rect.right,
    width: rect.width,
    height: rect.height,
  };
}

function computePopoverPosition(anchorRect, popoverElement) {
  const popoverRect = popoverElement?.getBoundingClientRect();
  const width = popoverRect?.width || POPOVER_MIN_WIDTH_PX;
  const height = popoverRect?.height || 44;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  const minLeft = POPOVER_EDGE_MARGIN_PX;
  const maxLeft = Math.max(minLeft, viewportWidth - width - POPOVER_EDGE_MARGIN_PX);
  const left = Math.min(Math.max(anchorRect.left, minLeft), maxLeft);

  const belowTop = anchorRect.bottom + POPOVER_GAP_PX;
  const flipsAbove = belowTop + height > viewportHeight - POPOVER_EDGE_MARGIN_PX;
  const top = flipsAbove
    ? Math.max(POPOVER_EDGE_MARGIN_PX, anchorRect.top - POPOVER_GAP_PX - height)
    : belowTop;

  return { top, left };
}

/**
 * LinkEditPlugin (Phase 5, D-6 Option B).
 *
 * Shows a small popover whenever the caret (collapsed selection) rests inside a
 * LinkNode (external) or WikiLinkNode (internal). The popover is independent of
 * the floating toolbar and is suppressed while a (non-collapsed) selection
 * spans a link — in that case the floating toolbar handles formatting.
 *
 * External link popover: editable URL field, Open (new tab), Unlink.
 * Internal link popover: target chip (type color), Open (→ CCN), Change target
 * (re-opens the autocomplete), Unlink.
 */
export function LinkEditPlugin({ entities = [], onWikiLinkClick }) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();
  const [linkState, setLinkState] = useState(null);
  const [urlDraft, setUrlDraft] = useState('');
  const popoverRef = useRef(null);
  const frameRef = useRef(null);

  const entityByTarget = useMemo(() => {
    const list = Array.isArray(entities) ? entities : [];
    return {
      byId: new Map(list.map((entity) => [String(entity.concept_uuid), entity])),
      byLabel: new Map(
        list
          .filter((entity) => typeof entity.label === 'string')
          .map((entity) => [entity.label.toLowerCase(), entity]),
      ),
    };
  }, [entities]);

  const hidePopover = useCallback(() => {
    setLinkState(null);
  }, []);

  const clearWikiLinkSelection = useCallback((linkKey) => {
    editor.update(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        return;
      }
      const selectedLink = getNearestLinkNode(selection.anchor.getNode());
      if ($isWikiLinkNode(selectedLink) && selectedLink.getKey() === linkKey) {
        $setSelection(null);
      }
    });
  }, [editor]);

  const updatePopover = useCallback(() => {
    frameRef.current = null;

    let nextState = null;
    let nonEditableWikiLinkKey = null;

    editor.getEditorState().read(() => {
      const selection = $getSelection();

      // Only when the caret is collapsed inside a link (D-6): a non-collapsed
      // selection is handled by the floating toolbar instead.
      if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
        return;
      }

      const anchorNode = selection.anchor.getNode();
      const linkNode = getNearestLinkNode(anchorNode);

      if (!linkNode) {
        return;
      }

      if ($isWikiLinkNode(linkNode)) {
        // Filtered links are inert; broken/orphaned links use the repair menu.
        // None of those statuses should expose the healthy-link edit popover.
        if (typeof linkNode.getLinkStatus === 'function' && linkNode.getLinkStatus() !== 'healthy') {
          nonEditableWikiLinkKey = linkNode.getKey();
          return;
        }
        nextState = {
          kind: 'internal',
          key: linkNode.getKey(),
          target: linkNode.getTarget(),
          targetId: linkNode.getTargetId(),
        };
      } else if ($isLinkNode(linkNode)) {
        nextState = {
          kind: 'external',
          key: linkNode.getKey(),
          url: linkNode.getURL(),
        };
      }
    });

    if (nonEditableWikiLinkKey) {
      clearWikiLinkSelection(nonEditableWikiLinkKey);
    }

    if (!nextState) {
      hidePopover();
      return;
    }

    const linkElement = getLinkDomElement(nextState.key, editor);

    if (!linkElement) {
      hidePopover();
      return;
    }

    // The DOM attribute is written by the authoritative status transform. It
    // also covers selectionchange/click ordering where the Lexical read above
    // can briefly observe the prior runtime status.
    if (nextState.kind === 'internal' && !isWikiLinkElementEditable(linkElement)) {
      clearWikiLinkSelection(nextState.key);
      hidePopover();
      return;
    }

    nextState.rect = serializeRect(linkElement.getBoundingClientRect());

    setLinkState((previous) => {
      // Seed the editable URL draft when entering an external link.
      if (nextState.kind === 'external' && (!previous || previous.key !== nextState.key)) {
        setUrlDraft(nextState.url ?? '');
      }
      return nextState;
    });
  }, [clearWikiLinkSelection, editor, hidePopover]);

  const scheduleUpdate = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
    }
    frameRef.current = window.requestAnimationFrame(updatePopover);
  }, [updatePopover]);

  useEffect(() => {
    const removeUpdateListener = editor.registerUpdateListener(() => {
      scheduleUpdate();
    });

    document.addEventListener('selectionchange', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('scroll', scheduleUpdate, true);

    return () => {
      removeUpdateListener();
      document.removeEventListener('selectionchange', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate, true);
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }
    };
  }, [editor, scheduleUpdate]);

  // A popover opened while healthy must close when a live graph/projection
  // update makes its wiki link filtered, orphaned or broken.
  useEffect(() => {
    if (!linkState || linkState.kind !== 'internal') {
      return undefined;
    }

    const linkElement = getLinkDomElement(linkState.key, editor);
    if (!isWikiLinkElementEditable(linkElement)) {
      clearWikiLinkSelection(linkState.key);
      hidePopover();
      return undefined;
    }

    const observer = new MutationObserver(() => {
      if (!isWikiLinkElementEditable(linkElement)) {
        clearWikiLinkSelection(linkState.key);
        hidePopover();
      }
    });
    observer.observe(linkElement, {
      attributes: true,
      attributeFilter: ['data-link-status'],
    });
    return () => observer.disconnect();
  }, [clearWikiLinkSelection, editor, hidePopover, linkState]);

  // Dismiss on outside click (but keep open when interacting with the popover
  // or the editor itself).
  useEffect(() => {
    if (!linkState) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      const target = event.target instanceof Node ? event.target : null;
      const rootElement = editor.getRootElement();
      if (
        target
        && (popoverRef.current?.contains(target) || rootElement?.contains(target))
      ) {
        return;
      }
      hidePopover();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [editor, hidePopover, linkState]);

  const removeLink = useCallback(() => {
    if (!editor.isEditable()) return;
    if (!linkState) {
      return;
    }

    if (
      linkState.kind === 'internal'
      && !isWikiLinkElementEditable(getLinkDomElement(linkState.key, editor))
    ) {
      hidePopover();
      return;
    }

    editor.update(() => {
      const node = $getNodeByKey(linkState.key);

      if (!node) {
        return;
      }

      if ($isLinkNode(node)) {
        // Unwrap the LinkNode: move its children out, then remove the wrapper.
        const children = node.getChildren();
        children.forEach((child) => {
          node.insertBefore(child);
        });
        node.remove();
      } else if ($isWikiLinkNode(node)) {
        // Replace the wiki link with a plain text node of its display text.
        const plainText = node.getTextContent() || node.getTarget() || '';
        const textNode = $createTextNode(plainText);
        node.insertBefore(textNode);
        node.remove();
        textNode.select(plainText.length, plainText.length);
      }
    });

    hidePopover();
    window.requestAnimationFrame(() => editor.focus());
  }, [editor, hidePopover, linkState]);

  const openLink = useCallback(() => {
    if (!linkState) {
      return;
    }

    if (
      linkState.kind === 'internal'
      && !isWikiLinkElementEditable(getLinkDomElement(linkState.key, editor))
    ) {
      hidePopover();
      return;
    }

    if (linkState.kind === 'external') {
      const href = normalizeExternalUrl(linkState.url) ?? linkState.url;
      if (href) {
        window.open(href, '_blank', 'noopener,noreferrer');
      }
    } else {
      onWikiLinkClick?.({ targetId: linkState.targetId, target: linkState.target });
    }

    hidePopover();
  }, [editor, hidePopover, linkState, onWikiLinkClick]);

  const applyUrlDraft = useCallback(() => {
    if (!editor.isEditable()) return;
    if (!linkState || linkState.kind !== 'external') {
      return;
    }

    const href = normalizeExternalUrl(urlDraft);
    if (!href) {
      return;
    }

    editor.update(() => {
      const node = $getNodeByKey(linkState.key);
      if (node && $isLinkNode(node)) {
        node.setURL(href);
      }
    });
  }, [editor, linkState, urlDraft]);

  const changeTarget = useCallback(() => {
    if (!editor.isEditable()) return;
    if (
      linkState?.kind === 'internal'
      && !isWikiLinkElementEditable(getLinkDomElement(linkState.key, editor))
    ) {
      hidePopover();
      return;
    }
    // Re-open the autocomplete so the user can pick a different concept. The
    // existing wiki link stays until a new one is inserted at the caret.
    hidePopover();
    window.requestAnimationFrame(() => {
      editor.focus();
      editor.dispatchCommand(OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND, {});
    });
  }, [editor, hidePopover, linkState]);

  if (!linkState) {
    return null;
  }
  if (
    linkState.kind === 'internal'
    && !isWikiLinkElementEditable(getLinkDomElement(linkState.key, editor))
  ) {
    return null;
  }

  const position = computePopoverPosition(linkState.rect, popoverRef.current);

  let chipStyle = { color: '#374151', backgroundColor: 'rgba(107, 114, 128, 0.12)' };
  if (linkState.kind === 'internal') {
    const entity = (linkState.targetId && entityByTarget.byId.get(String(linkState.targetId)))
      || (linkState.target && entityByTarget.byLabel.get(String(linkState.target).toLowerCase()));
    if (entity) {
      chipStyle = getWikiLinkChipStyle(entity.type_name, schema);
    }
  }

  return createPortal(
    <div
      ref={popoverRef}
      className="wiki-link-edit-popover"
      data-testid="wiki-link-edit-popover"
      data-link-kind={linkState.kind}
      style={{ position: 'fixed', top: position.top, left: position.left }}
      role="dialog"
      aria-label={linkState.kind === 'external' ? 'Edit link' : 'Edit wiki link'}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
        }
      }}
    >
      {linkState.kind === 'external' ? (
        <>
          <input
            className="wiki-link-edit-url-input"
            data-testid="wiki-link-edit-url-input"
            type="text"
            value={urlDraft}
            aria-label="Link URL"
            placeholder="Paste or type a URL"
            onChange={(event) => setUrlDraft(event.target.value)}
            onBlur={applyUrlDraft}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyUrlDraft();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                hidePopover();
              }
            }}
          />
          <div className="wiki-link-edit-actions">
            <button
              type="button"
              className="wiki-link-edit-action"
              data-testid="wiki-link-edit-open"
              onClick={openLink}
            >
              Open
            </button>
            <button
              type="button"
              className="wiki-link-edit-action wiki-link-edit-action-danger"
              data-testid="wiki-link-edit-unlink"
              onClick={removeLink}
            >
              Unlink
            </button>
          </div>
        </>
      ) : (
        <>
          {/* Internal link: a single "Go to <chip>" button (replacing the old
              chip + Open pair) for consistency with the hover popup. */}
          <button
            type="button"
            className="wiki-link-goto"
            data-testid="wiki-link-edit-open"
            onClick={openLink}
          >
            <span className="wiki-link-goto-label">Go to</span>
            <span
              className="wiki-chip"
              data-testid="wiki-link-edit-target-chip"
              style={chipStyle}
            >
              {linkState.target}
            </span>
          </button>
          <div className="wiki-link-edit-actions">
            <button
              type="button"
              className="wiki-link-edit-action"
              data-testid="wiki-link-edit-change-target"
              onClick={changeTarget}
            >
              Change target
            </button>
            <button
              type="button"
              className="wiki-link-edit-action wiki-link-edit-action-danger"
              data-testid="wiki-link-edit-unlink"
              onClick={removeLink}
            >
              Unlink
            </button>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
