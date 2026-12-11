import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReactFlow, useStoreApi } from '@xyflow/react';
import { useAtom, useSetAtom } from 'jotai';
import { CMD_SEARCH_FOCUS } from '../commands/searchCommands';
import { canonicalizeTerms, prepareQuery } from '../search/fieldCatalogue';
import { compileQuery } from '../search/matcher';
import { formatQuery } from '../search/queryLanguage';
import { fieldsHolding, suggestConcepts, suggestKeys, suggestValues } from '../search/suggestions';
import { draftChipsAtom, draftTextAtom, hitIdsAtom } from '../store/searchAtoms';
import { getNodesFlowBounds, getViewportToReveal } from '../utils/flowLayoutGeometry';
import { applyNodesSelection } from '../utils/flowNodeChanges';
import { shouldFocusSearch } from '../help/helpShortcut';
import { draftText, readToken, settleDraft } from '../utils/searchDraft';

const NONE = Object.freeze(new Set());
const KEY_LIMIT = 8;
const HOLDING_LIMIT = 6;
const VALUE_LIMIT = 40;
/** How long a concept that is held or created waits for its card before the request is dropped. */
const CARD_WAIT_MS = 2000;

function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * `/` puts the cursor in the search box: dispatches `search.focus` for a press on the map or the page, and
 * cancels the browser's default (Firefox opens Quick Find). The guard is `shouldFocusSearch`.
 *
 * @param {(commandId: string) => unknown} dispatch
 */
export function useSearchShortcut(dispatch) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (!shouldFocusSearch(event)) return;
      event.preventDefault();
      dispatch(CMD_SEARCH_FOCUS);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispatch]);
}

/**
 * The search box's wiring (design section 4), mounted by `App` and by the component test renderer alike: the
 * draft (finished terms as chips, the text being typed), the concepts it matches (the card's ring), the
 * suggestions for what is being typed, and the four things a query can do: highlight, select, go to a concept,
 * show only. Nothing here hides a concept except `showOnly`, which hands the draft to the filter.
 *
 * Runs inside the React Flow provider, the Yjs context and a Jotai provider.
 *
 * @param {object} options
 * @param {ReturnType<import('./useMapFilter').useMapFilter>} options.filter
 * @param {{ current: HTMLInputElement | null }} options.inputRef  The search box's input; `search.focus` puts the cursor in it.
 * @param {object | null} options.schema
 * @param {Object[]} options.nodes  The canvas nodes; a change is what lets a waiting request find its card.
 * @param {(update: (nodes: Object[]) => Object[]) => void} options.setNodes
 * @param {() => void} options.clearArrowSelection  An arrow selection must not outlive a new node selection.
 * @param {(conceptId: string) => void} options.openConcept  Opens the concept and brings it into view; its card exists.
 * @param {() => number} options.getInsetLeft  Pixels at the left of the canvas that a panel or drawer covers.
 */
