import * as Y from 'yjs';

/**
 * Yjs keeps (`item.keep`) everything an undoable step deleted so undo can bring
 * it back, and only `UndoManager.clear()` releases that retention. Content that
 * leaves the history by any other route (a step falling off the depth limit,
 * being dropped, or being left out of a step) needs the same release or it
 * could never be garbage collected. This repeats what Yjs's private
 * `clearUndoManagerStackItem` does, from exported pieces.
 *
 * Iterating splits structs at the range boundaries and merges them again when
 * the transaction ends, so the release happens inside that one transaction:
 * only the structs of the ranges are released, never a neighbour that merged in.
 * (Yjs merges a released struct with a retained neighbour back into a retained
 * one; that only delays garbage collection.)
 */
export function releaseDeleteSet(undoManager, deleteSet) {
  undoManager.doc.transact((transaction) => {
    Y.iterateDeletedStructs(transaction, deleteSet, (item) => {
      const inScope = undoManager.scope.some(
        (type) => type === transaction.doc || Y.isParentOf(type, item),
      );
      if (!(item instanceof Y.Item) || !inScope) return;
      // Same walk as Yjs's `keepItem(item, false)`: release the item and its parents.
      for (let kept = item; kept !== null && kept.keep; kept = kept.parent._item) kept.keep = false;
    });
  });
}

/** Release everything one step retains. */
export function releaseStackItem(undoManager, stackItem) {
  releaseDeleteSet(undoManager, stackItem.deletions);
}

/**
 * The items a `DeleteSet` (`stackItem.insertions` or `.deletions`) covers, each
 * with the exact range it had when it was visited: a struct that merges with a
 * neighbour afterwards keeps its object but grows. Yjs only walks a delete set
 * inside a transaction; this one changes nothing.
 */
export function spansOf(document, deleteSet) {
  const spans = [];
  document.transact((transaction) => {
    Y.iterateDeletedStructs(transaction, deleteSet, (struct) => {
      if (struct instanceof Y.Item) spans.push({ item: struct, client: struct.id.client, clock: struct.id.clock, len: struct.length });
    });
  });
  return spans;
}

/** A `DeleteSet`-shaped set of the ranges of `spans`. */
export function spansToDeleteSet(spans) {
  const clients = new Map();
  for (const { client, clock, len } of spans) {
    if (!clients.has(client)) clients.set(client, []);
    clients.get(client).push({ clock, len });
  }
  for (const ranges of clients.values()) ranges.sort((left, right) => left.clock - right.clock);
  return { clients };
}

/**
 * Take the ranges of `spans` out of a `DeleteSet` (a step's deletions are what
 * undo restores), so the same undo transaction leaves them alone. Ranges are
 * `{ clock, len }` per client, sorted.
 */
export function removeFromDeleteSet(deleteSet, spans) {
  const cuts = new Map();
  for (const { client, clock, len } of spans) {
    if (!cuts.has(client)) cuts.set(client, []);
    cuts.get(client).push({ start: clock, end: clock + len });
  }
  for (const [client, clientCuts] of cuts) {
    const ranges = deleteSet.clients.get(client);
    if (!ranges) continue;
    clientCuts.sort((left, right) => left.start - right.start);
    const kept = [];
    let next = 0;
    for (const range of ranges) {
      let start = range.clock;
      const end = range.clock + range.len;
      while (next < clientCuts.length && clientCuts[next].end <= start) next += 1;
      for (let index = next; index < clientCuts.length && clientCuts[index].start < end; index += 1) {
        if (clientCuts[index].start > start) kept.push({ clock: start, len: clientCuts[index].start - start });
        start = Math.max(start, clientCuts[index].end);
      }
      if (start < end) kept.push({ clock: start, len: end - start });
    }
    if (kept.length > 0) deleteSet.clients.set(client, kept);
    else deleteSet.clients.delete(client);
  }
}

/**
 * The struct that replaced `item` after undo or redo restored it (Yjs sets
 * `item.redone` to the new struct's ID), followed to the end of the chain.
 * Yjs does not export its own `followRedone`.
 */
export function followRedone(document, item) {
  let current = item;
  while (current.redone !== null) {
    const { client, clock } = current.redone;
    const next = Y.getItem(document.store, Y.createID(client, clock));
    if (!(next instanceof Y.Item)) break;
    current = next;
  }
  return current;
}

/**
 * Run `perform` (an `undo()` or `redo()`) so that Yjs can only reach `step`.
 * Yjs pops stack items until one changes something, so a step that changes
 * nothing would carry on to the next one. The steps around it wait outside the
 * stack and return in their order, also when `perform` throws. `stack` is the
 * manager's `undoStack` or `redoStack` array as it is now.
 */
export function isolateStep(stack, step, perform) {
  const earlier = stack.splice(0, stack.indexOf(step));
  const later = stack.splice(1);
  try {
    return perform();
  } finally {
    stack.unshift(...earlier);
    stack.push(...later);
  }
}

/**
 * Remove a step from the history: out of its stack when still in it, retention
 * released, and `stack-item-dropped` emitted (the manager's own events do not
 * cover this). `type` is the stack the step belonged to, 'undo' or 'redo'.
 */
export function dropStackItem(undoManager, type, stackItem) {
  const stack = type === 'undo' ? undoManager.undoStack : undoManager.redoStack;
  const index = stack.indexOf(stackItem);
  if (index !== -1) stack.splice(index, 1);
  releaseStackItem(undoManager, stackItem);
  undoManager.emit('stack-item-dropped', [{ stackItem, type }, undoManager]);
}

/**
 * Keep only the newest `depth` steps; the oldest leave the undo stack with their
 * retention released. Undo and redo move a step between the stacks and a new
 * edit clears the redo stack, so the two together never hold more than the
 * undo stack did: limiting the undo stack limits both.
 */
export function limitHistoryDepth(undoManager, depth) {
  undoManager.on('stack-item-added', ({ type }) => {
    if (type !== 'undo') return;
    while (undoManager.undoStack.length > depth) releaseStackItem(undoManager, undoManager.undoStack.shift());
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
