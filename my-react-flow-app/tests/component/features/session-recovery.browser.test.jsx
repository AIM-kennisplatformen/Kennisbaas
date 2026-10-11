import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { expect } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';

import { SessionExpiredDialog } from '@/components/session/SessionExpiredDialog';
import { LoginPage } from '@/pages/LoginPage';
import { clearStoredUserToken } from '@/utils/authSession';
import { notifyUserSessionChanged, SESSION_EXPIRED_EVENT } from '@/hooks/useUserSession';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../setup';

const feature = await loadFeature('./session-recovery.feature');
let screen;
let loginToken;

function RecoveryLocation() {
  const location = useLocation();
  return <output data-testid="recovery-location">{location.pathname}{location.search}</output>;
}

async function expireAt(destination) {
  clearStoredUserToken();
  notifyUserSessionChanged();
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail: { destination } }));
  await new Promise((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(resolve));
  });
}

async function openLogin() {
  installComponentSession({ isAdmin: false });
  loginToken = window.localStorage.getItem('kg.auth.userToken');
  clearStoredUserToken();
  notifyUserSessionChanged();
  mswWorker.use(
    http.get('*/auth/dev-users', () => HttpResponse.json([])),
  );
  screen = await render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<h1>Protected destination</h1>} />
      </Routes>
      <RecoveryLocation />
      <SessionExpiredDialog />
    </MemoryRouter>,
  );
  await expect.element(screen.getByTestId('login-email-input')).toBeVisible();
}

async function signInAgain() {
  mswWorker.use(http.get('*/auth/dev-users', () => HttpResponse.json([])));
  await screen.getByRole('button', { name: 'Sign in again', exact: true }).click({ timeout: 3000 });
  await expect.element(screen.getByTestId('login-email-input')).toBeVisible();
}

async function signIn() {
  // Global MSW teardown runs after each executable step.
  mswWorker.use(http.post('*/auth/login', () => HttpResponse.json({ token: loginToken })));
  await expect.element(screen.getByTestId('session-expired-dialog')).not.toBeInTheDocument();
  await screen.getByTestId('login-email-input').fill('member@example.test', { timeout: 3000 });
  await screen.getByTestId('login-password-input').fill('test-password', { timeout: 3000 });
  await screen.getByTestId('login-submit-button').click({ timeout: 3000 });
  await expect.element(screen.getByTestId('login-screen')).not.toBeInTheDocument();
}

async function interactiveLogin() {
  await expect.element(screen.getByTestId('session-expired-dialog')).not.toBeInTheDocument();
  await expect.element(screen.getByTestId('login-email-input')).toBeEnabled();
  await expect.element(screen.getByTestId('login-submit-button')).toBeEnabled();
}

async function recoveringTeams() {
  await openLogin();
  await expireAt('/?panel=teams');
  await expect.element(screen.getByTestId('session-expired-dialog')).toBeVisible();
}

async function teamsRestored() {
  await expect.element(screen.getByTestId('recovery-location')).toHaveTextContent('/?panel=teams');
}

async function lateExpiration() {
  await expireAt('/login');
}

// This event boundary models delayed responses without timing-dependent network sleeps.
describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    window.localStorage.clear();
    window.sessionStorage.clear();
    notifyUserSessionChanged();
  });

  Scenario('Late expiration notifications preserve the interrupted destination', ({ Given, When, And, Then }) => {
    Given('recovery remembers the Teams destination while the login page is visible', recoveringTeams);
    When('another expiration notification arrives from the login page', lateExpiration);
    And('I choose to sign in again', signInAgain);
    And('another expiration notification arrives while I am entering credentials', lateExpiration);
    Then('the login form stays interactive without another expiration dialog', interactiveLogin);
    When('I sign in successfully', signIn);
    Then('the Teams destination is restored', teamsRestored);
  });

  Scenario('A new recovery episode remembers a new destination', ({ Given, When, And, Then }) => {
    Given('recovery remembers the Teams destination while the login page is visible', recoveringTeams);
    When('I choose to sign in again', signInAgain);
    And('I sign in successfully', signIn);
    Then('the Teams destination is restored', teamsRestored);
    When('the authenticated session expires at the Account destination', async () => {
      await expireAt('/?panel=account');
      await expect.element(screen.getByTestId('session-expired-dialog')).toBeVisible();
    });
    And('I choose to sign in again', signInAgain);
    And('I sign in successfully for the new session', signIn);
    Then('the Account destination is restored', async () => {
      await expect.element(screen.getByTestId('recovery-location')).toHaveTextContent('/?panel=account');
    });
  });

  Scenario('An anonymous login request cannot start session recovery', ({ Given, When, Then }) => {
    Given('the anonymous login page is visible', openLogin);
    When('an expiration notification arrives from the login page', lateExpiration);
    Then('the login form stays interactive without another expiration dialog', interactiveLogin);
  });
});
