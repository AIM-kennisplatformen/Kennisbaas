import { expect, type Page } from '@playwright/test';
import { Given, When, Then, test, type UserSession } from '../fixtures/test';
import { SEED_TOTAL_ENTITY_COUNT } from '../support/seed-data';
import { waitForYjsEntities } from '../support/yjs-helpers';

/**
 * Steps for search and filter on the map (design: plans/search-and-filter-design.md).
 *
 * The filter is the `filter` parameter of the address. These steps drive the search box and the filter row
 * and read the address, the concepts the canvas draws and the shared document. A user's `reloads the page`
 * step lives in layout-controls.steps.ts.
 */

const POLL = { timeout: 15_000 } as const;
/** The Demand map lays out a few hundred seeded concepts before a filter is applied. */
const DEMAND_LAYOUT_ALLOWANCE_MS = 60_000;
/** The music knowledgebase every ordinary scenario of this feature shares between its users. */
const MUSIC_KB_KEY = 'search-filter-music';
const DEMAND_KB_KEY = 'search-filter-demand';
/** The Demand schema marks this field as the graph subset. */
const DEMAND_SUBSET_FIELD = 'domain';

type DataTable = { raw(): string[][] };

type SearchFilterState = {
  address?: string;
  notedTitles: Map<string, string[]>;
};

const states = new WeakMap<object, SearchFilterState>();

function getState(scenarioKey: object): SearchFilterState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = { notedTitles: new Map() };
    states.set(scenarioKey, state);
  }
  return state;
}

function getSession(userSessions: Map<string, UserSession>, alias: string): UserSession {
  const session = userSessions.get(alias);
  if (!session) throw new Error(`No browser session exists for ${alias}`);
  return session;
}

/**
 * Every concept in the shared document, split by the team subset rule: a concept is in the subset when its
 * subset field is empty or holds one of the team's values.
 */
async function readTeamSubset(page: Page, subsetValue: string) {
  return await page.evaluate(({ field, value }) => {
    // The app exposes its collaboration document for tests; no shared declaration types it.
    const ydoc = (window as unknown as { ydoc?: { getMap(name: string): { values(): Iterable<unknown> } } }).ydoc;
    const records = Array.from(ydoc?.getMap('entities').values() ?? [])
      .map((record) => window.graphRecords.readGraphRecord(record) as Record<string, unknown> | null)
      .filter((record): record is Record<string, unknown> => record !== null);
    const inSubset = (record: Record<string, unknown>): boolean => {
      const raw = record[field];
      const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
      return values.length === 0 || values.includes(value);
    };
    return {
      total: records.length,
      inSubset: records.filter(inSubset).map((record) => String(record.label)).sort(),
      outside: records.filter((record) => !inSubset(record)).map((record) => String(record.label)).sort(),
    };
  }, { field: DEMAND_SUBSET_FIELD, value: subsetValue });
}

async function waitForSettledMap(session: UserSession, timeoutMs: number): Promise<void> {
  await waitForYjsEntities(session.page, 1, 15_000);
  await session.graphPage.waitForAutoLayoutSettled(timeoutMs);
}

Given('{string} is viewing the settled music map', async ({ createUserSession }, alias: string) => {
  const session = await createUserSession(alias, { kbKey: MUSIC_KB_KEY });
  await waitForSettledMap(session, 15_000);
  await expect(session.graphPage.getNodes()).toHaveCount(SEED_TOTAL_ENTITY_COUNT, POLL);
});

Given(
  '{string} is viewing the Demand map with a team assigned only the subset {string}',
  async ({ createUserSession, workspaceFactory }, alias: string, subsetValue: string) => {
    test.setTimeout(test.info().timeout + DEMAND_LAYOUT_ALLOWANCE_MS);
    const teamKey = `${DEMAND_KB_KEY}-team`;
    // The team's subsets are read when the map opens, so they are set before the browser enters.
    const entry = await workspaceFactory.enterAsUser(alias, DEMAND_KB_KEY, teamKey, 'demand');
    await workspaceFactory.replaceSubsetValues(entry.knowledgebase, [subsetValue, 'Responsible Data']);
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [subsetValue]);
    const session = await createUserSession(alias, {
      kbKey: DEMAND_KB_KEY,
      teamKey,
      schemaName: 'demand',
    });
    await waitForSettledMap(session, DEMAND_LAYOUT_ALLOWANCE_MS);
  },
);

When('{string} opens the concept {string}', async ({ userSessions }, alias: string, title: string) => {
  const { graphPage, page } = getSession(userSessions, alias);
  const conceptId = await graphPage.resolveNodeUuidByTitle(title);
  await graphPage.clickNodeByLabel(title);
  await expect(graphPage.detailPanel).toBeVisible();
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(conceptId);
  await expect.poll(() => new URL(page.url()).pathname, POLL).toContain(`/node/${conceptId}`);
  await graphPage.waitForViewportStable();
});

When(
  '{string} shows only {string} from the search box',
  async ({ userSessions }, alias: string, query: string) => {
    await getSession(userSessions, alias).graphPage.showOnly(query);
  },
);

When('{string} types {string} in the search box', async ({ userSessions }, alias: string, text: string) => {
  const { graphPage } = getSession(userSessions, alias);
  await graphPage.openSearchPanel();
  await graphPage.searchInput.fill(text);
});

