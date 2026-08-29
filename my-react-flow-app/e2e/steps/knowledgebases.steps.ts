import { expect, APIRequestContext, request as playwrightRequest } from '@playwright/test';
import { Given, When, Then, Before } from '../fixtures/test';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  submitLoginForm,
} from './user-authentication.steps';

/**
 * API-driven step definitions for knowledgebases + team assignment (issue #44).
 *
 * These drive the backend registry + API directly (no UI), matching the
 * test-first BDD-E2E convention. The suite is @serial (one worker) and resets
 * the shared registry in the Background (via steps owned by teams.steps.ts /
 * user-authentication.steps.ts), so module-level state here is safe.
 *
 * KB admin endpoints live at /registry/knowledgebases (distinct from both the
 * #43 /registry/teams API and the legacy slug-based /teams/{slug} graph path).
 * Identity tokens come from /auth/login.
 *
 * The "signed in" Givens are OWNED by teams.steps.ts and populate a map private
 * to that module, so this file tracks who is active independently and re-derives
 * tokens from the known credentials (bootstrap admin from env; registered users
 * carry deterministic passwords set in the feature Background).
 */

// ── Shared per-scenario state ────────────────────────────────────

// Known passwords keyed by email. The bootstrap admin is always available; the
// registered-user password below matches the value used in the feature files.
const KNOWN_PASSWORDS: Record<string, string> = {
  [BOOTSTRAP_ADMIN_EMAIL]: BOOTSTRAP_ADMIN_PASSWORD,
  'alice@example.com': 'alice-pass-123',
};
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';

let activeEmail: string = BOOTSTRAP_ADMIN_EMAIL;
let lastResponseStatus = 0;
let legacyTeamLoginStatus = 0;
let hocuspocusControlStatus = 0;
let notedYdocClientId: number | null = null;

async function ctx(): Promise<APIRequestContext> {
  return playwrightRequest.newContext();
}

async function loginToken(email: string): Promise<string> {
  const password = KNOWN_PASSWORDS[email];
  if (!password) {
    throw new Error(`No known password for ${email}; add it to KNOWN_PASSWORDS.`);
  }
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

async function authHeaderFor(email: string): Promise<Record<string, string>> {
  return { Authorization: `Bearer ${await loginToken(email)}` };
}

interface KnowledgebaseRecord {
  kb_id: string;
  name: string;
  slug: string;
  schema_name: string;
}

interface TeamRecord {
  team_id: string;
  name: string;
}

const SEEDED_DEMAND_DOMAINS = [
  'AI Engineering',
  'Cross-cutting',
  'Data Governance',
  'Data Quality',
  'Data Semantics Description',
  'Data Spaces',
  'DataOps',
  'Responsible Data',
] as const;

// Teams created during a scenario, keyed by name.
const teamIdsByName = new Map<string, string>();

async function userIdByEmail(email: string): Promise<string> {
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/admin/users`, {
      headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
    });
    if (res.status() !== 200) {
      throw new Error(`List users failed: ${res.status()} ${await res.text()}`);
    }
    const users = (await res.json()) as Array<{ user_id: string; email: string }>;
    const found = users.find((u) => u.email === email);
    if (!found) {
      throw new Error(`User ${email} not found in the registry.`);
    }
    return found.user_id;
  } finally {
    await request.dispose();
  }
}

async function createTeamAs(email: string, name: string): Promise<string> {
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/teams`, {
      headers: await authHeaderFor(email),
      data: { name },
    });
    if (res.status() !== 201) {
      throw new Error(`Create team "${name}" failed: ${res.status()} ${await res.text()}`);
    }
    const body = (await res.json()) as TeamRecord;
    teamIdsByName.set(name, body.team_id);
    return body.team_id;
  } finally {
    await request.dispose();
  }
}

function teamIdByName(name: string): string {
  const id = teamIdsByName.get(name);
  if (!id) {
    throw new Error(`No team id recorded for "${name}"; create it first.`);
  }
  return id;
}

