import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';

import { AcceptInvitationScreen } from '@/components/AcceptInvitationScreen';

test('a new invitee must create a password before accepting', async () => {
  const onSubmit = vi.fn();
  const screen = await render(
    <AcceptInvitationScreen
      preview={{
        account_exists: false,
        email: 'invitee@example.com',
        inviter_name: 'Team Owner',
        team_name: 'Research',
      }}
      onSubmit={onSubmit}
    />,
  );

  await expect.element(screen.getByTestId('accept-invitation-password-input')).toBeVisible();
  await expect.element(screen.getByTestId('accept-invitation-confirm-input')).toBeVisible();

  await screen.getByRole('button', { name: 'Accept invitation' }).click();

  await expect.element(screen.getByRole('alert')).toHaveTextContent(
    'Password must be at least 8 characters.',
  );
  expect(onSubmit).not.toHaveBeenCalled();
});
