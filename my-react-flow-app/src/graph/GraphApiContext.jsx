import { createContext, useContext, useMemo } from 'react';
import { createGraphApi } from './graphApi';

/**
 * Graph API context — the `useReactFlow()` replacement (see
 * plans/g6-port-contract.md §7).
 *
 * `GraphApiProvider` wraps a room the way `ReactFlowProvider` did, so hooks
 * above and beside `GraphCanvas` can reach the viewport and coordinate helpers.
 * `GraphCanvas` attaches its live G6 instance to the api on mount and detaches
 * on unmount; before attach the api answers with identity values.
 */
const GraphApiContext = createContext(null);

export function GraphApiProvider({ api: providedApi = null, children }) {
  const api = useMemo(() => providedApi ?? createGraphApi(), [providedApi]);
  return <GraphApiContext.Provider value={api}>{children}</GraphApiContext.Provider>;
}

// A provider and its hooks belong together; Fast Refresh simply remounts here.
// eslint-disable-next-line react-refresh/only-export-components
export function useGraphApi() {
  const api = useContext(GraphApiContext);
  if (!api) {
    throw new Error('useGraphApi requires a GraphApiProvider ancestor.');
  }
  return api;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useOptionalGraphApi() {
  return useContext(GraphApiContext);
}

export { GraphApiContext };
