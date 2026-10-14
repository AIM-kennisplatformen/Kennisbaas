import { normalizeEdgeRecord } from './graphRecordNormalizers';

// One index per document binding. Relationship edits normalize only touched
// Y.Map keys; the array publication preserves every unrelated record object.
export function createEdgeRecordIndex(edgesMap) {
  const records = new Map();
  let snapshot;

  return {
    update(event) {
      if (!snapshot) {
        for (const [key, value] of edgesMap.entries()) {
          const edge = normalizeEdgeRecord(key, value);
          if (edge) records.set(key, edge);
        }
      } else if (event) {
        for (const key of event.changes.keys.keys()) {
          const edge = normalizeEdgeRecord(key, edgesMap.get(key));
          if (edge) records.set(key, edge);
          else records.delete(key);
        }
        if (event.changes.keys.size === 0) return snapshot;
      } else {
        return snapshot;
      }
      snapshot = Array.from(records.values());
      return snapshot;
    },
  };
}
