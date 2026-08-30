import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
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

async function getConceptUuidByTitle(page: Page, title: string): Promise<string> {
  const entity = await getYjsEntityByLabel(page, title);
  if (!entity?.concept_uuid) {
    throw new Error(`Could not resolve concept UUID for title "${title}"`);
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
      if (entity?.label === conceptTitle || entity?.title === conceptTitle) {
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
  const sourceUuid = await getConceptUuidByTitle(page, sourceTitle);
  const targetUuid = await getConceptUuidByTitle(page, targetTitle);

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

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

When('I delete the concept {string} from the graph', async ({ page }, title: string) => {
  await waitForWikiEditor(page);
  await deleteConceptInYjs(page, title);
});

When(
  'I delete the relation between {string} and {string} from the graph',
  async ({ page }, sourceTitle: string, targetTitle: string) => {
    await waitForWikiEditor(page);
    await deleteRelationInYjs(page, sourceTitle, targetTitle);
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
