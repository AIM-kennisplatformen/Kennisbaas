import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { ManagementDrawer } from '@/components/management/ManagementDrawer';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./delete-key-safety.feature');

let screen;
let ydoc;

const node = (id) => screen.getByTestId(`rf__node-${id}`);
const hasEntity = (id) => ydoc.getMap('entities').has(id);
const openConceptId = () => screen.getByTestId('component-detail-panel').element().getAttribute('data-node-id');

async function open(props = {}) {
  screen = await render(<GraphWorkspace undoToolbar onDocumentReady={(document) => { ydoc = document; }} {...props} />);
  await expect.element(node('entity-a')).toBeVisible();
  await expect.element(node('entity-b')).toBeVisible();
}

// The middle of the drawn arrow, relative to its element: the middle of the element's box is empty for a curve.
function pointOnArrow(id) {
  const edge = document.querySelector(`.react-flow__edge[data-id="${id}"]`);
  const path = edge.querySelector('path.react-flow__edge-interaction');
  const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
  const box = edge.getBoundingClientRect();
  return { x: point.x - box.left, y: point.y - box.top };
}

async function shiftSelect(id) {
  await node(id).click({ modifiers: ['Shift'] });
  await expect.poll(() => node(id).element().classList.contains('selected')).toBe(true);
}

async function focusConcept(id) {
  node(id).element().focus();
  await expect.element(node(id)).toHaveFocus();
}

async function openDrawer() {
  await render(
    <ManagementDrawer
      title="Account"
      tabs={[{ id: 'account', label: 'Account' }]}
      activeTab="account"
      onSelectTab={() => {}}
      onClose={() => {}}
    >
      <p>Account settings</p>
    </ManagementDrawer>,
  );
  await expect.element(page.getByTestId('management-drawer')).toBeVisible();
}

async function pressBackspaceOnDrawerButton() {
  const close = page.getByTestId('management-drawer-close');
  close.element().focus();
  await expect.element(close).toHaveFocus();
  await userEvent.keyboard('{Backspace}');
}

const lunaAndItsWikiAreThere = async () => {
  // Give a wrongly accepted key press time to show before "nothing happened" is asserted.
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(hasEntity('entity-a')).toBe(true);
  await expect.element(node('entity-a')).toBeVisible();
  expect(openConceptId()).toBe('entity-a');
};

const GIVEN_OPEN = 'the graph with "Luna Rivers" and "The Neon Collective" is open and "Luna Rivers" is the open concept';

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    await cleanup();
    ydoc = null;
  });

  const selectNeonAndPressBackspace = async () => {
    await shiftSelect('entity-b');
    await focusConcept('entity-b');
    await userEvent.keyboard('{Backspace}');
  };

  Scenario('Backspace on a selected concept deletes it, not the open concept', ({ Given, When, Then, And }) => {
    Given(GIVEN_OPEN, () => open());
    When('I select "The Neon Collective" and press Backspace', selectNeonAndPressBackspace);
    Then('"The Neon Collective" is gone', async () => {
      await expect.element(node('entity-b')).not.toBeInTheDocument();
      expect(hasEntity('entity-b')).toBe(false);
    });
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  Scenario('Holding Backspace deletes the selection once, not the open concept after it', ({ Given, When, And, Then }) => {
    Given(GIVEN_OPEN, () => open());
    When('I select "The Neon Collective" and press Backspace', selectNeonAndPressBackspace);
    And('the Backspace key repeats while it is held down', async () => {
      await expect.element(node('entity-b')).not.toBeInTheDocument();
      // userEvent cannot press a key with `repeat`: this is what the browser sends for every repeat while it is held.
      node('entity-a').element().dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat: true, bubbles: true, composed: true }));
    });
    Then('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  Scenario('Backspace on a selected arrow deletes the arrow, not the open concept', ({ Given, When, And, Then }) => {
    Given(GIVEN_OPEN, () => open());
    When('I select the arrow "member of" and move the focus away from it', async () => {
      await screen.getByTestId('rf__edge-edge-a-b').click({ position: pointOnArrow('edge-a-b') });
      await expect.poll(() => document.querySelector('.react-flow__edge.selected')).not.toBeNull();
      await focusConcept('entity-b');
    });
    And('I press Backspace', () => userEvent.keyboard('{Backspace}'));
    Then('the arrow "member of" is gone', async () => {
      await expect.poll(() => ydoc.getMap('edges').has('edge-a-b') || document.querySelector('[data-testid="rf__edge-edge-a-b"]') !== null).toBe(false);
    });
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  Scenario('Delete on a focused arrow leaves the open concept alone', ({ Given, When, And, Then }) => {
    Given(GIVEN_OPEN, () => open());
    When('I focus the arrow "member of" without selecting it', async () => {
      const edge = document.querySelector('[data-testid="rf__edge-edge-a-b"]');
      edge.focus();
      expect(document.activeElement).toBe(edge);
      expect(document.querySelector('.react-flow__edge.selected')).toBeNull();
    });
    And('I press Delete', () => userEvent.keyboard('{Delete}'));
    Then('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  Scenario('Backspace in the management drawer does not delete the open concept', ({ Given, And, When, Then }) => {
    Given(GIVEN_OPEN, () => open());
    And('the management drawer is open over the graph', openDrawer);
    When('I press Backspace on the drawer\'s Close button', pressBackspaceOnDrawerButton);
    Then('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  Scenario('Backspace in the management drawer does not delete the selected concepts', ({ Given, And, When, Then }) => {
    Given(GIVEN_OPEN, () => open());
    And('"The Neon Collective" is selected', () => shiftSelect('entity-b'));
    And('the management drawer is open over the graph', openDrawer);
    When('I press Backspace on the drawer\'s Close button', pressBackspaceOnDrawerButton);
    Then('"The Neon Collective" is still there', async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(hasEntity('entity-b')).toBe(true);
    });
  });

  ScenarioOutline('Deleting while editing is blocked keeps the concept and its open wiki', ({ Given, When, Then }, variables) => {
    Given('the graph is open with "Luna Rivers" as the open concept while editing is blocked',
      () => open({ editingState: CollaborationEditing.BLOCKED }));
    When('I delete "Luna Rivers" by <way>', async () => {
      if (variables.way === 'pressing Delete') {
        await focusConcept('entity-a');
        await userEvent.keyboard('{Delete}');
      } else {
        await shiftSelect('entity-a');
        await focusConcept('entity-a');
        await userEvent.keyboard('{Backspace}');
      }
    });
    Then('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });
});
