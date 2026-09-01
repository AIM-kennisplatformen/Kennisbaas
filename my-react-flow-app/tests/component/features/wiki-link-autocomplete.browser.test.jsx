import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { IS_MAC } from '@/utils/platform';

const feature = await loadFeature('./wiki-link-autocomplete.feature');
let screen;

function editorElement() {
  const element = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  if (!(element instanceof HTMLElement)) throw new Error('Wiki editor is unavailable');
  return element;
}

function selectExact(text) {
  const walker = document.createTreeWalker(editorElement(), NodeFilter.SHOW_TEXT);
  let match = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent === text) { match = node; break; }
  }
  expect(match).toBeTruthy();
  const range = document.createRange();
  range.selectNodeContents(match);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorElement().focus();
  document.dispatchEvent(new Event('selectionchange'));
  expect(selection.toString()).toBe(text);
}

async function typeQuery(query) {
  const editor = screen.getByTestId('component-detail-panel').getByRole('textbox');
  await editor.click();
  await userEvent.keyboard('[BracketLeft][BracketLeft]');
  const input = screen.getByTestId('wiki-link-autocomplete-input');
  await expect.element(input).toBeEnabled();
  await input.fill(query);
  await expect.element(input).toHaveValue(query);
}

async function openShortcut() {
  const editor = screen.getByTestId('component-detail-panel').getByRole('textbox');
  const selection = window.getSelection();
  const hasEditorSelection = Boolean(
    selection && !selection.isCollapsed && selection.anchorNode && editorElement().contains(selection.anchorNode),
  );
  if (!hasEditorSelection) await editor.click();
  await userEvent.keyboard(IS_MAC
    ? '{Meta>}{Shift>}k{/Shift}{/Meta}'
    : '{Control>}{Shift>}k{/Shift}{/Control}');
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('an isolated editable wiki containing rendered text "Guitar"', async () => {
      screen = await render(<GraphWorkspace initialWiki="Guitar" />);
      await expect.element(screen.getByText('Guitar', { exact: true })).toBeVisible();
    });
  });

  Scenario('Typing [[ opens the autocomplete and filters concepts', ({ When, Then }) => {
    When('I type the wiki trigger query "the neon"', () => typeQuery('the neon'));
    Then('the autocomplete lists "The Neon Collective" and excludes "Luna Rivers"', async () => {
      const options = screen.getByTestId('wiki-link-autocomplete-item');
      await expect.element(options).toHaveTextContent('The Neon Collective');
      await expect.element(options).not.toHaveTextContent('Luna Rivers');
    });
  });

  Scenario('Selecting a concept inserts a wiki link resolving by UUID', ({ When, And, Then }) => {
    When('I type the wiki trigger query "the neon"', () => typeQuery('the neon'));
    And('I select autocomplete concept "The Neon Collective"', () => screen.getByTestId('wiki-link-autocomplete-item').click());
    Then('a wiki link resolves to UUID "entity-b"', async () => {
      const link = screen.getByRole('link', { name: 'The Neon Collective', exact: true });
      await expect.element(link).toHaveAttribute('data-wiki-target-id', 'entity-b');
    });
  });

  Scenario('The keyboard shortcut opens the autocomplete', ({ When, Then }) => {
    When('I press the platform modifier shift K shortcut in the editor', openShortcut);
    Then('the concept autocomplete search field is visible and enabled', async () => {
      await expect.element(screen.getByTestId('wiki-link-autocomplete-input')).toBeEnabled();
    });
  });

  Scenario('The toolbar wiki-link button opens the autocomplete', ({ When, And, Then }) => {
    When('I select rendered text "Guitar"', () => selectExact('Guitar'));
    And('I activate the visible Wiki Link toolbar action', async () => {
      selectExact('Guitar');
      await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
      const action = document.querySelector('[data-testid="wiki-floating-toolbar-wiki-link"]');
      expect(action).toBeInstanceOf(HTMLButtonElement);
      action.focus();
      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByTestId('wiki-link-autocomplete-input')).toBeEnabled();
    });
    Then('the concept autocomplete search field is visible and enabled', async () => {
      await expect.element(screen.getByTestId('wiki-link-autocomplete-input')).toBeEnabled();
    });
  });

  Scenario('Create new creates a node and a relation and inserts a link', ({ When, And, Then }) => {
    When('I type the wiki trigger query "Brand New Concept"', () => typeQuery('Brand New Concept'));
    And('I activate Create new', () => screen.getByTestId('wiki-link-autocomplete-create').click());
    Then('exact created UUID "entity-created-1" exists as a node, edge target, and wiki link', async () => {
      await expect.element(screen.getByTestId('rf__node-entity-created-1')).toBeVisible();
      await expect.element(screen.getByTestId('rf__edge-edge-created-1')).toBeInTheDocument();
      const link = screen.getByRole('link', { name: 'Brand New Concept', exact: true });
      await expect.element(link).toHaveAttribute('data-wiki-target-id', 'entity-created-1');
    });
  });

  Scenario('Escape dismisses the autocomplete and keeps the typed text', ({ When, And, Then }) => {
    When('I type the wiki trigger query "the neon"', () => typeQuery('the neon'));
    And('I press Escape in the autocomplete', () => userEvent.keyboard('{Escape}'));
    Then('the autocomplete is absent and exact typed query "the neon" remains', async () => {
      await expect.element(screen.getByTestId('wiki-link-autocomplete')).not.toBeInTheDocument();
      expect(editorElement().textContent).toContain('the neon');
    });
  });

  Scenario('The keyboard shortcut seeds the search with the selected text', ({ When, And, Then }) => {
    When('I select rendered text "Guitar"', () => selectExact('Guitar'));
    And('I press the platform modifier shift K shortcut in the editor', openShortcut);
    Then('the autocomplete query is exactly "Guitar"', async () => {
      await expect.element(screen.getByTestId('wiki-link-autocomplete-input')).toHaveValue('Guitar');
    });
  });

  Scenario('Create new is disabled when the query exactly matches a concept', ({ When, Then }) => {
    When('I type the wiki trigger query "The Neon Collective"', () => typeQuery('The Neon Collective'));
    Then('Create new is disabled and the exact existing concept is listed', async () => {
      await expect.element(screen.getByTestId('wiki-link-autocomplete-create')).toBeDisabled();
      await expect.element(screen.getByTestId('wiki-link-autocomplete-item')).toHaveTextContent('The Neon Collective');
    });
  });
});
