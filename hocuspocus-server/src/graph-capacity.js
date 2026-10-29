import * as Y from 'yjs';

export const MAX_GRAPH_RECORDS = 10_000;
export const GRAPH_LIMIT_CLOSE_REASON = 'GRAPH_LIMIT_EXCEEDED';

export function assertGraphCapacity(count) {
  if (count > MAX_GRAPH_RECORDS) {
    throw Object.assign(new Error('A knowledgebase can contain at most 10,000 nodes and edges combined.'), {
      code: 4205,
      reason: GRAPH_LIMIT_CLOSE_REASON,
    });
  }
}

function mayAddRecord(document, item) {
  if (!(item instanceof Y.Item)) return false;
  let { parent, parentSub } = item;
  if (parent === null) {
    // Yjs omits the parent/key on overwrites and references the previous item.
    const origin = item.origin ?? item.rightOrigin;
    const last = origin && document.store.clients.get(origin.client)?.at(-1);
    if (!last || last.id.clock + last.length <= origin.clock) return true;
    ({ parent, parentSub } = Y.getItem(document.store, origin));
  }
  for (const name of ['entities', 'edges']) {
    const map = document.getMap(name);
    if (parent === name || parent === map) return !map.has(parentSub);
  }
  return false;
}

function validateUpdate(document, payload) {
  const count = document.getMap('entities').size + document.getMap('edges').size;
  const { structs } = Y.decodeUpdate(payload);
  if (!document.store.pendingStructs) {
    // Every added map key needs at least one struct. Ordinary edits do not
    // clone the document, including position/wiki edits at the capacity limit.
    if (count + structs.length <= MAX_GRAPH_RECORDS) return;
    if (!structs.some((item) => mayAddRecord(document, item))) return;
  }
  // Only potentially overflowing additions (or unresolved dependencies) need
  // exact CRDT evaluation. This also permits same-update delete + replacement.
  const candidate = new Y.Doc();
  try {
    candidate.getMap('entities');
    candidate.getMap('edges');
    Y.applyUpdate(candidate, Y.encodeStateAsUpdate(document));
    Y.applyUpdate(candidate, payload);
    assertGraphCapacity(candidate.getMap('entities').size + candidate.getMap('edges').size);
  } finally {
    candidate.destroy();
  }
}

export function createGraphCapacityGuard() {
  const tails = new WeakMap();
  const releases = new WeakMap();
  return {
    async beforeHandleMessage({ document, connection }) {
      // beforeSync is awaited before Hocuspocus applies the update. Serialize
      // that check/apply window across connections, not just within one socket.
      const previous = tails.get(document);
      const next = Promise.withResolvers();
      tails.set(document, next.promise);
      releases.set(connection, next.resolve);
      await previous;
    },
    afterHandleMessage({ connection }) {
      releases.get(connection)?.();
      releases.delete(connection);
    },
    beforeSync({ document, type, payload }) {
      if (type === 1 || type === 2) validateUpdate(document, payload);
    },
  };
}
