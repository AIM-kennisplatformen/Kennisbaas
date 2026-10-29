import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { GraphApiProvider } from '@/graph/GraphApiContext';
import { GraphCanvas } from '@/graph/GraphCanvas';

import { PublicConceptNode } from './PublicConceptNode';
import { DomainChooser } from './DomainChooser';
import {
  fetchPublicDomains,
  fetchPublicGraph,
  fetchPublicWiki,
  toFlowGraph,
} from './publicApi';

const NODE_TYPES = { publicConcept: PublicConceptNode };

// Module-level so the identity is stable. As a default parameter this object
// would be rebuilt on every render, and since it is an effect dependency the
// loaders would re-run forever and the view would never leave its loading
// state. Only the tests, which pass their own stable stub, would be fooled.
const DEFAULT_API = { fetchPublicDomains, fetchPublicGraph, fetchPublicWiki };

const CatalogStatus = {
  LOADING: 'loading',
  READY: 'ready',
  NOT_FOUND: 'not-found',
  ERROR: 'error',
};

const ResourceStatus = {
  IDLE: 'idle',
  LOADING: 'loading',
  READY: 'ready',
  EMPTY: 'empty',
  ERROR: 'error',
};

const NOOP = () => {};

/**
 * The public, read-only knowledge graph (#109).
 *
 * Reads exclusively through the /public routes, which serve only published
 * knowledgebases and only the domains the visitor picked. No collaboration
 * provider is created here and no awareness is published, so an anonymous
 * visitor never opens a websocket and never appears in anyone's presence.
 */
