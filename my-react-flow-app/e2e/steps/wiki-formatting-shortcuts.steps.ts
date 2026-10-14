import { expect, Locator, Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';

const FORMAT_MODIFIER_KEY = process.platform === 'darwin' ? 'Meta' : 'Control';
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

async function setCaretPosition(page: Page, position: 'start' | 'end'): Promise<void> {
  const editor = await waitForWikiEditor(page);

  await editor.evaluate(
    (element, caretPosition) => {
      const editorElement = element as HTMLElement;
      editorElement.focus();

      const selection = window.getSelection();
      if (!selection) {
        return;
      }

      const range = document.createRange();
      range.selectNodeContents(editorElement);
      range.collapse(caretPosition === 'start');
      selection.removeAllRanges();
      selection.addRange(range);
    },
    position,
  );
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
        return true;
      }

      currentNode = walker.nextNode();
    }

    return false;
  }, targetText);

  if (!textWasSelected) {
    throw new Error(`Could not select text in wiki editor: ${targetText}`);
  }
}

async function selectTextRangeInWikiEditor(page: Page, startText: string, endText: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  const textWasSelected = await editor.evaluate((element, { start, end }) => {
    const editorElement = element as HTMLElement;
    const selection = window.getSelection();

    if (!selection) {
      return false;
    }

    const walker = document.createTreeWalker(editorElement, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();
    let startNode: Node | null = null;
    let endNode: Node | null = null;
    let startOffset = -1;
    let endOffset = -1;

    while (currentNode) {
      const content = currentNode.textContent ?? '';

      if (!startNode) {
        const candidateStartOffset = content.indexOf(start);

        if (candidateStartOffset !== -1) {
          startNode = currentNode;
          startOffset = candidateStartOffset;
        }
      }

      const candidateEndOffset = content.indexOf(end);

      if (candidateEndOffset !== -1) {
        endNode = currentNode;
        endOffset = candidateEndOffset + end.length;
      }

      if (startNode && endNode) {
        break;
      }

      currentNode = walker.nextNode();
    }

    if (!startNode || !endNode) {
      return false;
    }

    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    selection.removeAllRanges();
    selection.addRange(range);
    editorElement.focus();
    return true;
  }, { start: startText, end: endText });

  if (!textWasSelected) {
    throw new Error(`Could not select text range in wiki editor: ${startText} through ${endText}`);
  }
}

async function hasAncestorMatchingText(
  page: Page,
  tagName: string,
  targetText: string,
): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate(
    (element, { tag, text }) => {
      const rootElement = element as HTMLElement;
      const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
      let currentNode = walker.nextNode();

      while (currentNode) {
        if ((currentNode.textContent ?? '').includes(text)) {
          let currentElement = currentNode.parentElement;

          while (currentElement && currentElement !== rootElement) {
            if (currentElement.tagName.toLowerCase() === tag.toLowerCase()) {
              return true;
            }

            currentElement = currentElement.parentElement;
          }
        }

        currentNode = walker.nextNode();
      }

      return false;
    },
    {
      tag: tagName,
      text: targetText,
    },
  );
}

async function hasBoldText(page: Page, targetText: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, text) => {
    const rootElement = element as HTMLElement;
    const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();

    while (currentNode) {
      const content = currentNode.textContent ?? '';

      if (content.includes(text)) {
        let currentElement = currentNode.parentElement;

        while (currentElement && currentElement !== rootElement) {
          const fontWeight = window.getComputedStyle(currentElement).fontWeight;
          const numericFontWeight = Number.parseInt(fontWeight, 10);

          if (
            currentElement.tagName === 'STRONG'
            || currentElement.tagName === 'B'
            || fontWeight === 'bold'
            || (!Number.isNaN(numericFontWeight) && numericFontWeight >= 600)
          ) {
            return true;
          }

          currentElement = currentElement.parentElement;
        }
      }

      currentNode = walker.nextNode();
    }

    return false;
  }, targetText);
}

async function hasUnderlinedText(page: Page, targetText: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, text) => {
    const rootElement = element as HTMLElement;
    const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();

    while (currentNode) {
      const content = currentNode.textContent ?? '';

      if (content.includes(text)) {
        let currentElement = currentNode.parentElement;

        while (currentElement && currentElement !== rootElement) {
          const textDecoration = window.getComputedStyle(currentElement).textDecorationLine;

          if (textDecoration.split(' ').includes('underline')) {
            return true;
          }

          currentElement = currentElement.parentElement;
        }
      }

      currentNode = walker.nextNode();
    }

    return false;
  }, targetText);
}

