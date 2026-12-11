/**
 * Duplicate titles under a filter (design section 8). Pure.
 */

/** The title of a concept that has not been named yet; many concepts may carry it. */
const PLACEHOLDER_TITLE = '????';

const normalize = (title) => String(title ?? '').trim().toLowerCase();

/**
 * The concept that the filter hides and that has this title, ignoring case and surrounding spaces.
 *
 * @param {Array<{ concept_uuid: string | number, label?: string }>} subsetEntities  The concepts of the team subset.
 * @param {Set<string>} shownIds  The concepts the filter shows.
 * @param {string} title  The title that was committed.
 * @param {string | number} exceptId  The concept that was named.
 * @returns {{ id: string, title: string } | null}
 */
export function findHiddenWithTitle(subsetEntities, shownIds, title, exceptId) {
  const wanted = normalize(title);
  if (wanted === '' || wanted === PLACEHOLDER_TITLE) return null;
  for (const entity of subsetEntities) {
    const id = String(entity.concept_uuid);
    if (id === String(exceptId) || shownIds.has(id)) continue;
    if (normalize(entity.label) === wanted) return { id, title: String(entity.label).trim() };
  }
  return null;
}
