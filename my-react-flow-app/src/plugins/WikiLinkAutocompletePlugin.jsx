import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_BEFORE_NORMAL,
  KEY_DOWN_COMMAND,
  createCommand,
} from 'lexical';
import { $createWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getEntityColor } from '../utils/colorUtils';
import { fuzzyFilter, fuzzyMatchIndices } from '../utils/fuzzyMatch';
import { isMod } from '../utils/platform';

/**
 * Lexical command to open the wiki-link autocomplete from outside the plugin
 * (e.g. the floating toolbar `[[` button or the Ctrl/⌘+Shift+K shortcut).
 *
 * Payload: `{ initialQuery?: string }`.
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

export function WikiLinkAutocompletePlugin({ entities = [], onCreateEntityFromWiki }) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const inputRef = useRef(null);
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
    const { triggerText = null } = options;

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
    // search field with the selected text (observation J).
    const seededQuery = (initialQuery && initialQuery.length > 0)
      ? initialQuery
      : (selectedText ?? '');
    setQuery(seededQuery);
    setHighlightedIndex(0);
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
    });
  }, [editor, restoreSelection]);

  const handleSelectEntity = useCallback((entity) => {
    if (!entity) {
      return;
    }

    const targetId = entity.concept_uuid != null ? String(entity.concept_uuid) : null;
    const targetTitle = entity.label ?? '';
    const displayText = selectedDisplayTextRef.current ?? null;

    insertWikiLink(targetId, targetTitle, displayText);
    closeMenu();

    // Return focus to the editor so the selected display text is editable.
    window.requestAnimationFrame(() => {
      editor.focus();
    });
  }, [closeMenu, editor, insertWikiLink]);

  const handleCreateNew = useCallback(() => {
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

  // Register the `[[` trigger detection and Ctrl/⌘+Shift+K shortcut.
  useEffect(() => {
    const removeKeyDown = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        // Ctrl/⌘+Shift+K → open with the current selection (if any).
        if (isMod(event) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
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
        openMenu(payload?.initialQuery ?? '', { triggerText: null });
        return true;
      },
      COMMAND_PRIORITY_BEFORE_NORMAL,
    );

    return () => {
      removeKeyDown();
      removeOpenCommand();
    };
  }, [editor, openMenu]);

  // Focus the search input when the menu opens.
  useEffect(() => {
    if (isOpen) {
      // Defer so the portal node is mounted before focusing.
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [isOpen]);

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
          const color = getEntityColor(entity.type_name, schema);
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
                <span
                  className="wiki-link-autocomplete-dot"
                  style={{ backgroundColor: color }}
                  aria-hidden="true"
                />
                <span className="wiki-link-autocomplete-label">
                  <HighlightedLabel text={entity.label ?? ''} query={query} />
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
    </div>,
    document.body,
  );
}
