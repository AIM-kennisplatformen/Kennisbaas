import { expect, Locator, Page, Route } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const DEFAULT_WIKI_TIMEOUT_MS = 15000;

function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

async function waitForWikiEditor(page: Page, timeout = DEFAULT_WIKI_TIMEOUT_MS): Promise<Locator> {
  const editor = getWikiEditor(page);
  await expect(page.getByTestId('detail-panel')).toBeVisible({ timeout });
  await expect(editor).toBeVisible({ timeout });
  await expect(editor).toBeEditable({ timeout });
  return editor;
}

async function getConceptUuidByLabel(page: Page, label: string): Promise<string> {
  const entity = await getYjsEntityByLabel(page, label);
  if (!entity?.concept_uuid) {
    throw new Error(`Could not resolve concept UUID for label "${label}"`);
  }
  return String(entity.concept_uuid);
}

/**
 * Delete a concept (and cascade its edges) directly in the shared Y.js maps,
 * mirroring the app's deleteEntity mutation.
 */
async function deleteConceptInYjs(page: Page, title: string): Promise<void> {
  const deleted = await page.evaluate((conceptTitle) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) {
      throw new Error('window.ydoc is not available');
    }

    const entitiesMap = ydoc.getMap('entities');
    const edgesMap = ydoc.getMap('edges');

    let targetKey: string | null = null;
    for (const [key, value] of entitiesMap.entries()) {
      const entity = typeof (value as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (value as { toJSON: () => Record<string, unknown> }).toJSON()
        : (value as Record<string, unknown>);
      if (entity?.label === conceptTitle) {
        targetKey = key;
        break;
      }
    }

    if (!targetKey) {
      return false;
    }

    ydoc.transact(() => {
      // Cascade-delete connected edges.
      const edgeKeysToDelete: string[] = [];
      for (const [edgeKey, edgeValue] of edgesMap.entries()) {
        const edge = typeof (edgeValue as { toJSON?: () => unknown })?.toJSON === 'function'
          ? (edgeValue as { toJSON: () => Record<string, unknown> }).toJSON()
          : (edgeValue as Record<string, unknown>);
        if (
          String(edge?.source_concept_uuid ?? '') === targetKey
          || String(edge?.target_concept_uuid ?? '') === targetKey
        ) {
          edgeKeysToDelete.push(edgeKey);
        }
      }
      edgeKeysToDelete.forEach((edgeKey) => edgesMap.delete(edgeKey));
      entitiesMap.delete(targetKey as string);

      // Remove from the id array if present.
      const entityIds = ydoc.getArray('entityIds');
      const remaining = entityIds
        .toArray()
        .map((id: unknown) => String(id))
        .filter((id: string) => id !== targetKey);
      if (remaining.length !== entityIds.length) {
        entityIds.delete(0, entityIds.length);
        if (remaining.length > 0) {
          entityIds.push(remaining);
        }
      }
    });

    return true;
  }, title);

  if (!deleted) {
    throw new Error(`Could not delete concept "${title}" — not found in Y.js`);
  }
}

/**
 * Delete every edge connecting `sourceTitle` and `targetTitle` (either
 * direction) directly in Y.js, leaving both concepts intact.
 */
async function deleteRelationInYjs(page: Page, sourceTitle: string, targetTitle: string): Promise<void> {
  const sourceUuid = await getConceptUuidByLabel(page, sourceTitle);
  const targetUuid = await getConceptUuidByLabel(page, targetTitle);

  await page.evaluate(({ sourceUuid: source, targetUuid: target }) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) {
      throw new Error('window.ydoc is not available');
    }

    const edgesMap = ydoc.getMap('edges');
    const keysToDelete: string[] = [];

    for (const [edgeKey, edgeValue] of edgesMap.entries()) {
      const edge = typeof (edgeValue as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (edgeValue as { toJSON: () => Record<string, unknown> }).toJSON()
        : (edgeValue as Record<string, unknown>);
      const edgeSource = String(edge?.source_concept_uuid ?? '');
      const edgeTarget = String(edge?.target_concept_uuid ?? '');
      if (
        (edgeSource === source && edgeTarget === target)
        || (edgeSource === target && edgeTarget === source)
      ) {
        keysToDelete.push(edgeKey);
      }
    }

    ydoc.transact(() => {
      keysToDelete.forEach((edgeKey) => edgesMap.delete(edgeKey));
    });
  }, { sourceUuid, targetUuid });
}

