import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore } from 'jotai';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';

import { SharedDrawer } from '@/components/SharedDrawer';
import { YjsContext } from '@/contexts/YjsContext';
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
      if (current.liveFeed) {
        current.liveReads += 1;
        const response = current.liveError
          ? HttpResponse.json({ detail: 'History is temporarily unavailable.' }, { status: current.liveStatus ?? 503 })
          : HttpResponse.json(current.liveFeed);
        const gate = current.liveGate;
        if (gate) { gate.started.resolve(); await gate.released.promise; }
        return response;
      }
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
      if (current.liveFeed) {
        const ids = new URL(request.url).searchParams.getAll('group_ids');
        current.knownReads += 1;
        return HttpResponse.json({ kb_id: KB_ID, revision: current.liveFeed.revision,
          items: current.liveFeed.items.filter((entry) => ids.includes(entry.group_id)),
          missing_ids: ids.filter((id) => !current.liveFeed.items.some((entry) => entry.group_id === id)) });
      }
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
  screen = await render(<MemoryRouter initialEntries={['/kb/music']}><Provider store={fixture.store}>
    <YjsContext.Provider value={{ provider: fixture.provider, roomGeneration: 'reader-generation' }}><SharedDrawer /></YjsContext.Provider>
  </Provider></MemoryRouter>);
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
  if (next) await next.started.promise;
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

