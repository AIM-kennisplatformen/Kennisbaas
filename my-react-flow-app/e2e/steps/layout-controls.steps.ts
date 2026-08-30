import { expect, Page } from '@playwright/test';
import { Given, Then, When, UserSession } from '../fixtures/test';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_HEALTH_URL = process.env.HOCUSPOCUS_HEALTH_URL || 'http://localhost:1235';
const HOCUSPOCUS_SERVICE_TOKEN = process.env.HOCUSPOCUS_SERVICE_TOKEN || 'dev-hocuspocus-service-token';

/**
 * Per-user scratch state for the "notes every node's position" / "sees every
 * node at its noted position" step pair (issue #101 reload-persistence
 * scenarios). Keyed by concept_uuid (stable across reload) rather than DOM
 * bounding-box coordinates (which are viewport/zoom dependent and would drift
 * across a reload even when the underlying Y.js position is unchanged).
 */
const notedPositionsByUser = new Map<string, Map<string, { x: number; y: number }>>();

function getNamedSession(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }

  return session;
}

function getFirstSession(userSessions: Map<string, UserSession>): UserSession {
  const session = Array.from(userSessions.values())[0];
  if (!session) {
    throw new Error('No active user session found');
  }

  return session;
}

/**
 * Read every entity's `concept_uuid` -> `{ x, y }` position straight from the
 * page's Y.Doc. Keyed by `concept_uuid` (stable across reload) rather than
 * DOM bounding boxes, which are viewport/zoom dependent and would drift on
 * reload even when the underlying Y.js position hasn't changed.
 */
async function getAllYjsPositions(page: Page): Promise<Map<string, { x: number; y: number }>> {
  const entries = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return [];
    // @ts-expect-error - accessing Y.js API
    const entitiesMap = window.ydoc.getMap('entities');
    const result: Array<[string, { x: number; y: number }]> = [];
    for (const [id, entity] of entitiesMap.entries()) {
      const data = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
      const x = Number(data?.position_x);
      const y = Number(data?.position_y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        result.push([String(id), { x, y }]);
      }
    }
    return result;
  });

  return new Map(entries);
}

Given(
  '{string} is viewing a newly seeded music knowledgebase',
  async ({ createUserSession }, userName: string) => {
    await createUserSession(userName, 'fresh-layout');
  },
);

Then('the clean-up layout button should be visible', async ({ page, userSessions }) => {
  const assertionPage = userSessions.size > 0 ? getFirstSession(userSessions).page : page;
  await expect(assertionPage.getByTestId('cleanup-layout-button')).toBeVisible();
});

Then('the clean-up layout button should contain text {string}', async ({ page, userSessions }, label: string) => {
  const assertionPage = userSessions.size > 0 ? getFirstSession(userSessions).page : page;
  await expect(assertionPage.getByTestId('cleanup-layout-button')).toContainText(label);
});

Then('the graph layout should eventually stabilize for {string}', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }

  await expect.poll(
    async () => await session.page.evaluate(() => {
      const metrics = window.__layoutMetrics;
      if (metrics?.isAnimating) return false;
      // The client that WON the auto-seeded-layout claim race sets this
      // local metric when its own fcose animation finishes.
      if (metrics?.autoFcoseCompletedAt) return true;

      // A client that LOST the claim race (issue #101 multi-client
      // scenario) never runs fcose locally — it only receives the winner's
      // final positions via Y.js sync, so `autoFcoseCompletedAt` never
      // sets on this client. Treat "entities loaded with distinct,
      // non-zero positions" as an equally valid stabilization signal.
      // @ts-expect-error - window.ydoc is exposed by the app
      const entitiesMap = window.ydoc?.getMap('entities');
      if (!entitiesMap || entitiesMap.size === 0) return false;

      let hasNonZero = false;
      const positions = new Set<string>();
      entitiesMap.forEach((entity: unknown) => {
        const data = typeof (entity as { toJSON?: () => unknown })?.toJSON === 'function'
          ? (entity as { toJSON: () => Record<string, unknown> }).toJSON()
          : entity as Record<string, unknown>;
        const x = Number(data?.position_x);
        const y = Number(data?.position_y);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          if (x !== 0 || y !== 0) hasNonZero = true;
          positions.add(`${Math.round(x)},${Math.round(y)}`);
        }
      });

      return hasNonZero && positions.size === entitiesMap.size;
    }),
    {
      timeout: 20000,
      intervals: [250, 500, 1000, 2000],
    },
  ).toBe(true);
});

