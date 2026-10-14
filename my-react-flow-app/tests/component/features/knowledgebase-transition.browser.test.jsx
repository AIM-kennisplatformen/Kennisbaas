import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore } from 'jotai';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { KnowledgebaseTransitionModal } from '@/components/KnowledgebaseTransitionModal';
import { knowledgebaseTransitionAtom } from '@/store/knowledgebaseTransitionAtom';

const feature = await loadFeature('./knowledgebase-transition.feature');

async function renderTransition(phase) {
  const store = createStore();
  store.set(knowledgebaseTransitionAtom, {
    requestId: 1, kbSlug: 'demand', teamId: 'team-b', phase,
    error: 'Your latest edits are not durably accepted yet.',
  });
  const screen = await render(
    <Provider store={store}>
      <button>Current view action</button>
      <KnowledgebaseTransitionModal />
    </Provider>,
  );
  return { store, screen };
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('A transition cannot be dismissed while its destination is loading', ({ Then }) => {
    Then('the wait dialog blocks interaction and cannot be dismissed with Escape', async () => {
      const { screen } = await renderTransition('applying');
      const dialog = page.getByRole('dialog', { name: 'Please wait a moment' });
      await expect.element(dialog).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await expect.element(dialog).toBeVisible();
      expect(document.activeElement.closest('[role="dialog"]')).not.toBeNull();
      expect(screen.getByText('Current view action').element().closest('[aria-hidden="true"]')).not.toBeNull();
      expect(dialog.element().querySelectorAll('button')).toHaveLength(0);
    });
  });
  Scenario('Failed entry returns control to the unchanged current view', ({ Then }) => {
    Then('dismissing a failed entry restores interaction with the unchanged current view', async () => {
      const { screen } = await renderTransition('error');
      await page.getByRole('button', { name: 'Return to your current view' }).click();
      await expect.element(page.getByTestId('knowledgebase-transition-modal')).not.toBeInTheDocument();
      const action = screen.getByRole('button', { name: 'Current view action' });
      await action.click();
      expect(document.activeElement).toBe(action.element());
    });
  });
});
