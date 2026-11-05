import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { $createCodeNode } from '@lexical/code';
import {
  $createListNode,
  $insertList,
  $isListItemNode,
  $isListNode,
  $removeList,
} from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $setBlocksType } from '@lexical/selection';
import { Globe, Workflow } from 'lucide-react';
import {
  $createHeadingNode,
  $createQuoteNode,
  $isHeadingNode,
  $isQuoteNode,
} from '@lexical/rich-text';
import {
  $createParagraphNode,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  COMMAND_PRIORITY_BEFORE_NORMAL,
  FORMAT_TEXT_COMMAND,
  KEY_DOWN_COMMAND,
} from 'lexical';
import { Keys } from '../help/Keys';
import { SHORTCUTS } from '../help/shortcuts';
import { Tooltip, TooltipContent, TooltipTrigger } from '../components/ui/tooltip';
import { OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND } from './WikiLinkAutocompletePlugin';

// Toolbar buttons are glyphs or icons; each one names itself, and its shortcut,
// in a tooltip on hover or keyboard focus. The label is also the accessible name.
function ToolbarTip({ label, combo = null, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={6} className="flex items-center gap-2">
        <span>{label}</span>
        {combo && <Keys combo={combo} tone="tooltip" />}
      </TooltipContent>
    </Tooltip>
  );
}

const TOOLBAR_GAP_PX = 8;
const TOOLBAR_EDGE_MARGIN_PX = 8;
const DEFAULT_TOOLBAR_RECT = { width: 430, height: 42 };

const INITIAL_TOOLBAR_STATE = {
  visible: false,
  top: 0,
  left: 0,
  bold: false,
  italic: false,
  code: false,
  blockType: 'paragraph',
};

function getElementFromNode(node) {
  if (node?.nodeType === Node.ELEMENT_NODE) {
    return node;
  }

  return node?.parentElement ?? null;
}

