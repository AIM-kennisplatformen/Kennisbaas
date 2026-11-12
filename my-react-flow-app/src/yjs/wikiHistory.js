import * as Y from 'yjs';
import { createUndoManager } from '@lexical/yjs';

/** Epic #141: the wiki keeps the newest 100 undoable steps. */
export const WIKI_HISTORY_DEPTH = 100;

/**
 * Yjs keeps (`item.keep`) everything an undoable step deleted so undo can bring
 * it back, and only `UndoManager.clear()` releases that retention. A step that
 * falls off the history needs the same release or its deleted wiki content
 * could never be garbage collected. This repeats what Yjs's private
 * `clearUndoManagerStackItem` does, from exported pieces.
 */
function releaseStackItem(undoManager, stackItem) {
  undoManager.doc.transact((transaction) => {
    Y.iterateDeletedStructs(transaction, stackItem.deletions, (item) => {
      const inScope = undoManager.scope.some(
        (type) => type === transaction.doc || Y.isParentOf(type, item),
      );
      if (!(item instanceof Y.Item) || !inScope) return;
      // Same walk as Yjs's `keepItem(item, false)`: release the item and its parents.
      for (let kept = item; kept !== null && kept.keep; kept = kept.parent._item) kept.keep = false;
    });
  });
}

/**
 * The undo manager of one wiki binding: `createUndoManager` (tracks only the
 * binding's own transactions and `null`) limited to the newest
 * `WIKI_HISTORY_DEPTH` steps on both stacks.
 */
export function createWikiUndoManager(binding, depth = WIKI_HISTORY_DEPTH) {
  const undoManager = createUndoManager(binding, binding.root);
  undoManager.on('stack-item-added', ({ type }) => {
    const stackName = type === 'undo' ? 'undoStack' : 'redoStack';
    while (undoManager[stackName].length > depth) {
      releaseStackItem(undoManager, undoManager[stackName].shift());
    }
  });
  return undoManager;
}

/**
 * Run `write`, a synchronous Yjs write by the binding, so that it joins the
 * previous history step however long ago that was. Yjs merges a write into the
 * last step only inside `captureTimeout`; widen it around this one write and
 * restore it so every ordinary step boundary stays intact. A write right after
 * an undo (`stopCapturing`) still starts a new step.
 */
export function mergeIntoPreviousStep(undoManager, write) {
  const { captureTimeout } = undoManager;
  undoManager.captureTimeout = Infinity;
  try {
    write();
  } finally {
    undoManager.captureTimeout = captureTimeout;
  }
}
