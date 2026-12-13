import { editorPath } from '../utils/editorRoutes';

/** The URL carries the filter text in the `filter` search param. */
const FILTER_PARAM = 'filter';

/**
 * @param {URLSearchParams} searchParams
 * @returns {string} the filter text, '' when absent
 */
export function readFilter(searchParams) {
  return searchParams.get(FILTER_PARAM) ?? '';
}

/**
 * Copy of `searchParams` with the filter set; other params are kept.
 * An empty text removes the param.
 * @param {URLSearchParams} searchParams
 * @param {string} text
 * @returns {URLSearchParams}
 */
export function withFilter(searchParams, text) {
  const next = new URLSearchParams(searchParams);
  if (text) next.set(FILTER_PARAM, text);
  else next.delete(FILTER_PARAM);
  return next;
}

/**
 * Editor path of a knowledge base, or of one open concept in it, with the
 * search kept.
 * @param {string} publicSlug
 * @param {string | null | undefined} conceptId
 * @param {string} search '' or '?…'
 * @returns {string}
 */
export function conceptLocation(publicSlug, conceptId, search) {
  return editorPath(publicSlug, conceptId ?? undefined) + (search ?? '');
}
