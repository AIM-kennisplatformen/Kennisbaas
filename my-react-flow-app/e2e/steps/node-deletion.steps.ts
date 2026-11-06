import { expect, type Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { getYjsEntityByLabel, waitForYjsEntityByLabel, waitForYjsReady } from '../support/yjs-helpers';
import {
  flushKnowledgebaseDocument,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';

/**
 * Step definitions for node deletion (issues #32 and #35).
 *
 * These drive React Flow's built-in Backspace/Delete via the confirmation
 * dialog (`onBeforeDelete`) and assert that the removal persists to Y.js
 * (`onNodesDelete`). Reusable focus/URL/CCN assertions live in
 * back-navigation.steps.ts; only deletion-specific steps are defined here.
 */

const POLL = { timeout: 15_000 } as const;
const pendingDeletionTargets = new WeakMap<Page, string[]>();

async function deletionTargetIds(page: Page): Promise<string[]> {
  const selectedIds = await page.locator('.react-flow__node.selected').evaluateAll((nodes) =>
    nodes
      .map((node) => node.getAttribute('data-id'))
      .filter((id): id is string => Boolean(id)),
  );
  if (selectedIds.length > 0) return selectedIds;

  const focusedId = await page.getByTestId('detail-panel').getAttribute('data-node-id').catch(() => null);
  if (focusedId) return [focusedId];
  throw new Error('Backspace has no selected or focused concept to delete');
}

async function waitForDeletion(page: Page, ids: string[]): Promise<void> {
  await page.waitForFunction(
    (deletedIds) => {
      // @ts-expect-error window.ydoc is exposed by the application.
      const entities = window.ydoc?.getMap('entities');
      return Boolean(entities) && deletedIds.every((id) => !entities.has(id));
    },
    ids,
    POLL,
  );
}

When('I select the node titled {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  await graphPage.clickNodeByLabel(title);
  await expect
    .poll(async () => {
      const cls = await graphPage.getNodeByLabel(title)
        .first()
        .getAttribute('class')
        .catch(() => '');
      return (cls ?? '').includes('selected');
    }, POLL)
    .toBe(true);
  await graphPage.waitForViewportStable();
});
When('I press Backspace and confirm the deletion', async ({ graphPage, page }) => {
  const targetIds = await deletionTargetIds(page);
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('delete-confirm-button').click();
  await expect(dialog).toBeHidden();
  await waitForDeletion(page, targetIds);
  await flushKnowledgebaseDocument(
    page,
    process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235',
    graphPage.kbSlug,
    resolveHocuspocusServiceToken(),
  );
});

When('I press Backspace twice and confirm the deletion', async ({ page }) => {
  const targetIds = await deletionTargetIds(page);
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  // The dialog button has focus now; React Flow still sees this key press. The
  // re-entrancy guard must keep it a no-op: exactly one dialog, same target.
  await page.keyboard.press('Backspace');
  await expect(dialog).toHaveCount(1);
  await page.getByTestId('delete-confirm-button').click();
  await expect(dialog).toBeHidden();
  await waitForDeletion(page, targetIds);
});

When('I press Backspace and cancel the deletion', async ({ page }) => {
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('delete-cancel-button').click();
  await expect(dialog).toBeHidden();
});

When('I press Backspace, enable "don\'t ask again", and confirm', async ({ page }) => {
  const targetIds = await deletionTargetIds(page);
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  const checkbox = page.getByTestId('delete-dont-ask-checkbox');
  await checkbox.click();
  await expect(checkbox).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('delete-confirm-button').click();
  await expect(dialog).toBeHidden();
  await waitForDeletion(page, targetIds);
});

// Bare Backspace with no dialog interaction — used after the user has opted out
// of the confirmation, where the deletion should happen immediately.
When('I press Backspace', async ({ page }) => {
  pendingDeletionTargets.set(page, await deletionTargetIds(page));
  await page.keyboard.press('Backspace');
});

Then('no delete confirmation dialog appears', async ({ page }) => {
  const ids = pendingDeletionTargets.get(page);
  if (!ids) throw new Error('No deletion was requested before checking the opt-out');
  await waitForDeletion(page, ids);
  await expect(page.getByTestId('delete-confirm-dialog')).toHaveCount(0);
});

Then('the delete confirmation dialog appears', async ({ page }) => {
  await expect(page.getByTestId('delete-confirm-dialog')).toBeVisible();
});

When('I cancel the pending deletion', async ({ page }) => {
  await page.getByTestId('delete-cancel-button').click();
  await expect(page.getByTestId('delete-confirm-dialog')).toBeHidden();
});

When('I re-enable the delete confirmation from the menu', async ({ page }) => {
  // The user menu now lives in the integrated identity panel: clicking the
  // self avatar opens the logout popover, which hosts the re-enable item.
  await page.getByTestId('identity-self').click();
  const item = page.getByTestId('reenable-delete-confirm-button');
  await expect(item).toBeVisible();
  await item.click();
  // The item only exists while the opt-out is active, so it disappears once the
  // confirmation has been restored (and the menu closes).
  await expect(item).toBeHidden();
});

When('I reload the page', async ({ graphPage, page }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await graphPage.waitForGraphLoaded();
  await waitForYjsReady(page, { timeout: 15_000, minEntities: 1 });
});

Then('the graph should contain node {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const entity = await getYjsEntityByLabel(page, title);
  if (!entity?.concept_uuid) throw new Error(`No exact UUID found for "${title}"`);
  const rendered = graphPage.getNodeById(entity.concept_uuid);
  await expect(rendered).toHaveCount(1);
  await expect(rendered.getByTestId('node-title')).toHaveText(title);
});
