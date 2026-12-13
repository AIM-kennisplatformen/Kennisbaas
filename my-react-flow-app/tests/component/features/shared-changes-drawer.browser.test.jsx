import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore } from 'jotai';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { userEvent } from 'vitest/browser';
import { beforeEach, expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';

import { SharedDrawer } from '@/components/SharedDrawer';
import { YjsContext } from '@/contexts/YjsContext';
import { initializeEntitiesAtom, unfinishedCountAtom } from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom, schemaReadinessAtom } from '@/store/schemaAtom';
import { clearStoredUserToken, CURRENT_ENTRY_STORAGE_KEY, getStoredUserToken, setCurrentEntry } from '@/utils/authSession';
import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { readGraphRecord, replaceGraphType } from '@/yjs/graphRecords';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./shared-changes-drawer.feature');
const KB_ID = '08c99e60-4aa7-411a-b362-7e3fdfb71270';
const TEAM_ID = 'e11cd96d-ff85-4f74-b849-e94667021270';
const ALICE_ID = '1f50f919-6ef8-4673-b20e-21b92e311271';
const BOB_ID = 'b737b10e-cb07-43ef-9a32-a644f1cb1272';
const MILES_ID = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
const NINA_ID = '8e7b41f6-20e6-4053-8655-f9fe96b21270';
const ARROW_ID = '01960000-0000-7000-8000-000000000002';
const CONTRAST_CONCEPT_ID = 'bdf34eef-d334-472d-8ef1-7f4578091270';
const CONTRAST_ARROW_ID = '01960000-0000-7000-8000-000000000003';
const CONTENT_AT = '2026-11-08T12:00:00Z';
const LATEST_CONTENT_AT = '2026-11-08T12:00:20Z';
const LONG_OLD_LABEL = `Miles Davis — ${'a detailed historical artist name '.repeat(8).trim()}`;
const LONG_NEW_LABEL = `Miles Dewey Davis — ${'an updated artist and collaboration name '.repeat(8).trim()}`;
const retainedFeed = {
  kb_id: KB_ID,
  revision: 7,
  items: [{
    group_id: 'dd6a4cac-2c90-48fc-9d8f-a694fef31270', kb_id: KB_ID,
    category: 'movement', command_kind: 'move',
    targets: [{ object_id: MILES_ID, object_kind: 'concept', label: 'Miles Davis' }],
    contributors: [{
      user_id: ALICE_ID, name: 'Alice Vermeer', avatar: { initials: 'Al', color: '#14B8A6' },
      first_content_at: CONTENT_AT, latest_content_at: CONTENT_AT, last_content_sequence: 5,
    }],
    summary: 'Moved Miles Davis',
    details: { changes: [{
      object_id: MILES_ID, object_kind: 'concept', label: 'Miles Davis', property: 'position',
      before: { x: 12, y: 34 }, after: { x: 37, y: 25 }, displacement: { x: 25, y: -9 },
    }] },
    first_content_at: CONTENT_AT, latest_content_at: CONTENT_AT, content_sequence: 5,
    revision: 7, status: 'completed', expires_at: '2027-02-06T12:00:00Z',
  }],
  next_cursor: null,
};

function groupedMovement(values) {
  const original = retainedFeed.items[0];
  return { ...retainedFeed, items: [{
    ...original,
    latest_content_at: LATEST_CONTENT_AT,
    expires_at: '2027-02-06T12:00:20Z',
    contributors: original.contributors.map((contributor) => ({ ...contributor, latest_content_at: LATEST_CONTENT_AT })),
    details: { changes: [{ ...original.details.changes[0], ...values }] },
  }] };
}

function selectedMovementFeed(action, partial = false, count = 2) {
  const changes = [
    { object_id: MILES_ID, object_kind: 'concept', label: 'Miles Davis', property: 'position',
      before: { x: 12, y: 34 }, after: { x: 37, y: 25 }, displacement: { x: 25, y: -9 } },
    { object_id: NINA_ID, object_kind: 'concept', label: 'Nina Simone', property: 'position',
      before: { x: 100, y: 34 }, after: { x: 125, y: 40 }, displacement: { x: 25, y: 6 } },
    { object_id: CONTRAST_CONCEPT_ID, object_kind: 'concept', label: 'John Coltrane', property: 'position',
      before: { x: -15, y: 50 }, after: { x: 10, y: 41 }, displacement: { x: 25, y: -9 } },
  ].slice(partial ? 1 : 0, count);
  return { ...retainedFeed, items: [{
    ...retainedFeed.items[0], category: action, command_kind: action === 'layout' ? 'layout' : 'move',
    summary: partial ? 'Moved Nina Simone' : `${action === 'layout' ? 'Laid out' : 'Moved'} ${changes.length} concepts`,
    targets: changes.map(({ object_id, object_kind, label }) => ({ object_id, object_kind, label })),
    details: { changes },
  }] };
}

function conceptRenameFeed(before, after) {
  return { ...retainedFeed, items: [{
    ...retainedFeed.items[0], category: 'rename', command_kind: 'set-field',
    targets: [{ object_id: MILES_ID, object_kind: 'concept', label: before }],
    summary: `Renamed ${before}`,
    details: { changes: [{
      object_id: MILES_ID, object_kind: 'concept', label: before, property: 'label', before, after,
    }] },
  }] };
}

function arrowRenameFeed(property, before, after) {
  const feed = conceptRenameFeed(before, after);
  const original = feed.items[0];
  return { ...feed, items: [{
    ...original,
    targets: [{ object_id: ARROW_ID, object_kind: 'arrow', label: before }],
    details: { changes: [{ ...original.details.changes[0], object_id: ARROW_ID, object_kind: 'arrow', property }] },
  }] };
}

const LONG_OLD_PROPERTY = `Alton, Illinois. ${'Recorded birthplace details before correction. '.repeat(8).trim()}`;
const LONG_NEW_PROPERTY = `Alton, Madison County, Illinois. ${'Verified birthplace details after correction. '.repeat(8).trim()}`;
const LONG_OLD_SECOND_PROPERTY = `Miles. ${'Previous full legal name details. '.repeat(8).trim()}`;
const LONG_NEW_SECOND_PROPERTY = `Miles Dewey Davis III. ${'Corrected full legal name details. '.repeat(8).trim()}`;

function propertyFeed(category, changes, arrow = false) {
  const object_id = arrow ? ARROW_ID : MILES_ID;
  const object_kind = arrow ? 'arrow' : 'concept';
  const label = arrow ? 'performs with' : 'Miles Davis';
  return { ...retainedFeed, items: [{
    ...retainedFeed.items[0], category, command_kind: 'set-field',
    targets: [{ object_id, object_kind, label }],
    summary: `${category === 'type-change' ? 'Changed type of' : category === 'direction' ? 'Changed direction of' : 'Updated'} ${label}`,
    details: {
      action_id: '749e3811-83ad-4fe5-8394-c44f60d71300', command_id: 'e66d45ee-ef6f-49ad-895f-1e0a702a1300', target_ids: [object_id],
      changes: changes.map((change) => ({ object_id, object_kind, label, ...change })),
    },
  }] };
}

const CREATED_ID = '4e85aac7-87c8-4431-9ce4-5ed5e8021290';
const CREATED_ARROW_ID = '80e452c0-c85d-4df8-b71c-468d56021290';
const HISTORICAL_CONCEPT = {
  concept_uuid: CREATED_ID, type_name: 'musician', label: 'Nina Simone',
  description: 'A different artist with the same label.', birth_year: 1926,
  position_x: 200, position_y: -34, is_unplaced: true,
};
const HISTORICAL_ARROW = {
  arrow_uuid: CREATED_ARROW_ID, type_name: 'generic_arrow',
  source_concept_uuid: MILES_ID, target_concept_uuid: CREATED_ID,
  label_forward: 'records with', label_backward: 'recorded alongside',
  description: 'One intentional related-concept creation.', flipped_direction: false,
};

function lifecycleFeed(deleted = false, unavailable = deleted) {
  const targets = [
    { object_id: CREATED_ID, object_kind: 'concept', label: 'Nina Simone' },
    { object_id: CREATED_ARROW_ID, object_kind: 'arrow', label: 'records with' },
    ...(deleted ? [{ object_id: CREATED_ID, object_kind: 'wiki', label: 'Nina Simone' }] : []),
  ];
  return { ...retainedFeed, items: [{
    ...retainedFeed.items[0], category: deleted ? 'deletion' : 'creation', command_kind: deleted ? 'delete' : 'create',
    summary: deleted ? 'Deleted Nina Simone and connected content' : 'Created Nina Simone and an arrow',
    targets, target_availability: targets.map(({ object_id, object_kind }) => ({ object_id, object_kind, available: !unavailable })),
    details: {
      action_id: '22b56b56-71d5-4daf-974e-df624b671290', command_id: 'a73caa9a-ce2a-4601-a518-f7f389ab1290',
      target_ids: deleted ? [CREATED_ID] : [CREATED_ID, CREATED_ARROW_ID],
      changes: [
        { object_id: CREATED_ID, object_kind: 'concept', label: 'Nina Simone', property: 'record',
          before: deleted ? HISTORICAL_CONCEPT : null, after: deleted ? null : HISTORICAL_CONCEPT },
        { object_id: CREATED_ARROW_ID, object_kind: 'arrow', label: 'records with', property: 'record',
          before: deleted ? HISTORICAL_ARROW : null, after: deleted ? null : HISTORICAL_ARROW },
      ],
    },
  }] };
}

