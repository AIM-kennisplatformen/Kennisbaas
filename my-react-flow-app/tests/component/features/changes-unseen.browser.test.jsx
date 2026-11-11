import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore } from 'jotai';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';

import { SharedDrawer } from '@/components/SharedDrawer';
import { YjsContext } from '@/contexts/YjsContext';
import { initializeEntitiesAtom } from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom, schemaReadinessAtom } from '@/store/schemaAtom';
import { clearStoredUserToken, CURRENT_ENTRY_STORAGE_KEY, getStoredUserToken, setCurrentEntry } from '@/utils/authSession';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./changes-unseen.feature');
const KB = '08c99e60-4aa7-411a-b362-7e3fdfb71270';
const OTHER_KB = '716eab1e-1c7d-42c9-8624-44af3be61270';
const TEAM = 'e11cd96d-ff85-4f74-b849-e94667021270';
const TARGET = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
const GROUP = 'dd6a4cac-2c90-48fc-9d8f-a694fef31270';
const BOB = { userId: 'b737b10e-cb07-43ef-9a32-a644f1cb1272', email: 'bob@example.com', name: 'Bob Jansen', isAdmin: false };
const ALICE = { userId: '1f50f919-6ef8-4673-b20e-21b92e311271', email: 'alice@example.com', name: 'Alice Vermeer', isAdmin: false };
const AT = '2026-11-11T12:00:00Z';
const ACK_PREFIX = 'kb:changes-ack:';
const markerKey = (kb = KB, account = BOB) => `${ACK_PREFIX}${JSON.stringify([kb, account.userId])}`;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
let fixture;
let screen;

