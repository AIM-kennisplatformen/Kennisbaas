import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import type { GraphStepState } from '../fixtures/test';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const DEFAULT_WIKI_TIMEOUT_MS = 15000;
const FORMAT_MODIFIER_KEY = process.platform === 'darwin' ? 'Meta' : 'Control';

// Scenario-scoped scratch state for "note the counts" → "a new concept exists".
// Stored on the per-test graphPage fixture so it can never leak across
// scenarios on a reused worker after a mid-scenario failure.
function getGraphStepState(graphPage: unknown): GraphStepState {
  return (graphPage as { graphStepState: GraphStepState }).graphStepState;
}
function requireNotedCount(count: number | undefined, description: string): number {
  if (count === undefined) {
    throw new Error(`The ${description} baseline was not recorded for this scenario`);
  }

  return count;
}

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

function getAutocomplete(page: Page): Locator {
  return page.getByTestId('wiki-link-autocomplete');
}

function getAutocompleteInput(page: Page): Locator {
  return page.getByTestId('wiki-link-autocomplete-input');
}

/**
 * Place the caret at the end of the editor content.
 */
async function focusEditorAtEnd(page: Page): Promise<void> {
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
  });
}

async function selectTextInWikiEditor(page: Page, targetText: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  const textWasSelected = await editor.evaluate((element, text) => {
    const editorElement = element as HTMLElement;
    const selection = window.getSelection();
    if (!selection) {
      return false;
    }

    const walker = document.createTreeWalker(editorElement, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();

    while (currentNode) {
      const content = currentNode.textContent ?? '';
      const startOffset = content.indexOf(text);
      if (startOffset !== -1) {
        const range = document.createRange();
        range.setStart(currentNode, startOffset);
        range.setEnd(currentNode, startOffset + text.length);
        selection.removeAllRanges();
        selection.addRange(range);
        editorElement.focus();
        document.dispatchEvent(new Event('selectionchange'));
        return true;
      }
      currentNode = walker.nextNode();
    }

    return false;
  }, targetText);

  expect(textWasSelected, `Expected to find "${targetText}" in the wiki editor`).toBe(true);
}

async function getAllYjsEntities(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) return [];
    const entitiesMap = ydoc.getMap('entities');
    const result: Record<string, unknown>[] = [];
    entitiesMap.forEach((value: unknown, key: string) => {
      const plain = typeof (value as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (value as { toJSON: () => Record<string, unknown> }).toJSON()
        : value;
      result.push({ ...(plain as Record<string, unknown>), concept_uuid: key });
    });
    return result;
  });
}

async function getAllYjsEdges(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const ydoc = window.ydoc;
    if (!ydoc) return [];
    const edgesMap = ydoc.getMap('edges');
    const result: Record<string, unknown>[] = [];
    edgesMap.forEach((value: unknown, key: string) => {
      const plain = typeof (value as { toJSON?: () => unknown })?.toJSON === 'function'
        ? (value as { toJSON: () => Record<string, unknown> }).toJSON()
        : value;
      result.push({ ...(plain as Record<string, unknown>), arrow_uuid: key });
    });
    return result;
  });
}

async function getConceptUuidByLabel(page: Page, label: string): Promise<string> {
  const entity = await getYjsEntityByLabel(page, label);
  if (!entity?.concept_uuid) {
    throw new Error(`Could not resolve concept UUID for label "${label}"`);
  }
  return String(entity.concept_uuid);
}

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

When('I trigger the wiki link autocomplete by typing {string}', async ({ page }, query: string) => {
  await focusEditorAtEnd(page);

  // The `[[` trigger opens the autocomplete; the search query is then typed into
  // the autocomplete input (which receives focus once the menu mounts).
  await page.keyboard.type('[[');
  const autocomplete = getAutocomplete(page);
  await expect(autocomplete).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });

  if (query.length > 0) {
    const inputBox = getAutocompleteInput(page);
    await inputBox.focus();
    await inputBox.fill(query);
  }
});

When('I select the text {string} in the wiki link editor', async ({ page }, targetText: string) => {
  await selectTextInWikiEditor(page, targetText);
});

When('I open the wiki link autocomplete with the keyboard shortcut', async ({ page }) => {
  const editor = await waitForWikiEditor(page);
  // Preserve an existing (non-collapsed) selection so the shortcut can seed the
  // search with it; only place the caret at the end when nothing is selected.
  const hasSelection = await editor.evaluate((element) => {
    const selection = window.getSelection();
    return Boolean(
      selection
        && !selection.isCollapsed
        && selection.anchorNode
        && (element as HTMLElement).contains(
          selection.anchorNode.nodeType === Node.ELEMENT_NODE
            ? selection.anchorNode
            : selection.anchorNode.parentNode,
        ),
    );
  });

  if (!hasSelection) {
    await focusEditorAtEnd(page);
  } else {
    await editor.focus();
  }

  await page.keyboard.press(`${FORMAT_MODIFIER_KEY}+Shift+KeyK`);
});

When('I click the floating toolbar wiki-link button', async ({ page }) => {
  const toolbar = page.getByTestId('wiki-floating-toolbar');
  await expect(toolbar).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await page.getByTestId('wiki-floating-toolbar-wiki-link').click();
});

