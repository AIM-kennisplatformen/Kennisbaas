import { expect, type Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { getYjsEntity, getYjsEntityByLabel, waitForYjsEntityByLabel, waitForYjsReady } from '../support/yjs-helpers';
import { getInternalKnowledgebaseGraph, resolveHocuspocusServiceToken } from '../support/api-helpers';

/**
 * Step definitions for node deletion (issues #32, #35 and #149).
 *
 * Deleting a concept never asks for confirmation: it is undone with the Undo
 * button instead. These steps drive React Flow's built-in Backspace/Delete and
 * the Undo button, and assert that removal, restoration and the connected
 * arrows reach Y.js (and, after a reload, the persisted graph). Reusable
 * focus/URL/CCN assertions live in back-navigation.steps.ts; only
 * deletion-specific steps are defined here.
 */

const POLL = { timeout: 15_000 } as const;
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

// A deleted concept is told apart from a look-alike by its UUID, so the notes keep the UUIDs, not just the titles.
type NotedNode = { title: string; conceptId: string; arrowIds: string[] };
const notedNodes = new WeakMap<Page, NotedNode[]>();

async function arrowIdsOf(page: Page, conceptId: string): Promise<string[]> {
  return page.evaluate((id) => {
    // @ts-expect-error window.ydoc is exposed by the application.
    const edges = window.ydoc?.getMap('edges');
    if (!edges) return [];
    const arrows = Array.from(edges.values() as Iterable<unknown>, (record) => window.graphRecords.readGraphRecord(record));
    return arrows
      .filter((arrow) => arrow.source_concept_uuid === id || arrow.target_concept_uuid === id)
      .map((arrow) => String(arrow.arrow_uuid));
  }, conceptId);
}

function noted(page: Page): NotedNode[] {
  const nodes = notedNodes.get(page);
  if (!nodes?.length) throw new Error('No node was noted before checking it');
  return nodes;
}

function notedArrowIds(page: Page): string[] {
  const ids = noted(page).flatMap((node) => node.arrowIds);
  if (ids.length === 0) throw new Error('The noted nodes have no arrows, so this check would prove nothing about them');
  return ids;
}

async function arrowsInYjs(page: Page, ids: string[]): Promise<string[]> {
  return page.evaluate(
    (arrowIds) => {
      // @ts-expect-error window.ydoc is exposed by the application.
      const edges = window.ydoc?.getMap('edges');
      return edges ? arrowIds.filter((id) => edges.has(id)) : [];
    },
    ids,
  );
}

async function backendGraph(kbSlug: string) {
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, kbSlug, resolveHocuspocusServiceToken());
  expect(response.status, `Internal graph read for ${kbSlug}`).toBe(200);
  return response.json;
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

When('I press Backspace', async ({ page }) => {
  await page.keyboard.press('Backspace');
});

When('I press the {string} key on the canvas', async ({ page }, key: string) => {
  await page.keyboard.press(key);
});

Then('no confirmation dialog is open', async ({ page }) => {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

When('I click the Undo button', async ({ page }) => {
  const undo = page.getByTestId('undo-button');
  await expect(undo).toHaveAttribute('aria-disabled', 'false', POLL);
  await undo.click();
});

When('I note the node titled {string} and its arrows', async ({ page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const entity = await getYjsEntityByLabel(page, title);
  if (!entity?.concept_uuid) throw new Error(`No exact UUID found for "${title}"`);
  const nodes = notedNodes.get(page) ?? [];
  nodes.push({ title, conceptId: entity.concept_uuid, arrowIds: await arrowIdsOf(page, entity.concept_uuid) });
  notedNodes.set(page, nodes);
});

Then('the noted nodes and their arrows are gone', async ({ graphPage, page }) => {
  const arrowIds = notedArrowIds(page);
  for (const { conceptId } of noted(page)) {
    await expect.poll(() => getYjsEntity(page, conceptId), POLL).toBeNull();
    await expect(graphPage.getNodeById(conceptId)).toHaveCount(0);
  }
  await expect.poll(() => arrowsInYjs(page, arrowIds), POLL).toEqual([]);
  for (const id of arrowIds) await expect(page.getByTestId(`rf__edge-${id}`)).toHaveCount(0);
});

Then('the noted nodes and their arrows are back', async ({ graphPage, page }) => {
  const arrowIds = notedArrowIds(page);
  for (const { title, conceptId } of noted(page)) {
    await expect.poll(async () => (await getYjsEntity(page, conceptId))?.label, POLL).toBe(title);
    const rendered = graphPage.getNodeById(conceptId);
    await expect(rendered).toHaveCount(1, POLL);
    await expect(rendered.getByTestId('node-title')).toHaveText(title);
  }
  await expect.poll(async () => (await arrowsInYjs(page, arrowIds)).sort(), POLL).toEqual([...arrowIds].sort());
  for (const id of arrowIds) await expect(page.getByTestId(`rf__edge-${id}`)).toHaveCount(1, POLL);
});

Then('the backend graph holds none of the noted nodes', async ({ graphPage, page }) => {
  const conceptIds = noted(page).map((node) => node.conceptId);
  await expect.poll(async () => {
    const graph = await backendGraph(graphPage.kbSlug);
    return graph.concepts.filter((concept) => conceptIds.includes(String(concept.concept_uuid))).length;
  }, POLL).toBe(0);
});

Then('the backend graph holds the noted nodes and their arrows', async ({ graphPage, page }) => {
  const nodes = noted(page);
  const arrowIds = notedArrowIds(page);
  await expect.poll(async () => {
    const graph = await backendGraph(graphPage.kbSlug);
    const conceptIds = new Set(graph.concepts.map((concept) => String(concept.concept_uuid)));
    const stored = new Set(graph.arrows.map((arrow) => String(arrow.arrow_uuid)));
    return {
      concepts: nodes.filter((node) => !conceptIds.has(node.conceptId)).map((node) => node.title),
      arrows: arrowIds.filter((id) => !stored.has(id)),
    };
  }, POLL).toEqual({ concepts: [], arrows: [] });
});

Then('the backend wiki of the node titled {string} contains {string}', async ({ graphPage, page }, title: string, text: string) => {
  const node = noted(page).find((candidate) => candidate.title === title);
  if (!node) throw new Error(`"${title}" was not noted`);
  await expect.poll(async () => {
    const graph = await backendGraph(graphPage.kbSlug);
    const concept = graph.concepts.find((candidate) => String(candidate.concept_uuid) === node.conceptId);
    return String(concept?.wiki_content ?? '');
  }, POLL).toContain(text);
});

Then('the wiki editor should contain the text {string}', async ({ page }, text: string) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor).toContainText(text, POLL);
});

When('I reload the page', async ({ graphPage, page }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await graphPage.waitForGraphLoaded();
  await waitForYjsReady(page, { timeout: 15_000, minEntities: 1 });
});
