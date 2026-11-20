import * as Y from 'yjs';
import { canAddGraphRecords } from '../yjs/graphCapacity.js';
import { createGraphHistoryReader } from '../yjs/graphHistory.js';
import {
  dropStackItem, isolateStep, limitHistoryDepth, releaseDeleteSet, removeFromDeleteSet, spansOf, spansToDeleteSet,
} from '../yjs/undoHistory.js';
import { attachGraphUndoManager, canRunGraphCommand, getGraphStep, isUndoableTransaction } from './graphCommands.js';
import { describeStep } from './graphUndoLabels.js';

/** Epic #141: the graph history keeps the newest 100 undoable steps, per stack. */
export const GRAPH_HISTORY_DEPTH = 100;

const LABEL = 'graph-undo-label';
const EMPTY_SNAPSHOT = Object.freeze({ canUndo: false, canRedo: false, undoLabel: null, redoLabel: null });
const EVENTS = ['stack-item-added', 'stack-item-updated', 'stack-item-popped', 'stack-cleared', 'stack-item-dropped'];

const result = (status, label = null, extra = {}) => ({ status, label, skipped: [], deadEdges: 0, ...extra });

/**
 * The per-tab graph undo history of one `Y.Doc`: a `Y.UndoManager` over
 * `entities` and `edges` that records the commands of `runGraphCommand`, wired
 * to the command layer by `attachGraphUndoManager`. Framework-free; `useGraphUndo`
 * mounts one per document.
 *
 * `undo()` and `redo()` act on the newest step only and return
 * `{ status, label, skipped, deadEdges, reason?, affected?, affectedArrows? }`:
 * - `done`: everything of the step was undone (or redone).
 * - `partial`: some of it was kept: `skipped` lists the fields (`{ kind, id,
 *   field }`) someone changed after the step, and `deadEdges` counts edges that
 *   were not restored because their other endpoint no longer exists.
 * - `blocked`: nothing could be done; the step was dropped from the history.
 * - `refused`: `reason` says why. The step stays, except `connected` (someone
 *   else connected an edge to a node the step created), which drops it.
 * - `empty`: nothing to undo or redo.
 *
 * `done` and `partial` also carry `affected`: the IDs of the concepts the step
 * changed or, for a step that changed only arrows, the ends of those arrows, and
 * `affectedArrows`: the arrows of a step that changed only arrows (none for a
 * step that changed a concept). Some may no longer exist, e.g. after undoing a create.
 *
 * `getSnapshot()` and `subscribe()` follow the `useSyncExternalStore` contract
 * and expose `canUndo`, `canRedo`, `undoLabel` and `redoLabel`.
 */
