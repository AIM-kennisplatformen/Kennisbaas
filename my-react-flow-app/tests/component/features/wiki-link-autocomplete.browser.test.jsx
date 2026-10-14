import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { mswWorker } from '../msw-worker';
import { IS_MAC } from '@/utils/platform';

const feature = await loadFeature('./wiki-link-autocomplete.feature');
let screen;
let ydoc;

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
      mswWorker.use(
        http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
          schema_name: 'music',
          graph_subset_field: null,
          graph_subset: { field_name: null, values: [], assigned_values: [] },
          concept_types: [
            { type_name: 'unidentified_flying_concept', display: { color: '#607D8B' } },
            { type_name: 'musician', display: { color: '#8B5CF6' } },
            { type_name: 'band', display: { color: '#EC4899' } },
            { type_name: 'genre', display: { color: '#10B981' } },
          ],
          arrow_types: [],
          base_attributes: [],
        })),
      );
      screen = await render(
        <GraphWorkspace
          initialWiki="Guitar"
          realTodoDrawer
          schemaContext={{ kbSlug: 'component-wiki', teamId: 'component-team' }}
          onDocumentReady={(document) => { ydoc = document; }}
        />,
      );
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

  Scenario('Create new opens the type selector in creation mode', ({ When, And, Then }) => {
    When('I type the wiki trigger query "Brand New Concept"', () => typeQuery('Brand New Concept'));
    And('I activate Create new', () => screen.getByTestId('wiki-link-autocomplete-create').click());
    Then('the type selector offers genre and Keep it untyped', async () => {
      await expect.element(screen.getByTestId('type-selector-menu')).toBeVisible();
      await expect.element(screen.getByTestId('tsm-type-genre')).toHaveTextContent('genre');
      await expect.element(screen.getByTestId('tsm-type-unidentified_flying_concept'))
        .toHaveTextContent('Keep it untyped for now');
    });
  });

  Scenario('Type selection creates the complete linked concept contract', ({ When, And, Then }) => {
    When('I type the wiki trigger query "Jazz Fusion"', () => typeQuery('Jazz Fusion'));
    And('I activate Create new', () => screen.getByTestId('wiki-link-autocomplete-create').click());
    And('I select type "genre" from the type selector', async () => {
      await screen.getByTestId('tsm-type-genre').click();
    });
    Then('created concept "entity-created-1" has label "Jazz Fusion", type "genre", unplaced state, and south-east position', () => {
      expect(ydoc.getMap('entities').get('entity-created-1')).toEqual(expect.objectContaining({
        concept_uuid: 'entity-created-1',
        label: 'Jazz Fusion',
        type_name: 'genre',
        is_unplaced: true,
        position_x: 200,
        position_y: 220,
      }));
    });
    And('edge "edge-created-1" connects the current concept to "entity-created-1" with placeholder label', () => {
      expect(ydoc.getMap('edges').get('edge-created-1')).toEqual(expect.objectContaining({
        source_concept_uuid: 'entity-a',
        target_concept_uuid: 'entity-created-1',
        label_forward: '????',
      }));
    });
    And('wiki "entity-created-1" is registered with an empty collaborative root', () => {
      expect(ydoc.getMap('wikis').has('entity-created-1')).toBe(true);
      expect(ydoc.share.has('wiki-root-entity-created-1')).toBe(true);
      expect(ydoc.getXmlElement('wiki-root-entity-created-1').length).toBe(0);
    });
    And('a wiki link resolves to UUID "entity-created-1"', async () => {
      const link = screen.getByRole('link', { name: 'Jazz Fusion', exact: true });
      await expect.element(link).toHaveAttribute('data-wiki-target-id', 'entity-created-1');
    });
  });

  Scenario('Created concept enters the todo list without changing the current concept', ({ When, And, Then }) => {
    When('I type the wiki trigger query "Jazz Fusion"', () => typeQuery('Jazz Fusion'));
    And('I activate Create new', () => screen.getByTestId('wiki-link-autocomplete-create').click());
    And('I select type "genre" from the type selector', async () => {
      await screen.getByTestId('tsm-type-genre').click();
    });
    Then('"Jazz Fusion" appears in the todo list because it has no wiki article', async () => {
      await screen.getByRole('button', { name: /todos/i }).click();
      const todoItem = screen.getByRole('button', { name: 'Jazz Fusion', exact: true }).locator('..');
      await expect.element(todoItem).toHaveTextContent('Does not have a wiki article yet');
    });
    And('current concept "entity-a" and its editor remain active', async () => {
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
      await expect.element(screen.getByRole('link', { name: 'Jazz Fusion', exact: true })).toBeVisible();
    });
  });

  Scenario('Escape keeps the created concept untyped', ({ When, And, Then }) => {
    When('I type the wiki trigger query "Unclassified Sound"', () => typeQuery('Unclassified Sound'));
    And('I activate Create new', () => screen.getByTestId('wiki-link-autocomplete-create').click());
    And('I press Escape in the type selector', async () => {
      await expect.element(screen.getByTestId('type-selector-menu')).toBeVisible();
      await userEvent.keyboard('{Escape}');
    });
    Then('created concept "entity-created-1" remains an unplaced UFC with its edge and wiki link', async () => {
      expect(ydoc.getMap('entities').get('entity-created-1')).toEqual(expect.objectContaining({
        label: 'Unclassified Sound',
        type_name: 'unidentified_flying_concept',
        is_unplaced: true,
      }));
      expect(ydoc.getMap('edges').get('edge-created-1')).toEqual(expect.objectContaining({
        source_concept_uuid: 'entity-a',
        target_concept_uuid: 'entity-created-1',
      }));
      await expect.element(screen.getByRole('link', { name: 'Unclassified Sound', exact: true }))
        .toHaveAttribute('data-wiki-target-id', 'entity-created-1');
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
