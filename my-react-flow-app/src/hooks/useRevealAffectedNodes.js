import { useCallback, useEffect, useState } from 'react';
import { useReactFlow, useStoreApi } from '@xyflow/react';
import { useYjs } from '../contexts/YjsContext';
import { getNodesFlowBounds, getViewportToReveal } from '../utils/flowLayoutGeometry';
import { readGraphRecord } from '../yjs/graphRecords';

/** How long to wait for a concept that is in the document to arrive as a node before showing the others. */
const NODE_WAIT_MS = 1000;

const NO_HOLD = () => {};

/**
 * After an undo or redo: select what it changed and move the viewport to it,
 * but only when that is not entirely on screen. The move jumps, it does not
 * animate.
 *
 * `reveal({ conceptIds, arrowIds })` selects the one arrow of a step that
 * changed only an arrow, as a click on the arrow does, and shows its two
 * concepts. Otherwise (no arrow left, such as an undone arrow create, or several)
 * it selects the concepts. It waits until every visible concept to show is among
 * `nodes`: undoing a delete brings a concept back before its node is projected.
 * A concept that is not visible (it no longer exists after an undone create, or
 * the graph subset hides it) is left out and never waited for. Positions are
 * read from the document, not from `nodes`, which may not have caught up yet.
 *
 * @param {Object} options
 * @param {Object[]} options.nodes - the current React Flow nodes
 * @param {Set<string>} options.visibleConceptIds - the concepts the team may see (those of the graph subset, whatever the filter hides); current with the document
 * @param {Set<string>} options.visibleArrowIds - the arrows the canvas shows; current with the document
 * @param {(conceptIds: string[]) => void} options.select - makes exactly these concepts the selection
 * @param {(arrowId: string) => void} options.selectArrow - makes this arrow the selection
 * @param {(conceptIds: string[]) => void} [options.holdConcepts] - holds the concepts to show, so that a filter that does not match them still draws them (design section 6)
 * @param {() => number} [options.getInsetLeft] - pixels at the left of the canvas that a panel or drawer covers
 * @returns {(affected: { conceptIds: string[], arrowIds: string[] }) => void} reveal
 */
export function useRevealAffectedNodes({
  nodes, visibleConceptIds, visibleArrowIds, select, selectArrow, getInsetLeft = () => 0, holdConcepts = NO_HOLD,
}) {
  const { ydoc } = useYjs();
  const { getViewport, setViewport } = useReactFlow();
  const store = useStoreApi();
  const [pending, setPending] = useState(null);
  const reveal = useCallback((affected) => setPending({ ...affected, since: Date.now() }), []);

  useEffect(() => {
    if (!pending) return undefined;
    const entities = ydoc.getMap('entities');
    const arrows = pending.arrowIds.filter((id) => visibleArrowIds.has(id) && ydoc.getMap('edges').has(id));
    const arrowId = arrows.length === 1 ? arrows[0] : null;
    const arrow = arrowId === null ? null : readGraphRecord(ydoc.getMap('edges').get(arrowId));
    const subjects = arrow ? [arrow.source_concept_uuid, arrow.target_concept_uuid].map(String) : pending.conceptIds;
    const wanted = subjects.filter((id) => visibleConceptIds.has(id) && entities.has(id));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const show = () => {
      setPending(null);
      const targets = wanted.filter((id) => byId.has(id));
      if (targets.length === 0) return;
      if (arrowId === null) select(targets);
      else selectArrow(arrowId);
      const { width, height } = store.getState();
      const viewport = getViewportToReveal({
        bounds: getNodesFlowBounds(targets.map((id) => {
          const record = readGraphRecord(entities.get(id));
          return { position: { x: record.position_x, y: record.position_y }, measured: byId.get(id).measured };
        })),
        viewport: getViewport(),
        size: { width, height },
        insetLeft: getInsetLeft(),
      });
      if (viewport) setViewport(viewport, { duration: 0 });
    };
    if (wanted.every((id) => byId.has(id))) {
      show();
      return undefined;
    }
    // A concept the filter hides has no node: hold it, and its node arrives.
    holdConcepts(wanted.filter((id) => !byId.has(id)));
    const timer = setTimeout(show, Math.max(0, pending.since + NODE_WAIT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [pending, nodes, visibleConceptIds, visibleArrowIds, ydoc, select, selectArrow, getInsetLeft, holdConcepts, getViewport, setViewport, store]);

  return reveal;
}