async function addMemberAsAdmin(teamName: string, email: string): Promise<void> {
  const teamId = teamIdByName(teamName);
  const userId = await userIdByEmail(email);
  const request = await ctx();
  try {
    const res = await request.post(
      `${BACKEND_URL}/registry/teams/${encodeURIComponent(teamId)}/members`,
      {
        headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
        data: { user_id: userId, is_owner: false },
      },
    );
    if (res.status() !== 201) {
      throw new Error(
        `Add member ${email} to "${teamName}" failed: ${res.status()} ${await res.text()}`,
      );
    }
  } finally {
    await request.dispose();
  }
}

async function assignTeamToKb(teamName: string, kbName: string): Promise<number> {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  if (!kb) {
    throw new Error(`Knowledgebase "${kbName}" not found.`);
  }
  const teamId = teamIdByName(teamName);
  const request = await ctx();
  try {
    const res = await request.post(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kb.kb_id)}/teams`,
      {
        headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
        data: { team_id: teamId },
      },
    );
    lastResponseStatus = res.status();
    return lastResponseStatus;
  } finally {
    await request.dispose();
  }
}

async function assignedTeamsForKb(kbName: string): Promise<TeamRecord[]> {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  if (!kb) {
    throw new Error(`Knowledgebase "${kbName}" not found.`);
  }
  const request = await ctx();
  try {
    const res = await request.get(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kb.kb_id)}/teams`,
      { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
    );
    if (res.status() !== 200) {
      throw new Error(`List assigned teams failed: ${res.status()} ${await res.text()}`);
    }
    return (await res.json()) as TeamRecord[];
  } finally {
    await request.dispose();
  }
}

