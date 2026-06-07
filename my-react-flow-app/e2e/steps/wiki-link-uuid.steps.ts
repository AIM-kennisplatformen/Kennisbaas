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

/**
 * Resolve the concept_uuid for a given (current) title from Y.js.
 */
async function getConceptUuidByTitle(page: Page, title: string): Promise<string> {
  const entity = await getYjsEntityByLabel(page, title);

  if (!entity?.concept_uuid) {
    throw new Error(`Could not resolve concept UUID for title "${title}"`);
  }

  return String(entity.concept_uuid);
}

/**
 * Locate the wiki-link element(s) whose CURRENT rendered text matches
 * `displayText`. Intentionally does NOT call `.first()` so callers can assert a
 * unique match rather than silently picking one of several.
 */
function getWikiLinkByText(page: Page, displayText: string): Locator {
  return page
    .getByTestId('detail-panel')
    .locator('.wiki-link')
    .filter({ hasText: displayText });
}

/**
 * Locate the wiki-link element whose stored target UUID matches `conceptUuid`.
 */
function getWikiLinkByTargetId(page: Page, conceptUuid: string): Locator {
  return page
    .getByTestId('detail-panel')
    .locator(`.wiki-link[data-wiki-target-id="${conceptUuid}"]`)
    .first();
}

/**
 * Rename a concept directly in the shared Y.js entities map (the same map the
 * app reads from), mirroring the server-side rename mutation. Returns the UUID
 * of the renamed concept so subsequent steps can assert UUID-based resolution.
 */
async function renameConceptInYjs(page: Page, currentTitle: string, newTitle: string): Promise<string> {
  const conceptUuid = await page.evaluate(
    ({ currentTitle: current, newTitle: next }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const ydoc = window.ydoc;
      if (!ydoc) {
        throw new Error('window.ydoc is not available');
      }

      const entitiesMap = ydoc.getMap('entities');

      for (const [key, value] of entitiesMap.entries()) {
        const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;

        if (entity?.label === current || entity?.title === current) {
          ydoc.transact(() => {
            entitiesMap.set(key, {
              ...entity,
              label: next,
              updated_at: new Date().toISOString(),
            });
          });

          return String(entity.concept_uuid ?? key);
        }
      }

      return null;
    },
    { currentTitle, newTitle },
  );

  if (!conceptUuid) {
    throw new Error(`Could not rename concept "${currentTitle}" — not found in Y.js`);
  }

  return conceptUuid;
}

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

When('I rename the concept {string} to {string}', async ({ page }, currentTitle: string, newTitle: string) => {
  await waitForWikiEditor(page);
  await renameConceptInYjs(page, currentTitle, newTitle);
});

When('I open the wiki link for the concept titled {string}', async ({ page }, title: string) => {
  await waitForWikiEditor(page);
  const conceptUuid = await getConceptUuidByTitle(page, title);
  const link = getWikiLinkByTargetId(page, conceptUuid);

  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });

  // Wiki links navigate via the hover popup's "Open" affordance rather than a
  // direct click (LinkClickPlugin does not intercept wiki links in the editor).
  await link.hover();

  const openButton = page.locator('.wiki-link-hover-open').first();
  await expect(openButton).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await openButton.click();
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then(
  'the wiki link {string} should resolve to the concept titled {string}',
  async ({ page }, linkText: string, targetTitle: string) => {
    await waitForWikiEditor(page);
    const conceptUuid = await getConceptUuidByTitle(page, targetTitle);
    const link = getWikiLinkByText(page, linkText);

    // Ensure the display text resolves to exactly one wiki link before asserting
    // its target, so a duplicate render can't hide an unresolved link.
    await expect(link).toHaveCount(1, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await expect(link).toHaveAttribute('data-wiki-target-id', conceptUuid, {
      timeout: DEFAULT_WIKI_TIMEOUT_MS,
    });
  },
);

Then(
  'the wiki link for the concept titled {string} should resolve to the concept titled {string}',
  async ({ page }, sourceTitle: string, targetTitle: string) => {
    await waitForWikiEditor(page);
    const targetUuid = await getConceptUuidByTitle(page, targetTitle);
    const link = getWikiLinkByTargetId(page, targetUuid);

    await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  },
);

Then(
  'the wiki link for the concept titled {string} should display {string}',
  async ({ page }, title: string, expectedDisplayText: string) => {
    await waitForWikiEditor(page);
    const conceptUuid = await getConceptUuidByTitle(page, title);

    // A concept may be referenced by several links (some with custom display
    // text). Target the link that resolves to this UUID *and* renders the
    // expected (title-following) display text.
    const link = page
      .getByTestId('detail-panel')
      .locator(`.wiki-link[data-wiki-target-id="${conceptUuid}"]`)
      .filter({ hasText: expectedDisplayText })
      .first();

    await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await expect(link).toHaveText(expectedDisplayText, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
  },
);
