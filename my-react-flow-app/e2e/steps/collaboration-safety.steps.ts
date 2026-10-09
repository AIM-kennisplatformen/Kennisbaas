import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect } from '@playwright/test';

import { After, Given, Then, When, type UserSession } from '../fixtures/test';
import {
  acceptKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import type { AcceptanceReceipt } from '../support/api-helpers';
import { waitForYjsConnection } from '../support/yjs-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const REPOSITORY_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

type RememberedSession = {
  clientId: number;
  generation: string;
};

type SafetyState = {
  remembered?: RememberedSession;
  typedbStopped: boolean;
  hocuspocusKilled?: boolean;
  receipt?: AcceptanceReceipt;
  expectedGraph?: { concepts: Array<Record<string, unknown>>; arrows: Array<Record<string, unknown>> };
  conceptUuid?: string;
  wikiText?: string;
  containerId?: string;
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
      const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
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
    concepts: [...window.ydoc.getMap('entities').values()].map((concept) => ({
      concept_uuid: concept.concept_uuid, label: concept.label, type_name: concept.type_name,
      position_x: concept.position_x, position_y: concept.position_y,
    })).sort((a, b) => a.concept_uuid.localeCompare(b.concept_uuid)),
    arrows: [...window.ydoc.getMap('edges').values()].map((arrow) => ({
      arrow_uuid: arrow.arrow_uuid, type_name: arrow.type_name,
      source_concept_uuid: arrow.source_concept_uuid, target_concept_uuid: arrow.target_concept_uuid,
      label_forward: arrow.label_forward ?? null, label_backward: arrow.label_backward ?? null,
    })).sort((a, b) => a.arrow_uuid.localeCompare(b.arrow_uuid)),
  }));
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
});

When('Alice loses her network connection', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await alice.context.setOffline(true);
  await alice.page.evaluate(() => window.yjsProvider?.configuration?.websocketProvider?.disconnect());
  await alice.page.waitForFunction(
    () => document.querySelector('[data-testid="collaboration-status"]')?.textContent?.includes('Connection interrupted'),
    undefined,
    { timeout: 5_000 },
  );
});

When(
  'Alice renames {string} to {string} while disconnected',
  async ({ userSessions }, currentTitle: string, nextTitle: string) => {
    await rename(sessionFor(userSessions, 'Alice'), currentTitle, nextTitle);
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

When('Alice restores her network connection', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await alice.context.setOffline(false);
  await waitForYjsConnection(alice.page, 15_000);
});

When('the Music collaboration room is explicitly evicted', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const deadline = Date.now() + 5_000;
  let response;
  do {
    response = await alice.page.request.post(
      `${HOCUSPOCUS_CONTROL_URL}/unload/kb-${encodeURIComponent(alice.kbSlug)}`,
      { headers: { Authorization: `Bearer ${resolveHocuspocusServiceToken()}` } },
    );
    if (response.status() === 200) break;
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 100);
    await promise;
  } while (Date.now() < deadline);
  expect(response?.status()).toBe(200);
  expect(await response?.json()).toEqual(expect.objectContaining({ unloaded: true }));
});

Then('Alice reuses the same collaboration document and room generation', async ({ userSessions, scenarioKey }) => {
  const remembered = stateFor(scenarioKey).remembered;
  if (!remembered) throw new Error('Alice did not remember a collaboration identity');
  expect(await readIdentity(sessionFor(userSessions, 'Alice'))).toEqual(remembered);
});

Then('Alice receives a new collaboration document and room generation', async ({ userSessions, scenarioKey }) => {
  const remembered = stateFor(scenarioKey).remembered;
  if (!remembered) throw new Error('Alice did not remember a collaboration identity');
  const alice = sessionFor(userSessions, 'Alice');
  const current = await readIdentity(alice);
  expect(current.clientId).not.toBe(remembered.clientId);
  expect(current.generation).not.toBe(remembered.generation);
  await expect(alice.page.getByRole('alert')).toContainText(
    'The editing session changed. Changes made while disconnected could not be saved.',
  );
});

Then(
  'Alice sees durable acceptance followed by TypeDB application of {string}',
  async ({ userSessions }, title: string) => {
    const alice = sessionFor(userSessions, 'Alice');
    const receipt = await acceptKnowledgebaseDocument(alice.page, alice.kbSlug);
    expect(receipt.status).toBe('ok');
    await expect(alice.page.getByTestId('collaboration-status')).toContainText('Changes durably accepted');
    await expect.poll(async () => {
      const response = await getInternalKnowledgebaseGraph(
        BACKEND_URL,
        alice.kbSlug,
        resolveHocuspocusServiceToken(),
      );
      return response.json.concepts.some((concept) => concept.label === title);
    }, { timeout: 15_000 }).toBe(true);
    await expect(alice.page.getByTestId('collaboration-status')).toContainText('applied to TypeDB');
  },
);

Then('the discarded offline title never reaches the current shared graph', async ({ userSessions }) => {
  const alice = sessionFor(userSessions, 'Alice');
  await expect.poll(async () => alice.page.evaluate(() => (
    [...(window.ydoc?.getMap('entities').values() ?? [])].some((value) => {
      const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
      return entity?.label === 'Discarded Offline Edit';
    })
  )), { timeout: 3_000 }).toBe(false);
});

Then('Bob remains connected to the same shared graph', async ({ userSessions }) => {
  await waitForYjsConnection(sessionFor(userSessions, 'Bob').page, 5_000);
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
    await expect(alice.page.getByTestId('collaboration-status')).toContainText(
      'TypeDB is still catching up', { timeout: 15_000 },
    );
    const health = await alice.page.request.get(`${HOCUSPOCUS_CONTROL_URL}/health`);
    expect(health.status()).toBe(200);
    await expect(alice.page.getByTestId('collaboration-status')).toContainText('You can leave');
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
    const entry = [...entities.entries()].find(([, entity]) => entity.label === 'Luna Rivers');
    if (!entry) throw new Error('Missing concept for journal durability proof');
    const [uuid, entity] = entry;
    window.ydoc.transact(() => entities.set(uuid, {
      ...entity, label: 'Journal Recovered Title', position_x: 137.25, position_y: -82.5,
    }));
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
