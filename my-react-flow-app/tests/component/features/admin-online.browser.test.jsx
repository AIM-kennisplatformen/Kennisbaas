import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';

import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./admin-online.feature');

const CHECKED_AT = '2026-11-12T10:10:00Z';
const ONLINE = {
  checked_at: CHECKED_AT,
  knowledgebases: [
    {
      kb_slug: 'jazz-archive',
      name: 'Jazz Archive',
      last_change_at: '2026-11-12T10:09:00Z',
      editors: [
        // One person with two tabs open is one person.
        { name: 'Mona Member', connected_at: '2026-11-12T10:00:00Z', last_change_at: '2026-11-12T10:09:00Z' },
        { name: 'Mona Member', connected_at: '2026-11-12T10:04:00Z', last_change_at: null },
        { name: 'Bob de Vries', connected_at: '2026-11-12T09:58:00Z', last_change_at: null },
      ],
    },
    {
      kb_slug: 'retired-kb',
      name: null,
      last_change_at: null,
      editors: [{ name: 'Bob de Vries', connected_at: '2026-11-12T10:07:00Z', last_change_at: null }],
    },
  ],
};

async function renderOnline({ online, status = 200, isAdmin = true } = {}) {
  installComponentSession({ isAdmin });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: isAdmin,
    })),
    http.get('*/registry/teams', () => HttpResponse.json([])),
    http.get('*/admin/online', () => (status === 200
      ? HttpResponse.json(online)
      : HttpResponse.json({ detail: 'The collaboration server did not answer, so it is unknown who is online.' }, { status }))),
  );
  return render(<ManagementShell initialPanel={isAdmin ? 'online' : 'teams'} />);
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('The Online tab lists each open knowledge base with the people editing it', ({ Then }) => {
    Then('an admin opening the Online tab sees each open knowledge base with its editors and their last edit', async () => {
      const screen = await renderOnline({ online: ONLINE });

      await expect.element(screen.getByRole('tab', { name: 'Online', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect.element(screen.getByTestId('online-summary'))
        .toHaveTextContent('2 people have 2 knowledge bases open. A deploy now disconnects them.');

      const jazz = screen.getByTestId('online-kb-jazz-archive');
      await expect.element(jazz.getByRole('heading')).toHaveTextContent('Jazz Archive');
      await expect.element(jazz.getByTestId('online-editor-Mona Member'))
        .toHaveTextContent('Mona Member2 tabsOpen for 10 min · last edit 1 min ago');
      await expect.element(jazz.getByTestId('online-editor-Bob de Vries'))
        .toHaveTextContent('Bob de VriesOpen for 12 min · no edits yet');

      // A room whose knowledge base is no longer registered still shows up.
      await expect.element(screen.getByTestId('online-kb-retired-kb').getByRole('heading'))
        .toHaveTextContent('retired-kb');
    });
  });

  Scenario('Nobody online tells the admin a deploy interrupts nobody', ({ Then }) => {
    Then('an admin with nobody online is told that a deploy now interrupts nobody', async () => {
      const screen = await renderOnline({ online: { checked_at: CHECKED_AT, knowledgebases: [] } });

      await expect.element(screen.getByTestId('online-summary'))
        .toHaveTextContent('Nobody has a knowledge base open. A deploy now interrupts nobody.');
    });
  });

  Scenario('An unanswered collaboration server is not shown as nobody online', ({ Then }) => {
    Then('an admin is told the online status is unknown when the collaboration server does not answer', async () => {
      const screen = await renderOnline({ status: 503 });

      await expect.element(screen.getByRole('alert'))
        .toHaveTextContent('It is unknown who is online: the collaboration server did not answer.');
      await expect.element(screen.getByTestId('online-summary')).not.toBeInTheDocument();
    });
  });

  Scenario("Members do not get the Online tab", ({ Then }) => {
    Then("a member's management drawer offers no Online tab", async () => {
      const screen = await renderOnline({ isAdmin: false });

      await expect.element(screen.getByRole('tab', { name: 'Teams', exact: true })).toBeVisible();
      await expect.element(screen.getByRole('tab', { name: 'Online', exact: true })).not.toBeInTheDocument();
    });
  });
});
