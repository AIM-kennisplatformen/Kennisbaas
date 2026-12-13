import { expect, type Download, type Page } from '@playwright/test';
import { parse, stringify } from 'yaml';
import { Given, Then, When } from '../fixtures/test';
import { GraphPage } from '../fixtures/graph-page';
import { waitForYjsConnection, waitForYjsEntityByLabel } from '../support/yjs-helpers';

const ALPHA = 'Portable Alpha';
const BETA = 'Portable Beta';
const records = {
  scope: 'fragment',
  concepts: [
    { id: 'alpha', type: 'band', label: ALPHA, position: { x: 120, y: 120 }, wiki: 'See [Beta](#concept-beta).' },
    { id: 'beta', type: 'band', label: BETA, position: { x: 400, y: 210 }, wiki: 'See [Alpha](#concept-alpha).' },
  ],
  arrows: [
    { id: 'related', type: 'generic_arrow', source: 'alpha', target: 'beta', label_forward: 'related to' },
  ],
};

type Knowledgebase = { kb_id: string; slug: string; name: string; schema_name: string };
type TransferState = { schema?: unknown; target?: Knowledgebase; second?: Page };
const states = new WeakMap<object, TransferState>();
function state(key: object): TransferState {
  let value = states.get(key);
  if (!value) states.set(key, value = {});
  return value;
}

async function readFile(download: Download) {
  expect(download.suggestedFilename()).toMatch(/\.kb\.yaml$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk));
  return parse(Buffer.concat(chunks).toString('utf8'));
}

async function openManagement(page: Page) {
  await page.getByTestId('identity-self').click();
  await page.getByTestId('identity-manage-knowledgebases').click();
  await expect(page.getByTestId('knowledgebases-screen')).toBeVisible();
}

async function enter(page: Page, target: Knowledgebase) {
  await page.goto('/?forceTeamEntry=1&panel=choose');
  await page.getByTestId(`kb-team-option-__admin__-${target.slug}`).click({ timeout: 10_000 });
  await expect(page).toHaveURL(new RegExp(`/kb/${target.slug}$`));
  await waitForYjsConnection(page, 15_000);
}

async function expectTitles(page: Page, titles: string[]) {
  await expect.poll(() => page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    const records = window.ydoc?.getMap('entities').values() ?? [];
    return Array.from(records, (record) => (window.graphRecords.readGraphRecord(record) as { label?: string } | null)?.label).sort();
  }), { timeout: 15_000 }).toEqual(titles);
}


Given('I have exported the full schema of a music knowledgebase', async ({ graphPage, page, scenarioKey }) => {
  await graphPage.goto();
  await waitForYjsConnection(page, 15_000);
  await graphPage.contextClickEmptyCanvas();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export schema as YAML', exact: true }).click(),
  ]);
  const document = await readFile(download);
  expect(document).toMatchObject({ format: 'kennisbaas.kb', version: 1, schema: { source: { kind: 'builtin', name: 'music' } } });
  expect(document.graph).toBeUndefined();
  expect(document.schema.catalogue.concept_types).toHaveProperty('instrument');
  state(scenarioKey).schema = document.schema;
});

When('I create a knowledgebase from that schema and two linked wiki pages', async ({ page, workspaceFactory, scenarioKey }) => {
  const current = state(scenarioKey);
  const name = `Portable music ${workspaceFactory.suffix}`;
  await openManagement(page);
  await page.getByTestId('kb-create-button').click();
  await page.getByRole('radio', { name: 'From .kb.yaml', exact: true }).check();
  await page.getByTestId('kb-create-name-input').fill(name);
  await page.getByRole('radio', { name: 'Schema and data', exact: true }).check();
  await page.getByTestId('kb-file-input').setInputFiles({
    name: 'music-data.kb.yaml', mimeType: 'application/yaml',
    buffer: Buffer.from(stringify({ format: 'kennisbaas.kb', version: 1, schema: current.schema, graph: records })),
  });
  await page.getByRole('button', { name: 'Preview file', exact: true }).click();
  await expect(page.getByTestId('kb-file-preview-summary')).toContainText('2 concepts, 1 arrow and 2 wiki pages');
  const readyResponse = page.waitForResponse(async (response) => {
    if (!response.url().includes('/import-operations/') || !response.ok()) return false;
    return (await response.json()).status === 'ready';
  });
  await page.getByRole('button', { name: 'Create knowledgebase', exact: true }).click();
  await expect(page.getByTestId('kb-import-ready')).toContainText(name, { timeout: 25_000 });
  const { knowledgebase } = await (await readyResponse).json() as { knowledgebase: Knowledgebase };
  workspaceFactory.trackImportedKnowledgebase(knowledgebase);
  current.target = knowledgebase;
});

