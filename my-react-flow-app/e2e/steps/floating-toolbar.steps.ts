import { randomUUID } from 'crypto';
import { expect, Locator, Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { waitForYjsConnection, waitForYjsEntityByLabel } from '../support/yjs-helpers';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const DEFAULT_TIMEOUT_MS = 15000;


// ─────────────────────────────────────────────────
// Locators
// ─────────────────────────────────────────────────

function getDetailPanel(page: Page): Locator {
  return page.getByTestId('detail-panel');
}

function getWikiEditor(page: Page): Locator {
  return getDetailPanel(page).locator('[contenteditable="true"]').first();
}

function getToolbar(page: Page): Locator {
  return page.getByTestId('floating-toolbar');
}

function getToolbarButton(page: Page, name: string): Locator {
  return page.getByTestId(`toolbar-${name}`);
}

async function waitForWikiEditor(page: Page, timeout = DEFAULT_TIMEOUT_MS): Promise<Locator> {
  const detailPanel = getDetailPanel(page);
  const editor = getWikiEditor(page);
  await expect(detailPanel).toBeVisible({ timeout });
  await expect(editor).toBeVisible({ timeout });
  await expect(editor).toBeEditable({ timeout });
  return editor;
}

// ─────────────────────────────────────────────────
// Editor interaction helpers
// ─────────────────────────────────────────────────

async function typeText(page: Page, text: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await editor.focus();
  // Move caret to end before typing so successive scenarios append cleanly.
  await editor.evaluate((element) => {
    const el = element as HTMLElement;
    el.focus();
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.insertText(text);
}

async function selectText(page: Page, targetText: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  const ok = await editor.evaluate((element, text) => {
    const editorElement = element as HTMLElement;
    const selection = window.getSelection();
    if (!selection) return false;

    const walker = document.createTreeWalker(editorElement, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const content = node.textContent ?? '';
      const start = content.indexOf(text);
      if (start !== -1) {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + text.length);
        selection.removeAllRanges();
        selection.addRange(range);
        editorElement.focus();
        // Scroll the selection into view so the floating toolbar (positioned
        // relative to the selection rect) is within the viewport.
        const anchor = node.parentElement;
        if (anchor && typeof anchor.scrollIntoView === 'function') {
          anchor.scrollIntoView({ block: 'center' });
        }
        // Notify listeners that the selection changed (Lexical listens to this).
        document.dispatchEvent(new Event('selectionchange'));
        return true;
      }
      node = walker.nextNode();
    }
    return false;
  }, targetText);

  if (!ok) {
    throw new Error(`Could not select text in wiki editor: ${targetText}`);
  }
  // Give the floating toolbar a tick to react to the selection change.
  await page.waitForTimeout(150);
}

async function clearEditor(page: Page): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await editor.focus();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.press('Backspace');
  await expect
    .poll(async () => (await editor.textContent())?.trim().length ?? 0, { timeout: 5000 })
    .toBe(0);
}

async function collapseSelection(page: Page): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await editor.evaluate((element) => {
    const el = element as HTMLElement;
    el.focus();
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await page.waitForTimeout(150);
}

/**
 * Walk up from the first text node containing `text` and test each ancestor
 * (up to the editor root) against `kind` (bold/italic/code/heading/list/quote).
 * Runs entirely in the browser to avoid element-handle plumbing.
 */
async function hasAncestor(page: Page, text: string, kind: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);
  return editor.evaluate(
    (element, { searchText, ancestorKind }) => {
      const root = element as HTMLElement;
      const matches = (el: HTMLElement): boolean => {
        const tag = el.tagName;
        const style = window.getComputedStyle(el);
        switch (ancestorKind) {
          case 'bold':
            return tag === 'STRONG' || tag === 'B' || Number.parseInt(style.fontWeight, 10) >= 600;
          case 'italic':
            return tag === 'EM' || tag === 'I' || style.fontStyle === 'italic';
          case 'code':
            return tag === 'CODE' || /mono/i.test(style.fontFamily);
          case 'underline':
            return tag === 'U' || style.textDecorationLine.includes('underline');
          case 'highlight':
            return tag === 'MARK';
          case 'h1':
          case 'h2':
          case 'h3':
            return tag === ancestorKind.toUpperCase();
          case 'p':
            return tag === 'P';
          case 'bullet':
            return tag === 'UL';
          case 'numbered':
            return tag === 'OL';
          case 'quote':
            return tag === 'BLOCKQUOTE';
          default:
            return false;
        }
      };

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        if ((node.textContent ?? '').includes(searchText)) {
          let current = node.parentElement;
          while (current && current !== root) {
            if (matches(current)) return true;
            current = current.parentElement;
          }
        }
        node = walker.nextNode();
      }
      return false;
    },
    { searchText: text, ancestorKind: kind },
  );
}

const SHORTCUTS: Record<string, string> = {
  italic: `${MOD}+i`,
  code: `${MOD}+e`,
  'bullet-list': `${MOD}+Shift+Digit8`,
  'numbered-list': `${MOD}+Shift+Digit7`,
  quote: `${MOD}+Shift+Digit9`,
  highlight: `${MOD}+Shift+h`,
  underline: `${MOD}+u`,
};

