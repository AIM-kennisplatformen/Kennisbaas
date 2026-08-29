import type { APIRequestContext, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
} from './auth-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const DEFAULT_PASSWORD = 'E2e-Test-Password-123!';

export interface TestAccount {
  userId: string;
  email: string;
  name: string;
  password: string;
  token: string;
  isAdmin: boolean;
}

export interface TestKnowledgebase {
  kbId: string;
  name: string;
  slug: string;
  schemaName: string;
}

export interface TestTeam {
  teamId: string;
  name: string;
}

export interface TestSubsetContext {
  field_name: string | null;
  values: Array<{ value_id: string; value: string }>;
  assigned_values: string[];
}

export interface WorkspaceEntry {
  account: TestAccount;
  knowledgebase: TestKnowledgebase;
  team?: TestTeam;
  userToken: string;
  kbToken: string;
  adminContext: boolean;
}

type LoginResponse = {
  token: string;
  user_id: string;
  email: string;
  name: string;
  is_admin: boolean;
};

type KnowledgebaseResponse = {
  kb_id: string;
  name: string;
  slug: string;
  schema_name: string;
};

type TeamResponse = {
  team_id: string;
  name: string;
};

type KbLoginResponse = {
  token: string;
};

function safeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'workspace';
}

function uniqueLabel(logicalName: string, suffix: string): string {
  return `${logicalName} ${suffix}`;
}

export class TestWorkspaceFactory {
  readonly suffix = randomUUID().replaceAll('-', '').slice(0, 10);

  private readonly accounts = new Map<string, TestAccount>();
  private readonly knowledgebases = new Map<string, TestKnowledgebase>();
  private readonly teams = new Map<string, TestTeam>();
  private readonly memberships = new Set<string>();
  private readonly assignments = new Set<string>();
  private adminAccount?: TestAccount;

  constructor(private readonly request: APIRequestContext) {}

  async getAdminAccount(): Promise<TestAccount> {
    if (this.adminAccount) return this.adminAccount;

    const login = await this.login(BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD);
    this.adminAccount = {
      userId: login.user_id,
      email: login.email,
      name: login.name,
      password: BOOTSTRAP_ADMIN_PASSWORD,
      token: login.token,
      isAdmin: login.is_admin,
    };
    return this.adminAccount;
  }

  async getOrCreateAccount(logicalName: string): Promise<TestAccount> {
    const key = safeKey(logicalName);
    const existing = this.accounts.get(key);
    if (existing) return existing;

    const admin = await this.getAdminAccount();
    const email = `e2e-${key}-${this.suffix}@example.test`;
    const name = logicalName.trim() || 'E2E User';
    const response = await this.request.post(`${BACKEND_URL}/admin/users`, {
      headers: this.authHeaders(admin.token),
      data: {
        email,
        name,
        password: DEFAULT_PASSWORD,
        is_admin: false,
      },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create E2E account ${email}: ${response.status()} ${await response.text()}`,
      );
    }

    const created = (await response.json()) as {
      user_id: string;
      email: string;
      name: string;
      is_admin: boolean;
    };
    const login = await this.login(email, DEFAULT_PASSWORD);
    const account: TestAccount = {
      userId: created.user_id,
      email: created.email,
      name: created.name,
      password: DEFAULT_PASSWORD,
      token: login.token,
      isAdmin: created.is_admin,
    };
    this.accounts.set(key, account);
    return account;
  }

  async getOrCreateKnowledgebase(
    logicalKey: string,
    schemaName = 'music',
  ): Promise<TestKnowledgebase> {
    const key = `${safeKey(logicalKey)}:${schemaName}`;
    const existing = this.knowledgebases.get(key);
    if (existing) return existing;

    const admin = await this.getAdminAccount();
    const response = await this.request.post(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: this.authHeaders(admin.token),
      data: {
        name: uniqueLabel(logicalKey, this.suffix),
        schema_name: schemaName,
      },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create E2E knowledgebase ${logicalKey}: ${response.status()} ${await response.text()}`,
      );
    }

    const body = (await response.json()) as KnowledgebaseResponse;
    const knowledgebase: TestKnowledgebase = {
      kbId: body.kb_id,
      name: body.name,
      slug: body.slug,
      schemaName: body.schema_name,
    };
    this.knowledgebases.set(key, knowledgebase);
    return knowledgebase;
  }

