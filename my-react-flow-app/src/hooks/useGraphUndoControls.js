import { useCallback } from 'react';
import { getCoveredLeftInset } from '../utils/flowLayoutGeometry';
import { applyNodesSelection } from '../utils/flowNodeChanges';
import { useGraphHistory } from './useGraphHistory';
import { useRevealAffectedNodes } from './useRevealAffectedNodes';

/**
 * Everything the graph undo toolbar needs from the canvas, in one place: the
 * `GraphHistory` that `edit.undo` and `edit.redo` act on (pass it to
 * `useCommandDispatch`), the feedback message for the toolbar, and what happens
 * after an undo or redo: what it changed becomes the selection (the arrow of an
 * arrow-only step, otherwise the concepts), and the viewport jumps to it unless
 * it is entirely on screen. Called by `App`; the component test renderer calls
 * the same hook.
 *
 * Must run inside the React Flow provider and the Yjs context.
 *
 * @param {Object} options
 * @param {Object[]} options.nodes - the current React Flow nodes
 * @param {Set<string>} options.visibleConceptIds - the concepts of the team subset (a filter does not narrow them)
 * @param {(conceptIds: string[]) => void} [options.holdConcepts] - holds a concept the filter hides before it is selected
 * @param {Set<string>} options.visibleArrowIds - the arrows the canvas shows
 * @param {(update: (nodes: Object[]) => Object[]) => void} options.setNodes - React Flow's node state setter
 * @param {() => void} options.clearArrowSelection - an arrow selection must not outlive a new node selection
 * @param {(arrowId: string) => void} options.selectArrow - selects an arrow the way a click on it does
 * @param {boolean} options.detailPanelOpen - the detail panel covers the left of the canvas
 * @param {number | null} options.detailPanelWidth - its overridden width, or null for the default
 * @param {boolean} options.sharedDrawerOpen - the left drawer (todo list, Changes) covers the left of the canvas
 * @param {{ isAnimating: boolean, stopAnimation: (reason: string) => void }} [options.layoutRun] - the layout animation: while it runs, Undo stops it (see `useGraphHistory`)
 * @returns {{ history: import('../commands/types').GraphHistory, feedback: { text: string, id: number } | null, notify: (text: string) => void }}
 */
export function useGraphUndoControls({
  nodes, visibleConceptIds, visibleArrowIds, holdConcepts, setNodes, clearArrowSelection, selectArrow,
  detailPanelOpen, detailPanelWidth, sharedDrawerOpen, layoutRun,
}) {
  const select = useCallback((conceptIds) => {
    clearArrowSelection();
    setNodes((currentNodes) => applyNodesSelection(currentNodes, conceptIds));
  }, [clearArrowSelection, setNodes]);

  // An arrow selection replaces the node selection, as when an arrow is clicked.
  const selectOneArrow = useCallback((arrowId) => {
    selectArrow(arrowId);
    setNodes((currentNodes) => applyNodesSelection(currentNodes, []));
  }, [selectArrow, setNodes]);

  // A concept behind the detail panel or the drawer is not on screen.
  const getInsetLeft = useCallback(
    () => getCoveredLeftInset({ detailPanelOpen, detailPanelWidth, sharedDrawerOpen }),
    [detailPanelOpen, detailPanelWidth, sharedDrawerOpen],
  );

  const reveal = useRevealAffectedNodes({
    nodes, visibleConceptIds, visibleArrowIds, select, selectArrow: selectOneArrow, getInsetLeft, holdConcepts,
  });
  return useGraphHistory(reveal, layoutRun);
}
