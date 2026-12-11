import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { IS_MAC } from '@/utils/platform';

const feature = await loadFeature('./wiki-external-link.feature');
let screen;
let sharedDocument;

function editorElement() {
  const element = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  if (!(element instanceof HTMLElement)) throw new Error('Wiki editor is unavailable');
  return element;
}

async function typeAndSelect(text) {
  const editor = screen.getByTestId('component-detail-panel').getByRole('textbox');
  await editor.click();
  await userEvent.keyboard(text);
  const selected = (() => {
    const root = editorElement();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = (node.textContent ?? '').indexOf(text);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      const selection = window.getSelection();
      if (!selection) return false;
      selection.removeAllRanges();
      selection.addRange(range);
      root.focus();
      document.dispatchEvent(new Event('selectionchange'));
      return !selection.isCollapsed && selection.toString() === text;
    }
    return false;
  })();
  expect(selected).toBe(true);
}

async function openWithModifier() {
  await userEvent.keyboard(IS_MAC ? '{Meta>}k{/Meta}' : '{Control>}k{/Control}');
  await expect.element(screen.getByTestId('wiki-link-autocomplete')).toBeVisible();
}

async function submitUrl(url) {
  const input = screen.getByTestId('wiki-link-url-input');
  await expect.element(input).toBeEnabled();
  await input.fill(url);
  const confirm = screen.getByTestId('wiki-link-url-confirm');
  await expect.element(confirm).toBeEnabled();
  await confirm.click();
}

async function createExternalLink(text, url) {
  await typeAndSelect(text);
  await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
  await screen.getByTestId('wiki-floating-toolbar-external-link').click();
  await submitUrl(url);
}

function exactLink(text) {
  return screen.getByTestId('component-detail-panel').getByRole('link', { name: text, exact: true });
}

function placeCaretInsideLink(text) {
  const links = [...editorElement().querySelectorAll('a, .wiki-link')]
    .filter((element) => element.textContent === text);
  expect(links).toHaveLength(1);
  const textNode = document.createTreeWalker(links[0], NodeFilter.SHOW_TEXT).nextNode();
  expect(textNode).toBeTruthy();
  const range = document.createRange();
  range.setStart(textNode, Math.min(1, textNode.textContent.length));
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorElement().focus();
  document.dispatchEvent(new Event('selectionchange'));
}

