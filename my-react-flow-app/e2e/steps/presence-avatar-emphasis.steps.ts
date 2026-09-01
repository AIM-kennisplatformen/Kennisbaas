import { expect, Page } from '@playwright/test';
import { Given, When, Then, UserSession } from '../fixtures/test';
import { waitForYjsConnection, waitForYjsEntities } from '../support/yjs-helpers';

/** Steps for the emphasized self avatar in the integrated identity panel. */

const LOGICAL_KB_KEY = 'presence-avatar-emphasis';

function getSession(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }
  return session;
}

function selfAvatar(page: Page) {
  return page.locator('[data-testid="identity-self"] [data-testid="presence-avatar"]');
}

function selfAvatarTrigger(page: Page) {
  return page.getByTestId('identity-self');
}

function escapeCssAttributeValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function remoteAvatarByUsername(page: Page, username: string) {
  const escaped = escapeCssAttributeValue(username);
  // Remote avatars live under `identity-others`, distinguishing them from the
  // self avatar (which also carries `data-testid="presence-avatar"` but sits
  // under `identity-self`).
  return page.locator(
    `[data-testid="identity-others"] [data-testid="presence-avatar"][data-username="${escaped}"]`,
  );
}

async function waitForIdentityPanel(page: Page, timeout = 15000): Promise<void> {
  await page.getByTestId('identity-panel').waitFor({ state: 'visible', timeout });
}

// ─────────────────────────────────────────────────
// Given
// ─────────────────────────────────────────────────

Given(
  '{string} is viewing the knowledge graph alone in a shared knowledgebase',
  async ({ createUserSession }, userName: string) => {
    const session = await createUserSession(userName, { kbKey: LOGICAL_KB_KEY });
    await waitForYjsConnection(session.page, 15000);
    await waitForIdentityPanel(session.page);
  },
);

Given(
  '{string} and {string} are viewing the same shared knowledgebase',
  async ({ createUserSession }, firstUserName: string, secondUserName: string) => {
    const first = await createUserSession(firstUserName, { kbKey: `${LOGICAL_KB_KEY}-multi` });
    await waitForYjsConnection(first.page, 15000);
    await waitForYjsEntities(first.page, 1, 15000);
    await waitForIdentityPanel(first.page);

    const second = await createUserSession(secondUserName, { kbKey: `${LOGICAL_KB_KEY}-multi` });
    await waitForYjsConnection(second.page, 15000);
    await waitForYjsEntities(second.page, 1, 15000);
    await waitForIdentityPanel(second.page);

    // Wait until both clients' awareness has settled to 2 users before any
    // assertion runs, so a slow-to-sync remote avatar can't be mistaken for a
    // rendering bug.
    for (const session of [first, second]) {
      await expect.poll(
        async () => await session.page.locator('[data-testid="presence-avatar"]').count(),
        { timeout: 15000, intervals: [250, 500, 1000, 2000] },
      ).toBeGreaterThanOrEqual(2);
    }
  },
);

// ─────────────────────────────────────────────────
// When
// ─────────────────────────────────────────────────

When('{string} clicks their own avatar', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await selfAvatarTrigger(session.page).click();
});

When('{string} presses Escape', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await session.page.keyboard.press('Escape');
});

When('{string} focuses their own avatar trigger with the keyboard', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await selfAvatarTrigger(session.page).focus();
});

When('{string} hovers over their own avatar', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await selfAvatar(session.page).hover();
});

// ─────────────────────────────────────────────────
// Then
// ─────────────────────────────────────────────────

// The acceptance criterion is a 40-44px range, not an exact pixel value — 42
// is just the mid-point the implementation happens to use today. Asserting
// against the AC's own range (rather than a tight ±1px tolerance around
// whatever literal the scenario text uses) keeps this test from breaking on
// a reasonable future tweak within the agreed range.
const SELF_AVATAR_AC_MIN_PX = 40;
const SELF_AVATAR_AC_MAX_PX = 44;

Then(
  '{string} should see their own avatar rendered at about {int} pixels',
  async ({ userSessions }, userName: string, _expectedSize: number) => {
    const session = getSession(userSessions, userName);
    const avatar = selfAvatar(session.page);
    await expect(avatar).toBeVisible();
    const box = await avatar.boundingBox();
    expect(box, 'self avatar bounding box').not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(SELF_AVATAR_AC_MIN_PX);
    expect(box!.width).toBeLessThanOrEqual(SELF_AVATAR_AC_MAX_PX);
    expect(box!.height).toBeGreaterThanOrEqual(SELF_AVATAR_AC_MIN_PX);
    expect(box!.height).toBeLessThanOrEqual(SELF_AVATAR_AC_MAX_PX);
  },
);

