import { useEffect, useMemo, useReducer } from 'react';

import { GROUP_PAGE_SIZE, createPublishedApi } from './api';
import { conceptFromPath, conceptPath } from './navigation';

const IDLE_FOCUS = { status: 'idle', data: null };
const IDLE_SEARCH = { query: '', status: 'idle', results: [] };

const INITIAL = {
  status: 'loading', // loading | ready | error | unavailable
  overview: null,
  openGroups: [],
  groups: {}, // key -> { status, concepts, total, outsideLinks }
  focusUuid: null,
  focus: IDLE_FOCUS, // idle | loading | ready | not-found | error
  search: IDLE_SEARCH,
};

const emptyGroup = (status) => ({ status, concepts: [], total: 0, outsideLinks: [] });

function mergeConcepts(existing, incoming) {
  const seen = new Set(existing.map((concept) => concept.uuid));
  return [...existing, ...incoming.filter((concept) => !seen.has(concept.uuid))];
}

function reducer(state, action) {
  switch (action.type) {
    case 'overview-loading':
      return { ...state, status: state.overview ? state.status : 'loading' };
    case 'overview-loaded':
      // A new snapshot: whatever was paged in from the old one is obsolete.
      return { ...state, status: 'ready', overview: action.overview, groups: {} };
    case 'overview-failed':
      return { ...state, status: state.overview ? state.status : 'error' };
    case 'unavailable':
      return { ...INITIAL, status: 'unavailable' };
    case 'group-opening':
      return {
        ...state,
        openGroups: state.openGroups.includes(action.key) ? state.openGroups : [...state.openGroups, action.key],
        groups: {
          ...state.groups,
          [action.key]: state.groups[action.key] ?? emptyGroup(action.ready ? 'ready' : 'loading'),
        },
      };
    case 'group-loading':
      return {
        ...state,
        groups: { ...state.groups, [action.key]: { ...(state.groups[action.key] ?? emptyGroup('loading')), status: 'loading' },
        },
      };
    case 'group-loaded': {
      const previous = action.append ? state.groups[action.key]?.concepts ?? [] : [];
      return {
        ...state,
        groups: {
          ...state.groups,
          [action.key]: {
            status: 'ready',
            concepts: mergeConcepts(previous, action.page.concepts),
            total: action.page.total,
            outsideLinks: action.page.outside_links ?? [],
          },
        },
      };
    }
    case 'group-failed':
      return {
        ...state,
        groups: {
          ...state.groups,
          [action.key]: { ...(state.groups[action.key] ?? emptyGroup('error')), status: 'error' },
        },
      };
    case 'group-closed': {
      const groups = { ...state.groups };
      delete groups[action.key];
      return { ...state, openGroups: state.openGroups.filter((key) => key !== action.key), groups };
    }
    case 'focus-requested':
      return { ...state, focusUuid: action.uuid, focus: { status: 'loading', data: null } };
    case 'focus-loaded':
      return state.focusUuid === action.uuid ? { ...state, focus: { status: 'ready', data: action.data } } : state;
    case 'focus-missing':
      return state.focusUuid === action.uuid ? { ...state, focus: { status: 'not-found', data: null } } : state;
    case 'focus-failed':
      return state.focusUuid === action.uuid ? { ...state, focus: { status: 'error', data: null } } : state;
    case 'focus-cleared':
      return { ...state, focusUuid: null, focus: IDLE_FOCUS };
    case 'search-started':
      return { ...state, search: { query: action.query, status: 'loading', results: [] } };
    case 'search-loaded':
      return state.search.query === action.query
        ? { ...state, search: { query: action.query, status: 'ready', results: action.results } }
        : state;
    case 'search-failed':
      return state.search.query === action.query
        ? { ...state, search: { query: action.query, status: 'error', results: [] } }
        : state;
    case 'search-cleared':
      return { ...state, search: IDLE_SEARCH };
    default:
      return state;
  }
}

/**
 * Everything the reader does with the published snapshot, outside React.
 *
 * Every read carries the snapshot the browser is showing. When the server says
 * a newer one is active, the overview is reloaded and the read is retried once;
 * when it says the site is no longer published, all content is dropped.
 */
