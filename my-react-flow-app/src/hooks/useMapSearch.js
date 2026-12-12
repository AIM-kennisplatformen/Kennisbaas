import { useCallback, useEffect, useMemo, useState } from 'react';
import { useReactFlow, useStoreApi } from '@xyflow/react';
import { useAtom } from 'jotai';
import { CMD_SEARCH_FOCUS } from '../commands/searchCommands';
import { canonicalizeTerms, prepareQuery, resolveKey } from '../search/fieldCatalogue';
import { compileQuery } from '../search/matcher';
import { formatQuery, parseQuery } from '../search/queryLanguage';
import { fieldsHolding, suggestConcepts, suggestKeys, suggestValues } from '../search/suggestions';
import { draftChipsAtom, draftTextAtom } from '../store/searchAtoms';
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
 * @param {() => void} options.closeOpenConcept  Clears the current concept without clearing the node selection.
 * @param {(conceptId: string) => void} options.openConcept  Opens the concept and brings it into view; its card exists.
 * @param {() => number} options.getInsetLeft  Pixels at the left of the canvas that a panel or drawer covers.
 */
export function useMapSearch({ filter, inputRef, schema, nodes, setNodes, clearArrowSelection, closeOpenConcept, openConcept, getInsetLeft }) {
  const { getNode, getViewport, setViewport } = useReactFlow();
  const flowStore = useStoreApi();
  const [chips, setChips] = useAtom(draftChipsAtom);
  const [text, setTextAtom] = useAtom(draftTextAtom);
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

  const { hitIds, hiddenMatchIds, matches } = useMemo(() => {
    if (!query.matcher.active) return { hitIds: NONE, hiddenMatchIds: [], matches: [] };
    const hits = new Set();
    const hidden = [];
    const results = [];
    for (const entity of subsetEntities) {
      if (!query.matcher.matches(entity)) continue;
      const id = String(entity.concept_uuid);
      const isHidden = !shownIds.has(id);
      if (isHidden) hidden.push(id);
      else hits.add(id);
      results.push({ entity, hidden: isHidden });
    }
    results.sort((a, b) => (a.entity.label || 'Untitled').localeCompare(b.entity.label || 'Untitled'));
    return { hitIds: hits, hiddenMatchIds: hidden, matches: results };
  }, [query, subsetEntities, shownIds]);

  const token = useMemo(() => readToken(text), [text]);

  const similarTitles = useMemo(() => (
    token.kind === 'word' && !token.negated && !token.head.trim() && chips.length === 0 && matches.length === 0
      ? suggestConcepts(token.word, subsetEntities).map((entity) => ({ entity, hidden: !shownIds.has(String(entity.concept_uuid)) }))
      : []
  ), [token, chips.length, matches.length, subsetEntities, shownIds]);

  const getSuggestions = useCallback(() => {
    const empty = { keys: [], values: [], holding: [] };
    if (token.kind === 'value') {
      const earlier = prepareQuery(draftText(chips, token.head), catalogue);
      const values = suggestValues(token.key, earlier, shownEntities, catalogue, schema, token.prefix);
      const presence = ['has', 'has empty'].includes(resolveKey(catalogue, token.key).name);
      return { ...empty, values: presence ? values : values.slice(0, VALUE_LIMIT) };
    }
    if (token.kind === 'start') return { ...empty, keys: suggestKeys(catalogue, '') };
    const keys = suggestKeys(catalogue, token.word).slice(0, KEY_LIMIT);
    if (token.negated) return { ...empty, keys };
    const holding = fieldsHolding(token.word, shownEntities, catalogue, schema).slice(0, HOLDING_LIMIT);
    return { keys, values: [], holding };
  }, [token, chips, catalogue, schema, shownEntities]);

  const setText = useCallback((value) => {
    const settled = settleDraft(chips, value, catalogue);
    if (settled.chips !== chips) setChips(settled.chips);
    setTextAtom(settled.text);
  }, [chips, catalogue, setChips, setTextAtom]);

  const removeChip = useCallback((index) => setChips(chips.filter((_, at) => at !== index)), [chips, setChips]);

  /** Reopens the term in the text input, with or without its existing value. */
  const editChip = useCallback((index, { keepValue = true } = {}) => {
    const raw = chips[index];
    const chip = keepValue ? raw : formatQuery([{ ...parseQuery(raw)[0], values: [] }]);
    const next = text ? `${text.trimEnd()} ${chip}` : chip;
    removeChip(index);
    setTextAtom(next);
    return next;
  }, [chips, text, removeChip, setTextAtom]);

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

  /** Select the visible matches, leaving no current concept when selecting several. */
  const select = useCallback(() => {
    if (hitIds.size === 0) return;
    if (hitIds.size > 1) closeOpenConcept();
    selectIds([...hitIds]);
  }, [closeOpenConcept, hitIds, selectIds]);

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
    clearDraft,
    token,
    getSuggestions,
    matches,
    similarTitles,
    schema,
    hitIds,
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
  }), [inputRef, chips, text, setText, removeChip, editChip, clearDraft, token, getSuggestions, query,
    hitIds, hiddenMatchIds, matches, similarTitles, schema, select, goTo, showOnly, showHidden, showConcept, editFilterTerm]);
}
