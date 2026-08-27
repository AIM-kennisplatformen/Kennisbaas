import { expect, APIRequestContext, request as playwrightRequest } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  ensureRegisteredUser,
  resetUsersRegistry,
} from './user-authentication.steps';
import {
  clearMailbox,
  extractTokenFromBody,
  extractTokenForPathFromBody,
  waitForEmailTo,
} from '../support/mailpit-helpers';

/**
 * API-driven step definitions for teams / membership / invitations (issue #43).
 *
 * These drive the backend registry + API directly (no UI), matching the
 * test-first BDD-E2E convention. The suite is @serial (one worker) and resets
 * the shared registry in the Background, so module-level state is safe.
 *
 * Endpoints under test live at /registry/teams (distinct from the legacy
 * slug-based /teams/{slug} graph path). Identity tokens come from /auth/login.
 */

// ── Shared per-scenario state ────────────────────────────────────

const tokensByEmail = new Map<string, string>();
const passwordsByEmail = new Map<string, string>();
const teamIdsByName = new Map<string, string>();
let activeEmail: string | null = null; // who is "signed in"
// The invitation last created via a Given/When, so decline/accept steps can
// target it without re-deriving ids.
let lastInvitationId: string | null = null;
let lastInvitationToken: string | null = null;
let lastDeclineToken: string | null = null;
let lastResponseStatus = 0;

function resetScenarioState(): void {
  tokensByEmail.clear();
  passwordsByEmail.clear();
  teamIdsByName.clear();
  activeEmail = null;
  lastInvitationId = null;
  lastInvitationToken = null;
  lastDeclineToken = null;
  lastResponseStatus = 0;
}

async function ctx(): Promise<APIRequestContext> {
  return playwrightRequest.newContext();
}

async function loginToken(email: string, password: string): Promise<string> {
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/auth/login`, {
      data: { email, password },
    });
    if (res.status() !== 200) {
      throw new Error(`Login failed for ${email}: ${res.status()} ${await res.text()}`);
    }
    const body = (await res.json()) as { token: string };
    return body.token;
  } finally {
    await request.dispose();
  }
}

function authHeader(email: string): Record<string, string> {
  const token = tokensByEmail.get(email);
  if (!token) {
    throw new Error(`No session token recorded for ${email}; sign them in first.`);
  }
  return { Authorization: `Bearer ${token}` };
}

async function teamIdByName(name: string): Promise<string> {
  const cached = teamIdsByName.get(name);
  if (cached) {
    return cached;
  }
  // Fall back to the admin list so we can resolve teams created by anyone.
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/registry/teams`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const teams = (await res.json()) as Array<{ team_id: string; name: string }>;
    const match = teams.find((t) => t.name === name);
    if (!match) {
      throw new Error(`Team "${name}" not found in the registry.`);
    }
    teamIdsByName.set(name, match.team_id);
    return match.team_id;
  } finally {
    await request.dispose();
  }
}

async function userIdByEmail(email: string): Promise<string> {
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/admin/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const users = (await res.json()) as Array<{ user_id: string; email: string }>;
    const match = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (!match) {
      throw new Error(`User ${email} not found in the registry.`);
    }
    return match.user_id;
  } finally {
    await request.dispose();
  }
}

async function membersOf(team: string, asEmail: string) {
  const teamId = await teamIdByName(team);
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: authHeader(asEmail),
    });
    if (res.status() !== 200) {
      throw new Error(`List members failed: ${res.status()} ${await res.text()}`);
    }
    return (await res.json()) as Array<{ user_id: string; is_owner: boolean }>;
  } finally {
    await request.dispose();
  }
}

/** Admin view of a team's members, or null if the team no longer exists. */
async function adminMembers(
  team: string,
): Promise<Array<{ user_id: string; is_owner: boolean }> | null> {
  let teamId: string;
  try {
    teamId = await teamIdByName(team);
  } catch {
    return null; // team was deleted / never existed
  }
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.status() !== 200) {
      return null;
    }
    return (await res.json()) as Array<{ user_id: string; is_owner: boolean }>;
  } finally {
    await request.dispose();
  }
}

async function isMember(team: string, email: string): Promise<boolean> {
  const members = await adminMembers(team);
  if (members === null) {
    return false;
  }
  let userId: string;
  try {
    userId = await userIdByEmail(email);
  } catch {
    return false;
  }
  return members.some((m) => m.user_id === userId);
}

async function ownerCheck(team: string, email: string): Promise<boolean> {
  const members = await adminMembers(team);
  if (members === null) {
    return false;
  }
  const userId = await userIdByEmail(email);
  return members.some((m) => m.user_id === userId && m.is_owner);
}