Then(
  'every node card should have at least {int} flow units of clearance for {string}',
  async ({ userSessions }, minimumClearance: number, userName: string) => {
    const session = userSessions.get(userName);
    if (!session) {
      throw new Error(`User ${userName} not found`);
    }

    await expect.poll(
      async () => session.page.evaluate(() => {
        const viewport = document.querySelector('.react-flow__viewport');
        const transform = viewport ? getComputedStyle(viewport).transform : '';
        const matrix = transform.match(/matrix\(([^)]+)\)/);
        const zoom = matrix ? Math.abs(Number(matrix[1].split(',')[0])) : 1;
        const rects = Array.from(document.querySelectorAll('.react-flow__node'))
          .map((node) => node.getBoundingClientRect());

        if (!Number.isFinite(zoom) || zoom <= 0 || rects.length < 2) {
          return -1;
        }

        let minimum = Infinity;
        for (let index = 0; index < rects.length; index += 1) {
          for (let otherIndex = index + 1; otherIndex < rects.length; otherIndex += 1) {
            const first = rects[index];
            const second = rects[otherIndex];
            const horizontalGap = Math.max(first.left - second.right, second.left - first.right, 0);
            const verticalGap = Math.max(first.top - second.bottom, second.top - first.bottom, 0);
            minimum = Math.min(minimum, Math.hypot(horizontalGap, verticalGap) / zoom);
          }
        }

        return minimum;
      }),
      {
        timeout: 20_000,
        message: `Node cards did not reach ${minimumClearance} flow units of clearance`,
      },
    ).toBeGreaterThanOrEqual(minimumClearance);
  },
);

// ─────────────────────────────────────────────────
// Issue #101: seeded-layout-persistence.feature steps
// ─────────────────────────────────────────────────

Then('every node should occupy a distinct position for {string}', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);

  // The preceding "graph layout should eventually stabilize" step already
  // waits for `autoFcoseCompletedAt` + `isAnimating === false`, so positions
  // should be final. Poll anyway (rather than a single read) to absorb the
  // small window between the animation-complete flag flipping and the last
  // batch of Y.js position writes actually landing in the map.
  await expect.poll(
    async () => {
      const positions = await getAllYjsPositions(session.page);
      if (positions.size === 0) return -1;
      const distinct = new Set(
        Array.from(positions.values()).map(({ x, y }) => `${Math.round(x)},${Math.round(y)}`),
      );
      return distinct.size === positions.size ? positions.size : -1;
    },
    {
      timeout: 20_000,
      message: 'Every node never reached a distinct Y.js position',
    },
  ).toBeGreaterThan(0);
});

When('{string} notes every node\'s position', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  const positions = await getAllYjsPositions(session.page);
  expect(positions.size, 'Expected at least one entity to note positions for').toBeGreaterThan(0);

  let notedForUser = notedPositionsByUser.get(userName);
  if (!notedForUser) {
    notedForUser = new Map();
    notedPositionsByUser.set(userName, notedForUser);
  }
  notedForUser.clear();
  for (const [id, position] of positions) {
    notedForUser.set(id, position);
  }
});

/**
 * Force-persist the Hocuspocus in-memory Y.Doc to the backend/TypeDB and wait
 * for that persist to complete, using the same `/flush/:documentName` endpoint
 * as the "flushed to the backend" step. `onStoreDocument` is debounced
 * (see hocuspocus-server/src/index.js), so a client-side write (e.g. the
 * auto-seeded layout's final positions) is not guaranteed to have reached
 * TypeDB yet just because the client's own Y.Doc/UI looks settled. Reloading
 * before that debounced store lands can drop the connection before the write
 * ever reaches the server, causing the next connection to see "no graph data"
 * and re-seed at (0,0). Flushing first makes "survives a reload" deterministic.
 *
 * A manual flush can still race the extension's own debounced auto-store if
 * that auto-store's debounce timer fires and starts its TypeDB transaction in
 * the small window before this flush call reaches the server and chains onto
 * `__storePromise` (see the flush handler's own comment in
 * hocuspocus-server/src/index.js) — both then commit the same full-graph
 * reconciliation concurrently, and TypeDB rejects the loser with an
 * isolation conflict ("[STC2] ... concurrent commit requires"). The retry
 * here is safe because the flush is idempotent (it re-derives and re-sends
 * the complete current graph); a second attempt lands after the first
 * transaction's data is already committed.
 */
