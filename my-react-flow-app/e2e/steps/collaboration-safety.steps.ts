import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import type { HocuspocusProvider } from '@hocuspocus/provider';
import { expect, type JSHandle } from '@playwright/test';
import type { Doc } from 'yjs';

import { After, Given, Then, When, test, type UserSession } from '../fixtures/test';
import {
  acceptKnowledgebaseDocument,
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import type { AcceptanceReceipt, StructuredGraphPayload } from '../support/api-helpers';
import { SEED_TOTAL_ENTITY_COUNT } from '../support/seed-data';
import { getYjsEntity, getYjsEntityByLabel, waitForYjsConnection } from '../support/yjs-helpers';
import { ROOM_UNLOAD_REQUEST_TIMEOUT_MS } from '../../../hocuspocus-server/src/room-registry.js';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const REPOSITORY_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

type RememberedSession = {
  clientId: number;
  generation: string;
};

type StaleDocumentProbe = {
  originalProvider: HocuspocusProvider;
  document: Doc;
  room: string;
  generation: string;
  originalDestroyed: boolean;
  opened: boolean;
  authenticated: boolean;
  synced: boolean;
  reason: string | null;
  rejection: Promise<void>;
};

type OfflineBaseline = {
  kbSlug: string;
  conceptUuid: string;
  originalTitle: string;
  discardedTitle?: string;
  graph: Pick<StructuredGraphPayload, 'concepts' | 'arrows'>;
  checkpoint: NonNullable<StructuredGraphPayload['checkpoint']>;
  observer?: UserSession;
};

type SafetyState = {
  remembered?: RememberedSession;
  rememberedProvider?: JSHandle<HocuspocusProvider>;
  typedbStopped: boolean;
  hocuspocusKilled?: boolean;
  receipt?: AcceptanceReceipt;
  expectedGraph?: { concepts: Array<Record<string, unknown>>; arrows: Array<Record<string, unknown>> };
  conceptUuid?: string;
  wikiText?: string;
  containerId?: string;
  offlineBaseline?: OfflineBaseline;
  staleProbe?: JSHandle<StaleDocumentProbe>;
  concurrent?: {
    conceptUuid: string;
    title: string;
    birthYear: unknown;
    expectedYear: number;
    originalPosition: { x: number; y: number };
    expectedPosition?: { x: number; y: number };
    alice: RememberedSession;
    bob: RememberedSession;
  };
};

const states = new WeakMap<object, SafetyState>();

function stateFor(scenarioKey: object): SafetyState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = { typedbStopped: false };
    states.set(scenarioKey, state);
  }
  return state;
}

function sessionFor(userSessions: Map<string, UserSession>, name: string): UserSession {
  const session = userSessions.get(name);
  if (!session) throw new Error(`${name} has no browser session`);
  return session;
}

async function readIdentity(session: UserSession): Promise<RememberedSession> {
  return await session.page.evaluate(() => {
    const clientId = window.ydoc?.clientID;
    const generation = window.yjsStartup?.roomGeneration;
    if (!Number.isInteger(clientId) || typeof generation !== 'string') {
      throw new Error('Collaboration identity is unavailable');
    }
    return { clientId, generation };
  });
}

async function rename(session: UserSession, currentTitle: string, nextTitle: string): Promise<void> {
  const node = session.graphPage.getNodeByLabel(currentTitle).first();
  await expect(node).toBeVisible();
  await node.dblclick();
  const input = session.page.locator('input[aria-label^="Rename "]').first();
  await expect(input).toBeVisible();
  await input.fill(nextTitle);
  await input.press('Enter');
  await session.page.waitForFunction(
    (label) => [...(window.ydoc?.getMap('entities').values() ?? [])].some((value) => {
      const entity = window.graphRecords.readGraphRecord(value);
      return entity?.label === label;
    }),
    nextTitle,
    { timeout: 5_000 },
  );
}

