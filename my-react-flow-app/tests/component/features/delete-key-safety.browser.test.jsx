import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { http, HttpResponse } from 'msw';
import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { ManagementDrawer } from '@/components/management/ManagementDrawer';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./delete-key-safety.feature');

let screen;
let ydoc;

const node = (id) => screen.getByTestId(`rf__node-${id}`);
const LUNA = { concept_uuid: 'entity-a', type_name: 'musician', label: 'Luna Rivers', has_wiki: true, position_x: 40, position_y: 60 };
const NEON = { concept_uuid: 'entity-b', type_name: 'band', label: 'The Neon Collective', has_wiki: false, position_x: 320, position_y: 180 };
const SAM = { concept_uuid: 'entity-c', type_name: 'musician', label: 'Sam Delta', has_wiki: false, position_x: 140, position_y: 330 };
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

// Moves focus with the Tab key from `fromId` to the concept, never selecting it. Other things take focus on the
// way (arrows, the toolbar): Tab until the concept has it.
async function tabTo(id, fromId = 'entity-a') {
  await focusConcept(fromId);
  for (let presses = 0; presses < 12 && document.activeElement !== node(id).element(); presses += 1) {
    await userEvent.tab();
  }
  await expect.element(node(id)).toHaveFocus();
  expect(node(id).element().classList.contains('selected')).toBe(false);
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

  const neonIsGone = async () => {
    await expect.element(node('entity-b')).not.toBeInTheDocument();
    expect(hasEntity('entity-b')).toBe(false);
  };

  const neonIsStillThere = () => {
    expect(hasEntity('entity-b')).toBe(true);
  };

  ScenarioOutline('<key> on a selected concept deletes it, not the open concept', ({ Given, When, Then, And }, variables) => {
    Given(GIVEN_OPEN, () => open());
    When('I select "The Neon Collective" and press <key>', async () => {
      await shiftSelect('entity-b');
      await focusConcept('entity-b');
      await userEvent.keyboard(`{${variables.key}}`);
    });
    Then('"The Neon Collective" is gone', neonIsGone);
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  ScenarioOutline('<key> on a concept reached with Tab deletes that concept, not the open concept', ({ Given, When, And, Then }, variables) => {
    Given(GIVEN_OPEN, () => open());
    When('I Tab to "The Neon Collective" without selecting it', () => tabTo('entity-b'));
    And('I press <key>', () => userEvent.keyboard(`{${variables.key}}`));
    Then('"The Neon Collective" is gone', neonIsGone);
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  ScenarioOutline('<key> twice on Tab-focused concepts deletes the next focused concept, not the open concept', ({ Given, When, And, Then }, variables) => {
    Given('the graph with "Luna Rivers", "The Neon Collective" and "Sam Delta" is open and "Luna Rivers" is the open concept',
      () => open({ initialEntities: [LUNA, NEON, SAM] }));
    When('I Tab to "Sam Delta" without selecting it', () => tabTo('entity-c'));
    And('I press <key> on it', () => userEvent.keyboard(`{${variables.key}}`));
    Then('"Sam Delta" is gone', async () => {
      await expect.element(node('entity-c')).not.toBeInTheDocument();
      expect(hasEntity('entity-c')).toBe(false);
    });
    And('the focus is on "The Neon Collective"', () => expect.element(node('entity-b')).toHaveFocus());
    When('I press <key> again', () => userEvent.keyboard(`{${variables.key}}`));
    Then('"The Neon Collective" is gone', neonIsGone);
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  Scenario('Deleting a Tab-focused concept is refused while editing is blocked and the focus stays', ({ Given, When, And, Then }) => {
    Given('the graph is open with "Luna Rivers" as the open concept while editing is blocked',
      () => open({ editingState: CollaborationEditing.BLOCKED }));
    When('I Tab to "The Neon Collective" without selecting it', () => tabTo('entity-b'));
    And('I press Delete', () => userEvent.keyboard('{Delete}'));
    Then('"The Neon Collective" is still there', async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      neonIsStillThere();
    });
    And('the focus is on "The Neon Collective"', () => expect.element(node('entity-b')).toHaveFocus());
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  ScenarioOutline('<key> in a dropdown of the open concept\'s properties does not delete it', ({ Given, When, And, Then }, variables) => {
    Given('the graph is open with "The Neon Collective" as the open concept and its properties panel shown', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        ...musicSchema,
        graph_subset_field: null,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
      })));
      await open({
        initialEntities: [NEON, LUNA],
        realDetailPanel: true,
        schemaContext: { kbSlug: 'music', teamId: 'team-a' },
      });
    });
    When('I focus the "Band Status" dropdown', async () => {
      const dropdown = page.getByLabelText('Band Status:');
      await expect.element(dropdown).toBeVisible();
      dropdown.element().focus();
      await expect.element(dropdown).toHaveFocus();
    });
    And('I press <key>', () => userEvent.keyboard(`{${variables.key}}`));
    Then('"The Neon Collective" and its open wiki are still there', async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(hasEntity('entity-b')).toBe(true);
      await expect.element(node('entity-b')).toBeVisible();
      expect(openConceptId()).toBe('entity-b');
    });
  });

  ScenarioOutline('<key> with one concept selected and another focused deletes only the selected one', ({ Given, And, When, Then }, variables) => {
    Given(GIVEN_OPEN, () => open());
    And('"The Neon Collective" is selected', () => shiftSelect('entity-b'));
    And('"Luna Rivers" is focused', async () => {
      // Shift+Tab walks back through the focus order; other stops (arrows, the toolbar) may lie in between.
      await focusConcept('entity-b');
      for (let presses = 0; presses < 12 && document.activeElement !== node('entity-a').element(); presses += 1) {
        await userEvent.tab({ shift: true });
      }
      await expect.element(node('entity-a')).toHaveFocus();
      expect(node('entity-b').element().classList.contains('selected')).toBe(true);
    });
    When('I press <key>', () => userEvent.keyboard(`{${variables.key}}`));
    Then('"The Neon Collective" is gone', neonIsGone);
    And('"Luna Rivers" and its open wiki are still there', lunaAndItsWikiAreThere);
  });

  ScenarioOutline('<key> with no concept focused or selected deletes the open concept', ({ Given, And, When, Then }, variables) => {
    Given(GIVEN_OPEN, () => open());
    And('no concept is focused or selected', () => {
      document.activeElement?.blur();
      expect(document.activeElement.closest('.react-flow__node')).toBeNull();
      expect(document.querySelector('.react-flow__node.selected')).toBeNull();
    });
    When('I press <key>', () => userEvent.keyboard(`{${variables.key}}`));
    Then('"Luna Rivers" is gone', async () => {
      await expect.element(node('entity-a')).not.toBeInTheDocument();
      expect(hasEntity('entity-a')).toBe(false);
    });
    And('"The Neon Collective" is still there', neonIsStillThere);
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
    And('"The Neon Collective" is still there', neonIsStillThere);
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
