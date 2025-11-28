import { useMemo } from 'react';
import { useKnowledgeGraph } from '../contexts/KnowledgeGraphContext';
import { getUnfinishedNodes } from '../utils/nodeValidation';

/**
 * Custom hook that returns unfinished nodes from the knowledge graph.
 * @returns {Object} Object containing unfinishedNodes array and count
 */
export function useUnfinishedNodes() {
  const { entities } = useKnowledgeGraph();
  
  const unfinishedNodes = useMemo(() => {
    return getUnfinishedNodes(entities);
  }, [entities]);
  
  return {
    unfinishedNodes,
    count: unfinishedNodes.length
  };
}