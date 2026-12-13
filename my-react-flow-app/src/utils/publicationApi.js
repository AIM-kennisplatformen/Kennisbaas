import { authedFetch, BACKEND_URL } from './apiClient';

/**
 * Editor-side client for a knowledge base's published site. Every function
 * takes the immutable kb_id (never the editor slug) and throws a
 * PublicationApiError built from the server's `{errorCode, message}` detail.
 */

export class PublicationApiError extends Error {
  constructor({ status = 0, code = '', message = '' }) {
    super(message || `Request failed (${status})`);
    this.name = 'PublicationApiError';
    this.status = status;
    this.code = code;
  }
}

/** An attempt that is still reserving, capturing or building. */
export const LIVE_ATTEMPT_STATUSES = new Set(['reserved', 'capturing', 'building']);
/** An attempt that has ended; nothing about it changes any more. */
export const TERMINAL_ATTEMPT_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export function isLiveAttempt(attempt) {
  return Boolean(attempt) && LIVE_ATTEMPT_STATUSES.has(attempt.status);
}

export function isTerminalAttempt(attempt) {
  return Boolean(attempt) && TERMINAL_ATTEMPT_STATUSES.has(attempt.status);
}

async function toError(response) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const detail = body?.detail;
  if (detail && typeof detail === 'object') {
    return new PublicationApiError({ status: response.status, code: detail.errorCode || '', message: detail.message || '' });
  }
  return new PublicationApiError({ status: response.status, message: typeof detail === 'string' ? detail : '' });
}

async function request(path, options) {
  let response;
  try {
    response = await authedFetch(path, options);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new PublicationApiError({ message: 'The server could not be reached.' });
  }
  if (!response.ok) throw await toError(response);
  return response;
}

function publicationPath(kbId) {
  return `/registry/knowledgebases/${encodeURIComponent(kbId)}/publication`;
}

/** `PublicationStatus` for a knowledge base (contracts: Editor API). */
export async function fetchPublication(kbId, { signal } = {}) {
  const response = await request(publicationPath(kbId), { signal });
  return response.json();
}

/** Reserve a publish attempt. Resolves `{ attempt_id, publication }`. */
export async function createPublishAttempt(kbId, { confirmPublic }) {
  const response = await request(`${publicationPath(kbId)}/attempts`, {
    method: 'POST',
    json: { confirm_public: Boolean(confirmPublic) },
  });
  return response.json();
}

/** Tell the server the publisher could not complete the capture barrier. */
export async function reportPublishFailure(kbId, attemptId, errorCode) {
  await request(`${publicationPath(kbId)}/attempts/${encodeURIComponent(attemptId)}/fail`, {
    method: 'POST',
    json: { error_code: errorCode },
  });
}

/** Admin takedown. Resolves the new `PublicationStatus`. */
export async function takeDownPublication(kbId) {
  const response = await request(publicationPath(kbId), { method: 'DELETE' });
  return response.json();
}

/**
 * The canonical homepage for an old editor-host `/public/:slug` link, or null
 * when the knowledge base no longer exists. Anonymous: no token is sent.
 */
export async function fetchLegacyPublicUrl(slug) {
  let response;
  try {
    response = await fetch(`${BACKEND_URL}/legacy-public/${encodeURIComponent(slug)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    throw new PublicationApiError({ message: 'The server could not be reached.' });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw await toError(response);
  const body = await response.json();
  return typeof body?.public_url === 'string' && body.public_url ? body.public_url : null;
}

/**
 * The knowledge base behind a public slug (`{ publicSlug }`) or an editor slug
 * (`{ slug }`): the `KnowledgebaseResponse`, with its `slug` (editor slug, the
 * key of rooms and API paths) and `public_slug`. Rejects with a
 * PublicationApiError whose `status` is 404 (unknown, retired or deleted) or
 * 403 (the account may not open it).
 */
export async function resolveKnowledgebase({ publicSlug, slug, signal } = {}) {
  const query = publicSlug !== undefined
    ? `public_slug=${encodeURIComponent(publicSlug)}`
    : `slug=${encodeURIComponent(slug)}`;
  const response = await request(`/registry/knowledgebases/resolve?${query}`, { signal });
  return response.json();
}

/**
 * The anonymous directory of published sites: `[{ public_slug, title, url,
 * last_published_at }]`. No Authorization header is sent.
 */
export async function fetchPublishedSites({ signal } = {}) {
  let response;
  try {
    response = await fetch(`${BACKEND_URL}/published-sites`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new PublicationApiError({ message: 'The server could not be reached.' });
  }
  if (!response.ok) throw await toError(response);
  const body = await response.json();
  return Array.isArray(body?.sites) ? body.sites : [];
}
