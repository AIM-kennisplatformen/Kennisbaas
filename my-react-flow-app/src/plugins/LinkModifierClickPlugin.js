import { useEffect, useRef } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $isLinkNode } from '@lexical/link';
import { $getNearestNodeFromDOMNode } from 'lexical';
import { $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { isMod } from '../utils/platform';
import { normalizeExternalUrl } from '../utils/urlUtils';

// Set on the editor root while the platform modifier is held, so links show a
// hand only when a click would follow them (index.css); otherwise an i-beam.
const MODIFIER_ATTRIBUTE = 'data-link-modifier';

function isFollowClick(event) {
  return event.button === 0 && isMod(event) && !event.altKey;
}

/**
 * The healthy wiki link or web link under `target`, or null. Unhealthy wiki
 * links stay with WikiLinkStatusPlugin, which handles any click on them.
 */
function followableLinkElement(target, rootElement) {
  const element = target instanceof Element ? target : target?.parentElement;
  const link = element?.closest('.wiki-link, a[href]');
  if (!link || !rootElement.contains(link)) return null;
  if (link.classList.contains('wiki-link') && link.hasAttribute('data-link-status')) return null;
  return link;
}

/**
 * Cmd-click (macOS) or Ctrl-click (elsewhere) follows a link in the wiki text:
 * a wiki link goes to its concept, a web link opens in a new tab. A plain click
 * only places the caret, as anywhere else in the text.
 */
export function LinkModifierClickPlugin({ onWikiLinkClick }) {
  const [editor] = useLexicalComposerContext();
  // Read at click time: re-registering on a new callback would drop the held
  // modifier state on the root.
  const onWikiLinkClickRef = useRef(onWikiLinkClick);
  useEffect(() => {
    onWikiLinkClickRef.current = onWikiLinkClick;
  }, [onWikiLinkClick]);

  useEffect(() => {
    let root = null;

    const setModifierHeld = (held) => {
      if (root && root.hasAttribute(MODIFIER_ATTRIBUTE) !== held) {
        root.toggleAttribute(MODIFIER_ATTRIBUTE, held);
      }
    };
    const trackModifier = (event) => setModifierHeld(isMod(event));
    const releaseModifier = () => setModifierHeld(false);

    // Keep the caret where it was: following a link is not an edit.
    const handleMouseDown = (event) => {
      if (isFollowClick(event) && followableLinkElement(event.target, root)) {
        event.preventDefault();
      }
    };

    const handleClick = (event) => {
      if (!isFollowClick(event)) return;
      const linkElement = followableLinkElement(event.target, root);
      if (!linkElement) return;
      event.preventDefault();

      let follow = null;
      editor.read(() => {
        const node = $getNearestNodeFromDOMNode(linkElement);
        if ($isWikiLinkNode(node)) {
          const link = { targetId: node.getTargetId(), target: node.getTarget() };
          follow = () => onWikiLinkClickRef.current?.(link);
        } else if ($isLinkNode(node)) {
          const href = normalizeExternalUrl(node.getURL());
          if (href) follow = () => window.open(href, '_blank', 'noopener,noreferrer');
        }
      });
      follow?.();
    };

    const removeRootListener = editor.registerRootListener((rootElement, prevRootElement) => {
      if (prevRootElement) {
        prevRootElement.removeEventListener('mousedown', handleMouseDown);
        prevRootElement.removeEventListener('click', handleClick);
        prevRootElement.removeEventListener('mousemove', trackModifier);
        prevRootElement.removeAttribute(MODIFIER_ATTRIBUTE);
      }
      root = rootElement;
      if (rootElement) {
        rootElement.addEventListener('mousedown', handleMouseDown);
        rootElement.addEventListener('click', handleClick);
        // The modifier may have gone down while another window had focus.
        rootElement.addEventListener('mousemove', trackModifier);
      }
    });
    window.addEventListener('keydown', trackModifier, true);
    window.addEventListener('keyup', trackModifier, true);
    window.addEventListener('blur', releaseModifier);

    return () => {
      removeRootListener();
      window.removeEventListener('keydown', trackModifier, true);
      window.removeEventListener('keyup', trackModifier, true);
      window.removeEventListener('blur', releaseModifier);
    };
  }, [editor]);

  return null;
}
