import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlow, Background, Controls, ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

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

const LoadState = {
  LOADING: 'loading',
  CHOOSING: 'choosing',
  READY: 'ready',
  NOT_FOUND: 'not-found',
  ERROR: 'error',
};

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
  api = DEFAULT_API,
}) {
  const [state, setState] = useState(LoadState.LOADING);
  const [domains, setDomains] = useState({ name: '', fieldName: null, values: [] });
  const [graph, setGraph] = useState(null);
  const [readConcept, setReadConcept] = useState(null);
  const [wiki, setWiki] = useState({ conceptUuid: null, content: '', loading: false });

  const hasPicked = chosenDomains.length > 0;

  useEffect(() => {
    let cancelled = false;
    setState(LoadState.LOADING);

    api.fetchPublicDomains(slug).then((payload) => {
      if (cancelled) return;
      const fieldName = payload?.field_name ?? null;
      const values = payload?.values ?? [];
      setDomains({ name: payload?.name ?? '', fieldName, values });
      // A knowledgebase without a domain axis has nothing to choose; one with
      // an axis waits for the visitor rather than guessing on their behalf.
      if (fieldName && values.length > 0 && !hasPicked) {
        setState(LoadState.CHOOSING);
      } else {
        setState(LoadState.READY);
      }
    }).catch((error) => {
      if (cancelled) return;
      setState(error?.status === 404 ? LoadState.NOT_FOUND : LoadState.ERROR);
    });

    return () => { cancelled = true; };
  }, [api, slug, hasPicked]);

  useEffect(() => {
    if (state !== LoadState.READY) return undefined;
    let cancelled = false;

    api.fetchPublicGraph(slug, chosenDomains).then((payload) => {
      if (!cancelled) setGraph(payload);
    }).catch((error) => {
      if (cancelled) return;
      setState(error?.status === 404 ? LoadState.NOT_FOUND : LoadState.ERROR);
    });

    return () => { cancelled = true; };
  }, [api, slug, chosenDomains, state]);

  const flow = useMemo(() => toFlowGraph(graph), [graph]);

  // The panel is keyed to a concept, but the projection it came from can change
  // under it: after a new pick the server may no longer serve that concept at
  // all, and leaving its article on screen would show a visitor something their
  // current pick does not contain.
  useEffect(() => {
    setReadConcept(null);
    setWiki({ conceptUuid: null, content: '', loading: false });
  }, [chosenDomains]);

  const openConcept = useCallback((conceptUuid) => {
    setReadConcept(conceptUuid);
    setWiki({ conceptUuid, content: '', loading: true });
    api.fetchPublicWiki(slug, conceptUuid, chosenDomains)
      .then((payload) => setWiki({
        conceptUuid, content: payload?.wiki_content ?? '', loading: false,
      }))
      .catch(() => setWiki({ conceptUuid, content: '', loading: false }));
  }, [api, slug, chosenDomains]);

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

  if (state === LoadState.NOT_FOUND) {
    return (
      <div data-testid="public-not-found" className="mx-auto mt-24 max-w-xl text-center">
        <h1 className="text-xl font-semibold text-slate-900">This graph is not available.</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may not be published, or the link may be wrong.
        </p>
      </div>
    );
  }

  if (state === LoadState.ERROR) {
    return (
      <div data-testid="public-error" className="mx-auto mt-24 max-w-xl text-center">
        <h1 className="text-xl font-semibold text-slate-900">We couldn’t load this graph.</h1>
        <p className="mt-2 text-sm text-slate-600">Please try again in a moment.</p>
      </div>
    );
  }

  if (state === LoadState.LOADING) {
    return <div data-testid="public-loading" className="mt-24 text-center text-slate-500">Loading…</div>;
  }

  if (state === LoadState.CHOOSING) {
    return (
      <DomainChooser
        knowledgebaseName={knowledgebaseName || domains.name || slug}
        fieldName={domains.fieldName}
        values={domains.values}
        onConfirm={onChooseDomains}
      />
    );
  }

  return (
    <div data-testid="public-graph-view" className="flex h-full w-full" style={{ height: '100%', width: '100%', display: 'flex' }}>
      <div className="relative flex-1" style={{ flex: 1, minWidth: 0, height: '100%' }}>
        <ReactFlowProvider>
          <ReactFlow
            nodes={flow.nodes}
            edges={flow.edges}
            nodeTypes={NODE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            edgesFocusable={false}
            onNodeClick={(_event, node) => openConcept(node.id)}
            fitView
          >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
      {readConcept && (
        <aside
          data-testid="public-wiki-panel"
          data-concept-uuid={readConcept}
          className="w-96 overflow-y-auto border-l border-slate-200 bg-white p-6"
        >
          {wiki.loading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : (
            <article data-testid="public-wiki-content" className="whitespace-pre-wrap text-sm text-slate-800">
              {wiki.content || 'This concept has no wiki article yet.'}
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