async function hasHeadingText(page: Page, level: number, targetText: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, { headingLevel, text }) => {
    const rootElement = element as HTMLElement;
    const selector = `h${headingLevel}`;

    return Array.from(rootElement.querySelectorAll(selector)).some(
      (heading) => (heading.textContent ?? '').trim() === text,
    );
  }, { headingLevel: level, text: targetText });
}

async function hasVisibleText(page: Page, targetText: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, text) => {
    const rootElement = element as HTMLElement;
    const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
    let visibleText = '';
    let node = walker.nextNode();
    while (node) {
      let parent = node.parentElement;
      let visible = true;
      while (parent) {
        const style = getComputedStyle(parent);
        if (style.display === 'none' || style.visibility !== 'visible'
          || Number(style.opacity) === 0 || style.contentVisibility === 'hidden') {
          visible = false;
          break;
        }
        parent = parent.parentElement;
      }
      if (visible) {
        const content = node.textContent ?? '';
        for (let offset = 0; offset < content.length; offset += 1) {
          const range = document.createRange();
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          const rendered = Array.from(range.getClientRects()).some((rect) => {
            let left = Math.max(rect.left, 0);
            let top = Math.max(rect.top, 0);
            let right = Math.min(rect.right, innerWidth);
            let bottom = Math.min(rect.bottom, innerHeight);
            let ancestor = node!.parentElement;
            while (ancestor) {
              const style = getComputedStyle(ancestor);
              const clip = ancestor.getBoundingClientRect();
              if (style.overflowX !== 'visible') {
                left = Math.max(left, clip.left);
                right = Math.min(right, clip.right);
              }
              if (style.overflowY !== 'visible') {
                top = Math.max(top, clip.top);
                bottom = Math.min(bottom, clip.bottom);
              }
              ancestor = ancestor.parentElement;
            }
            return right > left && bottom > top;
          });
          visibleText += rendered ? content[offset] : '\u0000';
        }
      } else {
        visibleText += '\u0000';
      }
      node = walker.nextNode();
    }
    return visibleText.includes(text);
  }, targetText);
}

async function isSelectionInsideListItem(page: Page): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element) => {
    const rootElement = element as HTMLElement;
    const selection = rootElement.ownerDocument.getSelection();
    const anchorNode = selection?.anchorNode ?? null;

    if (!anchorNode || !rootElement.contains(anchorNode)) {
      return false;
    }

    const anchorElement = anchorNode.nodeType === Node.ELEMENT_NODE
      ? anchorNode as Element
      : anchorNode.parentElement;

    return Boolean(anchorElement?.closest('li'));
  });
}

async function hasEmptyListItem(page: Page, listTagName: 'ol' | 'ul'): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, tagName) => {
    const rootElement = element as HTMLElement;

    return Array.from(rootElement.querySelectorAll(`${tagName} > li`)).some(
      (listItem) => (listItem.textContent ?? '').trim() === '',
    );
  }, listTagName);
}

async function selectedTextContains(page: Page, expectedText: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, text) => {
    const rootElement = element as HTMLElement;
    const selection = rootElement.ownerDocument.getSelection();

    if (!selection || selection.rangeCount === 0) {
      return false;
    }

    const anchorNode = selection.anchorNode;
    const focusNode = selection.focusNode;

    if (!anchorNode || !focusNode || !rootElement.contains(anchorNode) || !rootElement.contains(focusNode)) {
      return false;
    }

    return selection.toString().includes(text);
  }, expectedText);
}

Given('the wiki editor is ready', async ({ page }) => {
  await waitForWikiEditor(page);
});

When('I append {string} to the wiki editor', async ({ page }, text: string) => {
  await setCaretPosition(page, 'end');
  await page.keyboard.insertText(text);
});

When('I select {string} in the wiki editor', async ({ page }, text: string) => {
  await selectTextInWikiEditor(page, text);
});

When('I select from {string} through {string} in the wiki editor', async ({ page }, startText: string, endText: string) => {
  await selectTextRangeInWikiEditor(page, startText, endText);
});

When('I press the platform modifier shortcut {string} in the wiki editor', async ({ page }, key: string) => {
  await page.keyboard.press(`${FORMAT_MODIFIER_KEY}+${key}`);
});

When('I press the platform modifier shift shortcut {string} in the wiki editor', async ({ page }, key: string) => {
  const isListToggle = key === '7' || key === '8';
  const wasInsideList = isListToggle ? await isSelectionInsideListItem(page) : null;
  await page.keyboard.press(`${FORMAT_MODIFIER_KEY}+Shift+${key}`);
  if (isListToggle) {
    await expect.poll(
      async () => isSelectionInsideListItem(page),
      { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [50, 100, 200] },
    ).toBe(!wasInsideList);
  }
});

