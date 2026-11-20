import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $toggleLink } from '@lexical/link';
import { Globe, Workflow } from 'lucide-react';
import {
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_BEFORE_NORMAL,
  HISTORY_MERGE_TAG,
  KEY_DOWN_COMMAND,
  createCommand,
} from 'lexical';
import { $createWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getWikiLinkChipStyle } from '../utils/colorUtils';
import { fuzzyFilter, fuzzyMatchIndices } from '../utils/fuzzyMatch';
import { isMod } from '../utils/platform';
import { normalizeExternalUrl } from '../utils/urlUtils';

/**
 * Lexical command to open the wiki-link autocomplete from outside the plugin
 * (e.g. the floating toolbar `[[` / 🔗 buttons or the Ctrl/⌘+Shift+K shortcut).
 *
 * Payload: `{ initialQuery?: string, startInUrlMode?: boolean,
 *            seedFromSelection?: boolean }`. `seedFromSelection` defaults to
 * true; pass false to open with an empty search field even when text is
 * selected (the selection still becomes the inserted link's display text).
 */
export const OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND = createCommand('OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND');

const UNRESOLVED_LABEL = '????';
const MENU_GAP_PX = 6;
const MENU_EDGE_MARGIN_PX = 8;
const MENU_WIDTH_PX = 280;
// Estimated full menu height used only to decide above/below placement once at
// open time. The list itself is scrollable (CSS max-height), so all matches are
// reachable regardless of how many there are (observation B).
const MENU_ESTIMATED_HEIGHT_PX = 320;

function isExcludedEntity(entity) {
  const label = typeof entity?.label === 'string' ? entity.label.trim() : '';
  return label.length === 0 || label === UNRESOLVED_LABEL;
}

/**
 * Render a label with the characters that fuzzily matched `query` wrapped in
 * <strong> (observation D).
 */
function HighlightedLabel({ text, query }) {
  const matchedIndices = fuzzyMatchIndices(text, query);

  if (matchedIndices.length === 0) {
    return text;
  }

  const matchedSet = new Set(matchedIndices);
  const segments = [];
  let buffer = '';
  let bufferMatched = matchedSet.has(0);

  const flush = (matched, keyIndex) => {
    if (buffer.length === 0) {
      return;
    }
    segments.push(
      matched
        ? <strong key={keyIndex}>{buffer}</strong>
        : <span key={keyIndex}>{buffer}</span>,
    );
    buffer = '';
  };

  for (let index = 0; index < text.length; index += 1) {
    const isMatched = matchedSet.has(index);
    if (isMatched !== bufferMatched) {
      flush(bufferMatched, index);
      bufferMatched = isMatched;
    }
    buffer += text[index];
  }
  flush(bufferMatched, text.length);

  return segments;
}

/**
 * Get the caret rectangle (collapsed selection) or the selection rectangle so
 * the menu can be anchored beneath the cursor / selection.
 */
function getAnchorRect() {
  const nativeSelection = window.getSelection();

  if (!nativeSelection || nativeSelection.rangeCount === 0) {
    return null;
  }

  const range = nativeSelection.getRangeAt(0);
  const rect = range.getBoundingClientRect();

  if (rect.width > 0 || rect.height > 0) {
    return rect;
  }

  const clientRects = Array.from(range.getClientRects());
  const visibleRect = clientRects.find((candidate) => candidate.width > 0 || candidate.height > 0);

  return visibleRect ?? rect;
}

/**
 * Decide whether the menu should open below or above the caret, based on the
 * available room below for a typical (max-height) menu. This is computed ONCE
 * per open so the menu never jumps from above→below as the candidate list
 * shrinks (observation C).
 */
function decideVerticalPlacement(anchorRect, estimatedMenuHeight) {
  if (!anchorRect) {
    return 'below';
  }

  const viewportHeight = window.innerHeight;
  const belowTop = anchorRect.bottom + MENU_GAP_PX;
  const roomBelow = viewportHeight - MENU_EDGE_MARGIN_PX - belowTop;
  const roomAbove = anchorRect.top - MENU_GAP_PX - MENU_EDGE_MARGIN_PX;

  // Prefer below; flip above only when below can't fit the (estimated) menu and
  // above has more room.
  if (roomBelow < estimatedMenuHeight && roomAbove > roomBelow) {
    return 'above';
  }

  return 'below';
}

