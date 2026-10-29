export const MAX_GRAPH_RECORDS = 10_000;
export const GRAPH_CAPACITY_MESSAGE = 'This knowledgebase can contain at most 10,000 nodes and edges combined. Delete a node or edge before adding more.';

export function canAddGraphRecords(document, entityIds = [], edgeIds = []) {
  if (!document) return false;
  const entities = document.getMap('entities');
  const edges = document.getMap('edges');
  const addedEntities = new Set(entityIds.map(String));
  const addedEdges = new Set(edgeIds.map(String));
  let count = entities.size + edges.size;
  for (const id of addedEntities) if (!entities.has(id)) count += 1;
  for (const id of addedEdges) if (!edges.has(id)) count += 1;
  return count <= MAX_GRAPH_RECORDS;
}