// ─────────────────────────────────────────────────
// Given
// ─────────────────────────────────────────────────

Given('I have opened an empty wiki editor for node {string}', async ({ graphPage, page }, nodeTitle: string) => {
  // A fresh, isolated team per scenario gives true isolation: no wiki content
  // or active formatting can leak between scenarios via a shared Y.js doc.
  // Reliable now that docker-compose.override.yml points the browser at the
  // local stack and the backend upsert runs in a single transaction.
  const team = `rt-toolbar-${randomUUID()}`;
  await page.goto(`/team/${encodeURIComponent(team)}`);
  await graphPage.authenticateIfNeeded('E2E User', team);
  await graphPage.waitForGraphLoaded();
  await waitForYjsConnection(page, DEFAULT_TIMEOUT_MS);
  await waitForYjsEntityByLabel(page, nodeTitle, DEFAULT_TIMEOUT_MS);
  await graphPage.clickNodeByTitle(nodeTitle);
  await graphPage.waitForDetailPanel();
  await waitForWikiEditor(page, DEFAULT_TIMEOUT_MS);
  // Start every scenario from an empty document.
  await clearEditor(page);
});

// ─────────────────────────────────────────────────
// When
// ─────────────────────────────────────────────────

When('I type {string} in the wiki editor', async ({ page }, text: string) => {
  await typeText(page, text);
});

When('I select {string} in the wiki editor', async ({ page }, text: string) => {
  await selectText(page, text);
});

When('I collapse the selection in the wiki editor', async ({ page }) => {
  await collapseSelection(page);
});

When('I press {string} in the wiki editor', async ({ page }, key: string) => {
  await getWikiEditor(page).focus();
  await page.keyboard.press(key);
  await page.waitForTimeout(150);
});

When('I click the {string} toolbar button', async ({ page }, name: string) => {
  const button = getToolbarButton(page, name);
  await expect(button).toBeVisible({ timeout: 5000 });
  await button.click();
  await page.waitForTimeout(150);
});

When('I choose {string} from the heading dropdown', async ({ page }, level: string) => {
  const trigger = getToolbarButton(page, 'heading');
  await expect(trigger).toBeVisible({ timeout: 5000 });
  await trigger.click();
  const option = page.getByTestId(`toolbar-heading-option-${level}`);
  await expect(option).toBeVisible({ timeout: 5000 });
  await option.click();
  await page.waitForTimeout(150);
});

When('I press the {string} formatting shortcut in the wiki editor', async ({ page }, name: string) => {
  const combo = SHORTCUTS[name];
  if (!combo) throw new Error(`Unknown formatting shortcut: ${name}`);
  // NB: do NOT call editor.focus() here — the preceding "I select ..." step
  // already focused the editor with the range active, and re-focusing via
  // Playwright collapses the selection so the shortcut would apply to nothing.
  await page.keyboard.press(combo);
  await page.waitForTimeout(150);
});

// ─────────────────────────────────────────────────
// Then
// ─────────────────────────────────────────────────

Then('the floating toolbar should be visible', async ({ page }) => {
  await expect(getToolbar(page)).toBeVisible({ timeout: 5000 });
});

Then('the floating toolbar should not be visible', async ({ page }) => {
  await expect(getToolbar(page)).toHaveCount(0, { timeout: 5000 });
});

Then('the {string} toolbar button should be active', async ({ page }, name: string) => {
  const button = getToolbarButton(page, name);
  await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 });
});

Then('{string} should be bold in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'bold'), { timeout: 5000 }).toBe(true);
});

Then('{string} should be italic in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'italic'), { timeout: 5000 }).toBe(true);
});

Then('{string} should be inline code in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'code'), { timeout: 5000 }).toBe(true);
});

Then('{string} should be highlighted in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'highlight'), { timeout: 5000 }).toBe(true);
});

Then('{string} should not be underlined in the wiki editor', async ({ page }, text: string) => {
  // Give any (incorrect) underline a chance to appear, then assert it did not.
  await page.waitForTimeout(300);
  expect(await hasAncestor(page, text, 'underline')).toBe(false);
});

Then('{string} should be inside an {string} in the wiki editor', async ({ page }, text: string, tag: string) => {
  await expect.poll(async () => hasAncestor(page, text, tag), { timeout: 5000 }).toBe(true);
});

Then('{string} should be inside a {string} in the wiki editor', async ({ page }, text: string, tag: string) => {
  await expect.poll(async () => hasAncestor(page, text, tag), { timeout: 5000 }).toBe(true);
});

Then('{string} should be inside a bulleted list in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'bullet'), { timeout: 5000 }).toBe(true);
});

Then('{string} should be inside a numbered list in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'numbered'), { timeout: 5000 }).toBe(true);
});

Then('{string} should be inside a blockquote in the wiki editor', async ({ page }, text: string) => {
  await expect.poll(async () => hasAncestor(page, text, 'quote'), { timeout: 5000 }).toBe(true);
});