export function createGraphUndo(document, { canMutate = () => true, depth = GRAPH_HISTORY_DEPTH } = {}) {
  const undoManager = new Y.UndoManager(
    [document.getMap('entities'), document.getMap('edges')],
    { captureTransaction: isUndoableTransaction },
  );
  const detach = attachGraphUndoManager(document, undoManager);
  // While an undo or redo transaction runs: the map entries (by parent map and key)
  // whose old value the step is about to bring back.
  let restoring = null;
  const beforeTransaction = (transaction) => {
    if (transaction.origin !== undoManager) return;
    // Everything that runs the manager (this hook and the Escape cancel of a label input) isolates the step.
    const stack = undoManager.undoing ? undoManager.undoStack : undoManager.redoing && undoManager.redoStack;
    const step = stack && stack.at(-1);
    if (!step) return;
    restoring = new Map();
    for (const { item, client, clock } of spansOf(document, step.deletions)) {
      // Yjs redoes only what the step did not also insert, and only map entries are replaced values.
      if (item.parentSub === null || Y.isDeleted(step.insertions, Y.createID(client, clock))) continue;
      if (!restoring.has(item.parent)) restoring.set(item.parent, new Set());
      restoring.get(item.parent).add(item.parentSub);
    }
  };
  const afterTransactionCleanup = () => { restoring = null; };
  document.on('beforeTransaction', beforeTransaction);
  document.on('afterTransactionCleanup', afterTransactionCleanup);
  /**
   * Yjs redoes what the step deleted first, then deletes what it inserted,
   * children before the maps that hold them. Where the old value comes back it
   * overwrites the step's value on its own (integrating the new struct deletes
   * the previous map value), so deleting the step's value is only ever needed
   * where nothing was replaced. Where someone else wrote the field at the same
   * time, Yjs refuses to bring the old value back but would still delete the
   * step's value, leaving the field (or a whole replaced `typed` map, its
   * attributes first) empty. So nothing is deleted below or at an entry the step
   * replaced: it is either overwritten by the restored value or kept (and the
   * field skipped).
   */
  undoManager.deleteFilter = (item) => {
    for (let current = item; current; current = current.parent._item) {
      if (restoring?.get(current.parent)?.has(current.parentSub)) return false;
    }
    return true;
  };
  limitHistoryDepth(undoManager, depth);
  const reader = createGraphHistoryReader(document);

  // The label is captured when the step is recorded, so it survives deleting
  // or renaming its objects. A step that an undo or redo moved to the other
  // stack keeps the label it had.
  const captureLabel = ({ stackItem }) => {
    const step = getGraphStep(stackItem);
    const label = undoManager.currStackItem?.meta.get(LABEL) ?? (step ? describeStep(reader, stackItem, step) : null);
    if (label !== null) stackItem.meta.set(LABEL, label);
  };
  // `attachGraphUndoManager` (above) must have registered its own `stack-item-added`
  // listener first: it puts the step's command on the item (`getGraphStep`), which
  // this one reads. Listeners run in registration order.
  undoManager.on('stack-item-added', captureLabel);
  undoManager.on('stack-item-updated', captureLabel);

  const listeners = new Set();
  let destroyed = false;
  let running = false;
  const read = () => ({
    canUndo: undoManager.canUndo(),
    canRedo: undoManager.canRedo(),
    undoLabel: undoManager.undoStack.at(-1)?.meta.get(LABEL) ?? null,
    redoLabel: undoManager.redoStack.at(-1)?.meta.get(LABEL) ?? null,
  });
  let snapshot = read();
  const same = (left, right) => Object.keys(left).every((key) => left[key] === right[key]);
  const refresh = () => {
    if (running) return; // undo() and redo() work on a stack that is whole again only at the end
    const next = destroyed ? EMPTY_SNAPSHOT : read();
    if (same(snapshot, next)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  for (const event of EVENTS) undoManager.on(event, refresh);

  /** Leave the records of `spans` out of the step, so the undo transaction does not touch them. */
  function exclude(stackItem, { insertions = [], deletions = [] }) {
    if (insertions.length > 0) removeFromDeleteSet(stackItem.insertions, insertions);
    if (deletions.length > 0) {
      removeFromDeleteSet(stackItem.deletions, deletions);
      releaseDeleteSet(undoManager, spansToDeleteSet(deletions));
    }
  }

  function perform(direction, step, label) {
    const stack = direction === 'undo' ? undoManager.undoStack : undoManager.redoStack;
    const scanned = reader.scan(step);

    if (reader.foreignEdges(step, scanned).length > 0) {
      dropStackItem(undoManager, direction, step);
      return result('refused', label, { reason: 'connected' });
    }
    const dead = reader.deadEdges(scanned);
    const restored = reader.restoredRecords(scanned, dead);
    if ((restored.entityIds.length > 0 || restored.edgeIds.length > 0)
      && !canAddGraphRecords(document, restored.entityIds, restored.edgeIds)) {
      return result('refused', label, { reason: 'capacity' });
    }

    exclude(step, { deletions: dead.spans });
    const left = new Set(dead.spans);
    scanned.deletions = scanned.deletions.filter((span) => !left.has(span));
    const touched = reader.touchedFields(scanned);
    const affected = reader.affectedRecords(touched, scanned);
    const before = reader.liveIds(touched);
    exclude(step, reader.typedConflicts(step, scanned));

    const applied = isolateStep(stack, step, () => (direction === 'undo' ? undoManager.undo() : undoManager.redo()));
    const skipped = reader.skippedFields(touched, before, reader.liveIds(touched));
    const extra = { skipped, deadEdges: dead.ids.size };
    if (applied === null) {
      // Yjs popped the step without effect; it leaves the history for good.
      dropStackItem(undoManager, direction, step);
      return result('blocked', label, extra);
    }
    return result(skipped.length > 0 || dead.ids.size > 0 ? 'partial' : 'done', label, { ...extra, affected: affected.concepts, affectedArrows: affected.arrows });
  }

  function run(direction) {
    if (destroyed || document.isDestroyed) return result('empty');
    if (document._transaction) throw new Error(`Graph ${direction} must not run inside another transaction`);
    if (!canMutate()) return result('refused', null, { reason: 'read-only' });
    const step = (direction === 'undo' ? undoManager.undoStack : undoManager.redoStack).at(-1);
    if (!step) return result('empty');
    const label = step.meta.get(LABEL) ?? null;
    // `beforeTransaction` cannot refuse an undo the way `runGraphCommand` refuses a command.
    if (!canRunGraphCommand(document)) return result('refused', label, { reason: 'unavailable' });
    running = true;
    try {
      return perform(direction, step, label);
    } finally {
      running = false;
      refresh();
    }
  }

  return {
    document,
    undoManager,
    undo: () => run('undo'),
    redo: () => run('redo'),
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Forget the history (and release what it retains) and detach from the document. */
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.off('beforeTransaction', beforeTransaction);
      document.off('afterTransactionCleanup', afterTransactionCleanup);
      detach();
      // A destroyed document already released everything with it.
      if (!document.isDestroyed) undoManager.clear();
      undoManager.destroy();
      refresh();
      listeners.clear();
    },
  };
}
