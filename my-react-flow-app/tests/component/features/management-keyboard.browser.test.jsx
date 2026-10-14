import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./management-keyboard.feature');

const ADMIN_ID = 'user-admin';
const USERS = [
  { user_id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', is_admin: true },
  { user_id: 'user-bob', email: 'bob@example.com', name: 'Bob de Vries', is_admin: false },
  { user_id: 'user-carol', email: 'carol@example.com', name: 'Carol Jansen', is_admin: false },
];
const DEMAND = { kb_id: 'kb-demand', slug: 'demand-research', name: 'Demand Research', schema_name: 'demand' };
const MUSIC = { kb_id: 'kb-music', slug: 'jazz-archive', name: 'Jazz Archive', schema_name: 'music' };

function installAdmin(spies = {}) {
  installComponentSession({ userId: ADMIN_ID, isAdmin: true });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/admin/users', () => HttpResponse.json(USERS)),
    http.post('*/admin/users', () => {
      spies.createUser?.();
      return HttpResponse.json({});
    }),
    http.get('*/schema/catalog', () => HttpResponse.json({
      schemas: [{ schema_name: 'demand', label: 'Demand' }, { schema_name: 'music', label: 'Music' }],
    })),
    http.get('*/registry/knowledgebases', () => HttpResponse.json([DEMAND, MUSIC])),
    http.post('*/registry/knowledgebases', () => {
      spies.createKb?.();
      return HttpResponse.json(DEMAND);
    }),
    http.patch('*/registry/knowledgebases/:kbId', async ({ params, request }) => {
      spies.renameKb?.({ kbId: params.kbId, body: await request.json() });
      return HttpResponse.json({ ...MUSIC, name: 'renamed' });
    }),
    http.get('*/registry/teams', () => HttpResponse.json([{ team_id: 'team-a', name: 'Curators' }])),
    http.get('*/registry/knowledgebases/:kbId/teams', () => HttpResponse.json([])),
    http.get('*/registry/knowledgebases/:kbId/subsets', () => HttpResponse.json({
      field_name: 'domain', values: [{ value_id: 'v1', value: 'DataOps' }], assigned_values: [],
    })),
    http.put('*/registry/knowledgebases/:kbId/subsets', () => {
      spies.replaceSubsets?.();
      return HttpResponse.json({ field_name: 'domain', values: [], assigned_values: [] });
    }),
    http.post('*/auth/change-password', () => {
      spies.changePassword?.();
      return HttpResponse.json({});
    }),
  );
}

async function renderPanel(panel, spies) {
  installAdmin(spies);
  return render(<ManagementShell initialPanel={panel} />);
}

