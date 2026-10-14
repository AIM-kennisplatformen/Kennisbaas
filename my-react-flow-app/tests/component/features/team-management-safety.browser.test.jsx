import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';

import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./team-management-safety.feature');

const ADMIN_ID = 'user-admin';
const TEAM_A = { team_id: 'team-a', name: 'Music Curators' };
const TEAM_B = { team_id: 'team-b', name: 'Culinary Editors' };

const soleOwner = [
  { user_id: ADMIN_ID, name: 'Admin', email: 'admin@example.com', is_owner: true },
  { user_id: 'user-bob', name: 'Bob de Vries', email: 'bob@example.com', is_owner: false },
];
const coOwned = [
  { user_id: ADMIN_ID, name: 'Admin', email: 'admin@example.com', is_owner: true },
  { user_id: 'user-nadia', name: 'Nadia Sistema', email: 'nadia@example.com', is_owner: true },
];

/**
 * Mount the Teams panel with a stubbed registry. `members` is keyed by team id
 * so a scenario can give each team a different membership shape.
 */
async function renderTeams({ initialTeamId, members = {}, spies = {} } = {}) {
  installComponentSession({ userId: ADMIN_ID, isAdmin: true });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/admin/users', () => HttpResponse.json([])),
    http.get('*/registry/teams', () => HttpResponse.json([TEAM_A, TEAM_B])),
    http.get('*/registry/teams/:teamId/members', ({ params }) => HttpResponse.json(
      members[params.teamId] ?? soleOwner,
    )),
    http.get('*/registry/teams/:teamId/invitations', () => HttpResponse.json([])),
    http.patch('*/registry/teams/:teamId', async ({ params, request }) => {
      spies.rename?.({ teamId: params.teamId, body: await request.json() });
      return HttpResponse.json({ ...TEAM_A, team_id: params.teamId });
    }),
    http.delete('*/registry/teams/:teamId/members/:userId', ({ params }) => {
      spies.remove?.({ teamId: params.teamId, userId: params.userId });
      return new HttpResponse(null, { status: 204 });
    }),
    http.post('*/registry/teams/:teamId/owners', async ({ params, request }) => {
      spies.setOwner?.({ teamId: params.teamId, body: await request.json() });
      return HttpResponse.json({ user_id: ADMIN_ID, is_owner: false });
    }),
  );

  const screen = await render(<ManagementShell initialPanel="teams" initialTeamId={initialTeamId} />);
  // The panel is ready once a team detail heading has resolved.
  await expect.element(screen.getByTestId('team-detail-name')).toBeVisible();
  return screen;
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('The rename field carries the selected team even when the selection arrives from the URL', ({ Then }) => {
    Then('a team selected by the URL shows its own name in the rename field', async () => {
      const screen = await renderTeams({ initialTeamId: TEAM_B.team_id });
      await expect.element(screen.getByTestId('team-detail-name')).toHaveTextContent(TEAM_B.name);
      await expect.element(screen.getByTestId('team-rename-input')).toHaveValue(TEAM_B.name);
    });
  });

  Scenario('Switching teams moves the rename field to the newly selected team', ({ Then }) => {
    Then("selecting a second team replaces the rename field with that team's name", async () => {
      const screen = await renderTeams();
      await screen.getByTestId(`teams-select-${TEAM_B.name}`).click();
      await expect.element(screen.getByTestId('team-detail-name')).toHaveTextContent(TEAM_B.name);
      await expect.element(screen.getByTestId('team-rename-input')).toHaveValue(TEAM_B.name);
    });
  });

  Scenario('Renaming submits the name of the team currently on screen', ({ Then }) => {
    Then("renaming the URL-selected team submits that team's identifier and its edited name", async () => {
      const calls = [];
      const screen = await renderTeams({
        initialTeamId: TEAM_B.team_id,
        spies: { rename: (call) => calls.push(call) },
      });
      await screen.getByTestId('team-rename-input').fill('Culinary Editors Renamed');
      await screen.getByTestId('team-rename-submit').click();
      await expect.poll(() => calls).toHaveLength(1);
      expect(calls[0].teamId).toBe(TEAM_B.team_id);
      expect(calls[0].body.name).toBe('Culinary Editors Renamed');
      // The rename reloads the team list; let it finish inside this scenario.
      await expect.element(screen.getByTestId('team-rename-submit')).not.toHaveAttribute('aria-disabled');
    });
  });

  Scenario('The last owner cannot demote themselves', ({ Then }) => {
    Then('a sole owner is offered no control that would leave the team without an owner', async () => {
      const screen = await renderTeams({ members: { [TEAM_A.team_id]: soleOwner } });
      await expect.element(screen.getByTestId(`team-member-${ADMIN_ID}`)).toBeVisible();
      await expect.element(
        screen.getByTestId(`team-member-${ADMIN_ID}`).getByRole('button', { name: 'Make member' }),
      ).not.toBeInTheDocument();
    });
  });

  Scenario('An owner with a co-owner can still step down', ({ Then }) => {
    Then('a co-owned team offers the signed-in owner a demotion control', async () => {
      const screen = await renderTeams({ members: { [TEAM_A.team_id]: coOwned } });
      await expect.element(
        screen.getByTestId(`team-member-${ADMIN_ID}`).getByRole('button', { name: 'Make member' }),
      ).toBeVisible();
    });
  });

  Scenario('Removing a member requires confirmation and names the person', ({ Then }) => {
    Then('removing a member asks for confirmation naming that member before any request', async () => {
      const calls = [];
      const screen = await renderTeams({ spies: { remove: (call) => calls.push(call) } });
      await screen.getByTestId('team-remove-member-user-bob').click();

      const dialog = screen.getByTestId('team-remove-member-dialog');
      await expect.element(dialog).toBeVisible();
      await expect.element(dialog).toHaveTextContent('Bob de Vries');
      expect(calls).toHaveLength(0);

      await screen.getByTestId('team-remove-member-confirm').click();
      await expect.poll(() => calls).toHaveLength(1);
      expect(calls[0]).toEqual({ teamId: TEAM_A.team_id, userId: 'user-bob' });
      // The dialog closes only after the member list has been reloaded.
      await expect.element(dialog).not.toBeInTheDocument();
    });
  });

  Scenario('Cancelling the removal confirmation leaves the member in place', ({ Then }) => {
    Then('dismissing the removal confirmation sends no request and keeps the member listed', async () => {
      const calls = [];
      const screen = await renderTeams({ spies: { remove: (call) => calls.push(call) } });
      await screen.getByTestId('team-remove-member-user-bob').click();
      await screen.getByTestId('team-remove-member-cancel').click();

      await expect.element(screen.getByTestId('team-remove-member-dialog')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('team-member-user-bob')).toBeVisible();
      expect(calls).toHaveLength(0);
    });
  });
});
