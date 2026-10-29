import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { graphCanvas, graphNode, graphPane, selectedGraphNodeIds } from '../graph-dom';

const feature = await loadFeature('./selection-model.feature');

async function setup(initialSelectedIds = [], onNavigate) {
  let ydoc;
  const capture = (document) => { ydoc = document; };
  const screen = await render(
    <GraphWorkspace initialSelectedIds={initialSelectedIds} onDocumentReady={capture} onNavigate={onNavigate} />,
  );
  await expect.element(graphNode('entity-a')).toBeVisible();
  return { screen, ydoc };
}

const selectedIds = selectedGraphNodeIds;

async function shiftClick(locator) {
  await userEvent.keyboard('{Shift>}');
  await locator.click();
  await userEvent.keyboard('{/Shift}');
}

async function doubleClickNode(id) {
  await graphNode(id).dblClick();
}

/** A click on empty canvas, well below both cards and the edge between them. */
async function clickPane(button = 'left') {
  const pane = graphPane();
  expect(pane).toBeInstanceOf(HTMLCanvasElement);
  const bounds = pane.getBoundingClientRect();
  expect(document.elementFromPoint(bounds.left + 250, bounds.top + 620)).toBe(pane);
  await userEvent.click(pane, { button, position: { x: 250, y: 620 } });
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Double-clicking one of several selected nodes renames only that node and clears the selection', ({ Then }) => {
    Then('double-clicking selected UUID "entity-a" opens only its rename input and clears all selected IDs', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      await doubleClickNode('entity-a');
      expect(selectedIds()).toEqual([]);
      await expect.element(screen.getByLabelText('Rename Luna Rivers')).toBeVisible();
      await expect.element(screen.getByLabelText('Rename The Neon Collective')).not.toBeInTheDocument();
    });
  });

  Scenario('Double-clicking a node renames it in place without opening its wiki', ({ Then }) => {
    Then('double-clicking UUID "entity-a" opens its inline rename input without changing the focused UUID', async () => {
      const onNavigate = vi.fn();
      const { screen } = await setup([], onNavigate);
      await graphNode('entity-b').click();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-b');
      expect(onNavigate).toHaveBeenLastCalledWith('entity-b');
      onNavigate.mockClear();
      await doubleClickNode('entity-a');
      await expect.element(screen.getByLabelText('Rename Luna Rivers')).toBeVisible();
      // Observe beyond App's 250ms deferred single-click activation window.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-b');
      expect(onNavigate).not.toHaveBeenCalled();
    });
  });

  Scenario('Shift-click adds a node to the selection without changing the focused wiki', ({ Then }) => {
    Then('shift-clicking UUID "entity-b" selects only it while UUID "entity-a" remains focused', async () => {
      const { screen } = await setup();
      await shiftClick(graphNode('entity-b'));
      expect(selectedIds()).toEqual(['entity-b']);
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
    });
  });

  Scenario('Shift-click again removes a node from the selection', ({ Then }) => {
    Then('two shift-clicks on UUID "entity-b" leave no selected IDs', async () => {
      await setup();
      await shiftClick(graphNode('entity-b'));
      await shiftClick(graphNode('entity-b'));
      expect(selectedIds()).toEqual([]);
    });
  });

  Scenario('Double-clicking a marquee-selected node renames it and clears the selection', ({ Then }) => {
    Then('a preselected pair clears when UUID "entity-a" is double-clicked', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      await doubleClickNode('entity-a');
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
        await setup(['entity-a', 'entity-b']);
        if (name === 'Clicking empty space inside the selection box clears the selection') {
          const first = graphNode('entity-a').element().getBoundingClientRect();
          const second = graphNode('entity-b').element().getBoundingClientRect();
          const left = Math.min(first.left, second.left);
          const right = Math.max(first.right, second.right);
          const top = Math.min(first.top, second.top);
          const bottom = Math.max(first.bottom, second.bottom);
          const x = (first.right + second.left) / 2;
          const y = top + Math.min(first.height, second.height) / 4;
          expect(first.right).toBeLessThan(second.left);
          expect(x).toBeGreaterThan(left);
          expect(x).toBeLessThan(right);
          expect(y).toBeGreaterThan(top);
          expect(y).toBeLessThan(bottom);
          // The pane is the canvas; this point is between the cards and clear
          // of the edge joining them, so the click lands on empty canvas.
          const pane = graphPane();
          expect(document.elementFromPoint(x, y)).toBe(pane);
          const bounds = pane.getBoundingClientRect();
          await userEvent.click(pane, { position: { x: x - bounds.left, y: y - bounds.top } });
        } else {
          await clickPane();
        }
        expect(selectedIds()).toEqual([]);
      });
    });
  }
  Scenario('Escape clears the selection', ({ Then }) => {
    Then('Escape clears the exact selected UUID set', async () => {
      await setup(['entity-a', 'entity-b']);
      graphCanvas().element().focus();
      await expect.element(graphCanvas()).toHaveFocus();
      await userEvent.keyboard('{Escape}');
      expect(selectedIds()).toEqual([]);
    });
  });

  Scenario('Canvas context menu offers to deselect when nodes are selected', ({ Then }) => {
    Then('the real canvas context menu offers Deselect for the exact selection count', async () => {
      const { screen } = await setup(['entity-a', 'entity-b']);
      await clickPane('right');
      await expect.element(screen.getByTestId('context-menu-deselect-all')).toHaveTextContent('Deselect 2 concepts');
    });
  });

  Scenario('Canvas context menu hides the deselect item when nothing is selected', ({ Then }) => {
    Then('the real canvas context menu has no Deselect action without selected IDs', async () => {
      const { screen } = await setup();
      await clickPane('right');
      await expect.element(screen.getByTestId('context-menu-deselect-all')).not.toBeInTheDocument();
    });
  });

  Scenario('Deleting with several nodes selected removes them all (batch delete)', ({ Then }) => {
    Then('Delete removes exactly the two selected UUIDs from Y.js and the graph canvas', async () => {
      const { ydoc } = await setup(['entity-a', 'entity-b']);
      graphCanvas().element().focus();
      await expect.element(graphCanvas()).toHaveFocus();
      await userEvent.keyboard('{Delete}');
      await expect.element(graphNode('entity-a')).not.toBeInTheDocument();
      await expect.element(graphNode('entity-b')).not.toBeInTheDocument();
      expect([...ydoc.getMap('entities').keys()]).toEqual([]);
    });
  });
});
