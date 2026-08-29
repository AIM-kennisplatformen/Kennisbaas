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

Then(
  'every node card should have at least {int} flow units of clearance for {string}',
  async ({ userSessions }, minimumClearance: number, userName: string) => {
    const session = userSessions.get(userName);
    if (!session) {
      throw new Error(`User ${userName} not found`);
    }

    await expect.poll(
      async () => session.page.evaluate(() => {
        const viewport = document.querySelector('.react-flow__viewport');
        const transform = viewport ? getComputedStyle(viewport).transform : '';
        const matrix = transform.match(/matrix\(([^)]+)\)/);
        const zoom = matrix ? Math.abs(Number(matrix[1].split(',')[0])) : 1;
        const rects = Array.from(document.querySelectorAll('.react-flow__node'))
          .map((node) => node.getBoundingClientRect());

        if (!Number.isFinite(zoom) || zoom <= 0 || rects.length < 2) {
          return -1;
        }

        let minimum = Infinity;
        for (let index = 0; index < rects.length; index += 1) {
          for (let otherIndex = index + 1; otherIndex < rects.length; otherIndex += 1) {
            const first = rects[index];
            const second = rects[otherIndex];
            const horizontalGap = Math.max(first.left - second.right, second.left - first.right, 0);
            const verticalGap = Math.max(first.top - second.bottom, second.top - first.bottom, 0);
            minimum = Math.min(minimum, Math.hypot(horizontalGap, verticalGap) / zoom);
          }
        }

        return minimum;
      }),
      {
        timeout: 20_000,
        message: `Node cards did not reach ${minimumClearance} flow units of clearance`,
      },
    ).toBeGreaterThanOrEqual(minimumClearance);
  },
);