function compose(args: string[]): string {
  return execFileSync('docker', ['compose', ...args], {
    cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function collaborationGraph(session: UserSession) {
  return await session.page.evaluate(() => ({
    concepts: [...window.ydoc.getMap('entities').values()].map((record) => {
      const concept = window.graphRecords.readGraphRecord(record);
      return {
        concept_uuid: concept.concept_uuid, label: concept.label, type_name: concept.type_name,
        position_x: concept.position_x, position_y: concept.position_y,
      };
    }).sort((a, b) => a.concept_uuid.localeCompare(b.concept_uuid)),
    arrows: [...window.ydoc.getMap('edges').values()].map((record) => {
      const arrow = window.graphRecords.readGraphRecord(record);
      return {
        arrow_uuid: arrow.arrow_uuid, type_name: arrow.type_name,
        source_concept_uuid: arrow.source_concept_uuid, target_concept_uuid: arrow.target_concept_uuid,
        label_forward: arrow.label_forward ?? null, label_backward: arrow.label_backward ?? null,
      };
    }).sort((a, b) => a.arrow_uuid.localeCompare(b.arrow_uuid)),
  }));
}

function persistedGraphValues(graph: StructuredGraphPayload) {
  return {
    concepts: graph.concepts.map((concept) => ({
      concept_uuid: concept.concept_uuid, label: concept.label, type_name: concept.type_name,
      position_x: concept.position_x, position_y: concept.position_y,
    })).sort((a, b) => String(a.concept_uuid).localeCompare(String(b.concept_uuid))),
    arrows: graph.arrows.map((arrow) => ({
      arrow_uuid: arrow.arrow_uuid, type_name: arrow.type_name,
      source_concept_uuid: arrow.source_concept_uuid, target_concept_uuid: arrow.target_concept_uuid,
      label_forward: arrow.label_forward ?? null, label_backward: arrow.label_backward ?? null,
    })).sort((a, b) => String(a.arrow_uuid).localeCompare(String(b.arrow_uuid))),
  };
}

async function readSavedGraph(session: UserSession): Promise<StructuredGraphPayload> {
  const response = await getInternalKnowledgebaseGraph(
    BACKEND_URL, session.kbSlug, resolveHocuspocusServiceToken(),
  );
  expect(response.status, `Authoritative graph read for ${session.kbSlug}`).toBe(200);
  const graph = response.json;
  expect(graph.concepts).toHaveLength(SEED_TOTAL_ENTITY_COUNT);
  expect(graph.arrows.length).toBeGreaterThan(0);
  const concepts = graph.concepts.map((concept) => concept.concept_uuid);
  const arrows = graph.arrows.map((arrow) => arrow.arrow_uuid);
  for (const identity of [...concepts, ...arrows]) expect(identity).toEqual(expect.any(String));
  expect(concepts.every((identity) => identity !== '')).toBe(true);
  expect(arrows.every((identity) => identity !== '')).toBe(true);
  expect(new Set(concepts).size).toBe(concepts.length);
  expect(new Set(arrows).size).toBe(arrows.length);
  for (const arrow of graph.arrows) {
    expect(concepts).toContain(arrow.source_concept_uuid);
    expect(concepts).toContain(arrow.target_concept_uuid);
  }
  expect(graph.checkpoint?.kb_id).toBe(session.kbId);
  expect(graph.checkpoint?.data_epoch).toEqual(expect.any(String));
  expect(graph.checkpoint?.data_epoch).not.toBe('');
  expect(Number.isSafeInteger(graph.checkpoint?.applied_sequence)).toBe(true);
  expect(graph.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(0);
  return graph;
}

function expectSavedBaseline(graph: StructuredGraphPayload, baseline: OfflineBaseline): void {
  expect(graph.checkpoint?.kb_id).toBe(baseline.checkpoint.kb_id);
  expect(graph.checkpoint?.data_epoch).toBe(baseline.checkpoint.data_epoch);
  expect(persistedGraphValues(graph)).toEqual(baseline.graph);
  expect(graph.concepts.find((concept) => concept.concept_uuid === baseline.conceptUuid)?.label)
    .toBe(baseline.originalTitle);
  if (baseline.discardedTitle) {
    expect(graph.concepts.some((concept) => concept.label === baseline.discardedTitle)).toBe(false);
  }
}

async function waitForTypeDbHealth(): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BACKEND_URL}/health/typedb`);
      if (response.ok) return;
    } catch {
      // The container is still starting.
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 250);
    await promise;
  }
  throw new Error('TypeDB did not recover after the persistence-failure scenario');
}

After(async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  await state.staleProbe?.dispose();
  await state.rememberedProvider?.dispose();
  if (state.hocuspocusKilled) {
    compose(['up', '-d', '--no-deps', 'hocuspocus']);
    state.hocuspocusKilled = false;
  }
  if (!state.typedbStopped) return;
  execFileSync('docker', ['compose', 'start', 'typedb'], {
    cwd: REPOSITORY_ROOT,
    stdio: 'pipe',
  });
  state.typedbStopped = false;
  await waitForTypeDbHealth();
});

Given('Alice remembers her collaboration document and room generation', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await waitForYjsConnection(alice.page, 15_000);
  stateFor(scenarioKey).remembered = await readIdentity(alice);
  stateFor(scenarioKey).rememberedProvider = await alice.page.evaluateHandle(() => window.yjsProvider as HocuspocusProvider);
});

Given('the saved Music graph contains the complete original concept {string}', async ({ userSessions, scenarioKey }, title: string) => {
  const alice = sessionFor(userSessions, 'Alice');
  const state = stateFor(scenarioKey);
  const remembered = state.remembered;
  if (!remembered) throw new Error('Alice did not remember a collaboration identity');
  await flushKnowledgebaseDocument(alice.page, HOCUSPOCUS_CONTROL_URL, alice.kbSlug, resolveHocuspocusServiceToken());
  const saved = await readSavedGraph(alice);
  const concepts = saved.concepts.filter((concept) => concept.label === title);
  expect(concepts).toHaveLength(1);
  expect(await collaborationGraph(alice)).toEqual(persistedGraphValues(saved));
  const checkpoint = saved.checkpoint;
  if (!checkpoint) throw new Error('The authoritative baseline has no applied checkpoint');
  await expect.poll(() => alice.page.evaluate(() => window.yjsStartup?.persistence)).toBe('accepted');
  state.offlineBaseline = {
    kbSlug: alice.kbSlug, conceptUuid: String(concepts[0].concept_uuid), originalTitle: title,
    graph: persistedGraphValues(saved), checkpoint,
  };
  state.staleProbe = await alice.page.evaluateHandle(({ room, generation }) => {
    const originalProvider = window.yjsProvider as HocuspocusProvider;
    const document = window.ydoc as Doc;
    const url = originalProvider.configuration.websocketProvider.configuration.url;
    if (originalProvider.configuration.name !== room
      || new URL(url).searchParams.get('roomGeneration') !== generation
      || originalProvider.document !== document) throw new Error('Wrong offline document or room');
    const provider = originalProvider;
    const websocketProvider = provider.configuration.websocketProvider;
    const rejection = Promise.withResolvers<void>();
    const probe: StaleDocumentProbe = {
      originalProvider, document, room, generation,
      originalDestroyed: false, opened: false, authenticated: false, synced: false,
      reason: null, rejection: rejection.promise,
    };
    originalProvider.on('destroy', () => { probe.originalDestroyed = true; });
    provider.on('open', () => {
      probe.opened = true;
      const attemptedUrl = websocketProvider.webSocket?.url;
      if (!attemptedUrl || new URL(attemptedUrl).searchParams.get('roomGeneration') !== generation
        || provider.configuration.name !== room) {
        rejection.reject(new Error('The stale transport attempted the wrong room or generation'));
      }
    });
    provider.on('authenticationFailed', ({ reason }: { reason: string }) => {
      probe.reason = reason;
      if (reason === 'ROOM_GENERATION_CHANGED') rejection.resolve();
      else rejection.reject(new Error(`Unexpected stale authentication failure: ${reason}`));
    });
    provider.on('authenticated', () => {
      probe.authenticated = true;
      rejection.reject(new Error('The stale generation authenticated before rejection'));
    });
    provider.on('synced', ({ state }: { state: boolean }) => {
      if (!state) return;
      probe.synced = true;
      rejection.reject(new Error('The stale document synced before rejection'));
    });
    return probe;
  }, { room: `kb-${alice.kbSlug}`, generation: remembered.generation });
});

When('Alice loses her network connection', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await alice.context.setOffline(true);
  await alice.page.evaluate(() => window.yjsProvider?.configuration?.websocketProvider?.webSocket?.close(4000, 'Test network interruption'));
  await expect(alice.page.locator('[data-testid="collaboration-status"] span[aria-hidden="true"]'))
    .toBeVisible({ timeout: 5_000 });
});

When(
  'Alice renames {string} to {string} while disconnected',
  async ({ userSessions, scenarioKey }, currentTitle: string, nextTitle: string) => {
    const alice = sessionFor(userSessions, 'Alice');
    const state = stateFor(scenarioKey);
    if (state.offlineBaseline) {
      expect(currentTitle).toBe(state.offlineBaseline.originalTitle);
      state.offlineBaseline.discardedTitle = nextTitle;
    }
    await rename(alice, currentTitle, nextTitle);
    if (state.staleProbe && state.offlineBaseline) {
      const probe = state.staleProbe;
      // Graph commands retain unconfirmed content outside the SDK's raw-update counter.
      await expect.poll(() => probe.evaluate((value) => ({
        providerOwned: value.originalProvider === window.yjsProvider,
        documentOwned: value.document === window.ydoc && value.originalProvider.document === value.document,
        generationOwned: value.generation === window.yjsStartup?.roomGeneration,
        persistence: window.yjsStartup?.persistence,
      }))).toEqual({
        providerOwned: true, documentOwned: true, generationOwned: true, persistence: 'unconfirmed',
      });
      expect(await state.staleProbe.evaluate((probe, uuid) => (
        window.graphRecords.readGraphRecord(probe.document.getMap('entities').get(uuid))
      ), state.offlineBaseline.conceptUuid)).toMatchObject({
        concept_uuid: state.offlineBaseline.conceptUuid, label: nextTitle,
      });
    }
  },
);

When(
  'Alice renames {string} to {string} while connected',
  async ({ userSessions }, currentTitle: string, nextTitle: string) => {
    const alice = sessionFor(userSessions, 'Alice');
    await waitForYjsConnection(alice.page, 15_000);
    await rename(alice, currentTitle, nextTitle);
  },
);

When('Alice restores her network connection', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const state = stateFor(scenarioKey);
  if (state.offlineBaseline && !state.offlineBaseline.observer) {
    throw new Error('The current generation needs an independent connected client before stale reconnect');
  }
  await alice.context.setOffline(false);
  if (state.staleProbe) {
    await state.staleProbe.evaluate(async (probe) => {
      let timeout: number | undefined;
      try {
        await Promise.race([
          probe.rejection,
          new Promise<never>((_, reject) => {
            timeout = window.setTimeout(() => reject(new Error('No explicit stale generation authentication rejection')), 10_000);
          }),
        ]);
        if (!probe.opened || probe.authenticated || probe.synced) {
          throw new Error('The stale provider did not reach authentication or was allowed to sync');
        }
      } finally {
        window.clearTimeout(timeout);
      }
    });
  }
  await waitForYjsConnection(alice.page, 15_000);
});

When("Alice's collaboration credential is rejected during route renewal", async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await alice.page.evaluate(() => sessionStorage.setItem('collaboration-auth-denial', 'true'));
  await alice.page.addInitScript(() => {
    let current: HocuspocusProvider | null = null;
    const observed = new WeakSet<HocuspocusProvider>();
    Object.defineProperty(window, 'yjsProvider', {
      configurable: true,
      get: () => current,
      set: (provider: HocuspocusProvider | null) => {
        current = provider;
        if (!provider || sessionStorage.getItem('collaboration-auth-denial') !== 'true') return;
        provider.configuration.token = 'intentionally-invalid';
        if (!observed.has(provider)) {
          observed.add(provider);
          provider.on('authenticationFailed', ({ reason }: { reason: string }) => {
            sessionStorage.setItem('collaboration-auth-denial-reason', reason);
          });
        }
      },
    });
  });
  await alice.page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => alice.page.evaluate(() => sessionStorage.getItem('collaboration-auth-denial-reason')))
    .toBe('AUTHENTICATION_FAILED');
});

Then('Alice returns to the knowledgebase chooser without a wait modal', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await expect(alice.page).toHaveURL(/\/$/);
  await expect(alice.page.getByText('Choose a knowledgebase', { exact: true })).toBeVisible();
  await expect(alice.page.getByRole('dialog', { name: 'Please wait a moment' })).toHaveCount(0);
  await expect(alice.page.getByRole('button', { name: 'Music music', exact: true })).toBeEnabled();
});

When('Alice restores her collaboration credential and reopens Music', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await alice.page.evaluate(() => sessionStorage.removeItem('collaboration-auth-denial'));
  await alice.page.getByRole('button', { name: 'Music music', exact: true }).click();
  await alice.graphPage.waitForGraphLoaded();
  await waitForYjsConnection(alice.page, 15_000);
});

Then('Alice can edit the recovered Music graph', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await rename(alice, 'Luna Rivers', 'Luna Authentication Recovered');
  await acceptKnowledgebaseDocument(alice.page, alice.kbSlug);
  await expect(sessionFor(userSessions, 'Bob').graphPage.getNodeByLabel('Luna Authentication Recovered').first()).toBeVisible();
});

When('the Music collaboration room is explicitly evicted', async ({ userSessions, scenarioKey }) => {
  test.setTimeout(test.info().timeout + ROOM_UNLOAD_REQUEST_TIMEOUT_MS);
  const alice = sessionFor(userSessions, 'Alice');
  const deadline = Date.now() + ROOM_UNLOAD_REQUEST_TIMEOUT_MS;
  let response;
  do {
    response = await alice.page.request.post(
      `${HOCUSPOCUS_CONTROL_URL}/unload/kb-${encodeURIComponent(alice.kbSlug)}`,
      {
        headers: { Authorization: `Bearer ${resolveHocuspocusServiceToken()}` },
        timeout: Math.max(1, deadline - Date.now()),
      },
    );
    if (response.status() === 200) break;
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now())));
    await promise;
  } while (Date.now() < deadline);
  expect(response?.status()).toBe(200);
  expect(await response?.json()).toEqual(expect.objectContaining({
    unloaded: true, documentName: `kb-${alice.kbSlug}`,
  }));
  const baseline = stateFor(scenarioKey).offlineBaseline;
  if (baseline) expectSavedBaseline(await readSavedGraph(alice), baseline);
});

When('a fresh client opens the current Music collaboration generation', async ({ userSessions, createUserSession, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const state = stateFor(scenarioKey);
  const baseline = state.offlineBaseline;
  if (!baseline || !state.remembered) throw new Error('Missing authoritative offline baseline');
  const observer = await createUserSession('Current generation observer', {
    kbKey: alice.logicalKbKey, teamKey: alice.logicalTeamKey, schemaName: alice.schemaName,
    existing: { email: 'bob@example.com', knowledgebaseName: alice.kbName, teamName: alice.teamName },
  });
  expect(observer.kbSlug).toBe(baseline.kbSlug);
  const connection = await waitForYjsConnection(observer.page, 15_000);
  expect(connection.roomName).toBe(`kb-${baseline.kbSlug}`);
  expect((await readIdentity(observer)).generation).not.toBe(state.remembered.generation);
  expect(await collaborationGraph(observer)).toEqual(baseline.graph);
  expectSavedBaseline(await readSavedGraph(observer), baseline);
  baseline.observer = observer;
});

Then('the old offline document is rejected with {string} before it can sync', async ({ scenarioKey }, reason: string) => {
  const probe = stateFor(scenarioKey).staleProbe;
  if (!probe) throw new Error('No stale provider rejection evidence was armed before reconnect');
  expect(reason).toBe('ROOM_GENERATION_CHANGED');
  expect(await probe.evaluate((value) => ({
    reason: value.reason, opened: value.opened,
    authenticated: value.authenticated, synced: value.synced,
    retired: !value.originalProvider.isAttached
      && !value.originalProvider.configuration.websocketProvider.shouldConnect
      && value.originalProvider.configuration.websocketProvider.webSocket === null,
  }))).toEqual({ reason, opened: true, authenticated: false, synced: false, retired: true });
});

Then('Alice reuses the same collaboration document and room generation', async ({ userSessions, scenarioKey }) => {
  const remembered = stateFor(scenarioKey).remembered;
  if (!remembered) throw new Error('Alice did not remember a collaboration identity');
  expect(await readIdentity(sessionFor(userSessions, 'Alice'))).toEqual(remembered);
});

Then('Alice retains her collaboration provider during ordinary transport recovery', async ({ scenarioKey }) => {
  const remembered = stateFor(scenarioKey).rememberedProvider;
  if (!remembered) throw new Error('Alice did not remember her collaboration provider');
  expect(await remembered.evaluate((provider) => provider === window.yjsProvider)).toBe(true);
});

Then('Alice receives a new collaboration document and room generation', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const remembered = state.remembered;
  if (!remembered || !state.staleProbe || !state.offlineBaseline?.observer) {
    throw new Error('Missing stale rejection or independent current generation evidence');
  }
  const alice = sessionFor(userSessions, 'Alice');
  const current = await readIdentity(alice);
  expect(current.clientId).not.toBe(remembered.clientId);
  expect(current.generation).not.toBe(remembered.generation);
  expect(current.generation).toBe((await readIdentity(state.offlineBaseline.observer)).generation);
  expect(await state.staleProbe.evaluate((probe) => ({
    room: window.yjsProvider?.configuration.name,
    oldDocumentRetired: probe.document !== window.ydoc && probe.originalProvider !== window.yjsProvider,
    originalDestroyed: probe.originalDestroyed,
    originalAttached: probe.originalProvider.isAttached,
    originalSocketRetired: !probe.originalProvider.configuration.websocketProvider.shouldConnect
      && probe.originalProvider.configuration.websocketProvider.webSocket === null,
    currentDocumentOwned: window.yjsProvider?.document === window.ydoc,
    currentAuthenticated: window.yjsProvider?.isAuthenticated === true,
  }))).toEqual({
    room: `kb-${state.offlineBaseline.kbSlug}`,
    oldDocumentRetired: true, originalDestroyed: true, originalAttached: false,
    originalSocketRetired: true, currentDocumentOwned: true, currentAuthenticated: true,
  });
  await expect(alice.page.getByRole('alert')).toContainText(/\bchanges\b.*\blost\b/i);
});

Then(
  'Alice sees durable acceptance followed by TypeDB application of {string}',
  async ({ userSessions }, title: string) => {
    const alice = sessionFor(userSessions, 'Alice');
    const receipt = await acceptKnowledgebaseDocument(alice.page, alice.kbSlug);
    expect(receipt.status).toBe('ok');
    await expect(alice.page.getByTestId('collaboration-status')).toHaveAttribute(
      'data-accepted-sequence', String(receipt.accepted_sequence),
    );
    await expect.poll(async () => {
      const response = await getInternalKnowledgebaseGraph(
        BACKEND_URL,
        alice.kbSlug,
        resolveHocuspocusServiceToken(),
      );
      expect(response.status, `Internal graph read for ${alice.kbSlug}`).toBe(200);
      return response.json.concepts.some((concept) => concept.label === title);
    }, { timeout: 15_000 }).toBe(true);
    await expect(alice.page.getByTestId('collaboration-status')).toHaveAttribute(
      'data-applied-sequence', String(receipt.accepted_sequence),
    );
  },
);

Then('the offline wiki text {string} is stored with concept {string}', async ({ userSessions }, text: string, title: string) => {
  const alice = sessionFor(userSessions, 'Alice');
  await expect.poll(async () => {
    const response = await getInternalKnowledgebaseGraph(BACKEND_URL, alice.kbSlug, resolveHocuspocusServiceToken());
    expect(response.status).toBe(200);
    const concept = response.json.concepts.find((candidate) => candidate.label === title);
    return String(concept?.wiki_content ?? '');
  }, { timeout: 15_000 }).toContain(text);
});

Then('the discarded offline title never reaches the current shared graph', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const baseline = state.offlineBaseline;
  if (!baseline?.observer || !baseline.discardedTitle || !state.staleProbe) {
    throw new Error('Missing complete authoritative baseline, current client, or stale rejection');
  }
  const alice = sessionFor(userSessions, 'Alice');
  expect(alice.kbSlug).toBe(baseline.kbSlug);
  expect(baseline.observer.kbSlug).toBe(baseline.kbSlug);
  // These ordered accept/flush receipts are processing barriers, not an absence window.
  const aliceFlush = await flushKnowledgebaseDocument(
    alice.page, HOCUSPOCUS_CONTROL_URL, baseline.kbSlug, resolveHocuspocusServiceToken(),
  );
  const observerFlush = await flushKnowledgebaseDocument(
    baseline.observer.page, HOCUSPOCUS_CONTROL_URL, baseline.kbSlug, resolveHocuspocusServiceToken(),
  );
  const graph = await readSavedGraph(baseline.observer);
  for (const flush of [aliceFlush, observerFlush]) {
    expect(flush.status).toBe(200);
    expect(flush.json.kb_id).toBe(baseline.checkpoint.kb_id);
    expect(flush.json.data_epoch).toBe(baseline.checkpoint.data_epoch);
    expect(graph.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(flush.json.accepted_sequence);
  }
  expectSavedBaseline(graph, baseline);
  expect(await collaborationGraph(alice)).toEqual(baseline.graph);
  expect(await collaborationGraph(baseline.observer)).toEqual(baseline.graph);
});

Then('Bob remains connected to the same shared graph', async ({ userSessions, scenarioKey }) => {
  const bob = sessionFor(userSessions, 'Bob');
  const alice = sessionFor(userSessions, 'Alice');
  const remembered = stateFor(scenarioKey).remembered;
  if (!remembered) throw new Error('Alice did not remember a collaboration identity');
  expect(bob.kbSlug).toBe(alice.kbSlug);
  await waitForYjsConnection(bob.page, 5_000);
  await expect.poll(() => bob.page.evaluate(() => ({
    room: window.yjsProvider?.configuration?.name,
    generation: window.yjsStartup?.roomGeneration,
  })), { timeout: 5_000 }).toEqual({
    room: `kb-${alice.kbSlug}`,
    generation: remembered.generation,
  });
});

When('TypeDB persistence becomes unavailable', async ({ scenarioKey }) => {
  execFileSync('docker', ['compose', 'stop', 'typedb'], {
    cwd: REPOSITORY_ROOT,
    stdio: 'pipe',
  });
  stateFor(scenarioKey).typedbStopped = true;
});

Then(
  'Hocuspocus remains available and Alice sees accepted changes with pending database application',
  async ({ userSessions }) => {
    const alice = sessionFor(userSessions, 'Alice');
    const receipt = await acceptKnowledgebaseDocument(alice.page, alice.kbSlug);
    expect(receipt.accepted_sequence).toBeGreaterThan(receipt.applied_sequence);
    const status = alice.page.getByTestId('collaboration-status');
    await expect(status).toHaveAttribute('data-accepted-sequence', String(receipt.accepted_sequence));
    await expect(status).toHaveAttribute('data-applied-sequence', String(receipt.applied_sequence));
    const health = await alice.page.request.get(`${HOCUSPOCUS_CONTROL_URL}/health`);
    expect(health.status()).toBe(200);
    await expect(status).toBeVisible();
  },
);

Given('Alice has opened the wiki before the database outage', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await alice.graphPage.clickNodeByLabel('Luna Rivers');
  const editor = alice.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor).toBeEditable();
  await expect(alice.page.getByText('Loading wiki text…', { exact: true })).toHaveCount(0);
});

When('Alice changes a concept title, position, and wiki before requesting durable acceptance', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const state = stateFor(scenarioKey);
  state.wikiText = 'Journal survives container replacement.';
  const editor = alice.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await editor.fill(state.wikiText);
  await editor.press('ControlOrMeta+A');
  const toolbar = alice.page.getByTestId('wiki-floating-toolbar');
  await expect(toolbar).toBeVisible();
  await toolbar.getByTestId('wiki-heading-dropdown').selectOption('paragraph');
  await expect(editor.locator('p')).toHaveText(state.wikiText);
  await editor.blur();
  state.conceptUuid = await alice.page.evaluate(() => {
    const entities = window.ydoc.getMap('entities');
    const entry = [...entities.entries()].find(([, record]) => window.graphRecords.readGraphRecord(record)?.label === 'Luna Rivers');
    if (!entry) throw new Error('Missing concept for journal durability proof');
    const [uuid, entity] = entry;
    window.ydoc.transact(() => {
      if (!window.graphRecords.setGraphField(entity, 'label', 'Journal Recovered Title', window.graphSchema)
        || !window.graphRecords.setGraphPosition(entity, { x: 137.25, y: -82.5 })) {
        throw new Error('Accepted graph fixture mutation was rejected');
      }
    });
    return uuid;
  });
  state.expectedGraph = await collaborationGraph(alice);
  state.receipt = await acceptKnowledgebaseDocument(alice.page, alice.kbSlug);
  expect(state.receipt.accepted_sequence).toBeGreaterThan(state.receipt.applied_sequence);
});

When('Hocuspocus is killed immediately after the journal receipt and its container is replaced', async ({ scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.receipt || !state.typedbStopped) throw new Error('A durable receipt must precede the crash while projection is unavailable');
  state.containerId = compose(['ps', '-q', 'hocuspocus']);
  compose(['kill', '-s', 'SIGKILL', 'hocuspocus']);
  state.hocuspocusKilled = true;
  // Force recreation preserves the named journal volume; never remove volumes.
  compose(['up', '-d', '--no-deps', '--force-recreate', 'hocuspocus']);
  state.hocuspocusKilled = false;
  expect(compose(['ps', '-q', 'hocuspocus'])).not.toBe(state.containerId);
});

When('TypeDB is restored and Alice reloads the recovered collaboration room', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey);
  compose(['start', 'typedb']);
  state.typedbStopped = false;
  await waitForTypeDbHealth();
  const alice = sessionFor(userSessions, 'Alice');
  await alice.page.reload({ waitUntil: 'domcontentloaded' });
  await alice.graphPage.waitForGraphLoaded();
  await waitForYjsConnection(alice.page, 30_000);
});

Then('Alice sees the exact accepted graph, wiki, and position values', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey);
  const alice = sessionFor(userSessions, 'Alice');
  expect(await collaborationGraph(alice)).toEqual(state.expectedGraph);
  await alice.graphPage.clickNodeByLabel('Journal Recovered Title');
  const editor = alice.page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor).toBeEditable();
  expect((await editor.textContent())?.trim()).toBe(state.wikiText);
  await expect(editor.locator('p')).toHaveText(state.wikiText);
});

Then('TypeDB eventually applies the accepted checkpoint and exact values', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.receipt) throw new Error('Missing durable acceptance checkpoint');
  const alice = sessionFor(userSessions, 'Alice');
  await expect.poll(async () => {
    const response = await getInternalKnowledgebaseGraph(BACKEND_URL, alice.kbSlug, resolveHocuspocusServiceToken());
    expect(response.status, `Internal graph read for ${alice.kbSlug}`).toBe(200);
    const graph = response.json;
    const concept = graph.concepts.find((candidate) => candidate.concept_uuid === state.conceptUuid);
    return {
      kbId: graph.checkpoint?.kb_id, dataEpoch: graph.checkpoint?.data_epoch,
      appliedSequence: graph.checkpoint?.applied_sequence,
      label: concept?.label, x: concept?.position_x, y: concept?.position_y,
      wiki: String(concept?.wiki_content ?? '').trim(),
    };
  }, { timeout: 30_000 }).toMatchObject({
    kbId: state.receipt.kb_id, dataEpoch: state.receipt.data_epoch,
    appliedSequence: expect.any(Number), label: 'Journal Recovered Title',
    x: 137.25, y: -82.5, wiki: state.wikiText,
  });
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, alice.kbSlug, resolveHocuspocusServiceToken());
  expect(response.json.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(state.receipt.accepted_sequence);
  expect({
    concepts: response.json.concepts.map((concept) => ({
      concept_uuid: concept.concept_uuid, label: concept.label, type_name: concept.type_name,
      position_x: concept.position_x, position_y: concept.position_y,
    })).sort((a, b) => String(a.concept_uuid).localeCompare(String(b.concept_uuid))),
    arrows: response.json.arrows.map((arrow) => ({
      arrow_uuid: arrow.arrow_uuid, type_name: arrow.type_name,
      source_concept_uuid: arrow.source_concept_uuid, target_concept_uuid: arrow.target_concept_uuid,
      label_forward: arrow.label_forward ?? null, label_backward: arrow.label_backward ?? null,
    })).sort((a, b) => String(a.arrow_uuid).localeCompare(String(b.arrow_uuid))),
  }).toEqual(state.expectedGraph);
});

Given('Alice and Bob share the saved concept {string} before concurrent editing', async ({ userSessions, scenarioKey }, title: string) => {
  const alice = sessionFor(userSessions, 'Alice');
  const bob = sessionFor(userSessions, 'Bob');
  await Promise.all([waitForYjsConnection(alice.page), waitForYjsConnection(bob.page)]);
  expect(alice.kbSlug).toBe(bob.kbSlug);
  await alice.graphPage.clickNodeByLabel(title);
  await expect(alice.page.getByLabel(/birth year/i)).toBeEditable();
  await Promise.all([alice.graphPage.waitForViewportStable(), bob.graphPage.waitForViewportStable()]);
  await flushKnowledgebaseDocument(alice.page, HOCUSPOCUS_CONTROL_URL, alice.kbSlug, resolveHocuspocusServiceToken());
  const concept = await getYjsEntityByLabel(alice.page, title);
  if (!concept) throw new Error('Shared concept is unavailable');
  await expect.poll(() => getYjsEntity(bob.page, concept.concept_uuid)).toEqual(concept);
  const saved = await readSavedGraph(alice);
  expect(saved.concepts.find((record) => record.concept_uuid === concept.concept_uuid)).toMatchObject({
    birth_year: concept.birth_year, position_x: concept.position_x, position_y: concept.position_y,
  });
  await expect(alice.page.getByTestId('detail-panel')).toHaveAttribute('data-node-id', concept.concept_uuid);
  const aliceIdentity = await readIdentity(alice);
  const bobIdentity = await readIdentity(bob);
  expect(bobIdentity.generation).toBe(aliceIdentity.generation);
  stateFor(scenarioKey).concurrent = {
    conceptUuid: concept.concept_uuid, title, birthYear: concept.birth_year,
    expectedYear: concept.birth_year === 1977 ? 1978 : 1977,
    originalPosition: { x: concept.position_x, y: concept.position_y },
    alice: aliceIdentity, bob: bobIdentity,
  };
  stateFor(scenarioKey).rememberedProvider = await alice.page.evaluateHandle(() => window.yjsProvider as HocuspocusProvider);
});

When('Alice edits its birth year while isolated and Bob moves the same concept', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey).concurrent;
  if (!state) throw new Error('Shared concurrent baseline is unavailable');
  const alice = sessionFor(userSessions, 'Alice');
  const bob = sessionFor(userSessions, 'Bob');
  await alice.context.setOffline(true);
  await alice.page.evaluate(() => window.yjsProvider.configuration.websocketProvider.webSocket?.close(4000, 'Controlled concurrent field editing'));
  await expect(alice.page.getByTestId('collaboration-status')).toContainText('Editing will get disabled');
  await Promise.all([
    (async () => {
      const input = alice.page.getByLabel(/birth year/i);
      await input.fill(String(state.expectedYear));
      await input.press('Tab');
      await expect.poll(async () => (await getYjsEntity(alice.page, state.conceptUuid))?.birth_year).toBe(state.expectedYear);
    })(),
    bob.graphPage.dragNode(bob.graphPage.getNodeById(state.conceptUuid), 80, 55),
  ]);
  const moved = await getYjsEntity(bob.page, state.conceptUuid);
  if (!moved) throw new Error('Moved concept disappeared');
  state.expectedPosition = { x: moved.position_x, y: moved.position_y };
  expect(state.expectedPosition).not.toEqual(state.originalPosition);
  expect(state.expectedPosition.x).not.toBe(state.originalPosition.x);
  expect(state.expectedPosition.y).not.toBe(state.originalPosition.y);
});

Then("neither client has received the other client's concurrent field edit", async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey).concurrent;
  if (!state?.expectedPosition) throw new Error('Concurrent edits are unavailable');
  const alice = sessionFor(userSessions, 'Alice');
  const bob = sessionFor(userSessions, 'Bob');
  expect(await getYjsEntity(alice.page, state.conceptUuid)).toMatchObject({
    birth_year: state.expectedYear, position_x: state.originalPosition.x, position_y: state.originalPosition.y,
  });
  expect(await getYjsEntity(bob.page, state.conceptUuid)).toMatchObject({
    birth_year: state.birthYear, position_x: state.expectedPosition.x, position_y: state.expectedPosition.y,
  });
  expect(await readIdentity(alice)).toEqual(state.alice);
  expect(await readIdentity(bob)).toEqual(state.bob);
  await expect(alice.page.getByLabel(/birth year/i)).toBeEditable();
  await expect(alice.page.getByTestId('collaboration-status')).not.toContainText('Editing is paused');
});

When('Alice reconnects the original collaboration document within offline grace', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey);
  if (!state.concurrent || !state.rememberedProvider) throw new Error('Concurrent collaboration identity is unavailable');
  const alice = sessionFor(userSessions, 'Alice');
  await alice.context.setOffline(false);
  await waitForYjsConnection(alice.page, 15_000);
  expect(await readIdentity(alice)).toEqual(state.concurrent.alice);
  expect(await state.rememberedProvider.evaluate((provider) => provider === window.yjsProvider)).toBe(true);
});

Then('both clients preserve the attribute and complete position after acceptance, application, and reload', async ({ userSessions, scenarioKey }) => {
  const state = stateFor(scenarioKey).concurrent;
  if (!state?.expectedPosition) throw new Error('Expected concurrent values are unavailable');
  const alice = sessionFor(userSessions, 'Alice');
  const bob = sessionFor(userSessions, 'Bob');
  const expected = {
    concept_uuid: state.conceptUuid, label: state.title, birth_year: state.expectedYear,
    position_x: state.expectedPosition.x, position_y: state.expectedPosition.y,
  };
  for (const session of [alice, bob]) {
    await expect.poll(() => getYjsEntity(session.page, state.conceptUuid), { timeout: 15_000 }).toMatchObject(expected);
  }
  const receipts = await Promise.all([
    acceptKnowledgebaseDocument(alice.page, alice.kbSlug),
    acceptKnowledgebaseDocument(bob.page, bob.kbSlug),
  ]);
  expect(receipts[0].kb_id).toBe(receipts[1].kb_id);
  expect(receipts[0].data_epoch).toBe(receipts[1].data_epoch);
  const acceptedSequence = Math.max(...receipts.map((receipt) => receipt.accepted_sequence));
  const applied = await flushKnowledgebaseDocument(alice.page, HOCUSPOCUS_CONTROL_URL, alice.kbSlug, resolveHocuspocusServiceToken());
  expect(applied.json.applied_sequence).toBeGreaterThanOrEqual(acceptedSequence);
  const saved = await readSavedGraph(alice);
  expect(saved.checkpoint).toMatchObject({ kb_id: receipts[0].kb_id, data_epoch: receipts[0].data_epoch });
  expect(saved.checkpoint?.applied_sequence).toBeGreaterThanOrEqual(acceptedSequence);
  expect(saved.concepts.find((record) => record.concept_uuid === state.conceptUuid)).toMatchObject(expected);
  for (const session of [alice, bob]) {
    await session.page.reload({ waitUntil: 'domcontentloaded' });
    await session.graphPage.waitForGraphLoaded();
    await waitForYjsConnection(session.page, 15_000);
    expect(await getYjsEntity(session.page, state.conceptUuid)).toMatchObject(expected);
    const node = session.graphPage.getNodeById(state.conceptUuid);
    // CSS matrix serialization is less precise than the exact durable values above.
    await expect.poll(async () => (await session.graphPage.getNodePosition(node)).x)
      .toBeCloseTo(state.expectedPosition.x, 0);
    await expect.poll(async () => (await session.graphPage.getNodePosition(node)).y)
      .toBeCloseTo(state.expectedPosition.y, 0);
  }
  await alice.graphPage.clickNodeByLabel(state.title);
  await expect(alice.page.getByLabel(/birth year/i)).toHaveValue(String(state.expectedYear));
});
