import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { PublishControl } from '@/components/PublishControl';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

// The details popover is a dialog too; the confirmations are told apart by name.
const PUBLISH_DIALOG = { name: 'Make this knowledge base public?' };
const TAKEDOWN_DIALOG = { name: 'Take this site down?' };

const feature = await loadFeature('./publish-control.feature');

const KB = 'kb-1';
const OTHER_KB = 'kb-2';
const PUBLISHED_AT = '2026-12-11T10:00:00Z';
// Short timings keep the polling and the edit debounce fast without changing their shape.
const TIMING = { pollInitialMs: 10, pollMaxMs: 20, pollTimeoutMs: 3000, backgroundPollMs: 40, changeRefreshMs: 60 };

function publication(overrides = {}) {
  return {
    kb_id: KB,
    public_slug: 'data-quality',
    public_url: 'https://kennisbaas.demopreview.nl/data-quality',
    state: 'unpublished',
    can_publish: true,
    can_take_down: false,
    requires_confirmation: true,
    publishing_enabled: true,
    last_published_at: null,
    last_published_by: null,
    attempt: null,
    has_unpublished_changes: null,
    ...overrides,
  };
}

function publishedBy(name, overrides = {}) {
  return publication({
    state: 'published',
    requires_confirmation: false,
    last_published_at: PUBLISHED_AT,
    last_published_by: name,
    has_unpublished_changes: false,
    ...overrides,
  });
}

// Gherkin steps are separate tests and the shared afterEach resets handlers
// between them, so the fakes become the default handlers for the scenario.
let installed = [];