async function createTeamAs(email: string, name: string): Promise<string> {
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams`, {
      headers: authHeader(email),
      data: { name },
    });
    lastResponseStatus = res.status();
    if (res.status() !== 201) {
      throw new Error(`Create team failed: ${res.status()} ${await res.text()}`);
    }
    const body = (await res.json()) as { team_id: string };
    teamIdsByName.set(name, body.team_id);
    return body.team_id;
  } finally {
    await request.dispose();
  }
}

async function inviteAs(
  email: string,
  inviteeEmail: string,
  team: string,
): Promise<number> {
  const teamId = await teamIdByName(team);
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/invitations`, {
      headers: authHeader(email),
      data: { email: inviteeEmail },
    });
    lastResponseStatus = res.status();
    if (res.status() === 201) {
      const body = (await res.json()) as { invitation_id: string };
      lastInvitationId = body.invitation_id;
    }
    return res.status();
  } finally {
    await request.dispose();
  }
}

async function fetchInviteToken(inviteeEmail: string): Promise<string> {
  const message = await waitForEmailTo(inviteeEmail, {
    linkPathContains: '/accept-invitation',
  });
  const body = message.Text || message.HTML || '';
  const token = extractTokenForPathFromBody(body, '/accept-invitation') || extractTokenFromBody(body);
  if (!token) {
    throw new Error(`No accept-invitation token found in email to ${inviteeEmail}`);
  }
  return token;
}

async function fetchDeclineToken(inviteeEmail: string): Promise<string> {
  const message = await waitForEmailTo(inviteeEmail, {
    linkPathContains: '/decline-invitation',
  });
  const token = extractTokenForPathFromBody(message.Text || message.HTML || '', '/decline-invitation');
  if (!token) {
    throw new Error(`No decline-invitation token found in email to ${inviteeEmail}`);
  }
  return token;
}

// ── Background / Givens ──────────────────────────────────────────

Given('the users registry has been reset to the bootstrap admin', async () => {
  resetScenarioState();
  await clearMailbox();
  await resetUsersRegistry();
});

Given(
  'a registered user {string} named {string} with password {string}',
  async ({}, email: string, name: string, password: string) => {
    await ensureRegisteredUser(email, password, name, false);
    passwordsByEmail.set(email, password);
  },
);

Given('{string} is signed in', async ({}, email: string) => {
  const password = passwordsByEmail.get(email);
  if (!password) {
    throw new Error(`No password recorded for ${email}; register them first.`);
  }
  tokensByEmail.set(email, await loginToken(email, password));
  activeEmail = email;
});

Given('the bootstrap admin is signed in', async () => {
  tokensByEmail.set(
    BOOTSTRAP_ADMIN_EMAIL,
    await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD),
  );
  activeEmail = BOOTSTRAP_ADMIN_EMAIL;
});

Given('{string} owns a team named {string}', async ({}, email: string, name: string) => {
  if (!tokensByEmail.has(email)) {
    const password = passwordsByEmail.get(email);
    if (!password) {
      throw new Error(`No password recorded for ${email}.`);
    }
    tokensByEmail.set(email, await loginToken(email, password));
  }
  await createTeamAs(email, name);
});

Given('{string} has been added to {string}', async ({}, email: string, team: string) => {
  // Add directly via the admin API so the Given is independent of the invite
  // flow (which has its own scenarios).
  const teamId = await teamIdByName(team);
  const userId = await userIdByEmail(email);
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: { user_id: userId, is_owner: false },
    });
    expect([200, 201]).toContain(res.status());
  } finally {
    await request.dispose();
  }
});

Given(
  '{string} has invited {string} to {string}',
  async ({}, email: string, inviteeEmail: string, team: string) => {
    const status = await inviteAs(email, inviteeEmail, team);
    expect(status).toBe(201);
    lastInvitationToken = await fetchInviteToken(inviteeEmail);
    lastDeclineToken = await fetchDeclineToken(inviteeEmail);
  },
);

// ── Whens ────────────────────────────────────────────────────────

When('{string} creates a team named {string}', async ({}, email: string, name: string) => {
  await createTeamAs(email, name);
});

When('the admin creates a team named {string}', async ({}, name: string) => {
  await createTeamAs(BOOTSTRAP_ADMIN_EMAIL, name);
});