function contributor(account, sequence) {
  return { user_id: account.userId, name: account.name, avatar: { initials: account === ALICE ? 'Al' : 'Bo', color: account === ALICE ? '#14B8A6' : '#FF6B6B' },
    first_content_at: AT, latest_content_at: AT, last_content_sequence: sequence };
}
function entry({ category = 'wiki', other = 12, own = 0, sequence = Math.max(other, own), id = GROUP, kb = KB } = {}) {
  const target = { object_id: TARGET, object_kind: category === 'wiki' ? 'wiki' : category === 'direction' ? 'arrow' : 'concept', label: 'Miles Davis' };
  const change = { ...target, property: 'position', before: { x: 12, y: 34 }, after: { x: 37, y: 25 }, displacement: { x: 25, y: -9 } };
  const commands = { wiki: 'wiki-edit', movement: 'move', rename: 'set-field', property: 'set-field', 'type-change': 'set-field', direction: 'set-field', creation: 'create', deletion: 'delete', layout: 'layout' };
  const summaries = { wiki: 'Edited the wiki text of Miles Davis', movement: 'Moved Miles Davis', rename: 'Renamed Miles Davis', property: 'Updated Miles Davis', 'type-change': 'Changed type of Miles Davis', direction: 'Changed direction of Miles Davis', creation: 'Created Miles Davis', deletion: 'Deleted Miles Davis', layout: 'Laid out Miles Davis' };
  if (category === 'rename') Object.assign(change, { property: 'label', before: 'Miles Davis', after: 'Miles Dewey Davis' });
  if (category === 'property') Object.assign(change, { property: 'birth_year', before: 1925, after: 1926 });
  if (category === 'type-change') Object.assign(change, { property: 'typed', before: { type_name: 'musician', birth_year: 1926 }, after: { type_name: 'genre' } });
  if (category === 'direction') Object.assign(change, { property: 'flipped_direction', before: false, after: true });
  if (category === 'creation' || category === 'deletion') {
    const record = { concept_uuid: TARGET, type_name: 'musician', label: 'Miles Davis', position_x: 12, position_y: 34 };
    Object.assign(change, { property: 'record', before: category === 'creation' ? null : record, after: category === 'creation' ? record : null });
  }
  const details = category === 'wiki' ? {} : { changes: [change] };
  if (!['wiki', 'movement', 'rename'].includes(category)) Object.assign(details, { action_id: '749e3811-83ad-4fe5-8394-c44f60d71300', command_id: 'e66d45ee-ef6f-49ad-895f-1e0a702a1300', target_ids: [TARGET] });
  return { group_id: id, kb_id: kb, category, command_kind: commands[category], targets: [target],
    contributors: [...(other ? [contributor(ALICE, other)] : []), ...(own ? [contributor(BOB, own)] : [])],
    summary: summaries[category], details, first_content_at: AT, latest_content_at: new Date(Date.parse(AT) + sequence * 1000).toISOString(),
    content_sequence: sequence, revision: sequence, status: 'completed', expires_at: '2027-02-09T12:00:00Z',
    target_availability: [{ object_id: TARGET, object_kind: target.object_kind, available: true }] };
}
function transport() {
  const listeners = new Map();
  return { synced: true,
    on(event, callback) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(callback); },
    off(event, callback) { listeners.get(event)?.delete(callback); },
    emit(event, message) { for (const callback of listeners.get(event) ?? []) callback(message); } };
}
function gate() {
  const plan = { started: Promise.withResolvers(), released: Promise.withResolvers(), responded: Promise.withResolvers() };
  fixture.gates.push(plan);
  return plan;
}
async function gated(response, plan) {
  if (!plan) return response;
  plan.started.resolve();
  await plan.released.promise;
  plan.responded.resolve();
  return response;
}
function installHandlers() {
  if (!fixture) return;
  const current = fixture;
  mswWorker.use(
    http.get('*/auth/me', ({ request }) => {
      const account = current.accounts.get(request.headers.get('Authorization'));
      return account ? HttpResponse.json({ user_id: account.userId, email: account.email, name: account.name, is_admin: false }) : new HttpResponse(null, { status: 401 });
    }),
    http.get('*/schema/knowledgebases/:slug/concept-types', () => HttpResponse.json({ ...musicSchema, graph_subset_field: null, graph_subset: { field_name: null, values: [], assigned_values: [] } })),
    http.get('*/knowledgebases/:slug/changes/summary', ({ request }) => {
      const account = current.accounts.get(request.headers.get('Authorization'));
      if (!account) return new HttpResponse(null, { status: 401 });
      const response = current.summaryStatus ? HttpResponse.json({ detail: 'Metadata unavailable.' }, { status: current.summaryStatus })
        : HttpResponse.json({ kb_id: current.kb, account_id: account.userId, revision: current.revision,
          latest_other_content_sequence: current.other, next_expiry_at: current.expiry });
      current.summaryReads += 1;
      const plan = current.summaryGate ?? current.summaryBarrier;
      current.summaryGate = null;
      return gated(response, plan);
    }),
    http.get('*/knowledgebases/:slug/changes', ({ request }) => {
      if (!current.accounts.has(request.headers.get('Authorization'))) return new HttpResponse(null, { status: 401 });
      const search = new URL(request.url).searchParams;
      const items = current.rows.filter((row) => (!search.get('category') || row.category === search.get('category'))
        && (!search.get('contributor_id') || row.contributors.some((actor) => actor.user_id === search.get('contributor_id'))));
      const filtered = search.has('category') || search.has('contributor_id') || search.has('cursor');
      const response = current.feedStatus ? HttpResponse.json({ detail: 'History unavailable.' }, { status: current.feedStatus })
        : HttpResponse.json({ kb_id: current.kb, revision: current.revision, items, next_cursor: null,
          head_snapshot: filtered ? null : { account_id: current.account.userId, latest_other_content_sequence: current.other } });
      current.headReads += 1;
      const plan = current.headGate;
      current.headGate = null;
      return gated(response, plan);
    }),
    http.get('*/knowledgebases/:slug/changes/entries', ({ request }) => {
      if (!current.accounts.has(request.headers.get('Authorization'))) return new HttpResponse(null, { status: 401 });
      const search = new URL(request.url).searchParams;
      const ids = search.getAll('group_ids');
      const items = current.rows.filter((row) => ids.includes(row.group_id) && (!search.get('category') || row.category === search.get('category')));
      current.knownReads += 1;
      return HttpResponse.json({ kb_id: current.kb, revision: current.revision, items, missing_ids: ids.filter((id) => !items.some((row) => row.group_id === id)) });
    }),
    http.get('*/knowledgebases/:slug/changes/filters', () => {
      if (current.feedStatus === 403) return new HttpResponse(null, { status: 403 });
      return HttpResponse.json({ kb_id: current.kb, revision: current.revision,
        contributors: [contributor(ALICE, 1), contributor(BOB, 1)].map(({ user_id, name, avatar }) => ({ user_id, name, avatar })),
        categories: ['movement', 'wiki', 'type-change'] });
    }),
    http.all('*/knowledgebases/:slug/changes/*', ({ request }) => {
      current.writes.push({ method: request.method, url: request.url });
      return new HttpResponse(null, { status: 405 });
    }),
  );
}
beforeEach(installHandlers);
function markers() {
  return Object.fromEntries(Object.keys(localStorage).filter((key) => key.startsWith(ACK_PREFIX)).map((key) => [key, localStorage.getItem(key)]));
}
function clearMarkers() { for (const key of Object.keys(markers())) localStorage.removeItem(key); }
function installIdentity(kb = KB, account = BOB, slug = 'music') {
  fixture.kb = kb;
  fixture.account = account;
  fixture.slug = slug;
  installComponentSession(account);
  fixture.accounts.set(`Bearer ${getStoredUserToken()}`, account);
  setCurrentEntry({ kbId: kb, accountId: account.userId, kbSlug: slug, kbName: 'Music', teamId: TEAM, teamName: 'Curators' });
  fixture.store.set(activeKnowledgebaseContextAtom, { kbId: kb, accountId: account.userId, kbSlug: slug, teamId: TEAM });
}
async function mount() {
  fixture.store = createStore();
  installIdentity(fixture.kb, fixture.account, fixture.slug);
  fixture.store.set(initializeEntitiesAtom, { entities: [{ concept_uuid: TARGET, type_name: 'musician', label: 'Miles Davis', birth_year: 1926,
    birth_place: 'Alton', has_wiki: true, position_x: 37, position_y: 25 }], relationships: [], edges: [] });
  fixture.ydoc = new Y.Doc();
  fixture.documents.push(fixture.ydoc);
  fixture.provider = transport();
  fixture.generation = `unseen-generation-${fixture.documents.length}`;
  installHandlers();
  screen = await render(<MemoryRouter initialEntries={[`/kb/${fixture.slug}`]}><Provider store={fixture.store}>
    <YjsContext.Provider value={{ provider: fixture.provider, roomGeneration: fixture.generation, ydoc: fixture.ydoc }}><SharedDrawer /></YjsContext.Provider>
  </Provider></MemoryRouter>);
  await expect.poll(() => fixture.store.get(schemaReadinessAtom).ready).toBe(true);
  await frame();
}
async function setup(other = 12, rows = [entry({ other })], { corrupt = false } = {}) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-11T12:01:00Z'));
  clearMarkers();
  if (corrupt) localStorage.setItem(markerKey(), '{"sequence":"999999"}');
  fixture = { kb: KB, account: BOB, slug: 'music', other, rows, revision: 20, expiry: null,
    accounts: new Map(), gates: [], documents: [], summaryReads: 0, headReads: 0, knownReads: 0, writes: [], flashes: [] };
  await mount();
}
async function remount() { await cleanup(); await mount(); }
const handle = () => screen.getByRole('button', { name: 'Changes', exact: true });
const dot = () => screen.getByRole('img', { name: 'Unseen changes from other people', exact: true });
const list = () => screen.getByRole('list', { name: 'Retained changes', exact: true });
async function shown() {
  await expect.element(dot()).toBeVisible();
  await expect.element(handle()).toHaveAccessibleName('Changes');
  expect(handle().element().textContent).not.toMatch(/\d/);
  const bounds = dot().element().getBoundingClientRect();
  expect(bounds.width).toBeGreaterThan(0);
  expect(bounds.width).toBeLessThanOrEqual(10);
}
async function absent() { await expect.element(dot()).not.toBeInTheDocument(); }
async function noMarker() { expect(markers()).toEqual({}); }
async function marker(sequence) { await expect.poll(() => localStorage.getItem(markerKey())).toBe(String(sequence)); }
async function open() { await handle().click(); await expect.element(list()).toBeVisible(); await frame(); }
async function invalidate() {
  fixture.revision += 1;
  fixture.provider.emit('stateless', { payload: JSON.stringify({ type: 'changes-invalidated', kb_id: fixture.kb,
    room_generation: fixture.generation, revision: fixture.revision }) });
  await frame();
}
async function sharedSeen() {
  await setup(10, [entry({ other: 10, own: 9 })]);
  await open();
  await absent();
  await marker(10);
}
async function contribute(other = 12, own = 0) {
  fixture.other = other;
  const updated = entry({ other, own, kb: fixture.kb });
  fixture.rows = [updated, ...fixture.rows.filter((row) => row.group_id !== GROUP)];
  await invalidate();
}
async function closeIfOpen() { if (document.querySelector('aside')) await handle().click(); }
async function closedContribution() { await closeIfOpen(); await contribute(); }
async function presented12() { await expect.element(list()).toHaveTextContent('Edited the wiki text of Miles Davis'); await absent(); await marker(12); }
async function holdHead() {
  fixture.heldHead = gate();
  fixture.headGate = fixture.heldHead;
  await handle().click();
  await fixture.heldHead.started.promise;
}
async function releaseHead() { fixture.heldHead.released.resolve(); await fixture.heldHead.responded.promise; await frame(); }
function scrollContainer() {
  let element = list().element();
  while (element && !['auto', 'scroll'].includes(getComputedStyle(element).overflowY)) element = element.parentElement;
  expect(element).not.toBeNull();
  return element;
}
function observePrivacy() {
  fixture.observer = new MutationObserver(() => {
    if (document.querySelector('ol[aria-label="Retained changes"]') || document.querySelector('[aria-label="Unseen changes from other people"]')) fixture.flashes.push('private activity');
  });
  fixture.observer.observe(document.body, { childList: true, attributes: true, subtree: true });
}

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    fixture?.observer?.disconnect();
    for (const plan of fixture?.gates ?? []) plan.released.resolve();
    await cleanup();
    for (const document of fixture?.documents ?? []) document.destroy();
    vi.restoreAllMocks();
    clearMarkers();
    clearStoredUserToken();
    sessionStorage.removeItem(CURRENT_ENTRY_STORAGE_KEY);
    vi.useRealTimers();
    fixture = null;
  });

  Scenario('First browser shows other activity while Changes is closed and Todo is empty', ({ Given, When, Then, And }) => {
    Given("Bob enters Music with Alice's retained contribution at sequence 12 and no local marker", () => setup());
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    And('the drawer stays closed and no reading marker has been stored', async () => {
      await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument();
      await expect.element(screen.getByRole('button', { name: /todos|Hide todo list/ })).not.toBeInTheDocument();
      await noMarker();
    });
    When('Bob opens the latest unfiltered Changes', open);
    Then("Alice's activity is presented and the unseen dot clears", presented12);
    And('only a private sequence marker is stored without a server write', () => {
      expect(markers()).toEqual({ [markerKey()]: '12' });
      expect(fixture.writes).toEqual([]);
    });
  });

  ScenarioOutline('Actual supported content follows account identity rather than command purpose', ({ Given, When, Then }, variables) => {
    Given('Bob enters Music with no retained other activity', () => setup(0, []));
    When('the server records a "<category>" content contribution by "<actor>"', async () => {
      fixture.other = variables.actor === 'Alice' ? 12 : 0;
      fixture.rows = [entry({ category: variables.category, other: fixture.other, own: variables.actor === 'Bob' ? 13 : 0 })];
      await invalidate();
    });
    Then('the closed Changes unseen dot is "<state>"', async () => {
      if (variables.state === 'shown') await shown(); else await absent();
      await noMarker();
    });
  });

  Scenario('A later own contribution cannot erase an unseen shared contribution', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Alice contributes sequence 12 to that same wiki while Changes is closed', closedContribution);
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('Bob contributes sequence 13 to the same group without another Alice edit', () => contribute(12, 13));
    Then("Bob's later own edit leaves the unseen collaborator dot visible", shown);
    When('Bob opens the latest unfiltered Changes', open);
    Then("the shared wiki is presented and the dot clears through Alice's sequence 12", presented12);
    When('Alice contributes sequence 14 to the already acknowledged shared group', () => contribute(14, 13));
    Then("the live latest presentation acknowledges Alice's actually rendered sequence 14", async () => { await absent(); await marker(14); });
  });

  Scenario('A held older head cannot acknowledge future metadata', ({ Given, When, Then, And }) => {
    Given("Bob enters Music with Alice's retained contribution at sequence 12 and no local marker", () => setup());
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('Bob opens Changes but its head snapshot at 12 is held', holdHead);
    And("newer metadata reports Alice 14 after Bob's own group edit at 15", async () => {
      fixture.followupHead = gate(); fixture.headGate = fixture.followupHead;
      await contribute(14, 15);
    });
    And('the held head snapshot at 12 is finally presented', releaseHead);
    Then('the unseen dot remains for Alice 14 and the private marker is only 12', async () => { await shown(); await marker(12); });
    When('the current head at Alice 14 is successfully refreshed and presented', async () => {
      await fixture.followupHead.started.promise;
      fixture.followupHead.released.resolve(); await fixture.followupHead.responded.promise; await frame();
    });
    Then("the dot clears through 14 rather than Bob's aggregate sequence 15", async () => { await absent(); await marker(14); });
  });

  Scenario('Known-identity responses cannot replace the head presentation boundary', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('an unfiltered refresh reads Alice 12 but its known-identity response already includes Alice 14', async () => {
      fixture.other = 12;
      fixture.rows = [entry({ other: 12 })];
      fixture.heldHead = gate(); fixture.headGate = fixture.heldHead;
      await invalidate(); await fixture.heldHead.started.promise;
      fixture.other = 14; fixture.rows = [entry({ other: 14, own: 15 })];
      fixture.followupHead = gate(); fixture.headGate = fixture.followupHead;
      // A reconnect independently refreshes the closed-capable summary while the feed operation is held.
      fixture.provider.emit('synced', { state: true });
      await releaseHead();
    });
    Then('the updated shared row is rendered but Alice 14 remains unseen beyond the head boundary', async () => {
      await expect.element(list()).toHaveTextContent('Edited the wiki text of Miles Davis');
      await shown(); await marker(12);
    });
  });

  Scenario('Filters and clearing controls never acknowledge hidden work before presentation', ({ Given, When, Then, And }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Bob selects the Movements filter', async () => { await screen.getByRole('combobox', { name: 'Change type', exact: true }).selectOptions('movement'); });
    And('Alice contributes sequence 12 to that same wiki while Changes is filtered', () => contribute());
    Then('the dot remains while the filtered feed has no matching wiki', async () => { await shown(); await marker(10); await expect.element(screen.getByText('No changes match these filters.', { exact: true })).toBeVisible(); });
    When('Bob closes and reopens the filtered reader', async () => { await handle().click(); await handle().click(); });
    Then('the filter remains active and Alice 12 remains unseen', async () => { await expect.element(screen.getByRole('combobox', { name: 'Change type', exact: true })).toHaveValue('movement'); await shown(); await marker(10); });
    When('Bob clears filters while the unfiltered head is held', async () => {
      fixture.heldHead = gate(); fixture.headGate = fixture.heldHead;
      await screen.getByRole('button', { name: 'Clear filters', exact: true }).click();
      await fixture.heldHead.started.promise;
    });
    Then('the unseen dot remains before the unfiltered head is presented', async () => { await shown(); await marker(10); });
    When('the current unfiltered head is released', releaseHead);
    Then("the shared wiki is presented and the dot clears through Alice's sequence 12", presented12);
  });

  Scenario('Restored older reading waits for New changes', ({ Given, When, Then, And }) => {
    Given('Bob has acknowledged a scrollable unfiltered history through sequence 10', async () => {
      const rows = Array.from({ length: 18 }, (_, index) => ({ ...entry({ other: 10, id: `01960000-0000-7000-8000-${String(index).padStart(12, '0')}` }), summary: `Edited the wiki text of reader concept ${index}` }));
      await setup(10, rows); await open(); await marker(10);
    });
    When('Bob scrolls into older activity and closes Changes', async () => {
      const container = scrollContainer();
      expect(container.scrollHeight).toBeGreaterThan(container.clientHeight);
      const row = list().element().children[8];
      container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top + 15;
      container.dispatchEvent(new Event('scroll')); await frame();
      fixture.anchor = { id: row.id, offset: row.getBoundingClientRect().top - container.getBoundingClientRect().top };
      await handle().click();
    });
    And('Alice contributes sequence 12 while the drawer is closed', () => contribute());
    And('Bob reopens the restored older reading position', open);
    Then('the older position and unseen dot remain with New changes available', async () => {
      await shown(); await marker(10); await expect.element(list()).toHaveAttribute('data-reading-mode', 'restored');
      const container = scrollContainer();
      const row = list().element().children.namedItem(fixture.anchor.id);
      expect(Math.abs(row.getBoundingClientRect().top - container.getBoundingClientRect().top - fixture.anchor.offset)).toBeLessThan(2);
      await expect.element(screen.getByRole('button', { name: 'New changes', exact: true })).toBeVisible();
    });
    When('Bob chooses New changes', async () => { await screen.getByRole('button', { name: 'New changes', exact: true }).click(); });
    Then('the reader returns to the physical top and acknowledges the presented head through 12', async () => { await expect.poll(() => scrollContainer().scrollTop).toBe(0); await absent(); await marker(12); });
  });

  Scenario('A hidden browser document does not acknowledge background refreshes', ({ Given, When, Then, And }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('the browser document becomes hidden', () => { vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange')); });
    And('Alice contributes sequence 12 while the latest drawer remains open', () => contribute());
    Then('Alice 12 remains unseen despite the background row refresh', async () => { await shown(); await marker(10); });
    When('the visible browser document presents that latest snapshot again', () => { vi.restoreAllMocks(); document.dispatchEvent(new Event('visibilitychange')); });
    Then("the shared wiki is presented and the dot clears through Alice's sequence 12", presented12);
  });

  Scenario('Document room and page recreation preserve the immutable browser marker', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Bob reloads with a new document provider and room generation for the same Music identity', remount);
    Then('Changes has no unseen dot and the drawer is closed', async () => { await absent(); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument(); await marker(10); });
    When('Alice contributes sequence 12 to that same wiki while Changes is closed', closedContribution);
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
  });

  Scenario('Independent browser storage does not inherit another browser\'s acknowledgment', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Bob opens Music in independent empty browser storage', async () => { fixture.originalStorage = { ...localStorage }; await cleanup(); localStorage.clear(); await mount(); });
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('Bob returns to the original browser storage without reading in the second browser', async () => {
      await cleanup(); localStorage.clear();
      for (const [key, value] of Object.entries(fixture.originalStorage)) localStorage.setItem(key, value);
      await mount();
    });
    Then('Changes has no unseen dot and the drawer is closed', async () => { await absent(); await marker(10); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument(); });
  });

  ScenarioOutline('Knowledgebase and account identity separate local markers', ({ Given, When, Then }, variables) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('the browser enters "<destination>" with retained other activity at 10', async () => {
      await cleanup();
      const account = variables.destination === "Alice's signed-in account" ? ALICE : BOB;
      fixture.kb = account === ALICE ? KB : OTHER_KB;
      fixture.account = account;
      fixture.slug = variables.destination === 'another knowledgebase' ? 'another-music' : 'music';
      fixture.rows = [entry({ kb: fixture.kb, other: account === ALICE ? 0 : 10, own: account === ALICE ? 10 : 0 })];
      fixture.other = 10;
      await mount();
    });
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('Bob returns to the original Music identity', async () => { await cleanup(); fixture.kb = KB; fixture.account = BOB; fixture.slug = 'music'; fixture.rows = [entry({ other: 10, own: 9 })]; await mount(); });
    Then('Changes has no unseen dot and the drawer is closed', async () => { await absent(); await marker(10); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument(); });
  });

  Scenario('Expiry and net-zero suppression remove orphaned dots', ({ Given, When, Then }) => {
    Given("Bob enters Music with Alice's retained contribution at sequence 12 and no local marker", () => setup());
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('the retained contribution disappears as a net-zero group', async () => { fixture.other = 0; fixture.rows = []; await invalidate(); });
    Then('Changes has no unseen dot and no reading marker has been stored', async () => { await absent(); await noMarker(); });
    When('another retained contribution appears just before its expiry', async () => {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(new Date('2026-11-11T12:01:00Z'));
      fixture.other = 14; fixture.expiry = '2026-11-11T12:01:01Z'; fixture.rows = [{ ...entry({ other: 14 }), expires_at: fixture.expiry }]; await invalidate();
    });
    Then('the newly retained contribution makes the unseen dot visible again', shown);
    When('its authoritative expiry deadline passes without another content action', async () => {
      fixture.other = 0; fixture.rows = []; fixture.expiry = null;
      await vi.advanceTimersByTimeAsync(1_000);
      await frame();
    });
    Then('expiry removes the unseen dot without creating a reading marker', async () => { await absent(); await noMarker(); });
  });

  Scenario('Hydration finalization reconstruction and old durable acceptance are not content', ({ Given, When, Then, And }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('the document is technically reconstructed and status and save acknowledgments advance without content', async () => {
      await closeIfOpen();
      fixture.ydoc.getMap('metadata').set('saved_sequence', 99);
      fixture.rows = fixture.rows.map((row) => ({ ...row, revision: 99, status: 'completed' }));
      fixture.provider.emit('synced', { state: true }); await invalidate();
    });
    Then('Changes has no unseen dot and the private marker is still 10', async () => { await absent(); await marker(10); });
    When('Alice contributes sequence 12 to that same wiki while Changes is closed', closedContribution);
    And("Bob's older durable acceptance and own sequence 13 arrive without another Alice edit", async () => {
      fixture.ydoc.getMap('metadata').set('saved_sequence', 9); await contribute(12, 13);
    });
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
  });

  Scenario('Access denial retires a held metadata response even after retry', ({ Given, When, Then }) => {
    Given("Bob enters Music with Alice's retained contribution at sequence 12 and no local marker", () => setup());
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('an older metadata response is held and the open feed denies current access', async () => {
      fixture.heldSummary = gate(); fixture.summaryGate = fixture.heldSummary;
      await invalidate(); await fixture.heldSummary.started.promise;
      fixture.feedStatus = 403; await handle().click();
    });
    Then('private rows and the unseen indicator are cleared', async () => { await expect.element(screen.getByRole('alert')).toBeVisible(); await absent(); await expect.element(list()).not.toBeInTheDocument(); });
    When('the pre-denial metadata succeeds and fresh same-credential authorization is still held', async () => {
      fixture.heldSummary.released.resolve(); await fixture.heldSummary.responded.promise; await frame();
      fixture.feedStatus = null; fixture.heldHead = gate(); fixture.headGate = fixture.heldHead;
      fixture.retrySummary = gate(); fixture.summaryGate = fixture.retrySummary;
      observePrivacy();
      await screen.getByRole('button', { name: 'Try again', exact: true }).click();
      await fixture.heldHead.started.promise; await frame();
    });
    Then('no private dot or row flashes before reauthorization', async () => { await absent(); await expect.element(list()).not.toBeInTheDocument(); expect(fixture.flashes).toEqual([]); await noMarker(); });
  });

  Scenario('Late metadata from a replaced account cannot reveal or acknowledge its activity', ({ Given, When, Then, And }) => {
    Given("Bob enters Music with Alice's retained contribution at sequence 12 and no local marker", () => setup());
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When("Bob's next metadata response is held and Alice signs into an empty authorized history", async () => {
      fixture.heldSummary = gate(); fixture.summaryGate = fixture.heldSummary;
      await invalidate(); await fixture.heldSummary.started.promise;
      fixture.other = 0; fixture.rows = []; installIdentity(KB, ALICE); await frame();
    });
    And("Bob's old metadata response finally succeeds", async () => { fixture.heldSummary.released.resolve(); await fixture.heldSummary.responded.promise; await frame(); });
    Then('Alice sees no unseen dot or Bob history and has no inherited reading marker', async () => { await absent(); await expect.element(list()).not.toBeInTheDocument(); await noMarker(); });
  });

  Scenario('Unavailable metadata cannot manufacture a successful acknowledgment', ({ Given, When, Then }) => {
    Given("Bob enters Music with Alice's retained contribution at sequence 12 and no local marker", () => setup());
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('metadata and the requested head become unavailable', async () => { fixture.summaryStatus = 503; fixture.feedStatus = 503; await invalidate(); await handle().click(); });
    Then('the previous unseen dot remains with a retryable feed error and no reading marker', async () => { await shown(); await expect.element(screen.getByRole('button', { name: 'Try again', exact: true })).toBeVisible(); await noMarker(); });
  });

  Scenario('Corrupt and unavailable local storage cannot acknowledge unseen retained work', ({ Given, When, Then }) => {
    Given("Bob enters Music with corrupt browser markers and Alice's retained contribution", () => setup(12, [entry()], { corrupt: true }));
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('browser marker writes fail and Bob reads the latest unfiltered Changes', async () => {
      const original = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function setItem(key, value) {
        if (key.startsWith(ACK_PREFIX)) throw new DOMException('Blocked storage', 'QuotaExceededError');
        return original.call(this, key, value);
      });
      await open();
    });
    Then('the rendered activity clears the in-memory dot without claiming a persisted marker', async () => { await absent(); expect(localStorage.getItem(markerKey())).toBe('{"sequence":"999999"}'); });
    When('Bob reloads after browser marker storage becomes available again', async () => { vi.restoreAllMocks(); await remount(); });
    Then('the unpersisted acknowledgment leaves collaborator activity unseen after reload', shown);
  });

  Scenario('Same-browser notifications cannot rewind the private acknowledgment', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Alice contributes sequence 12 to that same wiki while Changes is closed', closedContribution);
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('another tab of this browser acknowledges 12 for the same immutable identity', async () => {
      localStorage.setItem(markerKey(), '12');
      window.dispatchEvent(new StorageEvent('storage', { key: markerKey(), oldValue: '10', newValue: '12', storageArea: localStorage }));
      await frame();
    });
    Then('Changes has no unseen dot without opening the drawer', async () => { await absent(); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument(); });
    When('an unrelated account storage notification and an older head at 10 arrive', async () => {
      localStorage.setItem(markerKey(KB, ALICE), '999');
      window.dispatchEvent(new StorageEvent('storage', { key: markerKey(KB, ALICE), newValue: '999', storageArea: localStorage }));
      fixture.rows = [entry({ other: 10 })]; fixture.other = 10;
      await open();
    });
    Then('the private marker remains at 12 and Alice 14 can still become unseen', async () => {
      await marker(12); await absent();
      await closeIfOpen(); await contribute(14); await shown();
    });
  });

  Scenario('A concurrent older same-key write cannot survive a closed browser reload', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Alice contributes sequence 12 and another browser tab acknowledges it', async () => {
      await closedContribution();
      localStorage.setItem(markerKey(), '12');
      window.dispatchEvent(new StorageEvent('storage', { key: markerKey(), oldValue: '10', newValue: '12', storageArea: localStorage }));
      await frame();
    });
    Then('the closed Changes handle has no unseen dot through sequence 12', async () => {
      await absent(); await marker(12); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument();
    });
    When('a concurrent browser tab writes acknowledgment 11 to the same identity key', async () => {
      localStorage.setItem(markerKey(), '11');
      window.dispatchEvent(new StorageEvent('storage', { key: markerKey(), oldValue: '12', newValue: '11', storageArea: localStorage }));
      await frame();
    });
    Then('the browser repairs the persisted acknowledgment to 12 without opening Changes', async () => {
      await marker(12); await absent(); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument();
    });
    When('Bob reloads the closed browser on the same retained sequence 12', remount);
    Then('the repaired acknowledgment survives without a fresh unseen dot', async () => { await marker(12); await absent(); });
    When('Alice contributes sequence 14 after that closed reload', () => contribute(14));
    Then('the later collaborator contribution has an unseen dot again', shown);
  });

  Scenario('Same-account credential renewal preserves known unseen activity during an outage', ({ Given, When, Then }) => {
    Given('Bob has acknowledged a shared wiki through sequence 10', sharedSeen);
    When('Alice contributes sequence 12 to that same wiki while Changes is closed', closedContribution);
    Then('Changes has a subtle accessible unseen dot without a numeric count', shown);
    When('Bob renews same-account credentials while the new metadata request is held unavailable', async () => {
      fixture.renewal = gate(); fixture.summaryGate = fixture.renewal; fixture.summaryStatus = 503;
      const previousToken = getStoredUserToken();
      vi.setSystemTime(new Date('2026-11-11T12:01:01Z'));
      installIdentity(KB, BOB);
      expect(getStoredUserToken()).not.toBe(previousToken);
      await fixture.renewal.started.promise;
    });
    Then('the known unseen dot remains during same-account credential revalidation', async () => { await shown(); await marker(10); });
    When('the renewed metadata request completes with HTTP 503', async () => {
      fixture.renewal.released.resolve(); await fixture.renewal.responded.promise; await frame();
    });
    Then('the outage leaves Alice 12 unseen and acknowledgment 10 unchanged', async () => { await shown(); await marker(10); });
  });

  Scenario('An invalidation burst cannot starve an available metadata response', ({ Given, When, Then, And }) => {
    Given('Bob enters Music with no retained other activity', () => setup(0, []));
    When('the metadata read for Alice 12 is held', async () => {
      fixture.firstMetadata = gate(); fixture.summaryGate = fixture.firstMetadata;
      fixture.other = 12; fixture.rows = [entry({ other: 12 })];
      await invalidate(); await fixture.firstMetadata.started.promise;
    });
    And('newer Alice 14 invalidations arrive while all subsequent metadata responses are held', async () => {
      fixture.followingMetadata = gate(); fixture.summaryBarrier = fixture.followingMetadata;
      fixture.other = 14; fixture.rows = [entry({ other: 14 })];
      await invalidate(); await invalidate(); await invalidate();
    });
    And('the first metadata response for Alice 12 completes', async () => {
      fixture.firstMetadata.released.resolve(); await fixture.firstMetadata.responded.promise; await frame();
    });
    Then('the closed Changes dot shows the available collaborator activity before the next response', async () => {
      await shown(); await noMarker(); await expect.element(screen.getByRole('complementary')).not.toBeInTheDocument();
    });
    When('the following metadata response for Alice 14 completes', async () => {
      await fixture.followingMetadata.started.promise;
      fixture.followingMetadata.released.resolve(); await fixture.followingMetadata.responded.promise; await frame();
    });
    Then('collaborator activity remains unseen without a drawer presentation or stored marker', async () => { await shown(); await noMarker(); });
  });
});
