import { expect, request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { TestKnowledgebase, TestTeam } from '../support/test-workspace';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
  submitLoginForm,
} from './user-authentication.steps';
import {
  flushKnowledgebaseDocument,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import { editorPath, readPublicSlug } from '../support/published-site';

/** API-driven knowledgebase, assignment, entry, and migration steps. */

interface KnowledgebaseScenarioState {
  responseStatus?: number;
  legacyTeamLoginStatus?: number;
  hocuspocusControlStatus?: number;
  notedYdocClientId?: number;
  accessibleKbs?: KnowledgebaseRecord[];
  eligibleTeams?: TeamRecord[];
  entryToken?: KbEntryToken;
  deletedKbSlug?: string;
  knowledgebasesByName: Map<string, TestKnowledgebase>;
  teamsByName: Map<string, TestTeam>;
}

const stateByScenario = new WeakMap<object, KnowledgebaseScenarioState>();

function scenarioState(scenarioKey: object): KnowledgebaseScenarioState {
  let state = stateByScenario.get(scenarioKey);
  if (!state) {
    state = {
      knowledgebasesByName: new Map(),
      teamsByName: new Map(),
    };
    stateByScenario.set(scenarioKey, state);
  }
  return state;
}

const KNOWN_PASSWORDS: Record<string, string> = {
  [BOOTSTRAP_ADMIN_EMAIL]: BOOTSTRAP_ADMIN_PASSWORD,
  'alice@example.com': 'alice-pass-123',
};
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';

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


async function assignTeamToKb(
  scenarioKey: object,
  teamName: string,
  kbName: string,
): Promise<number> {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
  const team = scenarioState(scenarioKey).teamsByName.get(teamName);
  if (!team) throw new Error(`No exact team recorded for "${teamName}".`);
  const request = await ctx();
  try {
    const response = await request.post(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kb.kb_id)}/teams`,
      {
        headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
        data: { team_id: team.teamId },
      },
    );
    scenarioState(scenarioKey).responseStatus = response.status();
    return response.status();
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
  scenarioKey: object,
  kbName: string,
  teamName?: string,
): Promise<{ values: Array<{ value: string }>; assigned_values: string[] }> {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
  const team = teamName ? scenarioState(scenarioKey).teamsByName.get(teamName) : undefined;
  if (teamName && !team) throw new Error(`No exact team recorded for "${teamName}".`);
  const path = team ? `${kb.kb_id}/teams/${team.teamId}/subsets` : `${kb.kb_id}/subsets`;
  const request = await ctx();
  try {
    const response = await request.get(`${BACKEND_URL}/registry/knowledgebases/${path}`, {
      headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
    });
    if (response.status() !== 200) {
      throw new Error(`Read subsets failed: ${response.status()} ${await response.text()}`);
    }
    return await response.json();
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
  scenarioKey: object,
  email: string,
  name: string,
  schemaName: string,
): Promise<number> {
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: await authHeaderFor(email),
      data: { name, schema_name: schemaName },
    });
    scenarioState(scenarioKey).responseStatus = response.status();
    return response.status();
  } finally {
    await request.dispose();
  }
}

// ── Givens ───────────────────────────────────────────────────────

Given(
  'a knowledgebase named {string} with schema {string} exists',
  async ({ scenarioKey, workspaceFactory }, name: string, schemaName: string) => {
    const knowledgebase = await workspaceFactory.ensureExactKnowledgebase(name, schemaName);
    scenarioState(scenarioKey).knowledgebasesByName.set(name, knowledgebase);
  },
);

// ── Whens ────────────────────────────────────────────────────────

When(
  'the admin creates a knowledgebase named {string} with schema {string}',
  async ({ scenarioKey }, name: string, schemaName: string) => {
    const status = await createKnowledgebaseAs(
      scenarioKey,
      BOOTSTRAP_ADMIN_EMAIL,
      name,
      schemaName,
    );
    expect(status, `admin creating knowledgebase "${name}"`).toBe(201);
  },
);

Then(
  'the knowledgebase {string} should offer every seeded Demand domain',
  async ({ scenarioKey }, kbName: string) => {
    const context = await subsetContextForKb(scenarioKey, kbName);
    expect(context.values.map((item) => item.value).sort()).toEqual(
      [...SEEDED_DEMAND_DOMAINS].sort(),
    );
  },
);

Then(
  'the team {string} should receive every seeded Demand domain in {string}',
  async ({ scenarioKey }, teamName: string, kbName: string) => {
    const context = await subsetContextForKb(scenarioKey, kbName, teamName);
    expect([...context.assigned_values].sort()).toEqual([...SEEDED_DEMAND_DOMAINS].sort());
  },
);

When(
  '{string} attempts to create a knowledgebase named {string} with schema {string}',
  async ({ scenarioKey }, email: string, name: string, schemaName: string) => {
    await createKnowledgebaseAs(scenarioKey, email, name, schemaName);
  },
);

When(
  'the admin renames the knowledgebase {string} to {string}',
  async ({ scenarioKey }, from: string, to: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, from);
    if (!kb) throw new Error(`Knowledgebase "${from}" not found to rename.`);
    const request = await ctx();
    try {
      const response = await request.patch(
        `${BACKEND_URL}/registry/knowledgebases/${kb.kb_id}`,
        {
          headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL),
          data: { name: to },
        },
      );
      scenarioState(scenarioKey).responseStatus = response.status();
      expect(response.status(), `renaming knowledgebase "${from}"`).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When(
  'the admin deletes the knowledgebase {string}',
  async ({ scenarioKey }, name: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, name);
    if (!kb) throw new Error(`Knowledgebase "${name}" not found to delete.`);
    const state = scenarioState(scenarioKey);
    state.deletedKbSlug = kb.slug;
    const request = await ctx();
    try {
      const response = await request.delete(
        `${BACKEND_URL}/registry/knowledgebases/${kb.kb_id}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      state.responseStatus = response.status();
      expect(response.status(), `deleting knowledgebase "${name}"`).toBe(204);
    } finally {
      await request.dispose();
    }
  },
);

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
    if (!kb) throw new Error(`Knowledgebase "${name}" not found.`);
    const request = await ctx();
    try {
      const response = await request.get(
        `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(kb.slug)}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      expect(response.status(), `backing database for knowledgebase "${name}"`).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

Then('knowledgebase creation is forbidden', async ({ scenarioKey }) => {
  expect(
    scenarioState(scenarioKey).responseStatus,
    'non-admin KB creation should be forbidden',
  ).toBe(403);
});

// ── Phase 2: team assignment + chooser (AC-2, AC-5) ──────────────


Given(
  'the team {string} has been assigned to the knowledgebase {string}',
  async ({ scenarioKey, workspaceFactory }, teamName: string, kbName: string) => {
    const state = scenarioState(scenarioKey);
    const knowledgebase = state.knowledgebasesByName.get(kbName);
    if (!knowledgebase) throw new Error(`No exact knowledgebase recorded for "${kbName}".`);
    const team = await workspaceFactory.ensureExactTeam(teamName);
    state.teamsByName.set(teamName, team);
    await workspaceFactory.ensureAssignment(knowledgebase, team);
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
  async ({ scenarioKey, workspaceFactory }, teamName: string, kbName: string) => {
    const team = await workspaceFactory.ensureExactTeam(teamName);
    scenarioState(scenarioKey).teamsByName.set(teamName, team);
    const status = await assignTeamToKb(scenarioKey, teamName, kbName);
    expect(status, `admin assigning "${teamName}" to "${kbName}"`).toBe(201);
  },
);

When(
  'the admin unassigns the team {string} from the knowledgebase {string}',
  async ({ scenarioKey, workspaceFactory }, teamName: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const team = await workspaceFactory.ensureExactTeam(teamName);
    scenarioState(scenarioKey).teamsByName.set(teamName, team);
    const request = await ctx();
    try {
      const response = await request.delete(
        `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kb.kb_id)}`
          + `/teams/${encodeURIComponent(team.teamId)}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      scenarioState(scenarioKey).responseStatus = response.status();
      expect(response.status(), `unassigning "${teamName}" from "${kbName}"`).toBe(204);
    } finally {
      await request.dispose();
    }
  },
);