function isSelectionInsideRoot(nativeSelection, rootElement) {
  if (!nativeSelection || nativeSelection.rangeCount === 0 || nativeSelection.isCollapsed) {
    return false;
  }

  const anchorElement = getElementFromNode(nativeSelection.anchorNode);
  const focusElement = getElementFromNode(nativeSelection.focusNode);

  return Boolean(
    anchorElement
      && focusElement
      && rootElement.contains(anchorElement)
      && rootElement.contains(focusElement),
  );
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

function getNativeSelectionRect(nativeSelection) {
  if (!nativeSelection || nativeSelection.rangeCount === 0) {
    return null;
  }

  const range = nativeSelection.getRangeAt(0);
  const rangeRect = range.getBoundingClientRect();

  if (rangeRect.width > 0 || rangeRect.height > 0) {
    return serializeRect(rangeRect);
  }

  const clientRect = Array.from(range.getClientRects()).find(
    (rect) => rect.width > 0 || rect.height > 0,
  );

  return clientRect ? serializeRect(clientRect) : null;
}

function getListAncestor(node) {
  let currentNode = node;

  while (currentNode !== null) {
    if ($isListNode(currentNode)) {
      return currentNode;
    }

    currentNode = currentNode.getParent();
  }

  return null;
}

function getBlockTypeForSelection(selection) {
  if (!$isRangeSelection(selection)) {
    return 'paragraph';
  }

  const anchorNode = selection.anchor.getNode();
  const listNode = getListAncestor(anchorNode);

  if (listNode) {
    return listNode.getListType() === 'number' ? 'number' : 'bullet';
  }

  const topLevelElement = anchorNode.getTopLevelElement();

  if ($isHeadingNode(topLevelElement)) {
    return topLevelElement.getTag();
  }

  if ($isQuoteNode(topLevelElement)) {
    return 'quote';
  }

  if (topLevelElement?.getType?.() === 'code') {
    return 'code';
  }

  return 'paragraph';
}

function calculateToolbarPosition(selectionRect, rootRect, toolbarElement) {
  const toolbarRect = toolbarElement?.getBoundingClientRect();
  const toolbarWidth = toolbarRect?.width || DEFAULT_TOOLBAR_RECT.width;
  const toolbarHeight = toolbarRect?.height || DEFAULT_TOOLBAR_RECT.height;
  const minLeft = rootRect.left + TOOLBAR_EDGE_MARGIN_PX;
  const maxLeft = Math.max(minLeft, rootRect.right - toolbarWidth - TOOLBAR_EDGE_MARGIN_PX);
  const centeredLeft = selectionRect.left + (selectionRect.width / 2) - (toolbarWidth / 2);
  const left = Math.min(Math.max(centeredLeft, minLeft), maxLeft);
  const topAbove = selectionRect.top - toolbarHeight - TOOLBAR_GAP_PX;
  const minTop = rootRect.top + TOOLBAR_EDGE_MARGIN_PX;
  const top = topAbove < minTop
    ? selectionRect.bottom + TOOLBAR_GAP_PX
    : topAbove;

  return { top, left };
}

function isSameToolbarState(previousState, nextState) {
  return previousState.visible === nextState.visible
    && Math.round(previousState.top) === Math.round(nextState.top)
    && Math.round(previousState.left) === Math.round(nextState.left)
    && previousState.bold === nextState.bold
    && previousState.italic === nextState.italic
    && previousState.code === nextState.code
    && previousState.blockType === nextState.blockType;
}

function getAncestorListItem(node) {
  let currentNode = node;

  while (currentNode !== null) {
    if ($isListItemNode(currentNode)) {
      return currentNode;
    }

    currentNode = currentNode.getParent();
  }

  return null;
}

function unwrapListItemToParagraph(listItemNode) {
  const listNode = listItemNode.getParent();

  if (!$isListNode(listNode)) {
    return null;
  }

  const nextSiblings = listItemNode.getNextSiblings();
  const paragraphNode = $createParagraphNode();
  paragraphNode.append(...listItemNode.getChildren());
  listNode.insertAfter(paragraphNode);

  if (nextSiblings.length > 0) {
    const nextListNode = $createListNode(listNode.getListType(), listItemNode.getValue() + 1);
    paragraphNode.insertAfter(nextListNode);
    nextSiblings.forEach((sibling) => {
      nextListNode.append(sibling);
    });
  }

  listItemNode.remove();

  if (listNode.getChildrenSize() === 0) {
    listNode.remove();
  }

  return paragraphNode;
}

function paragraphizeSelectedListItems(selection) {
  const selectedListItems = [];
  const selectedKeys = new Set();

  const addListItem = (node) => {
    const listItemNode = getAncestorListItem(node);

    if (listItemNode && !selectedKeys.has(listItemNode.getKey())) {
      selectedKeys.add(listItemNode.getKey());
      selectedListItems.push(listItemNode);
    }
  };

  selection.getNodes().forEach(addListItem);
  addListItem(selection.anchor.getNode());
  addListItem(selection.focus.getNode());

  selectedListItems.forEach(unwrapListItemToParagraph);
}

function normalizeCurrentListBeforeBlockChange(selection) {
  const anchorNode = selection.anchor.getNode();

  if (getListAncestor(anchorNode)) {
    paragraphizeSelectedListItems(selection);
  }
}

function getCurrentOrStoredSelection(storedSelectionRef) {
  const selection = $getSelection();

  if ($isRangeSelection(selection)) {
    return selection;
  }

  const storedSelection = storedSelectionRef.current;

  if (!storedSelection) {
    return null;
  }

  const nextSelection = storedSelection.clone();
  $setSelection(nextSelection);
  return nextSelection;
}

export function FloatingToolbarPlugin({ onOpenChange }) {
  const [editor] = useLexicalComposerContext();
  const toolbarRef = useRef(null);
  const frameRef = useRef(null);
  const forceHiddenRef = useRef(false);
  const lastRangeSelectionRef = useRef(null);
  const [toolbarState, setToolbarState] = useState(INITIAL_TOOLBAR_STATE);

  const hideToolbar = useCallback((forceHidden = true) => {
    forceHiddenRef.current = forceHidden;
    setToolbarState((previousState) => (
      previousState.visible ? INITIAL_TOOLBAR_STATE : previousState
    ));
  }, []);

  const updateToolbar = useCallback(() => {
    frameRef.current = null;

    const rootElement = editor.getRootElement();
    const nativeSelection = window.getSelection();

    if (!rootElement || !isSelectionInsideRoot(nativeSelection, rootElement)) {
      hideToolbar(false);
      return;
    }

    if (forceHiddenRef.current) {
      return;
    }

    const selectionRect = getNativeSelectionRect(nativeSelection);

    if (!selectionRect) {
      hideToolbar(false);
      return;
    }

    let nextState = null;

    editor.getEditorState().read(() => {
      const selection = $getSelection();

      if (!$isRangeSelection(selection) || selection.isCollapsed()) {
        return;
      }

      lastRangeSelectionRef.current = selection.clone();

      const position = calculateToolbarPosition(
        selectionRect,
        rootElement.getBoundingClientRect(),
        toolbarRef.current,
      );

      nextState = {
        visible: true,
        top: position.top,
        left: position.left,
        bold: selection.hasFormat('bold'),
        italic: selection.hasFormat('italic'),
        code: selection.hasFormat('code'),
        blockType: getBlockTypeForSelection(selection),
      };
    });

    if (!nextState) {
      hideToolbar(false);
      return;
    }

    setToolbarState((previousState) => (
      isSameToolbarState(previousState, nextState) ? previousState : nextState
    ));
  }, [editor, hideToolbar]);

  const scheduleToolbarUpdate = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
    }

    frameRef.current = window.requestAnimationFrame(updateToolbar);
  }, [updateToolbar]);

  useEffect(() => {
    const removeUpdateListener = editor.registerUpdateListener(() => {
      scheduleToolbarUpdate();
    });

    const removeEscapeListener = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        if (event.key !== 'Escape' || !toolbarState.visible) {
          return false;
        }

        event.preventDefault();
        hideToolbar();
        return true;
      },
      COMMAND_PRIORITY_BEFORE_NORMAL,
    );

    document.addEventListener('selectionchange', scheduleToolbarUpdate);
    window.addEventListener('resize', scheduleToolbarUpdate);
    window.addEventListener('scroll', scheduleToolbarUpdate, true);

    return () => {
      removeUpdateListener();
      removeEscapeListener();
      document.removeEventListener('selectionchange', scheduleToolbarUpdate);
      window.removeEventListener('resize', scheduleToolbarUpdate);
      window.removeEventListener('scroll', scheduleToolbarUpdate, true);

      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }
    };
  }, [editor, hideToolbar, scheduleToolbarUpdate, toolbarState.visible]);

  useEffect(() => {
    const handlePointerDown = (event) => {
      const target = event.target instanceof Node ? event.target : null;
      const rootElement = editor.getRootElement();

      if (
        target
        && (toolbarRef.current?.contains(target) || rootElement?.contains(target))
      ) {
        return;
      }

      hideToolbar();
    };

    const handleDocumentKeyDown = (event) => {
      if (event.key === 'Escape' && toolbarState.visible) {
        hideToolbar();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleDocumentKeyDown, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleDocumentKeyDown, true);
    };
  }, [editor, hideToolbar, toolbarState.visible]);

  useEffect(() => {
    if (toolbarState.visible) {
      scheduleToolbarUpdate();
    }
  }, [scheduleToolbarUpdate, toolbarState.visible]);

  useEffect(() => {
    onOpenChange?.(toolbarState.visible);
  }, [onOpenChange, toolbarState.visible]);

  const formatInline = useCallback((format) => {
    if (!editor.isEditable()) return;
    editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
    scheduleToolbarUpdate();
  }, [editor, scheduleToolbarUpdate]);

  const applyParagraph = useCallback(() => {
    if (!editor.isEditable()) return;
    editor.update(() => {
      const selection = getCurrentOrStoredSelection(lastRangeSelectionRef);

      if (!$isRangeSelection(selection)) {
        return;
      }

      normalizeCurrentListBeforeBlockChange(selection);
      $setBlocksType(selection, () => $createParagraphNode());
    });
  }, [editor]);

  const applyHeading = useCallback((headingTag) => {
    if (!editor.isEditable()) return;
    editor.update(() => {
      const selection = getCurrentOrStoredSelection(lastRangeSelectionRef);

      if (!$isRangeSelection(selection)) {
        return;
      }

      normalizeCurrentListBeforeBlockChange(selection);
      const currentBlockType = getBlockTypeForSelection(selection);
      $setBlocksType(
        selection,
        () => (currentBlockType === headingTag ? $createParagraphNode() : $createHeadingNode(headingTag)),
      );
    });
  }, [editor]);

  const toggleList = useCallback((listType) => {
    if (!editor.isEditable()) return;
    editor.update(() => {
      const selection = getCurrentOrStoredSelection(lastRangeSelectionRef);

      if (!$isRangeSelection(selection)) {
        return;
      }

      const currentBlockType = getBlockTypeForSelection(selection);

      if (currentBlockType === listType) {
        $removeList();
      } else {
        $insertList(listType);
      }
    });
  }, [editor]);

  const toggleQuote = useCallback(() => {
    if (!editor.isEditable()) return;
    editor.update(() => {
      const selection = getCurrentOrStoredSelection(lastRangeSelectionRef);

      if (!$isRangeSelection(selection)) {
        return;
      }

      normalizeCurrentListBeforeBlockChange(selection);
      const currentBlockType = getBlockTypeForSelection(selection);
      $setBlocksType(
        selection,
        () => (currentBlockType === 'quote' ? $createParagraphNode() : $createQuoteNode()),
      );
    });
  }, [editor]);

  const insertCodeBlock = useCallback(() => {
    if (!editor.isEditable()) return;
    editor.update(() => {
      const selection = getCurrentOrStoredSelection(lastRangeSelectionRef);

      if (!$isRangeSelection(selection)) {
        return;
      }

      normalizeCurrentListBeforeBlockChange(selection);
      const currentBlockType = getBlockTypeForSelection(selection);
      $setBlocksType(
        selection,
        () => (currentBlockType === 'code' ? $createParagraphNode() : $createCodeNode()),
      );
    });
  }, [editor]);

  const handleHeadingChange = useCallback((event) => {
    const nextBlockType = event.target.value;

    if (nextBlockType === 'paragraph') {
      applyParagraph();
    } else if (nextBlockType === 'h1' || nextBlockType === 'h2' || nextBlockType === 'h3') {
      applyHeading(nextBlockType);
    }
  }, [applyHeading, applyParagraph]);

  const openWikiLinkAutocomplete = useCallback(() => {
    if (!editor.isEditable()) return;
    editor.dispatchCommand(OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND, {});
    hideToolbar();
  }, [editor, hideToolbar]);

  const openExternalLinkInput = useCallback(() => {
    if (!editor.isEditable()) return;
    // Open the link picker directly in URL-input mode (skip concept search).
    editor.dispatchCommand(OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND, { startInUrlMode: true });
    hideToolbar();
  }, [editor, hideToolbar]);

  if (!toolbarState.visible) {
    return null;
  }

  return createPortal(
    <div
      ref={toolbarRef}
      className="wiki-floating-toolbar"
      data-testid="wiki-floating-toolbar"
      style={{
        position: 'fixed',
        top: toolbarState.top,
        left: toolbarState.left,
      }}
      role="toolbar"
      aria-label="Wiki formatting toolbar"
      onMouseDown={(event) => {
        if (event.target instanceof HTMLButtonElement) {
          event.preventDefault();
        }
      }}
    >
      <div className="wiki-floating-toolbar-group" aria-label="Inline formatting">
        <ToolbarTip label="Bold" combo={SHORTCUTS.bold}>
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-active={toolbarState.bold ? 'true' : 'false'}
            aria-pressed={toolbarState.bold}
            aria-label="Bold"
            onClick={() => formatInline('bold')}
          >
            <strong>B</strong>
          </button>
        </ToolbarTip>
        <ToolbarTip label="Italic" combo={SHORTCUTS.italic}>
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-active={toolbarState.italic ? 'true' : 'false'}
            aria-pressed={toolbarState.italic}
            aria-label="Italic"
            onClick={() => formatInline('italic')}
          >
            <em>I</em>
          </button>
        </ToolbarTip>
        <ToolbarTip label="Inline code">
          <button
            type="button"
            className="wiki-floating-toolbar-button wiki-floating-toolbar-button-wide"
            data-active={toolbarState.code ? 'true' : 'false'}
            aria-pressed={toolbarState.code}
            aria-label="Inline code"
            onClick={() => formatInline('code')}
          >
            &lt;/&gt;
          </button>
        </ToolbarTip>
      </div>

      <div className="wiki-floating-toolbar-divider" aria-hidden="true" />

      <label className="wiki-floating-toolbar-select-label">
        <span className="sr-only">Heading</span>
        <select
          className="wiki-floating-toolbar-select"
          data-testid="wiki-heading-dropdown"
          aria-label="Heading"
          value={['h1', 'h2', 'h3'].includes(toolbarState.blockType) ? toolbarState.blockType : 'paragraph'}
          onChange={handleHeadingChange}
        >
          <option value="paragraph">Paragraph</option>
          <option value="h1">H1</option>
          <option value="h2">H2</option>
          <option value="h3">H3</option>
        </select>
      </label>

      <div className="wiki-floating-toolbar-divider" aria-hidden="true" />

      <div className="wiki-floating-toolbar-group" aria-label="Block formatting">
        <ToolbarTip label="Bullet list" combo={SHORTCUTS.bulletList}>
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-active={toolbarState.blockType === 'bullet' ? 'true' : 'false'}
            aria-pressed={toolbarState.blockType === 'bullet'}
            aria-label="Bullet list"
            onClick={() => toggleList('bullet')}
          >
            •
          </button>
        </ToolbarTip>
        <ToolbarTip label="Numbered list" combo={SHORTCUTS.numberedList}>
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-active={toolbarState.blockType === 'number' ? 'true' : 'false'}
            aria-pressed={toolbarState.blockType === 'number'}
            aria-label="Numbered list"
            onClick={() => toggleList('number')}
          >
            1.
          </button>
        </ToolbarTip>
        <ToolbarTip label="Quote">
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-active={toolbarState.blockType === 'quote' ? 'true' : 'false'}
            aria-pressed={toolbarState.blockType === 'quote'}
            aria-label="Quote"
            onClick={toggleQuote}
          >
            ”
          </button>
        </ToolbarTip>
        <ToolbarTip label="Code block">
          <button
            type="button"
            className="wiki-floating-toolbar-button wiki-floating-toolbar-button-wide"
            data-active={toolbarState.blockType === 'code' ? 'true' : 'false'}
            aria-pressed={toolbarState.blockType === 'code'}
            aria-label="Code block"
            onClick={insertCodeBlock}
          >
            code
          </button>
        </ToolbarTip>
      </div>

      <div className="wiki-floating-toolbar-divider" aria-hidden="true" />

      <div className="wiki-floating-toolbar-group" aria-label="Links">
        <ToolbarTip label="Link to a web address">
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-testid="wiki-floating-toolbar-external-link"
            aria-label="Link to a web address"
            onClick={openExternalLinkInput}
          >
            <Globe size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </ToolbarTip>
        <ToolbarTip label="Link to a concept" combo={SHORTCUTS.linkConcept}>
          <button
            type="button"
            className="wiki-floating-toolbar-button"
            data-testid="wiki-floating-toolbar-wiki-link"
            aria-label="Link to a concept"
            onClick={openWikiLinkAutocomplete}
          >
            <Workflow size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </ToolbarTip>
      </div>
    </div>,
    document.body,
  );
}