function largeEditFeed(category, conceptCount, arrowCount) {
  const targets = [
    ...Array.from({ length: conceptCount }, (_, index) => ({
      object_id: `01960000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`,
      object_kind: 'concept', label: `Historical concept ${index + 1}`,
    })),
    ...Array.from({ length: arrowCount }, (_, index) => ({
      object_id: `01960000-0000-7000-9000-${String(index + 1).padStart(12, '0')}`,
      object_kind: 'arrow', label: `Historical arrow ${index + 1}`,
    })),
  ];
  const changes = targets.map((target) => {
    if (category === 'creation' || category === 'deletion') {
      const record = { label: target.label, description: 'Retained record details.' };
      return { ...target, property: 'record', before: category === 'deletion' ? record : null,
        after: category === 'creation' ? record : null };
    }
    if (category === 'rename') return { ...target, property: 'label_forward', before: target.label, after: `${target.label} renamed` };
    if (category === 'direction') return { ...target, property: 'flipped_direction', before: false, after: true };
    if (category === 'type-change') return { ...target, property: 'typed', before: { type_name: 'musician' }, after: { type_name: 'band' } };
    return { ...target, property: 'description', before: 'Earlier description', after: 'Updated description' };
  });
  const verbs = { creation: 'Created', deletion: 'Deleted', property: 'Updated',
    'type-change': 'Changed type of', direction: 'Changed direction of', rename: 'Renamed' };
  return { ...retainedFeed, items: [{ ...retainedFeed.items[0], category,
    summary: `${verbs[category]} several objects`, targets, details: { changes } }] };
}

function wikiFeed(shared = true) {
  const original = retainedFeed.items[0];
  return { ...retainedFeed, revision: shared ? 9 : 8, items: [{
    ...original, category: 'wiki', command_kind: 'wiki-edit',
    targets: [{ object_id: MILES_ID, object_kind: 'wiki', label: 'Miles Davis' }],
    summary: 'Edited the wiki text of Miles Davis', details: {},
    contributors: [original.contributors[0], ...(shared ? [{
      user_id: BOB_ID, name: 'Bob Jansen', avatar: { initials: 'Bo', color: '#FF6B6B' },
      first_content_at: LATEST_CONTENT_AT, latest_content_at: LATEST_CONTENT_AT, last_content_sequence: 6,
    }] : [])],
    latest_content_at: shared ? LATEST_CONTENT_AT : CONTENT_AT,
    content_sequence: shared ? 6 : 5, revision: shared ? 9 : 8,
  }] };
}

async function noWikiComparisonOrSession() {
  await expect.element(lifecycleRow()).not.toHaveTextContent(/\b(?:active|completed|words? added|words? removed|before|after|sha256)\b/i);
  await expect.element(screen.getByRole('button', { name: /compare|diff|restore|undo|redo/i })).not.toBeInTheDocument();
  await expect.element(lifecycleRow()).not.toHaveTextContent(/A jazz trumpeter|wiki_content|[a-f0-9]{64}/);
  await expect.element(screen.getByRole('textbox')).not.toBeInTheDocument();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
}

const lifecycleRow = () => screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem');

function detailValue(scope, label) {
  const terms = [...scope.querySelectorAll('dt')].filter((term) => term.textContent === label);
  expect(terms).toHaveLength(1);
  const value = terms[0].nextElementSibling;
  expect(value?.tagName).toBe('DD');
  return value;
}

async function savedDetail(scope, label, expected) {
  const value = detailValue(scope, label);
  await expect.element(value).toBeVisible();
  expect(value.textContent).toEqual(expected);
}

const lifecycleSection = (kind) => lifecycleRow().element().querySelector(`section[data-object-kind="${kind.toLowerCase()}"]`);
const propertySection = (label) => lifecycleRow().getByText(label, { exact: true }).element().parentElement;
const positionSection = (id) => lifecycleRow().element().querySelector(`section[data-change-target-id="${id}"]`);

async function savedCreationDetails() {
  const concept = lifecycleSection('Concept');
  await savedDetail(concept, 'Type', expect.stringMatching(/^musician$/i));
  await savedDetail(concept, 'Description', 'A different artist with the same label.');
  await savedDetail(concept, 'Birth Year', '1926');
  await savedDetail(concept, 'Position X', '200');
  await savedDetail(concept, 'Position Y', '-34');
  await savedDetail(concept, 'Unplaced', 'Yes');
  const arrow = lifecycleSection('Arrow');
  await savedDetail(arrow, 'Type', expect.stringMatching(/^generic arrow$/i));
  await savedDetail(arrow, 'Backward label', 'recorded alongside');
  await savedDetail(arrow, 'Description', 'One intentional related-concept creation.');
  await savedDetail(arrow, 'Flipped direction', 'No');
}

async function availabilitySavedDetails(category) {
  if (category === 'creation') await savedCreationDetails();
  else if (category === 'rename') {
    await savedDetail(lifecycleRow().element(), 'Before', 'Miles Davis');
    await savedDetail(lifecycleRow().element(), 'After', 'Miles Dewey Davis');
  } else {
    const concept = positionSection(MILES_ID);
    await savedDetail(concept, 'Before', '(12, 34)');
    await savedDetail(concept, 'After', '(37, 25)');
    await savedDetail(concept, 'Net movement', expect.stringMatching(/^\(\+?25, -9\)$/));
  }
  expect(lifecycleRow().element().querySelector('time').dateTime).toBe(LATEST_CONTENT_AT);
}

async function expandLifecycle() {
  await lifecycleRow().getByRole('button', { expanded: false }).click();
}

async function noRestorationOrSelection() {
  expect(onSelectNode).not.toHaveBeenCalled();
  await expect.element(screen.getByRole('button', { name: /undo|redo|restore/i })).not.toBeInTheDocument();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
}

async function readableArrowRename(direction) {
  const row = screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem');
  await row.getByRole('button', { expanded: false }).click();
  await expect.element(row).toHaveTextContent(new RegExp(direction, 'i'));
  await expect.element(row).toHaveTextContent('works with');
  await expect.element(row.getByText('collaborates with', { exact: true })).toBeVisible();
}
let screen;
let onSelectNode;
let fixtureToken = null;
let fixtureFeed = retainedFeed;
let fixtureProvider;
let fixtureKnownReads = 0;
let availabilityOriginal;

function filteredFixtureItems(request, items) {
  const search = new URL(request.url).searchParams;
  return items.filter((entry) => (!search.get('contributor_id') || entry.contributors.some((actor) => actor.user_id === search.get('contributor_id')))
    && (!search.get('category') || entry.category === search.get('category')));
}
function fixtureOtherSequence() {
  return Math.max(0, ...fixtureFeed.items.flatMap((entry) => entry.contributors.filter((actor) => actor.user_id !== BOB_ID).map((actor) => actor.last_content_sequence)));
}
function installMemberHandlers() {
  const token = fixtureToken;
  const feed = fixtureFeed;
  if (!token) return;
  mswWorker.use(
    http.get('*/auth/me', ({ request }) => {
      if (request.headers.get('Authorization') !== `Bearer ${token}`) return new HttpResponse(null, { status: 401 });
      return HttpResponse.json({ user_id: BOB_ID, email: 'bob@example.com', name: 'Bob Jansen', is_admin: false });
    }),
    http.get('*/schema/knowledgebases/music/concept-types', ({ request }) => {
      if (request.headers.get('Authorization') !== `Bearer ${token}`
        || new URL(request.url).searchParams.get('team_id') !== TEAM_ID) return new HttpResponse(null, { status: 403 });
      return HttpResponse.json({
        ...musicSchema, graph_subset_field: null,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
      });
    }),
    http.get('*/knowledgebases/music/changes/summary', ({ request }) => {
      if (request.headers.get('Authorization') !== `Bearer ${token}`) return new HttpResponse(null, { status: 401 });
      return HttpResponse.json({ kb_id: KB_ID, account_id: BOB_ID, revision: fixtureFeed.revision,
        latest_other_content_sequence: fixtureOtherSequence(), next_expiry_at: null });
    }),
    http.get('*/knowledgebases/music/changes', ({ request }) => {
      if (request.headers.get('Authorization') !== `Bearer ${token}`) return new HttpResponse(null, { status: 401 });
      return HttpResponse.json({ ...feed, items: filteredFixtureItems(request, feed.items),
        head_snapshot: new URL(request.url).searchParams.size ? null : { account_id: BOB_ID, latest_other_content_sequence: fixtureOtherSequence() } });
    }),
    http.get('*/knowledgebases/music/changes/filters', ({ request }) => {
      if (request.headers.get('Authorization') !== `Bearer ${token}`) return new HttpResponse(null, { status: 401 });
      const contributors = new Map();
      for (const entry of fixtureFeed.items) for (const actor of entry.contributors) contributors.set(actor.user_id,
        { user_id: actor.user_id, name: actor.name, avatar: actor.avatar });
      return HttpResponse.json({ kb_id: KB_ID, revision: fixtureFeed.revision, contributors: [...contributors.values()],
        categories: [...new Set(fixtureFeed.items.map((entry) => entry.category))].sort() });
    }),
    http.get('*/knowledgebases/music/changes/entries', ({ request }) => {
      if (request.headers.get('Authorization') !== `Bearer ${token}`) return new HttpResponse(null, { status: 401 });
      fixtureKnownReads += 1;
      const ids = new URL(request.url).searchParams.getAll('group_ids');
      const items = filteredFixtureItems(request, fixtureFeed.items).filter((entry) => ids.includes(entry.group_id));
      return HttpResponse.json({ kb_id: KB_ID, revision: fixtureFeed.revision,
        items, missing_ids: ids.filter((id) => !items.some((entry) => entry.group_id === id)) });
    }),
  );
}

// Cucumber executes each step as a Vitest test; setup resets MSW after each one.
beforeEach(installMemberHandlers);