async function subsetContextForKb(
  kbName: string,
  teamName?: string,
): Promise<{ values: Array<{ value: string }>; assigned_values: string[] }> {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  if (!kb) {
    throw new Error(`Knowledgebase "${kbName}" not found.`);
  }
  const path = teamName
    ? `${kb.kb_id}/teams/${teamIdByName(teamName)}/subsets`
    : `${kb.kb_id}/subsets`;
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/registry/knowledgebases/${path}`, {
      headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
    });
    if (res.status() !== 200) {
      throw new Error(`Read subsets failed: ${res.status()} ${await res.text()}`);
    }
    return await res.json();
  } finally {
    await request.dispose();
  }
}

async function listKnowledgebases(email: string): Promise<KnowledgebaseRecord[]> {
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: await authHeaderFor(email),
    });
    if (res.status() !== 200) {
      throw new Error(`List knowledgebases failed: ${res.status()} ${await res.text()}`);
    }
    return (await res.json()) as KnowledgebaseRecord[];
  } finally {
    await request.dispose();
  }
}

async function findKnowledgebase(
  email: string,
  name: string,
): Promise<KnowledgebaseRecord | undefined> {
  const all = await listKnowledgebases(email);
  return all.find((kb) => kb.name === name);
}

async function createKnowledgebaseAs(
  email: string,
  name: string,
  schemaName: string,
): Promise<number> {
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: await authHeaderFor(email),
      data: { name, schema_name: schemaName },
    });
    lastResponseStatus = res.status();
    return lastResponseStatus;
  } finally {
    await request.dispose();
  }
}

// ── Givens ───────────────────────────────────────────────────────

Given(
  'a knowledgebase named {string} with schema {string} exists',
  async ({}, name: string, schemaName: string) => {
    const status = await createKnowledgebaseAs(BOOTSTRAP_ADMIN_EMAIL, name, schemaName);
    expect(status, `creating knowledgebase "${name}" in Given`).toBe(201);
  },
);

// ── Whens ────────────────────────────────────────────────────────

When(
  'the admin creates a knowledgebase named {string} with schema {string}',
  async ({}, name: string, schemaName: string) => {
    activeEmail = BOOTSTRAP_ADMIN_EMAIL;
    const status = await createKnowledgebaseAs(BOOTSTRAP_ADMIN_EMAIL, name, schemaName);
    expect(status, `admin creating knowledgebase "${name}"`).toBe(201);
  },
);

Then(
  'the knowledgebase {string} should offer every seeded Demand domain',
  async ({}, kbName: string) => {
    const context = await subsetContextForKb(kbName);
    expect(context.values.map((item) => item.value).sort()).toEqual(
      [...SEEDED_DEMAND_DOMAINS].sort(),
    );
  },
);

Then(
  'the team {string} should receive every seeded Demand domain in {string}',
  async ({}, teamName: string, kbName: string) => {
    const context = await subsetContextForKb(kbName, teamName);
    expect([...context.assigned_values].sort()).toEqual([...SEEDED_DEMAND_DOMAINS].sort());
  },
);

When(
  '{string} attempts to create a knowledgebase named {string} with schema {string}',
  async ({}, email: string, name: string, schemaName: string) => {
    activeEmail = email;
    await createKnowledgebaseAs(email, name, schemaName);
  },
);

When(
  'the admin renames the knowledgebase {string} to {string}',
  async ({}, from: string, to: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, from);
    if (!kb) {
      throw new Error(`Knowledgebase "${from}" not found to rename.`);
    }
    const request = await ctx();
    try {
      const res = await request.patch(
        `${BACKEND_URL}/registry/knowledgebases/${kb.kb_id}`,
        {
          headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
          data: { name: to },
        },
      );
      lastResponseStatus = res.status();
      expect(lastResponseStatus, `renaming knowledgebase "${from}"`).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When('the admin deletes the knowledgebase {string}', async ({}, name: string) => {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, name);
  if (!kb) {
    throw new Error(`Knowledgebase "${name}" not found to delete.`);
  }
  lastDeletedKbSlug = kb.slug;
  const request = await ctx();
  try {
    const res = await request.delete(
      `${BACKEND_URL}/registry/knowledgebases/${kb.kb_id}`,
      { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
    );
    lastResponseStatus = res.status();
    expect(lastResponseStatus, `deleting knowledgebase "${name}"`).toBe(204);
  } finally {
    await request.dispose();
  }
});

// ── Thens ────────────────────────────────────────────────────────

Then('the knowledgebase {string} exists in the registry', async ({}, name: string) => {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, name);
  expect(kb, `knowledgebase "${name}" should exist`).toBeDefined();
});

Then(
  'the knowledgebase {string} does not exist in the registry',
  async ({}, name: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, name);
    expect(kb, `knowledgebase "${name}" should not exist`).toBeUndefined();
  },
);

Then(
  'the knowledgebase {string} has slug {string}',
  async ({}, name: string, expectedSlug: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, name);
    expect(kb, `knowledgebase "${name}" should exist`).toBeDefined();
    expect(kb!.slug, `slug for knowledgebase "${name}"`).toBe(expectedSlug);
  },
);

Then(
  'the knowledgebase {string} has a backing graph database',
  async ({}, name: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, name);
    expect(kb, `knowledgebase "${name}" should exist`).toBeDefined();
    // The backend graph API is keyed by KB slug; a backing database exists when
    // the graph read for this KB succeeds (empty graph is fine).
    const request = await ctx();
    try {
      const res = await request.get(
        `${BACKEND_URL}/knowledgebases/${kb!.slug}/graph`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      expect(
        res.status(),
        `graph read for knowledgebase "${name}" (slug ${kb!.slug})`,
      ).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

Then('knowledgebase creation is forbidden', async () => {
  expect(lastResponseStatus, 'non-admin KB creation should be forbidden').toBe(403);
});

// ── Phase 2: team assignment + chooser (AC-2, AC-5) ──────────────

// Clear scenario-local team ids before each scenario. The registry itself is
// reset by the Background's first Given (owned by teams/user-auth steps).
Before(() => {
  teamIdsByName.clear();
  lastResponseStatus = 0;
  hocuspocusControlStatus = 0;
});

Given('a team named {string} exists', async ({}, name: string) => {
  // Created by the admin so it exists globally regardless of who acts on it.
  await createTeamAs(BOOTSTRAP_ADMIN_EMAIL, name);
});

Given(
  '{string} belongs to the team {string}',
  async ({}, email: string, teamName: string) => {
    await addMemberAsAdmin(teamName, email);
  },
);

Given(
  'the team {string} has been assigned to the knowledgebase {string}',
  async ({}, teamName: string, kbName: string) => {
    const status = await assignTeamToKb(teamName, kbName);
    expect(status, `assigning "${teamName}" to "${kbName}" in Given`).toBe(201);
  },
);

Given(
  'an orphaned backing graph database for slug {string} exists',
  async ({}, slug: string) => {
    const request = await ctx();
    try {
      const res = await request.post(
        `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(slug)}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      expect(res.status(), `creating orphaned graph database for slug "${slug}"`).toBe(201);
    } finally {
      await request.dispose();
    }
  },
);

