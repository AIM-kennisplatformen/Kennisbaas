const MAX_ERROR_BODY_LENGTH = 500;

function sanitizeResponseBody(body) {
  return String(body ?? '')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/("(?:authorization|cookie|token|password)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .slice(0, MAX_ERROR_BODY_LENGTH);
}

function normalizeGraph(payload) {
  return {
    concepts: Array.isArray(payload?.concepts) ? payload.concepts : [],
    arrows: Array.isArray(payload?.arrows) ? payload.arrows : [],
  };
}

/**
 * Create the only HTTP boundary used by Hocuspocus to reach the backend.
 */
export function createBackendClient({ backendUrl, serviceToken, fetchImpl = fetch }) {
  if (!backendUrl) {
    throw new Error('backendUrl is required');
  }
  if (!serviceToken) {
    throw new Error('serviceToken is required');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl must be a function');
  }

  const baseUrl = backendUrl.replace(/\/$/, '');

  async function request(path, { method = 'GET', body } = {}) {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${serviceToken}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      const safeMessage = sanitizeResponseBody(error?.message ?? String(error))
        .split(serviceToken).join('[REDACTED]');
      throw new Error(`Backend request failed (${method} ${path}): ${safeMessage}`);
    }

    if (!response.ok) {
      const responseBody = sanitizeResponseBody(await response.text().catch(() => ''));
      const suffix = responseBody ? `: ${responseBody}` : '';
      throw new Error(`Backend request failed (${method} ${path}): HTTP ${response.status}${suffix}`);
    }

    if (response.status === 204) {
      return null;
    }

    try {
      return await response.json();
    } catch (error) {
      const safeMessage = sanitizeResponseBody(error?.message ?? String(error));
      throw new Error(`Backend returned invalid JSON (${method} ${path}): ${safeMessage}`);
    }
  }

  return {
    async fetchGraph(kbSlug) {
      const payload = await request(`/internal/knowledgebases/${encodeURIComponent(kbSlug)}/graph`);
      return normalizeGraph(payload);
    },

    inspectStartup(kbSlug) {
      return request(`/internal/knowledgebases/${encodeURIComponent(kbSlug)}/startup-status`);
    },

    persistGraph(kbSlug, graph) {
      return request(`/internal/knowledgebases/${encodeURIComponent(kbSlug)}/graph`, {
        method: 'POST',
        body: normalizeGraph(graph),
      });
    },

    fetchConceptTemplates(kbSlug) {
      return request(`/schema/internal/knowledgebases/${encodeURIComponent(kbSlug)}/concept-types`);
    },

    persistWiki(kbSlug, wikis) {
      return request(`/internal/knowledgebases/${encodeURIComponent(kbSlug)}/wiki/bulk`, {
        method: 'POST',
        body: { wikis: Array.isArray(wikis) ? wikis : [] },
      });
    },
  };
}
