import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./title-editing.feature');
let screen;
let ydoc;
const captureDocument = (document) => { ydoc = document; };

function node(id) {
  return screen.getByTestId(`rf__node-${id}`);
}

function stored(id) {
  const value = ydoc.getMap('entities').get(id);
  return typeof value?.toJSON === 'function' ? value.toJSON() : value;
}

async function openNode(id) {
  await node(id).click();
  await expect.element(screen.getByTestId('detail-panel')).toHaveAttribute('data-node-id', id);
}

async function startCanvasRename(id, currentTitle) {
  if (id !== 'entity-a') await openNode(id);
  await node(id).dblClick();
  const input = screen.getByLabelText(`Rename ${currentTitle}`);
  await expect.element(input).toBeVisible();
  return input;
}

async function commitKeyForLiveInput(nextTitle, key) {
  await screen.getByLabelText(`Rename ${nextTitle}`).click();
  await userEvent.keyboard(`{${key}}`);
}

async function renameCanvas(id, currentTitle, nextTitle, commitKey = null) {
  const input = await startCanvasRename(id, currentTitle);
  await input.fill(nextTitle);
  if (commitKey) await commitKeyForLiveInput(nextTitle, commitKey);
}
async function startDetailRename(id) {
  await openNode(id);
  const heading = document.querySelector('[data-testid="detail-panel"] h1');
  expect(heading).toBeInstanceOf(HTMLHeadingElement);
  await userEvent.click(heading);
  const input = screen.getByLabelText('Edit concept title');
  await expect.element(input).toBeVisible();
  return input;
}

async function renameDetail(id, nextTitle, commit) {
  const input = await startDetailRename(id);
  await input.fill(nextTitle);
  if (commit === 'click') {
    const editor = document.querySelector('[data-testid="detail-panel"] [contenteditable="true"]');
    expect(editor).toBeInstanceOf(HTMLElement);
    await userEvent.click(editor);
  } else {
    await input.click();
    await userEvent.keyboard(`{${commit}}`);
  }
}

async function expectCanvasAndYjs(id, title, zeroInputs = false) {
  await expect.poll(() => node(id).getByTestId('node-title').element().textContent).toBe(title);
  expect(stored(id).label).toBe(title);
  if (zeroInputs) {
    await expect.poll(() => document.querySelectorAll('input[aria-label^="Rename "]').length).toBe(0);
  }
}

