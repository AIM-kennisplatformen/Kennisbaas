import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore } from 'jotai';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';

import { SharedDrawer } from '@/components/SharedDrawer';
import { initializeEntitiesAtom } from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom, schemaReadinessAtom } from '@/store/schemaAtom';
import { clearStoredUserToken, CURRENT_ENTRY_STORAGE_KEY, getStoredUserToken, setCurrentEntry } from '@/utils/authSession';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./changes-reader.feature');
const KB_ID = '08c99e60-4aa7-411a-b362-7e3fdfb71270';
const REPLACEMENT_KB_ID = '716eab1e-1c7d-42c9-8624-44af3be61270';
const TEAM_ID = 'e11cd96d-ff85-4f74-b849-e94667021270';
const BOB = { userId: 'b737b10e-cb07-43ef-9a32-a644f1cb1272', email: 'bob@example.com', name: 'Bob Jansen', isAdmin: false };
const ALICE = { userId: '1f50f919-6ef8-4673-b20e-21b92e311271', email: 'alice@example.com', name: 'Alice Vermeer', isAdmin: false };
const names = ['Miles Davis', 'Nina Simone', 'John Coltrane', 'Thelonious Monk', 'Ella Fitzgerald'];
const targetIds = [
  '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270', '8e7b41f6-20e6-4053-8655-f9fe96b21270',
  'bdf34eef-d334-472d-8ef1-7f4578091270', '8ec20904-158f-451f-901d-01aeaa161270',
  'd7a46766-f766-4e38-8627-77cbff071270',
];
const groupIds = [
  'dd6a4cac-2c90-48fc-9d8f-a694fef31270', '661ca66c-01db-4f6a-80c2-61dc4af01270',
  '3b6a1cb1-325b-4d43-af25-75db27291270', 'fd4c88f2-c750-4ba0-8b8e-903085c31270',
  '88ea9277-941c-492b-9984-59e621f71270',
];
const editTimes = ['2026-11-08T12:00:00Z', '2026-11-08T11:59:00Z', '2026-11-08T11:58:00Z', '2026-11-08T11:57:00Z', '2026-11-08T11:56:00Z'];
function movement(index, kbId = KB_ID) {
  const target = { object_id: targetIds[index], object_kind: 'concept', label: names[index] };
  const at = editTimes[index];
  return {
    group_id: groupIds[index], kb_id: kbId, category: 'movement', command_kind: 'move', targets: [target],
    contributors: [{ user_id: ALICE.userId, name: ALICE.name, avatar: { initials: 'Al', color: '#14B8A6' }, first_content_at: at, latest_content_at: at, last_content_sequence: 5 - index }],
    summary: `Moved ${names[index]}`,
    details: { changes: [{ ...target, property: 'position', before: { x: 12, y: 34 }, after: { x: 37, y: 25 }, displacement: { x: 25, y: -9 } }] },
    first_content_at: at, latest_content_at: at, content_sequence: 5 - index, revision: 5 - index, status: 'completed',
    expires_at: new Date(Date.parse(at) + 90 * 24 * 60 * 60 * 1000).toISOString().replace('.000Z', 'Z'),
  };
}
function page(items, { kbId = KB_ID, nextCursor = null } = {}) {
  return { kb_id: kbId, revision: 5, items, next_cursor: nextCursor };
}
function cursorAfter(entry) {
  // The backend FeedCursor contract: URL-safe base64 JSON, scoped to immutable KB ID.
  return btoa(JSON.stringify({ kb_id: entry.kb_id, latest_content_at: entry.latest_content_at, content_sequence: entry.content_sequence, group_id: entry.group_id }))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
function responsePlan(body, { status = 200, cursor = null, held = false, accountId = BOB.userId } = {}) {
  const started = Promise.withResolvers();
  const released = Promise.withResolvers();
  const responded = Promise.withResolvers();
  if (!held) released.resolve();
  return { body, status, cursor, accountId, started, released, responded };
}
let fixture;
let screen;

function installHandlers() {
  if (!fixture) return;
  const current = fixture;
  mswWorker.use(
    http.get('*/auth/me', ({ request }) => {
      const account = current.accounts.get(request.headers.get('Authorization'));
      if (!account) return new HttpResponse(null, { status: 401 });
      return HttpResponse.json({ user_id: account.userId, email: account.email, name: account.name, is_admin: false });
    }),
    http.get('*/schema/knowledgebases/music/concept-types', ({ request }) => {
      if (!current.accounts.has(request.headers.get('Authorization'))
        || new URL(request.url).searchParams.get('team_id') !== TEAM_ID) return new HttpResponse(null, { status: 403 });
      return HttpResponse.json({ ...musicSchema, graph_subset_field: null, graph_subset: { field_name: null, values: [], assigned_values: [] } });
    }),
    http.get('*/knowledgebases/music/changes', async ({ request }) => {
      const account = current.accounts.get(request.headers.get('Authorization'));
      if (!account) return new HttpResponse(null, { status: 401 });
      if (current.clockEntry && current.pending.length === 0) {
        current.clockCounts.head += 1;
        return HttpResponse.json(page([current.clockEntry]));
      }
      const next = current.pending.shift();
      if (!next) throw new Error('The Changes reader made an unplanned history request');
      next.started.resolve();
      if (account.userId !== next.accountId) {
        next.responded.resolve();
        return HttpResponse.json({ detail: 'The history request used an unexpected account.' }, { status: 403 });
      }
      if (new URL(request.url).searchParams.get('cursor') !== next.cursor) {
        next.responded.resolve();
        return HttpResponse.json({ detail: 'Invalid Changes cursor' }, { status: 400 });
      }
      await next.released.promise;
      const response = HttpResponse.json(next.body, { status: next.status });
      next.responded.resolve();
      return response;
    }),
    http.get('*/knowledgebases/music/changes/entries', ({ request }) => {
      if (!current.accounts.has(request.headers.get('Authorization'))) return new HttpResponse(null, { status: 401 });
      if (!current.clockEntry) return new HttpResponse(null, { status: 404 });
      expect(new URL(request.url).searchParams.getAll('group_ids')).toEqual([current.clockEntry.group_id]);
      current.clockCounts.known += 1;
      current.clockRefreshed.resolve();
      return HttpResponse.json({ kb_id: KB_ID, revision: 5, items: [current.clockEntry], missing_ids: [] });
    }),
  );
}
// Each executable Gherkin step is a test; the shared setup resets MSW after it.
beforeEach(installHandlers);

function enqueue(body, options) {
  const plan = responsePlan(body, options);
  fixture.pending.push(plan);
  fixture.allPlans.push(plan);
  return plan;
}
function enter(kbId, account) {
  installComponentSession(account);
  fixture.accounts.set(`Bearer ${getStoredUserToken()}`, account);
  setCurrentEntry({ kbId, accountId: account.userId, kbSlug: 'music', kbName: 'Music', teamId: TEAM_ID, teamName: 'Curators' });
  fixture.store.set(activeKnowledgebaseContextAtom, { kbId, accountId: account.userId, kbSlug: 'music', teamId: TEAM_ID });
}
async function openFixture(body, options) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
  fixture = { store: createStore(), accounts: new Map(), pending: [], allPlans: [], forbiddenSeen: [] };
  enter(KB_ID, BOB);
  fixture.store.set(initializeEntitiesAtom, { entities: [{
    concept_uuid: targetIds[0], type_name: 'musician', label: 'Miles Davis — current title',
    birth_year: 1926, birth_place: 'Alton, Illinois', has_wiki: true, position_x: 901, position_y: -502,
  }], relationships: [], edges: [] });
  fixture.initial = enqueue(body, options);
  installHandlers();
  screen = await render(<MemoryRouter initialEntries={['/kb/music']}><Provider store={fixture.store}><SharedDrawer /></Provider></MemoryRouter>);
  await expect.poll(() => fixture.store.get(schemaReadinessAtom).ready).toBe(true);
}
const changesHandle = () => screen.getByRole('button', { name: 'Changes', exact: true });
const olderHandle = () => screen.getByRole('button', { name: 'Load older changes', exact: true });
function displayedSummaries() {
  return screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('button', { name: /^Moved / }).elements().map((element) => element.textContent.trim());
}
async function openReader() {
  const next = fixture.pending[0];
  await changesHandle().click();
  await next.started.promise;
}
async function expectRows(expected) {
  await expect.poll(displayedSummaries).toEqual(expected.map((name) => `Moved ${name}`));
}
async function loading() {
  await expect.element(screen.getByRole('status')).toHaveTextContent(/loading/i);
  await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
  await expect.element(screen.getByText(/No changes in the last 90 days/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole('list', { name: 'Retained changes', exact: true })).not.toBeInTheDocument();
}
async function noHistory() {
  await expect.element(screen.getByRole('list', { name: 'Retained changes', exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText(/No changes in the last 90 days/)).not.toBeInTheDocument();
}
function watchForOldHistory() {
  fixture.observer = new MutationObserver(() => {
    const labels = [...document.querySelectorAll('ol[aria-label="Retained changes"] button')].map((element) => element.textContent.trim());
    if (labels.includes('Moved Miles Davis')) fixture.forbiddenSeen.push('Moved Miles Davis');
  });
  fixture.observer.observe(document.body, { childList: true, subtree: true });
}
async function releaseOldResponse() {
  fixture.initial.released.resolve();
  await fixture.initial.responded.promise;
  // Let response microtasks and the next rendered frame run, while observing any stale-row flash.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
async function invalidHistory() {
  await expect.element(screen.getByRole('alert')).toBeVisible();
  await expect.element(screen.getByRole('button', { name: 'Try again', exact: true })).toBeEnabled();
  await noHistory();
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    fixture?.observer?.disconnect();
    for (const plan of fixture?.allPlans ?? []) plan.released.resolve();
    fixture = null;
    clearStoredUserToken();
    window.sessionStorage.removeItem(CURRENT_ENTRY_STORAGE_KEY);
    vi.useRealTimers();
  });

  Scenario('Empty, loading and retry', ({ Given, When, Then }) => {
    Given('Bob has an authorized Music entry whose history is empty', () => openFixture(page([])));
    When('I open the current Changes reader', openReader);
    Then('a successful empty history has no retained rows', async () => {
      await expect.element(screen.getByText(/No changes in the last 90 days/)).toBeVisible();
      await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
      await expect.element(screen.getByRole('list', { name: 'Retained changes', exact: true })).not.toBeInTheDocument();
    });
    When('I reopen Changes while its next response is held', async () => {
      await changesHandle().click();
      fixture.held = enqueue({ detail: 'The Changes service is temporarily unavailable.' }, { status: 503, held: true });
      await openReader();
    });
    Then('the reader is loading rather than empty or unavailable', loading);
    When('the held request returns HTTP unavailable', () => fixture.held.released.resolve());
    Then('the unavailable reader offers retry without claiming the history is empty', async () => {
      await invalidHistory();
      await expect.element(screen.getByRole('alert')).toHaveTextContent('The Changes service is temporarily unavailable.');
    });
    When("I retry and the service returns Miles Davis's retained movement", async () => {
      const next = enqueue(page([movement(0)]));
      await screen.getByRole('button', { name: 'Try again', exact: true }).click();
      await next.started.promise;
    });
    Then("the reader shows only Miles Davis's saved movement", async () => {
      await expectRows(['Miles Davis']);
      await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
      await expect.element(screen.getByRole('status')).not.toBeInTheDocument();
      await expect.element(screen.getByText(/No changes in the last 90 days/)).not.toBeInTheDocument();
    });
  });

  Scenario('Read every older page', ({ Given, When, Then }) => {
    Given('Music has five retained movements in three bounded server pages', async () => {
      const rows = names.map((_name, index) => movement(index));
      const firstCursor = cursorAfter(rows[1]);
      const secondCursor = cursorAfter(rows[3]);
      await openFixture(page(rows.slice(0, 2), { nextCursor: firstCursor }));
      fixture.second = enqueue(page(rows.slice(2, 4), { nextCursor: secondCursor }), { cursor: firstCursor });
      fixture.third = enqueue(page(rows.slice(4)), { cursor: secondCursor });
    });
    When('I open the current Changes reader', openReader);
    Then('the first page shows Miles Davis followed by Nina Simone', () => expectRows(['Miles Davis', 'Nina Simone']));
    When('I load the next older Changes page', async () => {
      await olderHandle().click();
      await fixture.second.started.promise;
    });
    Then('four movements remain in exact newest-first order without a duplicate head', () => expectRows(['Miles Davis', 'Nina Simone', 'John Coltrane', 'Thelonious Monk']));
    When('I load the final older Changes page', async () => {
      await olderHandle().click();
      await fixture.third.started.promise;
    });
    Then('all five retained movements are present in exact order and no older page remains', async () => {
      await expectRows(names);
      await expect.element(olderHandle()).not.toBeInTheDocument();
    });
  });

  Scenario('Replace a KB with the same slug', ({ Given, When, Then, And }) => {
    Given("Bob's first Music history response is held", () => openFixture(page([movement(0)]), { held: true }));
    When('I open the current Changes reader', openReader);
    And('Bob enters a replacement knowledgebase that reuses the Music slug', async () => {
      watchForOldHistory();
      const replacement = enqueue(page([movement(1, REPLACEMENT_KB_ID)], { kbId: REPLACEMENT_KB_ID }));
      enter(REPLACEMENT_KB_ID, BOB);
      await replacement.started.promise;
    });
    Then("the reader shows only the replacement knowledgebase's Nina Simone movement", () => expectRows(['Nina Simone']));
    When('the previous knowledgebase response finally returns Miles Davis', releaseOldResponse);
    Then("the reader still shows only the replacement knowledgebase's Nina Simone movement", async () => {
      await expectRows(['Nina Simone']);
      expect(fixture.forbiddenSeen).toEqual([]);
    });
  });

  Scenario('Fence a new account', ({ Given, When, Then, And }) => {
    Given("Bob's first Music history response is held", () => openFixture(page([movement(0)]), { held: true }));
    When('I open the current Changes reader', openReader);
    And('Alice becomes the current Music account but current access is refused', async () => {
      watchForOldHistory();
      const denied = enqueue({ detail: 'You do not have access to this knowledgebase.' }, { status: 403, accountId: ALICE.userId });
      enter(KB_ID, ALICE);
      await denied.started.promise;
    });
    Then('the current account sees an access error and no retained history', async () => {
      await invalidHistory();
      await expect.element(screen.getByRole('alert')).toHaveTextContent('You do not have access to this knowledgebase.');
    });
    When("Bob's earlier response finally returns Miles Davis", releaseOldResponse);
    Then('the current account still sees an access error and no retained history', async () => {
      await invalidHistory();
      await expect.element(screen.getByRole('alert')).toHaveTextContent('You do not have access to this knowledgebase.');
      expect(fixture.forbiddenSeen).toEqual([]);
    });
  });

  Scenario('Reject response identities', ({ Given, When, Then }) => {
    Given('Music returns a successful response that uses its slug instead of its immutable identity', () => openFixture(page([movement(0)], { kbId: 'music' })));
    When('I open the current Changes reader', openReader);
    Then('the invalid response is rejected rather than displayed as history or an empty result', invalidHistory);
    When('I retry while a foreign knowledgebase response is held', async () => {
      fixture.held = enqueue(page([movement(1, REPLACEMENT_KB_ID)], { kbId: REPLACEMENT_KB_ID }), { held: true });
      await screen.getByRole('button', { name: 'Try again', exact: true }).click();
      await fixture.held.started.promise;
    });
    Then('the reader is loading rather than empty or unavailable', loading);
    When('the held response returns a different immutable knowledgebase identity', () => fixture.held.released.resolve());
    Then('the foreign response is rejected rather than displayed as history or an empty result', invalidHistory);
  });
  Scenario('Active renames do not refetch every second after the movement deadline', ({ Given, When, Then }) => {
    Given('Music has an active concept rename last edited forty seconds ago', async () => {
      const at = '2026-11-09T11:59:20Z';
      const entry = movement(0);
      const rename = { ...entry, category: 'rename', command_kind: 'set-field', status: 'active',
        first_content_at: at, latest_content_at: at, summary: 'Renamed Miles Davis',
        contributors: entry.contributors.map((actor) => ({ ...actor, first_content_at: at, latest_content_at: at })),
        details: { changes: [{ ...entry.targets[0], property: 'label', before: 'Miles Davis', after: 'Miles Dewey Davis' }] },
      };
      await openFixture(page([rename]));
      fixture.clockEntry = rename;
      fixture.clockCounts = { head: 0, known: 0 };
      fixture.clockRefreshed = Promise.withResolvers();
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
    });
    When('I open the current Changes reader', openReader);
    Then('the recorded rename is still active', async () => {
      await expect.element(screen.getByRole('button', { name: 'Renamed Miles Davis', exact: true })).toBeVisible();
      await expect.element(screen.getByText('Active', { exact: true })).toBeVisible();
    });
    When('one second passes without a content change', async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    Then('no premature history refresh has been requested', () => {
      expect(fixture.clockCounts).toEqual({ head: 0, known: 0 });
    });
    When('the remaining reconciliation interval passes', async () => {
      await vi.advanceTimersByTimeAsync(29_000);
      await fixture.clockRefreshed.promise;
    });
    Then('one head and known-entry refresh preserve the active rename', async () => {
      expect(fixture.clockCounts).toEqual({ head: 1, known: 1 });
      await expect.element(screen.getByText('Active', { exact: true })).toBeVisible();
      await expect.element(screen.getByRole('button', { name: 'Renamed Miles Davis', exact: true })).toBeVisible();
    });
  });
});