async function openWorkspace(includeUnfinished, feed = retainedFeed, { searchBox = false } = {}) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
  installComponentSession({ userId: BOB_ID, email: 'bob@example.com', name: 'Bob Jansen', isAdmin: false });
  fixtureToken = getStoredUserToken();
  fixtureFeed = feed;
  const listeners = new Map();
  fixtureProvider = {
    on(event, callback) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(callback); },
    off(event, callback) { listeners.get(event)?.delete(callback); },
    emit(event, message) { for (const callback of listeners.get(event) ?? []) callback(message); },
  };
  fixtureKnownReads = 0;
  setCurrentEntry({ kbId: KB_ID, accountId: BOB_ID, kbSlug: 'music', kbName: 'Music', teamId: TEAM_ID, teamName: 'Curators' });
  installMemberHandlers();
  const schemaContext = { kbId: KB_ID, accountId: BOB_ID, kbSlug: 'music', teamId: TEAM_ID };
  const entities = [{
    concept_uuid: MILES_ID, type_name: 'musician', label: 'Miles Davis — current title',
    birth_year: 1926, birth_place: 'Alton, Illinois', has_wiki: true,
    position_x: 901, position_y: -502,
  }];
  if (includeUnfinished) entities.push({
    concept_uuid: NINA_ID, type_name: 'musician', label: 'Nina Simone',
    birth_year: 1933, birth_place: 'Tryon, North Carolina', has_wiki: false,
    position_x: 100, position_y: 134,
  });
  if (searchBox) {
    screen = await render(
      <MemoryRouter initialEntries={[`/music/editor?team_id=${TEAM_ID}`]}>
        <GraphWorkspace searchBox initialEntities={entities} initialEdges={[]} initialOpenId={null} schemaContext={schemaContext} />
      </MemoryRouter>,
    );
    return;
  }
  const store = createStore();
  store.set(activeKnowledgebaseContextAtom, schemaContext);
  store.set(initializeEntitiesAtom, { entities, relationships: [], edges: [] });
  onSelectNode = vi.fn();
  screen = await render(
    <MemoryRouter initialEntries={[`/music/editor?team_id=${TEAM_ID}`]}>
      <Provider store={store}><YjsContext.Provider value={{ provider: fixtureProvider, roomGeneration: 'lifecycle-component-generation' }}><SharedDrawer onSelectNode={onSelectNode} /></YjsContext.Provider></Provider>
    </MemoryRouter>,
  );
  await expect.poll(() => store.get(schemaReadinessAtom).ready).toBe(true);
  expect(store.get(unfinishedCountAtom)).toBe(includeUnfinished ? 1 : 0);
}

const changesHandle = () => screen.getByRole('button', { name: 'Changes', exact: true });
const todoHandle = () => screen.getByRole('button', { name: /^(?:\d+ todos|Hide todo list)$/i });
async function onlyChangesOpen() {
  await expect.element(screen.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'Unfinished items', exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole('complementary').elements()).toHaveLength(1);
  await expect.element(screen.getByRole('list', { name: 'Retained changes', exact: true })).toBeVisible();
}
const drawerClosed = () => expect.element(screen.getByRole('complementary')).not.toBeInTheDocument();


