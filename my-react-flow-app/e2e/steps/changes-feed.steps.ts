import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type ConsoleMessage, type Response } from '@playwright/test';
import { After, Given, Then, When, test, type UserSession } from '../fixtures/test';
import {
  acceptKnowledgebaseDocument,
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
  type AcceptanceReceipt,
  type StructuredGraphPayload,
} from '../support/api-helpers';
import { SEED_PRIMARY_TITLE, SEED_SCHEMA_NAME, SEED_TOTAL_ENTITY_COUNT } from '../support/seed-data';
import { getYjsEntity, getYjsEntityByLabel, waitForYjsConnection, type YjsEntity } from '../support/yjs-helpers';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const BACKEND_URL = process.env.BACKEND_URL || '';
const CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || '';
const PROJECT = process.env.COMPOSE_PROJECT_NAME?.trim() || '';

type Point = { x: number; y: number };
type RetainedEntry<Change> = {
  group_id: string;
  kb_id: string;
  category: string;
  command_kind: string;
  status: string;
  targets: Array<{ object_id: string; object_kind: string; label: string }>;
  contributors: Array<{
    user_id: string; name: string; avatar: { initials: string; color: string };
    first_content_at: string; latest_content_at: string; last_content_sequence: number;
  }>;
  summary: string;
  details: { changes: Change[] };
  first_content_at: string;
  latest_content_at: string;
  content_sequence: number;
  revision: number;
  expires_at: string;
};
type Movement = RetainedEntry<{ object_id: string; object_kind: string; label: string; property: string; before: Point; after: Point; displacement: Point }> & { category: 'movement' };
type Rename = RetainedEntry<{ object_id: string; object_kind: string; label: string; property: string; before: string; after: string }> & { category: 'rename' };
type LifecycleRecord = { object_id: string; object_kind: 'concept' | 'arrow'; label: string; property: 'record'; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type Lifecycle = RetainedEntry<LifecycleRecord> & {
  category: 'creation' | 'deletion';
  details: { action_id: string; command_id: string; target_ids: string[]; changes: LifecycleRecord[] };
  target_availability: Array<{ object_id: string; object_kind: string; available: boolean }>;
};
type PropertyRecord = { object_id: string; object_kind: 'concept' | 'arrow'; label: string; property: string; before: unknown; after: unknown };
type SavedProperty = RetainedEntry<PropertyRecord> & { category: 'property' | 'type-change' | 'direction' };
type Wiki = Omit<RetainedEntry<never>, 'details'> & { category: 'wiki'; details: Record<string, unknown> };
type FeedEntry = Movement | Rename | Lifecycle | SavedProperty | Wiki;
type Feed = { kb_id: string; revision: number; items: FeedEntry[]; next_cursor: string | null };
type ObservedResponse = { response: Response } | { error: unknown };
type ChangesState = {
  alice: UserSession;
  bob: UserSession;
  actorId: string;
  actorName: string;
  readerId: string;
  readerName: string;
  before: YjsEntity;
  graphBefore: StructuredGraphPayload;
  rename?: Rename;
  provisionalRename?: Rename;
  committedLabel?: string;
  draftLabel?: string;
  after?: Point;
  receipt?: AcceptanceReceipt;
  movement?: Movement;
  liveResponse?: Promise<ObservedResponse>;
  readerBaseline?: { revision: number; refreshNotBefore: number };
  stopLiveObservation?: () => Promise<void>;
  typedbStopped: boolean;
  hocuspocusNeedsStart: boolean;
  journalVolume?: string;
  createdConcept?: YjsEntity;
  createdArrow?: Record<string, unknown>;
  graphAfterCreation?: StructuredGraphPayload;
  creation?: Lifecycle;
  deletion?: Lifecycle;
  correctedBirthYear?: number;
  directionArrow?: Record<string, unknown>;
  savedProperties?: Partial<Record<SavedProperty['category'], SavedProperty>>;
  inspectionBefore?: { graph: StructuredGraphPayload; feed: Feed };
  selectedBefore?: YjsEntity[];
  selectedAfter?: Point[];
  bulkMovement?: Movement;
  wikiEntry?: Wiki;
  savedWikiMarkdown?: string;
  originalWikiText?: string;
  wikiDiagnostics?: string[];
  stopWikiDiagnostics?: () => void;
};
const states = new WeakMap<object, ChangesState>();
function stateFor(key: object): ChangesState {
  const state = states.get(key);
  if (!state) throw new Error('The real Changes workspace has not been provisioned');
  return state;
}
function requireChangesStack(): void {
  const contextValue = process.env.E2E_TEST_STACK_CONTEXT;
  const runId = process.env.E2E_DOCKER_RUN_ID;
  if (!PROJECT || !contextValue || !runId) throw new Error('Changes transport scenarios require the verified test-stack runner context');
  const context: { projectName: string; backend: string; hocuspocusControl: string; frontend: string } = JSON.parse(contextValue);
  if (PROJECT !== context.projectName) throw new Error('Changes container controls must target the runner-resolved Compose project');
  const owner: { runId: string; pid: number } = JSON.parse(readFileSync(new URL('../../../.test-stack.lock/owner.json', import.meta.url), 'utf8'));
  if (owner.runId !== runId || !Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error('Changes container controls require the active test-stack owner');
  process.kill(owner.pid, 0);
  const config: { name: string; services: Record<string, { ports?: Array<{ target: number; published: string | number }> }> } = JSON.parse(execFileSync(
    'docker', ['compose', '--project-name', PROJECT, 'config', '--format', 'json'],
    { cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ));
  if (config.name !== context.projectName) throw new Error('Changes Compose configuration no longer matches the runner-resolved project');
  for (const [name, value, resolved, service, target] of [
    ['BACKEND_URL', BACKEND_URL, context.backend, 'backend', 8000],
    ['HOCUSPOCUS_CONTROL_URL', CONTROL_URL, context.hocuspocusControl, 'hocuspocus', 1235],
    ['FRONTEND_URL', process.env.FRONTEND_URL || '', context.frontend, 'frontend', 5173],
  ] as const) {
    const url = new URL(value);
    const port = config.services[service]?.ports?.find((port) => Number(port.target) === target)?.published;
    if (value !== resolved || url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || !port || (url.port || '80') !== String(port)) throw new Error(`${name} must target the runner-resolved local Changes stack`);
  }
  if (!process.env.HOCUSPOCUS_SERVICE_TOKEN?.trim()) throw new Error('Changes transport scenarios require an explicit HOCUSPOCUS_SERVICE_TOKEN');
}
function compose(args: string[]): string {
  requireChangesStack();
  return execFileSync('docker', ['compose', '--project-name', PROJECT, ...args], {
    cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function journalVolume(container: string): string {
  const mounts: Array<{ Type: string; Destination: string; Name?: string }> = JSON.parse(execFileSync(
    'docker', ['inspect', '--format', '{{json .Mounts}}', container],
    { cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ));
  const volume = mounts.find((mount) => mount.Type === 'volume' && mount.Destination === '/app/data')?.Name;
  if (!volume) throw new Error('The Hocuspocus journal is not mounted on its persistent named volume');
  return volume;
}
async function healthy(request: APIRequestContext, url: string): Promise<void> {
  await expect.poll(async () => {
    try { return (await request.get(url, { timeout: 5_000 })).status(); }
    catch { return 0; }
  }, { timeout: 30_000, intervals: [250, 500, 1_000] }).toBe(200);
}
async function history(session: UserSession): Promise<Feed> {
  const response = await session.page.request.get(`${BACKEND_URL}/knowledgebases/${encodeURIComponent(session.kbSlug)}/changes`, {
    headers: { Authorization: `Bearer ${session.userToken}` }, timeout: 15_000,
  });
  expect(response.status(), 'Authorized retained history read').toBe(200);
  const feed: Feed = await response.json();
  expect(feed.kb_id).toBe(session.kbId);
  expect(Array.isArray(feed.items)).toBe(true);
  return feed;
}
function matchesTarget(entry: FeedEntry, state: ChangesState): entry is Movement {
  return entry.category === 'movement' && entry.targets.some((target) => target.object_id === state.before.concept_uuid);
}
function expectMovement(entry: Movement, state: ChangesState): void {
  if (!state.after) throw new Error('The real drag has not completed');
  expect(entry.group_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  expect(entry.kb_id).toBe(state.alice.kbId);
  expect(entry.command_kind).toBe('move');
  expect(entry.targets).toEqual([{ object_id: state.before.concept_uuid, object_kind: 'concept', label: SEED_PRIMARY_TITLE }]);
  expect(entry.contributors).toHaveLength(1);
  expect(entry.contributors[0]).toMatchObject({ user_id: state.actorId, name: state.actorName });
  expect(entry.contributors[0].user_id).not.toBe(state.readerId);
  expect(entry.details.changes).toEqual([{
    object_id: state.before.concept_uuid, object_kind: 'concept', label: SEED_PRIMARY_TITLE, property: 'position',
    before: { x: state.before.position_x, y: state.before.position_y }, after: state.after,
    displacement: { x: state.after.x - state.before.position_x, y: state.after.y - state.before.position_y },
  }]);
  expect(Date.parse(entry.first_content_at)).toBeLessThanOrEqual(Date.parse(entry.latest_content_at));
}
function retainedContent(entry: FeedEntry) {
  // Inactivity may complete a row between reads; that does not change its content identity or markers.
  return {
    group_id: entry.group_id, kb_id: entry.kb_id, category: entry.category, command_kind: entry.command_kind,
    targets: entry.targets, contributors: entry.contributors, summary: entry.summary, details: entry.details,
    first_content_at: entry.first_content_at, latest_content_at: entry.latest_content_at,
    content_sequence: entry.content_sequence, expires_at: entry.expires_at,
  };
}
async function readExactMovement(state: ChangesState): Promise<Movement> {
  await expect.poll(async () => (await history(state.bob)).items.filter((entry) => matchesTarget(entry, state)).length,
    { timeout: 30_000 }).toBe(1);
  const entries = (await history(state.bob)).items.filter((entry) => matchesTarget(entry, state));
  expect(entries).toHaveLength(1);
  expectMovement(entries[0], state);
  return entries[0];
}
function matchesConceptRename(entry: FeedEntry, state: ChangesState): entry is Rename {
  return entry.category === 'rename' && entry.details.changes.some((change) => change.object_kind === 'concept'
    && change.object_id === state.before.concept_uuid && change.property === 'label');
}
function isReaderFeed(state: ChangesState, response: Response): boolean {
  return new URL(response.url()).pathname === `/knowledgebases/${state.bob.kbSlug}/changes` && response.status() === 200;
}
async function rememberReaderBaseline(state: ChangesState, response: Response): Promise<Feed> {
  const feed: Feed = await response.json();
  expect(feed.kb_id).toBe(state.bob.kbId);
  await response.finished();
  const timing = response.request().timing();
  expect(timing.responseEnd).toBeGreaterThanOrEqual(0);
  const completedAt = timing.startTime + timing.responseEnd;
  // The reader schedules its fallback only after this response has completed.
  // Keep the real deadline, including earlier status/expiry timers, rather than shortening the observation timeout.
  let refreshNotBefore = completedAt + 30_000;
  for (const entry of feed.items) {
    refreshNotBefore = Math.min(refreshNotBefore, Math.max(completedAt + 1_000, Date.parse(entry.expires_at)));
    if (entry.status === 'active' && (entry.category === 'movement' || entry.category === 'rename')) {
      refreshNotBefore = Math.min(refreshNotBefore,
        Math.max(completedAt + 1_000, Date.parse(entry.latest_content_at) + (entry.category === 'rename' ? 120_000 : 30_000)));
    }
  }
  state.readerBaseline = { revision: feed.revision, refreshNotBefore };
  return feed;
}
async function observeLiveFeed(state: ChangesState, matches: (feed: Feed) => boolean | Promise<boolean>): Promise<void> {
  const baseline = state.readerBaseline;
  if (!baseline) throw new Error('The reader must present a completed pre-edit feed before observing live transport');
  const probe = await state.bob.page.evaluateHandle(({ kbId, slug }) => {
    const provider = window.yjsProvider;
    const generation = window.yjsStartup?.roomGeneration;
    if (!provider || provider.configuration.name !== `kb-${slug}` || !generation) throw new Error('No current reader transport');
    const signals: Array<{ revision: number; receivedAt: number }> = [];
    const receive = ({ payload }: { payload: string }) => {
      let message;
      try { message = JSON.parse(payload); } catch { return; }
      if (window.yjsProvider === provider && window.yjsStartup?.roomGeneration === generation
        && message?.type === 'changes-invalidated' && message.kb_id === kbId && message.room_generation === generation
        && Number.isSafeInteger(message.revision) && message.revision >= 0) {
        signals.push({ revision: message.revision, receivedAt: performance.timeOrigin + performance.now() });
      }
    };
    provider.on('stateless', receive);
    return { signals, stop: () => provider.off('stateless', receive) };
  }, { kbId: state.bob.kbId, slug: state.bob.kbSlug });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    state.stopLiveObservation = undefined;
    await probe.evaluate((observation) => { observation.stop(); });
    await probe.dispose();
  };
  state.stopLiveObservation = stop;
  state.liveResponse = state.bob.page.waitForResponse(async (response) => {
    if (!isReaderFeed(state, response)) return false;
    const feed: Feed = await response.json();
    if (feed.kb_id !== state.bob.kbId) return false;
    const requestedAt = response.request().timing().startTime;
    const signals = await probe.evaluate((observation) => observation.signals);
    if (!await matches(feed)) return false;
    return requestedAt < baseline.refreshNotBefore && signals.some((signal) => signal.receivedAt <= requestedAt
      && signal.revision > baseline.revision && signal.revision <= feed.revision);
  }, { timeout: 30_000 }).then(async (response) => {
    await rememberReaderBaseline(state, response);
    return response;
  }).finally(stop).then((response) => ({ response }), (error: unknown) => ({ error }));
}
async function observeLiveRename(state: ChangesState, after: string, newerThan = 0): Promise<void> {
  await observeLiveFeed(state, (feed) => feed.items.some((entry) => matchesConceptRename(entry, state)
    && entry.revision > newerThan && entry.details.changes[0].after === after));
}
async function observedRename(state: ChangesState, after: string): Promise<Rename> {
  if (!state.liveResponse) throw new Error('No live rename response was armed before editing');
  const observed = await state.liveResponse;
  if ('error' in observed) throw observed.error;
  const feed: Feed = await observed.response.json();
  const entries = feed.items.filter((entry) => matchesConceptRename(entry, state));
  expect(entries).toHaveLength(1);
  const entry = entries[0];
  expect(entry.kb_id).toBe(state.alice.kbId);
  expect(entry.command_kind).toBe('set-field');
  expect(entry.contributors).toHaveLength(1);
  expect(entry.contributors[0]).toMatchObject({ user_id: state.actorId, name: state.actorName });
  expect(entry.details.changes).toEqual([{
    object_id: state.before.concept_uuid, object_kind: 'concept', label: state.before.label,
    property: 'label', before: state.before.label, after,
  }]);
  return entry;
}
async function assertRenameDrawer(state: ChangesState, after: string): Promise<void> {
  const row = state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem')
    .filter({ has: state.bob.page.getByRole('button', { name: `Renamed ${state.before.label}`, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(state.actorName, { exact: true })).toBeVisible();
  await expect(row).toContainText(after);
}
async function assertRenamedGraph(state: ChangesState): Promise<void> {
  if (!state.committedLabel || !state.receipt) throw new Error('No committed label and durable receipt');
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(response.status).toBe(200);
  expect(response.json.checkpoint).toMatchObject({ kb_id: state.receipt.kb_id, data_epoch: state.receipt.data_epoch });
  expect(response.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  const expected = structuredClone(state.graphBefore);
  const original = expected.concepts.find((record) => record.concept_uuid === state.before.concept_uuid);
  const current = response.json.concepts.find((record) => record.concept_uuid === state.before.concept_uuid);
  if (!original || !current) throw new Error('The renamed concept disappeared');
  original.label = state.committedLabel;
  original.updated_at = current.updated_at;
  expected.checkpoint = response.json.checkpoint;
  expect(response.json).toEqual(expected);
  for (const session of [state.alice, state.bob]) {
    await expect.poll(async () => (await getYjsEntity(session.page, state.before.concept_uuid))?.label).toBe(state.committedLabel);
  }
}
async function assertGraph(state: ChangesState): Promise<void> {
  if (!state.after || !state.receipt) throw new Error('Missing accepted movement');
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(response.status).toBe(200);
  expect(response.json.checkpoint).toMatchObject({ kb_id: state.receipt.kb_id, data_epoch: state.receipt.data_epoch });
  expect(response.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  expect(response.json.concepts).toHaveLength(SEED_TOTAL_ENTITY_COUNT);
  expect(response.json.concepts.find((concept) => concept.concept_uuid === state.before.concept_uuid)).toMatchObject({
    concept_uuid: state.before.concept_uuid, label: SEED_PRIMARY_TITLE, type_name: state.before.type_name,
    position_x: state.after.x, position_y: state.after.y,
  });
  for (const session of [state.alice, state.bob]) {
    await expect.poll(async () => {
      const concept = await getYjsEntity(session.page, state.before.concept_uuid);
      return concept && { x: concept.position_x, y: concept.position_y };
    }).toEqual(state.after);
  }
}
async function assertDrawer(state: ChangesState): Promise<void> {
  const row = state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem')
    .filter({ has: state.bob.page.getByRole('button', { name: `Moved ${SEED_PRIMARY_TITLE}`, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(state.actorName, { exact: true })).toBeVisible();
  const summary = row.getByRole('button', { name: `Moved ${SEED_PRIMARY_TITLE}`, exact: true });
  await summary.click();
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
  const values = state.movement?.details.changes[0];
  if (!values) throw new Error('No retained movement was read');
  const netX = values.displacement.x > 0 ? `+${values.displacement.x}` : String(values.displacement.x);
  const netY = values.displacement.y > 0 ? `+${values.displacement.y}` : String(values.displacement.y);
  await expect(row.getByText(`(${values.before.x}, ${values.before.y})`, { exact: true })).toBeVisible();
  await expect(row.getByText(`(${values.after.x}, ${values.after.y})`, { exact: true })).toBeVisible();
  await expect(row.getByText(`(${netX}, ${netY})`, { exact: true })).toBeVisible();
}
async function dragAndAccept(state: ChangesState): Promise<void> {
  await state.alice.graphPage.waitForViewportStable();
  await state.alice.graphPage.dragNode(state.alice.graphPage.getNodeById(state.before.concept_uuid), 80, 55);
  await expect.poll(async () => {
    const moved = await getYjsEntity(state.alice.page, state.before.concept_uuid);
    return moved !== null && moved.position_x > state.before.position_x && moved.position_y > state.before.position_y;
  }).toBe(true);
  const moved = await getYjsEntity(state.alice.page, state.before.concept_uuid);
  if (!moved) throw new Error('The dragged concept disappeared');
  state.after = { x: moved.position_x, y: moved.position_y };
  expect(state.after.x).toBeGreaterThan(state.before.position_x);
  expect(state.after.y).toBeGreaterThan(state.before.position_y);
  await expect.poll(async () => {
    const remote = await getYjsEntity(state.bob.page, state.before.concept_uuid);
    return remote && { x: remote.position_x, y: remote.position_y };
  }).toEqual(state.after);
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
  expect(state.receipt.kb_id).toBe(state.alice.kbId);
  expect(state.receipt.accepted_sequence).toBeGreaterThan(0);
}
async function journalStatus(session: UserSession): Promise<AcceptanceReceipt & { retired_sequence: number }> {
  return session.page.evaluate((slug) => {
    const provider = window.yjsProvider;
    const generation = window.yjsStartup?.roomGeneration;
    if (!provider || provider.configuration.name !== `kb-${slug}` || !generation) throw new Error('No current authenticated journal transport');
    const pending = Promise.withResolvers<AcceptanceReceipt & { retired_sequence: number }>();
    const requestId = crypto.randomUUID();
    const timeout = setTimeout(() => {
      provider.off('stateless', receive);
      pending.reject(new Error('Journal projection status timed out'));
    }, 10_000);
    function receive({ payload }: { payload: string }) {
      let receipt;
      try { receipt = JSON.parse(payload); } catch { return; }
      if (receipt.type !== 'projection-status' || receipt.request_id !== requestId || receipt.room_generation !== generation) return;
      clearTimeout(timeout);
      provider.off('stateless', receive);
      if (receipt.status !== 'ok') pending.reject(new Error(receipt.errorCode));
      else pending.resolve(receipt);
    }
    provider.on('stateless', receive);
    provider.sendStateless(JSON.stringify({ type: 'projection-status', request_id: requestId, room_generation: generation }));
    return pending.promise;
  }, session.kbSlug);
}

After(async ({ scenarioKey, request }) => {
  const state = states.get(scenarioKey);
  if (!state) return;
  await state.stopLiveObservation?.();
  state.stopWikiDiagnostics?.();
  if (state.hocuspocusNeedsStart) compose(['up', '-d', '--no-deps', 'hocuspocus']);
  if (state.typedbStopped) {
    compose(['start', 'typedb']);
    await healthy(request, `${BACKEND_URL}/health/typedb`);
  }
});

Given('Alice and Bob share the accepted Music seed graph for Changes', async ({ createUserSession, workspaceFactory, scenarioKey }) => {
  requireChangesStack();
  test.setTimeout(120_000);
  const options = { kbKey: 'retained-changes', teamKey: 'changes-editors', schemaName: SEED_SCHEMA_NAME };
  const alice = await createUserSession('Alice', options);
  const bob = await createUserSession('Bob', options);
  const actor = await workspaceFactory.getOrCreateAccount('Alice');
  const reader = await workspaceFactory.getOrCreateAccount('Bob');
  expect(actor.userId).not.toBe(reader.userId);
  expect(alice.kbId).toBe(bob.kbId);
  expect(alice.kbSlug).toBe(bob.kbSlug);
  await Promise.all([waitForYjsConnection(alice.page), waitForYjsConnection(bob.page)]);
  await Promise.all([alice.graphPage.waitForViewportStable(), bob.graphPage.waitForViewportStable()]);
  await flushKnowledgebaseDocument(alice.page, CONTROL_URL, alice.kbSlug, resolveHocuspocusServiceToken());
  const before = await getYjsEntityByLabel(alice.page, SEED_PRIMARY_TITLE);
  if (!before) throw new Error('The supported Music seed concept is unavailable');
  expect(Number.isFinite(before.position_x)).toBe(true);
  expect(Number.isFinite(before.position_y)).toBe(true);
  await expect.poll(() => getYjsEntity(bob.page, before.concept_uuid)).toEqual(before);
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, alice.kbSlug, resolveHocuspocusServiceToken());
  expect(saved.status).toBe(200);
  expect(saved.json.concepts).toHaveLength(SEED_TOTAL_ENTITY_COUNT);
  expect(saved.json.concepts.find((concept) => concept.concept_uuid === before.concept_uuid)).toMatchObject({
    label: SEED_PRIMARY_TITLE, position_x: before.position_x, position_y: before.position_y,
  });
  expect((await history(bob)).items).toEqual([]);
  states.set(scenarioKey, { alice, bob, actorId: actor.userId, actorName: actor.name, readerId: reader.userId, readerName: reader.name, before,
    graphBefore: structuredClone(saved.json), typedbStopped: false, hocuspocusNeedsStart: false });
});

Given('Bob opens latest Changes before Alice edits', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const baseline = state.bob.page.waitForResponse((response) => isReaderFeed(state, response));
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  expect((await rememberReaderBaseline(state, await baseline)).items).toEqual([]);
  await expect(state.bob.page.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
  await expect(state.bob.page.getByText('No changes in the last 90 days.', { exact: true })).toBeVisible();
});

When('Alice completes a real concept drag and durably accepts it', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  await observeLiveFeed(state, (feed) => feed.items.some((entry) => matchesTarget(entry, state)));
  await dragAndAccept(state);
});

Then("Bob sees Alice's exact retained movement live without reopening Changes", async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const stored = await readExactMovement(state);
  if (!state.liveResponse) throw new Error('No live reader observation was armed before the drag');
  const observed = await state.liveResponse;
  if ('error' in observed) throw observed.error;
  const feed: Feed = await observed.response.json();
  const entries = feed.items.filter((entry) => matchesTarget(entry, state));
  expect(entries).toHaveLength(1);
  expectMovement(entries[0], state);
  expect(retainedContent(entries[0])).toEqual(retainedContent(stored));
  state.movement = entries[0];
  await expect(state.bob.page.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
  await assertDrawer(state);
  await assertGraph(state);
});

When('Bob reloads and reopens Changes from application-owned entry state', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  await state.bob.page.reload({ waitUntil: 'domcontentloaded' });
  await state.bob.graphPage.waitForGraphLoaded();
  await waitForYjsConnection(state.bob.page, 30_000);
  const entry = await state.bob.page.evaluate(() => JSON.parse(window.sessionStorage.getItem('kg.kb.currentEntry') || 'null'));
  expect(entry).toMatchObject({ kbId: state.bob.kbId, accountId: state.readerId, kbSlug: state.bob.kbSlug });
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
});

Then('the same retained movement and graph values remain readable', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.movement) throw new Error('The original retained group identity was not recorded');
  const stored = await readExactMovement(state);
  expect(retainedContent(stored)).toEqual(retainedContent(state.movement));
  await assertDrawer(state);
  await assertGraph(state);
});

When('the Changes stack pauses TypeDB projection', async ({ scenarioKey }) => {
  test.setTimeout(180_000);
  const state = stateFor(scenarioKey);
  state.typedbStopped = true;
  compose(['stop', 'typedb']);
});

When('Alice completes a real drag accepted while projection is pending', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.typedbStopped) throw new Error('Projection must be unavailable before the movement');
  await dragAndAccept(state);
  expect(state.receipt!.accepted_sequence).toBeGreaterThan(state.receipt!.applied_sequence);
});

When('the Changes Hocuspocus container is recreated on its original journal volume', async ({ scenarioKey, request }) => {
  const state = stateFor(scenarioKey);
  if (!state.receipt || !state.typedbStopped) throw new Error('A durable movement receipt must precede replacement before projection');
  const previous = compose(['ps', '-q', 'hocuspocus']);
  expect(previous).not.toBe('');
  state.journalVolume = journalVolume(previous);
  state.hocuspocusNeedsStart = true;
  compose(['kill', '-s', 'SIGKILL', 'hocuspocus']);
  // The established safety scenario's force-recreate mechanics preserve the named volume.
  compose(['up', '-d', '--no-deps', '--force-recreate', 'hocuspocus']);
  state.hocuspocusNeedsStart = false;
  const replacement = compose(['ps', '-q', 'hocuspocus']);
  expect(replacement).not.toBe(previous);
  expect(journalVolume(replacement)).toBe(state.journalVolume);
  await healthy(request, `${CONTROL_URL}/health`);
});

When('TypeDB returns and both Changes users reload', async ({ scenarioKey, request }) => {
  const state = stateFor(scenarioKey);
  compose(['start', 'typedb']);
  await healthy(request, `${BACKEND_URL}/health/typedb`);
  state.typedbStopped = false;
  for (const session of [state.alice, state.bob]) {
    await session.page.reload({ waitUntil: 'domcontentloaded' });
    await session.graphPage.waitForGraphLoaded();
    await waitForYjsConnection(session.page, 30_000);
  }
});

Then('the recovered graph and retained movement contain the exact accepted values', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  state.movement = await readExactMovement(state);
  await assertGraph(state);
});

When('the journal retires the accepted change payload', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const receipt = state.receipt;
  if (!receipt) throw new Error('Missing accepted change checkpoint');
  await expect.poll(async () => {
    const status = await journalStatus(state.alice);
    expect(status.kb_id).toBe(receipt.kb_id);
    expect(status.data_epoch).toBe(receipt.data_epoch);
    return status.retired_sequence;
  }, { timeout: 30_000 }).toBeGreaterThanOrEqual(receipt.accepted_sequence);
});

When('Alice saves the canvas concept title as {string}', async ({ scenarioKey }, label: string) => {
  const state = stateFor(scenarioKey);
  state.committedLabel = label;
  await observeLiveRename(state, label);
  const node = state.alice.graphPage.getNodeById(state.before.concept_uuid);
  await node.dblclick();
  const input = node.getByRole('textbox');
  await expect(input).toBeVisible();
  await input.fill(label);
  await input.press('Enter');
  await expect(input).not.toBeVisible();
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
});

Then('Bob sees the committed concept rename live', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.committedLabel) throw new Error('No committed concept label');
  state.rename = await observedRename(state, state.committedLabel);
  await assertRenameDrawer(state, state.committedLabel);
  await assertRenamedGraph(state);
});

When('Alice leaves a live detail-title draft {string}', async ({ scenarioKey }, label: string) => {
  const state = stateFor(scenarioKey);
  if (!state.rename || !state.committedLabel) throw new Error('The committed rename has not been observed');
  state.draftLabel = label;
  await observeLiveRename(state, label, state.rename.revision);
  await state.alice.graphPage.getNodeById(state.before.concept_uuid).click();
  const title = state.alice.page.getByTestId('detail-panel').getByRole('button', { name: state.committedLabel, exact: true });
  await expect(title).toHaveText(state.committedLabel);
  await title.press('Enter');
  const input = state.alice.page.getByLabel('Edit concept title', { exact: true });
  await input.fill(label);
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
  await expect(input).toBeVisible();
  await expect(input).toHaveValue(label);
});

Then('Bob sees the provisional concept rename without reopening Changes', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.rename || !state.draftLabel) throw new Error('No committed baseline and open draft');
  state.provisionalRename = await observedRename(state, state.draftLabel);
  expect(state.provisionalRename.group_id).toBe(state.rename.group_id);
  expect(state.provisionalRename.content_sequence).toBeGreaterThan(state.rename.content_sequence);
  await assertRenameDrawer(state, state.draftLabel);
});

When('Alice cancels the detail-title draft with Escape', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.committedLabel || !state.provisionalRename) throw new Error('No observed provisional input');
  await observeLiveRename(state, state.committedLabel, state.provisionalRename.revision);
  const input = state.alice.page.getByLabel('Edit concept title', { exact: true });
  await input.press('Escape');
  await expect(input).not.toBeVisible();
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
});