/**
 * Compute the fixed-position style for the menu given a locked vertical
 * placement. When anchored "above" we pin the menu's BOTTOM edge to just above
 * the caret so it grows upward without the anchored edge moving as the list
 * resizes (observation C).
 */
function computeMenuPosition(anchorRect, placement) {
  if (!anchorRect) {
    return { left: MENU_EDGE_MARGIN_PX, top: MENU_EDGE_MARGIN_PX };
  }

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  const minLeft = MENU_EDGE_MARGIN_PX;
  const maxLeft = Math.max(minLeft, viewportWidth - MENU_WIDTH_PX - MENU_EDGE_MARGIN_PX);
  const left = Math.min(Math.max(anchorRect.left, minLeft), maxLeft);

  if (placement === 'above') {
    const bottom = Math.max(MENU_EDGE_MARGIN_PX, viewportHeight - (anchorRect.top - MENU_GAP_PX));
    return { left, bottom };
  }

  const top = Math.max(MENU_EDGE_MARGIN_PX, anchorRect.bottom + MENU_GAP_PX);
  return { left, top };
}

export function WikiLinkAutocompletePlugin({ entities = [], onCreateEntityFromWiki, onEnsureRelation }) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  // 'search' = concept autocomplete; 'url' = inline external-URL input
  // (Phase 5, D-5 Option C — the picker includes a "Link to URL" option).
  const [mode, setMode] = useState('search');
  const [urlValue, setUrlValue] = useState('');
  // Rects of the editor selection captured at open time. The search/URL input
  // steals DOM focus (clearing the native selection highlight), so we paint a
  // "fake selection" overlay to keep the selected text visibly highlighted.
  const [selectionRects, setSelectionRects] = useState([]);

  const inputRef = useRef(null);
  const urlInputRef = useRef(null);
  const menuRef = useRef(null);
  // The caret/selection rect captured at open time, used to (re)position the
  // menu once its real height is measurable (for vertical collision flipping).
  const anchorRectRef = useRef(null);
  // Locked vertical placement ('below' | 'above') decided once per open so the
  // menu never jumps when the candidate list resizes (observation C).
  const verticalPlacementRef = useRef('below');
  // The range selection captured when the menu opens, so insertion targets the
  // correct location even after the search input steals DOM focus.
  const savedSelectionRef = useRef(null);
  // When triggered with a non-empty selection, this is the selected text that
  // becomes the link's display text (D — selection-as-display-text behaviour).
  const selectedDisplayTextRef = useRef(null);
  // Characters typed as the `[[` trigger that should be removed before
  // inserting a node (or left as plain text on Escape). Null when not from `[[`.
  const triggerTextRef = useRef(null);

  const closeMenu = useCallback(() => {
    setIsOpen(false);
    setQuery('');
    setHighlightedIndex(0);
    setMode('search');
    setUrlValue('');
    setSelectionRects([]);
    savedSelectionRef.current = null;
    selectedDisplayTextRef.current = null;
    triggerTextRef.current = null;
  }, []);

  /**
   * Dismiss the menu (Escape / click-outside). When the menu was opened by
   * typing `[[`, the text the user typed into the search box is written back
   * into the editor right after the `[[` so the document reads `[[Some Text`
   * (observation M) — the user can keep typing or add `]]` to use the
   * transformer path.
   */
  const dismissMenu = useCallback((typedQuery = '') => {
    const triggerText = triggerTextRef.current;
    const textToReinsert = typeof typedQuery === 'string' ? typedQuery : '';

    if (triggerText === '[[' && textToReinsert.length > 0) {
      editor.update(() => {
        const saved = savedSelectionRef.current;
        if (saved) {
          const nextSelection = saved.clone();
          $setSelection(nextSelection);
        }
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          selection.insertText(textToReinsert);
        }
      });
    }

    closeMenu();
    window.requestAnimationFrame(() => editor.focus());
  }, [closeMenu, editor]);

  const results = useMemo(() => {
    const usable = Array.isArray(entities) ? entities.filter((entity) => !isExcludedEntity(entity)) : [];
    // Return all matches; the list is scrollable so every match is reachable.
    return fuzzyFilter(usable, query, (entity) => entity.label ?? '');
  }, [entities, query]);

  // "Create new…" is disabled when the query exactly matches an existing
  // concept title (case-insensitive) or is blank (observation N).
  const trimmedQuery = query.trim();
  const hasExactTitleMatch = useMemo(() => {
    if (trimmedQuery.length === 0) {
      return false;
    }
    const lowerQuery = trimmedQuery.toLowerCase();
    return (Array.isArray(entities) ? entities : []).some(
      (entity) => typeof entity?.label === 'string' && entity.label.trim().toLowerCase() === lowerQuery,
    );
  }, [entities, trimmedQuery]);

  const canCreateNew = trimmedQuery.length > 0 && !hasExactTitleMatch;

  useEffect(() => {
    const optionCount = results.length + (canCreateNew ? 1 : 0);
    setHighlightedIndex((previousIndex) => {
      if (optionCount === 0) {
        return 0;
      }
      return Math.min(previousIndex, optionCount - 1);
    });
  }, [results.length, canCreateNew]);

  /**
   * Capture the current range selection and open the floating menu.
   */
  const openMenu = useCallback((initialQuery = '', options = {}) => {
    const { triggerText = null, startInUrlMode = false, seedFromSelection = true } = options;

    let capturedSelection = null;
    let selectedText = null;

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        capturedSelection = selection.clone();
        if (!selection.isCollapsed()) {
          selectedText = selection.getTextContent();
        }
      }
    });

    // Fallback: if the Lexical selection wasn't a non-collapsed range yet (e.g.
    // the DOM selection hasn't been reconciled), read the raw DOM selection so
    // the selected text still seeds the search / becomes the display text.
    if (!selectedText) {
      const nativeSelection = window.getSelection();
      const rootElement = editor.getRootElement();
      const anchorEl = nativeSelection?.anchorNode instanceof Node
        ? (nativeSelection.anchorNode.nodeType === Node.ELEMENT_NODE
          ? nativeSelection.anchorNode
          : nativeSelection.anchorNode.parentElement)
        : null;
      if (
        nativeSelection
        && !nativeSelection.isCollapsed
        && rootElement
        && anchorEl
        && rootElement.contains(anchorEl)
      ) {
        const domText = nativeSelection.toString().trim();
        if (domText.length > 0) {
          selectedText = domText;
        }
      }
    }

    savedSelectionRef.current = capturedSelection;
    selectedDisplayTextRef.current = selectedText;
    triggerTextRef.current = triggerText;

    // Snapshot the selection rectangles so we can paint a "fake selection"
    // overlay that keeps the text visibly highlighted while the menu input has
    // focus (the native highlight disappears once focus leaves the editor).
    const nativeSelectionForRects = window.getSelection();
    if (nativeSelectionForRects && nativeSelectionForRects.rangeCount > 0 && !nativeSelectionForRects.isCollapsed) {
      const range = nativeSelectionForRects.getRangeAt(0);
      const rects = Array.from(range.getClientRects())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({ top: rect.top, left: rect.left, width: rect.width, height: rect.height }));
      setSelectionRects(rects);
    } else {
      setSelectionRects([]);
    }

    const anchorRect = getAnchorRect();
    anchorRectRef.current = anchorRect
      ? { top: anchorRect.top, bottom: anchorRect.bottom, left: anchorRect.left }
      : null;
    // Decide above/below ONCE per open and lock it for the menu's lifetime.
    verticalPlacementRef.current = decideVerticalPlacement(
      anchorRectRef.current,
      MENU_ESTIMATED_HEIGHT_PX,
    );
    setPosition(computeMenuPosition(anchorRectRef.current, verticalPlacementRef.current));
    // When opened with a selection (Mod+Shift+K / toolbar button), seed the
    // search field with the selected text (observation J) — unless the caller
    // opts out (observation I: the repair-menu "Link to other concept" opens an
    // empty field even though the selected text still becomes the display text).
    const seededQuery = (initialQuery && initialQuery.length > 0)
      ? initialQuery
      : (seedFromSelection ? (selectedText ?? '') : '');
    setQuery(seededQuery);
    setHighlightedIndex(0);
    setMode(startInUrlMode ? 'url' : 'search');
    setUrlValue('');
    setIsOpen(true);
  }, [editor]);

  /**
   * Restore the saved selection inside an editor.update() callback. Returns the
   * restored RangeSelection or null.
   */
  const restoreSelection = useCallback(() => {
    const saved = savedSelectionRef.current;
    if (!saved) {
      return null;
    }
    const nextSelection = saved.clone();
    $setSelection(nextSelection);
    return nextSelection;
  }, []);

  /**
   * Insert a WikiLinkNode targeting the given entity, replacing the active
   * selection / removing the `[[` trigger text. The display text is selected
   * after insertion so the user can immediately retype it.
   */
  const insertWikiLink = useCallback((targetId, targetTitle, displayText) => {
    if (!editor.isEditable()) return false;
    // A link that replaces a typed `[[` completes that one gesture, however long
    // the user took to choose: undo removes both, never just the link.
    const completesTypedTrigger = Boolean(triggerTextRef.current);
    editor.update(() => {
      const selection = restoreSelection();

      if (!$isRangeSelection(selection)) {
        return;
      }

      // If the menu was opened by typing `[[`, delete those trigger characters
      // immediately before the caret so they don't linger in the document.
      const triggerText = triggerTextRef.current;
      if (triggerText && selection.isCollapsed()) {
        const anchorNode = selection.anchor.getNode();
        const anchorOffset = selection.anchor.offset;

        if ($isTextNode(anchorNode) && anchorOffset >= triggerText.length) {
          const precedingText = anchorNode.getTextContent().slice(anchorOffset - triggerText.length, anchorOffset);
          if (precedingText === triggerText) {
            anchorNode.spliceText(anchorOffset - triggerText.length, triggerText.length, '', true);
          }
        }
      }

      const linkNode = $createWikiLinkNode(targetTitle, displayText ?? null, targetId ?? null);
      const activeSelection = $getSelection();

      if ($isRangeSelection(activeSelection)) {
        activeSelection.insertNodes([linkNode]);
      }

      // Select the link's display text so the user can immediately retype it
      // without affecting the link target.
      const textChild = linkNode.getFirstChild();
      if ($isTextNode(textChild)) {
        textChild.select(0, textChild.getTextContentSize());
      }
    }, completesTypedTrigger ? { tag: HISTORY_MERGE_TAG } : undefined);
  }, [editor, restoreSelection]);

  const handleSelectEntity = useCallback((entity) => {
    if (!editor.isEditable()) return;
    if (!entity) {
      return;
    }

    const targetId = entity.concept_uuid != null ? String(entity.concept_uuid) : null;
    const targetTitle = entity.label ?? '';
    const displayText = selectedDisplayTextRef.current ?? null;

    insertWikiLink(targetId, targetTitle, displayText);

    // Linking to an existing concept must also ensure the graph relation exists
    // (wiki link + edge stay coupled, design §8.2) so the link doesn't render as
    // orphaned. No-op when an edge already connects the two concepts.
    if (typeof onEnsureRelation === 'function') {
      onEnsureRelation({ targetId, targetTitle });
    }

    closeMenu();

    // Return focus to the editor so the selected display text is editable.
    window.requestAnimationFrame(() => {
      editor.focus();
    });
  }, [closeMenu, editor, insertWikiLink, onEnsureRelation]);

  const handleCreateNew = useCallback(() => {
    if (!editor.isEditable()) return;
    if (typeof onCreateEntityFromWiki !== 'function') {
      closeMenu();
      return;
    }

    const label = (selectedDisplayTextRef.current ?? query).trim() || query.trim();
    const result = onCreateEntityFromWiki({
      label,
      screenPosition: { x: position.left, y: position.top },
    });

    const conceptUuid = result?.conceptUuid != null ? String(result.conceptUuid) : null;

    if (conceptUuid) {
      insertWikiLink(conceptUuid, label || UNRESOLVED_LABEL, selectedDisplayTextRef.current ?? null);
    }

    closeMenu();

    window.requestAnimationFrame(() => {
      editor.focus();
    });
  }, [closeMenu, editor, insertWikiLink, onCreateEntityFromWiki, position.left, position.top, query]);

  /**
   * Switch the menu into URL-input mode (the "Link to URL" option, D-5 C).
   */
  const enterUrlMode = useCallback(() => {
    setMode('url');
    setUrlValue('');
    window.requestAnimationFrame(() => {
      urlInputRef.current?.focus();
    });
  }, []);

  /**
   * Switch from URL mode back to the concept search, keeping the captured
   * selection (used as the link's display text) intact. Seeds the search with
   * the selected text, matching the Ctrl/⌘+Shift+K behaviour.
   */
  const enterSearchMode = useCallback(() => {
    setMode('search');
    setQuery(selectedDisplayTextRef.current ?? '');
    setHighlightedIndex(0);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  /**
   * Wrap the saved selection in a LinkNode with the normalized URL. When no text
   * was selected, the URL itself becomes the link text (design §7.2).
   */
  const confirmUrl = useCallback(() => {
    if (!editor.isEditable()) return;
    const href = normalizeExternalUrl(urlValue);

    if (!href) {
      // Invalid URL — keep the input open so the user can fix it.
      return;
    }

    editor.update(() => {
      const selection = restoreSelection();

      if (!$isRangeSelection(selection)) {
        return;
      }

      if (selection.isCollapsed()) {
        // No selection: insert the URL as its own text, then link it.
        selection.insertText(href);
        const restored = savedSelectionRef.current?.clone();
        if (restored && $isRangeSelection(restored)) {
          // Extend a fresh selection across the just-inserted text.
          const anchorNode = $getSelection();
          if ($isRangeSelection(anchorNode)) {
            // Select the inserted href text backwards from the caret.
            const focusNode = anchorNode.focus.getNode();
            const focusOffset = anchorNode.focus.offset;
            if ($isTextNode(focusNode) && focusOffset >= href.length) {
              focusNode.select(focusOffset - href.length, focusOffset);
            }
          }
        }
      }

      $toggleLink(href);
    });

    closeMenu();

    window.requestAnimationFrame(() => {
      editor.focus();
    });
  }, [closeMenu, editor, restoreSelection, urlValue]);

  // Register the `[[` trigger detection and Ctrl/⌘+Shift+K / Ctrl+K shortcuts.
  useEffect(() => {
    const removeKeyDown = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        // Ctrl/⌘+Shift+K → open the concept picker with the current selection.
        if (isMod(event) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          openMenu('', { triggerText: null });
          return true;
        }

        // Ctrl/⌘+K → open the picker (concept search) which exposes the
        // "Link to URL" option (Phase 5, D-5 Option C).
        if (isMod(event) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          openMenu('', { triggerText: null });
          return true;
        }

        // `[[` trigger: detect the second `[` typed immediately after a `[`.
        if (event.key === '[' && !isMod(event) && !event.altKey) {
          let shouldOpen = false;

          editor.getEditorState().read(() => {
            const selection = $getSelection();
            if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
              return;
            }
            const anchorNode = selection.anchor.getNode();
            const anchorOffset = selection.anchor.offset;
            if ($isTextNode(anchorNode) && anchorOffset >= 1) {
              const precedingChar = anchorNode.getTextContent().slice(anchorOffset - 1, anchorOffset);
              if (precedingChar === '[') {
                shouldOpen = true;
              }
            }
          });

          if (shouldOpen) {
            // Let the second `[` land in the document first, then open the menu
            // anchored at the caret with the full `[[` trigger recorded.
            window.requestAnimationFrame(() => {
              openMenu('', { triggerText: '[[' });
            });
          }
        }

        return false;
      },
      COMMAND_PRIORITY_BEFORE_NORMAL,
    );

    const removeOpenCommand = editor.registerCommand(
      OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND,
      (payload) => {
        openMenu(payload?.initialQuery ?? '', {
          triggerText: null,
          startInUrlMode: payload?.startInUrlMode === true,
          seedFromSelection: payload?.seedFromSelection !== false,
        });
        return true;
      },
      COMMAND_PRIORITY_BEFORE_NORMAL,
    );

    return () => {
      removeKeyDown();
      removeOpenCommand();
    };
  }, [editor, openMenu]);

  // Focus the active input when the menu opens / switches mode. When the field
  // is pre-populated (seeded from a selection), select its text so the user can
  // immediately overtype it (observation H).
  useEffect(() => {
    if (isOpen) {
      // Defer so the portal node is mounted before focusing.
      window.requestAnimationFrame(() => {
        if (mode === 'url') {
          const urlInput = urlInputRef.current;
          urlInput?.focus();
          if (urlInput && urlInput.value.length > 0) {
            urlInput.select();
          }
        } else {
          const searchInput = inputRef.current;
          searchInput?.focus();
          if (searchInput && searchInput.value.length > 0) {
            searchInput.select();
          }
        }
      });
    }
  }, [isOpen, mode]);

  // Dismiss on click outside.
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      dismissMenu(query);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [dismissMenu, isOpen, query]);

  const handleInputKeyDown = useCallback((event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismissMenu(query);
      return;
    }

    // The "Create new…" option is only navigable when it's enabled (observation N).
    const optionCount = results.length + (canCreateNew ? 1 : 0);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (optionCount > 0) {
        setHighlightedIndex((previousIndex) => (previousIndex + 1) % optionCount);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (optionCount > 0) {
        setHighlightedIndex((previousIndex) => (previousIndex - 1 + optionCount) % optionCount);
      }
      return;
    }

    // Tab behaves like Enter (observation E): confirm the highlighted option.
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      if (highlightedIndex < results.length) {
        handleSelectEntity(results[highlightedIndex]);
      } else if (canCreateNew) {
        handleCreateNew();
      }
    }
  }, [canCreateNew, handleCreateNew, handleSelectEntity, highlightedIndex, results]);

  if (!isOpen) {
    return null;
  }

  const createNewIndex = results.length;

  return createPortal(
    <>
      {selectionRects.map((rect, index) => (
        <div
          key={`sel-${index}`}
          className="wiki-link-fake-selection"
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      ))}
    <div
      ref={menuRef}
      className="wiki-link-autocomplete"
      data-testid="wiki-link-autocomplete"
      style={{
        position: 'fixed',
        left: position.left,
        width: MENU_WIDTH_PX,
        ...(position.bottom !== undefined
          ? { bottom: position.bottom }
          : { top: position.top }),
      }}
      role="dialog"
      aria-label="Insert wiki link"
      onMouseDown={(event) => {
        // Keep the editor selection intact when interacting with the menu.
        if (!(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
        }
      }}
    >
      {mode === 'url' ? (
        <div className="wiki-link-url-mode">
          <input
            ref={urlInputRef}
            className="wiki-link-autocomplete-input wiki-link-url-input"
            data-testid="wiki-link-url-input"
            type="text"
            value={urlValue}
            placeholder="Paste or type a URL"
            aria-label="Link URL"
            onChange={(event) => setUrlValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                dismissMenu('');
                return;
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault();
                confirmUrl();
              }
            }}
          />
          <button
            type="button"
            className="wiki-link-autocomplete-item wiki-link-url-confirm"
            data-testid="wiki-link-url-confirm"
            aria-disabled={normalizeExternalUrl(urlValue) === null}
            disabled={normalizeExternalUrl(urlValue) === null}
            onClick={confirmUrl}
          >
            Add link
          </button>

          {/* Switch to the internal concept picker without losing the
              captured selection. */}
          <div className="wiki-link-autocomplete-separator" aria-hidden="true" />
          <button
            type="button"
            className="wiki-link-autocomplete-item wiki-link-autocomplete-switch"
            data-testid="wiki-link-autocomplete-to-concept"
            onClick={enterSearchMode}
          >
            <Workflow className="wiki-link-autocomplete-switch-icon" size={15} strokeWidth={1.75} aria-hidden="true" />
            <span className="wiki-link-autocomplete-label">Link to concept…</span>
          </button>
        </div>
      ) : (
        <>
      <input
        ref={inputRef}
        className="wiki-link-autocomplete-input"
        data-testid="wiki-link-autocomplete-input"
        type="text"
        value={query}
        placeholder="Search concepts…"
        aria-label="Search concepts"
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlightedIndex(0);
        }}
        onKeyDown={handleInputKeyDown}
      />

      <ul className="wiki-link-autocomplete-list" role="listbox">
        {results.map((entity, index) => {
          const chipStyle = getWikiLinkChipStyle(entity.type_name, schema);
          const isHighlighted = index === highlightedIndex;

          return (
            <li key={entity.concept_uuid ?? `${entity.label}-${index}`}>
              <button
                type="button"
                className="wiki-link-autocomplete-item"
                data-testid="wiki-link-autocomplete-item"
                data-active={isHighlighted ? 'true' : 'false'}
                role="option"
                aria-selected={isHighlighted}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => handleSelectEntity(entity)}
              >
                <span className="wiki-link-autocomplete-label">
                  <span className="wiki-chip" style={chipStyle}>
                    <HighlightedLabel text={entity.label ?? ''} query={query} />
                  </span>
                </span>
                <span className="wiki-link-autocomplete-type">{entity.type_name}</span>
              </button>
            </li>
          );
        })}

        {results.length === 0 && (
          <li className="wiki-link-autocomplete-empty" aria-disabled="true">
            No matching concepts
          </li>
        )}
      </ul>

      {/* "Create new…" pinned below the scrollable list, with a separator
          (observation I). Disabled on exact title match / blank query (N). */}
      <div className="wiki-link-autocomplete-separator" aria-hidden="true" />
      <button
        type="button"
        className="wiki-link-autocomplete-item wiki-link-autocomplete-create"
        data-testid="wiki-link-autocomplete-create"
        data-active={canCreateNew && highlightedIndex === createNewIndex ? 'true' : 'false'}
        role="option"
        aria-selected={canCreateNew && highlightedIndex === createNewIndex}
        aria-disabled={!canCreateNew}
        disabled={!canCreateNew}
        onMouseEnter={() => {
          if (canCreateNew) {
            setHighlightedIndex(createNewIndex);
          }
        }}
        onClick={() => {
          if (canCreateNew) {
            handleCreateNew();
          }
        }}
      >
        <span className="wiki-link-autocomplete-create-icon" aria-hidden="true">+</span>
        <span className="wiki-link-autocomplete-label">
          {hasExactTitleMatch
            ? 'Concept already exists'
            : `Create new${trimmedQuery ? ` “${trimmedQuery}”` : '…'}`}
        </span>
      </button>

      {/* "Link to URL" — switches the menu into inline URL-input mode so the
          selection can be wrapped in an external LinkNode (Phase 5, D-5 C). */}
      <button
        type="button"
        className="wiki-link-autocomplete-item wiki-link-autocomplete-url"
        data-testid="wiki-link-autocomplete-url"
        role="option"
        onClick={enterUrlMode}
      >
        <Globe className="wiki-link-autocomplete-switch-icon" size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="wiki-link-autocomplete-label">Link to URL…</span>
      </button>
        </>
      )}
    </div>
    </>,
    document.body,
  );
}