let navigationFixture;
const navigationFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const captureNavigationDocument = (document) => { navigationFixture.document = document; };
function currentWikiContent(value) {
  if (value instanceof Y.XmlText) return { text: value.toDelta() };
  return { type: value.nodeName, attributes: value.getAttributes(), children: value.toArray().map(currentWikiContent) };
}
function currentContent() {
  const document = navigationFixture.document;
  return {
    concepts: [...document.getMap('entities').values()].map(readGraphRecord),
    arrows: [...document.getMap('edges').values()].map(readGraphRecord),
    wikis: document.getMap('wikis').toJSON(),
    articles: Object.fromEntries([...document.share.keys()].filter((name) => name.startsWith('wiki-root-')).sort()
      .map((name) => [name, currentWikiContent(document.getXmlElement(name))])),
  };
}
function navigationSurface() {
  return <MemoryRouter initialEntries={['/music/editor']}><GraphWorkspace {...navigationFixture.props} /></MemoryRouter>;
}
async function openNavigation(kind = 'concept', { blocked = false, bulk = false, unavailable = null, history = null, selectedId = NINA_ID } = {}) {
  const feed = history ?? (bulk ? selectedMovementFeed('movement') : kind === 'wiki' ? wikiFeed()
    : kind === 'arrow' ? arrowRenameFeed('label_backward', 'works with', 'collaborates with') : structuredClone(retainedFeed));
  feed.items[0].target_availability ??= feed.items[0].targets.map((target) => ({ ...target,
    available: unavailable !== 'deleted' && unavailable !== 'inaccessible' }));
  await openWorkspace(false, feed);
  await cleanup();
  navigationFixture = {
    kind, feed,
    props: {
      initialEntities: [{ concept_uuid: MILES_ID, type_name: 'musician', label: 'Miles Davis — current title',
        birth_year: 1926, birth_place: 'Alton', has_wiki: true, position_x: 40, position_y: 60 },
      { concept_uuid: NINA_ID, type_name: 'musician', label: 'Nina Simone', birth_year: 1933,
        birth_place: 'Tryon', has_wiki: true, position_x: 320, position_y: 180 },
      ...(kind === 'arrow' ? [{ concept_uuid: CONTRAST_CONCEPT_ID, type_name: 'musician', label: 'John Coltrane',
        birth_year: 1926, birth_place: 'Hamlet', has_wiki: false, position_x: 600, position_y: 80 }] : [])],
      initialEdges: [{ arrow_uuid: ARROW_ID, type_name: 'generic_arrow', source_concept_uuid: MILES_ID,
        target_concept_uuid: NINA_ID, label_forward: 'current forward label', label_backward: 'current backward label', flipped_direction: false },
      ...(kind === 'arrow' ? [{ arrow_uuid: CONTRAST_ARROW_ID, type_name: 'generic_arrow', source_concept_uuid: NINA_ID,
        target_concept_uuid: CONTRAST_CONCEPT_ID, label_forward: 'performs with', label_backward: '', flipped_direction: false }] : [])],
      initialWiki: '# Current article\n\nSaved present-day text.', realSharedDrawer: true, realDetailPanel: true,
      schemaContext: { kbId: KB_ID, accountId: BOB_ID, kbSlug: 'music', teamId: TEAM_ID },
      editingState: blocked ? CollaborationEditing.BLOCKED : CollaborationEditing.ENABLED,
      onDocumentReady: captureNavigationDocument,
    },
  };
  if (unavailable) {
    const target = feed.items[0].targets[0];
    target.object_id = unavailable === 'inaccessible' ? MILES_ID : 'missing-historical-concept';
    target.label = 'Miles Davis — current title';
    feed.items[0].details.changes[0] = { ...feed.items[0].details.changes[0], ...target };
    feed.items[0].target_availability = [{ ...target, available: unavailable === 'outside the visible projection' }];
    fixtureFeed = feed;
    installMemberHandlers();
  }
  screen = await render(navigationSurface());
  await expect.element(screen.getByTestId(`rf__node-${NINA_ID}`)).toBeVisible();
  await screen.getByTestId(`rf__node-${selectedId}`).click();
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', selectedId);
  await navigationFrame();
  navigationFixture.before = currentContent();
}
async function expandNavigation() {
  if (navigationFixture.kind === 'wiki') await expect.element(lifecycleRow().getByRole('button', { expanded: false })).not.toBeInTheDocument();
  else await lifecycleRow().getByRole('button', { expanded: false }).click();
}
const goToObject = () => lifecycleRow().getByRole('link');
async function unchangedContent() {
  await navigationFrame();
  expect(currentContent()).toEqual(navigationFixture.before);
}
async function currentConceptRevealed() {
  await drawerClosed();
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', MILES_ID);
  await expect.element(screen.getByTestId(`rf__node-${MILES_ID}`)).toHaveClass(/selected/);
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveTextContent('Miles Davis — current title');
}

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    await cleanup();
    clearStoredUserToken();
    window.sessionStorage.removeItem(CURRENT_ENTRY_STORAGE_KEY);
    fixtureToken = null;
    fixtureFeed = retainedFeed;
    vi.useRealTimers();
  });

  Scenario('Drawer actions show a hand pointer, unlike the backdrop and query field', ({ Given, When, Then }) => {
    const searchHandle = () => screen.getByRole('button', { name: 'Search and filter', exact: true });
    const searchInput = () => screen.getByRole('combobox', { name: 'Search or filter the map', exact: true });
    const button = (name) => screen.getByRole('button', { name, exact: true });
    const expectHand = async (control) => {
      await control.hover();
      expect(getComputedStyle(control.element()).cursor).toBe('pointer');
    };

    Given('all three drawer tabs are available with unfinished concepts and retained changes', () => openWorkspace(true, retainedFeed, { searchBox: true }));
    When('I open Todo', () => todoHandle().click());
    Then('the tabs and Todo actions show a hand pointer, but the backdrop does not', async () => {
      await expectHand(todoHandle());
      await expectHand(changesHandle());
      await expectHand(searchHandle());
      await expectHand(button('Nina Simone'));
      await expectHand(button('Does not have a wiki article yet'));
      const backdrop = button('Close drawer');
      const bounds = backdrop.element().getBoundingClientRect();
      const panel = screen.getByRole('complementary').element().getBoundingClientRect();
      await backdrop.hover({ position: { x: (panel.right + bounds.right) / 2 - bounds.left, y: bounds.height / 2 } });
      expect(getComputedStyle(backdrop.element()).cursor).not.toBe('pointer');
    });
    When('I switch to Changes', () => changesHandle().click());
    Then('the Changes filters and detail control show a hand pointer', async () => {
      await expectHand(screen.getByText('Contributor', { exact: true }));
      await expectHand(screen.getByRole('combobox', { name: 'Contributor', exact: true }));
      await expectHand(screen.getByRole('combobox', { name: 'Change type', exact: true }));
      await expectHand(screen.getByRole('list', { name: 'Retained changes' }).getByRole('button', { expanded: false }));
    });
    When('I search for "Nina"', async () => {
      await searchHandle().click();
      await searchInput().fill('Nina');
      await userEvent.keyboard('{Escape}');
    });
    Then('the Search actions and result show a hand pointer, but the query field shows an I-beam', async () => {
      await expectHand(button('Hide search'));
      await expectHand(button('Clear the search'));
      await expectHand(button('Select'));
      await expectHand(button('Filter'));
      await expectHand(screen.getByRole('list', { name: 'Matches', exact: true }).getByRole('button', { name: 'Nina Simone', exact: true }));
      await searchInput().hover();
      expect(getComputedStyle(searchInput().element()).cursor).toBe('text');
    });
  });

  ScenarioOutline('Hovering the tab-side third reveals an overlapped item', ({ Given, When, Then, And }, variables) => {
    let item;
    let scroller;
    let original;
    const activeHandle = () => variables.panel === 'Todo' ? todoHandle() : changesHandle();
    const otherHandle = () => variables.panel === 'Todo' ? changesHandle() : todoHandle();
    const contentRect = () => item.firstElementChild.getBoundingClientRect();
    const move = (fraction, handle = activeHandle()) => {
      const row = item.getBoundingClientRect();
      const tab = handle.element().getBoundingClientRect();
      window.dispatchEvent(new PointerEvent('pointermove', {
        pointerType: 'mouse', clientX: row.left + row.width * fraction, clientY: tab.top + tab.height / 2,
      }));
    };
    const pauseHalfway = async () => {
      await navigationFrame();
      const animations = item.getAnimations();
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = animation.effect.getTiming().duration / 2;
      }
      return animations;
    };
    Given('Bob Jansen is viewing Music with unfinished concept Nina Simone', () => openWorkspace(true));
    When('I open "<panel>" with a tall item beneath both tabs', async () => {
      await activeHandle().click();
      await expect.poll(() => activeHandle().element().getBoundingClientRect().left)
        .toBe(screen.getByRole('complementary').element().getBoundingClientRect().width - 32);
      item = variables.panel === 'Todo'
        ? screen.getByRole('button', { name: 'Nina Simone', exact: true }).element().parentElement
        : screen.getByRole('list', { name: 'Retained changes' }).element().firstElementChild;
      scroller = screen.getByRole('complementary').element().querySelector('.overflow-y-auto');
      item.style.minHeight = `${window.innerHeight * 2}px`;
      original = item.getBoundingClientRect();
    });
    And('I hover the middle third of the item', () => move(1 / 2));
    Then('the item stays full width and both tabs stay opaque', async () => {
      await navigationFrame();
      expect(contentRect().left).toBe(original.left);
      expect(contentRect().right).toBe(original.right);
      expect(getComputedStyle(todoHandle().element()).opacity).toBe('1');
      expect(getComputedStyle(changesHandle().element()).opacity).toBe('1');
    });
    When('I hover the right third of the item', () => move(5 / 6));
    Then('the covered right edge animates clear of the right tab', async () => {
      const animations = await pauseHalfway();
      const tab = activeHandle().element().getBoundingClientRect();
      expect(contentRect().right).toBeLessThan(original.right - 1);
      expect(contentRect().right).toBeGreaterThan(tab.left + 1);
      for (const animation of animations) animation.finish();
      await expect.poll(() => contentRect().right).toBeLessThanOrEqual(tab.left);
      expect(contentRect().left).toBe(original.left);
    });
    When('I hover the right tab itself', () => userEvent.hover(activeHandle()));
    Then('the item remains clear of the right tab', async () => {
      await navigationFrame();
      await Promise.all(item.getAnimations().map((animation) => animation.finished));
      expect(contentRect().right).toBeLessThanOrEqual(activeHandle().element().getBoundingClientRect().left);
    });
    When('I hover the left third of the item', () => move(1 / 6, otherHandle()));
    Then('the covered left edge animates clear of the left tab', async () => {
      const animations = await pauseHalfway();
      const tab = otherHandle().element().getBoundingClientRect();
      expect(contentRect().left).toBeGreaterThan(original.left + 1);
      expect(contentRect().left).toBeLessThan(tab.right - 1);
      for (const animation of animations) animation.finish();
      await expect.poll(() => contentRect().left).toBeGreaterThanOrEqual(tab.right);
      await expect.poll(() => contentRect().right).toBe(original.right);
    });
    When('I hover the left tab itself', () => userEvent.hover(otherHandle()));
    Then('the item remains clear of the left tab', async () => {
      await navigationFrame();
      await Promise.all(item.getAnimations().map((animation) => animation.finished));
      expect(contentRect().left).toBeGreaterThanOrEqual(otherHandle().element().getBoundingClientRect().right);
    });
    When('I move within the revealed left third', () => move(1 / 5, otherHandle()));
    Then('the item remains revealed without moving its hover region', async () => {
      await navigationFrame();
      expect(item.getBoundingClientRect().left).toBe(original.left);
      expect(item.getBoundingClientRect().right).toBe(original.right);
      expect(contentRect().left).toBeGreaterThanOrEqual(otherHandle().element().getBoundingClientRect().right);
    });
    When('I return to the middle third', () => move(1 / 2));
    Then('the item animates back to its original width', async () => {
      const animations = await pauseHalfway();
      expect(contentRect().left).toBeGreaterThan(original.left + 1);
      expect(contentRect().left).toBeLessThan(otherHandle().element().getBoundingClientRect().right - 1);
      for (const animation of animations) animation.finish();
      await expect.poll(() => contentRect().left).toBe(original.left);
      expect(contentRect().right).toBe(original.right);
    });
    When('I scroll the hovered item above both tabs', async () => {
      move(5 / 6);
      await expect.poll(() => contentRect().right).toBeLessThanOrEqual(activeHandle().element().getBoundingClientRect().left);
      const space = document.createElement('div');
      space.style.height = `${window.innerHeight * 2}px`;
      scroller.append(space);
      scroller.scrollTop = window.innerHeight * 2;
    });
    Then('the old item is no longer displaced', async () => {
      await expect.poll(() => contentRect().width).toBe(original.width);
    });
    When('I hover an item that does not overlap either tab', async () => {
      scroller.scrollTop = 0;
      item.style.minHeight = '';
      await navigationFrame();
      const row = item.getBoundingClientRect();
      window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: row.left + 50, clientY: row.top + 10 }));
    });
    Then('that item stays full width', async () => {
      await navigationFrame();
      expect(contentRect().width).toBe(item.getBoundingClientRect().width);
    });
  });

  ScenarioOutline('Switching panels slides both surfaces with the incoming one on top', ({ Given, When, Then, And }, variables) => {
    let outgoing;
    let incoming;
    let animations;
    const handle = (tab) => tab === 'Todo' ? todoHandle() : changesHandle();
    const panel = (tab) => document.getElementById(handle(tab).element().getAttribute('aria-controls'));
    Given('Bob is reading "<from>" with both panel tabs available', async () => {
      await openWorkspace(true);
      await handle(variables.from).click();
      await expect.poll(() => panel(variables.from).getBoundingClientRect().left).toBe(0);
      outgoing = panel(variables.from);
      incoming = panel(variables.to);
    });
    When('I switch directly to "<to>"', async () => {
      await handle(variables.to).click();
      await navigationFrame();
      animations = [...outgoing.getAnimations(), ...incoming.getAnimations()];
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = animation.effect.getTiming().duration / 2;
      }
    });
    Then('both panel surfaces are moving and the incoming panel is on top', () => {
      expect(incoming).not.toBe(outgoing);
      const oldRect = outgoing.getBoundingClientRect();
      const newRect = incoming.getBoundingClientRect();
      expect(oldRect.left).toBeLessThan(0);
      expect(oldRect.right).toBeGreaterThan(0);
      expect(newRect.left).toBeLessThan(0);
      expect(newRect.right).toBeGreaterThan(0);
      expect(Number(getComputedStyle(incoming).zIndex)).toBeGreaterThan(Number(getComputedStyle(outgoing).zIndex));
      expect(document.elementFromPoint(10, 20).closest('aside')).toBe(incoming);
    });
    And('the outgoing panel retains its content but cannot receive interaction', () => {
      expect(outgoing.textContent).toContain(variables.from === 'Todo' ? 'Nina Simone' : 'Miles Davis');
      expect(outgoing.inert).toBe(true);
      expect(outgoing.getAttribute('aria-hidden')).toBe('true');
      expect(incoming.inert).toBe(false);
    });
    When('the switch finishes', () => { for (const animation of animations) animation.finish(); });
    Then('only "<to>" is open and the outgoing panel is offscreen', async () => {
      await expect.poll(() => incoming.getBoundingClientRect().left).toBe(0);
      expect(outgoing.getBoundingClientRect().right).toBe(0);
      expect(screen.getByRole('complementary').elements()).toEqual([incoming]);
    });
    When('I reverse the switch before the next opening finishes', async () => {
      handle(variables.from).element().click();
      await navigationFrame();
      handle(variables.to).element().click();
    });
    Then('the most recently selected panel finishes open above the other panel', async () => {
      await expect.poll(() => incoming.getBoundingClientRect().left).toBe(0);
      await expect.poll(() => outgoing.getBoundingClientRect().right).toBe(0);
      expect(incoming.inert).toBe(false);
      expect(outgoing.inert).toBe(true);
    });
  });

  Scenario('Only the active panel tab moves away from the window edge', ({ Given, When, Then }) => {
    let changesColor;
    let changesTabColor;
    Given('Bob Jansen is viewing Music with unfinished concept Nina Simone', () => openWorkspace(true));
    When('I open Changes', () => changesHandle().click());
    Then('the Changes tab says Hide and the Todo tab stays at the window edge', async () => {
      await expect.element(changesHandle()).toHaveTextContent('Hide');
      await expect.poll(() => todoHandle().element().getBoundingClientRect().left).toBe(0);
      await expect.poll(() => changesHandle().element().getBoundingClientRect().left).toBeGreaterThan(200);
      expect(changesHandle().element().getBoundingClientRect().height).toBeLessThanOrEqual(112);
      changesColor = getComputedStyle(screen.getByRole('complementary').element()).backgroundColor;
      changesTabColor = getComputedStyle(changesHandle().element()).backgroundColor;
    });
    When('I switch to Todo from the window edge', () => todoHandle().click());
    Then('Todo replaces Changes while the Changes tab returns to the window edge', async () => {
      await expect.element(screen.getByRole('heading', { name: 'Unfinished items', exact: true })).toBeVisible();
      await expect.element(screen.getByRole('heading', { name: 'Changes', exact: true })).not.toBeInTheDocument();
      await expect.poll(() => changesHandle().element().getBoundingClientRect().left).toBe(0);
      expect(screen.getByRole('complementary').elements()).toHaveLength(1);
      expect(getComputedStyle(screen.getByRole('complementary').element()).backgroundColor).not.toBe(changesColor);
      expect(getComputedStyle(todoHandle().element()).backgroundColor).not.toBe(changesTabColor);
    });
    When('I switch back to Changes from the window edge', () => changesHandle().click());
    Then('Changes replaces Todo with its own panel and tab colors', async () => {
      await onlyChangesOpen();
      await expect.poll(() => todoHandle().element().getBoundingClientRect().left).toBe(0);
      expect(getComputedStyle(screen.getByRole('complementary').element()).backgroundColor).toBe(changesColor);
    });
  });

  Scenario('Main description links navigate without expanding details', ({ Given, When, Then, And }) => {
    Given('Bob has retained concept history and its current graph object', () => openNavigation());
    When('I open Changes', () => changesHandle().click());
    Then('the collapsed description contains a type-colored title link without an underline', async () => {
      const link = lifecycleRow().getByRole('link', { name: 'Miles Davis', exact: true });
      await expect.element(link).toBeVisible();
      expect(getComputedStyle(link.element()).textDecorationLine).toBe('none');
      expect(getComputedStyle(link.element()).color).toBe('rgb(139, 203, 141)');
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toBeVisible();
      expect(link.element().closest('button[aria-expanded]')).toBeNull();
    });
    When('I follow the collapsed title link', () => lifecycleRow().getByRole('link', { name: 'Miles Davis', exact: true }).click());
    Then('Changes closes and the exact current concept is revealed', currentConceptRevealed);
    And('browsing and revealing have not changed graph or wiki content', unchangedContent);
  });

  Scenario('Compact retained activity keeps details behind expansion', ({ Given, When, Then, And }) => {
    Given('Bob has a recent fractional movement with no unfinished concepts', async () => {
      const feed = groupedMovement({ before: { x: 134.87, y: -349.97 }, after: { x: 271.05, y: -256.59 },
        displacement: { x: 136.18, y: 93.38 } });
      feed.items[0].latest_content_at = '2026-11-09T11:55:00Z';
      await openWorkspace(false, feed);
    });
    When('I open Changes', () => changesHandle().click());
    Then('contributor and change filters share one compact row', async () => {
      const contributor = screen.getByRole('combobox', { name: 'Contributor', exact: true }).element().getBoundingClientRect();
      const category = screen.getByRole('combobox', { name: 'Change type', exact: true }).element().getBoundingClientRect();
      expect(Math.abs(contributor.top - category.top)).toBeLessThan(1);
      expect(contributor.right).toBeLessThanOrEqual(category.left);
    });
    And('the movement combines its contributor and quoted subject above a relative timestamp', async () => {
      const summary = lifecycleRow().getByRole('button', { expanded: false });
      await expect.element(summary).toHaveAccessibleName(/Alice Vermeer moved «\s*Miles Davis\s*»/);
      const time = lifecycleRow().element().querySelector('time');
      expect(time.textContent).toBe('5 minutes ago');
      expect(time.getBoundingClientRect().top).toBeGreaterThan(summary.element().getBoundingClientRect().top);
      await expect.element(lifecycleRow()).not.toHaveTextContent(/Completed|canvas units|Before|After/);
    });
    When('I expand the compact movement', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('rounded coordinates are shown without technical identities or edit metadata', async () => {
      await savedDetail(lifecycleRow().element(), 'Before', '(135, -350)');
      await savedDetail(lifecycleRow().element(), 'After', '(271, -257)');
      await savedDetail(lifecycleRow().element(), 'Net movement', '(+136, +93)');
      await expect.element(lifecycleRow()).not.toHaveTextContent(/Concept ID|First edit|Latest edit|Go to object/);
      await expect.element(lifecycleRow()).not.toHaveTextContent(MILES_ID);
      const details = lifecycleRow().element().querySelector('[id="' + lifecycleRow().getByRole('button', { expanded: true }).element().getAttribute('aria-controls') + '"]');
      expect(details.textContent).not.toContain('Miles Davis');
    });
    When('I open the empty Todo tab', () => todoHandle().click());
    Then('Todo shows that no unfinished items remain', async () => {
      await expect.element(screen.getByText('No unfinished items.', { exact: true })).toBeVisible();
    });
  });

  Scenario('Read a retained movement when Todo is empty and close Changes with either control', ({ Given, When, Then, And }) => {
    Given('Bob Jansen is viewing Music with no unfinished concepts', () => openWorkspace(false));
    When('I open Changes', () => changesHandle().click());
    Then('only the Changes drawer panel is open', onlyChangesOpen);
    And('the movement shows historical contributor Alice Vermeer and her captured avatar', async () => {
      await expect.element(lifecycleRow().getByText('Alice Vermeer', { exact: true })).toBeVisible();
      const avatar = screen.getByRole('img', { name: /Alice Vermeer/ });
      await expect.element(avatar).toHaveTextContent('Al');
    });
    When('I expand the retained movement of Miles Davis', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('its historical target and stored positions show a net movement of (25, -9)', async () => {
      await expect.element(screen.getByText('Before', { exact: true })).toBeVisible();
      await expect.element(screen.getByText('(12, 34)', { exact: true })).toBeVisible();
      await expect.element(screen.getByText('After', { exact: true })).toBeVisible();
      await expect.element(screen.getByText('(37, 25)', { exact: true })).toBeVisible();
      await expect.element(screen.getByText('Net movement', { exact: true })).toBeVisible();
      await expect.element(screen.getByText(/^\(\+?25, -9\)$/)).toBeVisible();
      await expect.element(screen.getByText('Miles Davis — current title', { exact: true })).not.toBeInTheDocument();
    });
    When('I activate the Changes handle again', () => changesHandle().click());
    Then('the Changes handle closes the shared drawer', drawerClosed);
    When('I reopen Changes', () => changesHandle().click());
    And('I activate the drawer backdrop', async () => {
      const backdrop = screen.getByRole('button', { name: 'Close drawer', exact: true });
      const bounds = backdrop.element().getBoundingClientRect();
      const panel = screen.getByRole('complementary').element().getBoundingClientRect();
      await backdrop.click({ position: { x: (panel.right + bounds.right) / 2 - bounds.left, y: bounds.height / 2 } });
    });
    Then('the backdrop closes the shared drawer', drawerClosed);
  });

  Scenario('Switch the single drawer between Changes and Todo without breaking Todo selection', ({ Given, When, Then, And }) => {
    Given('Bob Jansen is viewing Music with unfinished concept Nina Simone', () => openWorkspace(true));
    When('I open Todo', () => todoHandle().click());
    Then('Nina Simone needs a wiki article in Todo', async () => {
      await expect.element(screen.getByRole('heading', { name: 'Unfinished items', exact: true })).toBeVisible();
      await expect.element(screen.getByRole('button', { name: 'Nina Simone', exact: true })).toBeVisible();
      await expect.element(screen.getByText('Does not have a wiki article yet', { exact: true })).toBeVisible();
    });
    When('I switch to Changes', () => changesHandle().click());
    Then('only the Changes drawer panel is open', onlyChangesOpen);
    When('I switch back to Todo', () => todoHandle().click());
    Then('only the Todo drawer panel is open', async () => {
      await expect.element(screen.getByRole('heading', { name: 'Unfinished items', exact: true })).toBeVisible();
      await expect.element(screen.getByRole('heading', { name: 'Changes', exact: true })).not.toBeInTheDocument();
      expect(screen.getByRole('complementary').elements()).toHaveLength(1);
    });
    When('I select Nina Simone from Todo', () => screen.getByRole('button', { name: 'Nina Simone', exact: true }).click());
    Then('the existing Todo selection receives Nina Simone and her missing wiki field', () => {
      expect(onSelectNode.mock.calls).toEqual([[NINA_ID, 'has_wiki']]);
    });
    And('the shared drawer is closed', drawerClosed);
  });


  Scenario('Long concept rename', ({ Given, When, Then }) => {
    Given("Bob has Alice's retained long concept rename", () => openWorkspace(false, conceptRenameFeed(LONG_OLD_LABEL, LONG_NEW_LABEL)));
    When('I open Changes', () => changesHandle().click());
    When('I expand the retained label change', () => screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem').getByRole('button', { expanded: false }).click());
    Then('both full label values appear beneath the row without a modal', async () => {
      const row = screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem');
      await expect.element(row.getByRole('button', { expanded: true })).toHaveAttribute('aria-expanded', 'true');
      const before = row.getByText(LONG_OLD_LABEL, { exact: true }).elements()[0];
      const after = row.getByText(LONG_NEW_LABEL, { exact: true });
      await expect.element(before).toBeVisible();
      await expect.element(after).toBeVisible();
      expect(before.textContent).toBe(LONG_OLD_LABEL);
      expect(after.element().textContent).toBe(LONG_NEW_LABEL);
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    });
  });

  Scenario('Forward arrow rename', ({ Given, When, Then }) => {
    Given("Bob has Alice's retained forward arrow rename", () => openWorkspace(false, arrowRenameFeed('label_forward', 'works with', 'collaborates with')));
    When('I open Changes', () => changesHandle().click());
    Then('the forward label field and saved values are readable', () => readableArrowRename('forward'));
  });

  Scenario('Backward arrow rename', ({ Given, When, Then }) => {
    Given("Bob has Alice's retained backward arrow rename", () => openWorkspace(false, arrowRenameFeed('label_backward', 'works with', 'collaborates with')));
    When('I open Changes', () => changesHandle().click());
    Then('the backward label field and saved values are readable', () => readableArrowRename('backward'));
  });

  Scenario('Cleared backward label', ({ Given, When, Then }) => {
    Given("Bob has Alice's retained cleared backward label", () => openWorkspace(false, arrowRenameFeed('label_backward', 'works with', '')));
    When('I open Changes', () => changesHandle().click());
    When('I expand the cleared label change', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('the cleared label is explicit in its details', async () => {
      const row = screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem');
      await expect.element(row).toHaveTextContent(/backward/i);
      await expect.element(row).toHaveTextContent('works with');
      await expect.element(row).toHaveTextContent(/\b(?:empty|cleared|no label)\b/i);
    });
  });
  Scenario('Inspect one related concept and arrow creation without a record dump', ({ Given, When, Then, And }) => {
    Given("Bob has Alice's retained wiki-assisted concept and arrow creation", () => openWorkspace(false, lifecycleFeed()));
    When('I open Changes', () => changesHandle().click());
    Then('one compact creation identifies both affected object kinds', async () => {
      await expect.poll(() => screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem').elements()).toHaveLength(1);
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toHaveAccessibleName(/created/i);
      await expect.element(lifecycleRow()).toHaveTextContent('Nina Simone');
      await expect.element(lifecycleRow()).not.toHaveTextContent('A different artist with the same label.');
      await expect.element(lifecycleRow()).not.toHaveTextContent('recorded alongside');
    });
    When('I expand the retained creation', () => expandLifecycle('Created'));
    Then('the recorded concept and arrow values are readable inline with their exact identities', async () => {
      await savedCreationDetails();
      await expect.element(lifecycleRow()).not.toHaveTextContent('"concept_uuid":');
      await expect.element(lifecycleRow()).not.toHaveTextContent('canvas units');
    });
    And('expanding history does not select an object or offer restoration', noRestorationOrSelection);
  });

  Scenario('Inspect deleted concept arrow and wiki content as one historical cascade', ({ Given, When, Then, And }) => {
    Given("Bob has Alice's retained concept deletion with its arrow and dependent wiki", () => openWorkspace(false, lifecycleFeed(true)));
    When('I open Changes', () => changesHandle().click());
    Then('one compact deletion summarizes its cascade without showing full graph details', async () => {
      await expect.poll(() => screen.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem').elements()).toHaveLength(1);
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toHaveAccessibleName(/deleted/i);
      await expect.element(lifecycleRow()).toHaveTextContent('Nina Simone');
      await expect.element(lifecycleRow()).not.toHaveTextContent('A different artist with the same label.');
    });
    When('I expand the retained deletion', () => expandLifecycle('Deleted'));
    Then('its historical concept arrow and wiki identities remain readable and unavailable', async () => {
      const concept = lifecycleSection('Concept');
      await expect.element(lifecycleRow()).toHaveTextContent('Unavailable');
      await savedDetail(concept, 'Description', 'A different artist with the same label.');
      const arrow = lifecycleSection('Arrow');
      await savedDetail(arrow, 'Backward label', 'recorded alongside');
      expect(onSelectNode).not.toHaveBeenCalled();
    });
    And('no deleted wiki text comparison or broken object link is offered', async () => {
      await expect.element(lifecycleRow().getByRole('link')).not.toBeInTheDocument();
      await expect.element(lifecycleRow().getByRole('button', { name: /go to|open object|compare|restore|undo/i })).not.toBeInTheDocument();
      await expect.element(lifecycleRow()).not.toHaveTextContent('wiki_content');
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    });
  });

  Scenario('A removed creation does not navigate to a surviving namesake', ({ Given, When, Then, And }) => {
    Given('Bob has a removed creation named Nina Simone and a different live namesake', () => openNavigation('concept', {
      history: lifecycleFeed(false, true), selectedId: MILES_ID,
    }));
    When('I open Changes', () => changesHandle().click());
    And('I expand the retained creation', () => expandLifecycle('Created'));
    Then('the historical identity is unavailable despite the surviving matching label', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent('Unavailable');
      await expect.element(screen.getByTestId(`rf__node-${NINA_ID}`)).toBeVisible();
      await expect.element(screen.getByTestId(`rf__node-${NINA_ID}`)).toHaveTextContent('Nina Simone');
      await expect.element(lifecycleRow()).not.toHaveTextContent(NINA_ID);
      await expect.element(lifecycleRow().getByRole('link')).not.toBeInTheDocument();
      await expect.element(lifecycleRow().getByRole('button', { name: /go to|open object/i })).not.toBeInTheDocument();
    });
    And('expanding history does not select the live namesake or offer restoration', async () => {
      await expect.element(screen.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', MILES_ID);
      await expect.element(screen.getByTestId(`rf__node-${NINA_ID}`)).not.toHaveClass(/selected/);
      await unchangedContent();
      await noRestorationOrSelection();
    });
  });
  ScenarioOutline('Refresh target availability without rewriting an older history entry', ({ Given, When, Then, And }, variables) => {
    Given('Bob has a loaded "<category>" entry for an available concept', async () => {
      const feed = variables.category === 'creation' ? lifecycleFeed()
        : variables.category === 'rename' ? conceptRenameFeed('Miles Davis', 'Miles Dewey Davis') : structuredClone(retainedFeed);
      const entry = feed.items[0];
      entry.latest_content_at = LATEST_CONTENT_AT;
      entry.contributors = entry.contributors.map((contributor) => ({ ...contributor, latest_content_at: LATEST_CONTENT_AT }));
      entry.target_availability = entry.targets.map(({ object_id, object_kind }) => ({ object_id, object_kind, available: true }));
      availabilityOriginal = structuredClone(entry);
      await openWorkspace(false, feed);
    });
    When('I open Changes', () => changesHandle().click());
    And('I expand the available history entry', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('its recorded target is not presented as unavailable', async () => {
      await expect.element(lifecycleRow()).not.toHaveTextContent(/unavailable/i);
      await expect.element(lifecycleRow().getByRole('button', { expanded: true })).toBeVisible();
      await availabilitySavedDetails(variables.category);
    });
    When('a deletion invalidation refreshes the same group without changing its content revision', async () => {
      fixtureFeed = { ...fixtureFeed, revision: fixtureFeed.revision + 1, items: [{
        ...availabilityOriginal, target_availability: availabilityOriginal.target_availability.map((target) => ({ ...target, available: false })),
      }] };
      installMemberHandlers();
      fixtureProvider.emit('stateless', { payload: JSON.stringify({
        type: 'changes-invalidated', kb_id: KB_ID, room_generation: 'lifecycle-component-generation', revision: fixtureFeed.revision,
      }) });
      await expect.poll(() => fixtureKnownReads).toBe(1);
    });
    Then('the expanded historical target becomes unavailable without losing its recorded values', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent(/unavailable/i);
      await expect.element(lifecycleRow().getByRole('button', { expanded: true })).toBeVisible();
      await expect.element(lifecycleRow()).toHaveTextContent(availabilityOriginal.targets[0].label);
      await availabilitySavedDetails(variables.category);
      await expect.element(lifecycleRow().getByRole('link')).not.toBeInTheDocument();
      expect(onSelectNode).not.toHaveBeenCalled();
    });
  });

  Scenario('Inspect several long saved properties inline', ({ Given, When, Then, And }) => {
    Given('Bob has one retained command changing two long concept properties', () => openWorkspace(false,
      propertyFeed('property', [
        { property: 'birth_place', before: LONG_OLD_PROPERTY, after: LONG_NEW_PROPERTY },
        { property: 'real_name', before: LONG_OLD_SECOND_PROPERTY, after: LONG_NEW_SECOND_PROPERTY },
      ])));
    When('I open Changes', () => changesHandle().click());
    Then('one compact property summary does not expose the long values', async () => {
      await expect.poll(() => lifecycleRow().elements()).toHaveLength(1);
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toBeVisible();
      await expect.element(lifecycleRow()).toHaveTextContent('Miles Davis');
      await expect.element(lifecycleRow()).not.toHaveTextContent(LONG_OLD_PROPERTY);
      await expect.element(lifecycleRow()).not.toHaveTextContent(LONG_NEW_PROPERTY);
      await expect.element(lifecycleRow()).not.toHaveTextContent(LONG_OLD_SECOND_PROPERTY);
    });
    When('I expand the retained property command', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('both schema-labelled properties show their complete old and new values inline', async () => {
      const birthPlace = propertySection('Birth Place');
      await savedDetail(birthPlace, 'Before', LONG_OLD_PROPERTY);
      await savedDetail(birthPlace, 'After', LONG_NEW_PROPERTY);
      const realName = propertySection('Real Name');
      await savedDetail(realName, 'Before', LONG_OLD_SECOND_PROPERTY);
      await savedDetail(realName, 'After', LONG_NEW_SECOND_PROPERTY);
      await expect.element(lifecycleRow()).not.toHaveTextContent('"birth_place":');
    });
    And('expanding history does not select an object or offer restoration', noRestorationOrSelection);
  });

  Scenario('Distinguish scalar and collection clearing from omitted properties', ({ Given, When, Then, And }) => {
    Given('Bob has one retained command clearing an optional scalar and a collection', () => openWorkspace(false,
      propertyFeed('property', [
        { property: 'birth_year', before: 1970, after: null },
        { property: 'domain', before: ['DataOps', 'Data Governance'], after: [] },
      ])));
    When('I open Changes', () => changesHandle().click());
    And('I expand the retained property command', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('the scalar and collection clears are explicit without invented unchanged fields', async () => {
      const birthYear = propertySection('Birth Year');
      await savedDetail(birthYear, 'Before', '1970');
      await savedDetail(birthYear, 'After', '(empty)');
      const domain = propertySection('Domain');
      await savedDetail(domain, 'Before', 'DataOps, Data Governance');
      await savedDetail(domain, 'After', '(empty)');
      await expect.element(lifecycleRow()).not.toHaveTextContent('Description');
      await expect.element(lifecycleRow()).not.toHaveTextContent('Position');
      await expect.element(lifecycleRow()).not.toHaveTextContent('has_wiki');
    });
  });

  Scenario('Inspect the actual saved arrow direction without invented endpoint changes', ({ Given, When, Then }) => {
    Given("Bob has Alice's retained arrow direction flip", () => openWorkspace(false,
      propertyFeed('direction', [{ property: 'flipped_direction', before: false, after: true }], true)));
    When('I open Changes', () => changesHandle().click());
    Then('the compact direction row identifies the arrow and its saved direction change', async () => {
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toBeVisible();
      await expect.element(lifecycleRow()).toHaveTextContent('performs with');
      await expect.element(lifecycleRow()).toHaveTextContent(/direction/i);
      await expect.element(lifecycleRow()).not.toHaveTextContent('canvas units');
    });
    When('I expand the retained direction command', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('its actual false-to-true values are readable without an endpoint swap', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent(/No\s*(?:to|→)\s*Yes|Before\s*No\s*After\s*Yes/);
      await expect.element(lifecycleRow()).not.toHaveTextContent('Source concept ID');
      await expect.element(lifecycleRow()).not.toHaveTextContent('Target concept ID');
      await expect.element(lifecycleRow()).not.toHaveTextContent('flipped_direction');
    });
  });

  Scenario('Inspect one type replacement with its removed and added subtype properties', ({ Given, When, Then, And }) => {
    Given("Bob has Alice's retained musician-to-band replacement", () => openWorkspace(false,
      propertyFeed('type-change', [{ property: 'typed', before: { type_name: 'musician', birth_year: 1970 },
        after: { type_name: 'band', formed_year: 2000 } }])));
    When('I open Changes', () => changesHandle().click());
    When('I expand the retained type-change command', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('Birth Year is removed and Formed Year is added with both exact saved values', async () => {
      const birthYear = propertySection('Birth Year');
      await savedDetail(birthYear, 'Before', '1970');
      await savedDetail(birthYear, 'After', '(not set)');
      const formedYear = propertySection('Formed Year');
      await savedDetail(formedYear, 'Before', '(not set)');
      await savedDetail(formedYear, 'After', '2000');
      await expect.element(lifecycleRow()).not.toHaveTextContent('"type_name":');
      await expect.element(lifecycleRow()).not.toHaveTextContent('canvas units');
    });
    And('expanding history does not select an object or offer restoration', noRestorationOrSelection);
  });
  ScenarioOutline('Inspect a compact selected movement or final layout inline', ({ Given, When, Then, And }, { action }) => {
    Given("Bob has Alice's retained \"<action>\" of two concepts with individual net positions", () => openWorkspace(false, selectedMovementFeed(action)));
    When('I open Changes', () => changesHandle().click());
    Then('one collapsed "<action>" row shows the affected count without flooding individual movement details', async () => {
      await expect.poll(() => lifecycleRow().elements()).toHaveLength(1);
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toHaveAccessibleName(action === 'layout' ? /laid out 2 concepts/i : /moved 2 concepts/i);
      await expect.element(lifecycleRow()).toHaveTextContent('Alice Vermeer');
      await expect.element(lifecycleRow()).not.toHaveTextContent('canvas units');
      await expect.element(lifecycleRow()).not.toHaveTextContent('(12, 34)');
    });
    When('I expand the retained two-concept position action', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('both historical concept identities and their exact before after and net positions appear inline', async () => {
      const miles = positionSection(MILES_ID);
      await savedDetail(miles, 'Before', '(12, 34)');
      await savedDetail(miles, 'After', '(37, 25)');
      await savedDetail(miles, 'Net movement', expect.stringMatching(/^\(\+?25, -9\)$/));
      const nina = positionSection(NINA_ID);
      await savedDetail(nina, 'Before', '(100, 34)');
      await savedDetail(nina, 'After', '(125, 40)');
      await savedDetail(nina, 'Net movement', expect.stringMatching(/^\(\+?25, \+?6\)$/));
      await expect.element(lifecycleRow()).not.toHaveTextContent('Miles Davis — current title');
      await expect.element(lifecycleRow()).not.toHaveTextContent('cumulative');
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    });
    And('expanding history does not select an object or offer restoration', noRestorationOrSelection);
    When('I collapse the retained two-concept position action', () => lifecycleRow().getByRole('button', { expanded: true }).click());
    Then('the individual position details are hidden again', async () => {
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toBeVisible();
      await expect.element(lifecycleRow()).not.toHaveTextContent('(12, 34)');
      await expect.element(lifecycleRow()).not.toHaveTextContent(NINA_ID);
    });
  });

  ScenarioOutline('Large grouped movements show names instead of coordinates in their details', ({ Given, When, Then }, { action }) => {
    Given('Bob has a retained "<action>" moving three concepts together', () => openWorkspace(false, selectedMovementFeed(action, false, 3)));
    When('I open Changes', () => changesHandle().click());
    Then('the collapsed entry shows the affected count without any concept names', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent('3 concepts');
      await expect.element(lifecycleRow()).not.toHaveTextContent(/Miles Davis|Nina Simone|John Coltrane/);
    });
    When('I expand the three-concept movement', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('all three historical names appear without before after or net coordinates', async () => {
      const row = lifecycleRow().element();
      const detailsId = lifecycleRow().getByRole('button', { expanded: true }).element().getAttribute('aria-controls');
      const details = row.querySelector(`[id="${detailsId}"]`);
      expect([...details.querySelectorAll('[data-change-target-id]')].map((element) => element.dataset.changeTargetId))
        .toEqual([MILES_ID, NINA_ID, CONTRAST_CONCEPT_ID]);
      await expect.element(details).toHaveTextContent('Miles Davis');
      await expect.element(details).toHaveTextContent('Nina Simone');
      await expect.element(details).toHaveTextContent('John Coltrane');
      await expect.element(details).not.toHaveTextContent(/Before|After|Net movement|\([+-]?\d+,\s*[+-]?\d+\)/);
      await expect.element(details).not.toHaveTextContent('Miles Davis — current title');
    });
  });

  Scenario('A partially canceled selection shows only its meaningful resulting member', ({ Given, When, Then }) => {
    Given("Bob has a retained selected movement with only Nina's net displacement remaining", () => openWorkspace(false, selectedMovementFeed('movement', true)));
    When('I open Changes', () => changesHandle().click());
    Then('the compact row identifies Nina rather than counting the original two-concept selection', async () => {
      await expect.element(lifecycleRow().getByRole('button', { expanded: false })).toHaveAccessibleName(/moved «\s*Nina Simone\s*»/);
      await expect.element(lifecycleRow()).not.toHaveTextContent('2 concepts');
      await expect.element(lifecycleRow()).not.toHaveTextContent('Miles Davis');
    });
    When("I expand Nina's retained movement", () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then("only Nina's exact net positions appear without a zero-distance Miles detail", async () => {
      await expect.element(lifecycleRow()).toHaveTextContent('(100, 34)');
      await expect.element(lifecycleRow()).toHaveTextContent('(125, 40)');
      await expect.element(lifecycleRow()).toHaveTextContent(/\(\+?25, \+?6\)/);
      await expect.element(lifecycleRow()).not.toHaveTextContent('Miles Davis');
      await expect.element(lifecycleRow()).not.toHaveTextContent('No net movement');
    });
  });
  Scenario('Read shared wiki activity without session or text-comparison controls', ({ Given, When, Then, And }) => {
    Given('Bob has shared wiki writing by two actual contributors for historical Miles Davis', () => openWorkspace(false, wikiFeed()));
    When('I open Changes', () => changesHandle().click());
    Then('one generic wiki row identifies the historical concept and both recorded participants', async () => {
      await expect.poll(() => lifecycleRow().elements()).toHaveLength(1);
      await expect.element(lifecycleRow().getByRole('img', { name: 'Alice Vermeer', exact: true })).toHaveTextContent('Al');
      await expect.element(lifecycleRow().getByRole('img', { name: 'Bob Jansen', exact: true })).toHaveTextContent('Bo');
      await expect.element(lifecycleRow()).not.toHaveTextContent('Miles Davis — current title');
    });
    And('the wiki row offers no session state word counts or text-comparison controls', noWikiComparisonOrSession);
  });

  Scenario('A new collaborator updates the existing generic wiki row live', ({ Given, When, Then, And }) => {
    Given("Bob has Alice's earlier generic wiki writing for Miles Davis", () => openWorkspace(false, wikiFeed(false)));
    When('I open Changes', () => changesHandle().click());
    Then('the earlier wiki row names only Alice and shows no session state', async () => {
      await expect.element(lifecycleRow().getByRole('img', { name: 'Alice Vermeer', exact: true })).toBeVisible();
      await expect.element(lifecycleRow().getByRole('img', { name: 'Bob Jansen', exact: true })).not.toBeInTheDocument();
      await noWikiComparisonOrSession();
    });
    When("Bob's saved contribution refreshes that same wiki group", () => {
      fixtureFeed = wikiFeed();
      installMemberHandlers();
      fixtureProvider.emit('stateless', { payload: JSON.stringify({ type: 'changes-invalidated', kb_id: KB_ID,
        revision: 9, room_generation: 'lifecycle-component-generation' }) });
    });
    Then('the one existing row names Alice and Bob and shows the latest writing time', async () => {
      await expect.poll(() => lifecycleRow().elements()).toHaveLength(1);
      await expect.element(lifecycleRow().getByRole('img', { name: 'Alice Vermeer', exact: true })).toBeVisible();
      await expect.element(lifecycleRow().getByRole('img', { name: 'Bob Jansen', exact: true })).toBeVisible();
      expect(lifecycleRow().element().querySelector('time').getAttribute('datetime')).toBe(LATEST_CONTENT_AT);
    });
    And('the wiki row offers no session state word counts or text-comparison controls', noWikiComparisonOrSession);
  });
  ScenarioOutline('Separate current-object navigation returns to the established surface', ({ Given, When, Then, And }, variables) => {
    Given('Bob has retained "<kind>" history and its current graph object', () => openNavigation(variables.kind));
    When('I open Changes', () => changesHandle().click());
    And('I inspect that navigation entry', expandNavigation);
    Then('expansion keeps the drawer open without selecting or installing historical values', async () => {
      await expect.element(screen.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', NINA_ID);
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
      await expect.element(goToObject()).toBeEnabled();
      expect(goToObject().element().closest('button[aria-expanded]')).toBeNull();
      await unchangedContent();
    });
    When('I follow the object title link', () => goToObject().click());
    Then('Changes closes and the exact current "<kind>" is revealed', async () => {
      if (variables.kind === 'arrow') {
        await drawerClosed();
        await expect.poll(() => document.querySelector(`.react-flow__edge[data-id="${ARROW_ID}"]`)?.classList.contains('selected')).toBe(true);
        const path = (id) => document.querySelector(`.react-flow__edge[data-id="${id}"] .react-flow__edge-path`);
        await expect.poll(() => path(CONTRAST_ARROW_ID)).not.toBeNull();
        expect(path(CONTRAST_ARROW_ID).closest('.react-flow__edge').classList.contains('selected')).toBe(false);
        const appearance = (id) => {
          const style = getComputedStyle(path(id));
          return { stroke: style.stroke, width: style.strokeWidth };
        };
        await expect.poll(() => {
          const selected = appearance(ARROW_ID);
          const ordinary = appearance(CONTRAST_ARROW_ID);
          return selected.stroke !== ordinary.stroke || selected.width !== ordinary.width;
        }).toBe(true);
      } else await currentConceptRevealed();
    });
    And('browsing and revealing have not changed graph or wiki content', unchangedContent);
  });

  ScenarioOutline('Navigate a surviving identity after live projection replacement', ({ Given, When, Then, And }, variables) => {
    Given('Bob has retained concept history and its current graph object', () => openNavigation());
    When('I open Changes', () => changesHandle().click());
    And('I inspect that navigation entry', expandNavigation);
    And('the current graph receives "<replacement>"', async () => {
      if (variables.replacement === 'a typed-map replacement') {
        replaceGraphType(navigationFixture.document.getMap('entities').get(MILES_ID), 'band', musicSchema, { formed_year: 1955 });
      } else {
        const previous = navigationFixture.document;
        navigationFixture.props = { ...navigationFixture.props, initialDocumentState: Y.encodeStateAsUpdate(previous),
          initialEntities: navigationFixture.props.initialEntities.map((entity) => ({ ...entity })) };
        await screen.rerender(navigationSurface());
        expect(navigationFixture.document).not.toBe(previous);
      }
      await navigationFrame();
      navigationFixture.before = currentContent();
    });
    Then('the inline values still describe the recorded historical edit', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent('(12, 34)');
      await expect.element(lifecycleRow()).toHaveTextContent('(37, 25)');
      await expect.element(lifecycleRow()).not.toHaveTextContent('Miles Davis — current title');
    });
    When('I follow the object title link', () => goToObject().click());
    Then('Changes closes and the exact current concept is revealed', currentConceptRevealed);
    And('browsing and revealing have not changed graph or wiki content', unchangedContent);
  });

  Scenario('Bulk details navigate each surviving target independently', ({ Given, When, Then, And }) => {
    Given('Bob has one retained bulk movement with two surviving current concepts', () => openNavigation('concept', { bulk: true }));
    When('I open Changes', () => changesHandle().click());
    And('I inspect that navigation entry', expandNavigation);
    Then('each surviving affected concept has its own title link', async () => {
      await expect.poll(() => goToObject().elements().length).toBe(2);
      expect(goToObject().elements().every((button) => !button.disabled)).toBe(true);
      expect(goToObject().elements().map((button) => button.getAttribute('aria-label'))).toEqual(['Miles Davis', 'Nina Simone']);
    });
    When('I go to the second affected concept', () => lifecycleRow().getByRole('link', { name: 'Nina Simone', exact: true }).click());
    Then('Changes closes and only the second current concept is selected', async () => {
      await drawerClosed();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', NINA_ID);
      await expect.element(screen.getByTestId(`rf__node-${NINA_ID}`)).toHaveClass(/selected/);
      await expect.element(screen.getByTestId(`rf__node-${MILES_ID}`)).not.toHaveClass(/selected/);
    });
    And('browsing and revealing have not changed graph or wiki content', unchangedContent);
  });

  ScenarioOutline('Current availability and projection both fence navigation', ({ Given, When, Then, And }, variables) => {
    Given('Bob has retained history whose target is "<state>" despite a live namesake', () => openNavigation('concept', { unavailable: variables.state }));
    When('I open Changes', () => changesHandle().click());
    And('I inspect that navigation entry', expandNavigation);
    Then('historical details remain readable without an enabled title link', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent('Miles Davis — current title');
      await expect.element(lifecycleRow()).toHaveTextContent('(12, 34)');
      expect(goToObject().elements().filter((button) => !button.disabled)).toHaveLength(0);
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', NINA_ID);
    });
    And('browsing and revealing have not changed graph or wiki content', unchangedContent);
  });

  Scenario('Read-only current inspection does not unblock editing', ({ Given, When, Then, And }) => {
    Given('Bob has retained concept history in a format-blocked current graph', () => openNavigation('concept', { blocked: true }));
    When('I open Changes', () => changesHandle().click());
    And('I inspect that navigation entry', expandNavigation);
    And('I follow the object title link', () => goToObject().click());
    Then('Changes closes and the exact current concept is revealed', currentConceptRevealed);
    When('I try to delete the revealed current concept', async () => {
      const concept = screen.getByTestId(`rf__node-${MILES_ID}`).element();
      concept.focus();
      expect(document.activeElement).toBe(concept);
      await userEvent.keyboard('{Backspace}');
    });
    Then('the blocked concept and wiki remain unchanged', async () => {
      expect(navigationFixture.document.getMap('entities').has(MILES_ID)).toBe(true);
      expect(document.querySelector('[contenteditable="true"]')).toBeNull();
      await unchangedContent();
    });
  });
  Scenario('Filtering shared activity does not mutate a format-blocked current graph', ({ Given, When, Then, And }) => {
    Given('Bob has shared wiki history in a format-blocked current graph', async () => {
      await openNavigation('wiki', { blocked: true });
      navigationFixture.filterUpdates = [];
      navigationFixture.document.on('update', (update) => navigationFixture.filterUpdates.push(update));
    });
    When('I open Changes', () => changesHandle().click());
    And('I narrow shared activity to Bob and wiki changes', async () => {
      await screen.getByRole('combobox', { name: 'Contributor', exact: true }).selectOptions(BOB_ID);
      await screen.getByRole('combobox', { name: 'Change type', exact: true }).selectOptions('wiki');
    });
    Then('the same shared group remains readable with both historical contributors', async () => {
      await expect.element(lifecycleRow()).toHaveAttribute('data-change-group-id', retainedFeed.items[0].group_id);
      await expect.element(lifecycleRow()).toHaveTextContent('Alice Vermeer');
      await expect.element(lifecycleRow()).toHaveTextContent('Bob Jansen');
    });
    When('I clear both shared activity filters', () => screen.getByRole('button', { name: 'Clear filters', exact: true }).click());
    Then('the shared wiki returns without changing selection graph or wiki content', async () => {
      await expect.element(lifecycleRow()).toHaveAttribute('data-change-group-id', retainedFeed.items[0].group_id);
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', NINA_ID);
      await unchangedContent();
      expect(navigationFixture.filterUpdates).toEqual([]);
    });
  });

  ScenarioOutline('Large edits count affected graph objects instead of listing their names', ({ Given, When, Then }, { category, concepts, arrows, count }) => {
    let feed;
    Given('Bob has a retained "<category>" affecting "<concepts>" concepts and "<arrows>" arrows', async () => {
      feed = largeEditFeed(category, Number(concepts), Number(arrows));
      await openWorkspace(false, feed);
    });
    When('I open Changes', () => changesHandle().click());
    Then('the collapsed title reports "<count>" without any affected names', async () => {
      await expect.element(lifecycleRow()).toHaveTextContent(count);
      await expect.element(lifecycleRow()).not.toHaveTextContent(/Historical concept|Historical arrow/);
    });
    When('I expand the large edit', () => lifecycleRow().getByRole('button', { expanded: false }).click());
    Then('every affected historical name is available in its details', async () => {
      const toggle = lifecycleRow().getByRole('button', { expanded: true }).element();
      const details = document.getElementById(toggle.getAttribute('aria-controls'));
      for (const target of feed.items[0].targets) {
        await expect.element(details).toHaveTextContent(target.label);
      }
    });
  });

  ScenarioOutline('Rename titles show the old and new saved label without expansion', ({ Given, When, Then }, { field, before, after }) => {
    Given('Bob has a retained "<field>" rename from "<before>" to "<after>"', () => {
      const oldValue = before === '(empty)' ? '' : before;
      const newValue = after === '(empty)' ? '' : after;
      return openWorkspace(false, field === 'label' ? conceptRenameFeed(oldValue, newValue) : arrowRenameFeed(field, oldValue, newValue));
    });
    When('I open Changes', () => changesHandle().click());
    Then('the collapsed rename title shows "<before>" followed by "<after>"', async () => {
      const toggle = lifecycleRow().getByRole('button', { expanded: false });
      await expect.element(toggle).toHaveAccessibleName(expect.stringContaining(`« ${before} »`));
      await expect.element(toggle).toHaveAccessibleName(expect.stringContaining(`to « ${after} »`));
      await expect.element(lifecycleRow()).toHaveTextContent(`« ${before} »`);
      await expect.element(lifecycleRow()).toHaveTextContent(`to « ${after} »`);
      if (field !== 'label') await expect.element(toggle).toHaveAccessibleName(expect.stringContaining(field === 'label_forward' ? 'forward label' : 'backward label'));
      expect(document.getElementById(toggle.element().getAttribute('aria-controls'))).toBeNull();
    });
  });

  ScenarioOutline('Movement titles use directions with a twenty-degree cardinal tolerance', ({ Given, When, Then }, { x, y, direction }) => {
    Given('Bob has a retained move by "<x>" horizontally and "<y>" vertically', () => openWorkspace(false, groupedMovement({
      before: { x: 0, y: 0 }, after: { x: Number(x), y: Number(y) }, displacement: { x: Number(x), y: Number(y) },
    })));
    When('I open Changes', () => changesHandle().click());
    Then('the collapsed movement title says "<direction>" without numerical movement details', async () => {
      await expect.element(lifecycleRow().getByRole('button', { expanded: false }))
        .toHaveAccessibleName(`Alice Vermeer moved « Miles Davis » ${direction}`);
      await expect.element(lifecycleRow()).toHaveTextContent(`» ${direction}`);
      await expect.element(lifecycleRow()).not.toHaveTextContent(/Before|After|Net movement|\([+-]?\d+,\s*[+-]?\d+\)/);
    });
  });

  ScenarioOutline('Grouped movement titles distinguish shared and differing directions', ({ Given, When, Then }, { count, pattern, direction }) => {
    Given('Bob has a retained movement of "<count>" concepts with "<pattern>" directions', () => {
      const feed = selectedMovementFeed('movement', false, Number(count));
      if (pattern === 'differing') {
        feed.items[0].details.changes[0] = { ...feed.items[0].details.changes[0],
          before: { x: 0, y: 0 }, after: { x: 0, y: -25 }, displacement: { x: 0, y: -25 } };
        feed.items[0].details.changes[1] = { ...feed.items[0].details.changes[1],
          before: { x: 0, y: 0 }, after: { x: 0, y: 25 }, displacement: { x: 0, y: 25 } };
      }
      return openWorkspace(false, feed);
    });
    When('I open Changes', () => changesHandle().click());
    Then('the collapsed grouped movement says "<direction>"', async () => {
      await expect.element(lifecycleRow().getByRole('button', { expanded: false }))
        .toHaveAccessibleName(`Alice Vermeer moved ${count} concepts ${direction}`);
      await expect.element(lifecycleRow()).toHaveTextContent(`moved ${count} concepts ${direction}`);
    });
  });
});
