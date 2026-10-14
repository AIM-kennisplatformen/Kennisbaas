import { expect, request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type {
  TestAccount,
  TestTeam,
  TestWorkspaceFactory,
} from '../support/test-workspace';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
} from './user-authentication.steps';
import {
  clearMailbox,
  extractTokenForPathFromBody,
  waitForEmailTo,
} from '../support/mailpit-helpers';

/**
 * API-driven step definitions for teams / membership / invitations (issue #43).
 *
 * These steps exercise the account-authorized global team registry. Mutable
 * response and identity state is keyed by the scenario fixture.
 */

interface MembershipRecord {
  user_id: string;
  is_owner: boolean;
}

interface TeamsScenarioState {
  tokensByEmail: Map<string, string>;
  passwordsByEmail: Map<string, string>;
  accountsByEmail: Map<string, TestAccount>;
  teamsByName: Map<string, TestTeam>;
  teamIdsByName: Map<string, string>;
  activeEmail?: string;
  lastInvitationId?: string;
  invitationIdsByTarget: Map<string, string>;
  lastInvitationToken?: string;
  lastDeclineToken?: string;
  lastResponseStatus?: number;
  membershipResponse?: {
    teamName: string;
    requestedBy: string;
    members: MembershipRecord[];
  };
}

const stateByScenario = new WeakMap<object, TeamsScenarioState>();

function scenarioState(scenarioKey: object): TeamsScenarioState {
  let state = stateByScenario.get(scenarioKey);
  if (!state) {
    state = {
      tokensByEmail: new Map(),
      passwordsByEmail: new Map([[BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD]]),
      accountsByEmail: new Map(),
      teamsByName: new Map(),
      teamIdsByName: new Map(),
      invitationIdsByTarget: new Map(),
    };
    stateByScenario.set(scenarioKey, state);
  }
  return state;
}