async function expectEditableExternalLink(text, url, editedUrl) {
  await expect.element(exactLink(text)).toHaveAttribute('href', url);
  placeCaretInsideLink(text);
  const input = screen.getByTestId('wiki-link-edit-url-input');
  await expect.element(input).toBeEnabled();
  await expect.element(input).toHaveValue(url);
  await input.fill(editedUrl);
  await input.click();
  await userEvent.keyboard('{Enter}');
  await expect.element(exactLink(text)).toHaveAttribute('href', editedUrl);
  placeCaretInsideLink(text);
  await expect.element(input).toBeEnabled();
  await expect.element(input).toHaveValue(editedUrl);
  await input.fill(url);
  await input.click();
  await userEvent.keyboard('{Enter}');
  await expect.element(exactLink(text)).toHaveAttribute('href', url);
  placeCaretInsideLink(text);
  await expect.element(input).toBeEnabled();
  await expect.element(input).toHaveValue(url);
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('an isolated editable wiki', async () => {
      screen = await render(<GraphWorkspace initialWiki="" onDocumentReady={(document) => { sharedDocument = document; }} />);
      await expect.element(screen.getByTestId('component-detail-panel').getByRole('textbox')).toBeEnabled();
    });
  });

  Scenario('Platform modifier K offers a Link to URL option that creates an external link', ({ When, And, Then }) => {
    When('I type and select "external-link-alpha"', () => typeAndSelect('external-link-alpha'));
    And('I open the link picker with the platform modifier K shortcut', openWithModifier);
    And('I choose Link to URL', () => screen.getByTestId('wiki-link-autocomplete-url').click());
    And('I submit URL "https://example.com/alpha"', () => submitUrl('https://example.com/alpha'));
    Then('an editable external link "external-link-alpha" points to "https://example.com/alpha"', () => (
      expectEditableExternalLink('external-link-alpha', 'https://example.com/alpha', 'https://example.com/alpha-edited')
    ));
  });

  Scenario('The toolbar external-link button opens the URL input directly', ({ When, And, Then }) => {
    When('I type and select "external-link-beta"', () => typeAndSelect('external-link-beta'));
    And('I open the external-link tool from the visible toolbar', async () => {
      await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
      await screen.getByTestId('wiki-floating-toolbar-external-link').click();
    });
    Then('the URL input is editable and its confirm action is enabled after a valid URL', async () => {
      const input = screen.getByTestId('wiki-link-url-input');
      await expect.element(input).toBeEnabled();
      await input.fill('https://example.com/beta');
      await expect.element(screen.getByTestId('wiki-link-url-confirm')).toBeEnabled();
    });
  });

  Scenario('The URL popover can switch to the concept picker', ({ When, And, Then }) => {
    When('I type and select "external-link-picker"', () => typeAndSelect('external-link-picker'));
    And('I open the external-link tool from the visible toolbar', async () => {
      await screen.getByTestId('wiki-floating-toolbar-external-link').click();
    });
    And('I switch to the concept picker', () => screen.getByTestId('wiki-link-autocomplete-to-concept').click());
    Then('the concept search field is editable', async () => {
      await expect.element(screen.getByTestId('wiki-link-autocomplete-input')).toBeEnabled();
    });
  });

  Scenario('A mailto URL is preserved as-is', ({ When, And, Then }) => {
    When('I type and select "external-link-mail"', () => typeAndSelect('external-link-mail'));
    And('I open the link picker with the platform modifier K shortcut', openWithModifier);
    And('I choose Link to URL', () => screen.getByTestId('wiki-link-autocomplete-url').click());
    And('I submit URL "mailto:hello@example.com"', () => submitUrl('mailto:hello@example.com'));
    Then('an editable external link "external-link-mail" points to "mailto:hello@example.com"', () => (
      expectEditableExternalLink('external-link-mail', 'mailto:hello@example.com', 'mailto:edited@example.com')
    ));
  });

  Scenario('Collaborative URL changes keep the appropriate browsing behavior', ({ Given, When, Then }) => {
    let sharedLink;
    Given('a mailto link in the shared wiki', async () => {
      await typeAndSelect('shared-link');
      await openWithModifier();
      await screen.getByTestId('wiki-link-autocomplete-url').click();
      await submitUrl('mailto:hello@example.com');
      await expect.element(exactLink('shared-link')).toHaveAttribute('href', 'mailto:hello@example.com');
      const links = sharedDocument.getXmlElement('wiki-root-entity-a').toArray()
        .flatMap((paragraph) => paragraph.toArray())
        .filter((node) => node.nodeName === 'link');
      expect(links).toHaveLength(1);
      [sharedLink] = links;
    });
    When('the shared link changes to a web address with same-window metadata', () => {
      sharedDocument.transact(() => {
        sharedLink.setAttribute('__url', 'https://example.com/shared');
        sharedLink.setAttribute('__target', '_self');
        sharedLink.setAttribute('__rel', 'author');
      });
    });
    Then('the web link opens safely in a new tab', async () => {
      await expect.element(exactLink('shared-link')).toHaveAttribute('href', 'https://example.com/shared');
      await expect.element(exactLink('shared-link')).toHaveAttribute('target', '_blank');
      await expect.element(exactLink('shared-link')).toHaveAttribute('rel', 'noopener noreferrer');
    });
    When('the shared link changes back to a mailto address', () => {
      sharedLink.setAttribute('__url', 'mailto:hello@example.com');
    });
    Then('the mailto link keeps its shared browsing metadata', async () => {
      await expect.element(exactLink('shared-link')).toHaveAttribute('href', 'mailto:hello@example.com');
      await expect.element(exactLink('shared-link')).toHaveAttribute('target', '_self');
      await expect.element(exactLink('shared-link')).toHaveAttribute('rel', 'author');
    });
    When('the shared browsing metadata is removed', () => {
      sharedDocument.transact(() => {
        sharedLink.removeAttribute('__target');
        sharedLink.removeAttribute('__rel');
      });
    });
    Then('the mailto link has no target or rel attributes', async () => {
      await expect.element(exactLink('shared-link')).not.toHaveAttribute('target');
      await expect.element(exactLink('shared-link')).not.toHaveAttribute('rel');
    });
  });

  Scenario('Clicking into an external link shows the edit popover with Open and Unlink', ({ Given, When, Then }) => {
    Given('an external link "external-link-edit" points to "https://example.com/edit"', () => (
      createExternalLink('external-link-edit', 'https://example.com/edit')
    ));
    When('I place a real caret inside external link "external-link-edit"', () => placeCaretInsideLink('external-link-edit'));
    Then('the link popover has an editable URL and enabled Open and Unlink actions', async () => {
      await expect.element(screen.getByTestId('wiki-link-edit-url-input')).toBeEnabled();
      await expect.element(screen.getByTestId('wiki-link-edit-open')).toBeEnabled();
      await expect.element(screen.getByTestId('wiki-link-edit-unlink')).toBeEnabled();
    });
  });

  Scenario('Unlink removes the external link but keeps the text', ({ Given, When, And, Then }) => {
    Given('an external link "external-link-unlink" points to "https://example.com/unlink"', () => (
      createExternalLink('external-link-unlink', 'https://example.com/unlink')
    ));
    When('I place a real caret inside external link "external-link-unlink"', () => placeCaretInsideLink('external-link-unlink'));
    And('I activate Unlink', () => screen.getByTestId('wiki-link-edit-unlink').click());
    Then('no anchor wraps exact text "external-link-unlink"', () => {
      expect([...editorElement().querySelectorAll('a')].filter((link) => link.textContent === 'external-link-unlink')).toHaveLength(0);
    });
    And('exact text "external-link-unlink" remains in the editor', () => {
      expect(editorElement().textContent).toContain('external-link-unlink');
    });
  });

  Scenario('A platform-modifier click on a web link opens it in a new tab', ({ Given, When, Then }) => {
    let openCalls;
    Given('an external link "external-link-follow" points to "https://example.com/follow"', async () => {
      await createExternalLink('external-link-follow', 'https://example.com/follow');
      await expect.element(exactLink('external-link-follow')).toHaveAttribute('href', 'https://example.com/follow');
    });
    When('I click external link "external-link-follow" while holding the platform modifier', async () => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      try {
        await exactLink('external-link-follow').click({ modifiers: [IS_MAC ? 'Meta' : 'Control'] });
        openCalls = [...open.mock.calls];
      } finally {
        open.mockRestore();
      }
    });
    Then('"https://example.com/follow" opens in a new tab', () => {
      expect(openCalls).toEqual([['https://example.com/follow', '_blank', 'noopener,noreferrer']]);
    });
  });

  Scenario('Clicking into a wiki link shows the internal link popover', ({ Given, When, Then }) => {
    Given('the wiki contains a UUID-bound link to "The Neon Collective"', async () => {
      await typeAndSelect('The Neon Collective');
      await screen.getByTestId('wiki-floating-toolbar-wiki-link').click();
      const option = screen.getByTestId('wiki-link-autocomplete-item');
      await expect.element(option).toHaveTextContent('The Neon Collective');
      await option.click();
      await expect.element(exactLink('The Neon Collective')).toHaveAttribute('data-wiki-target-id', 'entity-b');
    });
    When('I place a real caret inside the wiki link', () => placeCaretInsideLink('The Neon Collective'));
    Then('the internal link popover shows target "The Neon Collective" and enabled actions', async () => {
      await expect.element(screen.getByTestId('wiki-link-edit-target-chip')).toHaveTextContent('The Neon Collective');
      await expect.element(screen.getByTestId('wiki-link-edit-open')).toBeEnabled();
      await expect.element(screen.getByTestId('wiki-link-edit-change-target')).toBeEnabled();
      await expect.element(screen.getByTestId('wiki-link-edit-unlink')).toBeEnabled();
    });
  });
});