async function flushKnowledgebaseDocument(session: UserSession): Promise<void> {
  const docName = `kb-${session.kbSlug}`;
  const flushUrl = `${HOCUSPOCUS_HEALTH_URL}/flush/${encodeURIComponent(docName)}`;
  const maxAttempts = 3;

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(flushUrl, { method: 'POST' });
    if (response.ok) {
      return;
    }

    const body = await response.text().catch(() => '');
    lastError = new Error(`Flush failed for ${docName}: ${response.status} ${body}`);

    const isConcurrentCommitConflict = /isolation conflict|concurrent commit|Transaction timeout/i.test(body);
    if (!isConcurrentCommitConflict || attempt === maxAttempts) {
      throw lastError;
    }

    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }

  throw lastError ?? new Error(`Flush failed for ${docName}: unknown error`);
}

When('{string} reloads the page', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  await flushKnowledgebaseDocument(session);
  await session.page.reload({ waitUntil: 'domcontentloaded' });
  await session.graphPage.waitForGraphLoaded();
});

Then('{string} sees every node at its noted position', async ({ userSessions }, userName: string) => {
  const session = getNamedSession(userSessions, userName);
  const notedForUser = notedPositionsByUser.get(userName);
  if (!notedForUser || notedForUser.size === 0) {
    throw new Error(`No noted positions found for "${userName}". Use "notes every node's position" first.`);
  }

  await expect.poll(
    async () => {
      const currentPositions = await getAllYjsPositions(session.page);
      return currentPositions.size >= notedForUser.size;
    },
    {
      timeout: 15_000,
      message: 'Y.js entities did not reload with the expected count',
    },
  ).toBe(true);

  const currentPositions = await getAllYjsPositions(session.page);
  for (const [id, notedPosition] of notedForUser) {
    const currentPosition = currentPositions.get(id);
    expect(currentPosition, `Entity "${id}" should still exist after reload`).toBeDefined();
    expect(currentPosition!.x, `Entity "${id}" x position changed after reload`).toBeCloseTo(notedPosition.x, 0);
    expect(currentPosition!.y, `Entity "${id}" y position changed after reload`).toBeCloseTo(notedPosition.y, 0);
  }
});

When(
  'the knowledgebase document for {string} is flushed to the backend',
  async ({ userSessions }, userName: string) => {
    const session = getNamedSession(userSessions, userName);
    await flushKnowledgebaseDocument(session);
  },
);

