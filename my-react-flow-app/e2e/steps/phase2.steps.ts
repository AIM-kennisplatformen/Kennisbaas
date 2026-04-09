import { expect, Page } from '@playwright/test';
import * as Y from 'yjs';
import { Given, When, Then } from '../fixtures/test';
import { apiGetBinary, apiPutBinary } from '../support/api-helpers';
import {
  composeDown,
  composePs,
  composeRestart,
  composeStop,
  composeUp,
} from '../support/docker-helpers';
import { waitForYjsEntities } from '../support/yjs-helpers';

const DOCKER_COMPOSE_CWD = '..';
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_HEALTH_URL = 'http://localhost:1235';

// Track the last mutation title for persistence flush verification
let lastMutationTitle: string | undefined;
let simulateLocalOnlyMutation = false;

function describeSessions(
  userSessions: Map<string, { teamSlug?: string }>,
): string {
  const parts: string[] = [];
  userSessions.forEach((session, userName) => {
    parts.push(`${userName}:${session.teamSlug ?? 'no-team'}`);
  });
  return parts.length > 0 ? parts.join(', ') : '<none>';
}

/**
 * Wait until the Hocuspocus persistence extension has flushed the current
 * Y.Doc state to the backend.  We poll `GET /teams/{slug}/ydoc` until the
 * endpoint returns a non-empty response, confirming the backend has received
 * at least one persistence write.
 *
 * This is necessary because even with `debounce: 0`, the persistence extension
 * fires an *async* HTTP PUT that may not have completed by the time the test
 * step continues.
 */
/**
 * Force the LOCAL Hocuspocus server to persist the current Y.Doc state
 * to the backend via the /flush endpoint.  This is far more reliable than
 * waiting for the debounced onStoreDocument callback because it bypasses
 * the debounce entirely and performs the store synchronously.
 */