Then('Bob sees the original committed rename markers restored without a draft entry', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.rename || !state.committedLabel || !state.draftLabel) throw new Error('No recorded input baseline');
  const corrected = await observedRename(state, state.committedLabel);
  expect(retainedContent(corrected)).toEqual(retainedContent(state.rename));
  await assertRenameDrawer(state, state.committedLabel);
  await expect(state.bob.page.getByRole('list', { name: 'Retained changes', exact: true })).not.toContainText(state.draftLabel);
  await assertRenamedGraph(state);
});

Then('the same committed concept rename and unchanged wiki survive reload', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.rename || !state.committedLabel) throw new Error('No recorded committed rename');
  const entries = (await history(state.bob)).items.filter((entry) => matchesConceptRename(entry, state));
  expect(entries).toHaveLength(1);
  expect(retainedContent(entries[0])).toEqual(retainedContent(state.rename));
  await assertRenameDrawer(state, state.committedLabel);
  await assertRenamedGraph(state);
});

function lifecycleEntries(feed: Feed, category: Lifecycle['category']): Lifecycle[] {
  return feed.items.filter((entry): entry is Lifecycle => entry.category === category);
}
async function observeLiveLifecycle(state: ChangesState, category: Lifecycle['category']): Promise<void> {
  await observeLiveFeed(state, (feed) => lifecycleEntries(feed, category).length === 1);
}
async function observedLifecycle(state: ChangesState, category: Lifecycle['category']): Promise<Lifecycle> {
  if (!state.liveResponse) throw new Error('No live lifecycle response was armed before the action');
  const observed = await state.liveResponse;
  if ('error' in observed) throw observed.error;
  const entries = lifecycleEntries(await observed.response.json(), category);
  expect(entries).toHaveLength(1);
  const entry = entries[0];
  expect(entry.kb_id).toBe(state.alice.kbId);
  expect(entry.contributors).toHaveLength(1);
  expect(entry.contributors[0]).toMatchObject({ user_id: state.actorId, name: state.actorName });
  expect(entry.contributors[0].user_id).not.toBe(state.readerId);
  return entry;
}
function lifecycleRow(state: ChangesState, entry: Lifecycle) {
  return state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem')
    .filter({ has: state.bob.page.getByRole('button', { name: entry.summary, exact: true }) });
}
function expectedHistoricalRecord(kind: LifecycleRecord['object_kind'], record: Record<string, unknown>) {
  const fields = kind === 'concept'
    ? ['concept_uuid', 'type_name', 'label', 'position_x', 'position_y', 'description']
    : ['arrow_uuid', 'type_name', 'source_concept_uuid', 'target_concept_uuid', 'label_forward', 'label_backward', 'flipped_direction', 'description'];
  return Object.fromEntries(fields.filter((field) => field in record).map((field) => [field, record[field]]));
}
async function assertLifecycleSurvivors(state: ChangesState): Promise<void> {
  if (!state.graphAfterCreation || !state.createdConcept || !state.createdArrow || !state.receipt) throw new Error('No accepted compound creation/cascade state');
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(response.status).toBe(200);
  expect(response.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  const expected = structuredClone(state.graphAfterCreation);
  expected.concepts = expected.concepts.filter((record) => record.concept_uuid !== state.before.concept_uuid);
  expected.arrows = expected.arrows.filter((record) => record.source_concept_uuid !== state.before.concept_uuid && record.target_concept_uuid !== state.before.concept_uuid);
  expected.checkpoint = response.json.checkpoint;
  expect(response.json).toEqual(expected);
  for (const session of [state.alice, state.bob]) {
    await expect.poll(() => getYjsEntity(session.page, state.before.concept_uuid)).toBeNull();
    await expect.poll(() => getYjsEntity(session.page, state.createdConcept!.concept_uuid)).toEqual(state.createdConcept);
  }
}

When('Alice creates a concept and arrow together from the original concept handle', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const previous = { concepts: state.graphBefore.concepts.map((record) => String(record.concept_uuid)),
    arrows: state.graphBefore.arrows.map((record) => String(record.arrow_uuid)) };
  const newIds = () => state.alice.page.evaluate((before) => ({
    concepts: [...(window.ydoc?.getMap('entities').keys() ?? [])].filter((id) => !before.concepts.includes(id)),
    arrows: [...(window.ydoc?.getMap('edges').keys() ?? [])].filter((id) => !before.arrows.includes(id)),
  }), previous);
  await observeLiveLifecycle(state, 'creation');
  await state.alice.graphPage.dragHandleToEmpty(state.alice.graphPage.getNodeById(state.before.concept_uuid), 'right');
  await expect.poll(async () => { const ids = await newIds(); return { concepts: ids.concepts.length, arrows: ids.arrows.length }; }).toEqual({ concepts: 1, arrows: 1 });
  const ids = await newIds();
  await expect(state.alice.page.getByTestId('type-selector-menu')).toBeVisible();
  await state.alice.page.getByTestId('tsm-type-unidentified_flying_concept').click();
  const input = state.alice.page.getByLabel('Edit edge label', { exact: true });
  await expect(input).toBeVisible();
  await input.press('Enter');
  await expect(input).not.toBeVisible();
  const created = await getYjsEntity(state.alice.page, ids.concepts[0]);
  if (!created) throw new Error('The actual compound-created concept is unavailable');
  state.createdConcept = created;
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
  await flushKnowledgebaseDocument(state.alice.page, CONTROL_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(saved.status).toBe(200);
  state.graphAfterCreation = saved.json;
  state.createdArrow = saved.json.arrows.find((record) => record.arrow_uuid === ids.arrows[0]);
  if (!state.createdArrow) throw new Error('The actual compound-created arrow was not checkpointed');
  expect(state.createdArrow).toMatchObject({ source_concept_uuid: state.before.concept_uuid, target_concept_uuid: created.concept_uuid });
  expect(saved.json.concepts.find((record) => record.concept_uuid === created.concept_uuid)).toMatchObject({
    label: created.label, type_name: created.type_name, position_x: created.position_x, position_y: created.position_y,
  });
});

Then('Bob sees one attributed creation containing both new objects live', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.createdConcept || !state.createdArrow || !state.graphAfterCreation) throw new Error('No actual compound creation was captured');
  const entry = await observedLifecycle(state, 'creation');
  state.creation = entry;
  const nodeId = state.createdConcept.concept_uuid;
  const arrowId = String(state.createdArrow.arrow_uuid);
  expect(entry.command_kind).toBe('create');
  expect([...entry.details.target_ids].sort()).toEqual([nodeId, arrowId].sort());
  expect(entry.targets.map((target) => `${target.object_kind}:${target.object_id}`).sort()).toEqual([`concept:${nodeId}`, `arrow:${arrowId}`].sort());
  expect(entry.details.changes).toHaveLength(2);
  for (const [kind, id, record] of [
    ['concept', nodeId, state.graphAfterCreation.concepts.find((record) => record.concept_uuid === nodeId)],
    ['arrow', arrowId, state.createdArrow],
  ] as const) {
    if (!record) throw new Error('A created graph record is missing');
    const change = entry.details.changes.find((item) => item.object_kind === kind && item.object_id === id);
    expect(change).toMatchObject({ property: 'record', before: null, after: expectedHistoricalRecord(kind, record) });
    expect(entry.target_availability).toContainEqual({ object_id: id, object_kind: kind, available: true });
  }
  await expect.poll(() => getYjsEntity(state.bob.page, nodeId)).toEqual(state.createdConcept);
  const row = lifecycleRow(state, entry);
  await expect(row).toHaveCount(1);
  await expect(row.getByText(state.actorName, { exact: true })).toBeVisible();
  await row.getByRole('button', { name: entry.summary, exact: true }).click();
  await expect(row).toContainText(nodeId);
  await expect(row).toContainText(arrowId);
});