Then(
  'the backend graph for {string} reports every concept at a non-zero position',
  async ({ userSessions }, userName: string) => {
    const session = getNamedSession(userSessions, userName);
    const url = `${BACKEND_URL}/internal/knowledgebases/${encodeURIComponent(session.kbSlug)}/graph`;

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${HOCUSPOCUS_SERVICE_TOKEN}` },
    });
    expect(response.ok, `Fetching internal graph for ${session.kbSlug} should succeed`).toBe(true);

    const body = await response.json() as { concepts: Array<{ position_x: number; position_y: number; label?: string }> };
    expect(body.concepts.length, 'Backend graph should contain at least one concept').toBeGreaterThan(0);

    for (const concept of body.concepts) {
      const isZero = concept.position_x === 0 && concept.position_y === 0;
      expect(
        isZero,
        `Concept "${concept.label ?? '?'}" was persisted at (0,0), the un-laid-out seed position`,
      ).toBe(false);
    }
  },
);

Given(
  '{string} and {string} are viewing the same newly seeded music knowledgebase',
  async ({ createUserSession }, firstUserName: string, secondUserName: string) => {
    await createUserSession(firstUserName, 'fresh-layout-multi');
    await createUserSession(secondUserName, 'fresh-layout-multi');
  },
);

Then('exactly one client claimed the auto-seeded layout', async ({ userSessions }) => {
  const sessions = Array.from(userSessions.values());
  expect(sessions.length, 'Expected at least two active sessions').toBeGreaterThanOrEqual(2);

  // Every connected client observes the same Y.js-synced `layoutMeta` claim
  // record, so it cannot tell us WHICH client ran the layout — only that one
  // did. `window.__layoutMetrics.lastLayoutCompletedSource` is set locally by
  // `handleFcoseLayout()` only on the client whose own effect actually ran
  // the fcose animation; an observing client that merely received the
  // Y.js-synced final positions never sets its own local metric to
  // 'auto-seeded'. This makes it the only reliable per-client signal for
  // "exactly one, not zero, not more than one" ran the claimed layout.
  const claimants = await Promise.all(
    sessions.map((session) =>
      session.page.evaluate(() => (window as unknown as {
        __layoutMetrics?: { lastLayoutCompletedSource?: string | null };
      }).__layoutMetrics?.lastLayoutCompletedSource === 'auto-seeded'),
    ),
  );

  const claimCount = claimants.filter(Boolean).length;
  expect(claimCount, 'Exactly one connected client should have run the auto-seeded layout').toBe(1);

  // Cross-check against the shared Y.js claim record itself: it must exist
  // and be marked complete, corroborating that a layout actually ran (not
  // just that no client happened to report running one).
  const [firstSession] = sessions;
  const claim = await firstSession.page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const layoutMeta = window.ydoc?.getMap('layoutMeta');
    const record = layoutMeta?.get('auto-seeded-layout');
    return record ? { ...record } : null;
  });
  expect(claim, 'The shared Y.js auto-seeded-layout claim record should exist').toBeTruthy();
  expect(claim?.status).toBe('complete');
});

Given(
  '{string} is viewing a music knowledgebase that already has a real layout',
  async ({ createUserSession, userSessions }, userName: string) => {
    // Approach (b) from the task brief: create the session, let the
    // auto-seed-layout effect run ONCE naturally (a fresh seed starts every
    // node at (0,0), so watching it become non-zero IS the layout actually
    // running), then disconnect and reconnect a fresh session against the
    // same room. The second connection is the one under test: entities.some
    // non-zero position already exists BEFORE this second session's effect
    // ever mounts, exercising the "already has non-zero positions, don't
    // touch it" guard for real rather than by assertion-order coincidence.
    const kbKey = 'real-layout';
    const firstUserName = `${userName}-seed-setup`;

    const seedSession = await createUserSession(firstUserName, kbKey);
    await expect.poll(
      async () =>
        seedSession.page.evaluate(() => (window as unknown as {
          __layoutMetrics?: { autoFcoseCompletedAt?: number | null; isAnimating?: boolean };
        }).__layoutMetrics?.autoFcoseCompletedAt != null
          && (window as unknown as {
            __layoutMetrics?: { isAnimating?: boolean };
          }).__layoutMetrics?.isAnimating === false),
      { timeout: 20_000, intervals: [250, 500, 1000, 2000] },
    ).toBe(true);

    const seededPositions = await getAllYjsPositions(seedSession.page);
    const hasNonZero = Array.from(seededPositions.values()).some(({ x, y }) => x !== 0 || y !== 0);
    expect(hasNonZero, 'Setup session should have produced a real (non-zero) layout').toBe(true);

    // Flush so the real layout is durably persisted to the backend before
    // the second session's startup-status probe checks `has_graph_data`.
    const flushUrl = `${HOCUSPOCUS_HEALTH_URL}/flush/${encodeURIComponent(`kb-${seedSession.kbSlug}`)}`;
    const flushResponse = await fetch(flushUrl, { method: 'POST' });
    expect(flushResponse.ok, 'Flushing the seeded layout to the backend should succeed').toBe(true);

    // Close the setup session so it doesn't count as a second "viewer" in
    // this scenario's later assertions.
    await seedSession.context.close();
    userSessions.delete(firstUserName);

    // Now connect the actual named user against the SAME already-laid-out
    // room. Its own auto-seed effect must see `hasNonZeroStoredPosition`
    // and skip re-running fcose.
    await createUserSession(userName, kbKey);
  },
);
