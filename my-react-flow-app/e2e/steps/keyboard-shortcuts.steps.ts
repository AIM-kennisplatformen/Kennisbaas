import { expect } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { waitForYjsEntityByLabel } from '../support/yjs-helpers';

/**
 * Step definitions for keyboard shortcuts and Escape behaviour (Kennisbaas #18).
 *
 * Only the steps unique to this story live here. Focus/CCN assertions come from
 * back-navigation.steps.ts, the Backspace-with-confirmation steps from
 * node-deletion.steps.ts, `I press the Escape key` and the rename-mode
 * assertions from selection-model.steps.ts, detail-panel visibility from
 * graph.steps.ts, and the wiki-editor helpers from
 * wiki-formatting-shortcuts.steps.ts.
 */

const RENAME_INPUT = 'input[aria-label^="Rename "]';
const PANEL_TITLE_INPUT = 'input[aria-label="Edit concept title"]';

When('I press Backspace at the end of the rename input', async ({ page }) => {
  const input = page.locator(RENAME_INPUT).first();
  await expect(input).toBeVisible();
  // Entering rename mode selects the whole title, so a bare Backspace would
  // wipe it. Collapse the selection to the end first — what a user does when
  // they mean to correct the last character.
  await input.press('End');
  await input.press('Backspace');
});

When('I edit the concept title in the panel to {string}', async ({ page }, newTitle: string) => {
  const panel = page.getByTestId('detail-panel');
  await expect(panel).toBeVisible();
  await panel.locator('h1').first().click();
  const input = page.locator(PANEL_TITLE_INPUT);
  await expect(input).toBeVisible();
  // Every keystroke is written straight to Y.js, so the typed value is live
  // before Escape reverts it — that is exactly what AC-7 exercises.
  await input.fill(newTitle);
  await waitForYjsEntityByLabel(page, newTitle, 15_000);
});

Then('the rename input should contain {string}', async ({ page }, expected: string) => {
  await expect(page.locator(RENAME_INPUT).first()).toHaveValue(expected);
});
