import { useEffect, useState } from 'react';

import { getStoredUserToken } from '../utils/authSession';

/**
 * Asks the editor API whether the signed-in visitor may open the concept in the
 * editor, using the session the editor stored on this origin. Resolves the
 * same-origin editor path, or null for every other outcome (no session, 401,
 * denial, malformed answer, network failure): the reader shows no link then.
 */
async function fetchEditorPath({ fetchImpl, apiBaseUrl, publicSlug, conceptUuid, signal }) {
  const token = getStoredUserToken();
  if (!token) return null;
  const query = conceptUuid ? `?concept_uuid=${encodeURIComponent(conceptUuid)}` : '';
  const url = `${apiBaseUrl}/registry/knowledgebases/by-public-slug/${encodeURIComponent(publicSlug)}/editor-access${query}`;
  try {
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', signal });
    if (!response.ok) return null;
    const body = await response.json();
    const editorRoot = `/${publicSlug}/editor`;
    const path = body?.editor_path;
    const inEditor = typeof path === 'string' && (path === editorRoot || path.startsWith(`${editorRoot}/`));
    return body?.can_open === true && inEditor ? path : null;
  } catch {
    return null;
  }
}

/**
 * The editor path for the concept in focus (or the knowledge base), or null.
 * Re-asked whenever the focus changes and whenever the window regains focus, so
 * signing in or out in the editor tab is noticed without a reload. An answer
 * for a focus that is no longer current is dropped.
 */
export function useEditorAccess({ fetchImpl, apiBaseUrl, publicSlug, conceptUuid, enabled }) {
  const [revalidation, setRevalidation] = useState(0);
  const [answer, setAnswer] = useState({ key: null, editorPath: null });
  const key = `${conceptUuid ?? ''}`;

  useEffect(() => {
    if (!enabled) return undefined;
    const onFocus = () => setRevalidation((count) => count + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !apiBaseUrl || !publicSlug) return undefined;
    const controller = new AbortController();
    const doFetch = fetchImpl ?? ((...args) => globalThis.fetch(...args));
    fetchEditorPath({ fetchImpl: doFetch, apiBaseUrl, publicSlug, conceptUuid, signal: controller.signal }).then((editorPath) => {
      if (!controller.signal.aborted) setAnswer({ key, editorPath });
    });
    return () => controller.abort();
  }, [enabled, fetchImpl, apiBaseUrl, publicSlug, conceptUuid, key, revalidation]);

  return enabled && answer.key === key ? answer.editorPath : null;
}
