import { createUndoManager } from '@lexical/yjs';
import { releaseStackItem } from './undoHistory';

/** Epic #141: the wiki keeps the newest 100 undoable steps. */
export const WIKI_HISTORY_DEPTH = 100;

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