When(
  'the admin assigns the team {string} to the knowledgebase {string}',
  async ({}, teamName: string, kbName: string) => {
    const status = await assignTeamToKb(teamName, kbName);
    expect(status, `admin assigning "${teamName}" to "${kbName}"`).toBe(201);
  },
);

When(
  'the admin unassigns the team {string} from the knowledgebase {string}',
  async ({}, teamName: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) {
      throw new Error(`Knowledgebase "${kbName}" not found.`);
    }
    const teamId = teamIdByName(teamName);
    const request = await ctx();
    try {
      const res = await request.delete(
        `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(
          kb.kb_id,
        )}/teams/${encodeURIComponent(teamId)}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      lastResponseStatus = res.status();
      expect(lastResponseStatus, `unassigning "${teamName}" from "${kbName}"`).toBe(204);
    } finally {
      await request.dispose();
    }
  },
);

let lastAccessibleKbs: KnowledgebaseRecord[] = [];
let lastEligibleTeams: TeamRecord[] = [];

When(
  '{string} lists the knowledgebases they can access',
  async ({}, email: string) => {
    lastAccessibleKbs = await listKnowledgebases(email);
  },
);

When(
  '{string} lists their eligible teams for the knowledgebase {string}',
  async ({}, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) {
      throw new Error(`Knowledgebase "${kbName}" not found.`);
    }
    const request = await ctx();
    try {
      const res = await request.get(
        `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(
          kb.kb_id,
        )}/eligible-teams`,
        { headers: await authHeaderFor(email) },
      );
      if (res.status() !== 200) {
        throw new Error(`Eligible teams failed: ${res.status()} ${await res.text()}`);
      }
      lastEligibleTeams = (await res.json()) as TeamRecord[];
    } finally {
      await request.dispose();
    }
  },
);

When(
  '{string} signs in and opens their only knowledgebase',
  async ({ page }, email: string) => {
    const password = KNOWN_PASSWORDS[email];
    if (!password) {
      throw new Error(`No known password for ${email}; add it to KNOWN_PASSWORDS.`);
    }

    await page.goto('/login');
    await submitLoginForm(page, email, password);
    await expect(page.getByTestId('login-screen')).toHaveCount(0);
    await page.goto('/');
  },
);

When('an unauthenticated client requests a legacy team-room token', async () => {
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/team-login`, {
      data: {
        username: 'Legacy User',
        team_slug: 'legacy-room',
        schema_name: 'music',
      },
    });
    legacyTeamLoginStatus = response.status();
  } finally {
    await request.dispose();
  }
});

When(
  'an unauthenticated client requests Hocuspocus to unload room {string}',
  async ({}, roomName: string) => {
    const request = await ctx();
    try {
      const response = await request.post(
        `${HOCUSPOCUS_CONTROL_URL}/unload/${encodeURIComponent(roomName)}`,
      );
      hocuspocusControlStatus = response.status();
    } finally {
      await request.dispose();
    }
  },
);

