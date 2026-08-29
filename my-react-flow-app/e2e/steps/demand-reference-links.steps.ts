import { expect } from '@playwright/test';
import { Then } from '../fixtures/test';

Then(
  'the Demand reference {string} should link to {string} in a new tab',
  async ({ page }, label: string, href: string) => {
    const link = page
      .getByTestId('detail-panel')
      .locator('[contenteditable="true"]')
      .getByRole('link', { name: label, exact: true });

    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
  },
);

Then('the Demand wiki references should not contain angle-bracket URLs', async ({ page }) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]');
  await expect(editor).not.toContainText('<https://');
});