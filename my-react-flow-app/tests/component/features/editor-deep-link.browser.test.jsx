import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { createStore } from 'jotai';
import { http, HttpResponse, passthrough } from 'msw';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import App from '@/App';
import { TooltipProvider } from '@/components/ui/tooltip';
import { getCurrentEntry } from '@/utils/authSession';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./editor-deep-link.feature');

const USER_ID = 'user-1';
const EDITOR_SLUG = 'music-kb';
const LINK = '/music/editor/concepts/c-1';
const KB = {
  kb_id: 'kb-1', name: 'Music', slug: EDITOR_SLUG, public_slug: 'music', schema_name: 'music',
};
const OTHER_KB = {
  kb_id: 'kb-2', name: 'Demand', slug: 'demand', public_slug: 'demand', schema_name: 'demand',
};

function team(id, name, knowledgebases) {
  return { team_id: id, team_name: name, admin_context: false, knowledgebases };
}

const ADMIN_GROUP = {
  team_id: '__admin__', team_name: 'Administrator access', admin_context: true, knowledgebases: [KB, OTHER_KB],
};

function entryToken() {
  const header = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({
    sub: USER_ID, name: 'Ada', kb_slug: EDITOR_SLUG, exp: Math.floor(Date.now() / 1000) + 3600,
  }));
  return `${header}.${payload}.entry`;
}

/**
 * A stand-in for the registry API. Gherkin steps are separate tests and the
 * shared afterEach resets handlers between them, so these become the scenario's
 * default handlers. Requests to the collaboration backend that the opened room
 * makes after entry are refused with 503: the room stays on its startup screen,
 * which is all these scenarios need.
 */
function fakeRegistry({ groups, resolveStatus = 200, admin = false }) {
  const logins = [];
  mswWorker.resetHandlers(
    // The session check made for the stored account token: a failure here would sign the account out.
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: USER_ID, email: 'ada@example.com', name: 'Ada', is_admin: admin,
    })),
    http.get('*/registry/knowledgebases/resolve', ({ request }) => {
      if (resolveStatus !== 200) {
        return HttpResponse.json({ detail: { errorCode: 'KB_ACCESS_DENIED', message: 'No access.' } }, { status: resolveStatus });
      }
      const url = new URL(request.url);
      const found = [KB, OTHER_KB].find((kb) => kb.public_slug === url.searchParams.get('public_slug')
        || kb.slug === url.searchParams.get('slug'));
      return found ? HttpResponse.json(found) : HttpResponse.json({ detail: 'Not found' }, { status: 404 });
    }),
    http.get('*/registry/knowledgebases/my-access', () => HttpResponse.json(groups)),
    http.post('*/auth/kb-login', async ({ request }) => {
      logins.push(await request.json());
      return HttpResponse.json({
        user_id: USER_ID, kb_id: KB.kb_id, kb_slug: EDITOR_SLUG, token: entryToken(),
      });
    }),
    http.all('*', ({ request }) => (new URL(request.url).origin === window.location.origin
      ? passthrough()
      : HttpResponse.json({ detail: 'Unavailable in this scenario' }, { status: 503 }))),
  );
  return logins;
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

