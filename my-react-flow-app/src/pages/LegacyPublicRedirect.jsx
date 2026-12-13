import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { editorPath } from '../utils/editorRoutes';
import { fetchLegacyPublicUrl, resolveKnowledgebase } from '../utils/publicationApi';

/**
 * The retired editor-host `/public/:slug` page. It has no reader of its own:
 * the backend maps the old editor slug to the knowledge base's canonical
 * public address, and this page sends the visitor there. An unknown or deleted
 * slug gets a plain message, never a guess.
 */
export function LegacyPublicRedirect() {
  const { slug } = useParams();
  const [outcome, setOutcome] = useState({ slug: null, result: 'pending' });
  const result = outcome.slug === slug ? outcome.result : 'pending';

  useEffect(() => {
    let current = true;
    fetchLegacyPublicUrl(slug).then(
      (publicUrl) => {
        if (!current) return;
        if (publicUrl) {
          window.location.replace(publicUrl);
        } else {
          setOutcome({ slug, result: 'gone' });
        }
      },
      () => {
        if (current) setOutcome({ slug, result: 'error' });
      },
    );
    return () => { current = false; };
  }, [slug]);

  if (result === 'pending') {
    return <p role="status" className="p-8 text-slate-600">Taking you to the published site…</p>;
  }
  return (
    <main className="mx-auto max-w-lg p-8">
      <h1 className="text-xl font-semibold text-slate-900">
        {result === 'gone' ? 'This page no longer exists' : 'This page could not be opened'}
      </h1>
      <p className="mt-2 text-slate-600">
        {result === 'gone'
          ? 'There is no published site at this address.'
          : 'The server did not answer. Try again in a moment.'}
      </p>
    </main>
  );
}

/**
 * Sends an editor slug to the knowledge base's editor address,
 * `/<public-slug>/editor[/concepts/<uuid>]` plus `search` (a shared filter
 * link keeps its `?filter=`), replacing this history entry.
 * An unknown, deleted or forbidden knowledge base (404/403) goes to `/`, or to
 * `onFailed` when given; any other failure offers a retry.
 */
export function EditorRedirect({ editorSlug, conceptUuid, search = '', onFailed }) {
  const navigate = useNavigate();
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;
  const [attempt, setAttempt] = useState(0);
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setUnreachable(false);
    resolveKnowledgebase({ slug: editorSlug, signal: controller.signal }).then(
      (kb) => {
        if (controller.signal.aborted) return;
        if (kb?.public_slug) {
          navigate(editorPath(kb.public_slug, conceptUuid) + search, { replace: true });
        } else if (onFailedRef.current) {
          onFailedRef.current();
        } else {
          navigate('/', { replace: true });
        }
      },
      (error) => {
        if (controller.signal.aborted) return;
        if (error?.status === 404 || error?.status === 403) {
          if (onFailedRef.current) onFailedRef.current();
          else navigate('/', { replace: true });
        } else {
          setUnreachable(true);
        }
      },
    );
    return () => controller.abort();
  }, [editorSlug, conceptUuid, search, attempt, navigate]);

  if (unreachable) {
    return (
      <main className="mx-auto max-w-lg p-8">
        <h1 className="text-xl font-semibold text-slate-900">This page could not be opened</h1>
        <p role="alert" className="mt-2 text-slate-600">The server did not answer. Try again in a moment.</p>
        <button type="button" className="mt-4 underline" onClick={() => setAttempt((count) => count + 1)}>
          Try again
        </button>
      </main>
    );
  }
  return <p role="status" className="p-8 text-slate-600">Opening the knowledge base…</p>;
}

/** The retired `/kb/:slug` and `/kb/:slug/node/:conceptUuid` editor routes; a shared filter stays in the query. */
export function LegacyEditorRedirect() {
  const { slug, conceptUuid } = useParams();
  const { search } = useLocation();
  return <EditorRedirect editorSlug={slug} conceptUuid={conceptUuid} search={search} />;
}
