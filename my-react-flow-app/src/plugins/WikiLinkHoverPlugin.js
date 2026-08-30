import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';

const HIDE_DELAY_MS = 200;
const POPUP_HORIZONTAL_PADDING = 12;
const POPUP_MAX_WIDTH = 260;

function getElementFromTarget(target) {
  if (target instanceof Element) {
    return target;
  }

  return target?.parentElement ?? null;
}

function getWikiLinkElement(target) {
  const element = getElementFromTarget(target);
  return element?.closest?.('.wiki-link') ?? null;
}

function isWikiLinkNavigable(element) {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  const status = element.getAttribute('data-link-status');
  return !status || status === 'healthy';
}

function getSerializedRect(element) {
  const rect = element.getBoundingClientRect();

  return {
    top: rect.top,
    left: rect.left,
    bottom: rect.bottom,
    right: rect.right,
    width: rect.width,
    height: rect.height,
  };
}

export function WikiLinkHoverPlugin({ onWikiLinkClick, suppressHover = false }) {
  const [editor] = useLexicalComposerContext();
  const [hoveredLink, setHoveredLink] = useState(null);
  const popupRef = useRef(null);
  const anchorElementRef = useRef(null);
  const hideTimeoutRef = useRef(null);

  const clearHideTimeout = useCallback(() => {
    if (hideTimeoutRef.current !== null) {
      window.clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  }, []);

  const hidePopup = useCallback(() => {
    clearHideTimeout();
    anchorElementRef.current = null;
    setHoveredLink(null);
  }, [clearHideTimeout]);

  const scheduleHide = useCallback(() => {
    clearHideTimeout();
    hideTimeoutRef.current = window.setTimeout(() => {
      anchorElementRef.current = null;
      setHoveredLink(null);
      hideTimeoutRef.current = null;
    }, HIDE_DELAY_MS);
  }, [clearHideTimeout]);

  const showPopup = useCallback((wikiLinkElement) => {
    if (suppressHover) {
      hidePopup();
      return;
    }

    if (!isWikiLinkNavigable(wikiLinkElement)) {
      hidePopup();
      return;
    }

    const target = wikiLinkElement.getAttribute('data-wiki-target') || wikiLinkElement.textContent?.trim() || '';
    if (!target) {
      return;
    }

    const targetId = wikiLinkElement.getAttribute('data-wiki-target-id') || null;

    // Reuse the link's own computed colours so the popover chip looks exactly
    // like the inline link it points at.
    const computed = window.getComputedStyle(wikiLinkElement);
    const chipStyle = {
      color: computed.color || undefined,
      backgroundColor: computed.backgroundColor || undefined,
    };

    clearHideTimeout();
    anchorElementRef.current = wikiLinkElement;
    setHoveredLink({
      target,
      targetId,
      chipStyle,
      rect: getSerializedRect(wikiLinkElement),
    });
  }, [clearHideTimeout, hidePopup, suppressHover]);

  const updatePopupPosition = useCallback(() => {
    const anchorElement = anchorElementRef.current;

    if (!anchorElement || !document.body.contains(anchorElement)) {
      hidePopup();
      return;
    }

    setHoveredLink((currentHoveredLink) => {
      if (!currentHoveredLink) {
        return currentHoveredLink;
      }

      return {
        ...currentHoveredLink,
        rect: getSerializedRect(anchorElement),
      };
    });
  }, [hidePopup]);

  useEffect(() => {
    if (!onWikiLinkClick) {
      return undefined;
    }

    const handleMouseOver = (event) => {
      if (suppressHover) {
        hidePopup();
        return;
      }

      const wikiLinkElement = getWikiLinkElement(event.target);

      if (!wikiLinkElement) {
        return;
      }

      // Non-healthy links never expose the navigation hover popup.
      if (!isWikiLinkNavigable(wikiLinkElement)) {
        hidePopup();
        return;
      }

      showPopup(wikiLinkElement);
    };

    const handleMouseOut = (event) => {
      const wikiLinkElement = getWikiLinkElement(event.target);

      if (!wikiLinkElement) {
        return;
      }

      const nextElement = getElementFromTarget(event.relatedTarget);
      if (
        nextElement &&
        (wikiLinkElement.contains(nextElement) || popupRef.current?.contains(nextElement))
      ) {
        return;
      }

      scheduleHide();
    };

    const removeRootListener = editor.registerRootListener((rootElement, prevRootElement) => {
      if (prevRootElement) {
        prevRootElement.removeEventListener('mouseover', handleMouseOver);
        prevRootElement.removeEventListener('mouseout', handleMouseOut);
      }

      if (rootElement) {
        rootElement.addEventListener('mouseover', handleMouseOver);
        rootElement.addEventListener('mouseout', handleMouseOut);
      }
    });

    return () => {
      removeRootListener();
      clearHideTimeout();
    };
  }, [clearHideTimeout, editor, hidePopup, onWikiLinkClick, scheduleHide, showPopup, suppressHover]);

  useEffect(() => {
    if (suppressHover) {
      hidePopup();
    }
  }, [hidePopup, suppressHover]);

  // The status plugin updates the hovered link's DOM attribute when graph or
  // subset projection changes. Close an already-open healthy action as soon as
  // that authoritative status becomes non-navigable.
  useEffect(() => {
    if (!hoveredLink) {
      return undefined;
    }

    const anchorElement = anchorElementRef.current;
    if (!isWikiLinkNavigable(anchorElement)) {
      hidePopup();
      return undefined;
    }

    const observer = new MutationObserver(() => {
      if (!isWikiLinkNavigable(anchorElement)) {
        hidePopup();
      }
    });
    observer.observe(anchorElement, {
      attributes: true,
      attributeFilter: ['data-link-status'],
    });
    return () => observer.disconnect();
  }, [hidePopup, hoveredLink]);

  useEffect(() => {
    if (!hoveredLink) {
      return undefined;
    }

    window.addEventListener('resize', updatePopupPosition);
    window.addEventListener('scroll', updatePopupPosition, true);

    return () => {
      window.removeEventListener('resize', updatePopupPosition);
      window.removeEventListener('scroll', updatePopupPosition, true);
    };
  }, [hoveredLink, updatePopupPosition]);

  if (!hoveredLink) {
    return null;
  }

  const viewportWidth = typeof window === 'undefined' ? hoveredLink.rect.left + POPUP_MAX_WIDTH : window.innerWidth;
  const popupLeft = Math.max(
    POPUP_HORIZONTAL_PADDING,
    Math.min(hoveredLink.rect.left, viewportWidth - POPUP_MAX_WIDTH - POPUP_HORIZONTAL_PADDING)
  );

  return createPortal(
    createElement(
      'div',
      {
        ref: popupRef,
        className: 'wiki-link-hover-popup',
        style: {
          position: 'fixed',
          top: hoveredLink.rect.bottom + 8,
          left: popupLeft,
        },
        onMouseEnter: clearHideTimeout,
        onMouseLeave: (event) => {
          const nextElement = getElementFromTarget(event.relatedTarget);
          if (nextElement && anchorElementRef.current?.contains(nextElement)) {
            return;
          }

          scheduleHide();
        },
      },
      createElement(
        'button',
        {
          type: 'button',
          // Keep `wiki-link-hover-open` for backward-compatible selectors; the
          // single "Go to <chip>" button replaces the old name + Open pair.
          className: 'wiki-link-goto wiki-link-hover-open',
          onClick: () => {
            if (!isWikiLinkNavigable(anchorElementRef.current)) {
              hidePopup();
              return;
            }
            onWikiLinkClick?.({ targetId: hoveredLink.targetId, target: hoveredLink.target });
            hidePopup();
          },
        },
        createElement('span', { className: 'wiki-link-goto-label' }, 'Go to'),
        createElement(
          'span',
          { className: 'wiki-chip', style: hoveredLink.chipStyle || undefined },
          hoveredLink.target
        )
      )
    ),
    document.body
  );
}
