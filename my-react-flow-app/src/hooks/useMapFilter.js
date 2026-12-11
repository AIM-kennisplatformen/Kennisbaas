import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSetAtom } from 'jotai';
import { buildFieldCatalogue, prepareQuery } from '../search/fieldCatalogue';
import { advanceFilterView } from '../search/filterView';
import { compileQuery } from '../search/matcher';
import { formatQuery } from '../search/queryLanguage';
import { heldIdsAtom, hiddenNeighboursAtom, neighbourRevealActionAtom, revealedNeighboursAtom } from '../store/searchAtoms';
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

/** Publish each card's two badge states from the map's current filter. */
export function usePublishHiddenNeighbours(hiddenNeighbours, { revealedNeighbours, setNeighbourReveal }) {
  const setHidden = useSetAtom(hiddenNeighboursAtom);
  const setRevealed = useSetAtom(revealedNeighboursAtom);
  const setAction = useSetAtom(neighbourRevealActionAtom);
  useEffect(() => { setHidden(hiddenNeighbours); }, [hiddenNeighbours, setHidden]);
  useEffect(() => { setRevealed(revealedNeighbours); }, [revealedNeighbours, setRevealed]);
  useEffect(() => { setAction({ setNeighbourReveal }); }, [setNeighbourReveal, setAction]);
  useEffect(() => () => {
    setHidden(NO_NEIGHBOURS);
    setRevealed(NO_NEIGHBOURS);
  }, [setHidden, setRevealed]);
}

// Badge reveals are temporary, not part of the filter's persistent holds.
// Only retain reveal groups whose source card is still reachable from the base map.
function withNeighbourReveals(base, groups, subsetIds) {
  if (groups.size === 0) return { shownIds: base.shownIds, heldIds: base.heldIds, revealedNeighbours: groups };
  const shownIds = new Set(base.shownIds);
  const heldIds = new Set(base.heldIds);
  const revealedNeighbours = new Map();
  const reachable = [...groups.keys()].filter((id) => shownIds.has(id));
  let trimmed = false;
  for (const source of reachable) {
    const targets = groups.get(source);
    const eligible = (id) => subsetIds.has(id) && !base.shownIds.has(id);
    const ids = targets.every(eligible) ? targets : targets.filter(eligible);
    if (ids !== targets) trimmed = true;
    if (ids.length === 0) continue;
    revealedNeighbours.set(source, ids);
    for (const id of ids) {
      if (shownIds.has(id)) continue;
      shownIds.add(id);
      heldIds.add(id);
      if (groups.has(id)) reachable.push(id);
    }
  }
  if (revealedNeighbours.size === 0) return { shownIds: base.shownIds, heldIds: base.heldIds, revealedNeighbours: NO_NEIGHBOURS };
  return {
    shownIds,
    heldIds,
    revealedNeighbours: !trimmed && revealedNeighbours.size === groups.size ? groups : revealedNeighbours,
  };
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
  const [reveals, setReveals] = useState(NO_NEIGHBOURS);

  const next = advanceFilterView(view, { filterKey, subsetIds, matchIds, openId, holdIds: pendingHolds });
  // A hold for a concept that is not in the subset yet (just created) waits until it is.
  const unconsumed = pendingHolds.size === 0 ? NONE : new Set([...pendingHolds].filter((id) => !subsetIds.has(id)));
  if (unconsumed.size !== pendingHolds.size) setPendingHolds(unconsumed);
  if (next !== view) setView(next);
  const activeReveals = view?.filterKey === filterKey ? reveals : NO_NEIGHBOURS;
  const { shownIds, heldIds, revealedNeighbours } = useMemo(
    () => withNeighbourReveals(next, activeReveals, subsetIds), [next, activeReveals, subsetIds],
  );
  if (revealedNeighbours !== reveals) setReveals(revealedNeighbours);

  const setNeighbourReveal = useCallback((sourceId, ids) => {
    setReveals((current) => {
      const next = new Map(current);
      if (ids === null) next.delete(sourceId);
      else next.set(sourceId, ids);
      return next.size === 0 ? NO_NEIGHBOURS : next;
    });
  }, []);

  const holdConcepts = useCallback((ids) => {
    setPendingHolds((current) => {
      const wanted = [...ids].map(String).filter((id) => !current.has(id));
      return wanted.length === 0 ? current : new Set([...current, ...wanted]);
    });
  }, []);
  const refresh = useCallback(() => setRefreshes((count) => count + 1), []);
  const setFilter = useCallback((value) => setFilterText(value), [setFilterText]);
  const clear = useCallback(() => setFilterText(''), [setFilterText]);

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
    revealedNeighbours,
    setNeighbourReveal,
    holdConcepts,
    refresh,
    clear,
    setFilter,
  }), [text, terms, problems, active, waiting, catalogue, subsetEntities, subsetIds, matchIds, shownIds, heldIds,
    revealedNeighbours, setNeighbourReveal, holdConcepts, refresh, clear, setFilter]);
}
