const MAX_ATTEMPTS = 3;

function isOpaqueId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

/**
 * The export API's receipt for the editor's current state, or `null` when the
 * cached server acceptance no longer describes it: another document or room
 * generation, an edit after the accepted revision, or a transport that has
 * unreceived input it cannot hold.
 *
 * @param {{ context: object|null, cached: object|null, revision: number, hasCapacity: boolean }} snapshot
 */
export function exactAcceptanceReceipt({ context, cached, revision, hasCapacity }) {
  const receipt = cached?.receipt;
  if (!context || !cached || !hasCapacity
    || cached.document !== context.document
    || cached.generation !== context.generation
    || cached.revision !== revision
    || !isOpaqueId(context.generation)
    || receipt?.status !== 'ok'
    || !isOpaqueId(receipt.kb_id)
    || !isOpaqueId(receipt.data_epoch)
    || !Number.isSafeInteger(receipt.accepted_sequence) || receipt.accepted_sequence < 0) {
    return null;
  }
  return {
    kb_id: receipt.kb_id,
    data_epoch: receipt.data_epoch,
    accepted_sequence: receipt.accepted_sequence,
    room_generation: context.generation,
  };
}

/**
 * Flush pending edits and wait for acceptance, then return the exact receipt.
 * An edit that lands while waiting triggers another acceptance (a few times at
 * most); the older receipt is never returned. `current()` re-reads the live
 * provider state, or `null` when the room is not current.
 */
export async function awaitExactAcceptanceReceipt({ confirm, current, attempts = MAX_ATTEMPTS }) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const before = current();
    if (!before) return null;
    if (!(await confirm())) return null;
    const after = current();
    if (!after || after.context !== before.context) return null;
    const receipt = exactAcceptanceReceipt(after);
    if (receipt) return receipt;
  }
  return null;
}

/** Whether a receipt belongs to the knowledgebase and room generation the caller started from. */
export function receiptMatchesRoom(receipt, { kbId, roomGeneration }) {
  return Boolean(receipt) && Boolean(kbId) && Boolean(roomGeneration)
    && receipt.kb_id === kbId && receipt.room_generation === roomGeneration;
}
