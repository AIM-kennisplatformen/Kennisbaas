import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';

import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./team-domain-guard.feature');

const KB = { kb_id: 'kb-demand', slug: 'demand-research', name: 'Demand Research', schema_name: 'demand' };
const REVIEWERS = { team_id: 'team-reviewers', name: 'Reviewers' };
const ENGINEERS = { team_id: 'team-engineers', name: 'Engineers' };
const CATALOG = ['DataOps', 'Responsible Data'].map((value) => ({ value_id: `v-${value}`, value }));
const REFUSAL = 'Cannot remove a domain that a team relies on as its only one (Reviewers has only Responsible Data). Give those teams another domain first.';
const NEWCOMERS = { team_id: 'team-newcomers', name: 'Newcomers' };
const ASSIGN_REFUSAL = 'Demand Research has no domain yet. Add one before assigning Newcomers: a team without one sees nothing.';
const ADD_REFUSAL = 'Unknown subset value: Data Spaces';

async function openTeamsDialog(spies = {}) {
  installComponentSession({ userId: 'user-admin', isAdmin: true });
  const assigned = {
    [REVIEWERS.team_id]: ['Responsible Data'],
    [ENGINEERS.team_id]: ['DataOps', 'Responsible Data'],
  };
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/schema/catalog', () => HttpResponse.json({ schemas: [{ schema_name: 'demand', label: 'Demand' }] })),
    http.get('*/registry/knowledgebases', () => HttpResponse.json([KB])),
    http.get('*/registry/teams', () => HttpResponse.json([REVIEWERS, ENGINEERS, NEWCOMERS])),
    http.get('*/registry/knowledgebases/:kbId/teams', () => HttpResponse.json([REVIEWERS, ENGINEERS])),
    http.post('*/registry/knowledgebases/:kbId/teams', () => {
      spies.assign?.();
      return HttpResponse.json({ detail: ASSIGN_REFUSAL }, { status: 422 });
    }),
    http.get('*/registry/knowledgebases/:kbId/subsets', () => HttpResponse.json({
      field_name: 'domain', values: CATALOG, assigned_values: [],
    })),
    http.get('*/registry/knowledgebases/:kbId/teams/:teamId/subsets', ({ params }) => HttpResponse.json({
      field_name: 'domain', values: CATALOG, assigned_values: assigned[params.teamId],
    })),
    http.put('*/registry/knowledgebases/:kbId/teams/:teamId/subsets', async ({ params, request }) => {
      const body = await request.json();
      spies.teamPut?.({ teamId: params.teamId, body });
      return HttpResponse.json({ field_name: 'domain', values: CATALOG, assigned_values: body.values });
    }),
    http.put('*/registry/knowledgebases/:kbId/subsets', async ({ request }) => {
      const body = await request.json();
      spies.catalogPut?.(body);
      const adding = body.values.length > CATALOG.length;
      return HttpResponse.json({ detail: adding ? ADD_REFUSAL : REFUSAL }, { status: 422 });
    }),
  );
  const screen = await render(<ManagementShell initialPanel="knowledgebases" />);
  await screen.getByTestId(`kb-manage-teams-${KB.slug}`).click();
  const dialog = screen.getByTestId('kb-teams-dialog');
  await expect.element(dialog).toBeVisible();
  return { screen, dialog };
}

const chip = (dialog, team, value) => dialog
  .getByTestId(`kb-team-row-${team.team_id}`)
  .getByRole('button', { name: value, exact: false });

describeFeature(feature, ({ Scenario }) => {
  Scenario("A team's only domain cannot be switched off", ({ Then }) => {
    Then('the only selected domain chip of a team explains that the team must keep one, and clicking it sends nothing', async () => {
      const calls = [];
      const { dialog } = await openTeamsDialog({ teamPut: (call) => calls.push(call) });
      const only = chip(dialog, REVIEWERS, 'Responsible Data');
      await expect.element(only).toHaveAttribute('aria-pressed', 'true');
      await expect.element(only).toHaveAttribute('aria-disabled', 'true');
      await expect.element(only).toHaveAccessibleDescription('Reviewers must keep at least one domain.');

      await only.click({ force: true });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(calls).toHaveLength(0);
      await expect.element(only).toHaveAttribute('aria-pressed', 'true');
    });
  });

  Scenario('A team with several domains can drop one', ({ Then }) => {
    Then("clicking one of a team's two selected domains sends the other as its new domains", async () => {
      const calls = [];
      const { dialog } = await openTeamsDialog({ teamPut: (call) => calls.push(call) });
      const dataOps = chip(dialog, ENGINEERS, 'DataOps');
      await expect.element(dataOps).not.toHaveAttribute('aria-disabled');
      await dataOps.click();

      await expect.poll(() => calls).toHaveLength(1);
      expect(calls[0]).toEqual({ teamId: ENGINEERS.team_id, body: { values: ['Responsible Data'] } });
      await expect.element(dataOps).toHaveAttribute('aria-pressed', 'false');
    });
  });

  Scenario('A refused domain removal is explained inside the dialog', ({ Then }) => {
    Then("removing a domain the server refuses shows the server's reason inside the dialog and keeps the domain listed", async () => {
      let attempts = 0;
      const { dialog } = await openTeamsDialog({ catalogPut: () => { attempts += 1; } });
      await dialog.getByRole('button', { name: 'Remove Responsible Data', exact: true }).click();

      await expect.poll(() => attempts).toBe(1);
      await expect.element(dialog.getByRole('alert')).toHaveTextContent(REFUSAL);
      await expect.element(
        dialog.getByRole('button', { name: 'Remove Responsible Data', exact: true }),
      ).toBeVisible();
    });
  });

  Scenario('A refused team assignment is explained inside the dialog', ({ Then }) => {
    Then("a refused assignment shows the server's reason inside the dialog and the team stays unassigned", async () => {
      let attempts = 0;
      const { dialog } = await openTeamsDialog({ assign: () => { attempts += 1; } });
      const toggle = dialog.getByTestId(`kb-team-toggle-${NEWCOMERS.team_id}`);
      await expect.element(toggle).toHaveAttribute('data-assigned', 'false');
      await toggle.click();

      await expect.poll(() => attempts).toBe(1);
      await expect.element(dialog.getByTestId('kb-teams-dialog-error')).toHaveTextContent(ASSIGN_REFUSAL);
      await expect.element(toggle).toHaveAttribute('data-assigned', 'false');
    });
  });

  Scenario('A refused domain addition is explained inside the dialog', ({ Then }) => {
    Then("a refused addition shows the server's reason inside the dialog and keeps the draft", async () => {
      const sent = [];
      const { dialog } = await openTeamsDialog({ catalogPut: (body) => sent.push(body) });
      const draft = dialog.getByRole('textbox', { name: 'New subset value', exact: true });
      await draft.fill('Data Spaces');
      await dialog.getByRole('button', { name: 'Add', exact: true }).click();

      await expect.poll(() => sent).toHaveLength(1);
      expect(sent[0]).toEqual({ values: ['DataOps', 'Responsible Data', 'Data Spaces'] });
      await expect.element(dialog.getByTestId('kb-teams-dialog-error')).toHaveTextContent(ADD_REFUSAL);
      await expect.element(draft).toHaveValue('Data Spaces');
    });
  });
});
