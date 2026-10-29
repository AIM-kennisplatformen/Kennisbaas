import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { graphCanvas, graphNode } from '../graph-dom';
import { writeSkipDeleteConfirm } from '@/utils/deleteConfirmationPreference';

const feature = await loadFeature('./keyboard-shortcuts.feature');

async function setup(realDetailPanel = false) {
  let ydoc;
  const capture = (document) => { ydoc = document; };
  const screen = await render(
    <GraphWorkspace confirmDeletes realDetailPanel={realDetailPanel} onDocumentReady={capture} />,
  );
  return { screen, ydoc };
}

/**
 * Escape, then Backspace, with the keyboard in the graph: the canvas root is
 * its focusable element (React Flow focused a node wrapper). UUID "entity-a"
 * is the focused concept, the one whose panel the workspace opens first.
 */
async function backspaceFocused(screen) {
  await expect.element(graphNode('entity-a')).toBeVisible();
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
  graphCanvas().element().focus();
  await expect.element(graphCanvas()).toHaveFocus();
  await userEvent.keyboard('{Escape}{Backspace}');
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Backspace deletes the focused concept when nothing is selected', ({ Then }) => {
    Then('Backspace confirms and deletes the exact focused UUID with no selected nodes', async () => {
      writeSkipDeleteConfirm(false);
      const { screen, ydoc } = await setup();
      await backspaceFocused(screen);
      await screen.getByTestId('delete-confirm-button').click();
      await expect.element(graphNode('entity-a')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('component-detail-panel')).not.toHaveAttribute('data-node-id');
      expect(ydoc.getMap('entities').has('entity-a')).toBe(false);
    });
  });

  Scenario('Cancelling the confirmation keeps the focused concept and its panel', ({ Then }) => {
    Then('cancelling Backspace keeps the exact focused UUID and panel', async () => {
      writeSkipDeleteConfirm(false);
      const { screen, ydoc } = await setup();
      await backspaceFocused(screen);
      await screen.getByTestId('delete-cancel-button').click();
      await expect.element(graphNode('entity-a')).toBeVisible();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
      expect(ydoc.getMap('entities').has('entity-a')).toBe(true);
    });
  });

  Scenario('Backspace while renaming edits the title instead of deleting the concept', ({ Then }) => {
    Then('Backspace in the exact rename input edits its value without opening deletion confirmation', async () => {
      writeSkipDeleteConfirm(false);
      const { screen, ydoc } = await setup();
      await graphNode('entity-a').click();
      await graphNode('entity-a').dblClick();
      const input = screen.getByLabelText('Rename Luna Rivers');
      await input.click();
      await userEvent.keyboard('{End}{Backspace}');
      await expect.element(screen.getByLabelText('Rename Luna River')).toHaveValue('Luna River');
      await expect.element(screen.getByTestId('delete-confirm-dialog')).not.toBeInTheDocument();
      expect(ydoc.getMap('entities').get('entity-a').label).toBe('Luna River');
    });
  });

  Scenario('Escape in the wiki editor closes the editor panel', ({ Then }) => {
    Then('Escape from the real contenteditable closes the focused panel without deleting its UUID', async () => {
      const { screen, ydoc } = await setup();
      const editor = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
      expect(editor).toBeInstanceOf(HTMLElement);
      editor.focus();
      await userEvent.keyboard('{Escape}');
      await expect.element(screen.getByTestId('component-detail-panel')).not.toHaveAttribute('data-node-id');
      expect(ydoc.getMap('entities').has('entity-a')).toBe(true);
    });
  });

  Scenario('Escape while editing the concept title in the panel reverts it and closes the panel', ({ Then }) => {
    Then('Escape from the real detail title input restores the exact UUID title and closes the panel', async () => {
      const { screen, ydoc } = await setup(true);
      const heading = document.querySelector('[data-testid="detail-panel"] h1');
      heading.focus();
      await userEvent.keyboard('{Enter}');
      const input = screen.getByLabelText('Edit concept title');
      await input.fill('Panel Renamed');
      await input.click();
      await userEvent.keyboard('{Escape}');
      await expect.element(screen.getByTestId('detail-panel')).not.toBeInTheDocument();
      expect(ydoc.getMap('entities').get('entity-a').label).toBe('Luna Rivers');
    });
  });
});
