/**
 * Which concepts a filtered map shows, and which of those are "held": shown
 * although they do not match the filter (design section 6).
 *
 * @typedef {object} FilterView
 * @property {string} filterKey  Token the view was computed for. '' means no filter.
 * @property {Set<string>} shownIds  Concepts on the map: matches plus held ones.
 * @property {Set<string>} heldIds  Shown concepts that do not match the filter.
 */

/** @param {Set<string>} a @param {Set<string>} b */
function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * Computes the next filter view from the previous one and the current inputs.
 *
 * Entering is live, leaving is not: while `filterKey` is unchanged a shown
 * concept that stops matching stays, held, and a concept that starts matching
 * appears. A hidden concept that never was shown (a collaborator's new
 * non-matching concept) stays hidden.
 *
 * A changed `filterKey` releases every held concept except the open one and
 * `holdIds`. Refresh is expressed by the caller passing a new `filterKey`
 * token (for example the filter text plus a refresh counter), so this function
 * knows no difference between a filter change, Refresh and reload (`previous`
 * null).
 *
 * Returns `previous` itself when nothing changed, so callers can rely on
 * reference equality.
 *
 * @param {FilterView | null} previous
 * @param {object} input
 * @param {string} input.filterKey  '' means no filter.
 * @param {Set<string>} input.subsetIds  Concepts of the team subset. Everything else is dropped.
 * @param {Set<string>} input.matchIds  Concepts that match the filter.
 * @param {string | null} input.openId  The open concept, never hidden.
 * @param {Set<string>} input.holdIds  Concepts to hold now (created, pasted, shown, restored...).
 * @returns {FilterView}
 */
export function advanceFilterView(previous, { filterKey, subsetIds, matchIds, openId, holdIds }) {
  let shownIds;
  let heldIds = new Set();

  if (filterKey === '') {
    shownIds = new Set(subsetIds);
  } else {
    shownIds = new Set();
    for (const id of subsetIds) {
      if (matchIds.has(id)) {
        shownIds.add(id);
      } else if (isHoldable(id, previous, filterKey, holdIds, openId)) {
        shownIds.add(id);
        heldIds.add(id);
      }
    }
  }

  if (
    previous &&
    previous.filterKey === filterKey &&
    sameSet(previous.shownIds, shownIds) &&
    sameSet(previous.heldIds, heldIds)
  ) {
    return previous;
  }
  return { filterKey, shownIds, heldIds };
}

/**
 * A non-matching concept stays when it was asked for now, is open, or (same
 * filter) was already shown or held.
 */
function isHoldable(id, previous, filterKey, holdIds, openId) {
  if (holdIds.has(id) || id === openId) return true;
  if (!previous || previous.filterKey !== filterKey) return false;
  return previous.shownIds.has(id) || previous.heldIds.has(id);
}
