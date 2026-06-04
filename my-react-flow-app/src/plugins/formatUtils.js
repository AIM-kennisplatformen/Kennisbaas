import {
  $createParagraphNode,
  $getSelection,
  $isRangeSelection,
  $isRootOrShadowRoot,
  FORMAT_TEXT_COMMAND,
} from 'lexical';
import { $findMatchingParent } from '@lexical/utils';
import {
  $createHeadingNode,
  $createQuoteNode,
  $isHeadingNode,
  $isQuoteNode,
} from '@lexical/rich-text';
import { $setBlocksType } from '@lexical/selection';
import {
  $isListNode,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  REMOVE_LIST_COMMAND,
} from '@lexical/list';

/**
 * Shared formatting helpers used by both FloatingToolbarPlugin and
 * KeyboardShortcutPlugin so the bubble menu and keyboard shortcuts stay in
 * lockstep (same toggle semantics).
 *
 * Block-type strings: 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'quote'.
 */

/**
 * Resolve the block type of the current selection. Must be called inside an
 * `editor.read()` / `editor.update()` / `editorState.read()` context.
 */
export function $getSelectionBlockType() {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return 'paragraph';
  }

  const anchorNode = selection.anchor.getNode();
  let element =
    anchorNode.getKey() === 'root'
      ? anchorNode
      : $findMatchingParent(anchorNode, (candidate) => {
          const parent = candidate.getParent();
          return parent !== null && $isRootOrShadowRoot(parent);
        });

  if (element === null) {
    element = anchorNode.getTopLevelElementOrThrow();
  }

  if ($isHeadingNode(element)) {
    return element.getTag();
  }
  if ($isQuoteNode(element)) {
    return 'quote';
  }
  if ($isListNode(element)) {
    return element.getListType() === 'number' ? 'number' : 'bullet';
  }

  return 'paragraph';
}

/** Read the current selection's inline formats + block type in one pass. */
export function readSelectionState() {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return {
      bold: false,
      italic: false,
      code: false,
      highlight: false,
      blockType: 'paragraph',
    };
  }
  return {
    bold: selection.hasFormat('bold'),
    italic: selection.hasFormat('italic'),
    code: selection.hasFormat('code'),
    highlight: selection.hasFormat('highlight'),
    blockType: $getSelectionBlockType(),
  };
}

export function toggleInlineFormat(editor, format) {
  editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
}

export function toggleHeading(editor, tag) {
  editor.update(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return;
    }
    const current = $getSelectionBlockType();
    $setBlocksType(selection, () =>
      current === tag ? $createParagraphNode() : $createHeadingNode(tag),
    );
  });
}

export function setParagraph(editor) {
  editor.update(() => {
    const selection = $getSelection();
    if ($isRangeSelection(selection)) {
      $setBlocksType(selection, () => $createParagraphNode());
    }
  });
}

export function toggleQuote(editor) {
  editor.update(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return;
    }
    const isQuote = $getSelectionBlockType() === 'quote';
    $setBlocksType(selection, () => (isQuote ? $createParagraphNode() : $createQuoteNode()));
  });
}

export function toggleBulletList(editor) {
  let isBullet = false;
  editor.getEditorState().read(() => {
    isBullet = $getSelectionBlockType() === 'bullet';
  });
  editor.dispatchCommand(
    isBullet ? REMOVE_LIST_COMMAND : INSERT_UNORDERED_LIST_COMMAND,
    undefined,
  );
}

export function toggleNumberedList(editor) {
  let isNumber = false;
  editor.getEditorState().read(() => {
    isNumber = $getSelectionBlockType() === 'number';
  });
  editor.dispatchCommand(
    isNumber ? REMOVE_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND,
    undefined,
  );
}
