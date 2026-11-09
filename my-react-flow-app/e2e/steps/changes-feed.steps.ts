import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Response } from '@playwright/test';
import { After, Given, Then, When, test, type UserSession } from '../fixtures/test';
import {
  acceptKnowledgebaseDocument,
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
  type AcceptanceReceipt,
} from '../support/api-helpers';
import { SEED_PRIMARY_TITLE, SEED_SCHEMA_NAME, SEED_TOTAL_ENTITY_COUNT } from '../support/seed-data';
import { getYjsEntity, getYjsEntityByLabel, waitForYjsConnection, type YjsEntity } from '../support/yjs-helpers';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const BACKEND_URL = process.env.BACKEND_URL || '';
const CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || '';
const PROJECT = process.env.COMPOSE_PROJECT_NAME?.trim() || '';

type Point = { x: number; y: number };
type Movement = {
  group_id: string;
  kb_id: string;
  category: string;
  command_kind: string;
  targets: Array<{ object_id: string; object_kind: string; label: string }>;
  contributors: Array<{
    user_id: string; name: string; avatar: { initials: string; color: string };
    first_content_at: string; latest_content_at: string; last_content_sequence: number;
  }>;
  summary: string;
  details: { changes: Array<{ object_id: string; object_kind: string; label: string; property: string; before: Point; after: Point; displacement: Point }> };
  first_content_at: string;
  latest_content_at: string;
  content_sequence: number;
  expires_at: string;
};
type Feed = { kb_id: string; items: Movement[]; next_cursor: string | null };
type ObservedResponse = { response: Response } | { error: unknown };
type ChangesState = {
  alice: UserSession;
  bob: UserSession;
  actorId: string;
  actorName: string;
  readerId: string;
  before: YjsEntity;
  after?: Point;
  receipt?: AcceptanceReceipt;
  movement?: Movement;
  liveResponse?: Promise<ObservedResponse>;
  typedbStopped: boolean;
  hocuspocusNeedsStart: boolean;
  journalVolume?: string;
};
const states = new WeakMap<object, ChangesState>();
function stateFor(key: object): ChangesState {
  const state = states.get(key);
  if (!state) throw new Error('The real Changes workspace has not been provisioned');
  return state;
}
function requireChangesStack(): void {
  const prefix = process.env.PORT_PREFIX?.trim();
  if (!PROJECT || !prefix) throw new Error('Changes transport scenarios require an explicit isolated COMPOSE_PROJECT_NAME and PORT_PREFIX');
  for (const [name, value, port] of [
    ['BACKEND_URL', BACKEND_URL, `${prefix}8000`],
    ['HOCUSPOCUS_CONTROL_URL', CONTROL_URL, `${prefix}1235`],
    ['FRONTEND_URL', process.env.FRONTEND_URL || '', `${prefix}5173`],
  ]) {
    if (!value || new URL(value).port !== port) throw new Error(`${name} must explicitly target the configured isolated Changes stack`);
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
function matchesTarget(entry: Movement, state: ChangesState): boolean {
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
function retainedContent(entry: Movement) {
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
  states.set(scenarioKey, { alice, bob, actorId: actor.userId, actorName: actor.name, readerId: reader.userId, before, typedbStopped: false, hocuspocusNeedsStart: false });
});

Given('Bob opens latest Changes before Alice moves a concept', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  await state.bob.page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(state.bob.page.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
  await expect(state.bob.page.getByText('No changes in the last 90 days.', { exact: true })).toBeVisible();
});

When('Alice completes a real concept drag and durably accepts it', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  state.liveResponse = state.bob.page.waitForResponse(async (response) => {
    if (new URL(response.url()).pathname !== `/knowledgebases/${state.bob.kbSlug}/changes` || response.status() !== 200) return false;
    const feed: Feed = await response.json();
    return feed.kb_id === state.bob.kbId && feed.items.some((entry) => matchesTarget(entry, state));
  }, { timeout: 30_000 }).then((response) => ({ response }), (error: unknown) => ({ error }));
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

When('the journal retires the accepted movement payload', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const receipt = state.receipt;
  if (!receipt) throw new Error('Missing accepted movement checkpoint');
  await expect.poll(async () => {
    const status = await journalStatus(state.alice);
    expect(status.kb_id).toBe(receipt.kb_id);
    expect(status.data_epoch).toBe(receipt.data_epoch);
    return status.retired_sequence;
  }, { timeout: 30_000 }).toBeGreaterThanOrEqual(receipt.accepted_sequence);
});