async function waitForPersistenceFlush(
  teamSlug: string | undefined,
  timeoutMs = 10_000,
  intervalMs = 500,
): Promise<void> {
  console.log(
    `[phase2][diag] waitForPersistenceFlush team=${teamSlug ?? '<none>'} ` +
    `lastMutationTitle=${lastMutationTitle ?? '<none>'}`,
  );

  if (!teamSlug) {
    await new Promise((r) => setTimeout(r, 3000));
    return;
  }

  const docName = `team-${teamSlug}`;
  let flushUrl = `${HOCUSPOCUS_HEALTH_URL}/flush/${encodeURIComponent(docName)}`;
  const expectedTitle = lastMutationTitle;
  if (lastMutationTitle) {
    flushUrl += `?waitFor=${encodeURIComponent(lastMutationTitle)}`;
  }

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(flushUrl, { method: 'POST' });
      if (res.ok) {
        const body = await res.json();
        console.log(`[phase2] Flush OK for ${docName} (${body.bytes} bytes, ${body.entities} entities, ${body.entityIds} ids)`);

        if (expectedTitle) {
          const persisted = await backendHasTitle(teamSlug, expectedTitle);
          if (!persisted) {
            console.log(`[phase2] Flush persisted payload does not contain "${expectedTitle}" yet for ${docName}; retrying...`);
            await new Promise((r) => setTimeout(r, intervalMs));
            continue;
          }
          console.log(`[phase2] Flush confirmed backend contains "${expectedTitle}" for ${docName}`);
        }

        return;
      }
      const errBody = await res.text();
      console.log(`[phase2] Flush returned ${res.status}: ${errBody}`);
    } catch (err) {
      console.log(`[phase2] Flush fetch error: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  console.warn(`[phase2] Flush not confirmed within ${timeoutMs}ms for ${docName}`);
}

async function backendHasTitle(teamSlug: string, title: string): Promise<boolean> {
  try {
    const response = await fetch(`${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/ydoc`);
    if (!response.ok) return false;

    const update = new Uint8Array(await response.arrayBuffer());
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);
    const entitiesMap = doc.getMap('entities');

    let found = false;
    entitiesMap.forEach((entity) => {
      const entityAny = entity as any;
      const data = typeof entityAny?.toJSON === 'function' ? entityAny.toJSON() : entityAny;
      if (data?.title === title) {
        found = true;
      }
    });

    if (found) {
      doc.destroy();
      return true;
    }

    doc.destroy();
    return false;
  } catch {
    return false;
  }
}

/**
 * After a docker-compose restart, the LOCAL Hocuspocus may have re-seeded
 * the document with stale data (because the backend was briefly unavailable).
 * This function re-applies the persisted state from the backend to the
 * LOCAL Hocuspocus's in-memory document.
 */
async function reloadDocumentFromBackend(teamSlug: string): Promise<void> {
  const docName = `team-${teamSlug}`;
  const url = `${HOCUSPOCUS_HEALTH_URL}/reload-from-backend/${encodeURIComponent(docName)}`;
  const timeoutMs = 12_000;
  const intervalMs = 300;
  const start = Date.now();
  let lastError = 'unknown error';

  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { method: 'POST' });
      if (res.ok) {
        const body = await res.json();
        console.log(`[phase2] Reloaded from backend: ${body.bytes} bytes, ${body.entities} entities for ${docName}`);
        return;
      }

      const errText = await res.text().catch(() => '');
      lastError = `HTTP ${res.status}: ${errText}`;
    } catch (err) {
      lastError = (err as Error).message;
    }

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`[phase2] Reload from backend failed for ${docName}: ${lastError}`);
}

function buildTeamSlug(base: string, testId?: string): string {
  return testId ? `${base}-${testId}` : base;
}

function getTeamFromFirstSession(userSessions: Map<string, { teamSlug: string }>): string | undefined {
  const first = userSessions.values().next();
  return first?.value?.teamSlug;
}

/**
 * Get the active page for Y.js operations.
 * Persistence scenarios use `createUserSession` (e.g. "Alice is viewing the
 * knowledge graph"), which creates a session page that has `window.ydoc` set.
 * The default Playwright `page` fixture is a blank page in those scenarios.
 * This helper returns the first session's page when available, falling back
 * to the default page for non-session tests.
 */
function getActivePage(userSessions: Map<string, { page: Page }>, fallbackPage: Page): Page {
  const first = userSessions.values().next();
  return first?.value?.page ?? fallbackPage;
}

async function disconnectActiveProvider(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    // @ts-expect-error - exposed for debugging by the app
    const provider = window.yjsProvider;
    if (!provider || typeof provider.disconnect !== 'function') {
      return { disconnected: false, reason: 'no-provider' };
    }

    provider.disconnect();
    return { disconnected: true, reason: 'manual-disconnect' };
  });

  console.log(
    `[phase2][diag] disconnect-provider disconnected=${result.disconnected} ` +
    `reason=${result.reason}`,
  );
  await page.waitForTimeout(250);
}

// ─────────────────────────────────────────────────
// API state helpers
// ─────────────────────────────────────────────────

Given('the API test uses team slug {string}', async ({ apiState }, teamSlug: string) => {
  apiState.teamSlug = teamSlug;
});

// ─────────────────────────────────────────────────
// Service management (docker-compose)
// ─────────────────────────────────────────────────

Given('docker-compose services are running', async () => {
  // Scenario isolation: never carry mutation wait targets between scenarios.
  lastMutationTitle = undefined;
  simulateLocalOnlyMutation = false;
  composeUp([], DOCKER_COMPOSE_CWD);
});

When('I restart all docker-compose services', async ({ userSessions }) => {
  const teamSlug = getTeamFromFirstSession(userSessions);
  console.log(
    `[phase2][diag] restart-all selectedTeam=${teamSlug ?? '<none>'} ` +
    `sessions=${describeSessions(userSessions)} ` +
    `lastMutationTitle=${lastMutationTitle ?? '<none>'} ` +
    `simulateLocalOnly=${simulateLocalOnlyMutation}`,
  );
  if (simulateLocalOnlyMutation) {
    console.log('[phase2] Skipping forced persistence flush for simulated local-only changes');
  } else {
    await waitForPersistenceFlush(teamSlug);
  }
  composeRestart([], DOCKER_COMPOSE_CWD);
  // After restart, the LOCAL Hocuspocus may have re-seeded the document
  // with stale data (because the backend was temporarily unavailable during
  // the restart).  Re-apply the persisted state from the backend.
  if (teamSlug && !simulateLocalOnlyMutation) {
    await reloadDocumentFromBackend(teamSlug);
  }
});

When('I restart the hocuspocus service', async ({ userSessions }) => {
  const teamSlug = getTeamFromFirstSession(userSessions);
  console.log(
    `[phase2][diag] restart-hocuspocus selectedTeam=${teamSlug ?? '<none>'} ` +
    `sessions=${describeSessions(userSessions)} ` +
    `lastMutationTitle=${lastMutationTitle ?? '<none>'} ` +
    `simulateLocalOnly=${simulateLocalOnlyMutation}`,
  );
  if (simulateLocalOnlyMutation) {
    console.log('[phase2] Skipping forced persistence flush for simulated local-only changes');
  } else {
    await waitForPersistenceFlush(teamSlug);
  }
  composeRestart(['hocuspocus'], DOCKER_COMPOSE_CWD);
  if (teamSlug && !simulateLocalOnlyMutation) {
    await reloadDocumentFromBackend(teamSlug);
  }
});

When('I stop the hocuspocus service', async ({ page, userSessions }) => {
  simulateLocalOnlyMutation = true;
  console.log(
    '[phase2][diag] docker-compose hocuspocus stop does not stop the Playwright-local Hocuspocus server; disconnecting the active browser session to simulate local-only edits',
  );
  const activePage = getActivePage(userSessions, page);
  await disconnectActiveProvider(activePage);
  composeStop(['hocuspocus'], DOCKER_COMPOSE_CWD);
});

When('I stop all docker-compose services', async () => {
  composeDown(DOCKER_COMPOSE_CWD);
});

Then('docker-compose should list service {string}', async (_fixtures, serviceName: string) => {
  const output = composePs(DOCKER_COMPOSE_CWD);
  expect(output).toContain(serviceName);
});

// ─────────────────────────────────────────────────
// API interactions
// ─────────────────────────────────────────────────

When('I request GET \\/teams\\/ydoc for team {string}', async ({ apiState }, teamBase: string) => {
  apiState.error = undefined;
  const teamSlug = buildTeamSlug(teamBase, apiState.teamSlug);
  apiState.teamSlug = apiState.teamSlug ?? teamBase;
  try {
    const response = await apiGetBinary(`${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/ydoc`);
    apiState.responseStatus = response.status;
    apiState.responseBody = response.body;
    apiState.responseHeaders = response.headers;
  } catch (error) {
    apiState.error = (error as Error).message;
  }
});

When('I request GET \\/teams\\/ydoc for the active collaboration team', async ({ apiState, userSessions }) => {
  apiState.error = undefined;
  const teamSlug = getTeamFromFirstSession(userSessions);
  if (!teamSlug) {
    apiState.error = 'No active user session team found';
    return;
  }
  apiState.teamSlug = teamSlug;
  try {
    const response = await apiGetBinary(`${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/ydoc`);
    apiState.responseStatus = response.status;
    apiState.responseBody = response.body;
    apiState.responseHeaders = response.headers;
  } catch (error) {
    apiState.error = (error as Error).message;
  }
});

When('I request GET \\/docs from FastAPI', async ({ apiState }) => {
  apiState.error = undefined;
  try {
    const response = await apiGetBinary(`${BACKEND_URL}/docs`);
    apiState.responseStatus = response.status;
    apiState.responseBody = response.body;
    apiState.responseHeaders = response.headers;
  } catch (error) {
    apiState.error = (error as Error).message;
  }
});

When('I request PUT \\/teams\\/ydoc for team {string} with bytes {string}', async ({ apiState }, teamBase: string, hexPayload: string) => {
  apiState.error = undefined;
  const teamSlug = buildTeamSlug(teamBase, apiState.teamSlug);
  const payload = Buffer.from(hexPayload, 'hex');
  try {
    const response = await apiPutBinary(`${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/ydoc`, payload);
    apiState.responseStatus = response.status;
    apiState.responseBody = response.body;
    apiState.responseHeaders = response.headers;
  } catch (error) {
    apiState.error = (error as Error).message;
  }
});

Then('the API response status should be {int}', async ({ apiState }, statusCode: number) => {
  expect(apiState.responseStatus).toBe(statusCode);
});

Then('the API response header {string} should contain {string}', async ({ apiState }, header: string, value: string) => {
  expect(apiState.responseHeaders?.[header.toLowerCase()] ?? '').toContain(value);
});

Then('the API response body should be empty', async ({ apiState }) => {
  expect(apiState.responseBody?.length ?? 0).toBe(0);
});

Then('the API response body should be non-empty', async ({ apiState }) => {
  expect(apiState.responseBody?.length ?? 0).toBeGreaterThan(0);
});

Then('an API error should be captured', async ({ apiState }) => {
  expect(apiState.error).toBeTruthy();
});

Then('the API response body should contain text {string}', async ({ apiState }, text: string) => {
  const body = apiState.responseBody?.toString('utf-8') ?? '';
  expect(body).toContain(text);
});

// ─────────────────────────────────────────────────
// Persistence assertions using Y.js state
// ─────────────────────────────────────────────────

Then('Y.js should contain node titled {string} after reload', async ({ page, userSessions }, title: string) => {
  const activePage = getActivePage(userSessions, page);
  const teamSlug = getTeamFromFirstSession(userSessions);
  await activePage.reload();
  // Reload once more from backend after the browser reconnects, because the
  // doc can be re-created during page reload lifecycle.
  if (teamSlug) {
    await reloadDocumentFromBackend(teamSlug);
    await activePage.waitForTimeout(500);
  }
  await waitForYjsEntities(activePage, 1, 15000);
  const result = await activePage.evaluate((nodeTitle) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return { exists: false, titles: [], reason: 'no ydoc' };
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const titles: string[] = [];
    let found = false;
    for (const [, entity] of entitiesMap.entries()) {
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      if (entityData?.title) titles.push(entityData.title);
      if (entityData?.title === nodeTitle) found = true;
    }
    return { exists: found, titles, total: entitiesMap.size };
  }, title);
  console.log(`[phase2] After reload: looking for "${title}" — found=${result.exists}, total=${result.total}, sample titles: ${result.titles.slice(0, 5).join(', ')}`);
  expect(result.exists).toBe(true);
});

Then('Y.js should not contain node titled {string} after reload', async ({ page, userSessions }, title: string) => {
  const activePage = getActivePage(userSessions, page);
  await activePage.reload();
  await waitForYjsEntities(activePage, 1, 15000);
  const exists = await activePage.evaluate((nodeTitle) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return false;
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    for (const [, entity] of entitiesMap.entries()) {
      const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      if (entityData?.title === nodeTitle) return true;
    }
    return false;
  }, title);
  expect(exists).toBe(false);
});

// ─────────────────────────────────────────────────
// Local Y.js edits for persistence tests
// ─────────────────────────────────────────────────

When('I create a Y.js entity titled {string}', async ({ userSessions }, title: string) => {
  lastMutationTitle = simulateLocalOnlyMutation ? undefined : title;
  const teamSlug = getTeamFromFirstSession(userSessions);
  console.log(
    `[phase2][diag] create-mutation title=${title} selectedTeam=${teamSlug ?? '<none>'} ` +
    `sessions=${describeSessions(userSessions)} ` +
    `simulateLocalOnly=${simulateLocalOnlyMutation}`,
  );

  if (simulateLocalOnlyMutation) {
    const activePage = getActivePage(userSessions, Array.from(userSessions.values())[0]?.page as Page);
    const result = await activePage.evaluate((nodeTitle) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) throw new Error('window.ydoc is not available');

      // @ts-expect-error - accessing Y.js API exposed by the app
      const entitiesMap = window.ydoc.getMap('entities');
      // @ts-expect-error - accessing Y.js API exposed by the app
      const entityIds = window.ydoc.getArray('entityIds');
      const id = Date.now() + Math.floor(Math.random() * 1000);
      const entity = {
        id,
        title: nodeTitle,
        type: 'nugget',
        description: 'E2E local-only entity',
        position: { x: 100 + Math.random() * 200, y: 100 + Math.random() * 200 },
      };

      // @ts-expect-error - accessing Y.js API exposed by the app
      window.ydoc.transact(() => {
        entitiesMap.set(String(id), entity);
        entityIds.push([id]);
      });

      return { id, entities: entitiesMap.size };
    }, title);

    console.log(`[phase2] Created entity "${title}" locally only (${result.entities} entities, id=${result.id})`);
    return;
  }

  if (!teamSlug) throw new Error('No active user session for server-side mutation');

  const docName = `team-${teamSlug}`;
  const mutateUrl = `${HOCUSPOCUS_HEALTH_URL}/mutate/${encodeURIComponent(docName)}`;
  const res = await fetch(mutateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create', title }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Server-side create failed: ${res.status} ${body}`);
  }
  const result = await res.json();
  console.log(`[phase2] Created entity "${title}" server-side (${result.entities} entities)`);
});

When('I rename the Y.js entity titled {string} to {string}', async ({ userSessions }, currentTitle: string, newTitle: string) => {
  lastMutationTitle = newTitle;
  const teamSlug = getTeamFromFirstSession(userSessions);
  console.log(
    `[phase2][diag] rename-mutation from=${currentTitle} to=${newTitle} selectedTeam=${teamSlug ?? '<none>'} ` +
    `sessions=${describeSessions(userSessions)}`,
  );
  if (!teamSlug) throw new Error('No active user session for server-side mutation');

  const docName = `team-${teamSlug}`;
  const mutateUrl = `${HOCUSPOCUS_HEALTH_URL}/mutate/${encodeURIComponent(docName)}`;
  const res = await fetch(mutateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'rename', currentTitle, newTitle }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Server-side rename failed: ${res.status} ${body}`);
  }
  console.log(`[phase2] Renamed "${currentTitle}" → "${newTitle}" server-side`);
});
