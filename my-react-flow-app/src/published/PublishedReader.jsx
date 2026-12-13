import { useEffect, useMemo } from 'react';

import { ConceptPanel } from './ConceptPanel';
import { GraphView } from './GraphView';
import { GroupList } from './GroupList';
import { SearchBox } from './SearchBox';
import { BasePathContext, browserNavigation } from './navigation';
import { buildFocusScene, buildOverviewScene } from './scene';
import { useEditorAccess } from './useEditorAccess';
import { useReader } from './useReader';

// The server-rendered fallback (with its own h1) stays visible until the reader
// is ready, so only the notice shown once the fallback is hidden may be an h1.
function Notice({ title, children, role = 'status', heading = 'h1' }) {
  const Heading = heading;
  return (
    <div role={role} className="mx-auto mt-24 max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
      <Heading className="text-lg font-semibold text-slate-900">{title}</Heading>
      <div className="mt-2 text-sm text-slate-600">{children}</div>
    </div>
  );
}

function Reader({
  config,
  fetchImpl,
  navigation = browserNavigation,
  onStatusChange,
}) {
  const { state, actions } = useReader({ config, fetchImpl, navigation });
  const { status, overview, focus, focusUuid } = state;

  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  const title = overview?.title ?? config.title ?? '';
  const focusedLabel = focus.status === 'ready' ? focus.data.concept.label : null;
  useEffect(() => {
    if (status === 'unavailable') return;
    document.title = focusedLabel ? `${focusedLabel} – ${title}` : title;
  }, [status, title, focusedLabel]);

  const editorPath = useEditorAccess({
    fetchImpl,
    apiBaseUrl: config.api_base_url,
    publicSlug: config.public_slug,
    conceptUuid: focusUuid,
    enabled: status === 'ready',
  });

  const scene = useMemo(() => {
    if (!overview) return null;
    if (focus.status === 'ready') {
      return buildFocusScene({ concept: focus.data.concept, relationships: focus.data.relationships });
    }
    return buildOverviewScene({ overview, openGroups: state.openGroups, groupStates: state.groups });
  }, [overview, focus, state.openGroups, state.groups]);

  if (status === 'unavailable') {
    return (
      <Notice title="This site is not available">
        <p>It is not published at the moment. Nothing is shown until it is published again.</p>
        <p className="mt-3">
          <a className="underline" href={config.base_path}>
            Reload
          </a>
        </p>
      </Notice>
    );
  }
  if (status === 'loading') {
    return (
      <p role="status" className="p-4 text-center text-sm text-slate-500">
        Loading the interactive view…
      </p>
    );
  }
  if (status === 'error') {
    return (
      <Notice title="The site could not be loaded" role="alert" heading="h2">
        <p>This is probably temporary.</p>
        <button type="button" className="mt-3 rounded border border-slate-300 bg-white px-3 py-1 hover:bg-slate-100" onClick={actions.retryOverview}>
          Try again
        </button>
      </Notice>
    );
  }

  const { totals, types } = overview;
  const empty = totals.concepts === 0;
  const graphLabel =
    scene.kind === 'focus'
      ? `Relationships of ${focusedLabel}`
      : `Graph of ${title}, ${totals.concepts} concepts in ${overview.grouping.groups.length} groups`;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900" data-testid="published-reader" data-snapshot-id={overview.snapshot_id}>
      <header className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold" data-testid="site-title">
              <a href={config.base_path} onClick={(event) => { event.preventDefault(); actions.leaveFocus(); }}>
                {title}
              </a>
            </h1>
            <p className="text-xs text-slate-500" data-testid="site-totals">
              {totals.concepts} {totals.concepts === 1 ? 'concept' : 'concepts'} · {totals.relationships}{' '}
              {totals.relationships === 1 ? 'relationship' : 'relationships'}
            </p>
          </div>
          <div className="min-w-[220px] flex-1 sm:max-w-md">
            <SearchBox search={state.search} types={types} onSearch={actions.search} onClear={actions.clearSearch} onOpen={actions.focusConcept} />
          </div>
          {editorPath && (
            <a
              href={editorPath}
              data-testid="open-in-editor"
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-100"
            >
              Open in editor
            </a>
          )}
        </div>
      </header>

      <div
        className={`mx-auto grid w-full max-w-[1600px] flex-1 gap-4 p-4 ${
          focusUuid
            ? 'lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)_minmax(320px,420px)]'
            : 'lg:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]'
        }`}
      >
        <div className="max-h-[calc(100vh-110px)] overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 max-lg:max-h-none max-lg:order-2">
          {empty ? <p className="p-2 text-sm text-slate-500">Nothing to list yet.</p> : (
            <GroupList overview={overview} openGroups={state.openGroups} groupStates={state.groups} selectedUuid={focusUuid} actions={actions} />
          )}
        </div>

        <main className="h-[55vh] min-h-[320px] lg:h-[calc(100vh-110px)] max-lg:order-1">
          {empty ? (
            <div data-testid="empty-graph" className="flex h-full items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
              This knowledge base has no concepts yet.
            </div>
          ) : (
            <GraphView
              scene={scene}
              types={types}
              selectedUuid={focusUuid}
              label={graphLabel}
              onSelectConcept={actions.focusConcept}
              onOpenGroup={actions.openGroup}
            />
          )}
        </main>

        {focusUuid && (
          <div className="max-lg:order-3">
            <ConceptPanel uuid={focusUuid} focus={focus} types={types} actions={actions} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The interactive reader of one published snapshot. Snapshot reads go only to
 * same-origin `<base_path>/api/*`; the one credentialed call is the optional
 * editor-access check behind the Open in editor link. It never writes anywhere.
 */
export function PublishedReader({ config, ...rest }) {
  return (
    <BasePathContext.Provider value={config.base_path}>
      <Reader config={config} {...rest} />
    </BasePathContext.Provider>
  );
}