function createController({ config, fetchImpl, navigation, dispatch }) {
  const basePath = config.base_path;
  let snapshotId = config.snapshot_id ?? null;
  let small = false;
  let openGroups = [];
  let focusSeq = 0;
  let searchSeq = 0;
  let reloading = null;
  const api = createPublishedApi({ fetchImpl, getSnapshotId: () => snapshotId, basePath });

  function adopt(overview) {
    snapshotId = overview.snapshot_id;
    small = overview.small === true;
    dispatch({ type: 'overview-loaded', overview });
  }

  async function loadGroupPage(key, { offset = 0, append = false } = {}) {
    dispatch({ type: 'group-loading', key });
    try {
      const page = await guarded(() => api.group(key, { offset, limit: GROUP_PAGE_SIZE }));
      dispatch({ type: 'group-loaded', key, page, append });
    } catch (error) {
      if (error.kind === 'unpublished') dispatch({ type: 'unavailable' });
      else dispatch({ type: 'group-failed', key });
    }
  }

  /** Reload the overview of the active snapshot and the groups the reader had open. */
  function reloadOverview() {
    if (reloading) return reloading;
    const run = (async () => {
      const overview = await api.overview({ fresh: true });
      adopt(overview);
      if (!small) {
        for (const key of openGroups) {
          if (overview.grouping.groups.some((group) => group.key === key)) loadGroupPage(key);
        }
      }
    })();
    reloading = run;
    const clear = () => {
      reloading = null;
    };
    run.then(clear, clear);
    return run;
  }

  async function guarded(call) {
    try {
      return await call();
    } catch (error) {
      if (error.kind !== 'snapshot-changed') throw error;
      await reloadOverview();
      return call();
    }
  }

  async function loadFocus(uuid) {
    const seq = ++focusSeq;
    dispatch({ type: 'focus-requested', uuid });
    try {
      const data = await guarded(() => api.concept(uuid));
      if (seq === focusSeq) dispatch({ type: 'focus-loaded', uuid, data });
    } catch (error) {
      if (seq !== focusSeq) return;
      if (error.kind === 'unpublished') dispatch({ type: 'unavailable' });
      else if (error.kind === 'not-found') dispatch({ type: 'focus-missing', uuid });
      else dispatch({ type: 'focus-failed', uuid });
    }
  }

  function clearFocus() {
    focusSeq += 1;
    dispatch({ type: 'focus-cleared' });
  }

  /** First load. The page was rendered for `config.snapshot_id`; if that is stale we take the active one. */
  async function loadOverview() {
    dispatch({ type: 'overview-loading' });
    try {
      let overview;
      try {
        overview = await api.overview();
      } catch (error) {
        if (error.kind !== 'snapshot-changed') throw error;
        overview = await api.overview({ fresh: true });
      }
      adopt(overview);
      return true;
    } catch (error) {
      if (error.kind === 'unpublished') dispatch({ type: 'unavailable' });
      else dispatch({ type: 'overview-failed' });
      return false;
    }
  }

  async function start() {
    if (!(await loadOverview())) return;
    const uuid = config.focus_concept_uuid || conceptFromPath(basePath, navigation.currentPath());
    if (uuid) loadFocus(uuid);
  }

  return {
    start,
    retryOverview: start,
    stop() {
      focusSeq += 1;
      searchSeq += 1;
    },
    onNavigate() {
      const uuid = conceptFromPath(basePath, navigation.currentPath());
      if (uuid) loadFocus(uuid);
      else clearFocus();
    },
    openGroup(key) {
      if (!openGroups.includes(key)) openGroups = [...openGroups, key];
      dispatch({ type: 'group-opening', key, ready: small });
      // A small snapshot carries every concept in the overview: nothing to page.
      if (!small) loadGroupPage(key);
    },
    retryGroup: (key) => loadGroupPage(key),
    showMore: (key, offset) => loadGroupPage(key, { offset, append: true }),
    closeGroup(key) {
      openGroups = openGroups.filter((open) => open !== key);
      dispatch({ type: 'group-closed', key });
    },
    focusConcept(uuid) {
      navigation.push(conceptPath(basePath, uuid));
      loadFocus(uuid);
    },
    retryFocus: loadFocus,
    leaveFocus() {
      navigation.push(basePath);
      clearFocus();
    },
    search(query) {
      const trimmed = query.trim();
      const seq = ++searchSeq;
      if (!trimmed) {
        dispatch({ type: 'search-cleared' });
        return;
      }
      dispatch({ type: 'search-started', query: trimmed });
      guarded(() => api.search(trimmed)).then(
        (body) => {
          if (seq === searchSeq) dispatch({ type: 'search-loaded', query: trimmed, results: body.results });
        },
        (error) => {
          if (seq !== searchSeq) return;
          if (error.kind === 'unpublished') dispatch({ type: 'unavailable' });
          else dispatch({ type: 'search-failed', query: trimmed });
        },
      );
    },
    clearSearch() {
      searchSeq += 1;
      dispatch({ type: 'search-cleared' });
    },
  };
}

export function useReader({ config, fetchImpl, navigation }) {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const controller = useMemo(
    () => createController({ config, fetchImpl, navigation, dispatch }),
    [config, fetchImpl, navigation],
  );

  useEffect(() => {
    controller.start();
    const unsubscribe = navigation.subscribe(controller.onNavigate);
    return () => {
      unsubscribe();
      controller.stop();
    };
  }, [controller, navigation]);

  return { state, actions: controller };
}
