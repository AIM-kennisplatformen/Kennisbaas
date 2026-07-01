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

// ── Teams / membership / invitations (issue #43) ─────────────────
//
// All endpoints live under /registry/teams (distinct from the legacy slug-based
// /teams/{slug} graph path). They require the user identity token, so they go
// through authedFetch/authedJson — except accept-invitation, which is driven by
// a token from the invite email and so is a public POST.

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

/** Decline a pending invitation (invitee). Public — no identity token needed. */
export async function declineTeamInvitation(invitationId) {
  return publicPost(
    `/registry/teams/invitations/${encodeURIComponent(invitationId)}/decline`,
    {},
    'Could not decline the invitation.',
  );
}

/**
 * Accept a team invitation via its email token. `newPassword` is required only
 * when the invitee has no account yet (the backend creates it then). Public —
 * the token is the authorization.
 */
export async function acceptTeamInvitation(token, newPassword) {
  const body = newPassword ? { token, new_password: newPassword } : { token };
  return publicPost(
    '/registry/teams/invitations/accept',
    body,
    'Could not accept the invitation.',
  );
}