When('the user opens the legacy team workspace URL {string}', async ({ page }, path: string) => {
  await page.goto(path);
});

When('the user opens the compatibility Knowledge bases route', async ({ page }) => {
  await page.goto('/knowledgebases');
});

Given(
  'the account is signed in as {string} with password {string}',
  async ({ page }, email: string, password: string) => {
    await page.goto('/login');
    await submitLoginForm(page, email, password);
    await expect(page.getByTestId('login-screen')).toHaveCount(0, { timeout: 15000 });
  },
);

When(
  'the bootstrap admin signs in and opens the knowledgebase {string} as administrator',
  async ({ page }, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const loginResponse = await page.request.post(`${BACKEND_URL}/auth/login`, {
      data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
    });
    const login = await loginResponse.json();
    const token = login.token;
    const response = await page.request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { kb_slug: kb.slug, admin_context: true },
    });
    const entry = await response.json();
    await page.goto('/');
    await page.evaluate(({ userToken, entryToken, slug }) => {
      window.localStorage.setItem('kg.auth.userToken', userToken);
      window.sessionStorage.setItem('kg.auth.token', entryToken);
      window.sessionStorage.setItem('kg.kb.currentEntry', JSON.stringify({
        kbSlug: slug,
        kbName: slug,
        teamId: '',
        teamName: 'Administrator access',
      }));
    }, { userToken: token, entryToken: entry.token, slug: kb.slug });
    await page.goto(`/kb/${kb.slug}`);
  },
);

Then(
  'the team {string} is assigned to the knowledgebase {string}',
  async ({}, teamName: string, kbName: string) => {
    const teams = await assignedTeamsForKb(kbName);
    expect(
      teams.some((t) => t.name === teamName),
      `"${teamName}" should be assigned to "${kbName}"`,
    ).toBe(true);
  },
);

Then(
  'the team {string} is not assigned to the knowledgebase {string}',
  async ({}, teamName: string, kbName: string) => {
    const teams = await assignedTeamsForKb(kbName);
    expect(
      teams.some((t) => t.name === teamName),
      `"${teamName}" should NOT be assigned to "${kbName}"`,
    ).toBe(false);
  },
);

Then('the accessible knowledgebases include {string}', async ({}, name: string) => {
  expect(
    lastAccessibleKbs.some((kb) => kb.name === name),
    `accessible KBs should include "${name}"`,
  ).toBe(true);
});

Then('the accessible knowledgebases do not include {string}', async ({}, name: string) => {
  expect(
    lastAccessibleKbs.some((kb) => kb.name === name),
    `accessible KBs should NOT include "${name}"`,
  ).toBe(false);
});

Then('the eligible teams include {string}', async ({}, name: string) => {
  expect(
    lastEligibleTeams.some((t) => t.name === name),
    `eligible teams should include "${name}"`,
  ).toBe(true);
});

Then('the eligible teams do not include {string}', async ({}, name: string) => {
  expect(
    lastEligibleTeams.some((t) => t.name === name),
    `eligible teams should NOT include "${name}"`,
  ).toBe(false);
});

Then('the canonical knowledgebase URL should be {string}', async ({ page }, path: string) => {
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), {
    timeout: 15000,
  });
});

Then('the legacy display-name and schema screen should not be available', async ({ page }) => {
  await expect(page.getByTestId('auth-screen')).toHaveCount(0);
  await expect(page.getByTestId('auth-name-input')).toHaveCount(0);
  await expect(page.getByTestId('auth-schema-input')).toHaveCount(0);
});

Then('the legacy team-login endpoint should not exist', async () => {
  expect(legacyTeamLoginStatus).toBe(404);
});

Then('the Hocuspocus control request is unauthorized', async () => {
  expect(hocuspocusControlStatus).toBe(401);
});

Then('the Knowledge bases management drawer should be visible', async ({ page }) => {
  await expect(page.getByTestId('management-drawer')).toBeVisible();
  await expect(page.getByTestId('knowledgebases-screen')).toBeVisible();
});

