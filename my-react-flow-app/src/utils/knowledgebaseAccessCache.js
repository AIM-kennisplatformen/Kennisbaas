// In-memory cache for `GET /registry/knowledgebases/my-access` (issue #98).
//
// The KB/team switcher popover (`SwitchList` in `IdentityPanel.jsx`) mounts
// fresh every time it opens (Radix `Popover` only renders its content while
// open), so without a cache every open shows a "Loading…" state even when the
// same data was fetched moments ago. This module lets the switcher render the
// last-known groups synchronously on open, then kick a background refresh.
//
// Scoping: keyed by the signed-in user's id (`sub` claim of the user token, see
// `authSession.js`). A read only returns data when the caller's userId matches
// the cache's userId, so a different signed-in user never sees another user's
// cached choices even if `clear()` were skipped somewhere. `authSession.js`
// additionally calls `clear()` from `setStoredUserToken`/`clearStoredUserToken`
// so the cache is dropped promptly on every login and logout, not just left to
// the lazy key-mismatch check.
//
// Invalidation TODO (documented deviation — see PR description): there is no
// event bus yet for "team membership changed", "team assigned/unassigned to a
// KB", or "knowledgebase created/renamed/deleted" while the switcher is open in
// another tab/session. When such an event source exists, call `clear()` (or a
// more targeted invalidation) from its handler. For now the cache is at most as
// stale as one background refresh cycle (i.e. until the switcher is next
// opened), which is an acceptable interim tradeoff.

let cache = null; // { userId: string, groups: unknown[] } | null

/**
 * Returns the cached `/my-access` groups for `userId`, or `null` when there is
 * no cache or it belongs to a different user.
 */
export function getCachedKnowledgebaseAccess(userId) {
  if (!userId || !cache || cache.userId !== userId) {
    return null;
  }
  return cache.groups;
}

/** Store the latest successful `/my-access` groups for `userId`. */
export function setCachedKnowledgebaseAccess(userId, groups) {
  if (!userId) {
    return;
  }
  cache = { userId, groups };
}

/** Drop the cache entirely. Called on logout and on every new login. */
export function clearKnowledgebaseAccessCache() {
  cache = null;
}
