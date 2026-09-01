import { expect } from '@playwright/test';
import { Then, When } from '../fixtures/test';


When('I open the Demand node titled {string} with the keyboard', async ({ graphPage }, title: string) => {
  const uuid = await graphPage.resolveNodeUuidByTitle(title);
  const node = graphPage.getNodeById(uuid);
  await expect(node).toHaveCount(1);
  await expect(node.getByTestId('node-title')).toHaveText(title);
  await node.focus();
  await node.press('Enter');
  await expect(graphPage.detailPanel).toHaveAttribute('data-node-id', uuid);
});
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
  await expect(editor).not.toContainText(/<[^>\s]+:\/\/[^>]+>/);
});