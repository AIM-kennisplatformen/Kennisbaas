import { clearStoredUserToken, getStoredUserToken } from './authSession';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export { BACKEND_URL };

/**
 * fetch wrapper that injects the user identity Bearer token (issue #82) and
 * normalizes JSON handling. On a 401 it clears the stored user token so the app
 * re-gates to the login screen.
 *
 * @param {string} path - path beginning with '/', appended to BACKEND_URL.
 * @param {RequestInit & { json?: unknown }} [options]
 */
export async function authedFetch(path, options = {}) {
  const { json, headers, ...rest } = options;
  const token = getStoredUserToken();

  const finalHeaders = {
    Accept: 'application/json',
    ...(headers || {}),
  };

  let body = rest.body;
  if (json !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }

  if (token) {
    finalHeaders.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${BACKEND_URL}${path}`, {
    ...rest,
    headers: finalHeaders,
    body,
  });

  if (response.status === 401) {
    clearStoredUserToken();
  }

  return response;
}

/**
 * Parse a Response body as JSON (tolerating empty/non-JSON bodies) and throw a
 * descriptive Error on a non-2xx status. Shared by all JSON callers so the
 * detail-extraction and error-shaping logic lives in one place.
 */
async function parseJsonOrThrow(response, fallbackDetail) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data && typeof data.detail === 'string'
      ? data.detail
      : (fallbackDetail || `Request failed (${response.status})`);
    const error = new Error(detail);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

/** Convenience: authedFetch + parse JSON, throwing on non-2xx with detail. */
export async function authedJson(path, options = {}) {
  const response = await authedFetch(path, options);
  return parseJsonOrThrow(response);
}

/** Log in with email + password; returns the login response on success. */
export async function loginWithEmailPassword(email, password) {
  const response = await fetch(`${BACKEND_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return parseJsonOrThrow(response, 'Invalid email or password.');
}

/** Unauthenticated POST helper that parses JSON and throws on non-2xx. */
async function publicPost(path, body, fallbackDetail) {
  const response = await fetch(`${BACKEND_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJsonOrThrow(response, fallbackDetail);
}

/**
 * Begin a password reset (issue #82, AC-14). Always resolves on a 200 — the
 * backend never reveals whether the email exists (no account enumeration). In
 * dev the response may carry a `reset_token`; in production it is null and the
 * link is emailed.
 */
export async function requestPasswordReset(email) {
  return publicPost('/auth/request-password-reset', { email }, 'Could not start password reset.');
}

/** Complete a password reset using a single-use reset token. */
export async function resetPassword(resetToken, newPassword) {
  return publicPost(
    '/auth/reset-password',
    { reset_token: resetToken, new_password: newPassword },
    'Could not reset your password.',
  );
}

/** Activate an invited account by setting its initial password. */
export async function acceptInvite(inviteToken, newPassword) {
  return publicPost(
    '/auth/accept-invite',
    { invite_token: inviteToken, new_password: newPassword },
    'Could not activate your account.',
  );
}
