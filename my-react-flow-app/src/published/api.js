/**
 * Same-origin JSON reads for the published site.
 *
 * Snapshot reads never carry credentials: every request is a same-origin
 * `<base_path>/api/*` path, sent with `credentials: 'omit'`. The snapshot the
 * browser is showing travels in `X-Published-Snapshot`, so the server can tell
 * us when a newer version has replaced it.
 */

export const GROUP_PAGE_SIZE = 60;
export const SEARCH_LIMIT = 20;

/** `kind`: snapshot-changed | unpublished | not-found | temporary */
export class PublishedApiError extends Error {
  constructor(kind, { snapshotId = null, status = 0 } = {}) {
    super(`Published site request failed: ${kind}`);
    this.name = 'PublishedApiError';
    this.kind = kind;
    this.snapshotId = snapshotId;
    this.status = status;
  }
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function createPublishedApi({ fetchImpl, getSnapshotId, basePath }) {
  const doFetch = fetchImpl ?? ((...args) => globalThis.fetch(...args));

  async function get(path, { fresh = false } = {}) {
    if (!path.startsWith('/api/')) throw new Error('The reader only reads same-origin api paths.');
    const url = `${basePath}${path}`;
    const headers = { Accept: 'application/json' };
    const snapshotId = fresh ? null : getSnapshotId();
    if (snapshotId) headers['X-Published-Snapshot'] = snapshotId;

    let response;
    try {
      response = await doFetch(url, { headers, credentials: 'omit', cache: 'no-store' });
    } catch {
      throw new PublishedApiError('temporary');
    }
    if (response.ok) {
      const body = await readJson(response);
      if (!body) throw new PublishedApiError('temporary', { status: response.status });
      return body;
    }

    const body = await readJson(response);
    const code = body?.error;
    if (response.status === 409 && code === 'SNAPSHOT_CHANGED') {
      throw new PublishedApiError('snapshot-changed', { snapshotId: body.snapshot_id ?? null, status: 409 });
    }
    if (response.status === 404 && code === 'UNPUBLISHED') {
      throw new PublishedApiError('unpublished', { status: 404 });
    }
    if (response.status === 404) throw new PublishedApiError('not-found', { status: 404 });
    throw new PublishedApiError('temporary', { status: response.status });
  }

  return {
    overview: (options) => get('/api/overview', options),
    group: (key, { offset = 0, limit = GROUP_PAGE_SIZE } = {}) =>
      get(`/api/groups/${encodeURIComponent(key)}?offset=${offset}&limit=${limit}`),
    concept: (uuid) => get(`/api/concepts/${encodeURIComponent(uuid)}`),
    search: (query, { limit = SEARCH_LIMIT } = {}) =>
      get(`/api/search?q=${encodeURIComponent(query)}&limit=${limit}`),
  };
}