Then('the canonical management URL should be {string}', async ({ page }, path: string) => {
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
});

Then(
  'the canonical wiki API should authorize {string} for {string}',
  async ({ page }, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const token = await page.evaluate(() => window.localStorage.getItem('kg.auth.userToken'));
    const entityId = await page.evaluate(() => {
      // @ts-expect-error Y.Doc is exposed for E2E diagnostics.
      return window.ydoc?.getArray('entityIds')?.get(0) ?? null;
    });
    expect(entityId).toBeTruthy();
    const response = await page.request.get(
      `${BACKEND_URL}/knowledgebases/${encodeURIComponent(kb.slug)}/concepts/${encodeURIComponent(entityId)}/wiki`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(typeof body.wiki_content).toBe('string');
    expect(email).toBe('alice@example.com');
  },
);

When('they note the active collaboration document', async ({ page }) => {
  notedYdocClientId = await page.evaluate(() => {
    // @ts-expect-error exposed by the app for collaboration diagnostics
    return window.ydoc?.clientID ?? null;
  });
  expect(notedYdocClientId).not.toBeNull();
});

When('they open team management from the account menu', async ({ page }) => {
  await page.getByTestId('identity-self').click();
  await page.getByTestId('identity-manage-teams').click();
});

When('they open Knowledge bases management from the account menu', async ({ page }) => {
  await page.getByTestId('identity-self').click();
  await page.getByTestId('identity-manage-knowledgebases').click();
});

When('they manage teams for the knowledgebase {string}', async ({ page }, name: string) => {
  const row = page.getByTestId('kb-list').getByText(name, { exact: true }).locator('xpath=ancestor::li[1]');
  await row.getByRole('button', { name: 'Teams' }).click();
});

Then('the knowledgebase team assignment dialog should be visible', async ({ page }) => {
  await expect(page.getByTestId('kb-teams-dialog')).toBeVisible();
});

When('they finish managing knowledgebase teams', async ({ page }) => {
  await page.getByTestId('kb-teams-dialog').getByRole('button', { name: 'Done' }).click();
});

When('they dismiss knowledgebase team assignment', async ({ page }) => {
  await page.getByTestId('kb-teams-dialog').getByRole('button', { name: 'Close' }).click();
});

Then('the knowledgebase team assignment dialog should not be visible', async ({ page }) => {
  await expect(page.getByTestId('kb-teams-dialog')).toHaveCount(0);
});

Then('the selected knowledgebase should be removed from the URL', async ({ page }) => {
  await expect(page).not.toHaveURL(/[?&]knowledgebase=/);
});

Then('the teams management drawer should be visible', async ({ page }) => {
  await expect(page.getByTestId('management-drawer')).toBeVisible();
  await expect(page.getByTestId('teams-screen')).toBeVisible();
});

Then('the teams management drawer should not be visible', async ({ page }) => {
  await expect(page.getByTestId('management-drawer')).toHaveCount(0);
});

Then('the URL should contain the teams panel state', async ({ page }) => {
  await expect(page).toHaveURL(/\/kb\/music\?panel=teams$/);
});

When('they close the management drawer', async ({ page }) => {
  await page.getByTestId('management-drawer-close').click();
});

When('they press Escape in the management drawer', async ({ page }) => {
  await page.keyboard.press('Escape');
});

Then('focus should return to the account menu trigger', async ({ page }) => {
  await expect(page.getByTestId('identity-self')).toBeFocused();
});

Then('the active collaboration document should be unchanged', async ({ page }) => {
  expect(notedYdocClientId).not.toBeNull();
  await expect.poll(async () => page.evaluate(() => {
    // @ts-expect-error exposed by the app for collaboration diagnostics
    return window.ydoc?.clientID ?? null;
  })).toBe(notedYdocClientId);
  await expect.poll(async () => page.evaluate(() => {
    // @ts-expect-error exposed by the app for collaboration diagnostics
    const provider = window.yjsProvider;
    return provider?.configuration?.name ?? provider?.documentName ?? null;
  })).toBe('kb-music');
});

// ── Phase 3: backend-enforced entry (AC-3/4/6/10) ────────────────

interface KbEntryToken {
  token: string;
  kb_slug: string;
  team_id: string | null;
  schema_name: string;
  is_admin_context?: boolean;
}

let lastEntryToken: KbEntryToken | null = null;

async function kbLogin(
  email: string,
  kbSlug: string,
  body: Record<string, unknown>,
): Promise<{ status: number; json: KbEntryToken | null }> {
  const request = await ctx();
  try {
    const res = await request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: await authHeaderFor(email),
      data: { kb_slug: kbSlug, ...body },
    });
    lastResponseStatus = res.status();
    let json: KbEntryToken | null = null;
    if (res.status() === 200) {
      json = (await res.json()) as KbEntryToken;
    }
    return { status: res.status(), json };
  } finally {
    await request.dispose();
  }
}

