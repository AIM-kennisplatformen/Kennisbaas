import { expect, type Browser, type BrowserContext, type Page, type Response } from '@playwright/test';

import { After, Before, Given, test, Then, When, type UserSession } from '../fixtures/test';
import { GraphPage } from '../fixtures/graph-page';
import {
  editorPath,
  FRONTEND_URL,
  publishedConceptUrl,
  publishedSiteUrl,
  readPublicSlug,
  takeDownPublication,
} from '../support/published-site';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

/**
 * Steps for published-site.feature. A published site lives on the editor's own
 * origin at `${FRONTEND_URL}/<public-slug>`. A reader is a browser page there:
 * either an anonymous context of its own (no auth storage) or a new tab in an
 * editor's signed-in context.
 */

const PUBLISH_TIMEOUT_MS = 90_000;
const READER_TIMEOUT_MS = 20_000;
// A scenario signs in users, publishes through real collaboration, and reads the result.
const SCENARIO_ALLOWANCE_MS = 90_000;

interface Reader {
  page: Page;
  /** Closed with the reader only when the reader created it. */
  ownedContext: BrowserContext | null;
  /** The published homepage, or the start page for a visitor who has not followed a link yet. */
  siteUrl: string;
  /** The `<public-slug>` of the published site; empty while the reader is on the start page. */
  publicSlug: string;
  lastResponse: Response | null;
}

interface PublishedSiteState {
  conceptIds: Map<string, string>;
  reader: Reader | null;
  unpublishedKnowledgebaseName: string | null;
}

const states = new WeakMap<object, PublishedSiteState>();

function stateOf(scenarioKey: object): PublishedSiteState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = { conceptIds: new Map(), reader: null, unpublishedKnowledgebaseName: null };
    states.set(scenarioKey, state);
  }
  return state;
}

function getSession(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  return session;
}

function getReader(state: PublishedSiteState): Reader {
  if (!state.reader) throw new Error('No reader has opened the published site yet.');
  return state.reader;
}

function conceptIdOf(state: PublishedSiteState, label: string): string {
  const id = state.conceptIds.get(label);
  if (!id) throw new Error(`No concept id was noted for "${label}".`);
  return id;
}

/** The knowledgebase's public slug, read from the API (it need not equal the editor slug). */
function publicSlugOf(session: UserSession): Promise<string> {
  return readPublicSlug(session.kbId, session.userToken);
}

/** A fresh browser context without any auth storage: an anonymous reader. */
function newAnonymousContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ baseURL: FRONTEND_URL, storageState: { cookies: [], origins: [] } });
}

async function replaceReader(state: PublishedSiteState, reader: Reader): Promise<void> {
  const previous = state.reader;
  state.reader = reader;
  await previous?.page.close().catch(() => undefined);
  await previous?.ownedContext?.close().catch(() => undefined);
}

async function openReader(
  state: PublishedSiteState,
  page: Page,
  ownedContext: BrowserContext | null,
  publicSlug: string,
): Promise<void> {
  const siteUrl = publishedSiteUrl(publicSlug);
  const reader: Reader = { page, ownedContext, siteUrl, publicSlug, lastResponse: null };
  await replaceReader(state, reader);
  reader.lastResponse = await page.goto(siteUrl);
}

async function expandAllGroups(page: Page): Promise<void> {
  const nav = page.locator('nav[aria-label="Concept types"], nav[aria-label="Subsets"]');
  await expect(nav).toBeVisible({ timeout: READER_TIMEOUT_MS });
  const closed = nav.locator('button[aria-expanded="false"]');
  for (let attempt = 0; attempt < 50 && (await closed.count()) > 0; attempt += 1) {
    await closed.first().click();
  }
  await expect(closed).toHaveCount(0);
}

async function pressPublishAndConfirm(session: UserSession): Promise<void> {
  const { page } = session;
  const publish = page.getByTestId('publish-button');
  await expect(publish).toBeEnabled({ timeout: 30_000 });
  await publish.click();
  const dialog = page.getByRole('dialog', { name: 'Make this knowledge base public?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Publish and make public' }).click();
}

