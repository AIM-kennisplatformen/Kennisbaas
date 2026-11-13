import { useCallback, useEffect } from 'react';
import { CMD_NODE_DELETE } from '../commands';
import { isOwnKeySurface, keyTargetKind } from '../utils/keyTarget';

/**
 * Every way the user deletes concepts from the canvas, in one place. None asks
 * for confirmation: a deletion is one graph undo step (see `runGraphCommand`),
 * and Undo brings the concepts, their arrows and their wiki text back. Called
 * by `App`; the component test renderer calls the same hook.
 *
 * - `onBeforeDelete` and `onNodesDelete` are React Flow's props: Backspace on
 *   the selected concepts (several at once are one step).
 * - `onContextDeleteNode` serves the "Delete concept" item of the context menu.
 * - A window listener deletes the focused concept (the CCN) on Backspace or
 *   Delete when nothing is selected, as React Flow's own key only takes the
 *   selection (#18 AC-2). It acts once per press (not on auto-repeat), only
 *   when no concept and no arrow is selected, and never for a press that is
 *   about something else: text in a field or the wiki editor (AC-3), a dialog or
 *   popover, a focused arrow. React Flow's own path honours the dialog rule too.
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
 * @returns {{
 *   onBeforeDelete: (change: { nodes?: Array<{ id: string }> }) => Promise<boolean>,
 *   onNodesDelete: (deleted: Array<{ id: string }>) => void,
 *   onContextDeleteNode: (nodeId: string) => void,
 * }}
 */
export function useConceptDeletion({
  deleteEntities, dispatch, getNodes, getEdges, selectedNode, selectedNodeRef, clearCcn, cancelPendingSelection, closeContextMenu,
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

  const onContextDeleteNode = useCallback((nodeId) => {
    closeContextMenu();
    cancelPendingSelection();
    // The command clears the CCN if it is being deleted, and cascades to the arrows.
    dispatch(CMD_NODE_DELETE, { nodeId });
  }, [dispatch, closeContextMenu, cancelPendingSelection]);

  useEffect(() => {
    const onDeleteKey = (e) => {
      // One press deletes once: holding the key must not go on to delete the open concept after the selection.
      if (e.repeat || (e.key !== 'Backspace' && e.key !== 'Delete')) return;
      // No `defaultPrevented` guard here: React Flow's own key watcher already
      // calls preventDefault on every canvas Backspace (to stop the browser
      // navigating back), so it says nothing about whether anything was deleted.
      if (keyTargetKind(e) !== 'canvas' || isOwnKeySurface(e)) return;
      // A key press on a focused arrow is about the arrow, never about the open concept.
      if ((e.composedPath?.()[0] ?? e.target)?.closest?.('.react-flow__edge')) return;
      // A selection is React Flow's own path; don't delete twice. Read it in the capture phase: React Flow
      // deletes the selection on this same press, and by the bubble phase it may already be gone.
      if (getNodes().some((node) => node.selected) || getEdges().some((edge) => edge.selected)) return;
      const ccn = selectedNodeRef.current;
      if (!ccn) return;
      cancelPendingSelection();
      dispatch(CMD_NODE_DELETE, { nodeId: ccn.id });
    };
    window.addEventListener('keydown', onDeleteKey, true);
    return () => window.removeEventListener('keydown', onDeleteKey, true);
  }, [getNodes, getEdges, selectedNodeRef, cancelPendingSelection, dispatch]);

  return { onBeforeDelete, onNodesDelete, onContextDeleteNode };
}
