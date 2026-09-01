import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const DEFAULT_WIKI_TIMEOUT_MS = 15000;
const FORMAT_MODIFIER_KEY = process.platform === 'darwin' ? 'Meta' : 'Control';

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

function getLinkEditPopover(page: Page): Locator {
  return page.getByTestId('wiki-link-edit-popover');
}

function getExternalLinksByText(page: Page, text: string): Locator {
  const exactText = new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return getWikiEditor(page)
    .locator('a')
    .filter({ hasText: exactText });
}

async function placeCaretInside(page: Page, link: Locator, description: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await expect(link, `Expected ${description} to be visible`).toBeVisible({
    timeout: DEFAULT_WIKI_TIMEOUT_MS,
  });
  const placed = await link.evaluate((linkElement) => {
    const textNode = (() => {
      const walker = document.createTreeWalker(linkElement, NodeFilter.SHOW_TEXT);
      return walker.nextNode();
    })();
    const selection = window.getSelection();
    if (!selection || !textNode) {
      return false;
    }
    const range = document.createRange();
    const content = textNode.textContent ?? '';
    const offset = Math.min(1, content.length);
    range.setStart(textNode, offset);
    range.setEnd(textNode, offset);
    selection.removeAllRanges();
    selection.addRange(range);
    const editorElement = linkElement.closest('[contenteditable="true"]');
    if (!(editorElement instanceof HTMLElement)) {
      return false;
    }
    editorElement.focus();
    document.dispatchEvent(new Event('selectionchange'));
    return true;
  });

  expect(placed, `Expected to place the caret inside ${description}`).toBe(true);
  await expect(editor).toBeFocused();
}

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

When('I open the wiki link autocomplete with the keyboard shortcut Ctrl+K', async ({ page }) => {
  const editor = await waitForWikiEditor(page);
  await editor.focus();
  await page.keyboard.press(`${FORMAT_MODIFIER_KEY}+KeyK`);
});

When('I click the floating toolbar external-link button', async ({ page }) => {
  const toolbar = page.getByTestId('wiki-floating-toolbar');
  await expect(toolbar).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await page.getByTestId('wiki-floating-toolbar-external-link').click();
});

When('I choose Link to URL in the autocomplete', async ({ page }) => {
  const urlOption = page.getByTestId('wiki-link-autocomplete-url');
  await expect(urlOption).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await urlOption.click();
});

When('I choose Link to concept in the URL popover', async ({ page }) => {
  const conceptOption = page.getByTestId('wiki-link-autocomplete-to-concept');
  await expect(conceptOption).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await conceptOption.click();
});

When('I type the URL {string} and confirm', async ({ page }, url: string) => {
  const urlInput = getAutocomplete(page).getByTestId('wiki-link-url-input');
  await expect(urlInput).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await urlInput.fill(url);
  await urlInput.press('Enter');
});

When(
  'I place the caret inside the external link with href {string} and text {string}',
  async ({ page }, href: string, text: string) => {
    const link = getExternalLinksByText(page, text);
    await expect(link).toHaveCount(1, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await expect(link).toHaveAttribute('href', href, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await placeCaretInside(page, link, `external link "${text}" with href "${href}"`);
  },
);

When('I place the caret inside the wiki link for concept {string}', async ({ page }, title: string) => {
  const entity = await getYjsEntityByLabel(page, title);
  if (!entity?.concept_uuid) {
    throw new Error(`Could not resolve concept UUID for label "${title}"`);
  }
  const link = getWikiEditor(page)
    .locator(`.wiki-link[data-wiki-target-id="${String(entity.concept_uuid)}"]`)
    .first();
  await placeCaretInside(page, link, `wiki link for concept "${title}"`);
});

When('I click Unlink in the link edit popover', async ({ page }) => {
  const unlink = getLinkEditPopover(page).getByTestId('wiki-link-edit-unlink');
  await expect(unlink).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await unlink.click();
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then('the URL input should be visible', async ({ page }) => {
  await expect(getAutocomplete(page).getByTestId('wiki-link-url-input')).toBeVisible({
    timeout: DEFAULT_WIKI_TIMEOUT_MS,
  });
});

Then('the wiki link autocomplete search field should be visible', async ({ page }) => {
  await expect(getAutocomplete(page).getByTestId('wiki-link-autocomplete-input')).toBeVisible({
    timeout: DEFAULT_WIKI_TIMEOUT_MS,
  });
});

Then(
  'an external link with href {string} and text {string} should appear in the editor',
  async ({ page }, href: string, text: string) => {
    await waitForWikiEditor(page);
    const link = getExternalLinksByText(page, text);
    await expect(link).toHaveCount(1, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await expect(link).toHaveAttribute('href', href, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
  },
);

Then(
  'the text {string} should not be inside the external link with href {string}',
  async ({ page }, text: string, href: string) => {
    await waitForWikiEditor(page);
    await expect.poll(
      async () => getExternalLinksByText(page, text).evaluateAll(
        (links, expectedHref) => links.filter((link) => link.getAttribute('href') === expectedHref).length,
        href,
      ),
      { timeout: DEFAULT_WIKI_TIMEOUT_MS },
    ).toBe(0);
  },
);

Then('the link edit popover should be visible', async ({ page }) => {
  await expect(getLinkEditPopover(page)).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the link edit popover should show an editable URL field', async ({ page }) => {
  await expect(getLinkEditPopover(page).getByTestId('wiki-link-edit-url-input')).toBeVisible({
    timeout: DEFAULT_WIKI_TIMEOUT_MS,
  });
});

Then('the link edit popover should offer Open and Unlink actions', async ({ page }) => {
  const popover = getLinkEditPopover(page);
  await expect(popover.getByTestId('wiki-link-edit-open')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await expect(popover.getByTestId('wiki-link-edit-unlink')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the link edit popover should show the target chip {string}', async ({ page }, title: string) => {
  const chip = getLinkEditPopover(page).getByTestId('wiki-link-edit-target-chip');
  await expect(chip).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await expect(chip).toContainText(title, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});
