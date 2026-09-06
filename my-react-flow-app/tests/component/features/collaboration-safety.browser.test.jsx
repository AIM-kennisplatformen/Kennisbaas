import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { CollaborationStatus } from '@/components/CollaborationStatus';
import {
  CollaborationConnection,
  CollaborationEditing,
  CollaborationPersistence,
  createCollaborationSession,
} from '@/collaboration/collaborationSession';

const feature = await loadFeature('./collaboration-safety.feature');

function session(overrides) {
  return { ...createCollaborationSession(), ...overrides };
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('An interrupted connection keeps a visible absolute editing countdown', ({ Then }) => {
    Then('the status says changes are tab-only and editing pauses in 02:00', async () => {
      const screen = await render(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.DISCONNECTED,
            editing: CollaborationEditing.GRACE,
            disconnectedAt: 1_000,
            editBlockAt: 121_000,
          })}
          now={1_000}
        />,
      );

      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Connection interrupted. Changes are currently stored only in this tab. Keep this tab open. Editing will pause in 02:00.',
      );
    });
  });

  Scenario('Editing pauses without moving focus or disabling inspection', ({ Then }) => {
    Then('the focused inspection control remains focused and the pause is announced as an alert', async () => {
      const inspection = document.createElement('button');
      inspection.textContent = 'Inspect selected concept';
      document.body.append(inspection);
      inspection.focus();
      const screen = await render(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.DISCONNECTED,
            editing: CollaborationEditing.BLOCKED,
          })}
          now={121_000}
        />,
      );

      await expect.element(screen.getByRole('alert')).toHaveTextContent(
        'Still offline. Editing is paused. Some changes may exist only in this tab. Keep this tab open while we continue trying to reconnect.',
      );
      expect(document.activeElement).toBe(inspection);
      inspection.remove();
    });
  });

  Scenario('Paused editing blocks graph and wiki mutation families', ({ Then }) => {
    Then('title editing, deletion, and wiki input leave the shared document unchanged', async () => {
      let ydoc;
      const screen = await render(
        <GraphWorkspace
          editingState={CollaborationEditing.BLOCKED}
          onDocumentReady={(document) => { ydoc = document; }}
        />,
      );
      const originalTitle = ydoc.getMap('entities').get('entity-a').label;
      await screen.getByTestId('rf__node-entity-a').dblClick();
      const renameInput = screen.getByLabelText(`Rename ${originalTitle}`);
      await renameInput.fill('Blocked title');
      expect(ydoc.getMap('entities').get('entity-a').label).toBe(originalTitle);

      await screen.getByTestId('rf__node-entity-a').click();
      await userEvent.keyboard('{Backspace}');
      expect(ydoc.getMap('entities').has('entity-a')).toBe(true);
      expect(document.querySelector('[contenteditable="true"]')).toBeNull();
    });
  });

  Scenario('Paused editing preserves navigation, selection, inspection, and copying', ({ Then }) => {
    Then('a concept can still be opened and its wiki text selected and copied', async () => {
      const onNavigate = vi.fn();
      const screen = await render(
        <GraphWorkspace editingState={CollaborationEditing.BLOCKED} onNavigate={onNavigate} />,
      );
      await screen.getByTestId('rf__node-entity-b').click();
      expect(onNavigate).toHaveBeenCalledWith('entity-b');

      await screen.getByTestId('rf__node-entity-a').click();
      const wiki = document.querySelector('[contenteditable="false"]');
      expect(wiki).toBeInstanceOf(HTMLElement);
      const selection = window.getSelection();
      selection.selectAllChildren(wiki);
      await userEvent.keyboard('{Control>}c{/Control}');
      expect(selection.toString().length).toBeGreaterThan(0);
    });
  });

  Scenario('Reconnection does not claim changes are saved before confirmation', ({ Then }) => {
    Then('restored connection status distinguishes pending, failed, and server-confirmed saving', async () => {
      const screen = await render(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.CONNECTED,
            persistence: CollaborationPersistence.CONFIRMING,
          })}
        />,
      );
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Connection restored. Checking pending changes...',
      );

      await screen.rerender(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.CONNECTED,
            persistence: CollaborationPersistence.FAILED,
          })}
        />,
      );
      await expect.element(screen.getByRole('alert')).toHaveTextContent(
        'Connection restored, but saving is not confirmed. Keep this tab open. We are still trying to save your changes.',
      );

      await screen.rerender(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.CONNECTED,
            persistence: CollaborationPersistence.CONFIRMED,
            lastDurablyConfirmedAt: '2026-09-06T12:34:00',
          })}
        />,
      );
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'All changes saved. Changes were saved at 12:34.',
      );
    });
  });

  Scenario('A changed room generation reports discarded unconfirmed edits', ({ Then }) => {
    Then('the status alerts that the current server version replaced the disconnected session', async () => {
      const screen = await render(
        <CollaborationStatus
          session={session({ discardedUnconfirmedChanges: true })}
        />,
      );
      await expect.element(screen.getByRole('alert')).toHaveTextContent(
        'The editing session changed. Changes made while disconnected could not be saved. The current server version has been loaded.',
      );
    });
  });
});
