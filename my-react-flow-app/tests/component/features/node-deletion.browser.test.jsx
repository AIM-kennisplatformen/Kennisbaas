import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { IdentityPanel } from '@/components/IdentityPanel';
import { readSkipDeleteConfirm, writeSkipDeleteConfirm } from '@/utils/deleteConfirmationPreference';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./node-deletion.feature');

async function setup(onDocumentReady) {
  const screen = await render(<GraphWorkspace confirmDeletes onDocumentReady={onDocumentReady} />);
  await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
  return screen;
}

async function requestFocusedDelete(screen, id = 'entity-a') {
  const node = screen.getByTestId(`rf__node-${id}`);
  await expect.element(node).toBeVisible();
  node.element().focus();
  await expect.element(node).toHaveFocus();
  await userEvent.keyboard('{Backspace}');
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Cancelling the confirmation keeps the node', ({ Then }) => {
    Then('cancelling a focused-node deletion keeps exact UUID "entity-a"', async () => {
      writeSkipDeleteConfirm(false);
      let ydoc;
      const screen = await setup((document) => { ydoc = document; });
      const before = structuredClone(ydoc.getMap('entities').get('entity-a'));
      await requestFocusedDelete(screen);
      await expect.element(screen.getByTestId('delete-confirm-dialog')).toBeVisible();
      await screen.getByTestId('delete-cancel-button').click();
      await expect.element(screen.getByTestId('delete-confirm-dialog')).not.toBeInTheDocument();
      expect(ydoc.getMap('entities').get('entity-a')).toEqual(before);
      await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
    });
  });

  Scenario('A second Backspace while confirming does not open a second dialog', ({ Then }) => {
    Then('repeated Backspace presents exactly one pending delete dialog', async () => {
      writeSkipDeleteConfirm(false);
      const screen = await setup();
      await requestFocusedDelete(screen);
      const dialog = screen.getByTestId('delete-confirm-dialog');
      await expect.element(dialog).toBeVisible();
      await expect.poll(() => dialog.element().contains(document.activeElement)).toBe(true);
      await userEvent.keyboard('{Backspace}');
      expect(document.querySelectorAll('[data-testid="delete-confirm-dialog"]')).toHaveLength(1);
      await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
    });
  });

  Scenario('Opting out skips the confirmation for the next deletion', ({ Then }) => {
    Then('confirming with Don\'t ask again deletes the next focused UUID without another dialog', async () => {
      writeSkipDeleteConfirm(false);
      let ydoc;
      const screen = await setup((document) => { ydoc = document; });
      await requestFocusedDelete(screen);
      await screen.getByTestId('delete-dont-ask-checkbox').click();
      await screen.getByTestId('delete-confirm-button').click();
      expect(readSkipDeleteConfirm()).toBe(true);
      expect(ydoc.getMap('entities').has('entity-a')).toBe(false);
      await screen.getByTestId('rf__node-entity-b').click();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-b');
      await requestFocusedDelete(screen, 'entity-b');
      await expect.element(screen.getByTestId('delete-confirm-dialog')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('rf__node-entity-b')).not.toBeInTheDocument();
      expect(ydoc.getMap('entities').has('entity-b')).toBe(false);
    });
  });

  Scenario('The "don\'t ask again" choice persists across a reload', ({ Then }) => {
    Then('the persisted opt-out deletes a focused UUID in a fresh renderer without a dialog', async () => {
      writeSkipDeleteConfirm(true);
      const screen = await setup();
      await requestFocusedDelete(screen);
      await expect.element(screen.getByTestId('delete-confirm-dialog')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('rf__node-entity-a')).not.toBeInTheDocument();
    });
  });

  Scenario('Re-enabling the confirmation from the menu brings the dialog back', ({ Then }) => {
    Then('the production account menu re-enables deletion confirmation', async () => {
      writeSkipDeleteConfirm(true);
      const reenable = vi.fn(() => writeSkipDeleteConfirm(false));
      const screen = await render(<IdentityPanel
        kbName="Music" teamName="Curators" username="Alice"
        currentUser={{ name: 'Alice', color: '#14B8A6' }} otherUsers={[]}
        deleteConfirmSkipped onReenableDeleteConfirm={reenable}
      />);
      await screen.getByTestId('identity-self').click();
      await screen.getByTestId('reenable-delete-confirm-button').click();
      expect(reenable).toHaveBeenCalledTimes(1);
      expect(readSkipDeleteConfirm()).toBe(false);
    });
  });
});
