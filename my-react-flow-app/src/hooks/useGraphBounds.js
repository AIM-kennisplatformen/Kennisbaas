import { useRef } from 'react';
import { createGraphGeometryIndex } from '../utils/graphGeometryIndex';

/** Exact live bounds and multi-selection for this canvas's controlled nodes. */
export function useGraphBounds(nodes) {
  const indexRef = useRef(null);
  if (indexRef.current === null) indexRef.current = createGraphGeometryIndex();
  return indexRef.current.update(nodes);
}