When('Alice confirms deletion of the original concept and its connected content', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.graphAfterCreation || !state.createdArrow) throw new Error('No checkpointed compound creation');
  const parent = state.graphAfterCreation.concepts.find((record) => record.concept_uuid === state.before.concept_uuid);
  expect(parent?.wiki_content).toContain(state.before.label);
  await observeLiveLifecycle(state, 'deletion');
  await state.alice.graphPage.clickNodeByLabel(state.before.label);
  await expect(state.alice.graphPage.getNodeById(state.before.concept_uuid)).toHaveClass(/selected/);
  await state.alice.graphPage.waitForViewportStable();
  await state.alice.page.keyboard.press('Backspace');
  const dialog = state.alice.page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  await state.alice.page.getByTestId('delete-confirm-button').click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => getYjsEntity(state.alice.page, state.before.concept_uuid)).toBeNull();
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
  await flushKnowledgebaseDocument(state.alice.page, CONTROL_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
});

Then('Bob sees one historical cascade while the newly created concept survives', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.createdConcept || !state.createdArrow || !state.graphAfterCreation || !state.creation) throw new Error('No actual pre-cascade graph');
  const entry = await observedLifecycle(state, 'deletion');
  state.deletion = entry;
  const arrows = state.graphAfterCreation.arrows.filter((record) => record.source_concept_uuid === state.before.concept_uuid || record.target_concept_uuid === state.before.concept_uuid);
  expect(arrows.some((record) => record.arrow_uuid === state.createdArrow!.arrow_uuid)).toBe(true);
  const affected = [`concept:${state.before.concept_uuid}`, `wiki:${state.before.concept_uuid}`, ...arrows.map((record) => `arrow:${record.arrow_uuid}`)].sort();
  expect(entry.command_kind).toBe('delete');
  expect(entry.details.target_ids).toEqual([state.before.concept_uuid]);
  expect(entry.targets.map((target) => `${target.object_kind}:${target.object_id}`).sort()).toEqual(affected);
  expect(entry.details.changes.map((change) => `${change.object_kind}:${change.object_id}`).sort()).toEqual(affected.filter((id) => !id.startsWith('wiki:')));
  for (const change of entry.details.changes) {
    const record = change.object_kind === 'concept'
      ? state.graphAfterCreation.concepts.find((record) => record.concept_uuid === change.object_id)
      : arrows.find((record) => record.arrow_uuid === change.object_id);
    if (!record) throw new Error('The before-delete historical graph record is missing');
    expect(change.after).toBeNull();
    expect(change.before).toMatchObject(expectedHistoricalRecord(change.object_kind, record));
  }
  expect(entry.target_availability.map((target) => `${target.object_kind}:${target.object_id}`).sort()).toEqual(affected);
  expect(entry.target_availability.every((target) => target.available === false)).toBe(true);
  const feed = await history(state.bob);
  const creation = lifecycleEntries(feed, 'creation');
  expect(creation).toHaveLength(1);
  expect(retainedContent(creation[0])).toEqual(retainedContent(state.creation));
  expect(creation[0].target_availability).toEqual(expect.arrayContaining([
    { object_id: state.createdConcept.concept_uuid, object_kind: 'concept', available: true },
    { object_id: String(state.createdArrow.arrow_uuid), object_kind: 'arrow', available: false },
  ]));
  await assertLifecycleSurvivors(state);
  const row = lifecycleRow(state, entry);
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: entry.summary, exact: true }).click();
  await expect(row.getByText(state.before.label, { exact: true }).first()).toBeVisible();
  for (const target of entry.targets) await expect(row).toContainText(target.object_id);
});

