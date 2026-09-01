import { expect, Locator, Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const DEFAULT_WIKI_TIMEOUT_MS = 15000;

function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

async function waitForWikiEditor(page: Page, timeout = DEFAULT_WIKI_TIMEOUT_MS): Promise<Locator> {
  const editor = getWikiEditor(page);
  await expect(page.getByTestId('detail-panel')).toBeVisible({ timeout });
  await expect(editor).toBeVisible({ timeout });
  await expect(editor).toBeEditable({ timeout });
  return editor;
}

function getUnmentionedList(page: Page): Locator {
  return page.getByTestId('unmentioned-relations');
}

async function getConceptUuidByLabel(page: Page, label: string): Promise<string> {
  const entity = await getYjsEntityByLabel(page, label);
  if (!entity?.concept_uuid) {
    throw new Error(`Could not resolve concept UUID for label "${label}"`);
  }
  return String(entity.concept_uuid);
}

/**
 * Seed a brand-new concept and a CCN→new edge directly in the shared Y.js maps,
 * mirroring the app's createEntityAndEdge mutation. The new concept has an
 * unlabeled ('????') relation, exactly like a freshly created edge, so the
 * chip should render the target title only.
 */
async function seedRelationToNewConcept(
  page: Page,
  sourceTitle: string,
  newConceptTitle: string,
): Promise<void> {
  const sourceUuid = await getConceptUuidByLabel(page, sourceTitle);

  await page.evaluate(({ source, label }) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) {
      throw new Error('window.ydoc is not available');
    }

    const randomId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `id-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`);

    const conceptUuid = randomId();
    const arrowUuid = randomId();

    const entitiesMap = ydoc.getMap('entities');
    const edgesMap = ydoc.getMap('edges');
    const entityIds = ydoc.getArray('entityIds');

    ydoc.transact(() => {
      entitiesMap.set(conceptUuid, {
        concept_uuid: conceptUuid,
        type_name: 'nugget',
        label,
        description: '',
        position_x: 200,
        position_y: 200,
        has_wiki: false,
        is_unplaced: true,
      });
      entityIds.push([conceptUuid]);
      edgesMap.set(arrowUuid, {
        arrow_uuid: arrowUuid,
        type_name: 'generic_arrow',
        source_concept_uuid: source,
        target_concept_uuid: conceptUuid,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      });
    });
  }, { source: sourceUuid, label: newConceptTitle });
}

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

Given(
  'an unmentioned relation from {string} to a new concept {string} exists in the shared graph document',
  async ({ page }, sourceTitle: string, newConceptTitle: string) => {
    await waitForWikiEditor(page);
    await seedRelationToNewConcept(page, sourceTitle, newConceptTitle);
  },
);

When('I place the caret at the end of the wiki editor', async ({ page }) => {
  const editor = await waitForWikiEditor(page);
  await editor.evaluate((element) => {
    const editorElement = element as HTMLElement;
    editorElement.focus();
    const selection = window.getSelection();
    if (!selection) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(editorElement);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
});

When('I open the unmentioned relation {string}', async ({ page }, title: string) => {
  const item = getUnmentionedList(page)
    .getByTestId('unmentioned-relation-item')
    .filter({ hasText: title })
    .first();
  await expect(item).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  // The popup opens on hover (not click).
  await item.hover();
  await expect(page.getByTestId('unmentioned-relation-menu')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

When('I choose Insert in text in the unmentioned relation menu', async ({ page }) => {
  const insert = page.getByTestId('unmentioned-relation-insert');
  await expect(insert).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await insert.click();
});

When('I choose Go to the related concept in the unmentioned relation menu', async ({ page }) => {
  const goTo = page.getByTestId('unmentioned-relation-goto');
  await expect(goTo).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await goTo.click();
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then('the unmentioned relations list should be visible', async ({ page }) => {
  await expect(getUnmentionedList(page)).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the unmentioned relations list should contain {string}', async ({ page }, title: string) => {
  const item = getUnmentionedList(page)
    .getByTestId('unmentioned-relation-item')
    .filter({ hasText: title })
    .first();
  await expect(item).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the unmentioned relations list should not contain {string}', async ({ page }, title: string) => {
  await waitForWikiEditor(page);
  const item = page
    .getByTestId('detail-panel')
    .getByTestId('unmentioned-relation-item')
    .filter({ hasText: title });
  await expect(item).toHaveCount(0, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});