async function readKbGraph(
  kbSlug: string,
  headers: Record<string, string>,
): Promise<number> {
  const request = await ctx();
  try {
    const res = await request.get(`${BACKEND_URL}/knowledgebases/${kbSlug}/graph`, {
      headers,
    });
    return res.status();
  } finally {
    await request.dispose();
  }
}

Given(
  '{string} has an entry token for the knowledgebase {string} as the team {string}',
  async ({}, email: string, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) {
      throw new Error(`Knowledgebase "${kbName}" not found.`);
    }
    const { json } = await kbLogin(email, kb.slug, { team_id: teamIdByName(teamName) });
    lastEntryToken = json;
    expect(lastResponseStatus, `entering "${kbName}" as "${teamName}"`).toBe(200);
  },
);

When(
  '{string} enters the knowledgebase {string} as the team {string}',
  async ({}, email: string, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) {
      throw new Error(`Knowledgebase "${kbName}" not found.`);
    }
    const teamId = teamIdByName(teamName);
    const { json } = await kbLogin(email, kb.slug, { team_id: teamId });
    lastEntryToken = json;
    expect(lastResponseStatus, `entering "${kbName}" as "${teamName}"`).toBe(200);
  },
);

When(
  '{string} attempts to enter the knowledgebase {string} as the team {string}',
  async ({}, email: string, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) {
      throw new Error(`Knowledgebase "${kbName}" not found.`);
    }
    const teamId = teamIdByName(teamName);
    const { json } = await kbLogin(email, kb.slug, { team_id: teamId });
    lastEntryToken = json;
  },
);

When('the admin enters the knowledgebase {string} as an admin context', async ({}, kbName: string) => {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  if (!kb) {
    throw new Error(`Knowledgebase "${kbName}" not found.`);
  }
  const { json } = await kbLogin(BOOTSTRAP_ADMIN_EMAIL, kb.slug, { admin_context: true });
  lastEntryToken = json;
  expect(lastResponseStatus, `admin entering "${kbName}"`).toBe(200);
});

When(
  'an unauthenticated client reads the graph of the knowledgebase {string}',
  async ({}, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) {
      throw new Error(`Knowledgebase "${kbName}" not found.`);
    }
    lastResponseStatus = await readKbGraph(kb.slug, {});
  },
);

Then(
  'a knowledgebase entry token is issued for {string} as {string}',
  async ({}, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    expect(lastEntryToken, 'an entry token should have been issued').not.toBeNull();
    expect(lastEntryToken!.kb_slug, 'entry token kb_slug').toBe(kb!.slug);
    expect(lastEntryToken!.team_id, 'entry token team_id').toBe(teamIdByName(teamName));
    expect(typeof lastEntryToken!.token, 'entry token JWT').toBe('string');
  },
);