async function expectToldPublished(session: UserSession): Promise<void> {
  const { page } = session;
  await expect(page.getByTestId('publish-message')).toContainText('Published.', { timeout: PUBLISH_TIMEOUT_MS });
  await expect(page.getByTestId('publish-status-trigger')).toContainText('Published');
}

Before({ tags: '@published-site' }, async () => {
  test.setTimeout(test.info().timeout + SCENARIO_ALLOWANCE_MS);
});

After({ tags: '@published-site' }, async ({ scenarioKey }) => {
  const reader = stateOf(scenarioKey).reader;
  if (!reader) return;
  await reader.page.close().catch(() => undefined);
  await reader.ownedContext?.close().catch(() => undefined);
});

// ─────────────────────────────────────────────────
// Editor
// ─────────────────────────────────────────────────

Given('{string} sees the publishing state {string}', async ({ userSessions }, userName: string, label: string) => {
  const { page } = getSession(userSessions, userName);
  await expect(page.getByTestId('publish-status-trigger')).toContainText(label, { timeout: 30_000 });
});

Given(
  '{string} notes the concept id of {string}',
  async ({ userSessions, scenarioKey }, userName: string, label: string) => {
    const { page } = getSession(userSessions, userName);
    await expect.poll(async () => (await getYjsEntityByLabel(page, label))?.concept_uuid ?? null, {
      message: `the editor has a concept titled "${label}"`,
    }).not.toBeNull();
    const entity = await getYjsEntityByLabel(page, label);
    stateOf(scenarioKey).conceptIds.set(label, String(entity?.concept_uuid));
  },
);

When(
  '{string} presses Publish and confirms that the knowledgebase becomes public',
  async ({ userSessions }, userName: string) => {
    await pressPublishAndConfirm(getSession(userSessions, userName));
  },
);

Then('{string} is told that the site is published', async ({ userSessions }, userName: string) => {
  await expectToldPublished(getSession(userSessions, userName));
});

Given('{string} has published the knowledgebase for the first time', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await pressPublishAndConfirm(session);
  await expectToldPublished(session);
});

Given(
  'another knowledgebase exists that was never published',
  async ({ workspaceFactory, scenarioKey }) => {
    const knowledgebase = await workspaceFactory.getOrCreateKnowledgebase('published-site-never-published');
    stateOf(scenarioKey).unpublishedKnowledgebaseName = knowledgebase.name;
  },
);

When(
  'an admin takes down the site of the knowledgebase of {string}',
  async ({ userSessions, workspaceFactory }, userName: string) => {
    const session = getSession(userSessions, userName);
    const admin = await workspaceFactory.getAdminAccount();
    const status = await takeDownPublication(session.kbId, admin.token);
    expect(status.state).toBe('unpublished');
  },
);

// ─────────────────────────────────────────────────
// Reader
// ─────────────────────────────────────────────────

When(
  'an anonymous reader opens the homepage of the site of the knowledgebase of {string}',
  async ({ browser, userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const publicSlug = await publicSlugOf(session);
    const context = await newAnonymousContext(browser);
    await openReader(stateOf(scenarioKey), await context.newPage(), context, publicSlug);
  },
);

When(
  '{string} opens the homepage of the site in a new tab of their signed-in browser',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const publicSlug = await publicSlugOf(session);
    await openReader(stateOf(scenarioKey), await session.context.newPage(), null, publicSlug);
  },
);

// A fresh page of the signed-in context has localStorage but no per-tab session entry,
// like a shared link or a new tab.
When(
  '{string} opens the concept page of {string} in a new tab of their signed-in browser',
  async ({ userSessions, scenarioKey }, userName: string, label: string) => {
    const session = getSession(userSessions, userName);
    const state = stateOf(scenarioKey);
    const publicSlug = await publicSlugOf(session);
    const page = await session.context.newPage();
    const reader: Reader = { page, ownedContext: null, siteUrl: publishedSiteUrl(publicSlug), publicSlug, lastResponse: null };
    await replaceReader(state, reader);
    reader.lastResponse = await page.goto(publishedConceptUrl(publicSlug, conceptIdOf(state, label)));
  },
);