Then('the new knowledgebase opens with both concepts', async ({ page, context, scenarioKey }) => {
  const current = state(scenarioKey);
  if (!current.target) throw new Error('The imported knowledgebase was not registered.');
  await enter(page, current.target);
  await expectTitles(page, [ALPHA, BETA]);
  current.second = await context.newPage(); // same verified account, independently hydrated Y.Doc
  await enter(current.second, current.target);
  await expectTitles(current.second, [ALPHA, BETA]);
});

When('I import the same data onto its existing canvas', async ({ page }) => {
  await new GraphPage(page).contextClickEmptyCanvas();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByTestId('context-menu-import-yaml').click(),
  ]);
  await chooser.setFiles({ name: 'fragment.kb.yaml', mimeType: 'application/yaml',
    buffer: Buffer.from(stringify({ format: 'kennisbaas.kb', version: 1, graph: records })) });
  await expect(page.getByTestId('graph-yaml-import-renames')).toContainText(`${ALPHA} (copy)`);
  await page.getByRole('button', { name: 'Import fragment', exact: true }).click();
  await expect(page.getByText('Added 2 concepts and 1 arrow. Saved.', { exact: true })).toBeVisible({ timeout: 15_000 });
});

Then('another editor can reload and export all four concepts with their wiki links', async ({ scenarioKey }) => {
  const { second, target } = state(scenarioKey);
  if (!second || !target) throw new Error('The peer editor was not opened.');
  await waitForYjsEntityByLabel(second, `${ALPHA} (copy)`, 15_000);
  await second.reload();
  await waitForYjsConnection(second, 15_000);
  await expectTitles(second, [ALPHA, `${ALPHA} (copy)`, BETA, `${BETA} (copy)`]);
  await openManagement(second);
  const [download] = await Promise.all([
    second.waitForEvent('download'), second.getByRole('button', { name: `Export: ${target.name}`, exact: true }).click(),
  ]);
  const document = await readFile(download);
  expect(document.schema).toEqual(state(scenarioKey).schema);
  expect(document.graph.scope).toBe('full');
  expect(document.graph.arrows).toHaveLength(2);
  const concepts = new Map<string, { id: string; wiki: string }>(
    document.graph.concepts.map((item: { label: string; id: string; wiki: string }) => [item.label, item]),
  );
  for (const suffix of ['', ' (copy)']) {
    const alpha = concepts.get(ALPHA + suffix);
    const beta = concepts.get(BETA + suffix);
    expect(alpha?.wiki).toContain(`#concept-${beta?.id}`);
    expect(beta?.wiki).toContain(`#concept-${alpha?.id}`);
  }
});
When('I undo the imported copies in the first editor', async ({ page }) => {
  await expect(page.getByTestId('undo-button')).toHaveAttribute('aria-disabled', 'false');
  await page.getByTestId('undo-button').click();
});

Then('the two original concepts remain in both editors', async ({ page, scenarioKey }) => {
  const { second } = state(scenarioKey);
  if (!second) throw new Error('The peer editor was not opened.');
  await Promise.all([expectTitles(page, [ALPHA, BETA]), expectTitles(second, [ALPHA, BETA])]);
});
