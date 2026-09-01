import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { IdentityPanel } from '@/components/IdentityPanel';
import { setCachedKnowledgebaseAccess } from '@/utils/knowledgebaseAccessCache';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../setup';

const feature = await loadFeature('./identity-switcher.feature');
const oldGroups = [{ team_id: 'team-a', team_name: 'Curators', admin_context: false, knowledgebases: [
  { kb_id: 'kb-a', slug: 'music', name: 'Music', schema_name: 'music' },
] }];
const newGroups = [{ team_id: 'team-b', team_name: 'Researchers', admin_context: false, knowledgebases: [
  { kb_id: 'kb-b', slug: 'demand', name: 'Demand', schema_name: 'demand' },
] }];

async function renderIdentity(groups = oldGroups) {
  installComponentSession({ userId: 'user-admin' });
  mswWorker.use(http.get('*/registry/knowledgebases/my-access', () => HttpResponse.json(groups)));
  return render(<IdentityPanel
    kbName="Music" teamName="Curators" currentKbSlug="music" currentTeamId="team-a"
    username="Admin" currentUser={{ name: 'Admin', color: '#14B8A6' }} otherUsers={[]}
  />);
}

async function hoverHighlight(screen, testId) {
  const trigger = screen.getByTestId('identity-kb-switch-trigger').element();
  const hoveredHalf = screen.getByTestId(testId);
  await hoveredHalf.hover();
  expect(hoveredHalf.element().matches(':hover')).toBe(true);
  expect(trigger.matches(':hover')).toBe(true);
  expect(trigger.querySelectorAll('button')).toHaveLength(2);
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Hovering the knowledge base half highlights the combined trigger', ({ Then }) => {
    Then('the knowledge base half produces a combined hover highlight', async () => {
      const screen = await renderIdentity();
      await hoverHighlight(screen, 'identity-kb-name');
    });
  });
  Scenario('Hovering the team half highlights the combined trigger', ({ Then }) => {
    Then('the team half produces the same combined hover highlight', async () => {
      const screen = await renderIdentity();
      await hoverHighlight(screen, 'identity-team-name');
    });
  });
  Scenario('Keyboard focus on the team half highlights the combined trigger', ({ Then }) => {
    Then('keyboard focus highlights the combined trigger', async () => {
      const screen = await renderIdentity();
      const trigger = screen.getByTestId('identity-kb-switch-trigger').element();
      const team = screen.getByTestId('identity-team-name').element();
      team.focus();
      expect(document.activeElement).toBe(team);
      expect(trigger.matches(':focus-within')).toBe(true);
    });
  });
  Scenario('Both halves keep distinct accessible names and open the same menu', ({ Then }) => {
    Then('both named halves open the same single popover', async () => {
      const screen = await renderIdentity();
      const kb = screen.getByRole('button', { name: /Knowledge base: Music/ });
      const team = screen.getByRole('button', { name: /Team: Curators/ });
      await kb.click();
      await expect.element(screen.getByTestId('identity-switch-popover')).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await expect.element(screen.getByTestId('identity-switch-popover')).not.toBeInTheDocument();
      await team.click();
      await expect.element(screen.getByTestId('identity-switch-popover')).toBeVisible();
      expect(document.querySelectorAll('[data-testid="identity-switch-popover"]')).toHaveLength(1);
    });
  });
  Scenario('The switcher menu mirrors the knowledge base and team panel as a table', ({ Then }) => {
    Then('the menu renders exact knowledgebase and team cells in a table', async () => {
      const screen = await renderIdentity();
      await screen.getByTestId('identity-kb-name').click();
      const table = screen.getByRole('table', { name: 'Knowledge base and team choices' });
      await expect.element(table.getByText('Music', { exact: true })).toBeVisible();
      await expect.element(table.getByText('Curators', { exact: true })).toBeVisible();
    });
  });
  Scenario('Reopening the switcher shows cached knowledgebases before the refresh resolves', ({ Then }) => {
    Then('cached choices render on the first request-gated frame', async () => {
      const screen = await renderIdentity(newGroups);
      setCachedKnowledgebaseAccess('user-admin', oldGroups);
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      mswWorker.use(http.get('*/registry/knowledgebases/my-access', async () => { await gate; return HttpResponse.json(newGroups); }));
      await screen.getByTestId('identity-kb-name').click();
      await expect.element(screen.getByTestId('identity-switch-option-team')).toHaveTextContent('Curators');
      release();
    });
  });
  Scenario('A successful background refresh updates the switcher without closing it', ({ Then }) => {
    Then('a successful refresh replaces cached choices in the open popover', async () => {
      const screen = await renderIdentity(newGroups);
      setCachedKnowledgebaseAccess('user-admin', oldGroups);
      await screen.getByTestId('identity-kb-name').click();
      await expect.element(screen.getByText('Demand', { exact: true })).toBeVisible();
      await expect.element(screen.getByTestId('identity-switch-popover')).toBeVisible();
    });
  });
  Scenario('A failed background refresh keeps the cached choices usable', ({ Then }) => {
    Then('a failed refresh preserves an enabled cached choice and reports the refresh error', async () => {
      const screen = await renderIdentity(oldGroups);
      setCachedKnowledgebaseAccess('user-admin', oldGroups);
      mswWorker.use(http.get('*/registry/knowledgebases/my-access', () => HttpResponse.json({ detail: 'down' }, { status: 503 })));
      await screen.getByTestId('identity-kb-name').click();
      await expect.element(screen.getByTestId('identity-switch-refresh-error')).toBeVisible();
      await expect.element(screen.getByTestId('identity-switch-option-team')).toBeEnabled();
    });
  });
});
