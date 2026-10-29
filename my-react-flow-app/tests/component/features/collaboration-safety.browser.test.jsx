import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { graphCanvas, graphNode } from '../graph-dom';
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
        'Connection interrupted. Unconfirmed changes may exist only in this tab. Keep this tab open. Editing will pause in 02:00.',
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
      await graphNode('entity-a').dblClick();
      const renameInput = screen.getByLabelText(`Rename ${originalTitle}`);
      await renameInput.fill('Blocked title');
      expect(ydoc.getMap('entities').get('entity-a').label).toBe(originalTitle);

      await userEvent.keyboard('{Escape}');
      await userEvent.keyboard('{Shift>}');
      await graphNode('entity-a').click();
      await userEvent.keyboard('{/Shift}');
      await expect.element(graphNode('entity-a')).toHaveAttribute('data-selected', 'true');
      // The canvas root is the graph's focusable element (React Flow focused
      // the node wrapper); Backspace there asks to delete the selection.
      graphCanvas().element().focus();
      await expect.element(graphCanvas()).toHaveFocus();
      await userEvent.keyboard('{Backspace}');
      expect(ydoc.getMap('entities').has('entity-a')).toBe(true);
      expect(document.querySelector('[contenteditable="true"]')).toBeNull();
    });
  });

  Scenario('Paused editing preserves navigation, selection, inspection, and copying', ({ Then }) => {
    Then('a concept can still be opened and its wiki text selected and copied', async () => {
      const onNavigate = vi.fn();
      await render(
        <GraphWorkspace editingState={CollaborationEditing.BLOCKED} onNavigate={onNavigate} />,
      );
      await graphNode('entity-b').click();
      await expect.poll(() => onNavigate.mock.calls).toContainEqual(['entity-b']);

      await graphNode('entity-a').click();
      await expect.poll(() => document.querySelector('[contenteditable="false"]')?.textContent).toBe('Luna Rivers');
      const wiki = document.querySelector('[contenteditable="false"]');
      const selection = window.getSelection();
      // The Playwright browser provider uses native keyboard copy/paste.
      // Pasting into an independent receiver proves the system clipboard too,
      // without requiring clipboard-read permission or a mocked clipboard API.
      const receiver = document.createElement('textarea');
      document.body.append(receiver);
      try {
        selection.selectAllChildren(wiki);
        await userEvent.copy();
        receiver.focus();
        await userEvent.paste();
        await expect.poll(() => receiver.value).toBe('Luna Rivers');
      } finally {
        receiver.remove();
        selection.removeAllRanges();
      }
    });
  });

  Scenario('Journal acceptance and database application are separate save milestones', ({ Then }) => {
    Then('saving status distinguishes pending, failed, accepted, and database-applied changes', async () => {
      const screen = await render(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.CONNECTED,
            persistence: CollaborationPersistence.ACCEPTING,
          })}
        />,
      );
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Accepting changes into the durable journal...',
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
        'Changes are not durably accepted. Keep this tab open. Reconnect or try again before leaving.',
      );

      await screen.rerender(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.CONNECTED,
            persistence: CollaborationPersistence.ACCEPTED,
            lastAcceptedAt: '2026-10-08T12:34:00',
            acceptedSequence: 8,
            appliedSequence: 5,
          })}
        />,
      );
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Changes durably accepted at 12:34. TypeDB is still catching up (applied 5 of 8). You can leave; direct database readers may see older values.',
      );
      await screen.rerender(
        <CollaborationStatus session={session({
          connection: CollaborationConnection.CONNECTED,
          persistence: CollaborationPersistence.ACCEPTED,
          lastAcceptedAt: '2026-10-08T12:34:00',
          acceptedSequence: 8, appliedSequence: 8,
        })} />,
      );
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Changes durably accepted at 12:34 and applied to TypeDB (sequence 8).',
      );
    });
  });

  Scenario('Disconnecting does not describe already accepted changes as tab-only', ({ Then }) => {
    Then('the offline warning preserves the accepted checkpoint and warns about new edits', async () => {
      const screen = await render(<CollaborationStatus session={session({
        connection: CollaborationConnection.DISCONNECTED,
        editing: CollaborationEditing.GRACE,
        persistence: CollaborationPersistence.ACCEPTED,
        disconnectedAt: 1_000, editBlockAt: 121_000,
        acceptedSequence: 8, appliedSequence: 5,
      })} now={1_000} />);
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Previously accepted changes are safe in the journal; new edits remain only in this tab until accepted.',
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
  Scenario('An unchanged TypeDB baseline needs no journal timestamp', ({ Then }) => {
    Then('the accepted baseline displays its durable TypeDB checkpoint without inventing an acceptance time', async () => {
      const screen = await render(<CollaborationStatus session={session({
        connection: CollaborationConnection.CONNECTED,
        persistence: CollaborationPersistence.ACCEPTED,
        acceptedSequence: 0,
        appliedSequence: 0,
        lastAcceptedAt: null,
      })} />);
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Current changes are durable in TypeDB (sequence 0).',
      );
      await screen.rerender(<CollaborationStatus session={session({
        connection: CollaborationConnection.DISCONNECTED,
        editing: CollaborationEditing.GRACE,
        persistence: CollaborationPersistence.ACCEPTED,
        acceptedSequence: 0, appliedSequence: 0, lastAcceptedAt: null,
        disconnectedAt: 1_000, editBlockAt: 121_000,
      })} now={1_000} />);
      await expect.element(screen.getByRole('status')).toHaveTextContent(
        'Connection interrupted. Current changes are durable in TypeDB; new edits remain only in this tab until accepted. Keep this tab open. Editing will pause in 02:00.',
      );
    });
  });
});
