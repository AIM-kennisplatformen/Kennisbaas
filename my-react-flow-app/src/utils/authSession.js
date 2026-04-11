export const AUTH_TOKEN_STORAGE_KEY = 'kg.auth.token';
export const AUTH_USERNAME_STORAGE_KEY = 'kg.auth.username';
export const AUTH_TEAM_STORAGE_KEY = 'kg.auth.teamSlug';
export const AUTH_SCHEMA_STORAGE_KEY = 'kg.auth.schemaName';

function isBrowser() {
  return typeof window !== 'undefined';
}

export function decodeJwtPayload(token) {
  if (!token || !isBrowser()) {
    return null;
  }

  try {
    const payloadSegment = token.split('.')[1];
    if (!payloadSegment) {
      return null;
    }

    const normalized = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    return JSON.parse(window.atob(padded));
  } catch {
    return null;
  }
}

export function getStoredAuthToken() {
  if (!isBrowser()) {
    return null;
  }

  return window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
}

export function setStoredAuthToken(token) {
  if (!isBrowser()) {
    return;
  }

  window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
}

export function clearStoredAuthToken() {
  if (!isBrowser()) {
    return;
  }

  window.sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
}

export function getRememberedAuthIdentity() {
  if (!isBrowser()) {
    return { username: '', teamSlug: '', schemaName: '' };
  }

  return {
    username: window.localStorage.getItem(AUTH_USERNAME_STORAGE_KEY) || '',
    teamSlug: window.localStorage.getItem(AUTH_TEAM_STORAGE_KEY) || '',
    schemaName: window.localStorage.getItem(AUTH_SCHEMA_STORAGE_KEY) || '',
  };
}

export function rememberAuthIdentity({ username, teamSlug, schemaName }) {
  if (!isBrowser()) {
    return;
  }

  window.localStorage.setItem(AUTH_USERNAME_STORAGE_KEY, username);
  window.localStorage.setItem(AUTH_TEAM_STORAGE_KEY, teamSlug);
  window.localStorage.setItem(AUTH_SCHEMA_STORAGE_KEY, schemaName || '');
}

export function getStoredAuthSession() {
  const token = getStoredAuthToken();
  if (!token) {
    return null;
  }

  const payload = decodeJwtPayload(token) || {};
  const remembered = getRememberedAuthIdentity();

  const username = typeof payload.username === 'string' && payload.username.trim().length > 0
    ? payload.username.trim()
    : remembered.username;

  const teamSlug = typeof payload.team_slug === 'string' && payload.team_slug.trim().length > 0
    ? payload.team_slug.trim()
    : remembered.teamSlug;

  const schemaName = typeof payload.schema_name === 'string' && payload.schema_name.trim().length > 0
    ? payload.schema_name.trim()
    : remembered.schemaName;

  return {
    token,
    username,
    teamSlug,
    schemaName,
  };
}
