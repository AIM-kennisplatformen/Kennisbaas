import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { CollaborationStatus } from '@/components/CollaborationStatus';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { readGraphRecord } from '@/yjs/graphRecords';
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
    Then('the countdown advances without restarting the warning or repeating its announcement', async () => {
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

      const warning = screen.getByRole('alert');
      await expect.element(warning).toHaveTextContent('02:00');
      const element = warning.element();
      const announcement = element.getAttribute('aria-label');
      const animation = element.getAnimations()[0];
      expect(animation).toBeDefined();
      animation.pause();
      await screen.rerender(<CollaborationStatus session={session({
        connection: CollaborationConnection.DISCONNECTED,
        editing: CollaborationEditing.GRACE,
        disconnectedAt: 1_000,
        editBlockAt: 121_000,
      })} now={2_000} />);
      await expect.element(warning).toHaveTextContent('01:59');
      expect(warning.element()).toBe(element);
      expect(element.getAnimations()[0]).toBe(animation);
      expect(element.getAttribute('aria-label')).toBe(announcement);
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
      const originalTitle = readGraphRecord(ydoc.getMap('entities').get('entity-a')).label;
      await screen.getByTestId('rf__node-entity-a').dblClick();
      const renameInput = screen.getByLabelText(`Rename ${originalTitle}`);
      await renameInput.fill('Blocked title');
      expect(readGraphRecord(ydoc.getMap('entities').get('entity-a')).label).toBe(originalTitle);

      await userEvent.keyboard('{Escape}');
      await userEvent.keyboard('{Shift>}');
      await screen.getByTestId('rf__node-entity-a').click();
      await userEvent.keyboard('{/Shift}');
      await expect.poll(() => screen.getByTestId('rf__node-entity-a').element().classList.contains('selected')).toBe(true);
      screen.getByTestId('rf__node-entity-a').element().focus();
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
      await expect.poll(() => onNavigate.mock.calls).toContainEqual(['entity-b']);

      await screen.getByTestId('rf__node-entity-a').click();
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

  Scenario('Accepted changes look saved while the database catches up', ({ Then }) => {
    Then('the saved status keeps the acceptance time before and after database application', async () => {
      const accepted = session({
        connection: CollaborationConnection.CONNECTED,
        persistence: CollaborationPersistence.ACCEPTED,
        lastAcceptedAt: '2026-10-08T12:34:00',
        acceptedSequence: 8,
        appliedSequence: 5,
      });
      const screen = await render(<CollaborationStatus session={accepted} />);
      const status = screen.getByRole('status');
      await expect.element(status).toHaveTextContent('12:34');
      const savedText = status.element().textContent;
      await screen.rerender(<CollaborationStatus session={{ ...accepted, appliedSequence: 8 }} />);
      await expect.element(status).toHaveTextContent(savedText);
      await expect.element(status).not.toHaveTextContent(/\b\d+ of \d+\b/);
    });
  });

  Scenario('Connection warnings stay above dialogs without stealing focus', ({ Then }) => {
    Then('a connection warning remains in front of an open dialog and preserves its focused control', async () => {
      const dialog = await render(
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Inspect graph</DialogTitle>
            <button>Keep inspecting</button>
          </DialogContent>
        </Dialog>,
      );
      await dialog.getByRole('button', { name: 'Keep inspecting' }).click();
      const focused = document.activeElement;
      const screen = await render(<CollaborationStatus session={session({
        connection: CollaborationConnection.DISCONNECTED,
        editing: CollaborationEditing.GRACE,
        persistence: CollaborationPersistence.ACCEPTED,
        disconnectedAt: 1_000, editBlockAt: 121_000,
        acceptedSequence: 8, appliedSequence: 5,
      })} now={1_000} />);
      const warning = screen.getByRole('alert');
      await expect.element(warning).toHaveTextContent('02:00');
      const element = warning.element();
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
      const bounds = element.getBoundingClientRect();
      expect(element.contains(document.elementFromPoint(bounds.left + 8, bounds.top + 8))).toBe(true);
      expect(document.activeElement).toBe(focused);
    });
  });

  Scenario('A changed room generation reports discarded unconfirmed edits', ({ Then }) => {
    Then('the status alerts that the current server version replaced the disconnected session', async () => {
      const screen = await render(
        <CollaborationStatus
          session={session({
            connection: CollaborationConnection.CONNECTED,
            persistence: CollaborationPersistence.FAILED,
          })}
        />,
      );
      const warning = screen.getByRole('alert');
      const failureText = warning.element().textContent;
      const discarded = session({
        connection: CollaborationConnection.CONNECTED,
        persistence: CollaborationPersistence.ACCEPTED,
        lastAcceptedAt: '2026-10-08T12:34:00',
        acceptedSequence: 8,
        appliedSequence: 8,
        discardedUnconfirmedChanges: true,
      });
      await screen.rerender(<CollaborationStatus session={discarded} />);
      await expect.element(warning.element().querySelector('svg')).toBeVisible();
      await expect.element(warning).not.toHaveTextContent(/\b\d{2}:\d{2}\b/);
      await expect.element(warning).toHaveTextContent(/\bchanges\b.*\blost\b/i);
      await expect.element(warning).not.toHaveTextContent(failureText);
      const discardedText = warning.element().textContent;
      await screen.rerender(<CollaborationStatus session={{
        ...discarded,
        persistence: CollaborationPersistence.FAILED,
      }} />);
      await expect.element(warning).toHaveTextContent(discardedText);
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
      await expect.element(screen.getByRole('status')).not.toHaveTextContent(/\b\d{2}:\d{2}\b/);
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
