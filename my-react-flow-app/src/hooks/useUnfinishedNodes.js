import { useAtomValue } from 'jotai';
import { unfinishedNodesAtom, unfinishedCountAtom } from '../store/knowledgeGraphAtoms';

/**
 * Custom hook that returns unfinished nodes from the knowledge graph.
 * Uses Jotai atoms for fine-grained reactivity.
 * @returns {Object} Object containing unfinishedNodes array and count
 */
export function useUnfinishedNodes() {
  const unfinishedNodes = useAtomValue(unfinishedNodesAtom);
  const count = useAtomValue(unfinishedCountAtom);

  return {
    unfinishedNodes,
    count
  };
}