Then('the same creation and deletion identities and surviving graph remain readable', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.creation || !state.deletion) throw new Error('No observed lifecycle history');
  const feed = await history(state.bob);
  for (const expected of [state.creation, state.deletion]) {
    const entries = lifecycleEntries(feed, expected.category);
    expect(entries).toHaveLength(1);
    expect(retainedContent(entries[0])).toEqual(retainedContent(expected));
    await expect(lifecycleRow(state, entries[0])).toHaveCount(1);
  }
  await assertLifecycleSurvivors(state);
});

function savedPropertyEntries(feed: Feed, category: SavedProperty['category']): SavedProperty[] {
  return feed.items.filter((entry): entry is SavedProperty => entry.category === category);
}
async function observeSavedProperty(state: ChangesState, category: SavedProperty['category']): Promise<void> {
  await observeLiveFeed(state, (feed) => savedPropertyEntries(feed, category).length === 1);
}
async function observedSavedProperty(state: ChangesState, category: SavedProperty['category']): Promise<SavedProperty> {
  if (!state.liveResponse) throw new Error('No saved property response was armed before editing');
  const observed = await state.liveResponse;
  if ('error' in observed) throw observed.error;
  const entries = savedPropertyEntries(await observed.response.json(), category);
  expect(entries).toHaveLength(1);
  expect(entries[0].contributors).toHaveLength(1);
  expect(entries[0].contributors[0]).toMatchObject({ user_id: state.actorId, name: state.actorName });
  state.savedProperties = { ...state.savedProperties, [category]: entries[0] };
  const row = state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem')
    .filter({ has: state.bob.page.getByRole('button', { name: entries[0].summary, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(state.actorName, { exact: true })).toBeVisible();
  return entries[0];
}
async function assertSavedPropertyGraph(state: ChangesState): Promise<void> {
  if (!state.receipt || state.correctedBirthYear === undefined || !state.directionArrow) throw new Error('No accepted property/direction/type state');
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(response.status).toBe(200);
  expect(response.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  const original = state.graphBefore.concepts.find((record) => record.concept_uuid === state.before.concept_uuid);
  const current = response.json.concepts.find((record) => record.concept_uuid === state.before.concept_uuid);
  if (!original || !current) throw new Error('The changed concept disappeared');
  expect(current.type_name).toBe('band');
  expect(current).not.toHaveProperty('birth_year');
  for (const field of ['concept_uuid', 'label', 'description', 'position_x', 'position_y', 'wiki_content']) expect(current[field]).toEqual(original[field]);
  expect(response.json.concepts.filter((record) => record.concept_uuid !== state.before.concept_uuid))
    .toEqual(state.graphBefore.concepts.filter((record) => record.concept_uuid !== state.before.concept_uuid));
  const expectedArrows = state.graphBefore.arrows.map((record) => record.arrow_uuid === state.directionArrow!.arrow_uuid
    ? { ...record, flipped_direction: !record.flipped_direction,
      updated_at: response.json.arrows.find((current) => current.arrow_uuid === record.arrow_uuid)?.updated_at } : record);
  expect(response.json.arrows).toEqual(expectedArrows);
  for (const session of [state.alice, state.bob]) {
    await expect.poll(async () => (await getYjsEntity(session.page, state.before.concept_uuid))?.type_name).toBe('band');
    expect(await getYjsEntity(session.page, state.before.concept_uuid)).not.toHaveProperty('birth_year');
  }
}

When('Alice increments the original musician birth year through its property input', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const previous = state.graphBefore.concepts.find((record) => record.concept_uuid === state.before.concept_uuid)?.birth_year;
  if (typeof previous !== 'number') throw new Error('The representative musician has no saved birth year');
  state.correctedBirthYear = previous + 1;
  await state.alice.graphPage.clickNodeByLabel(state.before.label);
  const input = state.alice.page.getByLabel(/^Birth Year:/);
  await expect(input).toHaveValue(String(previous));
  await observeSavedProperty(state, 'property');
  await input.press('ArrowUp');
  await expect(input).toHaveValue(String(state.correctedBirthYear));
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
});
Then('Bob sees the actual saved birth-year correction live', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.receipt || state.correctedBirthYear === undefined) throw new Error('No accepted numeric correction');
  const entry = await observedSavedProperty(state, 'property');
  expect(entry.details.changes).toEqual([{
    object_id: state.before.concept_uuid, object_kind: 'concept', label: state.before.label, property: 'birth_year',
    before: state.correctedBirthYear! - 1, after: state.correctedBirthYear,
  }]);
  const receipt = state.receipt;
  await expect.poll(async () => {
    const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
    expect(saved.status).toBe(200);
    expect(saved.json.checkpoint).toMatchObject({ kb_id: receipt.kb_id, data_epoch: receipt.data_epoch });
    if (saved.json.checkpoint!.applied_sequence < receipt.accepted_sequence) return null;
    return saved.json.concepts.find((record) => record.concept_uuid === state.before.concept_uuid)?.birth_year;
  }, { timeout: 30_000 }).toBe(state.correctedBirthYear);
  await expect.poll(async () => (await getYjsEntity(state.bob.page, state.before.concept_uuid))?.birth_year).toBe(state.correctedBirthYear);
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(state.bob.page.getByRole('list', { name: 'Retained changes', exact: true })).toBeHidden();
  await state.bob.graphPage.clickNodeByLabel(state.before.label);
  await expect(state.bob.page.getByLabel(/^Birth Year:/)).toHaveValue(String(state.correctedBirthYear));
  const reopened = state.bob.page.waitForResponse((response) => isReaderFeed(state, response));
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  await rememberReaderBaseline(state, await reopened);
  await expect(state.bob.page.getByRole('list', { name: 'Retained changes', exact: true })).toBeVisible();
});
When('Alice flips an existing arrow through its real direction command', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  state.directionArrow = state.graphBefore.arrows.find((record) => record.source_concept_uuid === state.before.concept_uuid
    && typeof record.label_backward === 'string' && record.label_backward.trim() !== '');
  if (!state.directionArrow) throw new Error('The seed has no supported arrow with both directional labels');
  await state.alice.page.getByRole('button', { name: 'Close panel', exact: true }).click();
  await state.alice.page.getByRole('button', { name: 'Fit Map', exact: true }).click();
  await state.alice.graphPage.waitForViewportStable();
  await observeSavedProperty(state, 'direction');
  await state.alice.graphPage.contextClickEdgeById(String(state.directionArrow.arrow_uuid));
  await state.alice.page.getByRole('button', { name: 'Flip Direction', exact: true }).click();
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
});
Then('Bob sees the saved direction without changed endpoints or labels', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.directionArrow) throw new Error('No direction command was performed');
  const entry = await observedSavedProperty(state, 'direction');
  expect(entry.details.changes).toEqual([{
    object_id: state.directionArrow.arrow_uuid, object_kind: 'arrow', label: state.directionArrow.label_forward,
    property: 'flipped_direction', before: state.directionArrow.flipped_direction, after: !state.directionArrow.flipped_direction,
  }]);
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  const current = saved.json.arrows.find((record) => record.arrow_uuid === state.directionArrow!.arrow_uuid);
  expect(current).toEqual({ ...state.directionArrow, flipped_direction: !state.directionArrow.flipped_direction, updated_at: current?.updated_at });
});
When('Alice changes the original musician to a band through the type selector', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  await observeSavedProperty(state, 'type-change');
  await state.alice.graphPage.getNodeById(state.before.concept_uuid).click({ button: 'right' });
  await state.alice.page.getByRole('button', { name: 'Change Type', exact: true }).click();
  await expect(state.alice.page.getByTestId('type-selector-menu')).toBeVisible();
  await state.alice.page.getByTestId('tsm-type-band').click();
  await expect.poll(async () => (await getYjsEntity(state.alice.page, state.before.concept_uuid))?.type_name).toBe('band');
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
});
Then('Bob sees one atomic type replacement with the old subtype values', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const entry = await observedSavedProperty(state, 'type-change');
  expect(entry.details.changes).toHaveLength(1);
  expect(entry.details.changes[0]).toMatchObject({
    object_id: state.before.concept_uuid, object_kind: 'concept', property: 'typed',
    before: { type_name: state.before.type_name, birth_year: state.correctedBirthYear }, after: { type_name: 'band' },
  });
  expect(entry.details.changes[0].after).not.toHaveProperty('birth_year');
  await assertSavedPropertyGraph(state);
});
Then('the same property direction and type records and current graph survive reload', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.savedProperties) throw new Error('No observed property records');
  const feed = await history(state.bob);
  for (const category of ['property', 'direction', 'type-change'] as const) {
    const expected = state.savedProperties[category];
    if (!expected) throw new Error(`The ${category} entry was not observed live`);
    const entries = savedPropertyEntries(feed, category);
    expect(entries).toHaveLength(1);
    expect(retainedContent(entries[0])).toEqual(retainedContent(expected));
  }
  await assertSavedPropertyGraph(state);
});

