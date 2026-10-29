import { useEffect, useRef } from 'react';
import { useGraphApi } from './GraphApiContext';

/**
 * Run `callback(viewport)` after every viewport transform of the attached
 * canvas. The `useOnViewportChange({ onChange })` replacement
 * (plans/g6-port-contract.md §7).
 */
export function useViewportChange(callback) {
  const api = useGraphApi();
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  useEffect(() => api.onViewportChange((viewport) => callbackRef.current?.(viewport)), [api]);
}