When('I click the autocomplete concept {string}', async ({ page }, title: string) => {
  const item = getAutocomplete(page)
    .getByTestId('wiki-link-autocomplete-item')
    .filter({ hasText: title })
    .first();
  await expect(item).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await item.click();
});

When('I choose Create new in the autocomplete', async ({ page }) => {
  const createButton = page.getByTestId('wiki-link-autocomplete-create');
  await expect(createButton).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await createButton.click();
});

When('I dismiss the type selector with Escape', async ({ page }) => {
  const tsm = page.getByTestId('type-selector-menu');
  await expect(tsm).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await page.keyboard.press('Escape');
  await expect(tsm).toBeHidden({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

When('I dismiss the wiki link autocomplete with Escape', async ({ page }) => {
  await getAutocompleteInput(page).press('Escape');
});

When('I note the current entity and edge counts', async ({ page, graphPage }) => {
  const [entities, edges] = await Promise.all([
    getAllYjsEntities(page),
    getAllYjsEdges(page),
  ]);
  const state = getGraphStepState(graphPage);
  state.notedEntityCount = entities.length;
  state.notedEdgeCount = edges.length;
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then('the wiki link autocomplete should be visible', async ({ page }) => {
  await expect(getAutocomplete(page)).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the wiki link autocomplete should not be visible', async ({ page }) => {
  await expect(getAutocomplete(page)).toBeHidden({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the autocomplete should list the concept {string}', async ({ page }, title: string) => {
  const item = getAutocomplete(page)
    .getByTestId('wiki-link-autocomplete-item')
    .filter({ hasText: title })
    .first();
  await expect(item).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the autocomplete should not list the concept {string}', async ({ page }, title: string) => {
  // Fail closed: the autocomplete must actually be open before asserting an
  // item is absent, otherwise count(0) is trivially satisfied by a closed menu.
  await expect(getAutocomplete(page)).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  const item = getAutocomplete(page)
    .getByTestId('wiki-link-autocomplete-item')
    .filter({ hasText: title });
  await expect(item).toHaveCount(0);
});

Then('a wiki link for the concept titled {string} should appear in the editor', async ({ page }, title: string) => {
  await waitForWikiEditor(page);
  const link = page
    .getByTestId('detail-panel')
    .locator('.wiki-link')
    .filter({ hasText: title })
    .first();
  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

// NOTE: the step "the wiki link for the concept titled <X> should resolve to
// the concept titled <Y>" is already defined in wiki-link-uuid.steps.ts and is
// reused here (playwright-bdd shares step definitions across the suite).

Then('a new concept titled {string} should exist in the graph', async ({ page, graphPage }, title: string) => {
  await expect
    .poll(async () => {
      const entities = await getAllYjsEntities(page);
      return entities.some((entity) => entity.label === title);
    }, { timeout: DEFAULT_WIKI_TIMEOUT_MS })
    .toBe(true);

  await expect(graphPage.getNodeByLabel(title)).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the entity count should have increased by {int}', async ({ page, graphPage }, delta: number) => {
  const baseline = requireNotedCount(
    getGraphStepState(graphPage).notedEntityCount,
    'entity count',
  );
  const entities = await getAllYjsEntities(page);
  expect(entities.length).toBe(baseline + delta);
});

Then('the edge count should have increased by {int}', async ({ page, graphPage }, delta: number) => {
  const baseline = requireNotedCount(
    getGraphStepState(graphPage).notedEdgeCount,
    'edge count',
  );
  const edges = await getAllYjsEdges(page);
  expect(edges.length).toBe(baseline + delta);
});

Then(
  'a relation from {string} to {string} should exist in the graph',
  async ({ page }, sourceTitle: string, targetTitle: string) => {
    const sourceUuid = await getConceptUuidByLabel(page, sourceTitle);
    const targetUuid = await getConceptUuidByLabel(page, targetTitle);

    await expect
      .poll(async () => {
        const edges = await getAllYjsEdges(page);
        return edges.some(
          (edge) =>
            String(edge.source_concept_uuid) === sourceUuid
            && String(edge.target_concept_uuid) === targetUuid,
        );
      }, { timeout: DEFAULT_WIKI_TIMEOUT_MS })
      .toBe(true);
  },
);

Then('the wiki editor text should contain {string}', async ({ page }, expectedText: string) => {
  const editor = await waitForWikiEditor(page);
  await expect(editor).toContainText(expectedText, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the autocomplete search field should contain {string}', async ({ page }, expectedValue: string) => {
  await expect(getAutocompleteInput(page)).toHaveValue(expectedValue, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the Create new option should be disabled', async ({ page }) => {
  const createButton = page.getByTestId('wiki-link-autocomplete-create');
  await expect(createButton).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await expect(createButton).toBeDisabled();
});

Then('the node titled {string} should be marked as unplaced', async ({ graphPage }, title: string) => {
  const dragHandle = graphPage
    .getNodeByLabel(title)
    .first()
    .locator('[data-testid="node-drag-handle"]');
  await expect(dragHandle).toHaveAttribute('data-unplaced', 'true', { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});
