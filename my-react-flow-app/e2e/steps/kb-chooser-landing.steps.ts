import { expect } from '@playwright/test';
import { When, Then } from '../fixtures/test';

/**
 * Step definitions for the knowledgebase chooser landing screen.
 *
 * After signing in, the root screen (`/`) now renders the KB chooser instead of
 * the old display-name + team-name + schema form. Creating a new knowledgebase
 * is one option in the list, and only then is the user asked for a schema.
 *
 * Testids: kb-chooser, kb-chooser-item-<slug>, kb-chooser-create-button,
 * kb-create-name-input, kb-create-schema-select, kb-create-submit.
 */

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-_]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

Then('the knowledgebase chooser should be visible', async ({ page }) => {
  await expect(page.getByTestId('kb-chooser')).toBeVisible({ timeout: 15000 });
});

Then('the old team-entry form should not be visible', async ({ page }) => {
  await expect(page.getByTestId('auth-name-input')).toHaveCount(0);
  await expect(page.getByTestId('auth-team-input')).toHaveCount(0);
});

Then('the chooser should list the knowledgebase {string}', async ({ page }, name: string) => {
  await expect(page.getByTestId(`kb-chooser-item-${slugify(name)}`)).toBeVisible({
    timeout: 15000,
  });
});

Then('no schema selector should be visible yet', async ({ page }) => {
  await expect(page.getByTestId('kb-create-schema-select')).toHaveCount(0);
});

Then('a schema selector should be visible', async ({ page }) => {
  await expect(page.getByTestId('kb-create-schema-select')).toBeVisible();
});

When('they choose to create a new knowledgebase', async ({ page }) => {
  await page.getByTestId('kb-chooser-create-button').click();
});

When(
  'they create a knowledgebase named {string} with schema {string}',
  async ({ page }, name: string, schemaName: string) => {
    await page.getByTestId('kb-create-name-input').fill(name);
    await page.getByTestId('kb-create-schema-select').selectOption(schemaName);
    await page.getByTestId('kb-create-submit').click();
  },
);
