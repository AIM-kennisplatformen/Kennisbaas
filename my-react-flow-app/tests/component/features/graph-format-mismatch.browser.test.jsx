import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import { CollaborationStartupScreen } from '@/App';
import { StartupErrorKind, StartupState } from '@/hooks/useYjsProvider';

const feature = await loadFeature('./graph-format-mismatch.feature');
let screen;

async function mismatch(hasUnconfirmedChanges) {
  screen = await render(<CollaborationStartupScreen
    startupState={StartupState.ERROR}
    error={{ kind: StartupErrorKind.GRAPH_FORMAT_MISMATCH, hasUnconfirmedChanges }}
    onRetry={() => { throw new Error('A format mismatch cannot be retried'); }}
  />);
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => { await cleanup(); });
  Scenario('An incompatible graph explains how to reopen safely', ({ Given, Then }) => {
    Given('the collaborative graph reports an incompatible record format', () => mismatch(false));
    Then('the startup screen requires a refresh or update and offers no retry', async () => {
      await expect.element(screen.getByRole('heading', { name: 'This graph needs a newer app version.' })).toBeVisible();
      await expect.element(screen.getByText('Refresh or update the app before opening this graph. Editing is paused to protect your data.', { exact: true })).toBeVisible();
      await expect.element(screen.getByRole('button', { name: 'Try again', exact: true })).not.toBeInTheDocument();
    });
  });
  Scenario('An incompatible graph does not claim local edits were saved', ({ Given, Then }) => {
    Given('the incompatible graph still has unconfirmed local edits', () => mismatch(true));
    Then('the startup screen warns that those edits must not be assumed saved', async () => {
      await expect.element(screen.getByRole('alert')).toHaveTextContent('Your local edits are still unconfirmed. Do not assume they were saved.');
      await expect.element(screen.getByRole('button', { name: 'Try again', exact: true })).not.toBeInTheDocument();
    });
  });
});
