import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useYjs } from '../contexts/YjsContext';
import { LAYOUT_STEP_LABEL } from '../collaboration/graphUndoLabels';
import { describeHistoryResult } from '../utils/graphHistoryText';

/** How long the message about an undo or redo stays (epic #141: "hides after ~4 s"). */
export const HISTORY_FEEDBACK_MS = 4000;

/**
 * A message that is replaced by the next one and removes itself after `duration`;
 * `show(null)` clears it. A message is `{ text, id }`: every message has a new
 * `id`, so one that repeats the text of the previous one is still a new message
 * (a screen reader announces it again). It belongs to `scope` and is not shown
 * once the scope is another (the document was replaced).
 */
function useTransientMessage(duration, scope) {
  const [shown, setShown] = useState(null);
  const timer = useRef(null);
  const nextId = useRef(0);
  const show = useCallback((text) => {
    clearTimeout(timer.current);
    nextId.current += 1;
    setShown(text ? { scope, message: { text, id: nextId.current } } : null);
    if (text) timer.current = setTimeout(() => setShown(null), duration);
  }, [duration, scope]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [shown?.scope === scope ? shown.message : null, show];
}

/**
 * The graph history of the Yjs context as the `edit.undo` and `edit.redo`
 * commands and the toolbar use it (`GraphHistory` in `commands/types.js`),
 * and the message about what the last undo or redo could not do. `notify(text)`
 * shows another neutral message in the same place (arranging a selection refused);
 * it replaces the current one and goes after the same 4 s.
 *
 * `undo()` and `redo()` replace the message with the one of their own result
 * (none when the step was fully undone) and call `onApplied({ conceptIds,
 * arrowIds })` with the concepts and arrows a done or partial step is about.
 *
 * While a layout is animating it is not a step yet (its positions are published
 * once, when the animation ends), so the history offers to undo that layout:
 * `undo()` stops the animation, which puts the concepts back, and leaves the
 * steps before it alone. Nothing can be redone meanwhile.
 *
 * @param {(affected: { conceptIds: string[], arrowIds: string[] }) => void} [onApplied]
 * @param {{ isAnimating: boolean, stopAnimation: (reason: string) => void }} [layoutRun] - the running layout animation, if the canvas has one
 * @returns {{ history: import('../commands/types').GraphHistory, feedback: { text: string, id: number } | null, notify: (text: string) => void }}
 */
export function useGraphHistory(onApplied, layoutRun = null) {
  const { ydoc, graphUndo, canUserMutate } = useYjs();
  const [feedback, showFeedback] = useTransientMessage(HISTORY_FEEDBACK_MS, ydoc);
  const applied = useRef(onApplied);
  useEffect(() => { applied.current = onApplied; }, [onApplied]);

  const run = useCallback((direction) => {
    const result = graphUndo[direction]();
    showFeedback(describeHistoryResult(direction, result));
    const conceptIds = result.affected ?? [];
    const arrowIds = result.affectedArrows ?? [];
    if (conceptIds.length > 0 || arrowIds.length > 0) applied.current?.({ conceptIds, arrowIds });
  }, [graphUndo, showFeedback]);

  const layoutAnimating = layoutRun?.isAnimating === true;
  const stopLayout = layoutRun?.stopAnimation;

  const history = useMemo(() => (layoutAnimating ? {
    canUserMutate,
    canUndo: true,
    canRedo: false,
    undoLabel: LAYOUT_STEP_LABEL,
    redoLabel: null,
    undo: () => stopLayout('undo'),
    redo: () => {},
  } : {
    canUserMutate,
    canUndo: graphUndo.canUndo,
    canRedo: graphUndo.canRedo,
    undoLabel: graphUndo.undoLabel,
    redoLabel: graphUndo.redoLabel,
    undo: () => run('undo'),
    redo: () => run('redo'),
  }), [canUserMutate, layoutAnimating, stopLayout, graphUndo.canUndo, graphUndo.canRedo, graphUndo.undoLabel, graphUndo.redoLabel, run]);
  return { history, feedback, notify: showFeedback };
}