When('Bob follows the retained arrow from an open current concept', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const direction = state.savedProperties?.direction;
  if (!direction || !state.directionArrow) throw new Error('No retained arrow is available for current-object navigation');
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.bob.kbSlug, resolveHocuspocusServiceToken());
  expect(saved.status).toBe(200);
  state.inspectionBefore = { graph: saved.json, feed: await history(state.bob) };
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(state.bob.page.getByRole('list', { name: 'Retained changes', exact: true })).toBeHidden();
  await state.bob.graphPage.clickNodeByLabel(state.before.label);
  await expect(state.bob.graphPage.detailPanel).toHaveAttribute('data-node-id', state.before.concept_uuid);
  await expect.poll(() => new URL(state.bob.page.url()).pathname)
    .toBe(`/kb/${state.bob.kbSlug}/node/${state.before.concept_uuid}`);
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  const row = state.bob.page.locator(`[data-change-group-id="${direction.group_id}"]`);
  const summary = row.getByRole('button', { name: direction.summary, exact: true });
  if (await summary.getAttribute('aria-expanded') !== 'true') await summary.click();
  await row.getByRole('button', { name: `Go to object: ${direction.targets[0].label}`, exact: true }).click();
});
Then('the current arrow remains selected after Changes and the concept panel close', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.directionArrow) throw new Error('No current arrow was revealed');
  await expect.poll(() => new URL(state.bob.page.url()).pathname).toBe(`/kb/${state.bob.kbSlug}`);
  await state.bob.graphPage.waitForViewportStable();
  await expect(state.bob.page.getByRole('list', { name: 'Retained changes', exact: true })).toBeHidden();
  await expect(state.bob.graphPage.detailPanel).toBeHidden();
  await expect(state.bob.page.getByTestId(`rf__edge-${state.directionArrow.arrow_uuid}`)).toHaveClass(/\bselected\b/);
  await expect(state.bob.graphPage.getNodeById(String(state.directionArrow.source_concept_uuid))).toBeInViewport();
  await expect(state.bob.graphPage.getNodeById(String(state.directionArrow.target_concept_uuid))).toBeInViewport();
});
When('Bob goes back after revealing the retained arrow', async ({ scenarioKey }) => {
  await stateFor(scenarioKey).bob.page.goBack();
});
Then('the original current concept is restored by browser history', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  await expect.poll(() => new URL(state.bob.page.url()).pathname)
    .toBe(`/kb/${state.bob.kbSlug}/node/${state.before.concept_uuid}`);
  await expect(state.bob.graphPage.detailPanel).toHaveAttribute('data-node-id', state.before.concept_uuid);
  await expect(state.bob.graphPage.getNodeById(state.before.concept_uuid)).toHaveClass(/\bselected\b/);
});
When('Bob goes forward after returning to the current concept', async ({ scenarioKey }) => {
  await stateFor(scenarioKey).bob.page.goForward();
});
Then('the graph root is shown without changing saved content or retained activity', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.inspectionBefore) throw new Error('No pre-navigation content snapshot was recorded');
  await expect.poll(() => new URL(state.bob.page.url()).pathname).toBe(`/kb/${state.bob.kbSlug}`);
  await expect(state.bob.graphPage.detailPanel).toBeHidden();
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.bob.kbSlug, resolveHocuspocusServiceToken());
  expect(saved.status).toBe(200);
  expect(saved.json).toEqual(state.inspectionBefore.graph);
  const feed = await history(state.bob);
  expect(feed.revision).toBe(state.inspectionBefore.feed.revision);
  expect(feed.items.map(retainedContent)).toEqual(state.inspectionBefore.feed.items.map(retainedContent));
});

