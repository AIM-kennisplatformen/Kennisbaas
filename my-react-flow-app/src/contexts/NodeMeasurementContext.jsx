import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { useOptionalGraphApi } from '@/graph/GraphApiContext';
import { createNodeMeasurementQueue } from '../utils/nodeMeasurementQueue';

const NodeMeasurementContext = createContext(null);

/**
 * Shares one measurement queue per canvas. Cards request a refresh after
 * content the canvas cannot observe changed (subtitles, schema metadata); the
 * queue batches the IDs per frame, asks the canvas to re-measure them and
 * completes each request one frame later, once the new dimensions are applied.
 *
 * The refresh comes from the graph api (`updateNodeInternals`, the
 * `useUpdateNodeInternals` replacement): GraphCanvas re-measures those node
 * hosts and emits `dimensions` changes. Tests may pass `refresh` instead.
 *
 * @param {{ refresh?: (ids: string[]) => void, children: import('react').ReactNode }} props
 */
export function NodeMeasurementProvider({ refresh, children }) {
  const api = useOptionalGraphApi();
  if (!refresh && !api) {
    throw new Error('Node measurement refresh requires a GraphApiProvider or an explicit refresh.');
  }
  // The queue lives as long as the provider: cards' Effects depend on
  // `request`, so a new queue per render would cancel and replay every card's
  // measurement. Read the current refresh when a batch flushes instead.
  const refreshRef = useRef(null);
  refreshRef.current = refresh ?? ((ids) => api.updateNodeInternals(ids));
  const queue = useMemo(() => createNodeMeasurementQueue((ids) => refreshRef.current(ids)), []);
  useEffect(() => () => queue.cancelAll(), [queue]);
  return <NodeMeasurementContext.Provider value={queue.request}>{children}</NodeMeasurementContext.Provider>;
}

// A provider and its hook belong together; Fast Refresh simply remounts here.
// eslint-disable-next-line react-refresh/only-export-components
export function useNodeMeasurementRefresh() {
  const request = useContext(NodeMeasurementContext);
  if (!request) throw new Error('Node measurement refresh requires a canvas measurement provider.');
  return request;
}
