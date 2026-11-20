import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createGraphUndo } from '../collaboration/graphUndo';

const NO_HISTORY = Object.freeze({ canUndo: false, canRedo: false, undoLabel: null, redoLabel: null });
const NOTHING_TO_DO = Object.freeze({ status: 'empty', label: null, skipped: Object.freeze([]), deadEdges: 0 });
const subscribeToNothing = () => () => {};
const getNoHistory = () => NO_HISTORY;

/**
 * The per-tab graph undo history of `ydoc` (see `createGraphUndo` for the
 * rules and the result of `undo()` and `redo()`). One history per document: it
 * is created when the document appears and dropped, with its retention
 * released, when the document is replaced (knowledgebase switch,
 * `STALE_DOCUMENT` recovery, sign-out) or the component unmounts, so a new
 * document always starts with an empty history. Undo and redo do nothing while
 * `canUserMutate` is false; the history is kept.
 */
export function useGraphUndo(ydoc, canUserMutate) {
  const canMutate = useRef(canUserMutate);
  useEffect(() => { canMutate.current = canUserMutate; }, [canUserMutate]);

  const [created, setCreated] = useState(null);
  useEffect(() => {
    if (!ydoc) return undefined;
    const history = createGraphUndo(ydoc, { canMutate: () => canMutate.current });
    setCreated(history);
    return () => history.destroy();
  }, [ydoc]);
  // Until the effect has run for a replaced document, the old history is not this document's.
  const history = created?.document === ydoc ? created : null;

  const { canUndo, canRedo, undoLabel, redoLabel } = useSyncExternalStore(
    history?.subscribe ?? subscribeToNothing,
    history?.getSnapshot ?? getNoHistory,
  );
  const undo = useCallback(() => history?.undo() ?? NOTHING_TO_DO, [history]);
  const redo = useCallback(() => history?.redo() ?? NOTHING_TO_DO, [history]);
  return useMemo(
    () => ({ undo, redo, canUndo, canRedo, undoLabel, redoLabel }),
    [undo, redo, canUndo, canRedo, undoLabel, redoLabel],
  );
}
