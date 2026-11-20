import { useCallback, useEffect } from 'react';
import { CMD_NODE_DELETE } from '../commands';
import { isOwnKeySurface, keyTargetKind } from '../utils/keyTarget';

/** React Flow's `deleteKeyCode`: both keys delete the selected concepts, so Delete acts like Backspace. */
export const DELETE_KEY_CODE = ['Backspace', 'Delete'];

// A press on one of these is about the control, not about a concept.
const FORM_CONTROLS = 'select, button, input, textarea';

/** Moves keyboard focus from a concept that is being deleted to the concept drawn next to it (next, else previous). */
function focusNeighbour(nodeElement) {
  const neighbour = nodeElement.nextElementSibling ?? nodeElement.previousElementSibling;
  if (neighbour?.matches('.react-flow__node')) neighbour.focus();
}

/**
 * Every way the user deletes concepts from the canvas, in one place. None asks
 * for confirmation: a deletion is one graph undo step (see `runGraphCommand`),
 * and Undo brings the concepts, their arrows and their wiki text back. Called
 * by `App`; the component test renderer calls the same hook.
 *
 * - `onBeforeDelete` and `onNodesDelete` are React Flow's props, with `deleteKeyCode={DELETE_KEY_CODE}`: Backspace or
 *   Delete on the selected concepts (several at once are one step).
 * - `onContextDeleteNodes` serves the delete item of the context menu: the clicked concept, or the whole
 *   selection when the clicked concept is part of it (one step).
 * - A window listener deletes a single concept on Backspace or Delete when
 *   nothing is selected, as React Flow's own key only takes the selection (#18
 *   AC-2): the concept that has keyboard focus (reached with Tab), else the open
 *   concept (the CCN). The focused concept is the `.react-flow__node` that
 *   contains the target of the key press, found by its `data-id`; focus then
 *   moves to the neighbouring concept, so the next press does not fall through
 *   to the open concept. The listener
 *   acts once per press (not on auto-repeat), only when no concept and no arrow
 *   is selected, and never for a press that is about something else: text in a
 *   field or the wiki editor (AC-3), a dialog or popover, a focused arrow, a
 *   dropdown or button.
 *   React Flow's own path honours the dialog rule too.
 *
 * Must run inside the React Flow provider's tree for `getNodes` to be live.
 *
 * @param {Object} options
 * @param {(ids: string[]) => boolean} options.deleteEntities - deletes the concepts and their arrows as one graph command
 * @param {(commandId: string, args?: object) => unknown} options.dispatch - the command dispatcher of `useCommandDispatch`
 * @param {() => Array<{ selected?: boolean }>} options.getNodes - React Flow's `getNodes`
 * @param {() => Array<{ selected?: boolean }>} options.getEdges - React Flow's `getEdges`
 * @param {{ id: string } | null} options.selectedNode - the current central node (CCN)
 * @param {{ current: { id: string } | null }} options.selectedNodeRef - synchronous mirror of the CCN
 * @param {() => void} options.clearCcn - closes the wiki panel and clears the CCN
 * @param {() => void} options.cancelPendingSelection - the deferred CCN timer must not select a node that is being deleted
 * @param {() => void} options.closeContextMenu
 * @param {boolean} options.canUserMutate - false while editing is blocked: a refused deletion leaves the focus where it is
 * @returns {{
 *   onBeforeDelete: (change: { nodes?: Array<{ id: string }> }) => Promise<boolean>,
 *   onNodesDelete: (deleted: Array<{ id: string }>) => void,
 *   onContextDeleteNodes: (nodeIds: string[]) => void,
 * }}
 */