Then(
  'a knowledgebase entry token is issued for the admin in {string}',
  async ({}, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    expect(lastEntryToken, 'an admin entry token should have been issued').not.toBeNull();
    expect(lastEntryToken!.kb_slug, 'entry token kb_slug').toBe(kb!.slug);
    expect(lastEntryToken!.is_admin_context, 'admin-context flag').toBe(true);
  },
);

Then('knowledgebase entry is forbidden', async () => {
  expect(lastResponseStatus, 'entry without an eligible team should be forbidden').toBe(403);
});

Then(
  '{string} can read the graph of the knowledgebase {string}',
  async ({}, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    const statusCode = await readKbGraph(kb!.slug, await authHeaderFor(email));
    expect(statusCode, `${email} reading "${kbName}" graph`).toBe(200);
  },
);

Then('the admin can read the graph of the knowledgebase {string}', async ({}, kbName: string) => {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  const statusCode = await readKbGraph(kb!.slug, await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL));
  expect(statusCode, `admin reading "${kbName}" graph`).toBe(200);
});

Then(
  '{string} is denied reading the graph of the knowledgebase {string}',
  async ({}, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    const statusCode = await readKbGraph(kb!.slug, await authHeaderFor(email));
    expect(statusCode, `${email} should be denied reading "${kbName}" graph`).toBe(403);
  },
);

Then('the knowledgebase graph read is unauthorized', async () => {
  expect(lastResponseStatus, 'unauthenticated KB graph read should be 401').toBe(401);
});

Then(
  'the existing knowledgebase entry token is rejected for the knowledgebase {string}',
  async ({}, kbName: string) => {
    expect(lastEntryToken, 'an entry token should have been issued before revocation').not.toBeNull();
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    expect(kb, `knowledgebase "${kbName}" should still exist`).toBeDefined();
    const documentName = `kb-${kb!.slug}`;
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/verify`, {
        data: { token: lastEntryToken!.token, document_name: documentName },
      });
      expect(response.status(), `verifying revoked token for ${documentName}`).toBe(401);
      expect(response.headers()['x-auth-error-code']).toBe('KB_ACCESS_DENIED');
    } finally {
      await request.dispose();
    }
  },
);

// ── Phase 4: lifecycle cleanup + migration (AC-7/AC-9) ───────────

// The slug of the KB just deleted, so the cleanup assertion can target it after
// it has been removed from the registry.
let lastDeletedKbSlug: string | null = null;

Then(
  'the backing graph database of the deleted knowledgebase {string} is gone',
  async ({}, name: string) => {
    const slug = lastDeletedKbSlug || name.toLowerCase();
    const request = await ctx();
    try {
      const res = await request.get(
        `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(slug)}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      expect(res.status(), `inspecting graph database for deleted KB "${name}"`).toBe(200);
      const body = (await res.json()) as { exists: boolean };
      expect(body.exists, `backing graph database for deleted KB "${name}"`).toBe(false);
    } finally {
      await request.dispose();
    }
  },
);

Given(
  'a legacy team container {string} with schema {string} exists',
  async ({}, slug: string, schemaName: string) => {
    const request = await ctx();
    try {
      const res = await request.post(
        `${BACKEND_URL}/registry/knowledgebases/test-create-legacy-team`,
        {
          headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
          data: { team_slug: slug, schema_name: schemaName },
        },
      );
      expect(res.status(), `creating legacy team "${slug}"`).toBe(201);
    } finally {
      await request.dispose();
    }
  },
);

When('the legacy team model is migrated', async () => {
  const request = await ctx();
  try {
    const res = await request.post(
      `${BACKEND_URL}/registry/knowledgebases/migrate-legacy`,
      { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
    );
    expect(res.status(), 'migrating the legacy team model').toBe(200);
  } finally {
    await request.dispose();
  }
});

Then(
  'a team assigned to the knowledgebase {string} exists',
  async ({}, kbName: string) => {
    const teams = await assignedTeamsForKb(kbName);
    expect(teams.length, `"${kbName}" should have at least one assigned team`).toBeGreaterThan(
      0,
    );
  },
);