function expectBulkMovement(entry: Movement, state: ChangesState): void {
  if (!state.selectedBefore || !state.selectedAfter) throw new Error('The selected drag has not completed');
  expect(entry.command_kind).toBe('move');
  expect(entry.kb_id).toBe(state.alice.kbId);
  expect(entry.contributors).toHaveLength(1);
  expect(entry.contributors[0]).toMatchObject({ user_id: state.actorId, name: state.actorName });
  const expected = state.selectedBefore.map((before, index) => {
    const after = state.selectedAfter![index];
    return { object_id: before.concept_uuid, object_kind: 'concept', label: before.label, property: 'position',
      before: { x: before.position_x, y: before.position_y }, after,
      displacement: { x: after.x - before.position_x, y: after.y - before.position_y } };
  }).sort((a, b) => a.object_id.localeCompare(b.object_id));
  expect([...entry.details.changes].sort((a, b) => a.object_id.localeCompare(b.object_id))).toEqual(expected);
  expect([...entry.targets].sort((a, b) => a.object_id.localeCompare(b.object_id))).toEqual(
    expected.map(({ object_id, object_kind, label }) => ({ object_id, object_kind, label })),
  );
}

async function assertBulkGraph(state: ChangesState): Promise<void> {
  if (!state.selectedBefore || !state.selectedAfter || !state.receipt) throw new Error('Missing accepted selected positions');
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(saved.status).toBe(200);
  expect(saved.json.checkpoint).toMatchObject({ kb_id: state.receipt.kb_id, data_epoch: state.receipt.data_epoch });
  expect(saved.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  const expected = structuredClone(state.graphBefore);
  for (const [index, before] of state.selectedBefore.entries()) {
    const target = expected.concepts.find((concept) => concept.concept_uuid === before.concept_uuid);
    if (!target) throw new Error('An original selected concept is absent');
    target.position_x = state.selectedAfter[index].x;
    target.position_y = state.selectedAfter[index].y;
    for (const session of [state.alice, state.bob]) {
      await expect.poll(async () => {
        const concept = await getYjsEntity(session.page, before.concept_uuid);
        return concept && { x: concept.position_x, y: concept.position_y };
      }).toEqual(state.selectedAfter[index]);
    }
  }
  const withoutUpdateTime = (concept: Record<string, unknown>) => Object.fromEntries(
    Object.entries(concept).filter(([key]) => key !== 'updated_at'),
  );
  expect(saved.json.concepts.map(withoutUpdateTime)).toEqual(expected.concepts.map(withoutUpdateTime));
  expect(saved.json.arrows).toEqual(expected.arrows);
}

async function assertBulkDrawer(state: ChangesState, entry: Movement): Promise<void> {
  const row = state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem')
    .filter({ has: state.bob.page.getByRole('button', { name: entry.summary, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(state.actorName, { exact: true })).toBeVisible();
  const button = row.getByRole('button', { name: entry.summary, exact: true });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  for (const change of entry.details.changes) {
    await expect(row.getByText(change.label, { exact: true })).toBeVisible();
    await expect(row.getByText(change.object_id, { exact: true })).toBeVisible();
    await expect(row.getByText(`(${change.before.x}, ${change.before.y})`, { exact: true })).toBeVisible();
    await expect(row.getByText(`(${change.after.x}, ${change.after.y})`, { exact: true })).toBeVisible();
  }
}

When('Alice completes a real two-concept selected drag and durably accepts it', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const nearest = state.graphBefore.concepts.filter((concept) => concept.concept_uuid !== state.before.concept_uuid)
    .sort((a, b) => Math.hypot(Number(a.position_x) - state.before.position_x, Number(a.position_y) - state.before.position_y)
      - Math.hypot(Number(b.position_x) - state.before.position_x, Number(b.position_y) - state.before.position_y))[0];
  if (!nearest) throw new Error('The Music graph has no second concept');
  const second = await getYjsEntity(state.alice.page, String(nearest.concept_uuid));
  if (!second) throw new Error('The second selected concept is unavailable');
  state.selectedBefore = [state.before, second];
  await state.alice.page.getByRole('button', { name: 'Fit Map', exact: true }).click();
  await state.alice.graphPage.waitForViewportStable();
  for (const before of state.selectedBefore) {
    await state.alice.graphPage.getNodeById(before.concept_uuid).getByTestId('node-drag-handle').click({ modifiers: ['Shift'] });
  }
  await expect(state.alice.page.locator('.react-flow__node.selected')).toHaveCount(2);
  await observeLiveFeed(state, (feed) => feed.items.some((entry) => entry.category === 'movement' && entry.targets.length === 2));
  await state.alice.graphPage.dragNode(state.alice.graphPage.getNodeById(state.before.concept_uuid), 65, 40);
  await expect.poll(async () => Promise.all(state.selectedBefore!.map(async (before) => {
    const concept = await getYjsEntity(state.alice.page, before.concept_uuid);
    return concept !== null && concept.position_x !== before.position_x && concept.position_y !== before.position_y;
  }))).toEqual([true, true]);
  state.selectedAfter = await Promise.all(state.selectedBefore.map(async (before) => {
    const concept = await getYjsEntity(state.alice.page, before.concept_uuid);
    if (!concept) throw new Error('A selected concept disappeared during the drag');
    return { x: concept.position_x, y: concept.position_y };
  }));
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
});

Then('Bob sees one attributed bulk movement with both saved position pairs live', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.liveResponse) throw new Error('The live reader was not armed before the selected drag');
  const observed = await state.liveResponse;
  if ('error' in observed) throw observed.error;
  const feed: Feed = await observed.response.json();
  expect(feed.items).toHaveLength(1);
  const [entry] = feed.items;
  expect(entry.category).toBe('movement');
  if (entry.category !== 'movement') throw new Error('The selected drag was not retained as movement');
  expectBulkMovement(entry, state);
  state.bulkMovement = entry;
  await assertBulkDrawer(state, entry);
  await assertBulkGraph(state);
});

Then('the same bulk movement identity and both saved positions remain readable', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.bulkMovement) throw new Error('No live bulk movement identity was recorded');
  const feed = await history(state.bob);
  expect(feed.items).toHaveLength(1);
  const [entry] = feed.items;
  if (entry.category !== 'movement') throw new Error('The retained bulk movement disappeared');
  expectBulkMovement(entry, state);
  expect(retainedContent(entry)).toEqual(retainedContent(state.bulkMovement));
  await assertBulkDrawer(state, entry);
  await assertBulkGraph(state);
});

