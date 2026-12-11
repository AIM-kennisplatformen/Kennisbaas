import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSetAtom } from 'jotai';
import { buildFieldCatalogue, prepareQuery } from '../search/fieldCatalogue';
import { advanceFilterView } from '../search/filterView';
import { compileQuery } from '../search/matcher';
import { formatQuery } from '../search/queryLanguage';
import { heldIdsAtom, hiddenNeighboursAtom, holdActionAtom } from '../store/searchAtoms';
import { getVisibleGraphEntities } from '../utils/graphProjection';

const NONE = Object.freeze(new Set());
const NO_NEIGHBOURS = Object.freeze(new Map());

/**
 * Hands the held concepts to the cards, which draw their dashed outline from `isHeldAtomFamily`. Runs inside the
 * Jotai provider that the cards read, which is not where `useMapFilter` is called in the component test renderer.
 *
 * @param {Set<string>} heldIds
 */
export function usePublishHeldIds(heldIds) {
  const setHeldIds = useSetAtom(heldIdsAtom);
  useEffect(() => { setHeldIds(heldIds); }, [heldIds, setHeldIds]);
  useEffect(() => () => setHeldIds(NONE), [setHeldIds]);
}

/**
 * Hands the hidden related concepts (`+N`, design section 7) and the way to hold them to the cards. Runs inside the
 * Jotai provider that the cards read.
 *
 * @param {Map<string, string[]>} hiddenNeighbours
 * @param {(ids: Iterable<string>) => void} holdConcepts
 */
export function usePublishHiddenNeighbours(hiddenNeighbours, holdConcepts) {
  const setHiddenNeighbours = useSetAtom(hiddenNeighboursAtom);
  const setHoldAction = useSetAtom(holdActionAtom);
  useEffect(() => { setHiddenNeighbours(hiddenNeighbours); }, [hiddenNeighbours, setHiddenNeighbours]);
  useEffect(() => { setHoldAction({ holdConcepts }); }, [holdConcepts, setHoldAction]);
  useEffect(() => () => setHiddenNeighbours(NO_NEIGHBOURS), [setHiddenNeighbours]);
}

/**
 * The map's filter (design sections 5, 6 and 9): the applied query, which concepts it shows, and which of those
 * are held although they do not match.
 *
 * The text comes from `source`, so the owner decides where it lives: `App` keeps it in the URL (`?filter=`, every
 * change a history entry), the component test renderer in local state. Everything else follows from the text, the
 * team subset and the entities, and is worked out while rendering: an effect would draw one frame in which an
 * edited concept has already disappeared.
 *
 * While the automatic first layout of a seeded knowledge base is pending (`layoutPending`) nothing is filtered:
 * hiding cards would keep that layout waiting for them forever.
 *
 * Holding is asked for with `holdConcepts`; creation and opening paths call it (implementation step 9). The open
 * concept (`openId`) is never hidden.
 *
 * @param {object} options
 * @param {{ filterText: string, setFilterText: (text: string) => void }} options.source
 * @param {object[]} options.entities  Every concept of the document, as `allEntitiesAtom` holds them.
 * @param {object | null} options.schema
 * @param {boolean} options.schemaReady
 * @param {{ fieldName: string | null, assignedValues: string[] }} options.graphSubset
 * @param {string | null} options.openId  The open concept (CCN).
 * @param {boolean} [options.layoutPending]
 */
export function useMapFilter({ source, entities, schema, schemaReady, graphSubset, openId, layoutPending = false }) {
  const { filterText, setFilterText } = source;
  const catalogue = useMemo(() => buildFieldCatalogue(schema, graphSubset), [schema, graphSubset]);
  const subsetEntities = useMemo(
    () => getVisibleGraphEntities(entities, schemaReady, graphSubset),
    [entities, schemaReady, graphSubset],
  );
  const subsetIds = useMemo(
    () => new Set(subsetEntities.map((entity) => String(entity.concept_uuid))),
    [subsetEntities],
  );

  const terms = useMemo(() => prepareQuery(filterText, catalogue), [filterText, catalogue]);
  const matcher = useMemo(() => compileQuery(terms, catalogue, schema), [terms, catalogue, schema]);
  const problems = matcher.problems;
  const text = useMemo(() => formatQuery(terms), [terms]);
  const active = matcher.active && !layoutPending && schemaReady;
  // A filter is written but the first layout has not finished: it shows in the row, its counts wait.
  const waiting = matcher.active && layoutPending;

  const matchIds = useMemo(() => {
    if (!active) return NONE;
    const ids = new Set();
    for (const entity of subsetEntities) if (matcher.matches(entity)) ids.add(String(entity.concept_uuid));
    return ids;
  }, [active, matcher, subsetEntities]);

  // A new token makes every held concept let go (except the open one); Refresh is a new token.
  const [refreshes, setRefreshes] = useState(0);
  const filterKey = active ? `${text}\u0000${refreshes}` : '';
  const [pendingHolds, setPendingHolds] = useState(NONE);
  const [view, setView] = useState(null);

  const next = advanceFilterView(view, { filterKey, subsetIds, matchIds, openId, holdIds: pendingHolds });
  // A hold for a concept that is not in the subset yet (just created) waits until it is.
  const unconsumed = pendingHolds.size === 0 ? NONE : new Set([...pendingHolds].filter((id) => !subsetIds.has(id)));
  if (unconsumed.size !== pendingHolds.size) setPendingHolds(unconsumed);
  if (next !== view) setView(next);

  const holdConcepts = useCallback((ids) => {
    setPendingHolds((current) => {
      const wanted = [...ids].map(String).filter((id) => !current.has(id));
      return wanted.length === 0 ? current : new Set([...current, ...wanted]);
    });
  }, []);
  const refresh = useCallback(() => setRefreshes((count) => count + 1), []);
  const setFilter = useCallback((value) => setFilterText(value), [setFilterText]);
  const clear = useCallback(() => setFilterText(''), [setFilterText]);

  const { shownIds, heldIds } = next;
  return useMemo(() => ({
    filterText: text,
    terms,
    problems,
    active,
    waiting,
    catalogue,
    subsetEntities,
    subsetIds,
    matchIds,
    shownIds,
    heldIds,
    holdConcepts,
    refresh,
    clear,
    setFilter,
  }), [text, terms, problems, active, waiting, catalogue, subsetEntities, subsetIds, matchIds, shownIds, heldIds,
    holdConcepts, refresh, clear, setFilter]);
}
