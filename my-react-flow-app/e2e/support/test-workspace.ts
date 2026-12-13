import type { APIRequestContext, APIResponse, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { get as httpGet } from 'node:http';
import { resolveHocuspocusServiceToken } from './api-helpers';

import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
} from './auth-helpers';
import { redactCredentials, redactDiagnosticUrl } from './logging';
import {
  ROOM_UNLOAD_REQUEST_TIMEOUT_MS,
  ROOM_MAINTENANCE_REQUEST_TIMEOUT_MS,
} from '../../../hocuspocus-server/src/room-registry.js';

const CLEANUP_DELETE_TIMEOUT_MS = 8_000;
// KB deletion acquires and releases maintenance ownership before/after TypeDB work.
const KNOWLEDGEBASE_DELETE_TIMEOUT_MS = 2 * ROOM_MAINTENANCE_REQUEST_TIMEOUT_MS + CLEANUP_DELETE_TIMEOUT_MS;

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const DEFAULT_PASSWORD = 'E2e-Test-Password-123!';

function probeHealth(url: string): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const request = httpGet(url, { agent: false }, (response) => {
    response.resume();
    resolve(`HTTP ${response.statusCode ?? 0}`);
  });
  request.setTimeout(5_000, () => {
    request.destroy(new Error('Timeout after 5000ms'));
  });
  request.once('error', (error) => {
    resolve(redactCredentials(`${error.constructor.name}: ${error.message}`));
  });
  return promise;
}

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
  kbId: string;
  accountId: string;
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
  kb_id: string;
  user_id: string;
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
  private readonly exactAccounts = new Map<string, TestAccount>();
  private readonly exactKnowledgebases = new Map<string, TestKnowledgebase>();
  private readonly exactTeams = new Map<string, TestTeam>();
  private readonly ownedAccounts: TestAccount[] = [];
  private readonly ownedKnowledgebases: TestKnowledgebase[] = [];
  private readonly ownedTeams: TestTeam[] = [];
  private readonly memberships = new Set<string>();
  private readonly assignments = new Set<string>();
  private adminAccount?: TestAccount;
  private loginHealthCheck?: Promise<void>;
  private loginHealthSnapshot?: Record<string, string>;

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

  invalidateAdminAccount(): void {
    this.adminAccount = undefined;
  }

  async getOrCreateAccount(logicalName: string): Promise<TestAccount> {
    const key = safeKey(logicalName);
    const existing = this.accounts.get(key);
    if (existing) return existing;

    const admin = await this.getAdminAccount();
    const email = `e2e-${key}-${this.suffix}@example.test`;
    const name = logicalName.trim() || 'E2E User';
    const response = await this.sendRequest('POST', `${BACKEND_URL}/admin/users`, {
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
        `Could not create E2E account ${email}: ${response.status()} ${redactCredentials(await response.text())}`,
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
    this.ownedAccounts.push(account);
    return account;
  }

  async ensureExactAccount(email: string, name: string, password: string): Promise<TestAccount> {
    const key = email.trim().toLowerCase();
    const existing = this.exactAccounts.get(key);
    if (existing) {
      if (existing.name !== name || existing.password !== password) {
        throw new Error(`Exact account ${email} was already cached with different identity data.`);
      }
      return existing;
    }

    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('POST', `${BACKEND_URL}/admin/users`, {
      headers: this.authHeaders(admin.token),
      data: { email, name, password, is_admin: false },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create exact E2E account ${email}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }

    const created = (await response.json()) as {
      user_id: string;
      email: string;
      name: string;
      is_admin: boolean;
    };
    if (created.email.toLowerCase() !== key || created.name !== name) {
      throw new Error(`Exact E2E account identity mismatch for ${email}.`);
    }
    const login = await this.login(email, password);
    const account: TestAccount = {
      userId: created.user_id,
      email: created.email,
      name: created.name,
      password,
      token: login.token,
      isAdmin: created.is_admin,
    };
    this.exactAccounts.set(key, account);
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
    const response = await this.sendRequest('POST', `${BACKEND_URL}/registry/knowledgebases`, {
      headers: this.authHeaders(admin.token),
      data: {
        name: uniqueLabel(logicalKey, this.suffix),
        schema_name: schemaName,
      },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create E2E knowledgebase ${logicalKey}: ${response.status()} ${redactCredentials(await response.text())}`,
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
    this.ownedKnowledgebases.push(knowledgebase);
    return knowledgebase;
  }

  trackImportedKnowledgebase(row: KnowledgebaseResponse): void {
    if (!row.name.endsWith(` ${this.suffix}`)) throw new Error('Cannot track a knowledgebase owned by another test.');
    this.ownedKnowledgebases.push({ kbId: row.kb_id, name: row.name, slug: row.slug, schemaName: row.schema_name });
  }

  async ensureExactKnowledgebase(name: string, schemaName: string): Promise<TestKnowledgebase> {
    const existing = this.exactKnowledgebases.get(name);
    if (existing) {
      if (existing.schemaName !== schemaName) {
        throw new Error(
          `Exact knowledgebase ${name} was already cached with schema ${existing.schemaName}, not ${schemaName}.`,
        );
      }
      return existing;
    }

    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('POST', `${BACKEND_URL}/registry/knowledgebases`, {
      headers: this.authHeaders(admin.token),
      data: { name, schema_name: schemaName },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create exact E2E knowledgebase ${name}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }

    const body = (await response.json()) as KnowledgebaseResponse;
    if (body.name !== name || body.schema_name !== schemaName) {
      throw new Error(`Exact E2E knowledgebase identity mismatch for ${name}.`);
    }
    const knowledgebase: TestKnowledgebase = {
      kbId: body.kb_id,
      name: body.name,
      slug: body.slug,
      schemaName: body.schema_name,
    };
    this.exactKnowledgebases.set(name, knowledgebase);
    return knowledgebase;
  }

  async getOrCreateTeam(logicalKey: string): Promise<TestTeam> {
    const key = safeKey(logicalKey);
    const existing = this.teams.get(key);
    if (existing) return existing;

    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('POST', `${BACKEND_URL}/registry/teams`, {
      headers: this.authHeaders(admin.token),
      data: { name: uniqueLabel(logicalKey, this.suffix) },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create E2E team ${logicalKey}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }

    const body = (await response.json()) as TeamResponse;
    const team = { teamId: body.team_id, name: body.name };
    this.teams.set(key, team);
    this.ownedTeams.push(team);
    return team;
  }

  async ensureExactTeam(name: string): Promise<TestTeam> {
    const existing = this.exactTeams.get(name);
    if (existing) return existing;

    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('POST', `${BACKEND_URL}/registry/teams`, {
      headers: this.authHeaders(admin.token),
      data: { name },
    });
    if (response.status() !== 201) {
      throw new Error(
        `Could not create exact E2E team ${name}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }

    const body = (await response.json()) as TeamResponse;
    if (body.name !== name) {
      throw new Error(`Exact E2E team identity mismatch for ${name}.`);
    }
    const team = { teamId: body.team_id, name: body.name };
    this.exactTeams.set(name, team);
    return team;
  }

  async enterAsAdmin(logicalKbKey = 'music', schemaName = 'music'): Promise<WorkspaceEntry> {
    const [account, knowledgebase] = await Promise.all([
      this.getAdminAccount(),
      this.getOrCreateKnowledgebase(logicalKbKey, schemaName),
    ]);
    const response = await this.sendRequest('POST', `${BACKEND_URL}/auth/kb-login`, {
      headers: this.authHeaders(account.token),
      data: { kb_slug: knowledgebase.slug, admin_context: true },
    });
    if (response.status() !== 200) {
      throw new Error(
        `Could not enter ${knowledgebase.slug} as admin: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }
    const body = (await response.json()) as KbLoginResponse;
    if (body.kb_id !== knowledgebase.kbId || body.user_id !== account.userId) {
      throw new Error('Admin entry response does not match its registry knowledgebase and verified account.');
    }
    return {
      kbId: body.kb_id,
      accountId: body.user_id,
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

    const response = await this.sendRequest('POST', `${BACKEND_URL}/auth/kb-login`, {
      headers: this.authHeaders(account.token),
      data: { kb_slug: knowledgebase.slug, team_id: team.teamId },
    });
    if (response.status() !== 200) {
      throw new Error(
        `Could not enter ${knowledgebase.slug} as ${account.email}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }
    const body = (await response.json()) as KbLoginResponse;
    if (body.kb_id !== knowledgebase.kbId || body.user_id !== account.userId) {
      throw new Error('Member entry response does not match its registry knowledgebase and verified account.');
    }
    return {
      kbId: body.kb_id,
      accountId: body.user_id,
      account,
      knowledgebase,
      team,
      userToken: account.token,
      kbToken: body.token,
      adminContext: false,
    };
  }

  async enterExistingUser(
    email: string,
    knowledgebaseName: string,
    teamName: string,
  ): Promise<WorkspaceEntry> {
    const cachedAccount = this.exactAccounts.get(email.trim().toLowerCase());
    if (!cachedAccount) {
      throw new Error(`Exact account ${email} is not registered in this scenario.`);
    }
    const cachedKnowledgebase = this.exactKnowledgebases.get(knowledgebaseName);
    if (!cachedKnowledgebase) {
      throw new Error(`Exact knowledgebase ${knowledgebaseName} is not registered in this scenario.`);
    }
    const cachedTeam = this.exactTeams.get(teamName);
    if (!cachedTeam) {
      throw new Error(`Exact team ${teamName} is not registered in this scenario.`);
    }

    const login = await this.login(cachedAccount.email, cachedAccount.password);
    if (
      login.user_id !== cachedAccount.userId
      || login.email.toLowerCase() !== cachedAccount.email.toLowerCase()
      || login.name !== cachedAccount.name
    ) {
      throw new Error(`Logged-in identity does not match exact account ${email}.`);
    }
    const account: TestAccount = {
      ...cachedAccount,
      token: login.token,
      isAdmin: login.is_admin,
    };
    this.exactAccounts.set(email.trim().toLowerCase(), account);

    const knowledgebasesResponse = await this.sendRequest('GET',
      `${BACKEND_URL}/registry/knowledgebases`,
      { headers: this.authHeaders(account.token) },
    );
    if (knowledgebasesResponse.status() !== 200) {
      throw new Error(
        `Could not resolve knowledgebase ${knowledgebaseName}: ${knowledgebasesResponse.status()} ${redactCredentials(await knowledgebasesResponse.text())}`,
      );
    }
    const knowledgebaseMatches = ((await knowledgebasesResponse.json()) as KnowledgebaseResponse[])
      .filter((candidate) => candidate.name === knowledgebaseName);
    if (knowledgebaseMatches.length !== 1) {
      throw new Error(
        `Expected exactly one accessible knowledgebase named ${knowledgebaseName}; found ${knowledgebaseMatches.length}.`,
      );
    }
    const resolvedKnowledgebase = knowledgebaseMatches[0];
    if (
      resolvedKnowledgebase.kb_id !== cachedKnowledgebase.kbId
      || resolvedKnowledgebase.slug !== cachedKnowledgebase.slug
      || resolvedKnowledgebase.schema_name !== cachedKnowledgebase.schemaName
    ) {
      throw new Error(`Resolved knowledgebase identity does not match cached ${knowledgebaseName}.`);
    }

    const teamsResponse = await this.sendRequest('GET',
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(cachedKnowledgebase.kbId)}/eligible-teams`,
      { headers: this.authHeaders(account.token) },
    );
    if (teamsResponse.status() !== 200) {
      throw new Error(
        `Could not resolve team ${teamName}: ${teamsResponse.status()} ${redactCredentials(await teamsResponse.text())}`,
      );
    }
    const teamMatches = ((await teamsResponse.json()) as TeamResponse[])
      .filter((candidate) => candidate.name === teamName);
    if (teamMatches.length !== 1) {
      throw new Error(
        `Expected exactly one eligible team named ${teamName}; found ${teamMatches.length}.`,
      );
    }
    if (teamMatches[0].team_id !== cachedTeam.teamId) {
      throw new Error(`Resolved team identity does not match cached ${teamName}.`);
    }

    const response = await this.sendRequest('POST', `${BACKEND_URL}/auth/kb-login`, {
      headers: this.authHeaders(account.token),
      data: { kb_slug: cachedKnowledgebase.slug, team_id: cachedTeam.teamId },
    });
    if (response.status() !== 200) {
      throw new Error(
        `Could not enter ${cachedKnowledgebase.slug} as ${account.email}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }
    const body = (await response.json()) as KbLoginResponse;
    if (body.kb_id !== cachedKnowledgebase.kbId || body.user_id !== account.userId) {
      throw new Error('Existing-user entry response does not match its registry knowledgebase and verified account.');
    }
    return {
      kbId: body.kb_id,
      accountId: body.user_id,
      account,
      knowledgebase: cachedKnowledgebase,
      team: cachedTeam,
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
        kbId: entry.kbId,
        accountId: entry.accountId,
        kbName: entry.knowledgebase.name,
        teamId: entry.team?.teamId || '',
        teamName: entry.team?.name || 'Administrator access',
      }),
    };

    // Seed a script-free document once. Reloads must use only storage left by
    // the application, never an init script that restores fixture credentials.
    const bootstrapPath = `/__e2e-workspace-bootstrap-${randomUUID()}`;
    const bootstrapPattern = `**${bootstrapPath}`;
    await page.route(bootstrapPattern, (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>E2E workspace bootstrap</title>',
    }));
    try {
      await page.goto(bootstrapPath, { waitUntil: 'domcontentloaded' });
      await page.evaluate((values) => {
        window.localStorage.setItem('kg.auth.userToken', values.userToken);
        window.localStorage.setItem('kg.kb.lastSlug', values.kbSlug);
        window.sessionStorage.setItem('kg.auth.token', values.kbToken);
        window.sessionStorage.setItem('kg.kb.currentEntry', values.currentEntry);
      }, storage);
    } finally {
      await page.unroute(bootstrapPattern);
    }
  }

  async replaceSubsetValues(
    knowledgebase: TestKnowledgebase,
    values: string[],
  ): Promise<TestSubsetContext> {
    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('PUT',
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/subsets`,
      { headers: this.authHeaders(admin.token), data: { values } },
    );
    if (response.status() !== 200) {
      throw new Error(`Could not replace subset values: ${response.status()} ${redactCredentials(await response.text())}`);
    }
    return (await response.json()) as TestSubsetContext;
  }

  async replaceTeamSubsets(
    knowledgebase: TestKnowledgebase,
    team: TestTeam,
    values: string[],
  ): Promise<TestSubsetContext> {
    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('PUT',
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/teams/${encodeURIComponent(team.teamId)}/subsets`,
      { headers: this.authHeaders(admin.token), data: { values } },
    );
    if (response.status() !== 200) {
      throw new Error(`Could not replace team subsets: ${response.status()} ${redactCredentials(await response.text())}`);
    }
    return (await response.json()) as TestSubsetContext;
  }

  async getTeamSubsetContext(
    knowledgebase: TestKnowledgebase,
    team: TestTeam,
  ): Promise<TestSubsetContext> {
    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('GET',
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/teams/${encodeURIComponent(team.teamId)}/subsets`,
      { headers: this.authHeaders(admin.token) },
    );
    if (response.status() !== 200) {
      throw new Error(`Could not read team subsets: ${response.status()} ${redactCredentials(await response.text())}`);
    }
    return (await response.json()) as TestSubsetContext;
  }

  cleanupTimeoutMs(): number {
    return this.ownedKnowledgebases.length * (ROOM_UNLOAD_REQUEST_TIMEOUT_MS + KNOWLEDGEBASE_DELETE_TIMEOUT_MS)
      + (this.ownedTeams.length + this.ownedAccounts.length) * CLEANUP_DELETE_TIMEOUT_MS;
  }

  async cleanup({ timeoutMs = this.cleanupTimeoutMs() }: { timeoutMs?: number } = {}): Promise<void> {
    if (
      this.ownedKnowledgebases.length === 0
      && this.ownedTeams.length === 0
      && this.ownedAccounts.length === 0
    ) {
      return;
    }

    const admin = this.adminAccount;
    if (!admin) {
      throw new Error('Workspace cleanup failed: cached administrator session is unavailable');
    }

    const failures: string[] = [];
    const deadline = Date.now() + Math.max(1, timeoutMs);
    let budgetFailureRecorded = false;
    const requestTimeout = (
      phase: string,
      limit = CLEANUP_DELETE_TIMEOUT_MS,
      phaseDeadline = deadline,
    ): number | undefined => {
      const remaining = Math.min(deadline, phaseDeadline) - Date.now();
      if (remaining > 0) {
        return Math.max(1, Math.min(limit, remaining));
      }
      if (!budgetFailureRecorded) {
        failures.push(`teardown budget exhausted before ${phase}`);
        budgetFailureRecorded = true;
      }
      return undefined;
    };
    const remove = async (kind: string, id: string, url: string): Promise<boolean> => {
      const timeout = requestTimeout(`${kind} ${id} deletion`,
        kind === 'knowledgebase' ? KNOWLEDGEBASE_DELETE_TIMEOUT_MS : CLEANUP_DELETE_TIMEOUT_MS);
      if (typeof timeout === 'undefined') return false;

      try {
        const response = await this.sendRequest('DELETE', url, {
          headers: this.authHeaders(admin.token),
          timeout,
        });
        if (response.status() === 204 || response.status() === 404) {
          return true;
        }
        failures.push(`${kind} ${id}: HTTP ${response.status()}`);
      } catch (error) {
        const errorName = error instanceof Error ? error.constructor.name : typeof error;
        const message = error instanceof Error ? error.message : String(error);
        failures.push(redactCredentials(`${kind} ${id}: ${errorName}: ${message}`));
      }
      return false;
    };
    const unload = async (knowledgebase: TestKnowledgebase): Promise<boolean> => {
      let lastRefusal = 'no unload response';
      const unloadDeadline = Math.min(deadline, Date.now() + ROOM_UNLOAD_REQUEST_TIMEOUT_MS);
      while (Date.now() < unloadDeadline) {
        const timeout = requestTimeout(`knowledgebase ${knowledgebase.kbId} unload`,
          ROOM_UNLOAD_REQUEST_TIMEOUT_MS, unloadDeadline);
        if (typeof timeout === 'undefined') return false;

        try {
          const response = await this.sendRequest('POST',
            `${HOCUSPOCUS_CONTROL_URL}/unload/kb-${encodeURIComponent(knowledgebase.slug)}`,
            {
              timeout,
              headers: this.authHeaders(resolveHocuspocusServiceToken()),
            },
          );
          if (response.status() === 200) return true;
          lastRefusal = `HTTP ${response.status()}: ${redactCredentials(await response.text())}`;
          // Ordinary unload refuses busy, pending, or protected rooms with 503.
          if (response.status() !== 500 && response.status() !== 503) {
            failures.push(`knowledgebase ${knowledgebase.kbId} unload: ${lastRefusal}`);
            return false;
          }
        } catch (error) {
          const errorName = error instanceof Error ? error.constructor.name : typeof error;
          const message = error instanceof Error ? error.message : String(error);
          failures.push(redactCredentials(`knowledgebase ${knowledgebase.kbId} unload: ${errorName}: ${message}`));
          return false;
        }

        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, Math.min(100, Math.max(0, unloadDeadline - Date.now())));
        await promise;
      }
      failures.push(`knowledgebase ${knowledgebase.kbId} unload: timed out; last refusal: ${lastRefusal}`);
      return false;
    };

    let knowledgebasesRemoved = true;
    for (const knowledgebase of [...this.ownedKnowledgebases].reverse()) {
      if (!await unload(knowledgebase)) {
        knowledgebasesRemoved = false;
        continue;
      }
      const removed = await remove(
        'knowledgebase',
        knowledgebase.kbId,
        `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}`,
      );
      knowledgebasesRemoved = removed && knowledgebasesRemoved;
    }

    let teamsRemoved = knowledgebasesRemoved;
    if (knowledgebasesRemoved) {
      for (const team of [...this.ownedTeams].reverse()) {
        const removed = await remove(
          'team',
          team.teamId,
          `${BACKEND_URL}/registry/teams/${encodeURIComponent(team.teamId)}`,
        );
        teamsRemoved = removed && teamsRemoved;
      }
    } else if (this.ownedTeams.length > 0 || this.ownedAccounts.length > 0) {
      failures.push('dependent team and account cleanup skipped after knowledgebase cleanup failure');
    }

    if (teamsRemoved) {
      for (const account of [...this.ownedAccounts].reverse()) {
        await remove(
          'account',
          account.userId,
          `${BACKEND_URL}/admin/users/${encodeURIComponent(account.userId)}`,
        );
      }
    } else if (knowledgebasesRemoved && this.ownedAccounts.length > 0) {
      failures.push('dependent account cleanup skipped after team cleanup failure');
    }

    if (failures.length > 0) {
      throw new Error(`Workspace cleanup failed:\n${failures.map((failure) => `- ${failure}`).join('\n')}`);
    }
  }

  async ensureMembership(account: TestAccount, team: TestTeam): Promise<void> {
    const key = `${account.userId}:${team.teamId}`;
    if (this.memberships.has(key)) return;

    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('POST',
      `${BACKEND_URL}/registry/teams/${encodeURIComponent(team.teamId)}/members`,
      {
        headers: this.authHeaders(admin.token),
        data: { user_id: account.userId, is_owner: false },
      },
    );
    if (response.status() !== 201 && response.status() !== 409) {
      throw new Error(
        `Could not add ${account.email} to ${team.name}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }
    this.memberships.add(key);
  }

  async ensureAssignment(
    knowledgebase: TestKnowledgebase,
    team: TestTeam,
  ): Promise<void> {
    const key = `${knowledgebase.kbId}:${team.teamId}`;
    if (this.assignments.has(key)) return;

    const admin = await this.getAdminAccount();
    const response = await this.sendRequest('POST',
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(knowledgebase.kbId)}/teams`,
      {
        headers: this.authHeaders(admin.token),
        data: { team_id: team.teamId },
      },
    );
    if (response.status() !== 201 && response.status() !== 409) {
      throw new Error(
        `Could not assign ${team.name} to ${knowledgebase.name}: ${response.status()} ${redactCredentials(await response.text())}`,
      );
    }
    this.assignments.add(key);
  }

  private async sendRequest(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    options: Parameters<APIRequestContext['fetch']>[1] = {},
  ): Promise<APIResponse> {
    try {
      // Provisioning can pause at the server's idle keep-alive deadline while
      // a browser hydrates. Close each fixture connection instead of replaying
      // a non-idempotent POST after an ambiguous socket reset.
      return await this.request.fetch(url, {
        ...options,
        method,
        headers: { ...options.headers, Connection: 'close' },
      });
    } catch (error) {
      const errorName = error instanceof Error ? error.constructor.name : typeof error;
      const message = error instanceof Error ? error.message : String(error);
      // Playwright request errors include headers. Never retain the raw cause.
      throw new Error(redactCredentials(
        `Fixture ${method} ${redactDiagnosticUrl(url)} request failed; last login health=${JSON.stringify(this.loginHealthSnapshot)}; error=${errorName}: ${message}`,
      ));
    }
  }

  private async login(email: string, password: string): Promise<LoginResponse> {
    await this.ensureLoginHealth();
    try {
      const response = await this.sendRequest('POST', `${BACKEND_URL}/auth/login`, {
        data: { email, password },
      });
      if (response.status() !== 200) {
        throw new Error(`Login returned HTTP ${response.status()}: ${redactCredentials(await response.text())}`);
      }
      return (await response.json()) as LoginResponse;
    } catch (error) {
      const errorName = error instanceof Error ? error.constructor.name : typeof error;
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        redactCredentials(`Login request failed after healthy backend checks; health=${JSON.stringify(this.loginHealthSnapshot)}; error=${errorName}: ${message}`),
      );
    }
  }

  private async ensureLoginHealth(): Promise<void> {
    if (!this.loginHealthCheck) {
      this.loginHealthCheck = (async () => {
        const snapshot: Record<string, string> = {};
        for (const path of ['/health', '/health/typedb']) {
          snapshot[path] = await probeHealth(`${BACKEND_URL}${path}`);
        }

        this.loginHealthSnapshot = snapshot;
        const unhealthy = Object.entries(snapshot).filter(([, result]) => result !== 'HTTP 200');
        if (unhealthy.length > 0) {
          throw new Error(`Backend is not ready for login: ${JSON.stringify(snapshot)}`);
        }
      })();
    }
    await this.loginHealthCheck;
  }

  private authHeaders(token: string): Record<string, string> {
    return { Authorization: `Bearer ${token}` };
  }
}
