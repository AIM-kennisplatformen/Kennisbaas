import { expect } from '@playwright/test';
import { Given, Then, UserSession } from '../fixtures/test';

function getFirstSession(userSessions: Map<string, UserSession>): UserSession {
  const session = Array.from(userSessions.values())[0];
  if (!session) {
    throw new Error('No active user session found');
  }

  return session;
}

Given(
  '{string} is viewing a newly seeded music knowledgebase',
  async ({ createUserSession }, userName: string) => {
    await createUserSession(userName, 'fresh-layout');
  },
);

Then('the clean-up layout button should be visible', async ({ page, userSessions }) => {
  const assertionPage = userSessions.size > 0 ? getFirstSession(userSessions).page : page;
  await expect(assertionPage.getByTestId('cleanup-layout-button')).toBeVisible();
});

Then('the clean-up layout button should contain text {string}', async ({ page, userSessions }, label: string) => {
  const assertionPage = userSessions.size > 0 ? getFirstSession(userSessions).page : page;
  await expect(assertionPage.getByTestId('cleanup-layout-button')).toContainText(label);
});

Then('the graph layout should eventually stabilize for {string}', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }

  await expect.poll(
    async () => await session.page.evaluate(() => (
      Boolean(window.__layoutMetrics?.autoFcoseCompletedAt)
      && window.__layoutMetrics?.isAnimating === false
    )),
    {
      timeout: 20000,
      intervals: [250, 500, 1000, 2000],
    },
  ).toBe(true);
});
