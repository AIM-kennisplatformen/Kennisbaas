import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';

import { mswWorker } from './msw-worker';
import { LoginPage } from '@/pages/LoginPage';
import { IdentityPanel } from '@/components/IdentityPanel';
import { FloatingButtonBar } from '@/components/FloatingButtonBar';
import { CMD_NAV_DESELECT_ALL, CMD_NAV_CLOSE_DETAIL_PANEL } from '@/commands';
import {
  installComponentSession,
  ManagementShell,
  PasswordShell,
} from './renderers/render-management-shell';


afterEach(() => {
  window.localStorage.clear();
});

test('management drawer exposes exact admin tabs and changes panels through visible controls', async () => {
  installComponentSession();
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/registry/teams', () => HttpResponse.json([])),
    http.get('*/admin/users', () => HttpResponse.json([
      { user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true },
    ])),
  );
  const screen = await render(<ManagementShell initialPanel="account" />);
  await expect.element(screen.getByRole('tab', { name: 'Account', exact: true })).toHaveAttribute('aria-selected', 'true');
  await screen.getByRole('tab', { name: 'Teams', exact: true }).click();
  await expect.element(screen.getByRole('tab', { name: 'Teams', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect.element(screen.getByTestId('management-drawer')).toBeVisible();
});

test('password mismatch performs no reset or invite submission', async () => {
  const onSubmit = vi.fn();
  const screen = await render(<PasswordShell onSubmit={onSubmit} />);
  await screen.getByLabelText('New password').fill('new-password-one');
  await screen.getByLabelText('Confirm password').fill('new-password-two');
  await screen.getByRole('button', { name: 'Set new password', exact: true }).click();
  await expect.element(screen.getByRole('alert')).toHaveTextContent('Passwords do not match.');
  expect(onSubmit).not.toHaveBeenCalled();
});

test('a rejected auth profile clears storage and emits one expiry notification', async () => {
  installComponentSession({ isAdmin: false });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json(
      { detail: 'Expired session' },
      { status: 401 },
    )),
    http.get('*/registry/teams', () => HttpResponse.json(
      { detail: 'Expired session' },
      { status: 401 },
    )),
  );
  const expired = vi.fn();
  window.addEventListener('kg:user-session-expired', expired);
  await render(<ManagementShell initialPanel="account" />);

  await expect.poll(() => window.localStorage.getItem('kg.auth.userToken')).toBeNull();
  expect(expired).toHaveBeenCalledTimes(1);
  window.removeEventListener('kg:user-session-expired', expired);
});

test.each([
  {
    name: 'invalid credentials',
    status: 401,
    detail: 'Invalid email or password',
    errorCode: 'INVALID_CREDENTIALS',
    expected: 'Invalid email or password',
  },
  {
    name: 'infrastructure failure',
    status: 503,
    detail: 'Registry unavailable',
    errorCode: null,
    expected: 'Registry unavailable',
  },
])('login reports $name without conflating failures', async ({ status, detail, errorCode, expected }) => {
  mswWorker.use(
    http.get('*/auth/dev-users', () => HttpResponse.json([])),
    http.post('*/auth/login', () => HttpResponse.json(
      { detail },
      {
        status,
        headers: errorCode ? { 'X-Auth-Error-Code': errorCode } : {},
      },
    )),
  );
  const screen = await render(
    <MemoryRouter initialEntries={['/login']}>
      <LoginPage />
    </MemoryRouter>,
  );
  await screen.getByTestId('login-email-input').fill('member@example.com');
  await screen.getByTestId('login-password-input').fill('wrong-password');
  await screen.getByTestId('login-submit-button').click();
  await expect.element(screen.getByTestId('login-error-message')).toHaveTextContent(expected);
  if (status === 503) {
    await expect.element(screen.getByTestId('login-error-message')).not.toHaveTextContent('Invalid email or password');
  }
});

test('self avatar is emphasized and still identifies the current user', async () => {
  const screen = await render(
    <IdentityPanel
      kbName="Music"
      teamName="Curators"
      username="Alice"
      currentUser={{ name: 'Alice', color: '#14B8A6' }}
      otherUsers={[]}
    />,
  );
  const avatar = screen.getByTestId('identity-self').getByTestId('presence-avatar');
  const element = avatar.element();
  const bounds = element.getBoundingClientRect();
  expect(bounds.width).toBeGreaterThanOrEqual(40);
  expect(bounds.width).toBeLessThanOrEqual(44);
  expect(getComputedStyle(element).boxShadow).not.toBe('none');
  await avatar.hover();
  await expect.element(screen.getByRole('tooltip')).toHaveTextContent('Alice');
});

