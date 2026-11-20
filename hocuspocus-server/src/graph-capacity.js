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

function hasCausalDependencies(document, { structs, ds }) {
  const clocks = new Map();
  for (const item of structs) {
    const clock = clocks.get(item.id.client) ?? Y.getState(document.store, item.id.client);
    if (item.id.clock > clock) return false;
    if (item instanceof Y.Skip) {
      if (item.id.clock + item.length > clock) return false;
    } else {
      clocks.set(item.id.client, Math.max(clock, item.id.clock + item.length));
    }
  }
  const exists = (id) => !(id instanceof Y.ID)
    || id.clock < (clocks.get(id.client) ?? Y.getState(document.store, id.client));
  for (const item of structs) {
    if (item instanceof Y.Item && (!exists(item.origin) || !exists(item.rightOrigin) || !exists(item.parent))) return false;
  }
  for (const [client, ranges] of ds.clients) {
    const clock = clocks.get(client) ?? Y.getState(document.store, client);
    if (ranges.some((range) => range.clock + range.len > clock)) return false;
  }
  return true;
}

function validateUpdate(document, payload, requireCausalDependencies) {
  const count = document.getMap('entities').size + document.getMap('edges').size;
  const decoded = Y.decodeUpdate(payload);
  // A wrapped command must integrate now, not apply deletions while its
  // structs wait for an earlier update and lose their command boundary.
  if (requireCausalDependencies && !hasCausalDependencies(document, decoded)) {
    throw Object.assign(new Error('Graph command requires its causal predecessors.'), {
      code: 'INVALID_REQUEST', reason: 'INVALID_REQUEST',
    });
  }
  const { structs } = decoded;
  if (!document.store.pendingStructs) {
    // Every added map key needs at least one struct. Ordinary edits do not
    // clone the document, including position/wiki edits at the capacity limit.
    if (count + structs.length <= MAX_GRAPH_RECORDS) return decoded;
    if (!structs.some((item) => mayAddRecord(document, item))) return decoded;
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
    return decoded;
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
    beforeSync({ document, type, payload, requireCausalDependencies = false }) {
      if (type === 1 || type === 2) return validateUpdate(document, payload, requireCausalDependencies);
    },
  };
}
