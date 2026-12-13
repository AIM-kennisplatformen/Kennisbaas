import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { fetchPublishedSites } from '../utils/publicationApi';

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

/**
 * The start page for people who are not signed in: every published knowledge
 * base, and a way into the editor. The list is public, so no token is sent.
 * Sites are plain links: a published site is served by the backend, not by this
 * app, so following one is always a full page load.
 */
export function PublishedSitesDirectory() {
  const [state, setState] = useState({ status: 'loading', sites: [] });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', sites: [] });
    fetchPublishedSites({ signal: controller.signal }).then(
      (sites) => {
        if (!controller.signal.aborted) setState({ status: 'ready', sites });
      },
      (error) => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        setState({ status: 'error', sites: [] });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  return (
    <main className="mx-auto max-w-2xl p-8">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-slate-900">Published knowledge bases</h1>
        <Link to="/login" data-testid="directory-sign-in" className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-900 hover:bg-slate-50">
          Sign in
        </Link>
      </header>

      {state.status === 'loading' && (
        <p role="status" className="mt-6 text-slate-600">Loading the published knowledge bases…</p>
      )}

      {state.status === 'error' && (
        <div role="alert" className="mt-6 text-slate-700">
          <p>The published knowledge bases could not be loaded.</p>
          <button type="button" className="mt-2 underline" onClick={retry}>Try again</button>
        </div>
      )}

      {state.status === 'ready' && state.sites.length === 0 && (
        <p data-testid="directory-empty" className="mt-6 text-slate-600">No knowledge bases have been published yet.</p>
      )}

      {state.status === 'ready' && state.sites.length > 0 && (
        <ul className="mt-6 divide-y divide-slate-200" data-testid="directory-list">
          {state.sites.map((site) => (
            <li key={site.public_slug} className="py-3">
              <a href={site.url} className="text-lg text-slate-900 underline">{site.title}</a>
              {site.last_published_at && (
                <p className="text-sm text-slate-600">
                  Last published <time dateTime={site.last_published_at}>{formatDate(site.last_published_at)}</time>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