async function expectPanelCanvasAndYjs(id, title) {
  await expectCanvasAndYjs(id, title);
  await expect.element(screen.getByTestId('detail-panel')).toHaveAttribute('data-node-id', id);
  expect(document.querySelector('[data-testid="detail-panel"] h1')?.textContent).toBe(title);
  await expect.element(screen.getByLabelText('Edit concept title')).not.toBeInTheDocument();
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('an isolated two-node graph with UUIDs "entity-a" and "entity-b"', async () => {
      screen = await render(<GraphWorkspace onDocumentReady={captureDocument} realDetailPanel />);
      await expect.element(node('entity-a')).toBeVisible();
      await expect.element(node('entity-b')).toBeVisible();
      expect(ydoc).toBeTruthy();
    });
  });

  Scenario('Double-clicking a canvas node title opens rename mode with the title selected', ({ When, Then }) => {
    When('I double-click UUID "entity-a"', () => startCanvasRename('entity-a', 'Luna Rivers'));
    Then('its exact rename input is visible with all title text selected', async () => {
      const input = screen.getByLabelText('Rename Luna Rivers');
      await expect.element(input).toBeVisible();
      const element = input.element();
      expect(element.selectionStart).toBe(0);
      expect(element.selectionEnd).toBe(element.value.length);
    });
  });

  Scenario('Context-menu Edit Title opens the same canvas rename input', ({ When, Then }) => {
    When('I choose Edit Title for UUID "entity-a" from its visible context menu', async () => {
      await node('entity-a').click({ button: 'right' });
      await screen.getByTestId('context-menu-edit-title').click();
    });
    Then('its exact rename input is visible', async () => {
      await expect.element(screen.getByLabelText('Rename Luna Rivers')).toBeVisible();
    });
  });

  Scenario('Typing in the canvas rename input updates Y.js immediately', ({ When, Then }) => {
    When('I rename UUID "entity-a" to "Luna Rivers Renamed" without committing', () => (
      renameCanvas('entity-a', 'Luna Rivers', 'Luna Rivers Renamed')
    ));
    Then('UUID "entity-a" has exact Y.js title "Luna Rivers Renamed"', () => {
      expect(stored('entity-a').label).toBe('Luna Rivers Renamed');
    });
  });

  for (const [scenarioName, nextTitle, key] of [
    ['Enter commits the canvas rename and exits edit mode', 'Luna Enter Commit', 'Enter'],
    ['Tab commits the canvas rename and exits edit mode', 'Luna Tab Commit', 'Tab'],
  ]) {
    Scenario(scenarioName, ({ When, Then }) => {
      When(`I rename UUID "entity-a" to "${nextTitle}" and press ${key}`, () => (
        renameCanvas('entity-a', 'Luna Rivers', nextTitle, key)
      ));
      Then(`UUID "entity-a" has exact rendered and Y.js title "${nextTitle}" with zero rename inputs`, () => (
        expectCanvasAndYjs('entity-a', nextTitle, true)
      ));
    });
  }

  Scenario('Clicking away from the canvas rename input commits the new value', ({ When, Then }) => {
    When('I rename UUID "entity-a" to "Luna Click Away" and click the real canvas', async () => {
      await renameCanvas('entity-a', 'Luna Rivers', 'Luna Click Away');
      const pane = document.querySelector('.react-flow__pane');
      expect(pane).toBeInstanceOf(HTMLElement);
      const bounds = pane.getBoundingClientRect();
      expect(document.elementFromPoint(bounds.left + 250, bounds.top + 620)).toBe(pane);
      await userEvent.click(pane, { position: { x: 250, y: 620 } });
    });
    Then('UUID "entity-a" has exact rendered and Y.js title "Luna Click Away" with zero rename inputs', () => (
      expectCanvasAndYjs('entity-a', 'Luna Click Away', true)
    ));
  });

  Scenario('Escape restores the canvas title from before the edit started', ({ When, Then }) => {
    When('I rename UUID "entity-a" to "Luna Escape Discard" and press Escape', () => (
      renameCanvas('entity-a', 'Luna Rivers', 'Luna Escape Discard', 'Escape')
    ));
    Then('UUID "entity-a" has exact rendered and Y.js title "Luna Rivers" with zero rename inputs', () => (
      expectCanvasAndYjs('entity-a', 'Luna Rivers', true)
    ));
  });

  Scenario('Selecting text in the canvas rename input does not drag the node or pan the canvas', ({ When, Then }) => {
    let before;
    When('I drag across the exact rename input for UUID "entity-a"', async () => {
      const input = await startCanvasRename('entity-a', 'Luna Rivers');
      before = {
        viewport: document.querySelector('.react-flow__viewport').style.transform,
        position: { x: stored('entity-a').position_x, y: stored('entity-a').position_y },
        nodeTransform: node('entity-a').element().style.transform,
      };
      const bounds = input.element().getBoundingClientRect();
      await input.click({ position: { x: 2, y: bounds.height / 2 } });
      expect(input.element().selectionStart).toBe(input.element().selectionEnd);
      await userEvent.dragAndDrop(input, input, {
        sourcePosition: { x: 2, y: bounds.height / 2 },
        targetPosition: { x: bounds.width - 2, y: bounds.height / 2 },
      });
    });
    Then('its text is selected and the node and viewport transforms are unchanged', () => {
      const input = screen.getByLabelText('Rename Luna Rivers').element();
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
      expect(document.querySelector('.react-flow__viewport').style.transform).toBe(before.viewport);
      expect({ x: stored('entity-a').position_x, y: stored('entity-a').position_y }).toEqual(before.position);
      expect(node('entity-a').element().style.transform).toBe(before.nodeTransform);
    });
  });

  Scenario('Clicking the detail-panel title opens its title input', ({ When, Then }) => {
    When('I open UUID "entity-b" and click its exact detail heading', () => startDetailRename('entity-b'));
    Then('the exact detail title input contains "The Neon Collective"', async () => {
      await expect.element(screen.getByLabelText('Edit concept title')).toHaveValue('The Neon Collective');
    });
  });

  for (const [scenarioName, nextTitle, key] of [
    ['Enter commits a detail-panel rename', 'Neon Enter Commit', 'Enter'],
    ['Tab commits a detail-panel rename', 'Neon Tab Commit', 'Tab'],
  ]) {
    Scenario(scenarioName, ({ When, Then }) => {
      When(`I rename UUID "entity-b" in the detail panel to "${nextTitle}" and press ${key}`, () => (
        renameDetail('entity-b', nextTitle, key)
      ));
      Then(`UUID "entity-b" has exact rendered, panel, and Y.js title "${nextTitle}"`, () => (
        expectPanelCanvasAndYjs('entity-b', nextTitle)
      ));
    });
  }

  Scenario('Blurring the detail-panel title input commits the rename', ({ When, Then }) => {
    When('I rename UUID "entity-b" in the detail panel to "Neon Blur Commit" and click elsewhere', () => (
      renameDetail('entity-b', 'Neon Blur Commit', 'click')
    ));
    Then('UUID "entity-b" has exact rendered, panel, and Y.js title "Neon Blur Commit"', () => (
      expectPanelCanvasAndYjs('entity-b', 'Neon Blur Commit')
    ));
  });

  Scenario('Escape reverts a detail-panel rename and closes the panel', ({ When, Then }) => {
    When('I rename UUID "entity-b" in the detail panel to "Neon Escape Discard" and press Escape', () => (
      renameDetail('entity-b', 'Neon Escape Discard', 'Escape')
    ));
    Then('UUID "entity-b" keeps exact Y.js title "The Neon Collective" and the panel is closed', async () => {
      expect(stored('entity-b').label).toBe('The Neon Collective');
      await expect.element(screen.getByTestId('detail-panel')).not.toBeInTheDocument();
    });
  });

  Scenario('Renaming on the canvas updates the open detail panel', ({ When, Then }) => {
    When('I open UUID "entity-a" and rename it on the canvas to "Luna Canvas To Panel"', async () => {
      await openNode('entity-a');
      await renameCanvas('entity-a', 'Luna Rivers', 'Luna Canvas To Panel', 'Enter');
    });
    Then('UUID "entity-a" has exact rendered, panel, and Y.js title "Luna Canvas To Panel"', () => (
      expectPanelCanvasAndYjs('entity-a', 'Luna Canvas To Panel')
    ));
  });

  Scenario('Renaming in the detail panel updates the canvas card', ({ When, Then }) => {
    When('I rename UUID "entity-b" in the detail panel to "Neon Panel To Canvas" and press Enter', () => (
      renameDetail('entity-b', 'Neon Panel To Canvas', 'Enter')
    ));
    Then('UUID "entity-b" has exact rendered, panel, and Y.js title "Neon Panel To Canvas"', () => (
      expectPanelCanvasAndYjs('entity-b', 'Neon Panel To Canvas')
    ));
  });
});
