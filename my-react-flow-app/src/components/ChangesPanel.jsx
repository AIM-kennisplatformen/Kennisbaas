import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { authedJson } from '../utils/apiClient';
import { getCurrentEntry, getStoredUserSession } from '../utils/authSession';
import { YjsContext } from '../contexts/YjsContext';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { formatTypeName } from '../utils/labelUtils';
import { useChangesReading } from '../hooks/useChangesReading';

const coordinates = (point) => `(${point.x}, ${point.y})`;
const signed = (value) => value > 0 ? `+${value}` : String(value);
const displacement = (point) => `(${signed(point.x)}, ${signed(point.y)})`;
const movementAmount = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });

function directionalDisplacement(point) {
  const parts = [];
  if (point.x !== 0) parts.push(`${point.x > 0 ? 'Right' : 'Left'} ${movementAmount.format(Math.abs(point.x))}`);
  if (point.y !== 0) parts.push(`${point.y > 0 ? 'Down' : 'Up'} ${movementAmount.format(Math.abs(point.y))}`);
  return parts.length > 0 ? `${parts.join(' · ')} canvas units` : 'No net movement';
}

const INLINE_RENAME_LIMIT = 80;
const RENAME_SUMMARIES = {
  label: 'Renamed concept',
  label_forward: 'Renamed forward arrow label',
  label_backward: 'Renamed backward arrow label',
};
const displayLabelValue = (value) => value === '' ? '(empty)' : value;
const OBJECT_NAMES = { concept: 'Concept', arrow: 'Arrow', wiki: 'Wiki' };
const GRAPH_FIELD_NAMES = {
  type_name: 'Type', label: 'Label', label_forward: 'Forward label', label_backward: 'Backward label',
  source_concept_uuid: 'Source concept ID', target_concept_uuid: 'Target concept ID',
  position_x: 'Canvas X', position_y: 'Canvas Y', is_unplaced: 'Unplaced', flipped_direction: 'Flipped direction',
};
const graphFieldName = (name) => GRAPH_FIELD_NAMES[name] ?? name.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());
const graphValue = (value) => value === null || value === '' ? '(empty)'
  : Array.isArray(value) ? value.length === 0 ? '(empty)' : value.map(graphValue).join(', ')
    : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value);

function schemaFieldNames(schema) {
  const names = { ...GRAPH_FIELD_NAMES };
  for (const attribute of schema?.base_attributes ?? []) {
    if (attribute.label) names[attribute.name] = attribute.label;
  }
  for (const type of [...(schema?.concept_types ?? []), ...(schema?.arrow_types ?? [])]) {
    for (const attribute of type.attributes) {
      if (attribute.label) names[attribute.name] = attribute.label;
    }
  }
  return names;
}

const propertyName = (field, names) => names[field] ?? graphFieldName(field);
const propertyValue = (field, value) => field === 'type_name' ? formatTypeName(value)
  : field === 'position' ? coordinates(value) : graphValue(value);

function propertyRows(change) {
  if (change.property !== 'typed') return [{ field: change.property, before: change.before, after: change.after }];
  return [...new Set([...Object.keys(change.before), ...Object.keys(change.after)])].map((field) => ({
    field,
    before: Object.hasOwn(change.before, field) ? change.before[field] : undefined,
    after: Object.hasOwn(change.after, field) ? change.after[field] : undefined,
  }));
}

function PropertySummary({ entry, names }) {
  const changes = entry.details.changes;
  const typed = changes.find((change) => change.property === 'typed');
  if (typed) return <p>{formatTypeName(typed.before.type_name)} <span className="sr-only">to</span><span aria-hidden="true">→</span> {formatTypeName(typed.after.type_name)}{changes.length > 1 && ` · ${changes.length - 1} other changed properties`}</p>;
  if (changes.length > 1) return <p>{changes.length} properties changed</p>;
  const [change] = changes;
  const before = propertyValue(change.property, change.before);
  const after = propertyValue(change.property, change.after);
  return <p className="break-words">
    <span className="font-medium">{propertyName(change.property, names)}: </span>
    {before.length + after.length > INLINE_RENAME_LIMIT || Array.isArray(change.before) || Array.isArray(change.after)
      ? 'Changed value'
      : <>{before} <span className="sr-only">to</span><span aria-hidden="true">→</span> {after}</>}
  </p>;
}