test('the single Clean-up layout control dispatches prep commands before starting the layout', async () => {
  const dispatch = vi.fn();
  const onFcoseLayout = vi.fn();
  const screen = await render(
    <FloatingButtonBar dispatch={dispatch} onFcoseLayout={onFcoseLayout} teamSlug="music" />,
  );
  const cleanup = screen.getByRole('button', { name: 'Clean-up layout', exact: true });
  await expect.element(cleanup).toBeVisible();
  expect(document.querySelectorAll('[data-testid="cleanup-layout-button"]')).toHaveLength(1);
  await cleanup.click();
  expect(dispatch.mock.calls).toEqual([[CMD_NAV_DESELECT_ALL], [CMD_NAV_CLOSE_DETAIL_PANEL]]);
  expect(onFcoseLayout).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.invocationCallOrder[0]).toBeLessThan(dispatch.mock.invocationCallOrder[1]);
  expect(dispatch.mock.invocationCallOrder[1]).toBeLessThan(onFcoseLayout.mock.invocationCallOrder[0]);
});

test('the Clean-up layout control does nothing while editing is paused or a layout is animating, and keeps focus', async () => {
  const dispatch = vi.fn();
  const onFcoseLayout = vi.fn();
  const history = { canUserMutate: false, canUndo: false, canRedo: false, undoLabel: null, redoLabel: null, undo: vi.fn(), redo: vi.fn() };
  const screen = await render(
    <FloatingButtonBar dispatch={dispatch} onFcoseLayout={onFcoseLayout} teamSlug="music" history={history} />,
  );
  const cleanup = screen.getByTestId('cleanup-layout-button');
  await expect.element(cleanup).toHaveAttribute('aria-disabled', 'true');
  expect(cleanup.element().disabled).toBe(false);
  cleanup.element().focus();
  // The DOM click bypasses `pointer-events: none`, as a keyboard activation does.
  cleanup.element().click();
  expect(document.activeElement).toBe(cleanup.element());
  expect(dispatch).not.toHaveBeenCalled();
  expect(onFcoseLayout).not.toHaveBeenCalled();

  await screen.rerender(
    <FloatingButtonBar dispatch={dispatch} onFcoseLayout={onFcoseLayout} teamSlug="music" history={{ ...history, canUserMutate: true }} isAnimating />,
  );
  await expect.element(cleanup).toHaveAttribute('aria-disabled', 'true');
  cleanup.element().click();
  expect(dispatch).not.toHaveBeenCalled();
  expect(onFcoseLayout).not.toHaveBeenCalled();
});

test('knowledgebase drawer opens and closes exact team assignment dialog', async () => {
  installComponentSession();
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({ user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true })),
    http.get('*/schema/catalog', () => HttpResponse.json({ schemas: [{ schema_name: 'music', display_name: 'Music' }] })),
    http.get('*/registry/knowledgebases', () => HttpResponse.json([
      { kb_id: 'kb-a', slug: 'music', name: 'Music', schema_name: 'music' },
    ])),
    http.get('*/registry/teams', () => HttpResponse.json([{ team_id: 'team-a', name: 'Curators' }])),
    http.get('*/registry/knowledgebases/kb-a/teams', () => HttpResponse.json([])),
    http.get('*/registry/knowledgebases/kb-a/subsets', () => HttpResponse.json({ field_name: null, values: [] })),
  );
  const screen = await render(<ManagementShell initialPanel="knowledgebases" />);
  await expect.element(screen.getByTestId('management-drawer')).toBeVisible();
  await screen.getByTestId('kb-manage-teams-music').click();
  await expect.element(screen.getByTestId('kb-teams-dialog')).toBeVisible();
  await expect.element(screen.getByTestId('kb-teams-list')).toHaveTextContent('Curators');
  await screen.getByRole('button', { name: 'Done', exact: true }).click();
  await expect.element(screen.getByTestId('kb-teams-dialog')).not.toBeInTheDocument();
});