export function PublicGraphView({
  slug,
  knowledgebaseName = '',
  chosenDomains,
  onChooseDomains,
  onKnowledgebaseName = NOOP,
  api = DEFAULT_API,
}) {
  const [catalog, setCatalog] = useState({
    slug: null,
    status: CatalogStatus.LOADING,
    name: '',
    fieldName: null,
    values: [],
  });
  const [graphRequest, setGraphRequest] = useState({
    key: null,
    status: ResourceStatus.IDLE,
    data: null,
  });
  const [graphAttempt, setGraphAttempt] = useState(0);
  const [selection, setSelection] = useState({ projectionKey: null, conceptUuid: null });
  const [wiki, setWiki] = useState({ key: null, status: ResourceStatus.IDLE, content: '' });
  const wikiAbortRef = useRef(null);

  const hasPicked = chosenDomains.length > 0;
  const projectionKey = useMemo(
    () => JSON.stringify([slug, ...chosenDomains]),
    [chosenDomains, slug],
  );
  const currentCatalog = catalog.slug === slug
    ? catalog
    : { status: CatalogStatus.LOADING, name: '', fieldName: null, values: [] };
  const showChooser = currentCatalog.status === CatalogStatus.READY
    && currentCatalog.fieldName
    && currentCatalog.values.length > 0
    && !hasPicked;
  const shouldLoadGraph = currentCatalog.status === CatalogStatus.READY && !showChooser;

  useEffect(() => {
    const controller = new AbortController();
    setCatalog({
      slug,
      status: CatalogStatus.LOADING,
      name: '',
      fieldName: null,
      values: [],
    });

    api.fetchPublicDomains(slug, { signal: controller.signal }).then((payload) => {
      if (controller.signal.aborted) return;
      const name = payload?.name ?? '';
      setCatalog({
        slug,
        status: CatalogStatus.READY,
        name,
        fieldName: payload?.field_name ?? null,
        values: payload?.values ?? [],
      });
      onKnowledgebaseName(name);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setCatalog({
        slug,
        status: error?.status === 404 ? CatalogStatus.NOT_FOUND : CatalogStatus.ERROR,
        name: '',
        fieldName: null,
        values: [],
      });
    });

    return () => controller.abort();
  }, [api, onKnowledgebaseName, slug]);

  useEffect(() => {
    if (!shouldLoadGraph) return undefined;
    const controller = new AbortController();
    setGraphRequest({ key: projectionKey, status: ResourceStatus.LOADING, data: null });

    api.fetchPublicGraph(slug, chosenDomains, { signal: controller.signal }).then((payload) => {
      if (controller.signal.aborted) return;
      const status = (payload?.concepts?.length ?? 0) === 0
        ? ResourceStatus.EMPTY
        : ResourceStatus.READY;
      setGraphRequest({ key: projectionKey, status, data: payload });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error?.status === 404) {
        setCatalog((current) => ({ ...current, status: CatalogStatus.NOT_FOUND }));
        return;
      }
      setGraphRequest({ key: projectionKey, status: ResourceStatus.ERROR, data: null });
    });

    return () => controller.abort();
  }, [api, chosenDomains, graphAttempt, projectionKey, shouldLoadGraph, slug]);

  useEffect(() => {
    wikiAbortRef.current?.abort();
    setSelection({ projectionKey: null, conceptUuid: null });
    setWiki({ key: null, status: ResourceStatus.IDLE, content: '' });
  }, [projectionKey]);

  useEffect(() => () => wikiAbortRef.current?.abort(), []);

  const currentGraphRequest = graphRequest.key === projectionKey
    ? graphRequest
    : { status: ResourceStatus.LOADING, data: null };
  const flow = useMemo(
    () => toFlowGraph(
      currentGraphRequest.status === ResourceStatus.READY ? currentGraphRequest.data : null,
    ),
    [currentGraphRequest.data, currentGraphRequest.status],
  );

  const openConcept = useCallback((conceptUuid) => {
    const requestKey = `${projectionKey}:${conceptUuid}`;
    wikiAbortRef.current?.abort();
    const controller = new AbortController();
    wikiAbortRef.current = controller;
    setSelection({ projectionKey, conceptUuid });
    setWiki({ key: requestKey, status: ResourceStatus.LOADING, content: '' });
    api.fetchPublicWiki(slug, conceptUuid, chosenDomains, { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setWiki((current) => current.key === requestKey ? {
          key: requestKey,
          status: ResourceStatus.READY,
          content: payload?.wiki_content ?? '',
        } : current);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setWiki((current) => current.key === requestKey ? {
          key: requestKey,
          status: ResourceStatus.ERROR,
          content: '',
        } : current);
      });
  }, [api, chosenDomains, projectionKey, slug]);

  const nodes = useMemo(() => flow.nodes.map((node) => ({
    ...node,
    data: { ...node.data, onOpen: openConcept },
  })), [flow.nodes, openConcept]);
  const readConcept = selection.projectionKey === projectionKey ? selection.conceptUuid : null;
  const wikiKey = readConcept ? `${projectionKey}:${readConcept}` : null;
  const currentWiki = wiki.key === wikiKey
    ? wiki
    : { status: ResourceStatus.LOADING, content: '' };

  const neighbours = useMemo(() => {
    if (!readConcept) return [];
    const labelById = new Map(flow.nodes.map((node) => [node.id, node.data.label]));
    const seen = new Set();
    const found = [];
    for (const edge of flow.edges) {
      const other = edge.source === readConcept ? edge.target
        : edge.target === readConcept ? edge.source : null;
      if (!other || seen.has(other)) continue;
      seen.add(other);
      found.push({ conceptUuid: other, label: labelById.get(other) ?? other });
    }
    return found;
  }, [flow, readConcept]);

  if (currentCatalog.status === CatalogStatus.NOT_FOUND) {
    return (
      <div data-testid="public-not-found" className="mx-auto mt-24 max-w-xl text-center">
        <h1 className="text-xl font-semibold text-slate-900">This graph is not available.</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may not be published, or the link may be wrong.
        </p>
      </div>
    );
  }

  if (currentCatalog.status === CatalogStatus.ERROR) {
    return (
      <div data-testid="public-error" role="alert" className="mx-auto mt-24 max-w-xl text-center">
        <h1 className="text-xl font-semibold text-slate-900">We couldn’t load this graph.</h1>
        <p className="mt-2 text-sm text-slate-600">Please try again in a moment.</p>
      </div>
    );
  }

  if (currentCatalog.status === CatalogStatus.LOADING) {
    return <div data-testid="public-loading" role="status" className="mt-24 text-center text-slate-500">Loading…</div>;
  }

  if (showChooser) {
    return (
      <DomainChooser
        knowledgebaseName={knowledgebaseName || currentCatalog.name || slug}
        fieldName={currentCatalog.fieldName}
        values={currentCatalog.values}
        onConfirm={onChooseDomains}
      />
    );
  }

  if (currentGraphRequest.status === ResourceStatus.LOADING) {
    return <div data-testid="public-graph-loading" role="status" className="mt-24 text-center text-slate-500">Loading graph…</div>;
  }

  if (currentGraphRequest.status === ResourceStatus.ERROR) {
    return (
      <div data-testid="public-graph-error" role="alert" className="mx-auto mt-24 max-w-xl text-center">
        <h1 className="text-xl font-semibold text-slate-900">We couldn’t load this graph.</h1>
        <button type="button" className="mt-4 text-sm text-blue-700 hover:underline" onClick={() => setGraphAttempt((attempt) => attempt + 1)}>
          Try again
        </button>
        {currentCatalog.fieldName && (
          <button
            type="button"
            data-testid="public-change-domains"
            className="ml-4 mt-4 text-sm text-blue-700 hover:underline"
            onClick={() => onChooseDomains([])}
          >
            Choose different domains
          </button>
        )}
      </div>
    );
  }

  if (currentGraphRequest.status === ResourceStatus.EMPTY) {
    return (
      <div data-testid="public-graph-empty" role="status" className="mx-auto mt-24 max-w-xl text-center">
        <h1 className="text-xl font-semibold text-slate-900">No concepts match this domain selection.</h1>
        {currentCatalog.fieldName && (
          <button type="button" data-testid="public-change-domains" className="mt-4 text-sm text-blue-700 hover:underline" onClick={() => onChooseDomains([])}>
            Choose different domains
          </button>
        )}
      </div>
    );
  }

  return (
    <div data-testid="public-graph-view" className="flex h-full w-full" style={{ height: '100%', width: '100%', display: 'flex' }}>
      <div className="relative flex-1" style={{ flex: 1, minWidth: 0, height: '100%' }}>
        <GraphApiProvider>
          {/* A reader: nothing to select, drag or connect, but the canvas
              navigates the way React Flow's defaults did here (left-drag pans,
              the wheel zooms, double click zooms in). The key remounts the
              canvas per projection, so each new domain pick is fitted afresh. */}
          <GraphCanvas
            key={projectionKey}
            nodes={nodes}
            edges={flow.edges}
            nodeTypes={NODE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnDrag
            zoomOnScroll
            zoomOnDoubleClick
            fitView
            background
            controls
          />
        </GraphApiProvider>
      </div>
      {readConcept && (
        <aside
          data-testid="public-wiki-panel"
          data-concept-uuid={readConcept}
          className="w-96 overflow-y-auto border-l border-slate-200 bg-white p-6"
        >
          {currentWiki.status === ResourceStatus.LOADING && (
            <p role="status" className="text-sm text-slate-500">Loading…</p>
          )}
          {currentWiki.status === ResourceStatus.ERROR && (
            <div data-testid="public-wiki-error" role="alert">
              <p className="text-sm text-slate-700">We couldn’t load this article.</p>
              <button type="button" className="mt-2 text-sm text-blue-700 hover:underline" onClick={() => openConcept(readConcept)}>
                Try again
              </button>
            </div>
          )}
          {currentWiki.status === ResourceStatus.READY && (
            <article data-testid="public-wiki-content" className="whitespace-pre-wrap text-sm text-slate-800">
              {currentWiki.content || 'This concept has no wiki article yet.'}
            </article>
          )}
          {neighbours.length > 0 && (
            <nav data-testid="public-neighbours" className="mt-6 border-t border-slate-200 pt-4">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Connected concepts
              </h2>
              <ul className="mt-2 space-y-1">
                {neighbours.map((neighbour) => (
                  <li key={neighbour.conceptUuid}>
                    <button
                      type="button"
                      data-testid={`public-neighbour-${neighbour.conceptUuid}`}
                      className="text-sm text-blue-700 hover:underline"
                      onClick={() => openConcept(neighbour.conceptUuid)}
                    >
                      {neighbour.label}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </aside>
      )}
    </div>
  );
}