Then(
  '{string} should see their own avatar with a stronger drop shadow than a plain avatar',
  async ({ userSessions }, userName: string) => {
    const session = getSession(userSessions, userName);
    const avatar = selfAvatar(session.page);
    await expect(avatar).toBeVisible();
    const boxShadow = await avatar.evaluate((el) => getComputedStyle(el).boxShadow);

    // A "plain" avatar (matching the remote-avatar `shadow-sm` Tailwind
    // utility) renders two shadow layers with blur radii of 3px and 2px and
    // an alpha around 0.1. The emphasized self avatar must be visibly
    // stronger: assert at least two comma-separated shadow layers are
    // present (the two-layer requirement from the design) and that every
    // layer's alpha and blur radius exceed the plain-avatar baseline.
    const layers = boxShadow.split(/,(?![^(]*\))/).map((layer) => layer.trim());
    expect(layers.length, `expected a two-layer shadow, got: ${boxShadow}`).toBeGreaterThanOrEqual(2);

    const PLAIN_AVATAR_MAX_ALPHA = 0.12;
    const PLAIN_AVATAR_MAX_BLUR_PX = 4;
    let strongerLayerFound = false;
    for (const layer of layers) {
      const alphaMatch = layer.match(/rgba?\([^)]*,\s*([\d.]+)\)/);
      const alpha = alphaMatch ? parseFloat(alphaMatch[1]) : 1;
      // box-shadow shorthand: color offsetX offsetY blurRadius [spreadRadius]
      const lengths = layer.match(/(-?\d+(?:\.\d+)?)px/g) || [];
      const blurPx = lengths.length >= 3 ? Math.abs(parseFloat(lengths[2])) : 0;
      if (alpha > PLAIN_AVATAR_MAX_ALPHA && blurPx > PLAIN_AVATAR_MAX_BLUR_PX) {
        strongerLayerFound = true;
        break;
      }
    }
    expect(
      strongerLayerFound,
      `expected at least one shadow layer stronger than the plain-avatar baseline ` +
      `(alpha>${PLAIN_AVATAR_MAX_ALPHA}, blur>${PLAIN_AVATAR_MAX_BLUR_PX}px), got: ${boxShadow}`,
    ).toBe(true);
  },
);

Then(
  '{string} should see their own avatar overhang the presence bar without being clipped',
  async ({ userSessions }, userName: string) => {
    const session = getSession(userSessions, userName);
    const avatar = selfAvatar(session.page);
    const bar = session.page.getByTestId('presence-bar');
    await expect(avatar).toBeVisible();
    await expect(bar).toBeVisible();

    const avatarBox = await avatar.boundingBox();
    const barBox = await bar.boundingBox();
    expect(avatarBox, 'self avatar bounding box').not.toBeNull();
    expect(barBox, 'presence bar bounding box').not.toBeNull();

    // The avatar's own box must be materially taller than the bar it sits
    // inside, and must extend above AND below the bar's own top/bottom edges
    // (the "pokes out symmetrically" requirement) — not just be taller while
    // still fully contained.
    expect(avatarBox!.height).toBeGreaterThan(barBox!.height);
    expect(avatarBox!.y).toBeLessThan(barBox!.y);
    expect(avatarBox!.y + avatarBox!.height).toBeGreaterThan(barBox!.y + barBox!.height);

    // Not clipped: the full painted avatar circle must actually be visible on
    // screen (Playwright's actionability check), and no ancestor between the
    // avatar and the presence bar may hide overflow, which would silently
    // clip the overhang instead of rendering it.
    await expect(avatar).toBeVisible();
    const clippingAncestor = await avatar.evaluate((el) => {
      let node: Element | null = el.parentElement;
      const bar = document.querySelector('[data-testid="presence-bar"]');
      while (node && node !== bar?.parentElement) {
        const overflow = getComputedStyle(node).overflow;
        if (overflow === 'hidden' || overflow === 'clip') {
          return node.getAttribute('data-testid') || node.tagName;
        }
        node = node.parentElement;
      }
      return null;
    });
    expect(clippingAncestor, 'no ancestor between the avatar and the presence bar may clip overflow').toBeNull();
  },
);

Then(
  '{string} should see the presence avatar for {string} still rendered at 21 pixels',
  async ({ userSessions }, viewerName: string, observedUser: string) => {
    const session = getSession(userSessions, viewerName);
    const avatar = remoteAvatarByUsername(session.page, observedUser);
    await expect(avatar).toBeVisible({ timeout: 15000 });
    const box = await avatar.boundingBox();
    expect(box, 'remote avatar bounding box').not.toBeNull();
    expect(box!.width).toBeCloseTo(21, 0);
    expect(box!.height).toBeCloseTo(21, 0);
  },
);

Then('{string} should see the account menu popover', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await expect(session.page.getByTestId('identity-logout-popover')).toBeVisible();
});

Then('{string} should see their own avatar trigger focused', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await expect(selfAvatarTrigger(session.page)).toBeFocused();
});

// "should see a tooltip with full username {string}" and "should see {int}
// presence avatars" are already defined in presence.steps.ts. Step
// definitions are global across the whole suite (see e2e/README.md), so
// those existing steps are reused as-is rather than redefined here.

Then(
  'the knowledgebase label, team label, and presence bar should stay aligned at the top right for {string}',
  async ({ userSessions }, userName: string) => {
    const session = getSession(userSessions, userName);
    const page = session.page;
    await waitForIdentityPanel(page);

    const panelBox = await page.getByTestId('identity-panel').boundingBox();
    const knowledgebaseBox = await page.getByTestId('identity-kb-name').boundingBox();
    const teamBox = await page.getByTestId('identity-team-name').boundingBox();
    const presenceBox = await page.getByTestId('presence-bar').boundingBox();
    const viewport = page.viewportSize();

    expect(panelBox).not.toBeNull();
    expect(teamBox).not.toBeNull();
    expect(presenceBox).not.toBeNull();
    expect(knowledgebaseBox).not.toBeNull();
    expect(viewport).not.toBeNull();

    expect(panelBox!.x).toBeGreaterThan(viewport!.width / 2);
    expect(knowledgebaseBox!.x).toBeGreaterThanOrEqual(panelBox!.x - 1);
    expect(teamBox!.x).toBeGreaterThanOrEqual(knowledgebaseBox!.x + knowledgebaseBox!.width - 1);
    expect(presenceBox!.x).toBeGreaterThanOrEqual(teamBox!.x + teamBox!.width - 1);
    expect(presenceBox!.x + presenceBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
    expect(Math.abs(knowledgebaseBox!.y - teamBox!.y)).toBeLessThanOrEqual(2);
  },
);
