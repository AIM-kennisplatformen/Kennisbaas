import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect } from '@playwright/test';

import { After, Given, Then, When, type UserSession } from '../fixtures/test';
import {
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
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
  'Alice sees the edit reported saved after TypeDB contains {string}',
  async ({ userSessions }, title: string) => {
    const alice = sessionFor(userSessions, 'Alice');
    await expect.poll(async () => {
      const response = await getInternalKnowledgebaseGraph(
        BACKEND_URL,
        alice.kbSlug,
        resolveHocuspocusServiceToken(),
      );
      return response.json.concepts.some((concept) => concept.label === title);
    }, { timeout: 15_000 }).toBe(true);
    await expect(alice.page.getByRole('status')).toContainText('All changes saved. Changes were saved at');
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
  'Hocuspocus remains available and Alice is warned that saving is not confirmed',
  async ({ userSessions }) => {
    const alice = sessionFor(userSessions, 'Alice');
    await expect(alice.page.getByRole('alert')).toContainText(
      'Connection restored, but saving is not confirmed.',
      { timeout: 15_000 },
    );
    const health = await alice.page.request.get(`${HOCUSPOCUS_CONTROL_URL}/health`);
    expect(health.status()).toBe(200);
    await expect(alice.page.getByText(/All changes saved\./)).toHaveCount(0);
  },
);