async function resetUsersRegistry(workspaceFactory: TestWorkspaceFactory): Promise<void> {
  const admin = await workspaceFactory.getAdminAccount();
  const request = await ctx();
  try {

    const response = await request.post(`${BACKEND_URL}/auth/test-reset`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    if (![200, 204].includes(response.status())) {
      throw new Error(`Users registry reset failed: ${response.status()} ${await response.text()}`);
    }
    workspaceFactory.invalidateAdminAccount();
  } finally {
    await request.dispose();
  }
}

async function prepareRegistryScenario(
  scenarioKey: object,
  workspaceFactory: TestWorkspaceFactory,
): Promise<void> {
  stateByScenario.delete(scenarioKey);
  await resetUsersRegistry(workspaceFactory);
  await clearMailbox();
}

async function ensureScenarioAccount(
  scenarioKey: object,
  workspaceFactory: TestWorkspaceFactory,
  email: string,
  name: string,
  password: string,
): Promise<TestAccount> {
  const account = await workspaceFactory.ensureExactAccount(email, name, password);
  const state = scenarioState(scenarioKey);
  state.accountsByEmail.set(email.toLowerCase(), account);
  state.passwordsByEmail.set(email, password);
  return account;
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

function authHeader(scenarioKey: object, email: string): Record<string, string> {
  const token = scenarioState(scenarioKey).tokensByEmail.get(email);
  if (!token) {
    throw new Error(`No session token recorded for ${email}; sign them in first.`);
  }
  return { Authorization: `Bearer ${token}` };
}

async function findTeamIdByName(scenarioKey: object, name: string): Promise<string | null> {
  const state = scenarioState(scenarioKey);
  const cached = state.teamIdsByName.get(name);
  if (cached) return cached;
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const response = await request.get(`${BACKEND_URL}/registry/teams`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (response.status() !== 200) {
      throw new Error(`List teams failed: ${response.status()} ${await response.text()}`);
    }
    const teams = (await response.json()) as Array<{ team_id: string; name: string }>;
    const match = teams.find((team) => team.name === name);
    if (!match) return null;
    state.teamIdsByName.set(name, match.team_id);
    return match.team_id;
  } finally {
    await request.dispose();
  }
}

async function teamIdByName(scenarioKey: object, name: string): Promise<string> {
  const teamId = await findTeamIdByName(scenarioKey, name);
  if (!teamId) throw new Error(`Team "${name}" not found in the registry.`);
  return teamId;
}

async function findUserIdByEmail(email: string): Promise<string | null> {
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const response = await request.get(`${BACKEND_URL}/admin/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (response.status() !== 200) {
      throw new Error(`List users failed: ${response.status()} ${await response.text()}`);
    }
    const users = (await response.json()) as Array<{ user_id: string; email: string }>;
    return users.find((user) => user.email.toLowerCase() === email.toLowerCase())?.user_id ?? null;
  } finally {
    await request.dispose();
  }
}

async function userIdByEmail(email: string): Promise<string> {
  const userId = await findUserIdByEmail(email);
  if (!userId) throw new Error(`User ${email} not found in the registry.`);
  return userId;
}

async function membersOf(
  scenarioKey: object,
  team: string,
  requestedBy: string,
): Promise<MembershipRecord[]> {
  const teamId = await teamIdByName(scenarioKey, team);
  const request = await ctx();
  try {
    const response = await request.get(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: authHeader(scenarioKey, requestedBy),
    });
    if (response.status() !== 200) {
      throw new Error(`List members failed: ${response.status()} ${await response.text()}`);
    }
    const members = (await response.json()) as MembershipRecord[];
    scenarioState(scenarioKey).membershipResponse = { teamName: team, requestedBy, members };
    return members;
  } finally {
    await request.dispose();
  }
}

/** Admin view of a team's members, or null after an authoritative team-list read proves absence. */
async function adminMembers(
  scenarioKey: object,
  team: string,
): Promise<MembershipRecord[] | null> {
  const teamId = await findTeamIdByName(scenarioKey, team);
  if (!teamId) return null;
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const response = await request.get(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (response.status() === 404) return null;
    if (response.status() !== 200) {
      throw new Error(`List members failed: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as MembershipRecord[];
  } finally {
    await request.dispose();
  }
}

async function isMember(scenarioKey: object, team: string, email: string): Promise<boolean> {
  const members = await adminMembers(scenarioKey, team);
  if (members === null) return false;
  const userId = await findUserIdByEmail(email);
  if (!userId) return false;
  return members.some((member) => member.user_id === userId);
}

async function ownerCheck(scenarioKey: object, team: string, email: string): Promise<boolean> {
  const members = await adminMembers(scenarioKey, team);
  if (members === null) return false;
  const userId = await userIdByEmail(email);
  return members.some((member) => member.user_id === userId && member.is_owner);
}

async function createTeamAs(
  scenarioKey: object,
  email: string,
  name: string,
): Promise<string> {
  const state = scenarioState(scenarioKey);
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams`, {
      headers: authHeader(scenarioKey, email),
      data: { name },
    });
    state.lastResponseStatus = response.status();
    if (response.status() !== 201) {
      throw new Error(`Create team failed: ${response.status()} ${await response.text()}`);
    }
    const body = (await response.json()) as { team_id: string };
    state.teamIdsByName.set(name, body.team_id);
    return body.team_id;
  } finally {
    await request.dispose();
  }
}

async function inviteAs(
  scenarioKey: object,
  email: string,
  inviteeEmail: string,
  team: string,
): Promise<number> {
  const state = scenarioState(scenarioKey);
  const teamId = await teamIdByName(scenarioKey, team);
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/invitations`, {
      headers: authHeader(scenarioKey, email),
      data: { email: inviteeEmail },
    });
    state.lastResponseStatus = response.status();
    if (response.status() === 201) {
      const body = (await response.json()) as { invitation_id: string };
      state.lastInvitationId = body.invitation_id;
      state.invitationIdsByTarget.set(JSON.stringify([teamId, inviteeEmail.toLowerCase()]), body.invitation_id);
    }
    return response.status();
  } finally {
    await request.dispose();
  }
}

async function fetchInviteToken(inviteeEmail: string): Promise<string> {
  const message = await waitForEmailTo(inviteeEmail, {
    linkPathContains: '/accept-invitation',
  });
  const token = extractTokenForPathFromBody(message.Text, '/accept-invitation')
    || extractTokenForPathFromBody(message.HTML, '/accept-invitation');
  if (!token) {
    throw new Error(`No accept-invitation token found in email to ${inviteeEmail}`);
  }
  return token;
}

async function fetchDeclineToken(inviteeEmail: string): Promise<string> {
  const message = await waitForEmailTo(inviteeEmail, {
    linkPathContains: '/decline-invitation',
  });
  const token = extractTokenForPathFromBody(message.Text, '/decline-invitation')
    || extractTokenForPathFromBody(message.HTML, '/decline-invitation');
  if (!token) {
    throw new Error(`No decline-invitation token found in email to ${inviteeEmail}`);
  }
  return token;
}

