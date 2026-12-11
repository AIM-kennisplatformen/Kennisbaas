import { useCallback } from 'react';
import { claimLayout, ownsLayoutClaim, completeLayoutClaim, releaseLayoutClaim } from '../utils/layoutClaim';
import { getVisibleGraphEntities } from '../utils/graphProjection';
import { readGraphRecord } from '../yjs/graphRecords';

const SOURCE = 'auto-seeded';

/**
 * Starts the automatic initial fCoSE layout of a seeded knowledgebase. The run
 * claims the shared layout slot, animates locally and publishes the final
 * positions once (`useFlowAnimation`). Those positions are saved and shared but
 * are no step of the user's undo history. Called by `App`; the component test
 * renderer calls the same hook.
 *
 * @param {Object} options
 * @param {import('yjs').Doc | null} options.ydoc
 * @param {number} options.nodeCount - nothing is laid out while the canvas is empty
 * @param {string | null} options.draggingNodeId - nothing is laid out while a node is dragged
 * @param {Object} options.graphSubset - the knowledgebase subset the canvas shows
 * @param {(options: Object) => void} options.applyFcosePositions - from `useFlowAnimation`
 * @param {{ current: { ydoc: Object, roomGeneration: unknown, teamSlug: string, teamId: unknown, schemaReady: boolean } }} options.layoutContextRef - the room a run must still belong to
 * @param {{ current: boolean }} options.autoSeededRunRef - set once the automatic layout started
 * @param {(updates: Object) => void} options.updateLayoutMetrics
 *
 * @returns {() => boolean} starts the layout; false when nothing can be laid out
 *   or another client's layout holds the slot
 */
export function useAutoSeededLayout({
  ydoc, nodeCount, draggingNodeId, graphSubset, applyFcosePositions, layoutContextRef, autoSeededRunRef, updateLayoutMetrics,
}) {
  return useCallback(() => {
    const context = layoutContextRef.current;
    if (!context?.schemaReady || nodeCount === 0 || draggingNodeId != null) return false;
    // Another client's running layout (or a crashed claim younger than 15 s) holds the slot.
    const claim = claimLayout(ydoc);
    if (!claim) return false;
    autoSeededRunRef.current = true;
    const isCurrent = () => {
      const current = layoutContextRef.current;
      return current.ydoc === context.ydoc && current.teamSlug === context.teamSlug
        && current.roomGeneration === context.roomGeneration && current.teamId === context.teamId
        && current.schemaReady && ownsLayoutClaim(ydoc, claim);
    };
    updateLayoutMetrics({ lastLayoutSource: SOURCE, autoFcoseStartedAt: Date.now(), autoFcoseCompletedAt: null });

    applyFcosePositions({
      source: SOURCE,
      undoable: false,
      randomize: true,
      isCurrent,
      expectedNodeIds: getVisibleGraphEntities(Array.from(ydoc.getMap('entities').values(), readGraphRecord), true, graphSubset)
        .map((entity) => String(entity.concept_uuid)),
      onCancel: ({ reason }) => {
        releaseLayoutClaim(ydoc, claim);
        if (layoutContextRef.current.ydoc === ydoc) autoSeededRunRef.current = false;
        updateLayoutMetrics({ lastLayoutCancelledSource: SOURCE, lastLayoutCancellationReason: reason });
      },
      onComplete: ({ finalPositions }) => {
        if (!completeLayoutClaim(ydoc, claim)) return;
        updateLayoutMetrics({
          lastLayoutCompletedSource: SOURCE,
          nodeCount: finalPositions.length,
          autoFcoseCompletedAt: Date.now(),
        });
      },
    });
    return true;
  }, [applyFcosePositions, autoSeededRunRef, draggingNodeId, graphSubset, layoutContextRef, nodeCount, updateLayoutMetrics, ydoc]);
}