  async getOrCreateTeam(logicalKey: string): Promise<TestTeam> {
    const key = safeKey(logicalKey);
    const existing = this.teams.get(key);
    if (existing) return existing;

    const admin = await this.getAdminAccount();
    const response = await this.request.post(`${BACKEND_URL}/registry/teams`, {
      headers: this.authHeaders(admin.token),
      data: { name: uniqueLabel(logicalKey, this.suffix) },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create E2E team ${logicalKey}: ${response.status()} ${await response.text()}`,
      );
    }

    const body = (await response.json()) as TeamResponse;
    const team = { teamId: body.team_id, name: body.name };
    this.teams.set(key, team);
    return team;
  }

  async enterAsAdmin(logicalKbKey = 'music', schemaName = 'music'): Promise<WorkspaceEntry> {
    const [account, knowledgebase] = await Promise.all([
      this.getAdminAccount(),
      this.getOrCreateKnowledgebase(logicalKbKey, schemaName),
    ]);
    const response = await this.request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: this.authHeaders(account.token),
      data: { kb_slug: knowledgebase.slug, admin_context: true },
    });
    if (response.status() !== 200) {
      throw new Error(
        `Could not enter ${knowledgebase.slug} as admin: ${response.status()} ${await response.text()}`,
      );
    }
    const body = (await response.json()) as KbLoginResponse;
    return {
      account,
      knowledgebase,
      userToken: account.token,
      kbToken: body.token,
      adminContext: true,
    };
  }

  async enterAsUser(
    logicalUser: string,
    logicalKbKey = 'shared-music',
    logicalTeamKey = `${logicalKbKey}-team`,
    schemaName = 'music',
  ): Promise<WorkspaceEntry> {
    const [account, knowledgebase, team] = await Promise.all([
      this.getOrCreateAccount(logicalUser),
      this.getOrCreateKnowledgebase(logicalKbKey, schemaName),
      this.getOrCreateTeam(logicalTeamKey),
    ]);

    await this.ensureMembership(account, team);
    await this.ensureAssignment(knowledgebase, team);

    const response = await this.request.post(`${BACKEND_URL}/auth/kb-login`, {
      headers: this.authHeaders(account.token),
      data: { kb_slug: knowledgebase.slug, team_id: team.teamId },
    });
    if (response.status() !== 200) {
      throw new Error(
        `Could not enter ${knowledgebase.slug} as ${account.email}: ${response.status()} ${await response.text()}`,
      );
    }
    const body = (await response.json()) as KbLoginResponse;
    return {
      account,
      knowledgebase,
      team,
      userToken: account.token,
      kbToken: body.token,
      adminContext: false,
    };
  }

  async installEntry(page: Page, entry: WorkspaceEntry): Promise<void> {
    const storage = {
      userToken: entry.userToken,
      kbToken: entry.kbToken,
      kbSlug: entry.knowledgebase.slug,
      currentEntry: JSON.stringify({
        kbSlug: entry.knowledgebase.slug,
        kbName: entry.knowledgebase.name,
        teamId: entry.team?.teamId || '',
        teamName: entry.team?.name || 'Administrator access',
      }),
    };

    await page.addInitScript((values) => {
      window.localStorage.setItem('kg.auth.userToken', values.userToken);
      window.localStorage.setItem('kg.kb.lastSlug', values.kbSlug);
      window.sessionStorage.setItem('kg.auth.token', values.kbToken);
      window.sessionStorage.setItem('kg.kb.currentEntry', values.currentEntry);
    }, storage);
  }

  async replaceSubsetValues(
    knowledgebase: TestKnowledgebase,
    values: string[],
  ): Promise<TestSubsetContext> {
    const admin = await this.getAdminAccount();
    const response = await this.request.put(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/subsets`,
      { headers: this.authHeaders(admin.token), data: { values } },
    );
    if (response.status() !== 200) {
      throw new Error(`Could not replace subset values: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as TestSubsetContext;
  }

  async replaceTeamSubsets(
    knowledgebase: TestKnowledgebase,
    team: TestTeam,
    values: string[],
  ): Promise<TestSubsetContext> {
    const admin = await this.getAdminAccount();
    const response = await this.request.put(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/teams/${encodeURIComponent(team.teamId)}/subsets`,
      { headers: this.authHeaders(admin.token), data: { values } },
    );
    if (response.status() !== 200) {
      throw new Error(`Could not replace team subsets: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as TestSubsetContext;
  }

  async getTeamSubsetContext(
    knowledgebase: TestKnowledgebase,
    team: TestTeam,
  ): Promise<TestSubsetContext> {
    const admin = await this.getAdminAccount();
    const response = await this.request.get(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/teams/${encodeURIComponent(team.teamId)}/subsets`,
      { headers: this.authHeaders(admin.token) },
    );
    if (response.status() !== 200) {
      throw new Error(`Could not read team subsets: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as TestSubsetContext;
  }

  async cleanup(): Promise<void> {
    const admin = await this.getAdminAccount().catch(() => undefined);
    if (!admin) return;

    const knowledgebases = [...this.knowledgebases.values()].reverse();
    for (const knowledgebase of knowledgebases) {
      try {
        await this.request.delete(
          `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}`,
          { headers: this.authHeaders(admin.token), timeout: 8000 },
        );
      } catch {
        // Cleanup is best-effort and must never hide the test result.
      }
    }
  }

  private async ensureMembership(account: TestAccount, team: TestTeam): Promise<void> {
    const key = `${account.userId}:${team.teamId}`;
    if (this.memberships.has(key)) return;

    const admin = await this.getAdminAccount();
    const response = await this.request.post(
      `${BACKEND_URL}/registry/teams/${encodeURIComponent(team.teamId)}/members`,
      {
        headers: this.authHeaders(admin.token),
        data: { user_id: account.userId, is_owner: false },
      },
    );
    if (response.status() !== 201 && response.status() !== 409) {
      throw new Error(
        `Could not add ${account.email} to ${team.name}: ${response.status()} ${await response.text()}`,
      );
    }
    this.memberships.add(key);
  }

  private async ensureAssignment(
    knowledgebase: TestKnowledgebase,
    team: TestTeam,
  ): Promise<void> {
    const key = `${knowledgebase.kbId}:${team.teamId}`;
    if (this.assignments.has(key)) return;

    const admin = await this.getAdminAccount();
    const response = await this.request.post(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/teams`,
      {
        headers: this.authHeaders(admin.token),
        data: { team_id: team.teamId },
      },
    );
    if (response.status() !== 201 && response.status() !== 409) {
      throw new Error(
        `Could not assign ${team.name} to ${knowledgebase.name}: ${response.status()} ${await response.text()}`,
      );
    }
    this.assignments.add(key);
  }

  private async login(email: string, password: string): Promise<LoginResponse> {
    const response = await this.request.post(`${BACKEND_URL}/auth/login`, {
      data: { email, password },
    });
    if (response.status() !== 200) {
      throw new Error(`Login failed for ${email}: ${response.status()} ${await response.text()}`);
    }
    return (await response.json()) as LoginResponse;
  }

  private authHeaders(token: string): Record<string, string> {
    return { Authorization: `Bearer ${token}` };
  }
}
