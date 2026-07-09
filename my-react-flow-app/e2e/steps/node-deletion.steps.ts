import { expect } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { getYjsEntityByLabel, waitForYjsEntityByLabel, waitForYjsReady } from '../support/yjs-helpers';

/**
 * Step definitions for node deletion (issues #32 and #35).
 *
 * These drive React Flow's built-in Backspace/Delete via the confirmation
 * dialog (`onBeforeDelete`) and assert that the removal persists to Y.js
 * (`onNodesDelete`). Reusable focus/URL/CCN assertions live in
 * back-navigation.steps.ts; only deletion-specific steps are defined here.
 */

const POLL = { timeout: 15_000 } as const;

When('I select the node titled {string}', async ({ graphPage, page }, title: string) => {
  // Ensure the entity is actually present in Y.js before acting, so a cold,
  // freshly-seeded room cannot race the delete (deleting before initial sync
  // settles can be undone by the server seed).
  await waitForYjsEntityByLabel(page, title, 15_000);
  await graphPage.clickNodeByTitle(title);
  // React Flow tags the selected node with a `.selected` class. Wait for it so
  // the Backspace/Delete key has a target.
  await expect
    .poll(async () => {
      const cls = await graphPage
        .getNodeByTitle(title)
        .first()
        .getAttribute('class')
        .catch(() => '');
      return (cls ?? '').includes('selected');
    }, POLL)
    .toBe(true);
  // Let the delayed CCN activation (~250ms) and any viewport animation settle
  // before Backspace, so the key fires from a stable state instead of racing
  // the selection timer.
  await graphPage.waitForViewportStable();
});

When('I press Backspace and confirm the deletion', async ({ page }) => {
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('delete-confirm-button').click();
  await expect(dialog).toBeHidden();
});

When('I press Backspace twice and confirm the deletion', async ({ page }) => {
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  // The dialog button has focus now; React Flow still sees this key press. The
  // re-entrancy guard must keep it a no-op: exactly one dialog, same target.
  await page.keyboard.press('Backspace');
  await expect(dialog).toHaveCount(1);
  await page.getByTestId('delete-confirm-button').click();
  await expect(dialog).toBeHidden();
});

When('I press Backspace and cancel the deletion', async ({ page }) => {
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('delete-cancel-button').click();
  await expect(dialog).toBeHidden();
});

When('I press Backspace, enable "don\'t ask again", and confirm', async ({ page }) => {
  await page.keyboard.press('Backspace');
  const dialog = page.getByTestId('delete-confirm-dialog');
  await expect(dialog).toBeVisible();
  const checkbox = page.getByTestId('delete-dont-ask-checkbox');
  await checkbox.click();
  await expect(checkbox).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('delete-confirm-button').click();
  await expect(dialog).toBeHidden();
});

// Bare Backspace with no dialog interaction — used after the user has opted out
// of the confirmation, where the deletion should happen immediately.
When('I press Backspace', async ({ page }) => {
  await page.keyboard.press('Backspace');
});

Then('no delete confirmation dialog appears', async ({ page }) => {
  const dialog = page.getByTestId('delete-confirm-dialog');
  // The dialog must never mount. Assert it stays absent across a short window so
  // a late (incorrect) open would still be caught.
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(dialog).toHaveCount(0);
});

Then('the delete confirmation dialog appears', async ({ page }) => {
  await expect(page.getByTestId('delete-confirm-dialog')).toBeVisible();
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
  await graphPage.authenticateIfNeeded('E2E User', graphPage.teamSlug);
  await graphPage.waitForGraphLoaded();
  await waitForYjsReady(page, { timeout: 15_000, minEntities: 1 });
});

Then('the graph should contain node {string}', async ({ page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  expect(await getYjsEntityByLabel(page, title)).not.toBeNull();
});
