import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { WorkspaceEntry } from '../support/test-workspace';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

let entry: WorkspaceEntry;
let lastSchema: Record<string, any> | null = null;
let createdConceptId = '';

Given(
  'I have a Demand knowledgebase with a team named {string}',
  async ({ workspaceFactory, graphPage, page }, teamName: string) => {
    entry = await workspaceFactory.enterAsUser(
      'Subset User',
      'subset-demand',
      teamName,
      'demand',
    );
    await workspaceFactory.installEntry(page, entry);
    graphPage.setWorkspace(entry);
  },
);

Given(
  'the knowledgebase has subset values {string} and {string}',
  async ({ workspaceFactory }, first: string, second: string) => {
    await workspaceFactory.replaceSubsetValues(entry.knowledgebase, [first, second]);
  },
);

Given(
  'the active team is assigned only subset {string}',
  async ({ workspaceFactory }, value: string) => {
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [value]);
  },
);

Given(
  'the active team is assigned subsets {string} and {string}',
  async ({ workspaceFactory }, first: string, second: string) => {
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [first, second]);
  },
);

When('I read the active knowledgebase schema', async ({ page }) => {
  const response = await page.request.get(
    `${BACKEND_URL}/schema/knowledgebases/${encodeURIComponent(entry.knowledgebase.slug)}/concept-types`,
    { headers: { Authorization: `Bearer ${entry.userToken}` } },
  );
  expect(response.status()).toBe(200);
  lastSchema = await response.json();
});

When('I open the subset knowledgebase', async ({ graphPage, page }) => {
  await graphPage.goto();
  await expect(page.locator('.react-flow')).toBeVisible();
});

When('I create a new problem concept', async ({ graphPage, page }) => {
  await graphPage.doubleClickCanvasAt(0.7, 0.7);
  await page.getByTestId('tsm-type-problem').click();
  createdConceptId = await page.evaluate(() => window.__lastTsmSelection?.conceptUuid || '');
  expect(createdConceptId).not.toBe('');
  await expect(graphPage.getNodeById(createdConceptId).getByRole('textbox', { name: /Rename/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await graphPage.getNodeById(createdConceptId).click();
  await expect(graphPage.detailPanel).toBeVisible({ timeout: 10000 });
});

When('I add subset tag {string}', async ({ page }, value: string) => {
  await page.getByTestId('subset-control').getByRole('button', { name: 'Add' }).click();
  await page.getByRole('option', { name: value, exact: true }).click();
});

When(
  'the manager replaces the active team\'s subsets with {string}',
  async ({ workspaceFactory }, value: string) => {
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [value]);
  },
);

Then('the schema subset field should be {string}', async ({ page }, fieldName: string) => {
  expect(page).toBeDefined();
  expect(lastSchema?.graph_subset_field).toBe(fieldName);
});

Then('the subset field should allow multiple values', async () => {
  const problem = lastSchema?.concept_types?.find((item: any) => item.type_name === 'problem');
  const domain = problem?.attributes?.find((item: any) => item.name === 'domain');
  expect(domain?.multi_valued).toBe(true);
});

Then('the new concept subset values should be {string}', async ({ page }, value: string) => {
  await expect.poll(() => page.evaluate((id) => {
    const entity = window.ydoc?.getMap('entities').get(id);
    return Array.isArray(entity?.domain) ? entity.domain.join(',') : '';
  }, createdConceptId)).toBe(value);
});

Then('the new concept subset values should be empty', async ({ page }) => {
  await expect.poll(() => page.evaluate((id) => {
    const entity = window.ydoc?.getMap('entities').get(id);
    return Array.isArray(entity?.domain) ? entity.domain.length : -1;
  }, createdConceptId)).toBe(0);
});

Then('the subset control should be below the concept title', async ({ page }) => {
  const panel = page.getByTestId('detail-panel');
  const title = panel.locator('h1');
  const control = page.getByTestId('subset-control');
  await expect(control).toBeVisible();
  const [titleBox, controlBox] = await Promise.all([title.boundingBox(), control.boundingBox()]);
  expect(titleBox).not.toBeNull();
  expect(controlBox).not.toBeNull();
  expect(controlBox!.y).toBeGreaterThan(titleBox!.y + titleBox!.height);
});

Then('the subset control should be read-only', async ({ page }) => {
  await expect(page.getByTestId('subset-control')).toHaveAttribute('aria-readonly', 'true');
});

Then('the subset control should start on a single line', async ({ page }) => {
  const control = page.getByTestId('subset-control');
  const label = control.getByText('Domain', { exact: true });
  const value = control.getByText('DataOps', { exact: true });
  const [labelBox, valueBox] = await Promise.all([label.boundingBox(), value.boundingBox()]);
  expect(labelBox).not.toBeNull();
  expect(valueBox).not.toBeNull();
  expect(valueBox!.y).toBeLessThan(labelBox!.y + labelBox!.height);
  expect(labelBox!.y).toBeLessThan(valueBox!.y + valueBox!.height);
});

Then('the subset control should not explain team assignment', async ({ page }) => {
  await expect(page.getByTestId('subset-control')).not.toContainText('Set by your team');
});

Then('the subset control should have no enclosing surface', async ({ page }) => {
  const surface = await page.getByTestId('subset-control').evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      borderTopWidth: style.borderTopWidth,
    };
  });
  expect(surface.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(surface.borderTopWidth).toBe('0px');
});

Then('the Data panel should not contain the subset field', async ({ page }) => {
  await expect(page.locator('#properties-body').getByText('Domain', { exact: false })).toHaveCount(0);
});

Then(
  'the new concept should be unfinished because {string} is needed',
  async ({ page }, label: string) => {
    await expect(page.getByTestId('detail-panel')).toContainText(`${label}' needs to be filled out`);
  },
);

Then(
  'the active team should be assigned only subset {string}',
  async ({ workspaceFactory }, value: string) => {
    const context = await workspaceFactory.getTeamSubsetContext(entry.knowledgebase, entry.team!);
    expect(context.assigned_values).toEqual([value]);
  },
);