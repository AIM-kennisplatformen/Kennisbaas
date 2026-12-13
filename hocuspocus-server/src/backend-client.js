import { ACTIVITY_CAPTURE_FORMAT } from './room-registry.js';

const MAX_ERROR_BODY_LENGTH = 500;

function sanitizeResponseBody(body) {
  return String(body ?? '')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/("(?:authorization|cookie|token|password)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .slice(0, MAX_ERROR_BODY_LENGTH);
}

// Contract errors carry `detail.errorCode`; anything else stays unclassified.
function parseBackendErrorCode(body) {
  try {
    const code = JSON.parse(body)?.detail?.errorCode;
    return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : null;
  } catch { return null; }
}

function normalizeGraph(payload) {
  if (!Array.isArray(payload?.concepts) || !Array.isArray(payload?.arrows)) {
    throw new Error('Structured graph response must contain concepts and arrows arrays');
  }
  return {
    concepts: payload.concepts,
    arrows: payload.arrows,
    checkpoint: payload?.checkpoint,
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
      const rawBody = await response.text().catch(() => '');
      const responseBody = sanitizeResponseBody(rawBody);
      const suffix = responseBody ? `: ${responseBody}` : '';
      const error = new Error(`Backend request failed (${method} ${path}): HTTP ${response.status}${suffix}`);
      error.status = response.status;
      const backendErrorCode = parseBackendErrorCode(rawBody);
      if (backendErrorCode) error.backendErrorCode = backendErrorCode;
      if (response.status === 409) {
        try {
          if (JSON.parse(responseBody)?.detail?.errorCode === 'ACTIVITY_BACKEND_INCOMPATIBLE') {
            error.code = 'ACTIVITY_BACKEND_INCOMPATIBLE';
          }
        } catch { /* Non-contract error bodies keep their normal unavailable result. */ }
      }
      throw error;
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
      return request(`/internal/knowledgebases/${encodeURIComponent(kbSlug)}/startup-status?activity_capture_format=${ACTIVITY_CAPTURE_FORMAT}`);
    },

    applyDelta(kbSlug, batch) {
      return request(`/internal/knowledgebases/${encodeURIComponent(kbSlug)}/delta`, {
        method: 'POST',
        body: batch,
      });
    },

    async capturePublication(kbSlug, attemptId, body) {
      const payload = await request(
        `/internal/knowledgebases/${encodeURIComponent(kbSlug)}/publication/attempts/${encodeURIComponent(attemptId)}/capture`,
        { method: 'POST', body },
      );
      if (payload?.status !== 'captured') throw new Error('Backend capture response must report status "captured"');
      return payload;
    },

    fetchConceptTemplates(kbSlug) {
      return request(`/schema/internal/knowledgebases/${encodeURIComponent(kbSlug)}/concept-types`);
    },

  };
}