const wikiRouteByPage = new WeakMap<Page, { pattern: string; handler: (route: Route) => Promise<void> }>();

Given('the Luna Rivers wiki response contains its Neon Collective link', async ({ page }) => {
  const lunaId = await getConceptUuidByLabel(page, 'Luna Rivers');
  // Resolve the target from the live Y.Doc before serving the label-form
  // markdown; WikiLinkColorPlugin backfills this exact UUID during bootstrap.
  await getConceptUuidByLabel(page, 'The Neon Collective');
  const pattern = `**/knowledgebases/*/concepts/${lunaId}/wiki`;
  const handler = async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        wiki_content: '## Luna Rivers\n\nCollaborates with [[The Neon Collective]].',
      }),
    });
  };
  wikiRouteByPage.set(page, { pattern, handler });
  await page.route(pattern, handler);
});

async function getRelationUuid(page: Page, sourceTitle: string, targetTitle: string): Promise<string> {
  const sourceUuid = await getConceptUuidByLabel(page, sourceTitle);
  const targetUuid = await getConceptUuidByLabel(page, targetTitle);
  const relationUuid = await page.evaluate(({ sourceUuid: source, targetUuid: target }) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const edges = window.ydoc?.getMap('edges');
    if (!edges) return '';
    for (const [key, value] of edges.entries()) {
      const edge = typeof value?.toJSON === 'function' ? value.toJSON() : value;
      const edgeSource = String(edge?.source_concept_uuid ?? '');
      const edgeTarget = String(edge?.target_concept_uuid ?? '');
      if (
        (edgeSource === source && edgeTarget === target)
        || (edgeSource === target && edgeTarget === source)
      ) {
        return String(key);
      }
    }
    return '';
  }, { sourceUuid, targetUuid });
  if (!relationUuid) {
    throw new Error(`No relation exists between "${sourceTitle}" and "${targetTitle}"`);
  }
  return relationUuid;
}

Given('the broken-link wiki fixture can be released after bootstrap', async ({ page }) => {
  const route = wikiRouteByPage.get(page);
  if (route) {
    await page.unroute(route.pattern, route.handler);
    wikiRouteByPage.delete(page);
  }
});

Given(
  'the shared graph document no longer contains the concept {string}',
  async ({ page }, title: string) => {
    await waitForWikiEditor(page);
    await deleteConceptInYjs(page, title);
  },
);

Given(
  'the shared graph document no longer contains a relation between {string} and {string}',
  async ({ page }, sourceTitle: string, targetTitle: string) => {
    await waitForWikiEditor(page);
    await deleteRelationInYjs(page, sourceTitle, targetTitle);
  },
);

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

When(
  'I delete the concept {string} through the graph UI',
  async ({ graphPage, page }, title: string) => {
    await waitForWikiEditor(page);
    const node = graphPage.getNodeByLabel(title).first();
    await expect(node).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await node.click({ button: 'right' });
    await expect(page.getByTestId('graph-context-menu')).toBeVisible();
    await page.getByTestId('context-menu-delete-concept').click();
    await expect(page.getByTestId('delete-confirm-dialog')).toBeVisible();
    await page.getByTestId('delete-confirm-button').click();
    await expect.poll(
      () => getYjsEntityByLabel(page, title),
      { timeout: DEFAULT_WIKI_TIMEOUT_MS },
    ).toBeNull();
  },
);

