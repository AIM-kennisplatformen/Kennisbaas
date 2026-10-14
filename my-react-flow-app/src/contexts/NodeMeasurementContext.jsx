import { createContext, useContext, useEffect, useMemo } from 'react';
import { useUpdateNodeInternals } from '@xyflow/react';
import { createNodeMeasurementQueue } from '../utils/nodeMeasurementQueue';

const NodeMeasurementContext = createContext(null);

export function NodeMeasurementProvider({ children }) {
  const updateNodeInternals = useUpdateNodeInternals();
  const queue = useMemo(() => createNodeMeasurementQueue(updateNodeInternals), [updateNodeInternals]);
  useEffect(() => () => queue.cancelAll(), [queue]);
  return <NodeMeasurementContext.Provider value={queue.request}>{children}</NodeMeasurementContext.Provider>;
}

export function useNodeMeasurementRefresh() {
  const request = useContext(NodeMeasurementContext);
  if (!request) throw new Error('Node measurement refresh requires a canvas measurement provider.');
  return request;
}
