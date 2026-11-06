import { normalizeEdgeRecord } from './graphRecordNormalizers';
import { getChangedRecordIds, readGraphRecord } from '../yjs/graphRecords';

// One index per document binding. Relationship edits normalize only touched
// Y.Map keys; the array publication preserves every unrelated record object.
export function createEdgeRecordIndex(edgesMap) {
  const records = new Map();
  let snapshot;

  return {
    update(events) {
      if (!snapshot) {
        for (const [key, value] of edgesMap.entries()) {
          const edge = normalizeEdgeRecord(key, readGraphRecord(value));
          if (edge) records.set(key, edge);
        }
      } else if (events) {
        const changedIds = getChangedRecordIds(events, edgesMap);
        if (changedIds.size === 0) return snapshot;
        for (const key of changedIds) {
          const edge = normalizeEdgeRecord(key, readGraphRecord(edgesMap.get(key)));
          if (edge) records.set(key, edge);
          else records.delete(key);
        }
      } else {
        return snapshot;
      }
      snapshot = Array.from(records.values());
      return snapshot;
    },
  };
}
