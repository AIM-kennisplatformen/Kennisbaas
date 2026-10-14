import { clearStoredUserToken, getStoredUserToken } from './authSession';
import { notifyUserSessionExpired } from '../hooks/useUserSession';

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

  if (response.status === 401 && token && getStoredUserToken() === token) {
    clearStoredUserToken();
    notifyUserSessionExpired();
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
    error.code = response.headers.get('X-Auth-Error-Code') || data?.code || '';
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

/**
 * DEV-ONLY: list users for the sign-in "log in as user" select.
 * Backed by `GET /auth/dev-users`, which only exists when the backend has
 * `ALLOW_DEV_LOGIN=true`. Returns [] if the endpoint is disabled/unreachable so
 * the caller can simply hide the select.
 */
export async function fetchDevUsers() {
  try {
    const response = await fetch(`${BACKEND_URL}/auth/dev-users`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return [];
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/**
 * DEV-ONLY: log in as the given user without a password via `POST /auth/dev-login`.
 * Returns the same login response shape as `loginWithEmailPassword`.
 */
export async function devLoginAs({ userId, email } = {}) {
  const response = await fetch(`${BACKEND_URL}/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ user_id: userId ?? null, email: email ?? null }),
  });
  return parseJsonOrThrow(response, 'Dev login failed.');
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

export async function changePassword(currentPassword, newPassword) {
  return authedJson('/auth/change-password', {
    method: 'POST',
    json: { current_password: currentPassword, new_password: newPassword },
  });
}

// ── Teams / membership / invitations (issue #43) ─────────────────

/** List the teams the current user can see (own teams, or all for an admin). */
export async function listTeams() {
  return authedJson('/registry/teams');
}

/** Create a team; the creator becomes its owner. */
export async function createTeam(name) {
  return authedJson('/registry/teams', { method: 'POST', json: { name } });
}

/** Rename a team (owner/admin). */
export async function renameTeam(teamId, name) {
  return authedJson(`/registry/teams/${encodeURIComponent(teamId)}`, {
    method: 'PATCH',
    json: { name },
  });
}

/** Delete a team and cascade its memberships/invitations (owner/admin). */
export async function deleteTeam(teamId) {
  const response = await authedFetch(`/registry/teams/${encodeURIComponent(teamId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    return parseJsonOrThrow(response, 'Could not delete the team.');
  }
  return true;
}

/** List a team's members with their owner flags. */
export async function listTeamMembers(teamId) {
  return authedJson(`/registry/teams/${encodeURIComponent(teamId)}/members`);
}

/** List a team's invitations. */
export async function listTeamInvitations(teamId) {
  return authedJson(`/registry/teams/${encodeURIComponent(teamId)}/invitations`);
}

/** Invite an email to a team you own or belong to. */
export async function inviteToTeam(teamId, email) {
  return authedJson(`/registry/teams/${encodeURIComponent(teamId)}/invitations`, {
    method: 'POST',
    json: { email },
  });
}

/** Promote/transfer ownership of a member (owner/admin). */
export async function setTeamOwner(teamId, userId, isOwner = true) {
  return authedJson(`/registry/teams/${encodeURIComponent(teamId)}/owners`, {
    method: 'POST',
    json: { user_id: userId, is_owner: isOwner },
  });
}

/** Admin: add a user to any team. */
export async function addTeamMember(teamId, userId, isOwner = false) {
  return authedJson(`/registry/teams/${encodeURIComponent(teamId)}/members`, {
    method: 'POST',
    json: { user_id: userId, is_owner: isOwner },
  });
}

/** Remove a member from a team (owner/admin). */
export async function removeTeamMember(teamId, userId) {
  const response = await authedFetch(
    `/registry/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
  if (!response.ok) {
    return parseJsonOrThrow(response, 'Could not remove the member.');
  }
  return true;
}

/** Revoke a pending invitation (inviter/owner/admin). */
export async function revokeTeamInvitation(invitationId) {
  return authedJson(
    `/registry/teams/invitations/${encodeURIComponent(invitationId)}/revoke`,
    { method: 'POST' },
  );
}

/** Decline a pending invitation using the signed email token. */
export async function declineTeamInvitation(token) {
  return publicPost(
    '/registry/teams/invitations/decline',
    { token },
    'Could not decline the invitation.',
  );
}

export async function inspectTeamInvitation(token) {
  return publicPost(
    '/registry/teams/invitations/inspect',
    { token },
    'Could not inspect the invitation.',
  );
}

/** Accept a team invitation via its email token. */
export async function acceptTeamInvitation(token, newPassword) {
  const body = newPassword ? { token, new_password: newPassword } : { token };
  return publicPost(
    '/registry/teams/invitations/accept',
    body,
    'Could not accept the invitation.',
  );
}

// ── Knowledgebases (issue #44 / story 036) ───────────────────────

/** List knowledgebases (admin sees all; Phase 2 filters to accessible). */
export async function listKnowledgebases() {
  return authedJson('/registry/knowledgebases');
}

/**
 * The caller's teams, each with the knowledgebases that team can access.
 * Shape: `[{ team_id, team_name, knowledgebases: [{ kb_id, name, slug,
 * schema_name }] }]`. Drives the combined entry screen (KBs grouped by team).
 */
export async function listMyKnowledgebaseAccess() {
  return authedJson('/registry/knowledgebases/my-access');
}

/** Create a knowledgebase with a domain schema; provisions its graph DB (admin). */
export async function createKnowledgebase(name, schemaName) {
  return authedJson('/registry/knowledgebases', {
    method: 'POST',
    json: { name, schema_name: schemaName },
  });
}

/** Rename a knowledgebase (admin). */
export async function renameKnowledgebase(kbId, name) {
  return authedJson(`/registry/knowledgebases/${encodeURIComponent(kbId)}`, {
    method: 'PATCH',
    json: { name },
  });
}

/** Delete a knowledgebase and drop its backing graph DB (admin). */
export async function deleteKnowledgebase(kbId) {
  const response = await authedFetch(
    `/registry/knowledgebases/${encodeURIComponent(kbId)}`,
    { method: 'DELETE' },
  );
  if (!response.ok) {
    return parseJsonOrThrow(response, 'Could not delete the knowledgebase.');
  }
  return true;
}

/** List the teams assigned to a knowledgebase. */
export async function listAssignedTeams(kbId) {
  return authedJson(`/registry/knowledgebases/${encodeURIComponent(kbId)}/teams`);
}

/** Assign a global team to a knowledgebase (admin). */
export async function assignTeamToKnowledgebase(kbId, teamId) {
  return authedJson(`/registry/knowledgebases/${encodeURIComponent(kbId)}/teams`, {
    method: 'POST',
    json: { team_id: teamId },
  });
}

/** Remove a team's assignment from a knowledgebase (admin). */
export async function unassignTeamFromKnowledgebase(kbId, teamId) {
  const response = await authedFetch(
    `/registry/knowledgebases/${encodeURIComponent(kbId)}/teams/${encodeURIComponent(teamId)}`,
    { method: 'DELETE' },
  );
  if (!response.ok) {
    return parseJsonOrThrow(response, 'Could not unassign the team.');
  }
  return true;
}

/** List the caller's eligible teams for entering a knowledgebase. */
export async function listEligibleTeams(kbId) {
  return authedJson(
    `/registry/knowledgebases/${encodeURIComponent(kbId)}/eligible-teams`,
  );
}

export async function listSubsetValues(kbId) {
  return authedJson(`/registry/knowledgebases/${encodeURIComponent(kbId)}/subsets`);
}

export async function replaceSubsetValues(kbId, values) {
  return authedJson(`/registry/knowledgebases/${encodeURIComponent(kbId)}/subsets`, {
    method: 'PUT',
    json: { values },
  });
}

export async function getTeamSubsetContext(kbId, teamId) {
  return authedJson(
    `/registry/knowledgebases/${encodeURIComponent(kbId)}/teams/${encodeURIComponent(teamId)}/subsets`,
  );
}

export async function replaceTeamSubsets(kbId, teamId, values) {
  return authedJson(
    `/registry/knowledgebases/${encodeURIComponent(kbId)}/teams/${encodeURIComponent(teamId)}/subsets`,
    { method: 'PUT', json: { values } },
  );
}

/**
 * Enter a knowledgebase, obtaining a KB room/entry token (issue #44, AC-3/AC-10).
 * Pass `teamId` to enter as that team, or `adminContext: true` (admins only) to
 * enter without a membership. The backend enforces eligibility (AC-4).
 */
export async function knowledgebaseLogin(kbSlug, { teamId, adminContext } = {}) {
  const json = { kb_slug: kbSlug };
  if (adminContext) {
    json.admin_context = true;
  }
  if (teamId) {
    json.team_id = teamId;
  }
  return authedJson('/auth/kb-login', { method: 'POST', json });
}
