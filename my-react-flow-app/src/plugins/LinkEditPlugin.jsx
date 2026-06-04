import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { mergeRegister, $findMatchingParent } from '@lexical/utils';
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  KEY_DOWN_COMMAND,
  SELECTION_CHANGE_COMMAND,
} from 'lexical';
import { $isLinkNode, TOGGLE_LINK_COMMAND } from '@lexical/link';
import { $isWikiLinkNode } from '../nodes/WikiLinkNode';

const GAP = 8;

function serializeRect(rect) {
  return { top: rect.top, left: rect.left, bottom: rect.bottom, width: rect.width };
}

/** Accept http(s)://, mailto:, or a bare domain (auto-prefixed with https://). */
function normalizeUrl(input) {
  const value = (input || '').trim();
  if (!value) return null;
  if (/^(https?:\/\/|mailto:)/i.test(value)) return value;
  return `https://${value}`;
}

export function LinkEditPlugin({ onWikiLinkClick, onRecreateRelation }) {
  const [editor] = useLexicalComposerContext();
  const [linkInfo, setLinkInfo] = useState(null);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const [urlDraft, setUrlDraft] = useState('');
  const popoverRef = useRef(null);
  const urlInputRef = useRef(null);
  const focusUrlOnShowRef = useRef(false);

  const hide = useCallback(() => {
    setLinkInfo((prev) => (prev ? null : prev));
  }, []);

  const update = useCallback(() => {
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
        hide();
        return;
      }
      const linkNode = $resolveLinkAtSelection();
      if (!linkNode) {
        hide();
        return;
      }
      const dom = editor.getElementByKey(linkNode.getKey());
      if (!dom) {
        hide();
        return;
      }
      const isWiki = $isWikiLinkNode(linkNode);
      setLinkInfo({
        key: linkNode.getKey(),
        type: isWiki ? 'wiki' : 'external',
        target: isWiki ? linkNode.getTarget() : null,
        targetId: isWiki ? linkNode.getTargetId() : null,
        status: isWiki ? linkNode.getLinkStatus() : null,
        url: isWiki ? null : linkNode.getURL(),
        displayText: linkNode.getTextContent(),
        rect: serializeRect(dom.getBoundingClientRect()),
      });
    });
  }, [editor, hide]);

  useEffect(() => {
    return mergeRegister(
      editor.registerUpdateListener(() => update()),
      editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => {
          update();
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      // Ctrl/Cmd+K: wrap the selection in an external link, then open the
      // popover focused on the URL input so the user can type the address.
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          const mod = event.ctrlKey || event.metaKey;
          if (!mod || event.shiftKey || event.key.toLowerCase() !== 'k') {
            return false;
          }
          event.preventDefault();
          let hasRange = false;
          editor.getEditorState().read(() => {
            hasRange = $isRangeSelection($getSelection());
          });
          if (!hasRange) {
            return true;
          }
          focusUrlOnShowRef.current = true;
          editor.dispatchCommand(TOGGLE_LINK_COMMAND, 'https://');
          // The toggle leaves the wrapped text selected (non-collapsed); collapse
          // the caret into the new link so the (collapsed-only) popover appears.
          editor.update(() => {
            const sel = $getSelection();
            if ($isRangeSelection(sel) && !sel.isCollapsed()) {
              sel.anchor.set(sel.focus.key, sel.focus.offset, sel.focus.type);
            }
          });
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [editor, update]);

  useEffect(() => {
    if (!linkInfo) return undefined;
    const reposition = () => update();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [linkInfo, update]);

  // Keep the URL draft in sync with the focused external link.
  useEffect(() => {
    if (linkInfo?.type === 'external') {
      setUrlDraft(linkInfo.url === 'https://' ? '' : (linkInfo.url ?? ''));
    }
  }, [linkInfo?.key, linkInfo?.type, linkInfo?.url]);

  useLayoutEffect(() => {
    if (!linkInfo || !popoverRef.current) return;
    const el = popoverRef.current;
    const width = el.offsetWidth;
    const vw = window.innerWidth;
    const top = linkInfo.rect.bottom + GAP;
    let left = linkInfo.rect.left;
    left = Math.max(8, Math.min(left, vw - width - 8));
    setCoords({ top, left });
    if (focusUrlOnShowRef.current && urlInputRef.current) {
      urlInputRef.current.focus();
      urlInputRef.current.select();
      focusUrlOnShowRef.current = false;
    }
  }, [linkInfo]);

  const handleRecreate = useCallback(() => {
    if (!linkInfo) return;
    onRecreateRelation?.(linkInfo.targetId, linkInfo.target);
    hide();
  }, [linkInfo, onRecreateRelation, hide]);

  const handleOpen = useCallback(() => {
    if (!linkInfo) return;
    if (linkInfo.type === 'wiki') {
      onWikiLinkClick?.(linkInfo.target);
    } else if (linkInfo.url) {
      window.open(linkInfo.url, '_blank', 'noopener,noreferrer');
    }
  }, [linkInfo, onWikiLinkClick]);

  const handleUnlink = useCallback(() => {
    // Deterministically locate the link: selection first, then a tree walk by
    // target/url. Stale keys (Y.js re-creates nodes) and a moved caret (sync
    // re-renders) both make selection/key lookups unreliable on their own.
    editor.update(() => {
      const node = $resolveLink(linkInfo);
      if (node) {
        $unwrapNode(node);
      }
    });
    hide();
  }, [editor, linkInfo, hide]);

  const commitUrl = useCallback(() => {
    const normalized = normalizeUrl(urlDraft);
    editor.update(() => {
      const node = $resolveLink(linkInfo);
      if (node && $isLinkNode(node)) {
        if (normalized) {
          node.setURL(normalized);
        } else {
          $unwrapNode(node);
        }
      }
    });
    hide();
  }, [editor, linkInfo, urlDraft, hide]);

  if (!linkInfo) {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      data-testid="link-edit-popover"
      data-link-type={linkInfo.type}
      className="link-edit-popover"
      style={{ position: 'fixed', top: coords.top, left: coords.left }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {linkInfo.type === 'wiki' ? (
        <span className="link-edit-target" data-testid="link-edit-target">{linkInfo.target}</span>
      ) : (
        <input
          ref={urlInputRef}
          type="text"
          data-testid="link-edit-url-input"
          className="link-edit-url-input"
          placeholder="Paste or type a URL"
          value={urlDraft}
          onMouseDown={(event) => event.stopPropagation()}
          onChange={(event) => setUrlDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitUrl();
            }
          }}
        />
      )}
      {linkInfo.type === 'wiki' && linkInfo.status === 'orphaned' && onRecreateRelation && (
        <button
          type="button"
          data-testid="link-edit-recreate"
          className="link-edit-action"
          onMouseDown={(event) => {
            event.preventDefault();
            handleRecreate();
          }}
        >
          Recreate relation
        </button>
      )}
      <button
        type="button"
        data-testid="link-edit-open"
        className="link-edit-action"
        onMouseDown={(event) => {
          event.preventDefault();
          handleOpen();
        }}
      >
        Open
      </button>
      <button
        type="button"
        data-testid="link-edit-unlink"
        className="link-edit-action"
        onMouseDown={(event) => {
          // Act on mousedown (selection still inside the link) — onClick fires
          // after the editor may have blurred.
          event.preventDefault();
          handleUnlink();
        }}
      >
        Unlink
      </button>
    </div>,
    document.body,
  );
}

// Find the wiki/external link node containing the current selection's anchor.
// Must run inside editor.read()/update().
function $resolveLinkAtSelection() {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return null;
  }
  const anchorNode = selection.anchor.getNode();
  return (
    $findMatchingParent(anchorNode, (node) => $isWikiLinkNode(node) || $isLinkNode(node)) ||
    ($isWikiLinkNode(anchorNode) || $isLinkNode(anchorNode) ? anchorNode : null)
  );
}

// First WikiLinkNode/LinkNode in the document matching a predicate.
function $findLinkNode(predicate) {
  let found = null;
  const walk = (node) => {
    if (found) return;
    if ((($isWikiLinkNode(node) || $isLinkNode(node))) && predicate(node)) {
      found = node;
      return;
    }
    if (typeof node.getChildren === 'function') {
      node.getChildren().forEach(walk);
    }
  };
  $getRoot().getChildren().forEach(walk);
  return found;
}

// Resolve a link node: prefer the live selection, else match the popover's
// captured target (wiki) or URL (external) by walking the tree.
function $resolveLink(linkInfo) {
  const fromSelection = $resolveLinkAtSelection();
  if (fromSelection) {
    return fromSelection;
  }
  if (!linkInfo) {
    return null;
  }
  if (linkInfo.type === 'wiki') {
    return $findLinkNode((node) => $isWikiLinkNode(node) && node.getTarget() === linkInfo.target);
  }
  return $findLinkNode((node) => $isLinkNode(node) && node.getURL() === linkInfo.url);
}

// Unwrap an inline element (LinkNode): move its children out before it, then
// remove the now-empty wrapper. Must run inside editor.update().
function $unwrapNode(node) {
  const children = node.getChildren ? node.getChildren() : [];
  for (const child of children) {
    node.insertBefore(child);
  }
  node.remove();
}