const ALICE_WIKI_NOTE = 'Alice added a shared wiki transport note.';
const BOB_WIKI_NOTE = 'Bob added the first shared wiki transport note.';
const RECOVERY_WIKI_NOTE = 'Alice added a durably accepted recovery note.';

async function openChangesWiki(state: ChangesState, session: UserSession): Promise<void> {
  await session.graphPage.clickNodeByLabel(String(state.before.label));
  await session.graphPage.waitForDetailPanel();
  const panel = session.page.getByTestId('detail-panel');
  await expect(panel).toHaveAttribute('data-node-id', state.before.concept_uuid);
  await expect(panel.locator('[contenteditable="true"]').first()).toBeEditable();
  await expect(panel.getByText('Loading wiki text…', { exact: true })).toHaveCount(0);
}

async function assertRecoveredWikiEditor(state: ChangesState, reopenChanges = false): Promise<void> {
  if (!state.originalWikiText?.trim()) throw new Error('The original browser wiki text was not recorded');
  if (reopenChanges) {
    await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
    await expect(state.bob.page.getByRole('list', { name: 'Retained changes', exact: true })).toBeHidden();
  }
  await openChangesWiki(state, state.bob);
  const editor = state.bob.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor).toContainText(state.originalWikiText, { useInnerText: true });
  await expect(editor).toContainText(BOB_WIKI_NOTE);
  await expect(editor).toContainText(ALICE_WIKI_NOTE);
  await expect(editor).toContainText(RECOVERY_WIKI_NOTE);
  if (reopenChanges) await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
}

