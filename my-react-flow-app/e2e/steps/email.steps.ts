import { expect, request as playwrightRequest } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  BACKEND_URL,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD,
} from './user-authentication.steps';
import {
  MAILPIT_URL,
  clearMailbox,
  extractTokenFromBody,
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

// Per-scenario captured token, extracted from the most recent email link.
let capturedToken: string | null = null;

async function adminToken(): Promise<string> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/login`, {
      data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
    });
    expect(response.status()).toBe(200);
    const { token } = (await response.json()) as { token: string };
    return token;
  } finally {
    await request.dispose();
  }
}

// ── Givens ──────────────────────────────────────────────────────

Given('the mailbox is empty', async ({}) => {
  capturedToken = null;
  await clearMailbox();
});

// ── Whens ───────────────────────────────────────────────────────

When('a password reset is requested for {string}', async ({}, email: string) => {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/request-password-reset`, {
      data: { email },
    });
    expect(response.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When(
  'an admin invites a user {string} with name {string}',
  async ({}, email: string, name: string) => {
    const token = await adminToken();
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.post(`${BACKEND_URL}/admin/users`, {
        headers: { Authorization: `Bearer ${token}` },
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
  async ({}, kind: string, email: string) => {
    const linkPathContains = kind === 'invite' ? '/accept-invite' : '/reset-password';
    const message = await waitForEmailTo(email, { linkPathContains });
    const token = extractTokenFromBody(message.Text) || extractTokenFromBody(message.HTML);
    expect(token, 'email body should contain a token link').toBeTruthy();
    capturedToken = token;
  },
);

When('the captured invite is accepted with password {string}', async ({}, password: string) => {
  expect(capturedToken).toBeTruthy();
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/accept-invite`, {
      data: { invite_token: capturedToken, new_password: password },
    });
    expect(response.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

When('the captured reset token is used to set password {string}', async ({}, password: string) => {
  expect(capturedToken).toBeTruthy();
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/reset-password`, {
      data: { reset_token: capturedToken, new_password: password },
    });
    expect(response.status()).toBe(200);
  } finally {
    await request.dispose();
  }
});

// ── Thens ───────────────────────────────────────────────────────

Then(
  'the {string} email is delivered to {string}',
  async ({}, kind: string, email: string) => {
    const linkPathContains = kind === 'invite' ? '/accept-invite' : '/reset-password';
    const message = await waitForEmailTo(email, { linkPathContains });
    const link = extractTokenFromBody(message.Text) || extractTokenFromBody(message.HTML);
    expect(link, 'email should carry a token link').toBeTruthy();
  },
);

Then('no email is delivered to {string}', async ({}, email: string) => {
  // Give any (erroneous) send a brief window, then assert nothing arrived.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.get(`${MAILPIT_URL}/api/v1/messages?limit=50`);
    const data = (await response.json()) as {
      messages: Array<{ To: Array<{ Address: string }> }>;
    };
    const found = (data.messages || []).some((m) =>
      m.To?.some((t) => t.Address.toLowerCase() === email.toLowerCase()),
    );
    expect(found).toBe(false);
  } finally {
    await request.dispose();
  }
});
