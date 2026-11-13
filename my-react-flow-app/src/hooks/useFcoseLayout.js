import { useCallback, useMemo, useRef, useState } from 'react';
import { claimLayout, ownsLayoutClaim, completeLayoutClaim, releaseLayoutClaim } from '../utils/layoutClaim';
import { isUndoableLayoutSource } from '../utils/layoutSource';
import { getVisibleGraphEntities } from '../utils/graphProjection';
import { readGraphRecord } from '../yjs/graphRecords';

/**
 * Starts fCoSE layouts of the graph: the automatic initial layout of a seeded
 * knowledgebase (`source: 'auto-seeded'`, no step of the user's undo history)
 * and the Clean-up layout button (one undoable `layout` step). A run claims the
 * shared layout slot, animates locally and publishes the final positions once
 * (`useFlowAnimation`). Called by `App`; the component test renderer calls the
 * same hook.
 *
 * @param {Object} options
 * @param {import('yjs').Doc | null} options.ydoc
 * @param {number} options.nodeCount - nothing is laid out while the canvas is empty
 * @param {string | null} options.draggingNodeId - nothing is laid out while a node is dragged
 * @param {Object} options.graphSubset - the knowledgebase subset the canvas shows
 * @param {boolean} options.canUserMutate - while editing is blocked a layout that would be an undo step is refused
 * @param {(options: Object) => void} options.applyFcosePositions - from `useFlowAnimation`
 * @param {boolean} options.isAnimating - from `useFlowAnimation`
 * @param {(reason: string) => void} options.stopAnimation - from `useFlowAnimation`
 * @param {{ current: { ydoc: Object, roomGeneration: unknown, teamSlug: string, teamId: unknown, schemaReady: boolean } }} options.layoutContextRef - the room a run must still belong to
 * @param {{ current: boolean }} options.autoSeededRunRef - set once the automatic layout started
 * @param {(updates: Object) => void} options.updateLayoutMetrics
 * `onStart` runs once the run holds the claim, before it animates; `onBusy` runs
 * when another client's layout holds it. A run that is refused for any other
 * reason calls neither.
 *
 * @returns {{
 *   handleFcoseLayout: (options?: { source?: string, randomize?: boolean, onStart?: () => void, onBusy?: () => void, onComplete?: Function }) => boolean,
 *   handleCleanupLayout: (callbacks?: { onStart?: () => void, onBusy?: () => void }) => void,
 *   layoutRun: { isAnimating: boolean, stopAnimation: (reason: string) => void },
 * }} `layoutRun` is for `useGraphUndoControls`: it animates only while a layout runs that will be an undo step
 */
export function useFcoseLayout({
  ydoc, nodeCount, draggingNodeId, graphSubset, canUserMutate, applyFcosePositions, isAnimating, stopAnimation, layoutContextRef, autoSeededRunRef,
  updateLayoutMetrics,
}) {
  // The run that will be an undo step, if one is running; a newer run replaces an older one.
  const [undoableRun, setUndoableRun] = useState(null);
  const lastRunRef = useRef(0);
  const handleFcoseLayout = useCallback((options = {}) => {
    const source = options.source ?? 'manual';
    const context = layoutContextRef.current;
    if (!context?.schemaReady || nodeCount === 0 || draggingNodeId != null) return false;
    // Its positions could not be published: it would animate and snap back. Nothing is claimed for it.
    if (isUndoableLayoutSource(source) && !canUserMutate) return false;
    const claim = claimLayout(ydoc);
    if (!claim) {
      // Another client's running layout (or a crashed claim younger than 15 s) holds the slot.
      options.onBusy?.();
      return false;
    }
    options.onStart?.();
    if (source === 'auto-seeded') autoSeededRunRef.current = true;
    const isCurrent = () => {
      const current = layoutContextRef.current;
      return current.ydoc === context.ydoc && current.teamSlug === context.teamSlug
        && current.roomGeneration === context.roomGeneration && current.teamId === context.teamId
        && current.schemaReady && ownsLayoutClaim(ydoc, claim);
    };
    const startUpdates = {
      lastLayoutSource: source,
    };

    if (source === 'auto-seeded') {
      startUpdates.autoFcoseStartedAt = Date.now();
      startUpdates.autoFcoseCompletedAt = null;
    }

    updateLayoutMetrics(startUpdates);

    const undoable = isUndoableLayoutSource(source);
    const run = ++lastRunRef.current;
    const endRun = () => setUndoableRun((current) => (current === run ? null : current));
    if (undoable) setUndoableRun(run);

    applyFcosePositions({
      source,
      // The automatic initial layout of a new knowledgebase is no step of the user.
      undoable,
      randomize: options.randomize,
      isCurrent,
      expectedNodeIds: getVisibleGraphEntities(Array.from(ydoc.getMap('entities').values(), readGraphRecord), true, graphSubset)
        .map((entity) => String(entity.concept_uuid)),
      onCancel: ({ reason }) => {
        endRun();
        releaseLayoutClaim(ydoc, claim);
        if (source === 'auto-seeded' && layoutContextRef.current.ydoc === ydoc) autoSeededRunRef.current = false;
        updateLayoutMetrics({ lastLayoutCancelledSource: source, lastLayoutCancellationReason: reason });
      },
      onComplete: ({ finalPositions }) => {
        endRun();
        if (!completeLayoutClaim(ydoc, claim)) return;
        const completionUpdates = {
          lastLayoutCompletedSource: source,
          nodeCount: finalPositions.length,
        };

        if (source === 'auto-seeded') {
          completionUpdates.autoFcoseCompletedAt = Date.now();
        }

        updateLayoutMetrics(completionUpdates);
        options.onComplete?.({ finalPositions, source });
      },
    });
    return true;
  }, [applyFcosePositions, autoSeededRunRef, canUserMutate, draggingNodeId, graphSubset, layoutContextRef, nodeCount, updateLayoutMetrics, ydoc]);

  const handleCleanupLayout = useCallback(({ onStart, onBusy } = {}) => {
    handleFcoseLayout({ source: 'cleanup-button', onStart, onBusy });
  }, [handleFcoseLayout]);

  const layoutRun = useMemo(
    () => ({ isAnimating: isAnimating && undoableRun !== null, stopAnimation }),
    [isAnimating, stopAnimation, undoableRun],
  );

  return { handleFcoseLayout, handleCleanupLayout, layoutRun };
}