function PropertyDetails({ entry, names }) {
  return entry.details.changes.map((change) => (
    <section key={`${change.object_kind}:${change.object_id}:${change.property}`} className="space-y-3">
      <p className="flex flex-wrap items-baseline gap-x-2 break-words font-medium"><span>{change.label}</span><TargetAvailability entry={entry} target={change} /></p>
      {propertyRows(change).map(({ field, before, after }) => (
        <div key={field} className="space-y-1">
          <p className="break-words font-medium">{propertyName(field, names)}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-gray-400">Before</dt>
            <dd className="break-words whitespace-pre-wrap">{before === undefined ? '(not set)' : propertyValue(field, before)}</dd>
            <dt className="text-gray-400">After</dt>
            <dd className="break-words whitespace-pre-wrap">{after === undefined ? '(not set)' : propertyValue(field, after)}</dd>
          </dl>
        </div>
      ))}
    </section>
  ));
}

function TargetAvailability({ entry, target }) {
  const availability = entry.target_availability?.find((item) => item.object_kind === target.object_kind && item.object_id === target.object_id);
  return availability?.available === false ? <span className="text-xs font-normal text-gray-400">Unavailable</span> : null;
}

function LifecycleDetails({ entry, names }) {
  const changes = new Map(entry.details.changes.map((change) => [`${change.object_kind}:${change.object_id}`, change]));
  return entry.targets.map((target) => {
    const change = changes.get(`${target.object_kind}:${target.object_id}`);
    const record = change ? change.after ?? change.before : null;
    return (
      <section key={`${target.object_kind}:${target.object_id}`} className="space-y-2">
        <p className="flex flex-wrap items-baseline gap-x-2 break-words font-medium">
          <span>{OBJECT_NAMES[target.object_kind]}: {target.label}</span>
          <TargetAvailability entry={entry} target={target} />
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-gray-400">{OBJECT_NAMES[target.object_kind]} ID</dt>
          <dd className="break-all font-mono text-xs">{target.object_id}</dd>
          {record && Object.entries(record).filter(([field]) => field !== 'concept_uuid' && field !== 'arrow_uuid').map(([field, value]) => (
            <div key={field} className="contents">
              <dt className="break-words text-gray-400">{propertyName(field, names)}</dt>
              <dd className="break-words whitespace-pre-wrap">{propertyValue(field, value)}</dd>
            </div>
          ))}
        </dl>
        {target.object_kind === 'wiki' && <p className="text-xs text-gray-400">Dependent wiki removed with its concept. Wiki text is not retained.</p>}
      </section>
    );
  });
}

function lifecycleCounts(targets) {
  return Object.entries(OBJECT_NAMES).flatMap(([kind, name]) => {
    const count = targets.filter((target) => target.object_kind === kind).length;
    return count ? [`${count} ${name.toLowerCase()}${count === 1 ? '' : 's'}`] : [];
  }).join(' · ');
}

