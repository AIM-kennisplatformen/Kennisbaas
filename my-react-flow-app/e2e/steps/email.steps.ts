import { expect, request as playwrightRequest } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { BACKEND_URL } from './user-authentication.steps';
import {
  MAILPIT_URL,
  clearMailbox,
  extractTokenForPathFromBody,
  waitForEmailTo,
} from '../support/mailpit-helpers';

/**
 * Step definitions for the outbound email module (issue #82 follow-up):
 * password-reset and account-invite emails, asserted via MailPit's REST API.
 *
 * These exercise the REAL backend → SMTP → MailPit path (EMAIL_BACKEND=smtp in
 * docker-compose.override.yml), so they verify the message is actually sent and
 * carries a working token link.
 */

const NORMAL_DELIVERY_OBSERVATION_MS = 15_000;
const MAILPIT_POLL_MS = 500;

interface PublicResetResponse {
  status: number;
  body: unknown;
}

interface EmailScenarioState {
  capturedToken?: string;
  latestResetResponse?: PublicResetResponse;
  knownResetResponse?: PublicResetResponse;
}

const stateByScenario = new WeakMap<object, EmailScenarioState>();

function scenarioState(scenarioKey: object): EmailScenarioState {
  let state = stateByScenario.get(scenarioKey);
  if (!state) {
    state = {};
    stateByScenario.set(scenarioKey, state);
  }
  return state;
}

function publicResetBody(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const { reset_token: _guardedToken, ...publicBody } = body as Record<string, unknown>;
  return publicBody;
}

function delay(milliseconds: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, milliseconds);
  return promise;
}

async function expectNoEmailThroughout(recipient: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const request = await playwrightRequest.newContext();
  try {
    while (Date.now() < deadline) {
      const response = await request.get(`${MAILPIT_URL}/api/v1/messages?limit=50`);
      if (!response.ok()) {
        throw new Error(`MailPit message listing failed with status ${response.status()}.`);
      }
      const data = (await response.json()) as {
        messages?: Array<{ To?: Array<{ Address?: string }> }>;
      };
      const found = (data.messages ?? []).some((message) =>
        message.To?.some(({ Address }) => Address?.toLowerCase() === recipient.toLowerCase()),
      );
      expect(found, `MailPit delivered an unexpected message to ${recipient}.`).toBe(false);
      await delay(MAILPIT_POLL_MS);
    }
  } finally {
    await request.dispose();
  }
}

// ── Givens ──────────────────────────────────────────────────────

Given('the mailbox is empty', async ({ scenarioKey }) => {
  stateByScenario.set(scenarioKey, {});
  await clearMailbox();
});

// ── Whens ───────────────────────────────────────────────────────

When(
  'a password reset is requested for {string}',
  async ({ scenarioKey }, email: string) => {
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/request-password-reset`, {
        data: { email },
      });
      const text = await response.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // Public responses may be plain text; compare that text verbatim.
      }
      scenarioState(scenarioKey).latestResetResponse = {
        status: response.status(),
        body: publicResetBody(body),
      };
      expect(response.status(), `password-reset request for ${email}`).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When(
  'an admin invites a user {string} with name {string}',
  async ({ workspaceFactory }, email: string, name: string) => {
    const admin = await workspaceFactory.getAdminAccount();
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.post(`${BACKEND_URL}/admin/users`, {
        headers: { Authorization: `Bearer ${admin.token}` },
        data: { email, name, invite: true },
      });
      expect([200, 201]).toContain(response.status());
    } finally {
      await request.dispose();
    }
  },
);

When(
  'the {string} link from the email to {string} is captured',
  async ({ scenarioKey }, kind: string, email: string) => {
    const linkPathContains = kind === 'invite' ? '/accept-invite' : '/reset-password';
    const message = await waitForEmailTo(email, { linkPathContains });
    const token = extractTokenForPathFromBody(message.Text, linkPathContains)
      || extractTokenForPathFromBody(message.HTML, linkPathContains);
    expect(token, 'email body should contain a token link').toBeTruthy();
    scenarioState(scenarioKey).capturedToken = token ?? undefined;
  },
);

When(
  'the captured invite is accepted with password {string}',
  async ({ scenarioKey }, password: string) => {
    const token = scenarioState(scenarioKey).capturedToken;
    if (!token) throw new Error('No invite token was captured from an email.');
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/accept-invite`, {
        data: { invite_token: token, new_password: password },
      });
      expect(response.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When(
  'the backend reset endpoint redeems the captured token with password {string}',
  async ({ scenarioKey }, password: string) => {
    const token = scenarioState(scenarioKey).capturedToken;
    if (!token) throw new Error('No password-reset token was captured from an email.');
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.post(`${BACKEND_URL}/auth/reset-password`, {
        data: { reset_token: token, new_password: password },
      });
      expect(response.status()).toBe(200);
    } finally {
      await request.dispose();
    }
  },
);

When('the public password-reset response is noted', async ({ scenarioKey }) => {
  const state = scenarioState(scenarioKey);
  if (!state.latestResetResponse) throw new Error('No password-reset response was recorded.');
  state.knownResetResponse = structuredClone(state.latestResetResponse);
});

// ── Thens ───────────────────────────────────────────────────────

Then(
  'the {string} email is delivered to {string}',
  async ({}, kind: string, email: string) => {
    const linkPathContains = kind === 'invite' ? '/accept-invite' : '/reset-password';
    const message = await waitForEmailTo(email, { linkPathContains });
    const link = extractTokenForPathFromBody(message.Text, linkPathContains)
      || extractTokenForPathFromBody(message.HTML, linkPathContains);
    expect(link, 'email should carry a token link').toBeTruthy();
  },
);

Then(
  'the unknown-email public response should match the known-email response',
  async ({ scenarioKey }) => {
    const state = scenarioState(scenarioKey);
    if (!state.knownResetResponse || !state.latestResetResponse) {
      throw new Error('Both known-email and unknown-email reset responses must be recorded.');
    }
    expect(state.latestResetResponse).toEqual(state.knownResetResponse);
  },
);

Then(
  'no email should arrive for {string} throughout the normal delivery observation window',
  async ({}, email: string) => {
    await expectNoEmailThroughout(email, NORMAL_DELIVERY_OBSERVATION_MS);
  },
);
