import * as Y from 'yjs';

/**
 * Yjs keeps (`item.keep`) everything an undoable step deleted so undo can bring
 * it back, and only `UndoManager.clear()` releases that retention. A step that
 * leaves the history by any other route (falling off the depth limit, being
 * dropped) needs the same release or its deleted content could never be
 * garbage collected. This repeats what Yjs's private
 * `clearUndoManagerStackItem` does, from exported pieces.
 */
export function releaseStackItem(undoManager, stackItem) {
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

// The capture window a manager had before it was widened, while it is widened.
const widenings = new WeakMap();

/**
 * Run `write`, a synchronous Yjs write, so that it joins the previous history
 * step however long ago that was. Yjs merges a write into the last step only
 * inside `captureTimeout`; widen it around this one write and restore it so
 * every ordinary step boundary stays intact. A write right after an undo or
 * `stopCapturing` still starts a new step. The `UndoManager` records a
 * transaction when it ends, so inside an outer transaction the window is
 * restored once that has ended. A manager has at most one outstanding
 * widening, so repeated or nested calls restore the original window once.
 */
export function mergeIntoPreviousStep(undoManager, write) {
  const outstanding = widenings.has(undoManager);
  if (!outstanding) {
    widenings.set(undoManager, undoManager.captureTimeout);
    undoManager.captureTimeout = Infinity;
  }
  const restore = () => {
    if (!widenings.has(undoManager)) return;
    undoManager.captureTimeout = widenings.get(undoManager);
    widenings.delete(undoManager);
  };
  try {
    write();
  } catch (error) {
    if (!outstanding) restore();
    throw error;
  }
  if (outstanding) return;
  if (undoManager.doc._transaction) undoManager.doc.once('afterAllTransactions', restore);
  else restore();
}
