import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { PublishedSitesDirectory } from '@/pages/PublishedSitesDirectory';
import { USER_TOKEN_STORAGE_KEY } from '@/utils/authSession';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./published-sites-directory.feature');

const DATA_QUALITY = {
  public_slug: 'data-quality',
  title: 'Data Quality',
  url: 'https://kennisbaas.demopreview.nl/data-quality',
  last_published_at: '2026-12-11T10:00:00Z',
};
const MUSIC = {
  public_slug: 'music',
  title: 'Music',
  url: 'https://kennisbaas.demopreview.nl/music',
  last_published_at: '2026-11-02T08:30:00Z',
};

/**
 * Serves the public directory and logs each request to it. Gherkin steps are
 * separate tests and the shared afterEach resets handlers between them, so the
 * fake becomes the default handler for the scenario. Any other API request is
 * unhandled and fails the test.
 */
function fakeDirectory(respond) {
  const requests = [];
  mswWorker.resetHandlers(
    http.get('*/published-sites', ({ request }) => {
      requests.push({ path: new URL(request.url).pathname, authorization: request.headers.get('authorization') });
      return respond(requests.length);
    }),
  );
  return requests;
}

function mount() {
  return render(<MemoryRouter initialEntries={['/']}><PublishedSitesDirectory /></MemoryRouter>);
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    window.localStorage.removeItem(USER_TOKEN_STORAGE_KEY);
    mswWorker.resetHandlers();
  });

  Scenario('Published sites are listed as links with their titles', ({ Given, When, Then }) => {
    let screen;
    Given('the server lists two published sites', () => {
      fakeDirectory(() => HttpResponse.json({ sites: [DATA_QUALITY, MUSIC] }));
    });
    When('a visitor who is not signed in opens the start page', async () => {
      screen = await mount();
    });
    Then('each site is shown with its title and last published date as a link to its address', async () => {
      const first = screen.getByRole('link', { name: 'Data Quality', exact: true });
      const second = screen.getByRole('link', { name: 'Music', exact: true });
      await expect.element(first).toHaveAttribute('href', DATA_QUALITY.url);
      await expect.element(second).toHaveAttribute('href', MUSIC.url);
      // A full page load: no new-tab or router behaviour is attached to the anchor.
      for (const anchor of document.querySelectorAll(`a[href="${DATA_QUALITY.url}"], a[href="${MUSIC.url}"]`)) {
        expect(anchor.hasAttribute('target')).toBe(false);
      }
      const dates = [...document.querySelectorAll('[data-testid="directory-list"] time')].map((time) => time.getAttribute('datetime'));
      expect(dates).toEqual([DATA_QUALITY.last_published_at, MUSIC.last_published_at]);
    });
  });

  Scenario('The directory is fetched without an account', ({ Given, When, Then }) => {
    let requests;
    let screen;
    Given('the server lists one published site', () => {
      // A stored account token must not leak into the anonymous request.
      window.localStorage.setItem(USER_TOKEN_STORAGE_KEY, 'a.b.c');
      requests = fakeDirectory(() => HttpResponse.json({ sites: [DATA_QUALITY] }));
    });
    When('a visitor who is not signed in opens the start page', async () => {
      screen = await mount();
    });
    Then('the only request is the public directory and it carries no authorization', async () => {
      await expect.element(screen.getByRole('link', { name: 'Data Quality', exact: true })).toBeVisible();
      expect(requests).toEqual([{ path: '/published-sites', authorization: null }]);
    });
  });

  Scenario('Nothing published yet', ({ Given, When, Then }) => {
    let screen;
    Given('the server lists no published sites', () => {
      fakeDirectory(() => HttpResponse.json({ sites: [] }));
    });
    When('a visitor who is not signed in opens the start page', async () => {
      screen = await mount();
    });
    Then('they are told that no knowledge bases have been published yet', async () => {
      await expect.element(screen.getByTestId('directory-empty'))
        .toHaveTextContent('No knowledge bases have been published yet.');
      expect(document.querySelector('[data-testid="directory-list"]')).toBeNull();
    });
  });

  Scenario('A failed load can be retried', ({ Given, When, Then }) => {
    let requests;
    let screen;
    Given('the directory cannot be loaded at first', () => {
      requests = fakeDirectory((count) => (count === 1
        ? HttpResponse.json({ detail: 'down' }, { status: 503 })
        : HttpResponse.json({ sites: [MUSIC] })));
    });
    When('a visitor who is not signed in opens the start page', async () => {
      screen = await mount();
    });
    Then('they see that it could not be loaded and can try again to get the list', async () => {
      await expect.element(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await expect.element(screen.getByRole('link', { name: 'Music', exact: true })).toHaveAttribute('href', MUSIC.url);
      expect(requests).toHaveLength(2);
      expect(document.querySelector('[role="alert"]')).toBeNull();
    });
  });

  Scenario('Visitors can sign in from the directory', ({ Given, When, Then }) => {
    let screen;
    Given('the server lists no published sites', () => {
      fakeDirectory(() => HttpResponse.json({ sites: [] }));
    });
    When('a visitor who is not signed in opens the start page', async () => {
      screen = await mount();
    });
    Then('there is a Sign in link to the login page', async () => {
      await expect.element(screen.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', '/login');
    });
  });
});
