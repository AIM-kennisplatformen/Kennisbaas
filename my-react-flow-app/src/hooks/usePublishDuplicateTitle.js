import { useEffect, useRef } from 'react';
import { useSetAtom } from 'jotai';
import { findHiddenWithTitle } from '../search/duplicateTitle';
import { duplicateTitleAtom, hiddenTitleLookupAtom } from '../store/duplicateTitleAtoms';

/**
 * Hands the commit points of a title the means to ask which concept the filter hides under that title, and clears
 * the message of the filter row when the filter changes (design section 8). Runs inside the Jotai provider that the
 * cards read.
 *
 * One lookup is published once and reads the latest filter when it is called, so editing a concept writes nothing
 * to the store.
 *
 * @param {ReturnType<import('./useMapFilter').useMapFilter>} filter
 */
export function usePublishDuplicateTitle(filter) {
  const { active, filterText, subsetEntities, shownIds } = filter;
  const setLookup = useSetAtom(hiddenTitleLookupAtom);
  const setMessage = useSetAtom(duplicateTitleAtom);

  const latest = useRef({ active, subsetEntities, shownIds });
  useEffect(() => { latest.current = { active, subsetEntities, shownIds }; });

  useEffect(() => {
    setLookup(() => (title, exceptId) => {
      const { active: filtering, subsetEntities: entities, shownIds: shown } = latest.current;
      return filtering ? findHiddenWithTitle(entities, shown, title, exceptId) : null;
    });
    return () => { setLookup(null); setMessage(null); };
  }, [setLookup, setMessage]);

  useEffect(() => { setMessage(null); }, [filterText, setMessage]);
}
