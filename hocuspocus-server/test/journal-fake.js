export function createJournalFake(backendClient, options = {}) {
  const batches = [];
  const streams = new Map();
  const leases = new Map();
  const checkpoint = { kb_id: 'kb-id', data_epoch: 'epoch', applied_sequence: 0, applied_batch_id: null };
  return {
    batches,
    async recover(kbSlug) {
      const graph = await backendClient.fetchGraph(kbSlug);
      return { ...graph, checkpoint: graph.checkpoint ?? checkpoint, accepted_sequence: streams.get(kbSlug) ?? 0 };
    },
    async accept(kbSlug, base, changes) {
      await options.accept?.(kbSlug, base, changes);
      const changed = ['concepts', 'arrows', 'wikis', 'deleted_concepts', 'deleted_arrows', 'actions', 'inputs']
        .some((key) => Array.isArray(changes[key]) && changes[key].length > 0);
      if (changed) {
        batches.push({ kbSlug, changes: structuredClone(changes) });
        streams.set(kbSlug, (streams.get(kbSlug) ?? 0) + 1);
      }
      return { kb_id: base.kb_id, data_epoch: base.data_epoch, accepted_sequence: streams.get(kbSlug) ?? 0,
        applied_sequence: 0, batch_id: changes.batch_id ?? null, accepted_at: '2026-10-08T12:00:00.000Z' };
    },
    async status() { return { ...checkpoint, accepted_sequence: Math.max(0, ...streams.values()) }; },
    async waitForApplied() {},
    async leases() { return [...leases.values()]; },
    async acquire(slug, kbId, ownershipId) {
      leases.set(ownershipId, { ownership_id: ownershipId, kb_id: kbId, slug });
      return { ownership_id: ownershipId };
    },
    async release(_kbId, ownershipId) { leases.delete(ownershipId); },
    async close() {},
  };
}