async function openLink({ isAdmin = false } = {}) {
  installComponentSession({ userId: USER_ID, email: 'ada@example.com', name: 'Ada', isAdmin });
  // A new tab: the per-tab knowledge base entry does not exist.
  window.sessionStorage.clear();
  return render(
    <MemoryRouter initialEntries={[LINK]}>
      <TooltipProvider>
        <App store={createStore()} />
      </TooltipProvider>
      <LocationProbe />
    </MemoryRouter>,
  );
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  Scenario('One eligible team enters directly and keeps the concept', ({ Given, When, Then }) => {
    let logins;
    let screen;
    Given('the signed-in person belongs to one team that can open the knowledge base', () => {
      logins = fakeRegistry({ groups: [team('team-a', 'Curators', [KB, OTHER_KB])] });
    });
    When('they open the concept link in a new tab', async () => {
      screen = await openLink();
    });
    Then('they enter as that team and the address stays on the concept', async () => {
      await expect.poll(() => getCurrentEntry(EDITOR_SLUG)?.teamId).toBe('team-a');
      expect(logins).toEqual([{ kb_slug: EDITOR_SLUG, team_id: 'team-a' }]);
      await expect.element(screen.getByTestId('location')).toHaveTextContent(LINK);
    });
  });

  Scenario('An administrator without a team enters in administrator context', ({ Given, When, Then }) => {
    let logins;
    let screen;
    Given('the signed-in administrator has no team for the knowledge base', () => {
      logins = fakeRegistry({ groups: [ADMIN_GROUP], admin: true });
    });
    When('they open the concept link in a new tab', async () => {
      screen = await openLink({ isAdmin: true });
    });
    Then('they enter in administrator context and the address stays on the concept', async () => {
      await expect.poll(() => getCurrentEntry(EDITOR_SLUG)?.teamName).toBe('Admin');
      expect(getCurrentEntry(EDITOR_SLUG).teamId).toBe('');
      expect(logins).toEqual([{ kb_slug: EDITOR_SLUG, admin_context: true }]);
      await expect.element(screen.getByTestId('location')).toHaveTextContent(LINK);
    });
  });

  Scenario('Several eligible teams ask which team to open it as', ({ Given, When, Then, And }) => {
    let logins;
    let screen;
    Given('the signed-in person belongs to two teams that can open the knowledge base', () => {
      logins = fakeRegistry({
        groups: [team('team-a', 'Curators', [KB, OTHER_KB]), team('team-b', 'Researchers', [KB])],
      });
    });
    When('they open the concept link in a new tab', async () => {
      screen = await openLink();
    });
    Then('the start page offers that knowledge base\'s team choice and nothing was entered', async () => {
      await expect.element(screen.getByTestId('kb-team-requested')).toBeVisible();
      await expect.element(screen.getByTestId(`kb-team-option-team-a-${EDITOR_SLUG}`)).toHaveTextContent('Curators');
      await expect.element(screen.getByTestId(`kb-team-option-team-b-${EDITOR_SLUG}`)).toHaveTextContent('Researchers');
      // Only the requested knowledge base is offered first.
      expect(document.querySelector('[data-testid="kb-team-option-team-a-demand"]')).toBeNull();
      await expect.element(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
      expect(logins).toEqual([]);
    });
    And('picking a team lands on the original concept link', async () => {
      await userEvent.click(screen.getByTestId(`kb-team-option-team-b-${EDITOR_SLUG}`));
      await expect.element(screen.getByTestId('location')).toHaveTextContent(LINK);
      expect(logins[0]).toEqual({ kb_slug: EDITOR_SLUG, team_id: 'team-b' });
    });
  });

  Scenario('A knowledge base the account may not open goes to the start page', ({ Given, When, Then }) => {
    let logins;
    let screen;
    Given('the server refuses the account access to the knowledge base', () => {
      logins = fakeRegistry({ groups: [team('team-a', 'Curators', [OTHER_KB])], resolveStatus: 403 });
    });
    When('they open the concept link in a new tab', async () => {
      screen = await openLink();
    });
    Then('they are on the start page and nothing was entered', async () => {
      await expect.element(screen.getByTestId('kb-team-chooser')).toBeVisible();
      await expect.element(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
      expect(logins).toEqual([]);
    });
  });

  Scenario('A knowledge base missing from the account\'s access goes to the start page', ({ Given, When, Then }) => {
    let logins;
    let screen;
    Given('the knowledge base exists but none of the account\'s teams can open it', () => {
      logins = fakeRegistry({ groups: [team('team-a', 'Curators', [OTHER_KB])] });
    });
    When('they open the concept link in a new tab', async () => {
      screen = await openLink();
    });
    Then('they are on the start page without a team choice and nothing was entered', async () => {
      await expect.element(screen.getByTestId('kb-team-chooser')).toBeVisible();
      await expect.element(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
      expect(document.querySelector('[data-testid="kb-team-requested"]')).toBeNull();
      expect(logins).toEqual([]);
    });
  });
});
