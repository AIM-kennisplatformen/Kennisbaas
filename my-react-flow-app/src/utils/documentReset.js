/**
 * Policy for the room reloads that a STALE_DOCUMENT close forces on us.
 *
 * The server rejects a Y.Doc that no longer matches a freshly loaded room, and
 * the only cure is to remount the room around a new document. That is a loop
 * waiting to happen — every reload can be rejected again — so the policy lives
 * here, where the budget and the remount key can be checked without standing up
 * a collaboration server.
 */

/**
 * How often the server may reject this browser's document before we stop
 * reloading. Two covers the legitimate cases (a reconnect after the room was
 * unloaded, and one racing retry); beyond that another reload will not help.
 */
export const MAX_DOCUMENT_RESETS = 2;

export function createDocumentResetState(slug) {
  return { slug, generation: 0, consecutiveFailures: 0 };
}

export function reduceDocumentResetState(state, event) {
  switch (event.type) {
    case 'stale':
      return {
        ...state,
        generation: state.generation + 1,
        consecutiveFailures: state.consecutiveFailures + 1,
      };
    case 'synced':
    case 'retry':
      return { ...state, consecutiveFailures: 0 };
    case 'slug':
      return event.slug === state.slug
        ? state
        : { ...state, slug: event.slug, consecutiveFailures: 0 };
    default:
      return state;
  }
}

/**
 * Whether we have reloaded so often that we should stop and tell the user
 * instead of trying again.
 *
 * @param {number} resetCount - resets performed so far.
 * @returns {boolean}
 */
export function hasExceededResetBudget(resetCount) {
  return resetCount > MAX_DOCUMENT_RESETS;
}

/**
 * React key for the room. It has to change on every reset, because that is what
 * unmounts the old subtree and gives the next attempt a fresh Y.Doc.
 *
 * @param {string} slug - knowledgebase slug.
 * @param {number} resetCount - resets performed so far.
 * @returns {string}
 */
export function roomDocumentKey(slug, resetCount) {
  return `${slug}:${resetCount}`;
}