When('the admin renames {string} to {string}', async ({}, oldName: string, newName: string) => {
  const teamId = await teamIdByName(oldName);
  const request = await ctx();
  try {
    const res = await request.patch(`${BACKEND_URL}/registry/teams/${teamId}`, {
      headers: authHeader(BOOTSTRAP_ADMIN_EMAIL),
      data: { name: newName },
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(200);
    teamIdsByName.delete(oldName);
    teamIdsByName.set(newName, teamId);
  } finally {
    await request.dispose();
  }
});

When('the admin deletes {string}', async ({}, name: string) => {
  const teamId = await teamIdByName(name);
  const request = await ctx();
  try {
    const res = await request.delete(`${BACKEND_URL}/registry/teams/${teamId}`, {
      headers: authHeader(BOOTSTRAP_ADMIN_EMAIL),
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(204);
  } finally {
    await request.dispose();
  }
});

When('{string} deletes {string}', async ({}, email: string, name: string) => {
  const teamId = await teamIdByName(name);
  const request = await ctx();
  try {
    const res = await request.delete(`${BACKEND_URL}/registry/teams/${teamId}`, {
      headers: authHeader(email),
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(204);
  } finally {
    await request.dispose();
  }
});

When('{string} views the members of {string}', async ({}, email: string, team: string) => {
  // Materialize the list so the Then steps assert on a known good 200.
  await membersOf(team, email);
});

When(
  '{string} invites {string} to {string}',
  async ({}, email: string, inviteeEmail: string, team: string) => {
    const status = await inviteAs(email, inviteeEmail, team);
    expect(status).toBe(201);
    // Capture the token for later accept steps (when present).
    try {
      lastInvitationToken = await fetchInviteToken(inviteeEmail);
      lastDeclineToken = await fetchDeclineToken(inviteeEmail);
    } catch {
      lastInvitationToken = null;
      lastDeclineToken = null;
    }
  },
);

When(
  '{string} attempts to invite {string} to {string}',
  async ({}, email: string, inviteeEmail: string, team: string) => {
    await inviteAs(email, inviteeEmail, team);
  },
);

When('{string} accepts the invitation', async ({}, email: string) => {
  if (!lastInvitationToken) {
    throw new Error('No invitation token captured to accept.');
  }
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/invitations/accept`, {
      data: { token: lastInvitationToken, new_password: passwordsByEmail.get(email) },
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When(
  '{string} accepts the invitation with password {string}',
  async ({}, email: string, password: string) => {
    if (!lastInvitationToken) {
      lastInvitationToken = await fetchInviteToken(email);
    }
    const request = await ctx();
    try {
      const res = await request.post(`${BACKEND_URL}/registry/teams/invitations/accept`, {
        data: { token: lastInvitationToken, new_password: password },
      });
      lastResponseStatus = res.status();
      expect(res.status()).toBe(200);
      passwordsByEmail.set(email, password);
    } finally {
      await request.dispose();
    }
  },
);

When('{string} declines the invitation', async ({}, _email: string) => {
  if (!lastDeclineToken) {
    throw new Error('No decline token captured to decline.');
  }
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/invitations/decline`, {
      data: { token: lastDeclineToken },
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When('the invitation expires', async () => {
  if (!lastInvitationId) {
    throw new Error('No invitation id captured to expire.');
  }
  const request = await ctx();
  try {
    const res = await request.post(
      `${BACKEND_URL}/registry/teams/invitations/${lastInvitationId}/test-expire`,
    );
    lastResponseStatus = res.status();
    expect(res.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When(
  '{string} revokes the invitation for {string} to {string}',
  async ({}, email: string, _inviteeEmail: string, _team: string) => {
    if (!lastInvitationId) {
      throw new Error('No invitation id captured to revoke.');
    }
    const request = await ctx();
    try {
      const res = await request.post(
        `${BACKEND_URL}/registry/teams/invitations/${lastInvitationId}/revoke`,
        { headers: authHeader(email) },
      );
      lastResponseStatus = res.status();
      expect(res.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When(
  '{string} makes {string} an owner of {string}',
  async ({}, email: string, targetEmail: string, team: string) => {
    const teamId = await teamIdByName(team);
    const targetId = await userIdByEmail(targetEmail);
    const request = await ctx();
    try {
      const res = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/owners`, {
        headers: authHeader(email),
        data: { user_id: targetId, is_owner: true },
      });
      lastResponseStatus = res.status();
      expect(res.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When('the admin adds {string} to {string}', async ({}, email: string, team: string) => {
  const teamId = await teamIdByName(team);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: authHeader(BOOTSTRAP_ADMIN_EMAIL),
      data: { user_id: userId, is_owner: false },
    });
    lastResponseStatus = res.status();
    expect([200, 201]).toContain(res.status());
  } finally {
    await request.dispose();
  }
});

When('the admin makes {string} an owner of {string}', async ({}, email: string, team: string) => {
  const teamId = await teamIdByName(team);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/owners`, {
      headers: authHeader(BOOTSTRAP_ADMIN_EMAIL),
      data: { user_id: userId, is_owner: true },
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When('the admin makes {string} a non-owner of {string}', async ({}, email: string, team: string) => {
  const teamId = await teamIdByName(team);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/owners`, {
      headers: authHeader(BOOTSTRAP_ADMIN_EMAIL),
      data: { user_id: userId, is_owner: false },
    });
    lastResponseStatus = res.status();
    expect(res.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When('the admin removes {string} from {string}', async ({}, email: string, team: string) => {
  const teamId = await teamIdByName(team);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const res = await request.delete(
      `${BACKEND_URL}/registry/teams/${teamId}/members/${userId}`,
      { headers: authHeader(BOOTSTRAP_ADMIN_EMAIL) },
    );
    lastResponseStatus = res.status();
    expect(res.status()).toBe(204);
  } finally {
    await request.dispose();
  }
});

// ── Thens ────────────────────────────────────────────────────────

Then('the team {string} exists in the registry', async ({}, name: string) => {
  await expect.poll(async () => {
    try {
      await teamIdByName(name);
      return true;
    } catch {
      return false;
    }
  }).toBe(true);
});

Then('the team {string} does not exist in the registry', async ({}, name: string) => {
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/registry/teams`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const teams = (await res.json()) as Array<{ name: string }>;
    expect(teams.some((t) => t.name === name)).toBe(false);
  } finally {
    await request.dispose();
  }
});

Then('{string} is an owner of {string}', async ({}, email: string, team: string) => {
  expect(await ownerCheck(team, email)).toBe(true);
});

Then('{string} is a member of {string}', async ({}, email: string, team: string) => {
  expect(await isMember(team, email)).toBe(true);
});

Then('{string} is not a member of {string}', async ({}, email: string, team: string) => {
  expect(await isMember(team, email)).toBe(false);
});

Then(
  'the members list includes {string} as an owner',
  async ({}, email: string) => {
    expect(activeEmail).not.toBeNull();
    // Re-derive the team from the last viewed team via owner/member helper.
    // We resolve through the admin view to keep the assertion robust.
    const teamName = [...teamIdsByName.keys()].slice(-1)[0];
    expect(teamName).toBeTruthy();
    expect(await ownerCheck(teamName as string, email)).toBe(true);
  },
);

Then(
  'the members list includes {string} as a non-owner',
  async ({}, email: string) => {
    const teamName = [...teamIdsByName.keys()].slice(-1)[0];
    expect(teamName).toBeTruthy();
    expect(await isMember(teamName as string, email)).toBe(true);
    expect(await ownerCheck(teamName as string, email)).toBe(false);
  },
);

Then(
  'a pending invitation to {string} exists for {string}',
  async ({}, team: string, inviteeEmail: string) => {
    const teamId = await teamIdByName(team);
    const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
    const request = await ctx();
    try {
      const res = await request.get(
        `${BACKEND_URL}/registry/teams/${teamId}/invitations`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      const invites = (await res.json()) as Array<{ email: string; status: string }>;
      expect(
        invites.some(
          (i) => i.email.toLowerCase() === inviteeEmail.toLowerCase() && i.status === 'pending',
        ),
      ).toBe(true);
    } finally {
      await request.dispose();
    }
  },
);

Then('no account exists for {string}', async ({}, email: string) => {
  const request = await ctx();
  try {
    const res = await request.get(
      `${BACKEND_URL}/auth/test-inspect-credential?email=${encodeURIComponent(email)}`,
    );
    const body = (await res.json()) as { password_hash: string | null };
    expect(body.password_hash).toBeNull();
  } finally {
    await request.dispose();
  }
});

Then('an account exists for {string}', async ({}, email: string) => {
  const request = await ctx();
  try {
    const res = await request.get(
      `${BACKEND_URL}/auth/test-inspect-credential?email=${encodeURIComponent(email)}`,
    );
    const body = (await res.json()) as { password_hash: string | null };
    expect(body.password_hash).not.toBeNull();
  } finally {
    await request.dispose();
  }
});

Then('{string} can log in with password {string}', async ({}, email: string, password: string) => {
  const token = await loginToken(email, password);
  expect(token.length).toBeGreaterThan(0);
});

Then('the action is not permitted', async () => {
  expect(lastResponseStatus).toBe(403);
});

Then('{string} has no owners', async ({}, team: string) => {
  const members = await adminMembers(team);
  expect(members).not.toBeNull();
  expect((members || []).some((member) => member.is_owner)).toBe(false);
});

Then('the invitation can no longer be accepted', async () => {
  if (!lastInvitationToken) {
    throw new Error('No invitation token captured.');
  }
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams/invitations/accept`, {
      data: { token: lastInvitationToken, new_password: 'irrelevant-pass-9' },
    });
    // A terminal invitation yields a 409 conflict (no longer actionable).
    expect(res.status()).toBe(409);
  } finally {
    await request.dispose();
  }
});
