import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import '@/App.css';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./wiki-unmentioned.feature');
let screen;
let onNavigate;

async function renderWorkspace(initialWiki = '# Luna Rivers') {
  onNavigate = vi.fn();
  screen = await render(<GraphWorkspace initialWiki={initialWiki} onNavigate={onNavigate} />);
}

function unmentionedItem() {
  return screen.getByTestId('unmentioned-relation-item');
}

async function givenUnmentioned() {
  await renderWorkspace();
  await expect.element(unmentionedItem()).toHaveAttribute('data-concept-id', 'entity-b');
}

async function openMenu() {
  await unmentionedItem().hover();
  await expect.element(screen.getByTestId('unmentioned-relation-menu')).toBeVisible();
}

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(() => cleanup());

  Scenario('An edge with no matching wiki link appears as an unmentioned relation', ({ Given, Then }) => {
    Given('an isolated wiki with a related concept not mentioned in its text', givenUnmentioned);
    Then('the unmentioned relation "The Neon Collective" is listed', async () => {
      await expect.element(unmentionedItem()).toHaveTextContent('The Neon Collective');
    });
  });

  Scenario('Inserting an unmentioned relation adds the link and removes the item', ({ Given, When, Then, And }) => {
    Given('an isolated wiki with a related concept not mentioned in its text', givenUnmentioned);
    When('I insert the unmentioned relation "The Neon Collective" through its visible menu', async () => {
      await openMenu();
      await screen.getByTestId('unmentioned-relation-insert').click();
    });
    Then('a UUID-bound wiki link to "The Neon Collective" is present', async () => {
      const link = screen.getByTestId('component-detail-panel').getByRole('link');
      await expect.element(link).toHaveAttribute('data-wiki-target-id', 'entity-b');
      await expect.element(link).toHaveTextContent('The Neon Collective');
    });
    And('the unmentioned relation "The Neon Collective" is no longer listed', async () => {
      await expect.element(screen.getByTestId('unmentioned-relations')).not.toBeInTheDocument();
    });
  });

  Scenario('Navigating from an unmentioned relation opens the related concept', ({ Given, When, Then }) => {
    Given('an isolated wiki with a related concept not mentioned in its text', givenUnmentioned);
    When('I open the unmentioned relation "The Neon Collective" through its visible menu', async () => {
      await openMenu();
      await screen.getByTestId('unmentioned-relation-goto').click();
    });
    Then('navigation targets UUID "entity-b"', () => {
      expect(onNavigate).toHaveBeenLastCalledWith('entity-b');
    });
  });

  ScenarioOutline('A relation dropped inside a word is linked at the word\'s nearer edge', ({ Given, When, Then, And }, variables) => {
    let draggedText;
    const text = () => screen.getByTestId('component-detail-panel').getByText('Luna plays in a band.');
    // Inside the text, a quarter into the first character after `prefix`.
    const pointAfter = (prefix) => {
      const span = text().element();
      const range = document.createRange();
      range.setStart(span.firstChild, prefix.length);
      range.setEnd(span.firstChild, prefix.length + 1);
      const character = range.getBoundingClientRect();
      const box = span.getBoundingClientRect();
      return { x: character.left - box.left + character.width / 4, y: character.top - box.top + character.height / 2 };
    };
    Given('an isolated wiki whose text "Luna plays in a band." does not mention a related concept', async () => {
      await renderWorkspace('# Luna Rivers\n\nLuna plays in a band.');
      await expect.element(text()).toBeVisible();
      await expect.element(unmentionedItem()).toHaveAttribute('data-concept-id', 'entity-b');
    });
    When('I drop the unmentioned relation "The Neon Collective" between "<before>" and "<after>"', async () => {
      expect(`${variables.before}${variables.after}`).toBe('Luna plays in a band.');
      const item = unmentionedItem().element();
      const recordSource = (event) => { draggedText = event.target.textContent; };
      item.addEventListener('dragstart', recordSource);
      try {
        await userEvent.dragAndDrop(unmentionedItem().getByText('The Neon Collective', { exact: true }), text(), {
          targetPosition: pointAfter(variables.before),
        });
      } finally {
        item.removeEventListener('dragstart', recordSource);
      }
    });
    Then('only the "The Neon Collective" pill is dragged, without the relation label', () => {
      expect(draggedText).toBe('The Neon Collective');
    });
    And('that text reads "<result>" with a UUID-bound link to "The Neon Collective"', async () => {
      const link = screen.getByTestId('component-detail-panel').getByRole('link', { name: 'The Neon Collective' });
      await expect.element(link).toHaveAttribute('data-wiki-target-id', 'entity-b');
      expect(link.element().closest('p')?.textContent).toBe(variables.result);
    });
    And('the unmentioned relation "The Neon Collective" is no longer listed', async () => {
      await expect.element(screen.getByTestId('unmentioned-relations')).not.toBeInTheDocument();
    });
  });

  Scenario('A concept already linked in the text is not listed as unmentioned', ({ Given, Then }) => {
    Given('an isolated wiki with a genuinely pre-existing UUID-bound link to "The Neon Collective"', async () => {
      await renderWorkspace('[[The Neon Collective]]');
      await expect.element(screen.getByRole('link', { name: 'The Neon Collective' }))
        .toHaveAttribute('data-wiki-target-id', 'entity-b');
    });
    Then('the unmentioned relation "The Neon Collective" is not listed', async () => {
      await expect.element(screen.getByTestId('unmentioned-relation-item')).not.toBeInTheDocument();
    });
  });

  Scenario('The open wiki switches typeface when a required field is cleared or restored', ({ Given, When, Then }) => {
    const heading = () => screen.getByRole('heading', { name: 'First recording', exact: true });
    const paragraph = () => screen.getByText('Luna plays jazz.', { exact: true });
    const birthPlace = () => screen.getByRole('textbox', { name: /birth place/i });
    const font = (locator) => getComputedStyle(locator.element()).fontFamily;
    let originalEditor;
    const expectWikiFont = (family) => {
      expect(heading().element().closest('[contenteditable]')).toBe(originalEditor);
      expect(font(heading())).toContain(family);
      expect(font(paragraph())).toContain(family);
    };

    Given('the open wiki of a finished musician shows a heading and a paragraph', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        ...musicSchema,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
      })));
      screen = await render(<GraphWorkspace realDetailPanel schemaContext={{ kbSlug: 'music', teamId: 'team-a' }}
        initialEntities={[{ concept_uuid: 'luna', label: 'Luna Rivers', type_name: 'musician', has_wiki: true,
          birth_year: 1990, birth_place: 'Leiden', position_x: 40, position_y: 60 }]} initialEdges={[]}
        initialWiki={'# First recording\n\nLuna plays jazz.'} />);
      await expect.element(birthPlace()).toHaveValue('Leiden');
      await expect.element(paragraph()).toBeVisible();
      originalEditor = heading().element().closest('[contenteditable]');
      expectWikiFont('Source Serif 4');
    });
    When('I clear the required birth place', () => birthPlace().fill(''));
    Then('the wiki stays open and its heading and paragraph use Courier', async () => {
      await expect.element(screen.getByText('This concept is not finished yet.')).toBeVisible();
      expect(getComputedStyle(originalEditor).fontWeight).toBe('300');
      expectWikiFont('Courier New');
    });
    When('I restore the birth place', () => birthPlace().fill('Leiden'));
    Then('the wiki stays open and its heading and paragraph use the serif typeface again', async () => {
      await expect.element(screen.getByText('This concept is not finished yet.')).not.toBeInTheDocument();
      expectWikiFont('Source Serif 4');
    });
  });
});
