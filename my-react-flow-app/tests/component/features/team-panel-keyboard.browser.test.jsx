import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { delay, http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./team-panel-keyboard.feature');

const ADMIN_ID = 'user-admin';
const TEAM_A = { team_id: 'team-a', name: 'Music Curators' };
const TEAM_B = { team_id: 'team-b', name: 'Culinary Editors' };
const TEAM_C = { team_id: 'team-c', name: 'Quality Circle' };

const admin = { user_id: ADMIN_ID, name: 'Admin', email: 'admin@example.com', is_owner: true };
const membersByTeam = {
  [TEAM_A.team_id]: [admin, { user_id: 'user-bob', name: 'Bob de Vries', email: 'bob@example.com', is_owner: false }],
  [TEAM_B.team_id]: [admin, { user_id: 'user-carol', name: 'Carol Jansen', email: 'carol@example.com', is_owner: false }],
  [TEAM_C.team_id]: [admin],
};

/**
 * Mount the Teams panel as a signed-in admin. `slowMembers` delays one team's
 * member list, to reproduce a response that arrives after the user moved on.
 */
async function renderTeams({ initialTeamId, spies = {}, slowMembers } = {}) {
  installComponentSession({ userId: ADMIN_ID, isAdmin: true });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/admin/users', () => HttpResponse.json([
      { user_id: 'user-dana', name: 'Dana Mulder', email: 'dana@example.com', is_admin: false },
    ])),
    http.get('*/registry/teams', () => HttpResponse.json([TEAM_A, TEAM_B, TEAM_C])),
    http.get('*/registry/teams/:teamId/members', async ({ params }) => {
      if (params.teamId === slowMembers?.teamId) await delay(slowMembers.ms);
      return HttpResponse.json(membersByTeam[params.teamId] ?? []);
    }),
    http.get('*/registry/teams/:teamId/invitations', () => HttpResponse.json([])),
    http.post('*/registry/teams/:teamId/invitations', async ({ params, request }) => {
      spies.invite?.({ teamId: params.teamId, body: await request.json() });
      return HttpResponse.json({ invitation_id: 'inv-new', status: 'pending' });
    }),
    http.patch('*/registry/teams/:teamId', async ({ params, request }) => {
      spies.rename?.({ teamId: params.teamId, body: await request.json() });
      return HttpResponse.json({ team_id: params.teamId, name: 'renamed' });
    }),
    http.post('*/registry/teams/:teamId/members', async ({ params, request }) => {
      spies.addMember?.({ teamId: params.teamId, body: await request.json() });
      return HttpResponse.json({});
    }),
  );
  const screen = await render(<ManagementShell initialPanel="teams" initialTeamId={initialTeamId} />);
  await expect.element(screen.getByTestId('team-detail-name')).toBeVisible();
  // A slow team must still be loading when the test moves on, so do not wait.
  if (!slowMembers) await expectDetailLoaded(screen);
  return screen;
}

// Every team lists the admin as a member, so the admin row appears once the
// open team's members and invitations have arrived. Waiting for it keeps those
// requests inside the test that started them; a request still in flight when
// the test ends is reported as unexpected by the next one.
async function expectDetailLoaded(screen) {
  await expect.element(screen.getByTestId('team-member-user-admin')).toBeVisible();
  await expect.element(screen.getByTestId('team-invitations-empty')).toBeVisible();
}

const teamRow = (screen, team) => screen.getByTestId(`teams-select-${team.name}`);