export function useConceptDeletion({
  deleteEntities, dispatch, getNodes, getEdges, selectedNode, selectedNodeRef, clearCcn, cancelPendingSelection, closeContextMenu, canUserMutate,
}) {
  // Persist selected concepts before React Flow mutates its local node state.
  // Waiting until onNodesDelete can race the controlled-node reconstruction,
  // which may reintroduce the entity before the Y.js observer clears Jotai.
  // React Flow's key watcher takes a press on a button in a dialog for the canvas: refuse it there. A refused
  // deletion (editing is blocked) is refused to React Flow too, so it does not drop the node locally either.
  const onBeforeDelete = useCallback(async ({ nodes: nodesToDelete }) => {
    if (isOwnKeySurface(document.activeElement)) return false;
    if (!nodesToDelete || nodesToDelete.length === 0) return true;
    return deleteEntities(nodesToDelete.map((node) => String(node.id)));
  }, [deleteEntities]);

  // #35: persist Backspace/Delete node removals to Y.js. React Flow only mutates
  // local React state for node removals (onNodesChange), so without this the
  // entity stays in the Y.js maps and the node reappears after a refresh.
  // #32: also close the wiki/DetailPanel and clear the route when the deleted
  // set contains the currently central node.
  const onNodesDelete = useCallback((deleted) => {
    if (!deleted || deleted.length === 0) return;
    const deletedIds = deleted.map((node) => String(node.id));
    cancelPendingSelection();
    if (selectedNode && deletedIds.includes(String(selectedNode.id))) clearCcn();
    // Persist entity removal (cascade-deletes connected edges in one Y.js
    // transaction). Idempotent w.r.t. the edge 'remove' changes React Flow
    // also emits for the same cascade.
    deleteEntities(deletedIds);
  }, [selectedNode, clearCcn, cancelPendingSelection, deleteEntities]);

  const onContextDeleteNodes = useCallback((nodeIds) => {
    closeContextMenu();
    cancelPendingSelection();
    // The command clears the CCN if it is being deleted, and cascades to the arrows.
    dispatch(CMD_NODE_DELETE, { nodeIds });
  }, [dispatch, closeContextMenu, cancelPendingSelection]);

  useEffect(() => {
    const onDeleteKey = (e) => {
      // One press deletes once: holding the key must not go on to delete the open concept after the selection.
      if (e.repeat || (e.key !== 'Backspace' && e.key !== 'Delete')) return;
      // No `defaultPrevented` guard here: React Flow's own key watcher already
      // calls preventDefault on every canvas Backspace (to stop the browser
      // navigating back), so it says nothing about whether anything was deleted.
      if (keyTargetKind(e) !== 'canvas' || isOwnKeySurface(e)) return;
      const target = e.composedPath?.()[0] ?? e.target;
      // A key press on a focused arrow is about the arrow, never about the open concept.
      if (target?.closest?.('.react-flow__edge')) return;
      // A dropdown or button outside a dialog (the properties panel, the toolbar) is about itself too.
      if (target?.closest?.(FORM_CONTROLS)) return;
      // A selection is React Flow's own path; don't delete twice. Read it in the capture phase: React Flow
      // deletes the selection on this same press, and by the bubble phase it may already be gone.
      if (getNodes().some((node) => node.selected) || getEdges().some((edge) => edge.selected)) return;
      // The concept the press landed on wins over the open one: a Tab-focused concept is the one the user means.
      const focusedNode = target?.closest?.('.react-flow__node');
      const nodeId = focusedNode?.getAttribute('data-id') ?? selectedNodeRef.current?.id;
      if (!nodeId) return;
      // Focus would fall to <body> with the concept, and the next press would delete the open concept: pass it on.
      if (focusedNode && canUserMutate) focusNeighbour(focusedNode);
      cancelPendingSelection();
      dispatch(CMD_NODE_DELETE, { nodeId });
    };
    window.addEventListener('keydown', onDeleteKey, true);
    return () => window.removeEventListener('keydown', onDeleteKey, true);
  }, [getNodes, getEdges, selectedNodeRef, cancelPendingSelection, dispatch, canUserMutate]);

  return { onBeforeDelete, onNodesDelete, onContextDeleteNodes };
}