When('the reader presses Open in editor', async ({ scenarioKey }) => {
  const { page } = getReader(stateOf(scenarioKey));
  await page.getByTestId('open-in-editor').click({ timeout: READER_TIMEOUT_MS });
});

When(
  'an anonymous reader opens the legacy public address of the knowledgebase of {string}',
  async ({ browser, userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const publicSlug = await publicSlugOf(session);
    const context = await newAnonymousContext(browser);
    const page = await context.newPage();
    await replaceReader(stateOf(scenarioKey), {
      page,
      ownedContext: context,
      siteUrl: publishedSiteUrl(publicSlug),
      publicSlug,
      lastResponse: null,
    });
    await page.goto(`/public/${encodeURIComponent(session.kbSlug)}`);
  },
);

When('a visitor who is not signed in opens the start page', async ({ browser, scenarioKey }) => {
  const context = await newAnonymousContext(browser);
  const page = await context.newPage();
  const reader: Reader = { page, ownedContext: context, siteUrl: new URL('/', FRONTEND_URL).href, publicSlug: '', lastResponse: null };
  await replaceReader(stateOf(scenarioKey), reader);
  reader.lastResponse = await page.goto('/');
});

When(
  'the visitor follows the link to the knowledgebase of {string}',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const reader = getReader(stateOf(scenarioKey));
    reader.publicSlug = await publicSlugOf(session);
    reader.siteUrl = publishedSiteUrl(reader.publicSlug);
    await reader.page.getByTestId('directory-list').getByRole('link', { name: session.kbName, exact: true }).click();
  },
);

When('the reader opens the concept page of {string}', async ({ scenarioKey }, label: string) => {
  const state = stateOf(scenarioKey);
  const reader = getReader(state);
  const id = conceptIdOf(state, label);
  reader.lastResponse = await reader.page.goto(publishedConceptUrl(reader.publicSlug, id));
});

When('the reader searches for {string}', async ({ scenarioKey }, query: string) => {
  const { page } = getReader(stateOf(scenarioKey));
  await page.locator('#published-search').fill(query);
});

When('the reader reloads the site', async ({ scenarioKey }) => {
  const reader = getReader(stateOf(scenarioKey));
  reader.lastResponse = await reader.page.reload();
});

Then(
  'the reader sees {string} listed as {string}',
  async ({ scenarioKey }, originalTitle: string, title: string) => {
    const state = stateOf(scenarioKey);
    const reader = getReader(state);
    const id = conceptIdOf(state, originalTitle);
    await expect(reader.page.getByTestId('published-reader')).toBeVisible({ timeout: READER_TIMEOUT_MS });
    await expandAllGroups(reader.page);
    const link = reader.page.locator(`nav a[href="/${reader.publicSlug}/concepts/${id}"]`).first();
    await expect(link).toContainText(title);
  },
);

Then('the reader does not see the title {string}', async ({ scenarioKey }, title: string) => {
  const { page } = getReader(stateOf(scenarioKey));
  await expect(page.locator('body')).not.toContainText(title);
});

Then('the reader sees the concept titled {string}', async ({ scenarioKey }, title: string) => {
  const { page } = getReader(stateOf(scenarioKey));
  await expect(page.getByTestId('concept-panel')).toHaveAttribute('data-status', 'ready', { timeout: READER_TIMEOUT_MS });
  await expect(page.getByTestId('concept-title')).toHaveText(title);
});

Then('the reader sees the article text {string}', async ({ scenarioKey }, text: string) => {
  const reader = getReader(stateOf(scenarioKey));
  // The server renders the article into the first HTML response, without scripts.
  expect(await reader.lastResponse?.text()).toContain(text);
  await expect(reader.page.getByTestId('concept-article')).toContainText(text, { timeout: READER_TIMEOUT_MS });
});

Then('the reader gets a 404 for the concept page of {string}', async ({ scenarioKey }, label: string) => {
  const state = stateOf(scenarioKey);
  const reader = getReader(state);
  const id = conceptIdOf(state, label);
  const response = await reader.page.goto(publishedConceptUrl(reader.publicSlug, id));
  expect(response?.status()).toBe(404);
  await expect(reader.page.locator('body')).not.toContainText(label);
});