When(
  '{string} lists the knowledgebases they can access',
  async ({ scenarioKey }, email: string) => {
    scenarioState(scenarioKey).accessibleKbs = await listKnowledgebases(email);
  },
);

When(
  '{string} lists their eligible teams for the knowledgebase {string}',
  async ({ scenarioKey }, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const request = await ctx();
    try {
      const response = await request.get(
        `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kb.kb_id)}/eligible-teams`,
        { headers: await authHeaderFor(email) },
      );
      if (response.status() !== 200) {
        throw new Error(`Eligible teams failed: ${response.status()} ${await response.text()}`);
      }
      scenarioState(scenarioKey).eligibleTeams = (await response.json()) as TeamRecord[];
    } finally {
      await request.dispose();
    }
  },
);

When(
  '{string} signs in and opens their only knowledgebase',
  async ({ page }, email: string) => {
    const password = KNOWN_PASSWORDS[email];
    if (!password) throw new Error(`No known password for ${email}.`);
    await page.goto('/login');
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();
    await submitLoginForm(page, email, password);
    await expect(page.getByTestId('login-screen')).toHaveCount(0);
    await page.goto('/');
  },
);

When(
  'an unauthenticated client requests a legacy team-room token',
  async ({ scenarioKey }) => {
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/team-login`, {
        data: {
          username: 'Legacy User',
          team_slug: 'legacy-room',
          schema_name: 'music',
        },
      });
      scenarioState(scenarioKey).legacyTeamLoginStatus = response.status();
    } finally {
      await request.dispose();
    }
  },
);

When(
  'an unauthenticated client requests Hocuspocus to unload room {string}',
  async ({ scenarioKey }, roomName: string) => {
    const request = await ctx();
    try {
      const response = await request.post(
        `${HOCUSPOCUS_CONTROL_URL}/unload/${encodeURIComponent(roomName)}`,
      );
      scenarioState(scenarioKey).hocuspocusControlStatus = response.status();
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
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();
    await submitLoginForm(page, email, password);
    await expect(page.getByTestId('login-screen')).toHaveCount(0, { timeout: 15000 });
  },
);

When(
  'the bootstrap admin signs in and opens the knowledgebase {string} as administrator',
  async ({ page, scenarioKey, workspaceFactory }, kbName: string) => {
    const knowledgebase = scenarioState(scenarioKey).knowledgebasesByName.get(kbName);
    if (!knowledgebase) throw new Error(`No exact knowledgebase recorded for "${kbName}".`);
    const admin = await workspaceFactory.getAdminAccount();
    const response = await page.request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: { Authorization: `Bearer ${admin.token}` },
      data: { kb_slug: knowledgebase.slug, admin_context: true },
    });
    expect(response.status()).toBe(200);
    const { token: kbToken } = (await response.json()) as { token: string };
    const entry = {
      account: admin,
      knowledgebase,
      userToken: admin.token,
      kbToken,
      adminContext: true,
    };
    await workspaceFactory.installEntry(page, entry);
    await page.goto(editorPath(await readPublicSlug(knowledgebase.kbId, admin.token)));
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

Then('the accessible knowledgebases include {string}', async ({ scenarioKey }, name: string) => {
  const knowledgebases = scenarioState(scenarioKey).accessibleKbs;
  if (!knowledgebases) throw new Error('No accessible-knowledgebases response was captured.');
  expect(knowledgebases.some((kb) => kb.name === name)).toBe(true);
});

Then('the accessible knowledgebases do not include {string}', async ({ scenarioKey }, name: string) => {
  const knowledgebases = scenarioState(scenarioKey).accessibleKbs;
  if (!knowledgebases) throw new Error('No accessible-knowledgebases response was captured.');
  expect(knowledgebases.some((kb) => kb.name === name)).toBe(false);
});

Then('the eligible teams include {string}', async ({ scenarioKey }, name: string) => {
  const teams = scenarioState(scenarioKey).eligibleTeams;
  if (!teams) throw new Error('No eligible-teams response was captured.');
  expect(teams.some((team) => team.name === name)).toBe(true);
});

Then('the eligible teams do not include {string}', async ({ scenarioKey }, name: string) => {
  const teams = scenarioState(scenarioKey).eligibleTeams;
  if (!teams) throw new Error('No eligible-teams response was captured.');
  expect(teams.some((team) => team.name === name)).toBe(false);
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

Then('the legacy team-login endpoint should not exist', async ({ scenarioKey }) => {
  expect(scenarioState(scenarioKey).legacyTeamLoginStatus).toBe(404);
});

Then('the Hocuspocus control request is unauthorized', async ({ scenarioKey }) => {
  expect(scenarioState(scenarioKey).hocuspocusControlStatus).toBe(401);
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
    await flushKnowledgebaseDocument(
      page,
      process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235',
      kb.slug,
      resolveHocuspocusServiceToken(),
    );
    const token = await page.evaluate(() => window.localStorage.getItem('kg.auth.userToken'));
    const entityId = await page.evaluate(() => {
      // @ts-expect-error Y.Doc is exposed for E2E diagnostics.
      return window.ydoc?.getMap('entities')?.keys().next().value ?? null;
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

When('they note the active collaboration document', async ({ page, scenarioKey }) => {
  const clientId = await page.evaluate(() => {
    // @ts-expect-error exposed by the app for collaboration diagnostics
    return window.ydoc?.clientID ?? null;
  });
  if (clientId === null) throw new Error('No active Y.Doc client ID is available to note.');
  scenarioState(scenarioKey).notedYdocClientId = clientId;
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
  await expect(page).toHaveURL(/\/music\/editor\?panel=teams$/);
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

Then(
  'the active collaboration document should be unchanged',
  async ({ page, scenarioKey }) => {
    const expectedClientId = scenarioState(scenarioKey).notedYdocClientId;
    if (expectedClientId === undefined) throw new Error('No Y.Doc client ID was recorded.');
    await expect.poll(async () => page.evaluate(() => {
      // @ts-expect-error exposed by the app for collaboration diagnostics
      return window.ydoc?.clientID ?? null;
    })).toBe(expectedClientId);
    await expect.poll(async () => page.evaluate(() => {
      // @ts-expect-error exposed by the app for collaboration diagnostics
      const provider = window.yjsProvider;
      return provider?.configuration?.name ?? provider?.documentName ?? null;
    })).toBe('kb-music');
  },
);

interface KbEntryToken {
  token: string;
  kb_slug: string;
  team_id: string | null;
  schema_name: string;
  is_admin_context?: boolean;
}

async function kbLogin(
  scenarioKey: object,
  email: string,
  kbSlug: string,
  body: Record<string, unknown>,
): Promise<KbEntryToken | undefined> {
  const request = await ctx();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: await authHeaderFor(email),
      data: { kb_slug: kbSlug, ...body },
    });
    scenarioState(scenarioKey).responseStatus = response.status();
    return response.status() === 200 ? await response.json() as KbEntryToken : undefined;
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
    const response = await request.get(`${BACKEND_URL}/knowledgebases/${kbSlug}/graph`, {
      headers,
    });
    return response.status();
  } finally {
    await request.dispose();
  }
}

Given(
  '{string} has an entry token for the knowledgebase {string} as the team {string}',
  async ({ scenarioKey }, email: string, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const team = scenarioState(scenarioKey).teamsByName.get(teamName);
    if (!team) throw new Error(`No exact team recorded for "${teamName}".`);
    const state = scenarioState(scenarioKey);
    state.entryToken = await kbLogin(scenarioKey, email, kb.slug, { team_id: team.teamId });
    expect(state.responseStatus, `entering "${kbName}" as "${teamName}"`).toBe(200);
  },
);

When(
  '{string} enters the knowledgebase {string} as the team {string}',
  async ({ scenarioKey }, email: string, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const team = scenarioState(scenarioKey).teamsByName.get(teamName);
    if (!team) throw new Error(`No exact team recorded for "${teamName}".`);
    const state = scenarioState(scenarioKey);
    state.entryToken = await kbLogin(scenarioKey, email, kb.slug, { team_id: team.teamId });
    expect(state.responseStatus, `entering "${kbName}" as "${teamName}"`).toBe(200);
  },
);

When(
  '{string} attempts to enter the knowledgebase {string} as the team {string}',
  async ({ scenarioKey, workspaceFactory }, email: string, kbName: string, teamName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const team = await workspaceFactory.ensureExactTeam(teamName);
    scenarioState(scenarioKey).teamsByName.set(teamName, team);
    scenarioState(scenarioKey).entryToken = await kbLogin(
      scenarioKey,
      email,
      kb.slug,
      { team_id: team.teamId },
    );
  },
);

When(
  'the admin enters the knowledgebase {string} as an admin context',
  async ({ scenarioKey }, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const state = scenarioState(scenarioKey);
    state.entryToken = await kbLogin(
      scenarioKey,
      BOOTSTRAP_ADMIN_EMAIL,
      kb.slug,
      { admin_context: true },
    );
    expect(state.responseStatus, `admin entering "${kbName}"`).toBe(200);
  },
);

When(
  'an unauthenticated client reads the graph of the knowledgebase {string}',
  async ({ scenarioKey }, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    scenarioState(scenarioKey).responseStatus = await readKbGraph(kb.slug, {});
  },
);

Then(
  'a knowledgebase entry token is issued for {string} as {string}',
  async ({ scenarioKey }, kbName: string, teamName: string) => {
    const state = scenarioState(scenarioKey);
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    const team = state.teamsByName.get(teamName);
    if (!kb || !team || !state.entryToken) throw new Error('Entry context was not recorded.');
    expect(state.entryToken.kb_slug).toBe(kb.slug);
    expect(state.entryToken.team_id).toBe(team.teamId);
    expect(typeof state.entryToken.token).toBe('string');
  },
);

Then(
  'a knowledgebase entry token is issued for the admin in {string}',
  async ({ scenarioKey }, kbName: string) => {
    const entryToken = scenarioState(scenarioKey).entryToken;
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb || !entryToken) throw new Error('Admin entry context was not recorded.');
    expect(entryToken.kb_slug).toBe(kb.slug);
    expect(entryToken.is_admin_context).toBe(true);
  },
);

Then('knowledgebase entry is forbidden', async ({ scenarioKey }) => {
  expect(scenarioState(scenarioKey).responseStatus).toBe(403);
});

Then(
  '{string} can read the graph of the knowledgebase {string}',
  async ({}, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    expect(await readKbGraph(kb!.slug, await authHeaderFor(email))).toBe(200);
  },
);

Then('the admin can read the graph of the knowledgebase {string}', async ({}, kbName: string) => {
  const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
  expect(await readKbGraph(kb!.slug, await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL))).toBe(200);
});

Then(
  '{string} is denied reading the graph of the knowledgebase {string}',
  async ({}, email: string, kbName: string) => {
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    expect(await readKbGraph(kb!.slug, await authHeaderFor(email))).toBe(403);
  },
);

Then('the knowledgebase graph read is unauthorized', async ({ scenarioKey }) => {
  expect(scenarioState(scenarioKey).responseStatus).toBe(401);
});

Then(
  'the existing knowledgebase entry token is rejected for the knowledgebase {string}',
  async ({ scenarioKey }, kbName: string) => {
    const entryToken = scenarioState(scenarioKey).entryToken;
    if (!entryToken) throw new Error('No entry token was recorded before revocation.');
    const kb = await findKnowledgebase(BOOTSTRAP_ADMIN_EMAIL, kbName);
    if (!kb) throw new Error(`Knowledgebase "${kbName}" not found.`);
    const documentName = `kb-${kb.slug}`;
    const request = await ctx();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/verify`, {
        data: { token: entryToken.token, document_name: documentName },
      });
      expect(response.status()).toBe(401);
      expect(response.headers()['x-auth-error-code']).toBe('KB_ACCESS_DENIED');
    } finally {
      await request.dispose();
    }
  },
);

Then(
  'the backing graph database of the deleted knowledgebase {string} is gone',
  async ({ scenarioKey }, name: string) => {
    const slug = scenarioState(scenarioKey).deletedKbSlug;
    if (!slug) throw new Error(`No deleted knowledgebase slug was recorded for "${name}".`);
    const request = await ctx();
    try {
      const response = await request.get(
        `${BACKEND_URL}/registry/knowledgebases/test-databases/${encodeURIComponent(slug)}`,
        { headers: await authHeaderFor(BOOTSTRAP_ADMIN_EMAIL) },
      );
      expect(response.status()).toBe(200);
      const body = (await response.json()) as { exists: boolean };
      expect(body.exists).toBe(false);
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
