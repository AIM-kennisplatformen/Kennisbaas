export const AUTH_TOKEN_STORAGE_KEY = 'kg.auth.token';
export const AUTH_USERNAME_STORAGE_KEY = 'kg.auth.username';
export const AUTH_TEAM_STORAGE_KEY = 'kg.auth.teamSlug';
export const AUTH_SCHEMA_STORAGE_KEY = 'kg.auth.schemaName';

// Real user-identity token (issue #82). Stored in localStorage so the session
// survives a tab reload (AC-4), distinct from the per-tab team token above.
export const USER_TOKEN_STORAGE_KEY = 'kg.auth.userToken';

// Last knowledgebase the user entered (issue #44, AC-6 default destination).
export const LAST_KB_STORAGE_KEY = 'kg.kb.lastSlug';

// The knowledgebase + team the user is currently entered into, captured at
// entry so the graph editor's identity panel can show human-readable names
// (the room slug alone can't tell KB name or which team was chosen). Stored in
// sessionStorage, keyed by KB slug, so a reload restores the right labels.
export const CURRENT_ENTRY_STORAGE_KEY = 'kg.kb.currentEntry';

function isBrowser() {
  return typeof window !== 'undefined';
}

/** Record the last knowledgebase the user entered (AC-6 default destination). */
export function setLastKnowledgebaseSlug(slug) {
  if (!isBrowser() || !slug) {
    return;
  }
  window.localStorage.setItem(LAST_KB_STORAGE_KEY, slug);
}

/** Read the last knowledgebase the user entered, or null. */
export function getLastKnowledgebaseSlug() {
  if (!isBrowser()) {
    return null;
  }
  return window.localStorage.getItem(LAST_KB_STORAGE_KEY);
}

/**
 * Record the knowledgebase + team the user just entered, so the graph editor
 * can label them. `{ kbSlug, kbName, teamId, teamName }`.
 */
export function setCurrentEntry(entry) {
  if (!isBrowser() || !entry?.kbSlug) {
    return;
  }
  window.sessionStorage.setItem(
    CURRENT_ENTRY_STORAGE_KEY,
    JSON.stringify({
      kbSlug: entry.kbSlug,
      kbName: entry.kbName || '',
      teamId: entry.teamId || '',
      teamName: entry.teamName || '',
    }),
  );
}

/**
 * Read the current entry context for the given KB slug, or null when absent or
 * for a different KB (a stale record from a previous room is ignored).
 */
export function getCurrentEntry(kbSlug) {
  if (!isBrowser()) {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(CURRENT_ENTRY_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (kbSlug && parsed?.kbSlug && parsed.kbSlug !== kbSlug) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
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

// ── User-identity session (issue #82) ───────────────────────────

export function getStoredUserToken() {
  if (!isBrowser()) {
    return null;
  }
  return window.localStorage.getItem(USER_TOKEN_STORAGE_KEY);
}

export function setStoredUserToken(token) {
  if (!isBrowser()) {
    return;
  }
  window.localStorage.setItem(USER_TOKEN_STORAGE_KEY, token);
}

export function clearStoredUserToken() {
  if (!isBrowser()) {
    return;
  }
  window.localStorage.removeItem(USER_TOKEN_STORAGE_KEY);
}

/**
 * Returns true when a JWT is structurally a 3-segment token whose `exp` claim
 * (if present) is still in the future. Used to treat expired tokens as logged
 * out without a server round-trip (AC-6).
 */
export function isUserTokenValid(token) {
  if (!token || token.split('.').length !== 3) {
    return false;
  }
  const payload = decodeJwtPayload(token);
  if (!payload) {
    return false;
  }
  if (typeof payload.exp === 'number') {
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (payload.exp <= nowSeconds) {
      return false;
    }
  }
  return true;
}

/**
 * Returns the authenticated user session ({ token, userId, email, name,
 * isAdmin }) or null. PURE: expired/structurally-invalid tokens are treated as
 * "no session" but are NOT cleared here — clearing is a side-effect and must
 * not happen during render. Call `purgeExpiredUserToken()` from an effect (or
 * rely on the apiClient 401 handler) to remove a stale token from storage.
 */
export function getStoredUserSession() {
  const token = getStoredUserToken();
  if (!token || !isUserTokenValid(token)) {
    return null;
  }
  const payload = decodeJwtPayload(token) || {};
  return {
    token,
    userId: typeof payload.sub === 'string' ? payload.sub : '',
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name : '',
    isAdmin: payload.is_admin === true,
  };
}

/**
 * Side-effecting cleanup: removes the stored user token when it is expired or
 * structurally invalid. Safe to call from a React effect; never from render.
 * Returns true when a token was purged.
 */
export function purgeExpiredUserToken() {
  const token = getStoredUserToken();
  if (token && !isUserTokenValid(token)) {
    clearStoredUserToken();
    return true;
  }
  return false;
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