async function expectOpenTeam(screen, team) {
  await expect.element(teamRow(screen, team)).toHaveAttribute('aria-current', 'true');
  await expect.element(screen.getByTestId('team-detail-name')).toHaveTextContent(team.name);
  expect(document.activeElement).toBe(teamRow(screen, team).element());
  await expectDetailLoaded(screen);
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Tab enters the team list once, on the open team', ({ Then }) => {
    Then("Tab moves from New team to the open team and from there straight to the team's first action", async () => {
      const screen = await renderTeams({ initialTeamId: TEAM_B.team_id });
      await expect.element(screen.getByTestId('team-detail-name')).toHaveTextContent(TEAM_B.name);

      screen.getByTestId('teams-create-button').element().focus();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(teamRow(screen, TEAM_B).element());

      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(screen.getByTestId('team-delete-button').element());
    });
  });

  Scenario('Arrow keys, Home and End move through the teams', ({ Then }) => {
    Then('arrow keys select the next and previous team, and Home and End jump to the first and last', async () => {
      const screen = await renderTeams();
      teamRow(screen, TEAM_A).element().focus();

      await userEvent.keyboard('{ArrowDown}');
      await expectOpenTeam(screen, TEAM_B);
      await userEvent.keyboard('{ArrowUp}');
      await expectOpenTeam(screen, TEAM_A);
      await userEvent.keyboard('{End}');
      await expectOpenTeam(screen, TEAM_C);
      await userEvent.keyboard('{Home}');
      await expectOpenTeam(screen, TEAM_A);
      await userEvent.keyboard('{ArrowUp}');
      await expectOpenTeam(screen, TEAM_C);
    });
  });

  Scenario("A late answer for the previous team never replaces the open team's members", ({ Then }) => {
    Then('after arrowing past a slow-loading team, the member list belongs to the team now open', async () => {
      const screen = await renderTeams({ slowMembers: { teamId: TEAM_A.team_id, ms: 600 } });
      teamRow(screen, TEAM_A).element().focus();
      await userEvent.keyboard('{ArrowDown}');
      await expect.element(screen.getByTestId('team-member-user-carol')).toBeVisible();

      // Outlast the slow response for the team we left.
      await new Promise((resolve) => setTimeout(resolve, 800));
      await expect.element(screen.getByTestId('team-detail-name')).toHaveTextContent(TEAM_B.name);
      await expect.element(screen.getByTestId('team-member-user-carol')).toBeVisible();
      await expect.element(screen.getByTestId('team-member-user-bob')).not.toBeInTheDocument();
    });
  });

  Scenario('Enter in the invite field sends the invitation', ({ Then }) => {
    Then('typing an address and pressing Enter invites it and clears the field', async () => {
      const calls = [];
      const screen = await renderTeams({ spies: { invite: (call) => calls.push(call) } });
      await screen.getByTestId('team-invite-email-input').fill('eve@example.com');
      await userEvent.keyboard('{Enter}');

      await expect.poll(() => calls).toHaveLength(1);
      expect(calls[0]).toEqual({ teamId: TEAM_A.team_id, body: { email: 'eve@example.com' } });
      await expect.element(screen.getByTestId('team-invite-email-input')).toHaveValue('');
      // Inviting reloads the team's details; the button stays busy until then.
      await expect.element(screen.getByTestId('team-invite-submit')).not.toHaveAttribute('aria-disabled');
    });
  });

  Scenario('An empty invitation says what is missing', ({ Then }) => {
    Then('the Invite button can be reached with Tab, and using it with no address explains why nothing was sent', async () => {
      const calls = [];
      const screen = await renderTeams({ spies: { invite: (call) => calls.push(call) } });
      const input = screen.getByTestId('team-invite-email-input');
      input.element().focus();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(screen.getByTestId('team-invite-submit').element());

      await userEvent.keyboard('{Enter}');
      await expect.element(input).toHaveAttribute('aria-invalid', 'true');
      await expect.element(input).toHaveAccessibleDescription('Enter an email address to invite.');
      expect(calls).toHaveLength(0);
    });
  });

  Scenario('Enter in the team name field renames the team', ({ Then }) => {
    Then('editing the name and pressing Enter renames the open team', async () => {
      const calls = [];
      const screen = await renderTeams({ initialTeamId: TEAM_C.team_id, spies: { rename: (call) => calls.push(call) } });
      await expect.element(screen.getByTestId('team-rename-input')).toHaveValue(TEAM_C.name);
      await screen.getByTestId('team-rename-input').fill('Quality Council');
      await userEvent.keyboard('{Enter}');

      await expect.poll(() => calls).toHaveLength(1);
      expect(calls[0]).toEqual({ teamId: TEAM_C.team_id, body: { name: 'Quality Council' } });
      // Renaming reloads the team list; the button stays busy until then.
      await expect.element(screen.getByTestId('team-rename-submit')).not.toHaveAttribute('aria-disabled');
    });
  });

  Scenario('Adding a member without choosing one says what is missing', ({ Then }) => {
    Then('the Add button can be reached with Tab, and using it with no user chosen explains why nothing was added', async () => {
      const calls = [];
      const screen = await renderTeams({ spies: { addMember: (call) => calls.push(call) } });
      const picker = screen.getByRole('combobox', { name: 'Add existing user' });
      picker.element().focus();
      await userEvent.keyboard('{Tab}');
      const add = screen.getByRole('button', { name: 'Add', exact: true });
      expect(document.activeElement).toBe(add.element());

      await userEvent.keyboard('{Enter}');
      await expect.element(picker).toHaveAttribute('aria-invalid', 'true');
      await expect.element(picker).toHaveAccessibleDescription('Choose a user to add.');
      expect(calls).toHaveLength(0);
    });
  });

  Scenario('Creating a team without a name says what is missing', ({ Then }) => {
    Then('the Create team button can be reached with Tab, and using it with no name explains why nothing was created', async () => {
      const calls = [];
      mswWorker.use(http.post('*/registry/teams', () => {
        calls.push('create');
        return HttpResponse.json({ team_id: 'team-new', name: 'New' });
      }));
      const screen = await renderTeams();
      await screen.getByTestId('teams-create-button').click();
      const input = screen.getByTestId('teams-create-name-input');
      await expect.element(input).toBeVisible();
      input.element().focus();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(screen.getByTestId('teams-create-submit').element());

      await userEvent.keyboard('{Enter}');
      await expect.element(input).toHaveAttribute('aria-invalid', 'true');
      await expect.element(input).toHaveAccessibleDescription('Enter a team name.');
      expect(calls).toHaveLength(0);
    });
  });
});