export function useMapSearch({ filter, inputRef, schema, nodes, setNodes, clearArrowSelection, openConcept, getInsetLeft }) {
  const { getNode, getViewport, setViewport } = useReactFlow();
  const flowStore = useStoreApi();
  const [chips, setChips] = useAtom(draftChipsAtom);
  const [text, setTextAtom] = useAtom(draftTextAtom);
  const setHitIds = useSetAtom(hitIdsAtom);
  const { catalogue, subsetEntities, shownIds, holdConcepts, setFilter, terms: filterTerms } = filter;

  const shownEntities = useMemo(
    () => (shownIds.size === subsetEntities.length
      ? subsetEntities
      : subsetEntities.filter((entity) => shownIds.has(String(entity.concept_uuid)))),
    [shownIds, subsetEntities],
  );

  const query = useMemo(() => {
    const terms = prepareQuery(draftText(chips, text), catalogue);
    return { terms, matcher: compileQuery(terms, catalogue, schema) };
  }, [chips, text, catalogue, schema]);

  const { hitIds, hiddenMatchIds } = useMemo(() => {
    if (!query.matcher.active) return { hitIds: NONE, hiddenMatchIds: [] };
    const hits = new Set();
    const hidden = [];
    for (const entity of subsetEntities) {
      const id = String(entity.concept_uuid);
      if (!query.matcher.matches(entity)) continue;
      if (shownIds.has(id)) hits.add(id);
      else hidden.push(id);
    }
    return { hitIds: hits, hiddenMatchIds: hidden };
  }, [query, subsetEntities, shownIds]);

  // Publish the hits for the cards. An unchanged set keeps its identity, so typing on does not touch the cards.
  const publishedRef = useRef(NONE);
  useEffect(() => {
    if (sameSet(publishedRef.current, hitIds)) return;
    publishedRef.current = hitIds;
    setHitIds(hitIds);
  }, [hitIds, setHitIds]);
  useEffect(() => () => setHitIds(NONE), [setHitIds]);

  const token = useMemo(() => readToken(text), [text]);

  const suggestions = useMemo(() => {
    const empty = { keys: [], values: [], concepts: [], holding: [] };
    if (token.kind === 'value') {
      const earlier = prepareQuery(draftText(chips, token.head), catalogue);
      const values = suggestValues(token.key, earlier, shownEntities, catalogue, schema, token.prefix)
        .slice(0, VALUE_LIMIT);
      return { ...empty, values };
    }
    if (token.kind === 'start') return { ...empty, keys: suggestKeys(catalogue, '') };
    const keys = suggestKeys(catalogue, token.word).slice(0, KEY_LIMIT);
    if (token.negated) return { ...empty, keys };
    const concepts = suggestConcepts(token.word, subsetEntities).map((entity) => ({
      entity, hidden: !shownIds.has(String(entity.concept_uuid)),
    }));
    const holding = fieldsHolding(token.word, shownEntities, catalogue, schema).slice(0, HOLDING_LIMIT);
    return { keys, values: [], concepts, holding };
  }, [token, chips, catalogue, schema, shownEntities, subsetEntities, shownIds]);

  const setText = useCallback((value) => {
    const settled = settleDraft(chips, value, catalogue);
    if (settled.chips !== chips) setChips(settled.chips);
    setTextAtom(settled.text);
  }, [chips, catalogue, setChips, setTextAtom]);

  const removeChip = useCallback((index) => setChips(chips.filter((_, at) => at !== index)), [chips, setChips]);

  /** Turns a chip back into text, so that its value can be edited. */
  const editChip = useCallback((index) => {
    const chip = chips[index];
    setChips(chips.filter((_, at) => at !== index));
    setTextAtom(text ? `${text} ${chip}` : chip);
  }, [chips, text, setChips, setTextAtom]);

  /** Backspace at the start of the text: the last chip becomes text again, behind what is typed. */
  const reopenLastChip = useCallback(() => {
    const chip = chips[chips.length - 1];
    setChips(chips.slice(0, -1));
    setTextAtom(text ? `${text} ${chip}` : chip);
  }, [chips, text, setChips, setTextAtom]);

  const clearDraft = useCallback(() => {
    setChips([]);
    setTextAtom('');
  }, [setChips, setTextAtom]);

  const reveal = useCallback((ids) => {
    const found = ids.map((id) => getNode(id)).filter(Boolean);
    if (found.length === 0) return;
    const { width, height } = flowStore.getState();
    const viewport = getViewportToReveal({
      bounds: getNodesFlowBounds(found),
      viewport: getViewport(),
      size: { width, height },
      insetLeft: getInsetLeft(),
    });
    if (viewport) setViewport(viewport, { duration: 0 });
  }, [flowStore, getInsetLeft, getNode, getViewport, setViewport]);

  const selectIds = useCallback((ids) => {
    clearArrowSelection();
    setNodes((current) => applyNodesSelection(current, ids));
    reveal(ids);
  }, [clearArrowSelection, reveal, setNodes]);

  /** What a request that needs cards waits for: `{ kind: 'open' | 'select', ids }`. */
  const [pending, setPending] = useState(null);
  useEffect(() => {
    if (!pending) return undefined;
    if (pending.ids.every((id) => getNode(id))) {
      setPending(null);
      if (pending.kind === 'open') openConcept(pending.ids[0]);
      else selectIds(pending.ids);
      return undefined;
    }
    const timer = setTimeout(() => setPending(null), CARD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [pending, nodes, getNode, openConcept, selectIds]);

  /** Enter: every shown match becomes the selection. */
  const select = useCallback(() => {
    if (hitIds.size > 0) selectIds([...hitIds]);
  }, [hitIds, selectIds]);

  /** A concept row: open the concept, holding it first when the filter hides it. */
  const goTo = useCallback((conceptId) => {
    const id = String(conceptId);
    if (getNode(id)) {
      openConcept(id);
      return;
    }
    holdConcepts([id]);
    setPending({ kind: 'open', ids: [id] });
  }, [getNode, holdConcepts, openConcept]);

  /** Shift+Enter: the draft's terms join the filter and the draft is emptied. */
  const showOnly = useCallback(() => {
    const draft = query.terms.filter((term) => term.values.length > 0);
    if (draft.length === 0) return;
    setFilter(formatQuery(canonicalizeTerms([...filterTerms, ...draft], catalogue)));
    clearDraft();
  }, [query, filterTerms, catalogue, setFilter, clearDraft]);

  /** A chip of the filter row: its term leaves the filter and is edited in the box; Shift+Enter applies it again. */
  const editFilterTerm = useCallback((index) => {
    const term = filterTerms[index];
    if (!term) return;
    setFilter(formatQuery(filterTerms.filter((_, at) => at !== index)));
    const written = formatQuery([term]);
    setTextAtom(text ? `${text} ${written}` : written);
  }, [filterTerms, setFilter, text, setTextAtom]);

  /** **Show them**: the matches the filter hides are held and selected. */
  const showHidden = useCallback(() => {
    if (hiddenMatchIds.length === 0) return;
    holdConcepts(hiddenMatchIds);
    setPending({ kind: 'select', ids: [...hitIds, ...hiddenMatchIds] });
  }, [hiddenMatchIds, hitIds, holdConcepts]);

  /** **Show it** (duplicate title, design section 8): the concept is held, selected and brought into view. */
  const showConcept = useCallback((conceptId) => {
    const id = String(conceptId);
    holdConcepts([id]);
    setPending({ kind: 'select', ids: [id] });
  }, [holdConcepts]);

  return useMemo(() => ({
    inputRef,
    chips,
    text,
    setText,
    removeChip,
    editChip,
    reopenLastChip,
    clearDraft,
    token,
    suggestions,
    active: query.matcher.active,
    problems: query.matcher.problems,
    terms: query.terms,
    hitCount: hitIds.size,
    hiddenMatchCount: hiddenMatchIds.length,
    select,
    goTo,
    showOnly,
    showHidden,
    showConcept,
    editFilterTerm,
  }), [inputRef, chips, text, setText, removeChip, editChip, reopenLastChip, clearDraft, token, suggestions, query,
    hitIds, hiddenMatchIds, select, goTo, showOnly, showHidden, showConcept, editFilterTerm]);
}