const GraphEntry = memo(function GraphEntry({ entry, names, expanded, onToggle, navigationTargets, onGoToObject }) {
  const detailsId = useId();
  const isRename = entry.category === 'rename';
  const isLifecycle = entry.category === 'creation' || entry.category === 'deletion';
  const isProperty = entry.category === 'property' || entry.category === 'type-change' || entry.category === 'direction';
  const isPosition = entry.category === 'movement' || entry.category === 'layout';
  const isWiki = entry.category === 'wiki';
  const longLabels = isRename && entry.details.changes.some((change) => change.before.length + change.after.length > INLINE_RENAME_LIMIT);
  const summary = isRename && entry.details.changes.length === 1 && (longLabels || entry.details.changes[0].object_kind === 'arrow')
    ? RENAME_SUMMARIES[entry.details.changes[0].property]
    : entry.summary;
  return (
    <li id={entry.group_id} data-change-group-id={entry.group_id} className="border-b border-gray-700 last:border-b-0">
      <div className="px-4 pt-4 space-y-2">
        {entry.contributors.map((contributor) => (
          <div key={contributor.user_id} className="flex items-center gap-2 text-sm text-gray-200">
            <span
              role="img"
              aria-label={contributor.name}
              className="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-white text-xs font-semibold text-white shadow-sm"
              style={{ backgroundColor: contributor.avatar.color }}
            >
              {contributor.avatar.initials}
            </span>
            <span className="min-w-0 break-words">{contributor.name}</span>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-gray-400">
          <time dateTime={entry.latest_content_at}>{new Date(entry.latest_content_at).toLocaleString()}</time>
          {!isWiki && <span>{entry.status === 'active' ? 'Active' : 'Completed'}</span>}
        </div>
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => onToggle(entry.group_id)}
        className="flex w-full items-start justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-white hover:bg-gray-700/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white"
      >
        <span className="min-w-0 break-words">{summary}</span>
        {expanded ? <ChevronDown aria-hidden="true" className="size-4 shrink-0" /> : <ChevronRight aria-hidden="true" className="size-4 shrink-0" />}
      </button>
      {!isWiki && <div className="space-y-1 px-4 pb-3 text-xs text-gray-300">
        {isLifecycle ? <p>{lifecycleCounts(entry.targets)}</p> : isProperty ? <PropertySummary entry={entry} names={names} /> : isPosition && entry.details.changes.length > 1 ? null : entry.details.changes.map((change) => (
          <p key={`${change.object_kind}:${change.object_id}:${change.property}`} className="break-words">
            {entry.details.changes.length > 1 && <span className="font-medium">{isRename ? propertyName(change.property, names) : change.label}: </span>}
            {isRename
              ? longLabels ? 'Long label change' : <>{displayLabelValue(change.before)} <span className="sr-only">to</span><span aria-hidden="true">→</span> {displayLabelValue(change.after)}</>
              : directionalDisplacement(change.displacement)}
          </p>
        ))}
      </div>}
      {expanded && (
        <div id={detailsId} className="space-y-4 px-4 pb-4 text-sm text-gray-200">
          {isWiki ? entry.targets.map((target) => (
            <section key={target.object_id} className="space-y-2">
              <p className="flex flex-wrap items-baseline gap-x-2 font-medium"><span>{target.label}</span><TargetAvailability entry={entry} target={target} /></p>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                <dt className="text-gray-400">Concept ID</dt>
                <dd className="break-all font-mono text-xs">{target.object_id}</dd>
              </dl>
            </section>
          )) : isLifecycle ? <LifecycleDetails entry={entry} names={names} /> : isProperty ? <PropertyDetails entry={entry} names={names} /> : entry.details.changes.map((change) => (
            <div key={`${change.object_kind}:${change.object_id}:${change.property}`}>
              <p className="mb-2 flex flex-wrap items-baseline gap-x-2 break-words font-medium"><span>{change.label}</span><TargetAvailability entry={entry} target={change} /></p>
              {isRename && entry.details.changes.length > 1 && <p className="mb-1 font-medium">{propertyName(change.property, names)}</p>}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                {isPosition && <>
                  <dt className="text-gray-400">Concept ID</dt>
                  <dd className="break-all font-mono text-xs">{change.object_id}</dd>
                </>}
                <dt className="text-gray-400">Before</dt>
                <dd className="break-words whitespace-pre-wrap font-mono tabular-nums">{isRename ? displayLabelValue(change.before) : coordinates(change.before)}</dd>
                <dt className="text-gray-400">After</dt>
                <dd className="break-words whitespace-pre-wrap font-mono tabular-nums">{isRename ? displayLabelValue(change.after) : coordinates(change.after)}</dd>
                {!isRename && <>
                  <dt className="text-gray-400">Net movement</dt>
                  <dd className="break-words font-mono tabular-nums">{displacement(change.displacement)}</dd>
                </>}
              </dl>
            </div>
          ))}
          {entry.targets.map((target) => {
            const available = entry.target_availability?.some((item) => item.object_kind === target.object_kind
              && item.object_id === target.object_id && item.available === true);
            const visible = (target.object_kind === 'arrow' ? navigationTargets?.arrowIds : navigationTargets?.conceptIds)?.has(target.object_id);
            return available && visible && onGoToObject ? (
              <button key={`${target.object_kind}:${target.object_id}`} type="button"
                aria-label={`Go to object: ${target.label}`} onClick={() => onGoToObject(target)}
                className="block rounded border border-gray-500 px-3 py-2 text-left text-xs hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">
                Go to object <span className="text-gray-400">· {target.label}</span>
              </button>
            ) : null;
          })}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-gray-400">First edit</dt>
            <dd><time dateTime={entry.first_content_at}>{new Date(entry.first_content_at).toLocaleString()}</time></dd>
            <dt className="text-gray-400">Latest edit</dt>
            <dd><time dateTime={entry.latest_content_at}>{new Date(entry.latest_content_at).toLocaleString()}</time></dd>
          </dl>
        </div>
      )}
    </li>
  );
});

function compareEntries(first, second) {
  const time = Date.parse(second.latest_content_at) - Date.parse(first.latest_content_at);
  const sequence = second.content_sequence - first.content_sequence;
  return time || sequence || (first.group_id < second.group_id ? 1 : first.group_id > second.group_id ? -1 : 0);
}

function mergeEntries(existing, incoming, missing = [], oldest = null) {
  const byId = new Map(existing.map((entry) => [entry.group_id, entry]));
  for (const entry of incoming) {
    const previous = byId.get(entry.group_id);
    if (oldest && !previous && compareEntries(entry, oldest) > 0) continue;
    if (!previous || entry.revision > previous.revision) byId.set(entry.group_id, entry);
    else if (entry.revision === previous.revision) {
      // Availability is current read metadata, not a historical content edit.
      byId.set(entry.group_id, { ...previous, status: entry.status,
        target_availability: entry.target_availability ?? previous.target_availability });
    }
  }
  for (const id of missing) byId.delete(id);
  return [...byId.values()].sort(compareEntries);
}

function assertFeedScope(page, kbId) {
  if (page?.kb_id !== kbId || !Array.isArray(page.items) || page.items.some((entry) => entry.kb_id !== kbId)) {
    throw new Error('The Changes response does not belong to this knowledgebase.');
  }
}

const EMPTY_FILTERS = Object.freeze({ contributorId: '', category: '' });
const CATEGORY_NAMES = {
  movement: 'Movements', rename: 'Labels', wiki: 'Wiki edits', property: 'Properties',
  'type-change': 'Type changes', direction: 'Arrow direction', layout: 'Layouts', creation: 'Creation', deletion: 'Deletion',
};
const categoryName = (category) => CATEGORY_NAMES[category] ?? graphFieldName(category.replaceAll('-', '_'));

function assertFilterChoices(choices, kbId) {
  if (choices?.kb_id !== kbId || !Number.isSafeInteger(choices.revision) || choices.revision < 0
    || !Array.isArray(choices.contributors) || !Array.isArray(choices.categories)
    || choices.contributors.some((actor) => typeof actor.user_id !== 'string' || !actor.user_id
      || typeof actor.name !== 'string' || !actor.name || typeof actor.avatar?.initials !== 'string' || typeof actor.avatar?.color !== 'string')
    || new Set(choices.contributors.map((actor) => actor.user_id)).size !== choices.contributors.length
    || choices.categories.some((category) => typeof category !== 'string' || !category.trim() || category.length > 128)) {
    throw new Error('The Changes filter choices do not belong to this knowledgebase or are invalid.');
  }
}

/** Filters and choices belong to one drawer owner; the keyed reader owns only its query. */
export function ChangesPanel({ kbId, accountId, kbSlug, token, cache, scrollRef, readerRef, navigationTargets, onGoToObject, onPresented, onAccessError }) {
  const owner = JSON.stringify([kbId, accountId, kbSlug, token]);
  const [filters, setFilters] = useState(() => cache.filters ?? EMPTY_FILTERS);
  const queryKey = JSON.stringify([filters.contributorId, filters.category]);
  if (cache.query?.key !== queryKey) cache.query = { key: queryKey };
  const [choices, setChoices] = useState(() => cache.choices ?? null);
  const [choicesAttempt, setChoicesAttempt] = useState(0);
  const [accessError, setAccessError] = useState(null);
  const choicesControllerRef = useRef(null);
  const isCurrentScope = useCallback(() => {
    const account = getStoredUserSession();
    const entry = getCurrentEntry(kbSlug);
    return account?.userId === accountId && account.token === token
      && entry?.kbId === kbId && entry.accountId === accountId;
  }, [accountId, kbId, kbSlug, token]);
  const isCurrentQuery = useCallback(() => isCurrentScope() && cache.query?.key === queryKey, [cache, isCurrentScope, queryKey]);
  const refreshChoices = useCallback(() => {
    if (isCurrentScope()) setChoicesAttempt((previous) => previous + 1);
  }, [isCurrentScope]);
  const failAccess = useCallback((error) => {
    if (!isCurrentScope()) return;
    choicesControllerRef.current?.abort();
    choicesControllerRef.current = null;
    cache.query = null;
    cache.choices = null;
    cache.selectedContributor = null;
    cache.filters = EMPTY_FILTERS;
    setFilters(EMPTY_FILTERS);
    setChoices(null);
    setAccessError({ owner, message: error.message });
    onAccessError(error);
  }, [cache, isCurrentScope, onAccessError, owner]);

  useEffect(() => {
    const controller = new AbortController();
    choicesControllerRef.current = controller;
    let active = true;
    const current = () => active && choicesControllerRef.current === controller && !controller.signal.aborted && isCurrentScope();
    readerRef.current?.capture();
    setChoices((previous) => previous?.owner === owner ? { ...previous, loading: true, message: null }
      : { owner, loading: true, contributors: [], categories: [] });
    const load = async () => {
      try {
        if (!current()) return;
        const response = await authedJson(`/knowledgebases/${encodeURIComponent(kbSlug)}/changes/filters`, { signal: controller.signal });
        if (!current()) return;
        assertFilterChoices(response, kbId);
        readerRef.current?.capture();
        const next = { ...response, owner, loading: false, message: null };
        cache.choices = next;
        setChoices(next);
      } catch (error) {
        if (!current()) return;
        if ([401, 403, 404].includes(error.status)) { failAccess(error); return; }
        readerRef.current?.capture();
        setChoices((previous) => ({ ...(previous?.owner === owner ? previous : { contributors: [], categories: [] }),
          owner, loading: false, message: error.message }));
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
      if (choicesControllerRef.current === controller) choicesControllerRef.current = null;
    };
  }, [cache, choicesAttempt, failAccess, isCurrentScope, kbId, kbSlug, owner, readerRef]);

  useLayoutEffect(() => { readerRef.current?.restore(); }, [choices, readerRef]);

  const currentChoices = choices?.owner === owner ? choices : null;
  const contributors = currentChoices?.contributors ?? [];
  const categories = currentChoices?.categories ?? [];
  const selectedContributor = contributors.find((actor) => actor.user_id === filters.contributorId) ?? cache.selectedContributor;
  const activeFilters = Boolean(filters.contributorId || filters.category);
  const duplicateNames = useMemo(() => {
    const seen = new Set();
    const duplicates = new Set();
    for (const actor of currentChoices?.contributors ?? []) {
      if (seen.has(actor.name)) duplicates.add(actor.name);
      seen.add(actor.name);
    }
    return duplicates;
  }, [currentChoices]);
  const changeFilters = (next) => {
    if (!isCurrentScope()) return;
    cache.filters = next;
    cache.query = null;
    cache.selectedContributor = contributors.find((actor) => actor.user_id === next.contributorId) ?? null;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setFilters(next);
  };
  const privateError = accessError?.owner === owner ? accessError : null;
  if (privateError) return (
    <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
      <p>Could not load Changes.</p><p>{privateError.message}</p>
      <button type="button" onClick={() => { setAccessError(null); refreshChoices(); }} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Try again</button>
    </div>
  );
  return (
    <>
      <fieldset aria-label="Filter changes" aria-busy={currentChoices?.loading ?? false} data-filters-active={activeFilters} className="space-y-3 border-b border-gray-700 p-4 text-sm text-gray-200">
        <label className="block space-y-1">
          <span>Contributor</span>
          <select aria-label="Contributor" value={filters.contributorId} onChange={(event) => changeFilters({ ...filters, contributorId: event.target.value })}
            className="w-full min-w-0 rounded border border-gray-500 bg-gray-800 p-2 focus-visible:outline-2 focus-visible:outline-white">
            <option value="">All contributors</option>
            {filters.contributorId && !contributors.some((actor) => actor.user_id === filters.contributorId)
              && <option value={filters.contributorId}>{selectedContributor?.name ?? filters.contributorId}</option>}
            {contributors.map((actor) => <option key={actor.user_id} value={actor.user_id}>
              {actor.name}{duplicateNames.has(actor.name) ? ` · ${actor.user_id}` : ''}
            </option>)}
          </select>
        </label>
        <label className="block space-y-1">
          <span>Change type</span>
          <select aria-label="Change type" value={filters.category} onChange={(event) => changeFilters({ ...filters, category: event.target.value })}
            className="w-full min-w-0 rounded border border-gray-500 bg-gray-800 p-2 focus-visible:outline-2 focus-visible:outline-white">
            <option value="">All change types</option>
            {filters.category && !categories.includes(filters.category) && <option value={filters.category}>{categoryName(filters.category)}</option>}
            {categories.map((category) => <option key={category} value={category}>{categoryName(category)}</option>)}
          </select>
        </label>
        {activeFilters && <button type="button" onClick={() => changeFilters(EMPTY_FILTERS)} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Clear filters</button>}
      </fieldset>
      <ChangesFeed key={queryKey} kbId={kbId} accountId={accountId} kbSlug={kbSlug} token={token}
        cache={cache.query} filters={filters} choicesError={currentChoices?.message} isCurrentScope={isCurrentQuery} onAccessError={failAccess} onRefreshChoices={refreshChoices}
        scrollRef={scrollRef} readerRef={readerRef} navigationTargets={navigationTargets} onGoToObject={onGoToObject} onPresented={onPresented} />
    </>
  );
}

/** Each mounted reader belongs to an authoritative entry and one account. */
function ChangesFeed({ kbId, accountId, kbSlug, token, cache, filters, choicesError, isCurrentScope, onAccessError, onRefreshChoices, scrollRef, readerRef, navigationTargets, onGoToObject, onPresented }) {
  const { schema } = useSchemaDiscovery();
  const fieldNames = useMemo(() => schemaFieldNames(schema), [schema]);
  const identity = JSON.stringify([kbId, accountId, filters.contributorId, filters.category]);
  const owner = JSON.stringify([kbId, accountId, kbSlug, token, filters.contributorId, filters.category]);
  const filterQuery = useMemo(() => {
    const query = new URLSearchParams();
    if (filters.contributorId) query.set('contributor_id', filters.contributorId);
    if (filters.category) query.set('category', filters.category);
    return query.toString();
  }, [filters.contributorId, filters.category]);
  const collaboration = useContext(YjsContext);
  const provider = collaboration?.provider ?? null;
  const generation = collaboration?.roomGeneration ?? null;
  const transportRef = useRef({ provider, generation });
  transportRef.current = { provider, generation };
  const subscribedTransportRef = useRef({ provider, generation });
  const [request, setRequest] = useState(null);
  const cursor = request?.owner === owner ? request.cursor : null;
  const mode = request?.owner === owner ? request.mode : 'refresh';
  const attempt = request?.attempt ?? 0;
  const [result, setResult] = useState(() => cache.result?.items.length ? cache.result : null);
  const resultRef = useRef(result);
  resultRef.current = result;
  const operationRef = useRef(null);
  const queuedRefreshRef = useRef(null);
  const listRef = useRef(null);
  const [navigationError, setNavigationError] = useState(null);
  const { mode: readingMode, pending, expanded, capture, toggleExpanded, contentArrived, returnLatest, clear } =
    useChangesReading({ cache, scrollRef, listRef, readerRef, result });
  const refresh = useCallback(() => {
    if (!isCurrentScope()) return;
    onRefreshChoices();
    if (operationRef.current?.owner === owner) {
      queuedRefreshRef.current = owner;
      return;
    }
    setRequest((previous) => ({ owner, mode: 'refresh', cursor: null, attempt: (previous?.attempt ?? 0) + 1 }));
  }, [isCurrentScope, onRefreshChoices, owner]);

  useEffect(() => {
    const controller = new AbortController();
    const operation = { owner };
    operationRef.current = operation;
    queuedRefreshRef.current = null;
    let active = true;
    const isCurrent = () => active && !controller.signal.aborted && isCurrentScope();
    const snapshot = resultRef.current?.identity === identity && resultRef.current.status === 'ready' ? resultRef.current : null;
    const refreshing = mode === 'refresh' && snapshot !== null;
    const paging = cursor !== null && snapshot !== null;
    setResult((previous) => snapshot
      ? { ...previous, loadingPage: paging, refreshing, refreshError: null, pageError: paging ? null : previous.pageError }
      : { identity, status: 'loading' });
    const readPage = async (after) => {
      const query = new URLSearchParams(filterQuery);
      if (after !== null) query.set('cursor', after);
      const suffix = query.size > 0 ? `?${query}` : '';
      const page = await authedJson(`/knowledgebases/${encodeURIComponent(kbSlug)}/changes${suffix}`, { signal: controller.signal });
      if (!isCurrent()) return null;
      assertFeedScope(page, kbId);
      if (page.next_cursor !== null && typeof page.next_cursor !== 'string') throw new Error('The Changes cursor is invalid.');
      if (after === null && !filterQuery && (page.head_snapshot?.account_id !== accountId
        || !Number.isSafeInteger(page.head_snapshot.latest_other_content_sequence) || page.head_snapshot.latest_other_content_sequence < 0)) {
        throw new Error('The Changes head snapshot does not belong to this account or is invalid.');
      }
      return page;
    };
    const load = async () => {
      try {
        if (!isCurrent()) return;
        const head = await readPage(cursor);
        if (!head) return;
        const incoming = [...head.items];
        const missing = [];
        if (refreshing) {
          // A burst larger than one page must not leave a gap above the loaded history.
          const boundary = snapshot.items[0];
          let page = head;
          const visited = new Set();
          while (boundary && page.next_cursor !== null
            && (page.items.length === 0 || compareEntries(page.items[page.items.length - 1], boundary) < 0)) {
            if (visited.has(page.next_cursor)) throw new Error('The Changes cursor did not advance.');
            visited.add(page.next_cursor);
            page = await readPage(page.next_cursor);
            if (!page) return;
            incoming.push(...page.items);
          }
          // Only known IDs can be removed by absence. Not being on the head page is not deletion.
          const ids = snapshot.items.map((entry) => entry.group_id);
          for (let offset = 0; offset < ids.length; offset += 100) {
            const chunk = ids.slice(offset, offset + 100);
            const query = new URLSearchParams(filterQuery);
            for (const id of chunk) query.append('group_ids', id);
            const known = await authedJson(`/knowledgebases/${encodeURIComponent(kbSlug)}/changes/entries?${query}`, { signal: controller.signal });
            if (!isCurrent()) return;
            assertFeedScope(known, kbId);
            if (!Array.isArray(known.missing_ids) || known.missing_ids.some((id) => !chunk.includes(id))
              || known.items.some((entry) => !chunk.includes(entry.group_id))) throw new Error('The known Changes response is invalid.');
            incoming.push(...known.items);
            missing.push(...known.missing_ids);
          }
        }
        capture();
        if (refreshing) {
          const previousById = new Map(snapshot.items.map((entry) => [entry.group_id, entry]));
          const newestSequence = snapshot.items.reduce((newest, entry) => Math.max(newest, entry.content_sequence), 0);
          if (incoming.some((entry) => {
            const previous = previousById.get(entry.group_id);
            return previous ? entry.content_sequence > previous.content_sequence : entry.content_sequence > newestSequence;
          })) contentArrived();
        }
        else if (!paging && incoming.length > 0) contentArrived();
        setResult((previous) => {
          const existing = (refreshing || paging) && previous?.identity === identity ? previous.items : [];
          const oldest = refreshing && snapshot.items.length > 0 ? snapshot.items[snapshot.items.length - 1] : null;
          const items = mergeEntries(existing, incoming, missing, oldest);
          const preserveCursor = refreshing && (snapshot.items.length > 0 || snapshot.nextCursor !== null);
          const nextCursor = items.length === 0 && head.items.length === 0 && head.next_cursor === null
            ? null : preserveCursor ? snapshot.nextCursor : head.next_cursor;
          return { identity, owner, status: 'ready', items, nextCursor, loadingPage: false, refreshing: false,
            headSnapshot: paging ? snapshot.headSnapshot : head.head_snapshot,
            pageError: refreshing ? previous.pageError : null, refreshError: null };
        });
      } catch (error) {
        if (!isCurrent()) return;
        capture();
        if ([401, 403, 404].includes(error.status)) { clear(); onAccessError(error); }
        setResult((previous) => {
          if (snapshot && ![401, 403, 404].includes(error.status)) {
            return { ...previous, loadingPage: false, refreshing: false,
              ...(paging ? { pageError: error.message } : { refreshError: error.message }) };
          }
          return { identity, status: 'error', message: error.message };
        });
      } finally {
        if (operationRef.current === operation) {
          operationRef.current = null;
          if (isCurrent() && queuedRefreshRef.current === owner) {
            queuedRefreshRef.current = null;
            refresh();
          }
        }
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
      if (operationRef.current === operation) operationRef.current = null;
    };
  }, [accountId, attempt, capture, clear, contentArrived, cursor, filterQuery, identity, isCurrentScope, kbId, kbSlug, mode, onAccessError, owner, refresh]);

  useEffect(() => {
    const previous = subscribedTransportRef.current;
    subscribedTransportRef.current = { provider, generation };
    if (!provider || !generation) return undefined;
    const currentTransport = () => transportRef.current.provider === provider
      && transportRef.current.generation === generation && isCurrentScope();
    const receive = ({ payload }) => {
      if (!currentTransport()) return;
      let message;
      try { message = JSON.parse(payload); } catch { return; }
      if (message?.type === 'changes-invalidated' && message.kb_id === kbId && message.room_generation === generation
        && Number.isSafeInteger(message.revision) && message.revision >= 0) refresh();
    };
    const synced = ({ state }) => { if (state && currentTransport()) refresh(); };
    provider.on('stateless', receive);
    provider.on('synced', synced);
    if ((previous.provider !== provider || previous.generation !== generation) && provider.synced) refresh();
    return () => {
      provider.off('stateless', receive);
      provider.off('synced', synced);
    };
  }, [generation, isCurrentScope, kbId, provider, refresh]);

  const current = result?.identity === identity ? result : null;
  useLayoutEffect(() => {
    const present = () => {
      if (current?.owner === owner && current.status === 'ready' && !current.refreshing && !current.loadingPage
        && !current.refreshError && !filters.contributorId && !filters.category && readingMode === 'latest'
        && document.visibilityState === 'visible' && isCurrentScope()) onPresented(current.headSnapshot);
    };
    present();
    document.addEventListener('visibilitychange', present);
    return () => document.removeEventListener('visibilitychange', present);
  }, [current, filters.category, filters.contributorId, isCurrentScope, onPresented, owner, readingMode]);

  useEffect(() => {
    if (!current || current.status !== 'ready' || current.loadingPage || current.refreshing) return undefined;
    const now = Date.now();
    let delay = 30_000;
    for (const entry of current.items) {
      delay = Math.min(delay, Math.max(1_000, Date.parse(entry.expires_at) - now));
      if (entry.status === 'active' && (entry.category === 'movement' || entry.category === 'rename')) {
        delay = Math.min(delay, Math.max(1_000, Date.parse(entry.latest_content_at) + (entry.category === 'rename' ? 120_000 : 30_000) - now));
      }
    }
    const timer = setTimeout(refresh, delay);
    return () => clearTimeout(timer);
  }, [current, refresh]);

  const requestPage = (nextCursor) => setRequest((previous) => ({
    owner, mode: nextCursor === null ? 'head' : 'page', cursor: nextCursor, attempt: (previous?.attempt ?? 0) + 1,
  }));
  const goToObject = (target) => {
    if (!isCurrentScope() || !onGoToObject?.({ kbId, accountId, objectKind: target.object_kind, objectId: target.object_id })) {
      setNavigationError('This object is no longer available in the current view.');
    }
  };
  const choicesAlert = choicesError && <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
    <p>Could not load filter choices.</p><p>{choicesError}</p>
    <button type="button" onClick={onRefreshChoices} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Retry filters</button>
  </div>;
  if (!current || current.status === 'loading') return <>{choicesAlert}<p role="status" className="p-4 text-sm text-gray-300">Loading changes…</p></>;
  if (current.status === 'error') return (
    <>{choicesAlert}
    <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
      <p>Could not load Changes.</p>
      <p>{current.message}</p>
      <button type="button" onClick={() => requestPage(null)} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Try again</button>
    </div>
    </>
  );
  return (
    <>
      {(pending || current.refreshError || choicesError || navigationError) && <div className="sticky top-0 z-10 bg-gray-800 p-2">
        {pending && <button type="button" onClick={returnLatest} className="w-full rounded border border-gray-400 bg-gray-700 px-3 py-2 text-sm font-medium hover:bg-gray-600 focus-visible:outline-2 focus-visible:outline-white">New changes</button>}
      {choicesAlert}
      {current.refreshError && (
        <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
          <p>Could not refresh Changes.</p>
          <p>{current.refreshError}</p>
          <button type="button" onClick={refresh} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Try again</button>
        </div>
      )}
      {navigationError && <p role="alert" className="p-4 text-sm text-gray-200">{navigationError}</p>}
      </div>}
      {current.items.length > 0 ? (
        <ol ref={listRef} aria-label="Retained changes" data-reading-mode={readingMode} data-filters-active={Boolean(filters.contributorId || filters.category)}>{current.items.map((entry) => <GraphEntry key={entry.group_id}
          entry={entry} names={fieldNames} expanded={expanded.has(entry.group_id)} onToggle={toggleExpanded}
          navigationTargets={navigationTargets} onGoToObject={goToObject} />)}</ol>
      ) : current.nextCursor === null && !current.refreshError ? <p className="p-4 text-sm text-gray-300">{filters.contributorId || filters.category ? 'No changes match these filters.' : 'No changes in the last 90 days.'}</p> : null}
      {current.pageError && (
        <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
          <p>Could not load older changes.</p>
          <p>{current.pageError}</p>
          <button type="button" onClick={() => requestPage(current.nextCursor)} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Try again</button>
        </div>
      )}
      {current.nextCursor !== null && !current.pageError && (
        <div className="p-4">
          <button type="button" aria-label="Load older changes" aria-busy={current.loadingPage || current.refreshing}
            disabled={current.loadingPage || current.refreshing} onClick={() => requestPage(current.nextCursor)}
            className="w-full rounded border border-gray-500 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-white">
            {current.loadingPage ? 'Loading older changes…' : 'Load older changes'}
          </button>
        </div>
      )}
    </>
  );
}