// ── Background / Givens ──────────────────────────────────────────

Given(
  'the users registry has been reset to the bootstrap admin',
  async ({ scenarioKey, workspaceFactory }) => {
    await prepareRegistryScenario(scenarioKey, workspaceFactory);
  },
);

Given(
  'the users registry is reset to the bootstrap admin',
  async ({ scenarioKey, workspaceFactory }) => {
    await prepareRegistryScenario(scenarioKey, workspaceFactory);
  },
);

Given(
  'a registered user {string} named {string} with password {string}',
  async ({ scenarioKey, workspaceFactory }, email: string, name: string, password: string) => {
    await ensureScenarioAccount(scenarioKey, workspaceFactory, email, name, password);
  },
);

Given(
  'a registered user {string} with password {string} and name {string} exists',
  async ({ scenarioKey, workspaceFactory }, email: string, password: string, name: string) => {
    await ensureScenarioAccount(scenarioKey, workspaceFactory, email, name, password);
  },
);

Given('{string} is signed in', async ({ scenarioKey }, email: string) => {
  const state = scenarioState(scenarioKey);
  const password = state.passwordsByEmail.get(email);
  if (!password) throw new Error(`No password recorded for ${email}; register them first.`);
  state.tokensByEmail.set(email, await loginToken(email, password));
  state.activeEmail = email;
});

Given('the bootstrap admin is signed in', async ({ scenarioKey, workspaceFactory }) => {
  const admin = await workspaceFactory.getAdminAccount();
  const state = scenarioState(scenarioKey);
  state.accountsByEmail.set(admin.email.toLowerCase(), admin);
  state.tokensByEmail.set(admin.email, admin.token);
  state.activeEmail = admin.email;
});

Given('a team named {string} exists', async ({ scenarioKey, workspaceFactory }, name: string) => {
  const team = await workspaceFactory.ensureExactTeam(name);
  const state = scenarioState(scenarioKey);
  state.teamsByName.set(name, team);
  state.teamIdsByName.set(name, team.teamId);
});

Given(
  '{string} belongs to the team {string}',
  async ({ scenarioKey, workspaceFactory }, email: string, teamName: string) => {
    const state = scenarioState(scenarioKey);
    const account = state.accountsByEmail.get(email.toLowerCase());
    if (!account) throw new Error(`No exact account recorded for ${email}.`);
    const team = state.teamsByName.get(teamName) ?? await workspaceFactory.ensureExactTeam(teamName);
    state.teamsByName.set(teamName, team);
    state.teamIdsByName.set(teamName, team.teamId);
    await workspaceFactory.ensureMembership(account, team);
  },
);

Given(
  'the following registered users belong to the team {string}:',
  async (
    { scenarioKey, workspaceFactory },
    teamName: string,
    dataTable: { hashes(): Array<{ email: string; name: string; password: string }> },
  ) => {
    const state = scenarioState(scenarioKey);
    const team = state.teamsByName.get(teamName) ?? await workspaceFactory.ensureExactTeam(teamName);
    state.teamsByName.set(teamName, team);
    state.teamIdsByName.set(teamName, team.teamId);
    for (const row of dataTable.hashes()) {
      const account = await ensureScenarioAccount(
        scenarioKey,
        workspaceFactory,
        row.email,
        row.name,
        row.password,
      );
      await workspaceFactory.ensureMembership(account, team);
    }
  },
);

Given('{string} owns a team named {string}', async ({ scenarioKey }, email: string, name: string) => {
  const state = scenarioState(scenarioKey);
  if (!state.tokensByEmail.has(email)) {
    const password = state.passwordsByEmail.get(email);
    if (!password) throw new Error(`No password recorded for ${email}.`);
    state.tokensByEmail.set(email, await loginToken(email, password));
  }
  await createTeamAs(scenarioKey, email, name);
});

Given('{string} has been added to {string}', async ({ scenarioKey }, email: string, team: string) => {
  const teamId = await teamIdByName(scenarioKey, team);
  const userId = await userIdByEmail(email);
  const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: { user_id: userId, is_owner: false },
    });
    expect([200, 201]).toContain(response.status());
  } finally {
    await request.dispose();
  }
});