Then(
  'the reader sees the Under construction page named after the knowledgebase of {string}',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const { page } = getReader(stateOf(scenarioKey));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(session.kbName);
    await expect(page.getByText('Under construction', { exact: true })).toBeVisible();
    await expect(page.getByTestId('published-reader')).toHaveCount(0);
    await expect(page.locator('#published-search')).toHaveCount(0);
  },
);

Then('the page tells search engines not to index it', async ({ scenarioKey }) => {
  const reader = getReader(stateOf(scenarioKey));
  expect(reader.lastResponse?.status()).toBe(200);
  expect(reader.lastResponse?.headers()['x-robots-tag']).toContain('noindex');
  await expect(reader.page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

Then('the reader is told that the site is not available', async ({ scenarioKey }) => {
  const { page } = getReader(stateOf(scenarioKey));
  await expect(page.getByRole('heading', { name: 'This site is not available' })).toBeVisible({ timeout: READER_TIMEOUT_MS });
  await expect(page.getByTestId('published-reader')).toHaveCount(0);
});

Then(
  'the reader is at the public homepage of the knowledgebase of {string}',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const reader = getReader(stateOf(scenarioKey));
    await expect(reader.page).toHaveURL(reader.siteUrl, { timeout: READER_TIMEOUT_MS });
    await expect(reader.page.getByRole('heading', { level: 1 })).toHaveText(session.kbName);
  },
);

Then(
  'the visitor sees the knowledgebase of {string} listed as a link',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const { page } = getReader(stateOf(scenarioKey));
    const list = page.getByTestId('directory-list');
    await expect(list).toBeVisible({ timeout: READER_TIMEOUT_MS });
    const link = list.getByRole('link', { name: session.kbName, exact: true });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', publishedSiteUrl(await publicSlugOf(session)));
  },
);

Then('the visitor does not see the knowledgebase that was never published', async ({ scenarioKey }) => {
  const state = stateOf(scenarioKey);
  const name = state.unpublishedKnowledgebaseName;
  if (!name) throw new Error('No never-published knowledgebase was created.');
  const { page } = getReader(state);
  // Only judge the list once it has loaded.
  await expect(page.getByTestId('directory-list')).toBeVisible({ timeout: READER_TIMEOUT_MS });
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
});

/** The reader asks the API only when the browser holds an account token; wait until it settles. */
async function waitForEditorAccessDecision(page: Page): Promise<void> {
  await expect(page.getByTestId('published-reader')).toBeVisible({ timeout: READER_TIMEOUT_MS });
  await page.waitForLoadState('networkidle');
}

Then(
  'the reader sees an Open in editor link to the knowledgebase of {string}',
  async ({ userSessions, scenarioKey }, userName: string) => {
    const session = getSession(userSessions, userName);
    const { page } = getReader(stateOf(scenarioKey));
    const link = page.getByTestId('open-in-editor');
    await expect(link).toBeVisible({ timeout: READER_TIMEOUT_MS });
    const target = new URL((await link.getAttribute('href')) ?? '', page.url());
    expect(target.origin).toBe(new URL(FRONTEND_URL).origin);
    expect(target.pathname).toBe(editorPath(await publicSlugOf(session)));
  },
);

Then(
  'the reader lands in the editor with {string} focused',
  async ({ scenarioKey }, label: string) => {
    const state = stateOf(scenarioKey);
    const reader = getReader(state);
    const uuid = conceptIdOf(state, label);
    await expect(reader.page).toHaveURL(new URL(editorPath(reader.publicSlug, uuid), FRONTEND_URL).href, {
      timeout: READER_TIMEOUT_MS,
    });
    // The same focus check the back-navigation steps use: the detail panel shows the concept.
    const editor = new GraphPage(reader.page);
    await editor.waitForGraphLoaded();
    await expect.poll(() => editor.getCcnNodeId(), { timeout: 15_000 }).toBe(uuid);
  },
);

Then('the reader sees no Open in editor link', async ({ scenarioKey }) => {
  const { page } = getReader(stateOf(scenarioKey));
  await waitForEditorAccessDecision(page);
  await expect(page.getByTestId('open-in-editor')).toHaveCount(0);
});