/** A stand-in for the editor API: one mutable status per kb plus a log of what the editor asked. */
function fakeServer(initial, { kbId = KB } = {}) {
  const server = {
    status: initial,
    gets: 0,
    attempts: [],
    failures: [],
    takedowns: 0,
    // What the next attempt request does; tests replace it to simulate server-side refusals.
    onAttempt: null,
    // What the status is after the capture is handed over; tests replace it for failures.
    afterCapture: () => publishedBy('Robert', {
      last_published_at: '2026-12-11T11:00:00Z',
      attempt: {
        attempt_id: 'attempt-1', status: 'succeeded', started_at: PUBLISHED_AT, user_name: 'Robert', error_code: null,
      },
    }),
    held: null,
  };
  installed.push(
    http.get(`*/registry/knowledgebases/${kbId}/publication`, async () => {
      server.gets += 1;
      if (server.held) await server.held;
      return HttpResponse.json(server.status);
    }),
    http.post(`*/registry/knowledgebases/${kbId}/publication/attempts`, async ({ request }) => {
      const body = await request.json();
      server.attempts.push(body);
      if (server.onAttempt) {
        const refusal = server.onAttempt(body);
        if (refusal) return refusal;
      }
      const attempt = {
        attempt_id: 'attempt-1', status: 'reserved', started_at: PUBLISHED_AT, user_name: 'Robert', error_code: null,
      };
      server.status = { ...server.status, attempt };
      return HttpResponse.json({ attempt_id: 'attempt-1', publication: server.status }, { status: 201 });
    }),
    http.post(`*/registry/knowledgebases/${kbId}/publication/attempts/:attemptId/fail`, async ({ request, params }) => {
      const body = await request.json();
      server.failures.push({ attemptId: params.attemptId, ...body });
      server.status = {
        ...server.status,
        attempt: { ...server.status.attempt, status: 'failed', error_code: body.error_code },
      };
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(`*/registry/knowledgebases/${kbId}/publication`, () => {
      server.takedowns += 1;
      server.status = publication({
        last_published_at: server.status.last_published_at,
        last_published_by: server.status.last_published_by,
        can_take_down: true,
      });
      return HttpResponse.json(server.status);
    }),
  );
  mswWorker.resetHandlers(...installed);
  return server;
}

function refusal(status, errorCode, message) {
  return HttpResponse.json({ detail: { errorCode, message } }, { status });
}

/** A capture that succeeds the way the collaboration server does: the build follows on the backend. */
function successfulCapture(server) {
  return vi.fn(async (attemptId) => {
    server.status = server.afterCapture(attemptId);
    return { status: 'ok' };
  });
}

function mount({ kbId = KB, capturePublication, subscribeToChanges } = {}) {
  installComponentSession({ isAdmin: false });
  return render(
    <PublishControl
      kbId={kbId}
      capturePublication={capturePublication}
      subscribeToChanges={subscribeToChanges}
      timing={TIMING}
    />,
  );
}

async function openDetails(screen) {
  await expect.element(screen.getByTestId('publish-status-trigger')).toBeEnabled();
  // A finished publish or take down leaves the details open already.
  if (!document.querySelector('[data-testid="publish-details"]')) {
    await userEvent.click(screen.getByTestId('publish-status-trigger'));
  }
  await expect.element(screen.getByTestId('publish-details')).toBeVisible();
}

async function pressPublish(screen) {
  const button = screen.getByTestId('publish-button');
  await expect.element(button).toBeEnabled();
  await userEvent.click(button);
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    installed = [];
    mswWorker.resetHandlers();
  });

  Scenario('Going public asks for confirmation first', ({ Given, When, Then, And }) => {
    let server;
    let capture;
    let screen;
    Given('the site is still under construction', async () => {
      server = fakeServer(publication());
      capture = successfulCapture(server);
      screen = await mount({ capturePublication: capture });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Under construction');
    });
    When('the editor presses Publish', async () => {
      await pressPublish(screen);
    });
    Then('they are asked to confirm that the whole knowledge base becomes publicly readable', async () => {
      const dialog = screen.getByRole('dialog', PUBLISH_DIALOG);
      await expect.element(dialog).toHaveTextContent('publicly readable');
      await expect.element(dialog).toHaveTextContent('https://kennisbaas.demopreview.nl/data-quality');
    });
    And('nothing is published until they confirm', async () => {
      expect(server.attempts).toEqual([]);
      expect(capture).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('button', { name: 'Publish and make public', exact: true }));

      await expect.poll(() => capture.mock.calls).toEqual([['attempt-1']]);
      expect(server.attempts).toEqual([{ confirm_public: true }]);
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
    });
  });

  Scenario('Republishing a public site takes one click', ({ Given, When, Then }) => {
    let server;
    let capture;
    let screen;
    Given('the site is already published and nobody took it down', async () => {
      server = fakeServer(publishedBy('Ada'));
      capture = successfulCapture(server);
      screen = await mount({ capturePublication: capture });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
    });
    When('the editor presses Publish', async () => {
      await pressPublish(screen);
    });
    Then('no confirmation is asked and the site is published again', async () => {
      await expect.poll(() => capture.mock.calls).toEqual([['attempt-1']]);
      expect(server.attempts).toEqual([{ confirm_public: false }]);
      expect(screen.getByRole('dialog', PUBLISH_DIALOG).elements()).toHaveLength(0);
      await expect.element(screen.getByTestId('publish-message')).toHaveTextContent('Published');
      await openDetails(screen);
      await expect.element(screen.getByTestId('publish-last')).toHaveTextContent('Robert');
    });
  });

  Scenario('Unpublished changes are called out with who published and when', ({ Given, When, Then }) => {
    let screen;
    Given('the site was published by Ada and the knowledge base changed since', async () => {
      fakeServer(publishedBy('Ada', { has_unpublished_changes: true }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('they see that Ada published it and that there are unpublished changes', async () => {
      await expect.element(screen.getByTestId('publish-last')).toHaveTextContent('Ada');
      expect(document.querySelector('[data-testid="publish-last"] time').getAttribute('datetime')).toBe(PUBLISHED_AT);
      await expect.element(screen.getByTestId('publish-changes')).toHaveTextContent('Unpublished changes');
      await expect.element(screen.getByTestId('publish-url'))
        .toHaveAttribute('href', 'https://kennisbaas.demopreview.nl/data-quality');
    });
  });

  Scenario('The public address is a plain link that opens in the same tab', ({ Given, When, Then }) => {
    let screen;
    Given('the site is published at its public address', async () => {
      fakeServer(publishedBy('Ada', { public_url: 'https://kennisbaas.demopreview.nl/data-quality' }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('the address is a full-page link to the public address and not a new-tab link', async () => {
      const link = screen.getByTestId('publish-url');
      await expect.element(link).toHaveAttribute('href', 'https://kennisbaas.demopreview.nl/data-quality');
      await expect.element(link).toHaveTextContent('https://kennisbaas.demopreview.nl/data-quality');
      const anchor = document.querySelector('a[data-testid="publish-url"]');
      expect(anchor).not.toBeNull();
      expect(anchor.hasAttribute('target')).toBe(false);
      expect(anchor.hasAttribute('rel')).toBe(false);
    });
  });

  Scenario('A site that matches its snapshot is called up to date', ({ Given, When, Then }) => {
    let screen;
    Given('the site was published and nothing changed since', async () => {
      fakeServer(publishedBy('Ada', { has_unpublished_changes: false }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('they see that the site is up to date', async () => {
      await expect.element(screen.getByTestId('publish-changes')).toHaveTextContent('Up to date');
    });
  });

  Scenario('An unknown comparison is never shown as up to date', ({ Given, When, Then }) => {
    let screen;
    Given('the site is published but the server could not compare it with the knowledge base', async () => {
      fakeServer(publishedBy('Ada', { has_unpublished_changes: null }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('they are told the changes cannot be checked and not that the site is up to date', async () => {
      await expect.element(screen.getByTestId('publish-changes')).toHaveTextContent('cannot be checked');
      await expect.element(screen.getByTestId('publish-changes')).not.toHaveTextContent('Up to date');
      await expect.element(screen.getByTestId('publish-changes')).not.toHaveTextContent('Unpublished changes');
    });
  });

  Scenario('Someone with access to only some subsets sees why they cannot publish', ({ Given, When, Then }) => {
    let screen;
    Given('the person lacks access to the whole knowledge base', async () => {
      fakeServer(publication({ can_publish: false }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('Publish is disabled and the reason is shown', async () => {
      await expect.element(screen.getByTestId('publish-button')).toBeDisabled();
      await expect.element(screen.getByTestId('publish-reason')).toHaveTextContent('whole knowledge base');
    });
  });

  Scenario('Publishing switched off is explained', ({ Given, When, Then }) => {
    let screen;
    Given('publishing is not enabled for this knowledge base', async () => {
      fakeServer(publication({ publishing_enabled: false }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('Publish is disabled and the reason says publishing is not available yet', async () => {
      await expect.element(screen.getByTestId('publish-button')).toBeDisabled();
      await expect.element(screen.getByTestId('publish-reason')).toHaveTextContent('not available');
    });
  });

  Scenario('Only admins can take a site down', ({ Given, When, Then }) => {
    let screen;
    Given('the person is not an admin', async () => {
      fakeServer(publishedBy('Ada', { can_take_down: false }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('there is no Take down control', async () => {
      await expect.element(screen.getByTestId('publish-last')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Take down', exact: true }).elements()).toHaveLength(0);
    });
  });

  Scenario('An admin takes a site down after confirming', ({ Given, When, Then }) => {
    let server;
    let screen;
    Given('the person is an admin and the site is published', async () => {
      server = fakeServer(publishedBy('Ada', { can_take_down: true }));
      screen = await mount({ capturePublication: vi.fn() });
      await openDetails(screen);
    });
    When('they press Take down and confirm', async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Take down', exact: true }));
      const dialog = screen.getByRole('dialog', TAKEDOWN_DIALOG);
      await expect.element(dialog).toHaveTextContent('cannot be restored');
      expect(server.takedowns).toBe(0);
      await userEvent.click(dialog.getByRole('button', { name: 'Take down site', exact: true }));
    });
    Then('the site goes back to under construction and the server was told to take it down', async () => {
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Under construction');
      expect(server.takedowns).toBe(1);
      // The last successful publisher stays on record for editorial reference.
      await openDetails(screen);
      await expect.element(screen.getByTestId('publish-last')).toHaveTextContent('Ada');
      expect(screen.getByRole('button', { name: 'Take down', exact: true }).elements()).toHaveLength(0);
    });
  });

  Scenario('A publish that cannot reach the shared editor leaves the site as it was', ({ Given, When, Then }) => {
    let server;
    let screen;
    Given('the site is published and the shared editor cannot confirm the pending changes', async () => {
      server = fakeServer(publishedBy('Ada'));
      const failing = vi.fn(async () => ({ status: 'error', errorCode: 'COLLABORATION_UNAVAILABLE' }));
      screen = await mount({ capturePublication: failing });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
    });
    When('the editor presses Publish', async () => {
      await pressPublish(screen);
    });
    Then('the failure is reported to the server and shown, and the published state is unchanged', async () => {
      await expect.element(screen.getByRole('alert')).toHaveTextContent('not updated');
      expect(server.failures).toEqual([{ attemptId: 'attempt-1', error_code: 'COLLABORATION_UNAVAILABLE' }]);
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
      await expect.element(screen.getByTestId('publish-last')).toHaveTextContent('Ada');
      // The publisher can try again.
      await expect.element(screen.getByTestId('publish-button')).toBeEnabled();
    });
  });

  Scenario('A snapshot that fails to build is reported and leaves the site as it was', ({ Given, When, Then }) => {
    let screen;
    Given('the site is published and the server fails while building the replacement', async () => {
      const server = fakeServer(publishedBy('Ada'));
      server.afterCapture = () => ({
        ...server.status,
        attempt: {
          attempt_id: 'attempt-1', status: 'failed', started_at: PUBLISHED_AT, user_name: 'Robert', error_code: 'SNAPSHOT_TOO_LARGE',
        },
      });
      screen = await mount({ capturePublication: successfulCapture(server) });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
    });
    When('the editor presses Publish', async () => {
      await pressPublish(screen);
    });
    Then('the editor shows that the site was not updated', async () => {
      await expect.element(screen.getByRole('alert')).toHaveTextContent('not updated');
      await expect.element(screen.getByRole('alert')).toHaveTextContent('too large');
      await expect.element(screen.getByTestId('publish-last')).toHaveTextContent('Ada');
    });
  });

  Scenario('A publish by someone else is shown instead of started', ({ Given, When, Then }) => {
    let screen;
    Given('the server says Grace is publishing', async () => {
      fakeServer(publishedBy('Ada', {
        attempt: {
          attempt_id: 'theirs', status: 'building', started_at: PUBLISHED_AT, user_name: 'Grace', error_code: null,
        },
      }));
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor opens the publishing details', async () => {
      await openDetails(screen);
    });
    Then('it shows that Grace is publishing and Publish is disabled', async () => {
      await expect.element(screen.getByTestId('publish-progress')).toHaveTextContent('Grace is publishing');
      await expect.element(screen.getByTestId('publish-button')).toBeDisabled();
    });
  });

  Scenario('Starting while someone else just started shows who is publishing', ({ Given, When, Then }) => {
    let server;
    let capture;
    let screen;
    Given('the editor believes nobody is publishing but Grace just started', async () => {
      server = fakeServer(publishedBy('Ada'));
      server.onAttempt = () => {
        server.status = publishedBy('Ada', {
          attempt: {
            attempt_id: 'theirs', status: 'capturing', started_at: PUBLISHED_AT, user_name: 'Grace', error_code: null,
          },
        });
        return refusal(409, 'PUBLISH_IN_PROGRESS', 'A publish is already in progress.');
      };
      capture = successfulCapture(server);
      screen = await mount({ capturePublication: capture });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
    });
    When('the editor presses Publish', async () => {
      await pressPublish(screen);
    });
    Then('no capture is sent and the editor shows that Grace is publishing', async () => {
      await expect.element(screen.getByTestId('publish-progress')).toHaveTextContent('Grace is publishing');
      expect(capture).not.toHaveBeenCalled();
      expect(server.failures).toEqual([]);
    });
  });

  Scenario('The server can require confirmation the editor did not expect', ({ Given, When, Then }) => {
    let server;
    let capture;
    let screen;
    Given('the editor believes the site is public but it was just taken down', async () => {
      server = fakeServer(publishedBy('Ada'));
      server.onAttempt = (body) => {
        if (body.confirm_public) return null;
        server.status = publication({ last_published_at: PUBLISHED_AT, last_published_by: 'Ada' });
        return refusal(409, 'CONFIRMATION_REQUIRED', 'Confirm that the site becomes public.');
      };
      capture = successfulCapture(server);
      screen = await mount({ capturePublication: capture });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
    });
    When('the editor presses Publish', async () => {
      await pressPublish(screen);
    });
    Then('the confirmation is asked before anything is captured', async () => {
      await expect.element(screen.getByRole('dialog', PUBLISH_DIALOG)).toHaveTextContent('publicly readable');
      expect(capture).not.toHaveBeenCalled();
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Under construction');

      await userEvent.click(screen.getByRole('button', { name: 'Publish and make public', exact: true }));
      await expect.poll(() => capture.mock.calls).toEqual([['attempt-1']]);
      expect(server.attempts).toEqual([{ confirm_public: false }, { confirm_public: true }]);
    });
  });

  Scenario('The status is refreshed on focus and, coalesced, after edits', ({ Given, When, Then }) => {
    let server;
    let notifyChange;
    Given('the editor has loaded the status', async () => {
      server = fakeServer(publishedBy('Ada'));
      const screen = await mount({
        capturePublication: vi.fn(),
        subscribeToChanges: (listener) => {
          notifyChange = listener;
          return () => { notifyChange = null; };
        },
      });
      await expect.element(screen.getByTestId('publish-status-trigger')).toHaveTextContent('Published');
      expect(server.gets).toBe(1);
    });
    When('the window regains focus and several edits happen', async () => {
      window.dispatchEvent(new Event('focus'));
      await expect.poll(() => server.gets).toBe(2);
      notifyChange();
      notifyChange();
      notifyChange();
    });
    Then('the status is fetched once more for the focus and once for the edits', async () => {
      await expect.poll(() => server.gets).toBe(3);
      // The three edits made one request, not three, and none is pending.
      await new Promise((resolve) => { setTimeout(resolve, TIMING.changeRefreshMs * 3); });
      expect(server.gets).toBe(3);
    });
  });

  Scenario('An answer about another knowledge base is ignored', ({ Given, When, Then }) => {
    let screen;
    let release;
    Given('the status of one knowledge base is still loading', async () => {
      const first = fakeServer(publication({ public_slug: 'first-site', public_url: 'https://kennisbaas.demopreview.nl/first-site' }));
      first.held = new Promise((resolve) => { release = resolve; });
      fakeServer(publication({ kb_id: OTHER_KB, public_slug: 'second-site', public_url: 'https://kennisbaas.demopreview.nl/second-site' }), { kbId: OTHER_KB });
      screen = await mount({ capturePublication: vi.fn() });
    });
    When('the editor switches to another knowledge base before it answers', async () => {
      await screen.rerender(
        <PublishControl kbId={OTHER_KB} capturePublication={vi.fn()} timing={TIMING} />,
      );
      await openDetails(screen);
      await expect.element(screen.getByTestId('publish-url')).toHaveTextContent('second-site');
    });
    Then('the late answer is not shown', async () => {
      release();
      await new Promise((resolve) => { setTimeout(resolve, 100); });
      await expect.element(screen.getByTestId('publish-url')).toHaveTextContent('second-site');
      await expect.element(screen.getByTestId('publish-url')).not.toHaveTextContent('first-site');
    });
  });
});
