import { expect, request as playwrightRequest } from '@playwright/test';

/**
 * MailPit helpers for E2E (issue #82 email module).
 *
 * MailPit is the local SMTP sink (see docker-compose.override.yml). It exposes
 * a REST API on :8025 that lets tests assert outbound mail without a real
 * mailbox. The backend's `EMAIL_BACKEND=smtp` routes here in dev/E2E.
 */

export const MAILPIT_URL = process.env.MAILPIT_URL || 'http://localhost:8025';

type MailpitMessageSummary = {
  ID: string;
  To: Array<{ Address: string }>;
  Subject: string;
};

type MailpitMessage = {
  ID: string;
  Subject: string;
  Text: string;
  HTML: string;
};

/** Delete all messages so each scenario starts from an empty inbox. */
export async function clearMailbox(): Promise<void> {
  const request = await playwrightRequest.newContext();
  try {
    await request.delete(`${MAILPIT_URL}/api/v1/messages`);
  } finally {
    await request.dispose();
  }
}

/**
 * Poll MailPit until a message addressed to `recipient` (optionally matching a
 * subject substring) arrives, then return its full content. Fails the test if
 * none arrives within the timeout.
 */
export async function waitForEmailTo(
  recipient: string,
  options: { subjectContains?: string; linkPathContains?: string; timeoutMs?: number } = {},
): Promise<MailpitMessage> {
  const { subjectContains, linkPathContains, timeoutMs = 15000 } = options;
  const deadline = Date.now() + timeoutMs;
  const request = await playwrightRequest.newContext();
  try {
    let lastSummaries: MailpitMessageSummary[] = [];
    while (Date.now() < deadline) {
      const listResponse = await request.get(`${MAILPIT_URL}/api/v1/messages?limit=50`);
      if (listResponse.ok()) {
        const data = (await listResponse.json()) as { messages: MailpitMessageSummary[] };
        lastSummaries = data.messages || [];
        // Filter to this recipient (+ optional subject substring) on the cheap
        // summary list first.
        const candidates = lastSummaries.filter(
          (m) =>
            m.To?.some((t) => t.Address.toLowerCase() === recipient.toLowerCase()) &&
            (!subjectContains || m.Subject.includes(subjectContains)),
        );
        for (const candidate of candidates) {
          const detail = await request.get(`${MAILPIT_URL}/api/v1/message/${candidate.ID}`);
          expect(detail.ok()).toBeTruthy();
          const message = (await detail.json()) as MailpitMessage;
          // Distinguish email kinds by the STABLE link path (e.g. /accept-invite
          // vs /reset-password) rather than subject copy, so wording changes
          // never break the tests.
          if (
            !linkPathContains ||
            (message.Text || '').includes(linkPathContains) ||
            (message.HTML || '').includes(linkPathContains)
          ) {
            return message;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(
      `No email to ${recipient}` +
        (subjectContains ? ` with subject containing "${subjectContains}"` : '') +
        (linkPathContains ? ` containing link path "${linkPathContains}"` : '') +
        ` arrived within ${timeoutMs}ms. Seen: ${JSON.stringify(lastSummaries.map((m) => m.Subject))}`,
    );
  } finally {
    await request.dispose();
  }
}

/** Extract the first `token=...` query value from a message body. */
export function extractTokenFromBody(body: string): string | null {
  const match = body.match(/[?&]token=([^\s"'&<>]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

/** Extract the `token=...` query value for a specific link path. */
export function extractTokenForPathFromBody(body: string, path: string): string | null {
  const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = body.match(new RegExp(`${escapedPath}\\?token=([^\\s"'&<>]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}
