import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./selection-model.feature');

async function setup(initialSelectedIds = []) {
  let ydoc;
  const capture = (document) => { ydoc = document; };
  const screen = await render(
    <GraphWorkspace initialSelectedIds={initialSelectedIds} onDocumentReady={capture} />,
  );
  await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
  return { screen, ydoc };
}

function selectedIds() {
  return [...document.querySelectorAll('.react-flow__node.selected')]
    .map((node) => node.getAttribute('data-id'))
    .sort();
}

async function shiftClick(locator) {
  await userEvent.keyboard('{Shift>}');
  await locator.click();
  await userEvent.keyboard('{/Shift}');
}

async function doubleClickNode(screen, id) {
  await screen.getByTestId(`rf__node-${id}`).click();
  await screen.getByTestId(`rf__node-${id}`).dblClick();
}

async function clickPane(screen, button = 'left') {
  await screen.getByTestId('rf__wrapper').click({ button, position: { x: 250, y: 620 } });
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Double-clicking one of several selected nodes renames only that node and clears the selection', ({ Then }) => {
    Then('double-clicking selected UUID "entity-a" opens only its rename input and clears all selected IDs', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      await doubleClickNode(screen, 'entity-a');
      expect(selectedIds()).toEqual([]);
      await expect.element(screen.getByLabelText('Rename Luna Rivers')).toBeVisible();
      await expect.element(screen.getByLabelText('Rename The Neon Collective')).not.toBeInTheDocument();
    });
  });

  Scenario('Double-clicking a node renames it in place without opening its wiki', ({ Then }) => {
    Then('double-clicking UUID "entity-a" opens its inline rename input without changing the focused UUID', async () => {
      const { screen } = await setup();
      await doubleClickNode(screen, 'entity-a');
      await expect.element(screen.getByLabelText('Rename Luna Rivers')).toBeVisible();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
    });
  });

  Scenario('Shift-click adds a node to the selection without changing the focused wiki', ({ Then }) => {
    Then('shift-clicking UUID "entity-b" selects only it while UUID "entity-a" remains focused', async () => {
      const { screen } = await setup();
      await shiftClick(screen.getByTestId('rf__node-entity-b'));
      expect(selectedIds()).toEqual(['entity-b']);
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
    });
  });

  Scenario('Shift-click again removes a node from the selection', ({ Then }) => {
    Then('two shift-clicks on UUID "entity-b" leave no selected IDs', async () => {
      const { screen } = await setup();
      await shiftClick(screen.getByTestId('rf__node-entity-b'));
      await shiftClick(screen.getByTestId('rf__node-entity-b'));
      expect(selectedIds()).toEqual([]);
    });
  });

  Scenario('Double-clicking a marquee-selected node renames it and clears the selection', ({ Then }) => {
    Then('a preselected pair clears when UUID "entity-a" is double-clicked', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      await doubleClickNode(screen, 'entity-a');
      expect(selectedIds()).toEqual([]);
      await expect.element(screen.getByLabelText('Rename Luna Rivers')).toBeVisible();
    });
  });

  for (const [name, step] of [
    ['Clicking empty canvas clears the selection', 'clicking the real pane clears the exact selected UUID set'],
    ['Clicking empty space inside the selection box clears the selection', 'clicking pane space inside selected bounds clears the exact selected UUID set'],
  ]) {
    Scenario(name, ({ Then }) => {
      Then(step, async () => {
        const { screen } = await setup(['entity-a', 'entity-b']);
        await clickPane(screen);
        expect(selectedIds()).toEqual([]);
      });
    });
  }
  Scenario('Escape clears the selection', ({ Then }) => {
    Then('Escape clears the exact selected UUID set', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      screen.getByTestId('rf__node-entity-a').element().focus();
      await userEvent.keyboard('{Escape}');
      expect(selectedIds()).toEqual([]);
    });
  });

  Scenario('Canvas context menu offers to deselect when nodes are selected', ({ Then }) => {
    Then('the real canvas context menu offers Deselect for the exact selection count', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      await clickPane(screen, 'right');
      await expect.element(screen.getByTestId('context-menu-deselect-all')).toHaveTextContent('Deselect 2 concepts');
    });
  });

  Scenario('Canvas context menu hides the deselect item when nothing is selected', ({ Then }) => {
    Then('the real canvas context menu has no Deselect action without selected IDs', async () => {
      const { screen } = await setup();
      await clickPane(screen, 'right');
      await expect.element(screen.getByTestId('context-menu-deselect-all')).not.toBeInTheDocument();
    });
  });

  Scenario('Deleting with several nodes selected removes them all (batch delete)', ({ Then }) => {
    Then('Delete removes exactly the two selected UUIDs from Y.js and React Flow', async () => {
      const { screen, ydoc } = await setup(['entity-a', 'entity-b']);
      screen.getByTestId('rf__node-entity-a').element().focus();
      await userEvent.keyboard('{Delete}');
      await expect.element(screen.getByTestId('rf__node-entity-a')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('rf__node-entity-b')).not.toBeInTheDocument();
      expect([...ydoc.getMap('entities').keys()]).toEqual([]);
    });
  });
});