Given(
  '{string} has invited {string} to {string}',
  async ({ scenarioKey }, email: string, inviteeEmail: string, team: string) => {
    const state = scenarioState(scenarioKey);
    const status = await inviteAs(scenarioKey, email, inviteeEmail, team);
    expect(status).toBe(201);
    state.lastInvitationToken = await fetchInviteToken(inviteeEmail);
    state.lastDeclineToken = await fetchDeclineToken(inviteeEmail);
  },
);

// ── Whens ────────────────────────────────────────────────────────

When(
  '{string} creates a team named {string}',
  async ({ scenarioKey }, email: string, name: string) => {
    await createTeamAs(scenarioKey, email, name);
  },
);

When('the admin creates a team named {string}', async ({ scenarioKey }, name: string) => {
  await createTeamAs(scenarioKey, BOOTSTRAP_ADMIN_EMAIL, name);
});

When(
  'the admin renames {string} to {string}',
  async ({ scenarioKey }, oldName: string, newName: string) => {
    const state = scenarioState(scenarioKey);
    const teamId = await teamIdByName(scenarioKey, oldName);
    const request = await ctx();
    try {
      const response = await request.patch(`${BACKEND_URL}/registry/teams/${teamId}`, {
        headers: authHeader(scenarioKey, BOOTSTRAP_ADMIN_EMAIL),
        data: { name: newName },
      });
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(200);
      state.teamIdsByName.delete(oldName);
      state.teamIdsByName.set(newName, teamId);
    } finally {
      await request.dispose();
    }
  },
);

When('the admin deletes {string}', async ({ scenarioKey }, name: string) => {
  const state = scenarioState(scenarioKey);
  const teamId = await teamIdByName(scenarioKey, name);
  const request = await ctx();
  try {
    const response = await request.delete(`${BACKEND_URL}/registry/teams/${teamId}`, {
      headers: authHeader(scenarioKey, BOOTSTRAP_ADMIN_EMAIL),
    });
    state.lastResponseStatus = response.status();
    expect(response.status()).toBe(204);
  } finally {
    await request.dispose();
  }
});

When(
  '{string} deletes {string}',
  async ({ scenarioKey }, email: string, name: string) => {
    const state = scenarioState(scenarioKey);
    const teamId = await teamIdByName(scenarioKey, name);
    const request = await ctx();
    try {
      const response = await request.delete(`${BACKEND_URL}/registry/teams/${teamId}`, {
        headers: authHeader(scenarioKey, email),
      });
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(204);
    } finally {
      await request.dispose();
    }
  },
);

When(
  '{string} views the members of {string}',
  async ({ scenarioKey }, email: string, team: string) => {
    await membersOf(scenarioKey, team, email);
  },
);

When(
  '{string} invites {string} to {string}',
  async ({ scenarioKey }, email: string, inviteeEmail: string, team: string) => {
    const state = scenarioState(scenarioKey);
    expect(await inviteAs(scenarioKey, email, inviteeEmail, team)).toBe(201);
    try {
      state.lastInvitationToken = await fetchInviteToken(inviteeEmail);
      state.lastDeclineToken = await fetchDeclineToken(inviteeEmail);
    } catch {
      state.lastInvitationToken = undefined;
      state.lastDeclineToken = undefined;
    }
  },
);

When(
  '{string} attempts to invite {string} to {string}',
  async ({ scenarioKey }, email: string, inviteeEmail: string, team: string) => {
    await inviteAs(scenarioKey, email, inviteeEmail, team);
  },
);

When('{string} accepts the invitation', async ({ scenarioKey }, email: string) => {
  const state = scenarioState(scenarioKey);
  if (!state.lastInvitationToken) throw new Error('No invitation token captured to accept.');
  const password = state.passwordsByEmail.get(email);
  if (!password) throw new Error(`No password recorded for ${email}.`);
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams/invitations/accept`, {
      data: { token: state.lastInvitationToken, new_password: password },
    });
    state.lastResponseStatus = response.status();
    expect(response.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When(
  '{string} accepts the invitation with password {string}',
  async ({ scenarioKey }, email: string, password: string) => {
    const state = scenarioState(scenarioKey);
    state.lastInvitationToken ??= await fetchInviteToken(email);
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/registry/teams/invitations/accept`, {
        data: { token: state.lastInvitationToken, new_password: password },
      });
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(200);
      state.passwordsByEmail.set(email, password);
    } finally {
      await request.dispose();
    }
  },
);