const renderedRows = () => [...document.querySelectorAll('ol[aria-label="Retained changes"] > li')];
const summaryOf = (row) => row.querySelector('button[aria-expanded]').textContent.trim();
const rowNamed = (summary) => renderedRows().find((row) => summaryOf(row) === summary);
function scrollContainer() {
  let element = document.querySelector('ol[aria-label="Retained changes"]');
  while (element && !['auto', 'scroll'].includes(getComputedStyle(element).overflowY)) element = element.parentElement;
  expect(element, 'Changes must use a real bounded scrolling container').not.toBeNull();
  expect(element.scrollHeight).toBeGreaterThan(element.clientHeight);
  return element;
}
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
function visibleOffset(row) {
  return row.getBoundingClientRect().top - scrollContainer().getBoundingClientRect().top;
}
async function readOlder() {
  await expect.poll(() => renderedRows().length).toBe(18);
  const row = rowNamed(fixture.anchorSummary ?? 'Moved reader concept 8');
  row.querySelector('button[aria-expanded]').click();
  await expect.poll(() => row.querySelector('button[aria-expanded]').getAttribute('aria-expanded')).toBe('true');
  const container = scrollContainer();
  container.scrollTop += visibleOffset(row) + 21;
  container.dispatchEvent(new Event('scroll'));
  await frame();
  fixture.anchor = { summary: summaryOf(row), offset: visibleOffset(row) };
  const successor = row.nextElementSibling;
  fixture.successor = { summary: summaryOf(successor), offset: visibleOffset(successor) };
  expect(fixture.anchor.offset).toBeCloseTo(-21, 0);
}
async function anchorPreserved(anchor = fixture.anchor, expanded = true) {
  await expect.poll(() => {
    const row = rowNamed(anchor.summary);
    return row ? Math.abs(visibleOffset(row) - anchor.offset) : Infinity;
  }).toBeLessThan(2);
  const row = rowNamed(anchor.summary);
  const bounds = row.getBoundingClientRect();
  const container = scrollContainer().getBoundingClientRect();
  expect(bounds.bottom).toBeGreaterThan(container.top);
  expect(bounds.top).toBeLessThan(container.bottom);
  if (expanded) expect(row.querySelector('button[aria-expanded]').getAttribute('aria-expanded')).toBe('true');
}
function liveRows() {
  return Array.from({ length: 18 }, (_, index) => {
    const entry = movement(0);
    const at = new Date(Date.parse('2026-11-08T12:00:00Z') - index * 60_000).toISOString();
    const label = `reader concept ${index}`;
    const target = { object_kind: 'concept', object_id: `reader-target-${index}`, label };
    return { ...entry, group_id: `reader-group-${String(index).padStart(2, '0')}`, targets: [target],
      summary: `Moved ${label}`, latest_content_at: at, first_content_at: at,
      revision: 30 - index, content_sequence: 30 - index,
      target_availability: [{ ...target, available: true }],
      details: { changes: [{ ...entry.details.changes[0], ...target }] } };
  });
}
async function openLiveFixture() {
  await openFixture(page(liveRows()));
  fixture.pending.length = 0;
  fixture.liveFeed = page(liveRows());
  fixture.expectedOrder = fixture.liveFeed.items.map((entry) => entry.group_id);
  fixture.liveReads = 0;
  fixture.knownReads = 0;
  const listeners = new Map();
  fixture.provider = {
    on(event, callback) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(callback); },
    off(event, callback) { listeners.get(event)?.delete(callback); },
    emit(event, message) { for (const callback of listeners.get(event) ?? []) callback(message); },
  };
  fixture.store.set(initializeEntitiesAtom, { entities: [{ concept_uuid: targetIds[1], type_name: 'musician',
    label: 'Nina Simone', has_wiki: false, birth_year: 1933, birth_place: 'Tryon', position_x: 100, position_y: 100 }], relationships: [], edges: [] });
  await screen.rerender(<MemoryRouter initialEntries={['/kb/music']}><Provider store={fixture.store}>
    <YjsContext.Provider value={{ provider: fixture.provider, roomGeneration: 'reader-generation' }}><SharedDrawer /></YjsContext.Provider>
  </Provider></MemoryRouter>);
  installHandlers();
}
function addNewHead() {
  const next = { ...liveRows()[0], group_id: 'reader-new-head', summary: 'Moved newest reader concept',
    content_sequence: 40, revision: 40, latest_content_at: '2026-11-08T12:05:00Z' };
  fixture.liveFeed = page([next, ...fixture.liveFeed.items]);
  fixture.expectedOrder = ['reader-new-head', ...fixture.expectedOrder];
}
async function invalidateLive() {
  const reads = fixture.liveReads;
  fixture.provider.emit('stateless', { payload: JSON.stringify({ type: 'changes-invalidated', kb_id: KB_ID,
    room_generation: 'reader-generation', revision: 50 }) });
  await expect.poll(() => fixture.liveReads).toBeGreaterThan(reads);
  await frame();
}
const newChanges = () => screen.getByRole('button', { name: 'New changes', exact: true });
async function pendingChanges() { await expect.element(newChanges()).toBeVisible(); }
async function noPendingChanges() { await expect.element(newChanges()).not.toBeInTheDocument(); }
async function latestPosition() {
  await expect.poll(() => scrollContainer().scrollTop).toBe(0);
  await expect.poll(() => renderedRows().map((row) => row.dataset.changeGroupId)).toEqual(fixture.expectedOrder);
  await noPendingChanges();
}

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    await cleanup();
    fixture?.observer?.disconnect();
    for (const plan of fixture?.allPlans ?? []) plan.released.resolve();
    fixture?.liveGate?.released.resolve();
    fixture?.staleGate?.released.resolve();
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
  Scenario('Latest activity follows continuing groups and deterministic ties', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('a saved continuation promotes an older group with a tied timestamp', async () => {
      await expect.poll(() => renderedRows().length).toBe(18);
      fixture.liveFeed.items = fixture.liveFeed.items.map((entry, index) => index === 8 || index === 9
        ? { ...entry, revision: 50, content_sequence: 50, latest_content_at: '2026-11-08T12:05:00Z' } : entry);
      fixture.expectedOrder = ['reader-group-09', 'reader-group-08', ...fixture.expectedOrder.filter((id) => !['reader-group-08', 'reader-group-09'].includes(id))];
      await invalidateLive();
    });
    Then('the latest reader shows the deterministic current ordering at the top', async () => {
      await latestPosition();
    });
    And('no New changes action is waiting', noPendingChanges);
  });

  ScenarioOutline('Keep the visible group and pixel offset during live changes', ({ Given, When, Then, And }, variables) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('the feed receives "<change>"', async () => {
      if (variables.change === 'a new head') addNewHead();
      else if (variables.change === 'a reordered expanded anchor') {
        fixture.liveFeed.items = fixture.liveFeed.items.map((entry, index) => index === 8 ? { ...entry,
          revision: 50, content_sequence: 50, latest_content_at: '2026-11-08T12:05:00Z',
          details: { changes: [{ ...entry.details.changes[0], after: { x: 300, y: 400 }, displacement: { x: 288, y: 366 } }] } } : entry);
        fixture.expectedOrder = ['reader-group-08', ...fixture.expectedOrder.filter((id) => id !== 'reader-group-08')];
      } else {
        fixture.liveFeed.items = fixture.liveFeed.items.map((entry, index) => index === 2 ? { ...entry,
          revision: 50, content_sequence: 50, latest_content_at: '2026-11-08T12:05:00Z',
          summary: `Moved ${'a longer saved historical concept label '.repeat(14)}` } : entry);
        fixture.expectedOrder = ['reader-group-02', ...fixture.expectedOrder.filter((id) => id !== 'reader-group-02')];
      }
      await invalidateLive();
    });
    Then('the same expanded group remains at the same visible pixel offset', () => anchorPreserved());
    And('New changes offers a deliberate return to newest activity', pendingChanges);
    When('I activate New changes', () => newChanges().click());
    Then('the reader returns to the current newest ordering and physical top', latestPosition);
  });

  Scenario('Resizing the drawer preserves the older reading anchor', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('the drawer becomes narrower while I read', async () => {
      screen.getByRole('complementary').element().style.width = '190px';
      await frame();
    });
    Then('the same expanded group remains at the same visible pixel offset', () => anchorPreserved());
    And('no New changes action is waiting', noPendingChanges);
  });

  Scenario('A removed anchor keeps the nearest surviving reading position', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('the visible group expires from retained history', async () => {
      fixture.liveFeed.items = fixture.liveFeed.items.filter((entry) => entry.group_id !== 'reader-group-08');
      await invalidateLive();
    });
    Then('the next surviving older group remains at its previous visible offset', () => anchorPreserved(fixture.successor, false));
    And('no New changes action is waiting', noPendingChanges);
  });

  Scenario('Status refresh is not fresh activity', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('only finalization and current target availability change', async () => {
      fixture.liveFeed.items = fixture.liveFeed.items.map((entry) => ({ ...entry, status: 'completed',
        target_availability: entry.target_availability.map((target) => ({ ...target, available: false })) }));
      await invalidateLive();
    });
    Then('the same expanded group remains at the same visible pixel offset', () => anchorPreserved());
    And('no New changes action is waiting', noPendingChanges);
  });

  ScenarioOutline('Restore older reading without acknowledging newest activity', ({ Given, When, Then, And }, variables) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('I leave Changes through "<route>"', () => variables.route === 'closing' ? changesHandle().click()
      : screen.getByRole('button', { name: /^\d+ todos$/ }).click());
    And('new activity arrives before I reopen Changes', async () => { addNewHead(); installHandlers(); await openReader(); });
    Then('the restored reader retains its expanded older group and pixel offset', async () => {
      await anchorPreserved();
      await expect.element(screen.getByRole('list', { name: 'Retained changes', exact: true })).toHaveAttribute('data-reading-mode', 'restored');
    });
    And('New changes offers a deliberate return to newest activity', pendingChanges);
    When('I activate New changes', () => newChanges().click());
    Then('the reader returns to the current newest ordering and physical top', latestPosition);
  });

  Scenario('A refresh failure and retry preserve older reading', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('a live refresh fails temporarily', async () => { fixture.liveError = true; await invalidateLive(); });
    Then('the refresh error is visible alongside the same reading anchor', async () => {
      await expect.element(screen.getByRole('alert')).toHaveTextContent(/refresh/i);
      await expect.element(screen.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
      await anchorPreserved();
    });
    When('I retry the refresh with newer activity available', async () => {
      fixture.liveError = false; addNewHead(); installHandlers();
      await screen.getByRole('button', { name: 'Try again', exact: true }).click();
    });
    Then('the same expanded group remains at the same visible pixel offset', () => anchorPreserved());
    And('New changes offers a deliberate return to newest activity', pendingChanges);
  });
  Scenario('Reopening the latest reader remains latest', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I close and reopen Changes without leaving the latest position', async () => {
      await expect.poll(() => renderedRows().length).toBe(18);
      await changesHandle().click();
      await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument();
      await frame();
      await Promise.all(changesHandle().element().parentElement.getAnimations().map((animation) => animation.finished));
      await openReader();
    });
    Then('the reopened reader is latest rather than restored older history', async () => {
      await expect.element(screen.getByRole('list', { name: 'Retained changes', exact: true })).toHaveAttribute('data-reading-mode', 'latest');
      expect(scrollContainer().scrollTop).toBe(0);
      await noPendingChanges();
    });
  });

  Scenario('Credential renewal preserves older reading and fences stale responses', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('Bob renews credentials while an old-token refresh is held', async () => {
      fixture.liveGate = { started: Promise.withResolvers(), released: Promise.withResolvers() };
      fixture.staleGate = fixture.liveGate;
      const previousFeed = fixture.liveFeed;
      fixture.liveFeed = page([{ ...liveRows()[0], group_id: 'stale-group', summary: 'Moved stale credential result',
        content_sequence: 999, revision: 999, latest_content_at: '2026-11-08T12:10:00Z' }]);
      fixture.observer = new MutationObserver(() => {
        if (renderedRows().some((row) => summaryOf(row) === 'Moved stale credential result')) fixture.forbiddenSeen.push('stale credential result');
      });
      fixture.observer.observe(document.body, { childList: true, subtree: true });
      await invalidateLive();
      await fixture.staleGate.started.promise;
      fixture.liveGate = null;
      fixture.liveFeed = previousFeed;
      addNewHead();
      const reads = fixture.liveReads;
      vi.setSystemTime(new Date('2026-11-09T12:00:01Z'));
      enter(KB_ID, BOB);
      await expect.poll(() => fixture.liveReads).toBeGreaterThan(reads);
    });
    Then('the same expanded group remains at the same visible pixel offset', () => anchorPreserved());
    And('New changes offers a deliberate return to newest activity', pendingChanges);
    When('the old-token history response finally arrives', async () => { fixture.staleGate.released.resolve(); await frame(); });
    Then('no stale credential result replaces or flashes over the current reading position', async () => {
      await anchorPreserved();
      expect(fixture.forbiddenSeen).toEqual([]);
      expect(renderedRows().some((row) => summaryOf(row) === 'Moved stale credential result')).toBe(false);
    });
  });

  Scenario('Authorization loss clears restored private history', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable live retained history', openLiveFixture);
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('current access is refused on refresh', async () => { fixture.liveError = true; fixture.liveStatus = 403; await invalidateLive(); });
    Then('private rows expansion and pending activity are removed', async () => {
      await invalidHistory();
      await noPendingChanges();
    });
  });
  Scenario('A growing expanded rename keeps the visible group through inline toggles', ({ Given, When, Then, And }) => {
    Given('Music has a scrollable retained long rename', async () => {
      await openLiveFixture();
      fixture.anchorSummary = 'Renamed concept';
      fixture.liveFeed.items = fixture.liveFeed.items.map((entry, index) => index === 8 ? { ...entry,
        category: 'rename', command_kind: 'set-field', summary: 'Renamed reader concept 8',
        details: { changes: [{ ...entry.targets[0], property: 'label',
          before: 'An original historical concept title '.repeat(3), after: 'A corrected title '.repeat(6) }] } } : entry);
    });
    When('I open the current Changes reader', openReader);
    And('I read an expanded older group partway through its visible row', readOlder);
    And('that expanded rename receives a much longer saved value', async () => {
      fixture.liveFeed.items = fixture.liveFeed.items.map((entry, index) => index === 8 ? { ...entry,
        content_sequence: 50, revision: 50, latest_content_at: '2026-11-08T12:05:00Z',
        details: { changes: [{ ...entry.details.changes[0], after: 'A much longer corrected historical title '.repeat(45) }] } } : entry);
      await invalidateLive();
    });
    Then('the same expanded group remains at the same visible pixel offset', () => anchorPreserved());
    And('New changes offers a deliberate return to newest activity', pendingChanges);
    When('I collapse and reopen that updated inline detail', async () => {
      rowNamed(fixture.anchorSummary).querySelector('button[aria-expanded]').click();
      await frame();
      rowNamed(fixture.anchorSummary).querySelector('button[aria-expanded]').click();
      await frame();
    });
    Then("inline toggling retains that expanded group's visible pixel offset", () => anchorPreserved());
  });
});