async function appendChangesWikiNote(session: UserSession, note: string): Promise<void> {
  const editor = session.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await editor.evaluate((element) => {
    (element as HTMLElement).focus();
    const selection = window.getSelection();
    if (!selection) throw new Error('The wiki editor has no native selection');
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await editor.press('Enter');
  await editor.pressSequentially(note);
  await expect(editor).toContainText(note);
}

function expectSharedWiki(entry: Wiki, state: ChangesState): void {
  expect(entry.command_kind).toBe('wiki-edit');
  expect(entry.kb_id).toBe(state.alice.kbId);
  expect(entry.targets).toEqual([{ object_id: state.before.concept_uuid, object_kind: 'wiki', label: state.before.label }]);
  expect(entry.details).toEqual({});
  expect(entry.contributors.map(({ user_id, name }) => ({ user_id, name })).sort((a, b) => a.user_id.localeCompare(b.user_id)))
    .toEqual([{ user_id: state.actorId, name: state.actorName }, { user_id: state.readerId, name: state.readerName }]
      .sort((a, b) => a.user_id.localeCompare(b.user_id)));
  expect(JSON.stringify(entry)).not.toContain(ALICE_WIKI_NOTE);
  expect(JSON.stringify(entry)).not.toContain(BOB_WIKI_NOTE);
  expect(JSON.stringify(entry)).not.toContain(RECOVERY_WIKI_NOTE);
  expect(JSON.stringify(entry)).not.toContain('sha256');
}

async function currentSharedWiki(state: ChangesState): Promise<Wiki> {
  const feed = await history(state.bob);
  expect(feed.items).toHaveLength(1);
  const [entry] = feed.items;
  if (entry.category !== 'wiki') throw new Error('The saved wiki contribution did not produce wiki activity');
  expectSharedWiki(entry, state);
  return entry;
}

async function assertSharedWikiDrawer(state: ChangesState, entry: Wiki): Promise<void> {
  const row = state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button', { name: entry.summary, exact: true })).toBeVisible();
  await expect(row.getByText(state.actorName, { exact: true })).toBeVisible();
  await expect(row.getByText(state.readerName, { exact: true })).toBeVisible();
  await expect(row).not.toContainText(/\b(?:Active|Completed)\b/);
  await expect(row).not.toContainText(ALICE_WIKI_NOTE);
  await expect(row).not.toContainText(BOB_WIKI_NOTE);
}

async function assertSharedWikiGraph(state: ChangesState, recovery = false): Promise<string> {
  if (!state.receipt) throw new Error('No durable wiki receipt was recorded');
  const saved = await getInternalKnowledgebaseGraph(BACKEND_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  expect(saved.status).toBe(200);
  expect(saved.json.checkpoint).toMatchObject({ kb_id: state.receipt.kb_id, data_epoch: state.receipt.data_epoch });
  expect(saved.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  const target = saved.json.concepts.find((concept) => concept.concept_uuid === state.before.concept_uuid);
  if (!target || typeof target.wiki_content !== 'string') throw new Error('The current saved wiki is unavailable');
  expect(target.wiki_content).toContain(ALICE_WIKI_NOTE);
  expect(target.wiki_content).toContain(BOB_WIKI_NOTE);
  if (recovery) expect(target.wiki_content).toContain(RECOVERY_WIKI_NOTE);
  const expected = structuredClone(state.graphBefore);
  const original = expected.concepts.find((concept) => concept.concept_uuid === state.before.concept_uuid);
  if (!original) throw new Error('The original wiki owner is absent');
  expect(target.wiki_content).toContain(String(state.savedWikiMarkdown ?? original.wiki_content).trimEnd());
  original.wiki_content = target.wiki_content;
  const withoutUpdateTime = (concept: Record<string, unknown>) => Object.fromEntries(
    Object.entries(concept).filter(([key]) => key !== 'updated_at'),
  );
  expect(saved.json.concepts.map(withoutUpdateTime)).toEqual(expected.concepts.map(withoutUpdateTime));
  expect(saved.json.arrows).toEqual(expected.arrows);
  return target.wiki_content;
}

function assertChangesWikiEditorsHealthy(state: ChangesState, stage: string): void {
  expect(state.wikiDiagnostics ?? [], `Wiki collaboration diagnostics ${stage}`).toEqual([]);
  for (const session of [state.alice, state.bob]) {
    expect(session.pageErrors, `Wiki page errors ${stage}`).toEqual([]);
  }
}

When('Alice and Bob contribute through their real wiki editors', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  state.wikiDiagnostics = [];
  const stopDiagnostics: Array<() => void> = [];
  for (const session of [state.alice, state.bob]) {
    const observe = (message: ConsoleMessage) => {
      if ((message.type() === 'error' || message.type() === 'warning')
        && /Lexical|endlessly enqueueing/i.test(message.text())) {
        state.wikiDiagnostics!.push(`${session === state.alice ? 'Alice' : 'Bob'}: ${message.text()}`);
      }
    };
    session.page.on('console', observe);
    stopDiagnostics.push(() => { session.page.off('console', observe); });
  }
  state.stopWikiDiagnostics = () => stopDiagnostics.forEach((stop) => stop());
  await openChangesWiki(state, state.alice);
  await openChangesWiki(state, state.bob);
  const editor = state.bob.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor).toContainText(state.before.label);
  state.originalWikiText = await editor.innerText();
  await appendChangesWikiNote(state.bob, BOB_WIKI_NOTE);
  await acceptKnowledgebaseDocument(state.bob.page, state.bob.kbSlug);
  await flushKnowledgebaseDocument(state.bob.page, CONTROL_URL, state.bob.kbSlug, resolveHocuspocusServiceToken());
  await expect(state.alice.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first()).toContainText(BOB_WIKI_NOTE);
  assertChangesWikiEditorsHealthy(state, 'after the first contributor writes');
  const initialResponse = state.bob.page.waitForResponse((response) => isReaderFeed(state, response));
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  const baseline = await rememberReaderBaseline(state, await initialResponse);
  expect(baseline.items).toHaveLength(1);
  const [bobOnly] = baseline.items;
  expect(bobOnly.category).toBe('wiki');
  expect(bobOnly.contributors).toHaveLength(1);
  expect(bobOnly.contributors[0]).toMatchObject({ user_id: state.readerId, name: state.readerName });
  const row = state.bob.page.getByRole('list', { name: 'Retained changes', exact: true }).getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button', { name: bobOnly.summary, exact: true })).toBeVisible();
  await expect(row.getByText(state.readerName, { exact: true })).toBeVisible();
  await expect(row.getByText(state.actorName, { exact: true })).toHaveCount(0);
  const completedWriting = Promise.withResolvers<Wiki>();
  await observeLiveFeed(state, async (feed) => {
    const saved = await completedWriting.promise;
    return feed.items.some((entry) => entry.category === 'wiki' && entry.group_id === bobOnly.group_id
      && entry.revision > bobOnly.revision && entry.revision >= saved.revision
      && entry.contributors.some((contributor) => contributor.user_id === state.actorId)
      && entry.contributors.some((contributor) => contributor.user_id === state.readerId));
  });
  await appendChangesWikiNote(state.alice, ALICE_WIKI_NOTE);
  await expect(state.bob.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first()).toContainText(ALICE_WIKI_NOTE);
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
  await flushKnowledgebaseDocument(state.alice.page, CONTROL_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  completedWriting.resolve(await currentSharedWiki(state));
  assertChangesWikiEditorsHealthy(state, 'after both contributors write');
});

Then('Bob sees one shared wiki entry live with both actual contributors and saved writing', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const entry = await currentSharedWiki(state);
  if (!state.liveResponse) throw new Error('The shared wiki transport was not armed before Alice wrote');
  const observed = await state.liveResponse;
  if ('error' in observed) throw observed.error;
  const feed: Feed = await observed.response.json();
  expect(feed.items).toHaveLength(1);
  const [liveEntry] = feed.items;
  if (liveEntry.category !== 'wiki') throw new Error('The live shared wiki activity is missing');
  expectSharedWiki(liveEntry, state);
  expect(liveEntry.group_id).toBe(entry.group_id);
  expect(liveEntry.revision).toBeGreaterThanOrEqual(entry.revision);
  state.wikiEntry = entry;
  await assertSharedWikiDrawer(state, entry);
  state.savedWikiMarkdown = await assertSharedWikiGraph(state);
  assertChangesWikiEditorsHealthy(state, 'while reading the live shared entry');
});

When('Alice appends wiki writing durably accepted while projection is pending', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.typedbStopped || !state.wikiEntry) throw new Error('A live shared wiki entry must precede interrupted projection');
  await appendChangesWikiNote(state.alice, RECOVERY_WIKI_NOTE);
  await expect(state.bob.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first()).toContainText(RECOVERY_WIKI_NOTE);
  state.receipt = await acceptKnowledgebaseDocument(state.alice.page, state.alice.kbSlug);
  expect(state.receipt.accepted_sequence).toBeGreaterThan(state.receipt.applied_sequence);
  assertChangesWikiEditorsHealthy(state, 'after writing with projection paused');
});

Then('the shared wiki entry and all accepted writing recover without duplicate activity', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.wikiEntry) throw new Error('The original shared wiki identity was not recorded');
  await flushKnowledgebaseDocument(state.alice.page, CONTROL_URL, state.alice.kbSlug, resolveHocuspocusServiceToken());
  const entry = await currentSharedWiki(state);
  expect(entry.group_id).toBe(state.wikiEntry.group_id);
  expect(entry.content_sequence).toBeGreaterThan(state.wikiEntry.content_sequence);
  state.savedWikiMarkdown = await assertSharedWikiGraph(state, true);
  await assertRecoveredWikiEditor(state);
  state.wikiEntry = entry;
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  await assertSharedWikiDrawer(state, entry);
  assertChangesWikiEditorsHealthy(state, 'after journal recovery');
});

Then('the same shared wiki activity and complete writing survive reload and retirement', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.wikiEntry) throw new Error('The recovered shared wiki identity is missing');
  const entry = await currentSharedWiki(state);
  expect(retainedContent(entry)).toEqual(retainedContent(state.wikiEntry));
  expect(await assertSharedWikiGraph(state, true)).toBe(state.savedWikiMarkdown);
  await assertRecoveredWikiEditor(state, true);
  await assertSharedWikiDrawer(state, entry);
  assertChangesWikiEditorsHealthy(state, 'after reload and retirement');
});