When(
  'I delete the relation between {string} and {string} through the graph UI',
  async ({ graphPage, page }, sourceTitle: string, targetTitle: string) => {
    await waitForWikiEditor(page);
    await graphPage.waitForAutoLayoutSettled();
    await graphPage.waitForViewportStable();
    const relationUuid = await getRelationUuid(page, sourceTitle, targetTitle);
    const edge = page.getByTestId(`rf__edge-${relationUuid}`);
    await expect(edge).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
    const hitPoint = await edge.locator('.react-flow__edge-interaction').evaluate((path, edgeId) => {
      if (!(path instanceof SVGPathElement)) return null;
      const matrix = path.getScreenCTM();
      if (!matrix) return null;
      const length = path.getTotalLength();
      for (let index = 1; index < 20; index += 1) {
        const point = path.getPointAtLength((length * index) / 20);
        const screenPoint = new DOMPoint(point.x, point.y).matrixTransform(matrix);
        const hit = document.elementFromPoint(screenPoint.x, screenPoint.y);
        if (hit?.closest(`[data-id="${CSS.escape(String(edgeId))}"]`)) {
          return { x: screenPoint.x, y: screenPoint.y };
        }
      }
      return null;
    }, relationUuid);
    if (!hitPoint) throw new Error(`Relation ${relationUuid} has no exposed pointer hit point`);
    await page.mouse.click(hitPoint.x, hitPoint.y, { button: 'right' });
    await expect(page.getByTestId('graph-context-menu')).toBeVisible();
    await page.getByTestId('context-menu-delete-relation').click();
    await expect.poll(
      () => page.evaluate((edgeId) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        return window.ydoc?.getMap('edges').has(edgeId) ?? false;
      }, relationUuid),
      { timeout: DEFAULT_WIKI_TIMEOUT_MS },
    ).toBe(false);
  },
);

When('I click the broken wiki link {string}', async ({ page }, displayText: string) => {
  await waitForWikiEditor(page);
  const link = page
    .getByTestId('detail-panel')
    .locator(`.wiki-link[data-link-status="broken"]`)
    .filter({ hasText: displayText })
    .first();
  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await link.click();
});

When('I click the orphaned wiki link {string}', async ({ page }, displayText: string) => {
  await waitForWikiEditor(page);
  const link = page
    .getByTestId('detail-panel')
    .locator(`.wiki-link[data-link-status="orphaned"]`)
    .filter({ hasText: displayText })
    .first();
  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await link.click();
});

When('I choose Remove link in the repair menu', async ({ page }) => {
  await page.getByTestId('wiki-link-repair-remove').click();
});

When('I choose Recreate relation in the repair menu', async ({ page }) => {
  await page.getByTestId('wiki-link-repair-recreate-relation').click();
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then('the wiki link {string} should have status {string}', async ({ page }, displayText: string, status: string) => {
  await waitForWikiEditor(page);

  if (status === 'healthy') {
    // A healthy link carries no data-link-status attribute.
    const link = page
      .getByTestId('detail-panel')
      .locator('.wiki-link')
      .filter({ hasText: displayText })
      .first();
    await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await expect(link).not.toHaveAttribute('data-link-status', /.+/, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
    return;
  }

  const link = page
    .getByTestId('detail-panel')
    .locator(`.wiki-link[data-link-status="${status}"]`)
    .filter({ hasText: displayText })
    .first();
  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await expect(link).toHaveAttribute('data-link-status', status, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
  if (status === 'broken' || status === 'orphaned') {
    await expect(link).not.toHaveAttribute('aria-disabled', 'true');
    await expect(link).not.toHaveAttribute('title', /outside the active subset/i);
  }
});

Then('the wiki link repair menu should be visible', async ({ page }) => {
  await expect(page.getByTestId('wiki-link-repair-menu')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the repair menu should offer Recreate relation', async ({ page }) => {
  await expect(page.getByTestId('wiki-link-repair-recreate-relation')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('no wiki link {string} should remain in the editor', async ({ page }, displayText: string) => {
  await waitForWikiEditor(page);
  // The text may remain as plain text, but no internal wiki-link element with
  // that text may remain in any status (healthy/filtered/orphaned/broken).
  const link = page
    .getByTestId('detail-panel')
    .locator('.wiki-link')
    .filter({ hasText: displayText });
  await expect(link).toHaveCount(0, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});
