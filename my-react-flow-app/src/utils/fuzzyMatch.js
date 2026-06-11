import fuzzysort from 'fuzzysort';

/**
 * Fuzzy matching for the wiki-link autocomplete (D-9: local client-side search),
 * backed by the `fuzzysort` library. Thin wrappers keep the rest of the app
 * decoupled from the library's API.
 */

/**
 * Filter and rank a list of items by fuzzy match against a query.
 *
 * @template T
 * @param {T[]} items - Items to filter.
 * @param {string} query - Search input.
 * @param {(item: T) => string} getText - Extract the searchable text from an item.
 * @param {number} [limit] - Maximum number of results to return.
 * @returns {T[]} Matching items, best match first.
 */
export function fuzzyFilter(items, query, getText, limit = Infinity) {
  if (!Array.isArray(items)) {
    return [];
  }

  const trimmedQuery = typeof query === 'string' ? query.trim() : '';

  // Empty query -> return everything, ordered alphabetically for stability.
  if (trimmedQuery.length === 0) {
    return [...items].sort((a, b) => getText(a).localeCompare(getText(b)));
  }

  const results = fuzzysort.go(trimmedQuery, items, {
    key: getText,
    limit: Number.isFinite(limit) ? limit : undefined,
    threshold: -10000,
  });

  return results.map((result) => result.obj);
}

/**
 * Compute the indices in `text` that matched `query`, used to bold the matched
 * characters in the UI. Returns sorted, unique indices into `text`.
 *
 * @param {string} text - The candidate string.
 * @param {string} query - The user's search input.
 * @returns {number[]} Matched indices into `text`.
 */
export function fuzzyMatchIndices(text, query) {
  const safeText = typeof text === 'string' ? text : '';
  const safeQuery = typeof query === 'string' ? query.trim() : '';

  if (safeQuery.length === 0 || safeText.length === 0) {
    return [];
  }

  const result = fuzzysort.single(safeQuery, safeText);

  if (!result) {
    return [];
  }

  // fuzzysort exposes matched indexes via `.indexes` (array-like). Normalise to
  // a plain, sorted, integer array.
  const rawIndexes = result.indexes ?? [];
  const indices = Array.from(rawIndexes, (value) => Number(value)).filter((value) => Number.isInteger(value));
  indices.sort((a, b) => a - b);
  return indices;
}