When('I place the caret at the start of the wiki editor', async ({ page }) => {
  await setCaretPosition(page, 'start');
});

When('I place the caret on a new line at the end of the wiki editor', async ({ page }) => {
  const editor = await waitForWikiEditor(page);

  await setCaretPosition(page, 'end');
  await editor.focus();
  await page.keyboard.press('Enter');
});

When('I type {string} in the wiki editor', async ({ page }, text: string) => {
  const editor = await waitForWikiEditor(page);
  await editor.focus();
  await page.keyboard.type(text, { delay: 20 });
});

When('I press Enter in the wiki editor', async ({ page }) => {
  const editor = await waitForWikiEditor(page);
  await editor.focus();
  await page.keyboard.press('Enter');
});

When('I collapse the wiki editor selection', async ({ page }) => {
  const editor = await waitForWikiEditor(page);

  await editor.evaluate((element) => {
    const editorElement = element as HTMLElement;
    const selection = editorElement.ownerDocument.getSelection();

    if (!selection || selection.rangeCount === 0) {
      return;
    }

    selection.collapseToEnd();
    editorElement.focus();
  });
});

When('I click the wiki toolbar button {string}', async ({ page }, label: string) => {
  const toolbar = page.getByTestId('wiki-floating-toolbar');
  await expect(toolbar).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await toolbar.getByRole('button', { name: label }).click();
});

When('I choose heading {string} from the wiki toolbar', async ({ page }, label: string) => {
  const toolbar = page.getByTestId('wiki-floating-toolbar');
  await expect(toolbar).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
  await toolbar.getByTestId('wiki-heading-dropdown').selectOption({ label });
});

Then('the wiki floating toolbar should be visible', async ({ page }) => {
  await expect(page.getByTestId('wiki-floating-toolbar')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the wiki floating toolbar should be hidden', async ({ page }) => {
  await expect(page.getByTestId('wiki-floating-toolbar')).toBeHidden({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
});

Then('the wiki editor should contain bold text {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasBoldText(page, text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor should contain a level {int} heading {string}', async ({ page }, level: number, text: string) => {
  await expect.poll(
    async () => hasHeadingText(page, level, text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor should not show visible markdown heading marker {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasVisibleText(page, text),
    { timeout: 3000, intervals: [200, 400, 800] },
  ).toBe(false);
});

Then('the wiki editor should contain a bullet list item {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'li', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);

  await expect.poll(
    async () => hasAncestorMatchingText(page, 'ul', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor should contain a numbered list item {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'li', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);

  await expect.poll(
    async () => hasAncestorMatchingText(page, 'ol', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor should contain a blockquote {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'blockquote', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor should contain a code block {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'code', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor should not contain a code block {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'code', text),
    { timeout: 3000, intervals: [200, 400, 800] },
  ).toBe(false);
});

Then('the wiki editor should not contain a blockquote {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'blockquote', text),
    { timeout: 3000, intervals: [200, 400, 800] },
  ).toBe(false);
});

Then('the wiki editor should not contain a numbered list item {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'ol', text),
    { timeout: 3000, intervals: [200, 400, 800] },
  ).toBe(false);
});

Then('the wiki editor should not contain a bullet list item {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'ul', text),
    { timeout: 3000, intervals: [200, 400, 800] },
  ).toBe(false);
});

Then('the wiki editor should contain plain paragraph text {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasAncestorMatchingText(page, 'p', text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki editor selection should contain {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => selectedTextContains(page, text),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(true);
});

Then('the wiki cursor should not be inside a list item', async ({ page }) => {
  await expect.poll(
    async () => isSelectionInsideListItem(page),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(false);
});

Then('the wiki editor should not contain an empty bullet list item', async ({ page }) => {
  await expect.poll(
    async () => hasEmptyListItem(page, 'ul'),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(false);
});

Then('the wiki editor should not contain an empty numbered list item', async ({ page }) => {
  await expect.poll(
    async () => hasEmptyListItem(page, 'ol'),
    { timeout: DEFAULT_WIKI_TIMEOUT_MS, intervals: [200, 400, 800, 1200] },
  ).toBe(false);
});

Then('the wiki editor should not contain underlined text {string}', async ({ page }, text: string) => {
  await expect.poll(
    async () => hasUnderlinedText(page, text),
    { timeout: 3000, intervals: [200, 400, 800] },
  ).toBe(false);
});
