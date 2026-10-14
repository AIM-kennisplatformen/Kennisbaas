import { loadFeature, describeFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
const feature = await loadFeature('./wiki-link-uuid.feature');

let screen;
let onNavigate;

async function renameTarget(nextTitle) {
  await screen.getByTestId('rf__node-entity-b').click();
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-b');
  await screen.getByTestId('rf__node-entity-b').dblClick();
  await screen.getByLabelText('Rename The Neon Collective').fill(nextTitle);
  await screen.getByLabelText(`Rename ${nextTitle}`).click();
  await userEvent.keyboard('{Enter}');
  await screen.getByTestId('rf__node-entity-a').click();
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
}

function wikiLink() {
  return screen.getByTestId('component-detail-panel').getByRole('link');
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());

  Background(({ Given }) => {
      onNavigate = vi.fn();
    Given('an isolated graph workspace with a seeded link to "The Neon Collective"', async () => {
      screen = await render(
        <GraphWorkspace
          initialWiki={'# Luna Rivers\n\n[[The Neon Collective]]'}
          onNavigate={onNavigate}
        />,
      );
      await expect.element(wikiLink()).toHaveAttribute('data-wiki-target-id', 'entity-b');
    });
  });

  Scenario('A seeded wiki link resolves to its target concept UUID', ({ Then }) => {
    Then('the wiki link "The Neon Collective" resolves to UUID "entity-b"', async () => {
      await expect.element(wikiLink()).toHaveTextContent('The Neon Collective');
      await expect.element(wikiLink()).toHaveAttribute('data-wiki-target-id', 'entity-b');
    });
  });

  Scenario('A wiki link with no custom display text follows a renamed target', ({ When, Then }) => {
    When('the target concept is renamed to "The Neon Collective Reborn" through the graph UI', async () => {
      await renameTarget('The Neon Collective Reborn');
    });
    Then('the UUID-bound wiki link displays "The Neon Collective Reborn"', async () => {
      await expect.element(wikiLink()).toHaveAttribute('data-wiki-target-id', 'entity-b');
      await expect.element(wikiLink()).toHaveTextContent('The Neon Collective Reborn');
    });
  });

  Scenario('Clicking a wiki link navigates by UUID after the target is renamed', ({ When, Then, And }) => {
    When('the target concept is renamed to "Neon Reborn" through the graph UI', async () => {
      await renameTarget('Neon Reborn');
    });
    And('I open the UUID-bound wiki link', async () => {
      await wikiLink().click();
      await screen.getByTestId('wiki-link-edit-open').click();
    });
    Then('navigation targets UUID "entity-b"', () => {
      expect(onNavigate).toHaveBeenLastCalledWith('entity-b');
    });
  });
});
