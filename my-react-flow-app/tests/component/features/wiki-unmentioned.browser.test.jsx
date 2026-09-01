import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';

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

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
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
});
