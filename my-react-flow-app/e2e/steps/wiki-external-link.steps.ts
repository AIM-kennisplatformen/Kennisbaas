import { expect, Locator, Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';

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

/**
 * Place the caret inside the first element matching `selector` within the
 * wiki editor (collapsed selection), so the LinkEditPlugin popover appears.
 */
async function placeCaretInside(page: Page, selector: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  const placed = await editor.evaluate((element, sel) => {
    const editorElement = element as HTMLElement;
    const linkElement = editorElement.querySelector(sel as string);
    if (!linkElement) {
      return false;
    }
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
    editorElement.focus();
    document.dispatchEvent(new Event('selectionchange'));
    return true;
  }, selector);

  expect(placed, `Expected to place caret inside ${selector}`).toBe(true);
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

When('I place the caret inside the external link', async ({ page }) => {
  await placeCaretInside(page, 'a');
});

When('I place the caret inside the wiki link', async ({ page }) => {
  await placeCaretInside(page, '.wiki-link');
});

When('I place the caret inside the wiki link for concept {string}', async ({ page }, title: string) => {
  await placeCaretInside(page, `.wiki-link[data-wiki-target="${title}"]`);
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

Then('an external link with href {string} should appear in the editor', async ({ page }, href: string) => {
  await waitForWikiEditor(page);
  const link = page.getByTestId('detail-panel').locator(`a[href="${href}"]`).first();
  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the external link should wrap the text {string}', async ({ page }, text: string) => {
  const link = page.getByTestId('detail-panel').locator('a').filter({ hasText: text }).first();
  await expect(link).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

// Wiki links are also rendered as anchors (with the `.wiki-link` class and a
// `data-wiki-target` attribute). "External link" assertions must exclude those,
// otherwise a wiki link would be miscounted as an external link.
const EXTERNAL_LINK_SELECTOR = 'a:not(.wiki-link):not([data-wiki-target])';

Then('the editor should contain no external links', async ({ page }) => {
  const links = page
    .getByTestId('detail-panel')
    .locator(`[contenteditable="true"] ${EXTERNAL_LINK_SELECTOR}`);
  await expect(links).toHaveCount(0, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the text {string} should not be inside an external link', async ({ page }, text: string) => {
  const link = page
    .getByTestId('detail-panel')
    .locator(EXTERNAL_LINK_SELECTOR)
    .filter({ hasText: text });
  await expect(link).toHaveCount(0, { timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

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
