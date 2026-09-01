import { expect } from '@playwright/test';
import { When, Then } from '../fixtures/test';

/**
 * Step definitions for the knowledgebase chooser landing screen.
 *
 * After account login, the root screen renders team-grouped knowledgebase
 * options. The schema selector appears only inside the create form.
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
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible({ timeout: 15000 });
});

Then('the combined team and knowledgebase chooser should be visible', async ({ page }) => {
  await expect(page.getByTestId('kb-team-chooser')).toBeVisible({ timeout: 15000 });
});

Then('the old team-entry form should not be visible', async ({ page }) => {
  await expect(page.getByTestId('auth-name-input')).toHaveCount(0);
  await expect(page.getByTestId('auth-team-input')).toHaveCount(0);
});

Then('the chooser should list the knowledgebase {string}', async ({ page }, name: string) => {
  await expect(
    page.getByTestId(new RegExp(`^kb-team-option-.+-${slugify(name)}$`)),
  ).toBeVisible({ timeout: 15000 });
});

Then(
  'chooser group {string} should offer knowledgebase option {string}',
  async ({ page }, groupName: string, knowledgebaseName: string) => {
    const groups = page.getByTestId(/^kb-team-group-/);
    await expect(groups.first()).toBeVisible({ timeout: 15000 });
    const namedGroup = groups.filter({
      has: page.getByRole('heading', { name: groupName, exact: true }),
    });
    const group = await namedGroup.count() === 1 ? namedGroup : groups;
    if (await group.count() !== 1) {
      throw new Error(`Chooser group "${groupName}" was not uniquely identifiable.`);
    }
    const option = group.locator('[data-testid^="kb-team-option-"]').filter({
      has: page.getByText(knowledgebaseName, { exact: true }),
    });
    await expect(option).toHaveCount(1);
    await expect(option.getByText(knowledgebaseName, { exact: true })).toBeVisible();
  },
);

Then('no schema selector should be visible yet', async ({ page }) => {
  await expect(page.getByTestId('kb-create-schema-select')).toHaveCount(0);
});

Then('a schema selector should be visible', async ({ page }) => {
  await expect(page.getByTestId('kb-create-schema-select')).toBeVisible();
});

When('they choose to create a new knowledgebase', async ({ page }) => {
  await page.getByTestId('kb-team-chooser-create-button').click();
});

When(
  'they create a knowledgebase named {string} with schema {string}',
  async ({ page }, name: string, schemaName: string) => {
    await page.getByTestId('kb-create-name-input').fill(name);
    await page.getByTestId('kb-create-schema-select').selectOption(schemaName);
    await page.getByTestId('kb-create-submit').click();
  },
);