async function expectExplains(field, message) {
  await expect.element(field).toHaveAttribute('aria-invalid', 'true');
  await expect.element(field).toHaveAccessibleDescription(message);
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('A user is selected from the keyboard', ({ Then }) => {
    Then("Tab reaches a user's select control, and Enter shows that user's details and marks the row current", async () => {
      const screen = await renderPanel('users');
      const select = screen.getByRole('button', { name: 'Select user: bob@example.com', exact: true });
      await expect.element(select).toBeVisible();
      screen.getByRole('button', { name: 'Select user: admin@example.com', exact: true }).element().focus();
      // Past the admin row's own three actions to the next row's select control.
      await userEvent.keyboard('{Tab}{Tab}{Tab}{Tab}');
      expect(document.activeElement).toBe(select.element());

      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByTestId('admin-user-detail')).toHaveTextContent('Bob de Vries');
      await expect.element(select).toHaveAttribute('aria-current', 'true');
    });
  });

  Scenario('Deleting a user does not also select them', ({ Then }) => {
    Then('clicking a user\'s Delete button opens the confirmation and leaves the selection unchanged', async () => {
      const screen = await renderPanel('users');
      await screen.getByTestId('admin-delete-user-carol@example.com').click();
      await expect.element(screen.getByTestId('admin-delete-dialog')).toBeVisible();
      await expect.element(screen.getByTestId('admin-user-detail')).not.toBeInTheDocument();
    });
  });

  Scenario('Adding a user without an email or name says what is missing', ({ Then }) => {
    Then('the Add a user submit can be reached with Tab, and using it empty explains each missing field', async () => {
      let created = 0;
      const screen = await renderPanel('users', { createUser: () => { created += 1; } });
      await screen.getByTestId('admin-create-user-button').click();
      const admin = screen.getByTestId('admin-create-admin-checkbox');
      await expect.element(admin).toBeVisible();
      admin.element().focus();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(screen.getByTestId('admin-create-submit').element());

      await userEvent.keyboard('{Enter}');
      await expectExplains(screen.getByTestId('admin-create-email-input'), 'Enter an email address.');
      await expectExplains(screen.getByTestId('admin-create-name-input'), 'Enter a name.');
      expect(created).toBe(0);
    });
  });

  Scenario('A row action on a knowledgebase acts only on that action', ({ Then }) => {
    Then("clicking a knowledgebase's Delete button opens only the delete confirmation", async () => {
      const screen = await renderPanel('knowledgebases');
      await screen.getByTestId(`kb-delete-button-${MUSIC.slug}`).click();
      await expect.element(screen.getByTestId('kb-delete-dialog')).toBeVisible();
      await expect.element(screen.getByTestId('kb-teams-dialog')).not.toBeInTheDocument();
    });
  });

  Scenario('Enter in the knowledgebase rename field saves the name', ({ Then }) => {
    Then('editing a knowledgebase name and pressing Enter renames it', async () => {
      const calls = [];
      const screen = await renderPanel('knowledgebases', { renameKb: (call) => calls.push(call) });
      await screen.getByRole('button', { name: `Rename: ${MUSIC.name}`, exact: true }).click();
      await screen.getByTestId('kb-rename-input').fill('Jazz Library');
      await userEvent.keyboard('{Enter}');

      await expect.poll(() => calls).toHaveLength(1);
      expect(calls[0]).toEqual({ kbId: MUSIC.kb_id, body: { name: 'Jazz Library' } });
      // Renaming reloads the knowledgebase list; let that finish inside this test.
      await expect.element(screen.getByTestId('kb-rename-input')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId(`kb-row-${MUSIC.slug}`)).toBeVisible();
    });
  });

  Scenario('Creating a knowledgebase without a name says what is missing', ({ Then }) => {
    Then('the New knowledgebase submit can be reached with Tab, and using it empty explains why nothing was created', async () => {
      let created = 0;
      const screen = await renderPanel('knowledgebases', { createKb: () => { created += 1; } });
      await screen.getByTestId('kb-create-button').click();
      const schema = screen.getByTestId('kb-create-schema-select');
      await expect.element(schema).toBeVisible();
      schema.element().focus();
      await userEvent.keyboard('{Tab}{Tab}');
      expect(document.activeElement).toBe(screen.getByTestId('kb-create-submit').element());

      await userEvent.keyboard('{Enter}');
      await expectExplains(screen.getByTestId('kb-create-name-input'), 'Enter a knowledgebase name.');
      expect(created).toBe(0);
    });
  });

  Scenario('Adding an empty subset value says what is missing', ({ Then }) => {
    Then('the subset Add button can be reached with Tab, and using it empty explains why nothing was added', async () => {
      let replaced = 0;
      const screen = await renderPanel('knowledgebases', { replaceSubsets: () => { replaced += 1; } });
      await screen.getByTestId(`kb-manage-teams-${DEMAND.slug}`).click();
      const input = screen.getByTestId('kb-subset-input');
      await expect.element(input).toBeVisible();
      input.element().focus();
      await userEvent.keyboard('{Tab}');
      const add = screen.getByTestId('kb-subset-manager').getByRole('button', { name: 'Add', exact: true });
      expect(document.activeElement).toBe(add.element());

      await userEvent.keyboard('{Enter}');
      await expectExplains(input, 'Enter a subset value.');
      expect(replaced).toBe(0);
    });
  });

  Scenario('Changing a password with empty fields says what is missing', ({ Then }) => {
    Then('the Change password button can be reached with Tab, and using it empty explains why nothing was sent', async () => {
      let sent = 0;
      const screen = await renderPanel('account', { changePassword: () => { sent += 1; } });
      const confirm = screen.getByLabelText('Confirm new password');
      await expect.element(confirm).toBeVisible();
      confirm.element().focus();
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Change password', exact: true }).element(),
      );

      await userEvent.keyboard('{Enter}');
      await expect.element(screen.getByTestId('account-settings').getByRole('alert'))
        .toHaveTextContent('Enter your current password.');
      expect(sent).toBe(0);
    });
  });
});
