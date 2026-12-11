import { useCallback, useEffect, useState } from 'react';

/** How long a held concept waits for its card before the request is dropped. */
const CARD_WAIT_MS = 2000;

/**
 * The one path by which a wiki link, the to-do list, the Changes drawer or the route opens a concept (design
 * section 6): a concept whose card is on the map opens at once; one that the filter hides is held first and opens
 * when its card appears; one outside the team subset opens nothing.
 *
 * `openers` holds what opening means for each caller, keyed by name. It is read when the card is there, not when
 * the request was made, so the opener sees the graph with the new card in it.
 *
 * @param {object} options
 * @param {(id: string) => object | undefined} options.getNode  The canvas node of a concept, when it has a card.
 * @param {Object[]} options.nodes  The canvas nodes; a change is what lets a waiting request find its card.
 * @param {Set<string>} options.subsetIds  The concepts the team may see.
 * @param {(ids: string[]) => void} options.holdConcepts
 * @param {{ current: Record<string, (node: object, arg?: unknown) => void> }} options.openersRef
 * @returns {(conceptId: string, kind: string, arg?: unknown) => boolean} `openWhenPresent`; false when the concept is
 *   neither on the map nor in the subset, so nothing will open.
 */
export function useOpenWhenPresent({ getNode, nodes, subsetIds, holdConcepts, openersRef }) {
  const [pending, setPending] = useState(null);

  useEffect(() => {
    if (!pending) return undefined;
    const node = getNode(pending.id);
    if (node) {
      setPending(null);
      openersRef.current[pending.kind](node, pending.arg);
      return undefined;
    }
    const timer = setTimeout(() => setPending(null), CARD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [pending, nodes, getNode, openersRef]);

  return useCallback((conceptId, kind, arg) => {
    const id = String(conceptId);
    const node = getNode(id);
    if (node) {
      setPending(null);
      openersRef.current[kind](node, arg);
      return true;
    }
    if (!subsetIds.has(id)) return false;
    holdConcepts([id]);
    setPending({ id, kind, arg });
    return true;
  }, [getNode, holdConcepts, openersRef, subsetIds]);
}
