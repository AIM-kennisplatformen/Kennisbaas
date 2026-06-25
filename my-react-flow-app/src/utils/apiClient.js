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

/** Convenience: authedFetch + parse JSON, throwing on non-2xx with detail. */
export async function authedJson(path, options = {}) {
  const response = await authedFetch(path, options);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data && typeof data.detail === 'string' ? data.detail : `Request failed (${response.status})`;
    const error = new Error(detail);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

/** Log in with email + password; returns the login response on success. */
export async function loginWithEmailPassword(email, password) {
  const response = await fetch(`${BACKEND_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data && typeof data.detail === 'string' ? data.detail : 'Invalid email or password.';
    const error = new Error(detail);
    error.status = response.status;
    throw error;
  }
  return data;
}