When('{string} goes back in the browser history', async ({ userSessions }, alias: string) => {
  const { page } = getSession(userSessions, alias);
  const before = page.url();
  await page.goBack({ waitUntil: 'commit' });
  await expect.poll(() => page.url(), POLL).not.toBe(before);
});

When('{string} copies the address of the map', async ({ userSessions, scenarioKey }, alias: string) => {
  getState(scenarioKey).address = getSession(userSessions, alias).page.url();
});

When('{string} opens the copied address', async ({ userSessions, scenarioKey }, alias: string) => {
  const address = getState(scenarioKey).address;
  if (!address) throw new Error('No address has been copied');
  const session = getSession(userSessions, alias);
  await session.page.goto(address);
  await session.graphPage.waitForGraphLoaded();
  await session.graphPage.waitForAutoLayoutSettled();
});

When('{string} notes the concepts on the map', async ({ userSessions, scenarioKey }, alias: string) => {
  const titles = await getSession(userSessions, alias).graphPage.getRenderedConceptTitles();
  expect(titles.length).toBeGreaterThan(0);
  getState(scenarioKey).notedTitles.set(alias, titles);
});

Then(
  '{string} has the filter {string} in the address',
  async ({ userSessions }, alias: string, filter: string) => {
    const { graphPage } = getSession(userSessions, alias);
    await expect.poll(() => graphPage.getFilterParam(), POLL).toBe(filter);
  },
);

Then('{string} has no filter in the address', async ({ userSessions }, alias: string) => {
  const { graphPage } = getSession(userSessions, alias);
  await expect.poll(() => graphPage.getFilterParam(), POLL).toBeNull();
});

Then('{string} sees only these concepts', async ({ userSessions }, alias: string, table: DataTable) => {
  const { graphPage } = getSession(userSessions, alias);
  await expect.poll(() => graphPage.getRenderedConceptTitles(), { timeout: 30_000 })
    .toEqual(table.raw().flat().sort());
});

Then('{string} sees every concept of the map', async ({ userSessions }, alias: string) => {
  const { graphPage } = getSession(userSessions, alias);
  await expect(graphPage.getNodes()).toHaveCount(SEED_TOTAL_ENTITY_COUNT, POLL);
  await graphPage.openSearchPanel();
  await expect(graphPage.filterRow).toHaveCount(0);
});

Then('{string} sees the filter chips', async ({ userSessions }, alias: string, table: DataTable) => {
  const { graphPage } = getSession(userSessions, alias);
  await graphPage.openSearchPanel();
  await expect.poll(
    async () => (await graphPage.filterChips.allTextContents()).map((text) => text.trim()),
    POLL,
  ).toEqual(table.raw().flat());
});

Then('{string} has the concept {string} open', async ({ userSessions }, alias: string, title: string) => {
  const { graphPage, page } = getSession(userSessions, alias);
  const conceptId = await graphPage.resolveNodeUuidByTitle(title);
  await expect.poll(() => graphPage.getCcnNodeId(), POLL).toBe(conceptId);
  await expect.poll(() => new URL(page.url()).pathname, POLL)
    .toBe(`/kb/${encodeURIComponent(graphPage.kbSlug)}/node/${encodeURIComponent(conceptId)}`);
});

Then('{string} sees no filter row', async ({ userSessions }, alias: string) => {
  const { graphPage } = getSession(userSessions, alias);
  await graphPage.openSearchPanel();
  await expect(graphPage.filterRow).toHaveCount(0);
});

Then(
  'the map of {string} stays as noted for {int} seconds',
  async ({ userSessions, scenarioKey }, alias: string, seconds: number) => {
    const noted = getState(scenarioKey).notedTitles.get(alias);
    if (!noted) throw new Error(`${alias} has not noted the concepts on the map`);
    const { graphPage, page } = getSession(userSessions, alias);
    const deadline = Date.now() + seconds * 1000;
    do {
      expect(await graphPage.getRenderedConceptTitles()).toEqual(noted);
      await page.waitForTimeout(250);
    } while (Date.now() < deadline);
  },
);

Then(
  'the filter row of {string} counts {int} shown out of the team subset {string}',
  async ({ userSessions }, alias: string, shown: number, subsetValue: string) => {
    const { graphPage, page } = getSession(userSessions, alias);
    const subset = await readTeamSubset(page, subsetValue);
    await graphPage.openSearchPanel();
    await expect(graphPage.filterCount).toHaveText(new RegExp(`^${shown} of ${subset.inSubset.length} shown`), { timeout: 30_000 });
  },
);

Then(
  'the knowledgebase of {string} holds {string} outside the team subset {string}',
  async ({ userSessions }, alias: string, title: string, subsetValue: string) => {
    const { page } = getSession(userSessions, alias);
    const subset = await readTeamSubset(page, subsetValue);
    expect(subset.outside, `"${title}" must exist in the document and lie outside the subset`).toContain(title);
    expect(subset.inSubset.length).toBeLessThan(subset.total);
  },
);

Then(
  'the search box of {string} offers the concept {string}',
  async ({ userSessions }, alias: string, title: string) => {
    await expect(getSession(userSessions, alias).graphPage.getConceptSuggestion(title)).toHaveCount(1, POLL);
  },
);

Then(
  'the search box of {string} does not offer the concept {string}',
  async ({ userSessions }, alias: string, title: string) => {
    await expect(getSession(userSessions, alias).graphPage.getConceptSuggestion(title)).toHaveCount(0);
  },
);
