import { useEffect } from 'react';
import {
  $createListNode,
  $insertList,
  $isListItemNode,
  $isListNode,
} from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $createParagraphNode,
  $getSelection,
  $isRangeSelection,
  $isRootOrShadowRoot,
  $isTextNode,
  COMMAND_PRIORITY_BEFORE_NORMAL,
  FORMAT_TEXT_COMMAND,
  KEY_DOWN_COMMAND,
} from 'lexical';
import { isMod } from '../utils/platform';

function isPlainFormattingShortcut(event, key) {
  return isMod(event)
    && !event.altKey
    && !event.shiftKey
    && event.key.toLowerCase() === key;
}

function isShiftShortcut(event, key) {
  return isMod(event)
    && event.shiftKey
    && !event.altKey
    && (event.key === key || event.code === `Digit${key}`);
}

function getListShortcutType(editor) {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();

    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return null;
    }

    const anchorNode = selection.anchor.getNode();

    if (!$isTextNode(anchorNode)) {
      return null;
    }

    const parentNode = anchorNode.getParent();
    const grandParentNode = parentNode?.getParent();

    if (
      parentNode === null
      || !$isRootOrShadowRoot(grandParentNode)
      || parentNode.getFirstChild() !== anchorNode
    ) {
      return null;
    }

    const typedPrefix = anchorNode.getTextContent().slice(0, selection.anchor.offset);

    if (/^[-*+]$/.test(typedPrefix)) {
      return 'bullet';
    }

    if (/^\d+\.$/.test(typedPrefix)) {
      return 'number';
    }

    return null;
  });
}

function applyListShortcut(editor, listType) {
  editor.update(() => {
    const selection = $getSelection();

    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return;
    }

    const anchorNode = selection.anchor.getNode();

    if (!$isTextNode(anchorNode)) {
      return;
    }

    const remainingText = anchorNode.getTextContent().slice(selection.anchor.offset);
    anchorNode.setTextContent(remainingText);
    anchorNode.select(0, 0);
    $insertList(listType);
  });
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

function getSelectedListItemsOfType(selection, listType) {
  const selectedListItems = [];
  const selectedListItemKeys = new Set();
  const addListItem = (node) => {
    const listItemNode = getAncestorListItem(node);
    const listNode = listItemNode?.getParent();

    if (
      listItemNode !== null
      && $isListNode(listNode)
      && listNode.getListType() === listType
      && !selectedListItemKeys.has(listItemNode.getKey())
    ) {
      selectedListItems.push(listItemNode);
      selectedListItemKeys.add(listItemNode.getKey());
    }
  };

  selection.getNodes().forEach(addListItem);
  addListItem(selection.anchor.getNode());
  addListItem(selection.focus.getNode());

  return selectedListItems;
}

function toggleSelectionList(editor, listType) {
  editor.update(() => {
    const selection = $getSelection();

    if ($isRangeSelection(selection)) {
      const selectedListItems = getSelectedListItemsOfType(selection, listType);

      if (selectedListItems.length > 0) {
        let firstParagraph = null;
        let lastParagraph = null;

        selectedListItems.forEach((listItemNode) => {
          const paragraphNode = unwrapListItemToParagraph(listItemNode);

          if (firstParagraph === null) {
            firstParagraph = paragraphNode;
          }

          if (paragraphNode !== null) {
            lastParagraph = paragraphNode;
          }
        });

        if (firstParagraph !== null && lastParagraph !== null) {
          const firstText = firstParagraph.getFirstDescendant();
          const lastText = lastParagraph.getLastDescendant();

          if ($isTextNode(firstText) && $isTextNode(lastText)) {
            firstText.select(0, 0);
            const nextSelection = $getSelection();

            if ($isRangeSelection(nextSelection)) {
              nextSelection.setTextNodeRange(
                firstText,
                0,
                lastText,
                lastText.getTextContentSize(),
              );
            }
          } else {
            firstParagraph.select(0, lastParagraph.getChildrenSize());
          }
        }
      } else {
        $insertList(listType);
      }
    }
  });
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

function isSelectionInEmptyListItem(editor) {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();

    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return false;
    }

    const listItemNode = getAncestorListItem(selection.anchor.getNode());

    return listItemNode !== null && listItemNode.getTextContent().trim() === '';
  });
}

function exitEmptyListItem(editor) {
  if (!isSelectionInEmptyListItem(editor)) {
    return false;
  }

  editor.update(() => {
    const selection = $getSelection();

    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return;
    }

    const listItemNode = getAncestorListItem(selection.anchor.getNode());

    if (listItemNode === null || listItemNode.getTextContent().trim() !== '') {
      return;
    }

    const listNode = listItemNode.getParent();

    if (!$isListNode(listNode)) {
      return;
    }

    const nextSiblings = listItemNode.getNextSiblings();
    const paragraphNode = $createParagraphNode();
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

    paragraphNode.select();
  });

  return true;
}

export function KeyboardShortcutPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        if (!editor.isEditable()) return false;
        if (event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          const didExitList = exitEmptyListItem(editor);

          if (didExitList) {
            event.preventDefault();
            return true;
          }
        }

        if (event.key === ' ' && !event.altKey && !event.ctrlKey && !event.metaKey) {
          const listType = getListShortcutType(editor);

          if (listType) {
            event.preventDefault();
            applyListShortcut(editor, listType);
            return true;
          }
        }

        if (isPlainFormattingShortcut(event, 'b')) {
          event.preventDefault();
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold');
          return true;
        }

        if (isPlainFormattingShortcut(event, 'i')) {
          event.preventDefault();
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic');
          return true;
        }

        if (isPlainFormattingShortcut(event, 'u') || isShiftShortcut(event, 'X')) {
          event.preventDefault();
          return true;
        }

        if (isShiftShortcut(event, '7')) {
          event.preventDefault();
          toggleSelectionList(editor, 'number');
          return true;
        }

        if (isShiftShortcut(event, '8')) {
          event.preventDefault();
          toggleSelectionList(editor, 'bullet');
          return true;
        }

        return false;
      },
      COMMAND_PRIORITY_BEFORE_NORMAL,
    );
  }, [editor]);

  return null;
}