When('{string} declines the invitation', async ({ scenarioKey }, _email: string) => {
  const state = scenarioState(scenarioKey);
  if (!state.lastDeclineToken) throw new Error('No decline token captured to decline.');
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams/invitations/decline`, {
      data: { token: state.lastDeclineToken },
    });
    state.lastResponseStatus = response.status();
    expect(response.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When('the invitation expires', async ({ scenarioKey }) => {
  const state = scenarioState(scenarioKey);
  if (!state.lastInvitationId) throw new Error('No invitation ID captured to expire.');
  const request = await ctx();
  try {
    const response = await request.post(
      `${BACKEND_URL}/registry/teams/invitations/${state.lastInvitationId}/test-expire`,
    );
    state.lastResponseStatus = response.status();
    expect(response.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When(
  '{string} revokes the invitation for {string} to {string}',
  async ({ scenarioKey }, email: string, inviteeEmail: string, team: string) => {
    const state = scenarioState(scenarioKey);
    const teamId = await teamIdByName(scenarioKey, team);
    const invitationId = state.invitationIdsByTarget.get(JSON.stringify([teamId, inviteeEmail.toLowerCase()]));
    if (!invitationId) throw new Error(`No invitation recorded for ${inviteeEmail} to ${team}.`);
    const request = await ctx();
    try {
      const response = await request.post(
        `${BACKEND_URL}/registry/teams/invitations/${invitationId}/revoke`,
        { headers: authHeader(scenarioKey, email) },
      );
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When(
  '{string} makes {string} an owner of {string}',
  async ({ scenarioKey }, email: string, targetEmail: string, team: string) => {
    const state = scenarioState(scenarioKey);
    const teamId = await teamIdByName(scenarioKey, team);
    const targetId = await userIdByEmail(targetEmail);
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/owners`, {
        headers: authHeader(scenarioKey, email),
        data: { user_id: targetId, is_owner: true },
      });
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When('the admin adds {string} to {string}', async ({ scenarioKey }, email: string, team: string) => {
  const state = scenarioState(scenarioKey);
  const teamId = await teamIdByName(scenarioKey, team);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/members`, {
      headers: authHeader(scenarioKey, BOOTSTRAP_ADMIN_EMAIL),
      data: { user_id: userId, is_owner: false },
    });
    state.lastResponseStatus = response.status();
    expect([200, 201]).toContain(response.status());
  } finally {
    await request.dispose();
  }
});

When(
  'the admin makes {string} an owner of {string}',
  async ({ scenarioKey }, email: string, team: string) => {
    const state = scenarioState(scenarioKey);
    const teamId = await teamIdByName(scenarioKey, team);
    const userId = await userIdByEmail(email);
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/owners`, {
        headers: authHeader(scenarioKey, BOOTSTRAP_ADMIN_EMAIL),
        data: { user_id: userId, is_owner: true },
      });
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When(
  'the admin makes {string} a non-owner of {string}',
  async ({ scenarioKey }, email: string, team: string) => {
    const state = scenarioState(scenarioKey);
    const teamId = await teamIdByName(scenarioKey, team);
    const userId = await userIdByEmail(email);
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/registry/teams/${teamId}/owners`, {
        headers: authHeader(scenarioKey, BOOTSTRAP_ADMIN_EMAIL),
        data: { user_id: userId, is_owner: false },
      });
      state.lastResponseStatus = response.status();
      expect(response.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When('the admin removes {string} from {string}', async ({ scenarioKey }, email: string, team: string) => {
  const state = scenarioState(scenarioKey);
  const teamId = await teamIdByName(scenarioKey, team);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const response = await request.delete(
      `${BACKEND_URL}/registry/teams/${teamId}/members/${userId}`,
      { headers: authHeader(scenarioKey, BOOTSTRAP_ADMIN_EMAIL) },
    );
    state.lastResponseStatus = response.status();
    expect(response.status()).toBe(204);
  } finally {
    await request.dispose();
  }
});

// ── Thens ────────────────────────────────────────────────────────

Then('the team {string} exists in the registry', async ({ scenarioKey }, name: string) => {
  await expect.poll(async () => {
    try {
      await teamIdByName(scenarioKey, name);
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
    const response = await request.get(`${BACKEND_URL}/registry/teams`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(response.status()).toBe(200);
    const teams = (await response.json()) as Array<{ name: string }>;
    expect(teams.some((team) => team.name === name)).toBe(false);
  } finally {
    await request.dispose();
  }
});

Then('{string} is an owner of {string}', async ({ scenarioKey }, email: string, team: string) => {
  expect(await ownerCheck(scenarioKey, team, email)).toBe(true);
});

Then('{string} is a member of {string}', async ({ scenarioKey }, email: string, team: string) => {
  expect(await isMember(scenarioKey, team, email)).toBe(true);
});

Then('{string} is not a member of {string}', async ({ scenarioKey }, email: string, team: string) => {
  expect(await isMember(scenarioKey, team, email)).toBe(false);
});

Then(
  'the exact membership API response returned to {string} includes {string} as an owner',
  async ({ scenarioKey }, requestedBy: string, email: string) => {
    const state = scenarioState(scenarioKey);
    const captured = state.membershipResponse;
    if (!captured) throw new Error('No membership API response was captured.');
    expect(captured.requestedBy).toBe(requestedBy);
    const account = state.accountsByEmail.get(email.toLowerCase());
    if (!account) throw new Error(`No exact account recorded for ${email}.`);
    expect(
      captured.members.some(
        (member) => member.user_id === account.userId && member.is_owner,
      ),
    ).toBe(true);
  },
);

Then(
  'that same membership API response includes {string} as a non-owner',
  async ({ scenarioKey }, email: string) => {
    const state = scenarioState(scenarioKey);
    const captured = state.membershipResponse;
    if (!captured) throw new Error('No membership API response was captured.');
    const account = state.accountsByEmail.get(email.toLowerCase());
    if (!account) throw new Error(`No exact account recorded for ${email}.`);
    expect(
      captured.members.some(
        (member) => member.user_id === account.userId && !member.is_owner,
      ),
    ).toBe(true);
  },
);

Then(
  'a pending invitation to {string} exists for {string}',
  async ({ scenarioKey }, team: string, inviteeEmail: string) => {
    const teamId = await teamIdByName(scenarioKey, team);
    const adminToken = await loginToken(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
    const request = await ctx();
    try {
      const response = await request.get(
        `${BACKEND_URL}/registry/teams/${teamId}/invitations`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      expect(response.status()).toBe(200);
      const invitations = (await response.json()) as Array<{ email: string; status: string }>;
      expect(
        invitations.some(
          (invitation) => invitation.email.toLowerCase() === inviteeEmail.toLowerCase()
            && invitation.status === 'pending',
        ),
      ).toBe(true);
    } finally {
      await request.dispose();
    }
  },
);

Then('no account exists for {string}', async ({ workspaceFactory }, email: string) => {
  const admin = await workspaceFactory.getAdminAccount();
  const request = await ctx();
  try {
    const response = await request.get(
      `${BACKEND_URL}/auth/test-inspect-credential?email=${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${admin.token}` } },
    );
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { password_hash: string | null };
    expect(body.password_hash).toBeNull();
  } finally {
    await request.dispose();
  }
});

Then('an account exists for {string}', async ({ workspaceFactory }, email: string) => {
  const admin = await workspaceFactory.getAdminAccount();
  const request = await ctx();
  try {
    const response = await request.get(
      `${BACKEND_URL}/auth/test-inspect-credential?email=${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${admin.token}` } },
    );
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { password_hash: string | null };
    expect(body.password_hash).not.toBeNull();
  } finally {
    await request.dispose();
  }
});

Then('{string} can log in with password {string}', async ({}, email: string, password: string) => {
  expect((await loginToken(email, password)).length).toBeGreaterThan(0);
});

Then('the action is not permitted', async ({ scenarioKey }) => {
  expect(scenarioState(scenarioKey).lastResponseStatus).toBe(403);
});

Then('{string} has no owners', async ({ scenarioKey }, team: string) => {
  const members = await adminMembers(scenarioKey, team);
  expect(members).not.toBeNull();
  expect((members ?? []).some((member) => member.is_owner)).toBe(false);
});

Then('the invitation can no longer be accepted', async ({ scenarioKey }) => {
  const token = scenarioState(scenarioKey).lastInvitationToken;
  if (!token) throw new Error('No invitation token captured.');
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/teams/invitations/accept`, {
      data: { token, new_password: 'irrelevant-pass-9' },
    });
    expect(response.status()).toBe(409);
  } finally {
    await request.dispose();
  }
});
