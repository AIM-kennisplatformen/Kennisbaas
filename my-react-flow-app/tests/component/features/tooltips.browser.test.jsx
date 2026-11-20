import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { MemoryRouter } from 'react-router-dom';

import { FloatingButtonBar } from '@/components/FloatingButtonBar';
import { IdentityPanel } from '@/components/IdentityPanel';
import { SubsetTagControl } from '@/components/SubsetTagControl';
import { SHORTCUTS } from '@/help/shortcuts';
import { displayKeys } from '@/utils/platform';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';
// The editor's layer order (wiki toolbar z-index and friends) lives in App.css,
// which App.jsx imports in production.
import '@/App.css';

const feature = await loadFeature('./tooltips.feature');
let screen;

// An open tooltip; one that is still fading out after focus moved on is not.
function visibleTooltip() {
  return document.querySelector('[data-slot="tooltip-content"]:not([data-state="closed"])');
}

function toolbarButton(name) {
  return screen.getByTestId('wiki-floating-toolbar').getByRole('button', { name, exact: true });
}

async function openToolbar() {
  screen = await render(<GraphWorkspace initialWiki="" />);
  const editor = screen.getByTestId('component-detail-panel').getByRole('textbox');
  await expect.element(editor).toBeEnabled();
  await editor.click();
  await userEvent.keyboard('tooltip toolbar text');
  const root = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  const range = document.createRange();
  range.selectNodeContents(root);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  root.focus();
  document.dispatchEvent(new Event('selectionchange'));
  await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
}

function expectTooltip(label, combo) {
  const tooltip = visibleTooltip();
  expect(tooltip).not.toBeNull();
  expect(tooltip.textContent).toContain(label);
  // Radix repeats the content in a visually hidden role="tooltip" copy for
  // screen readers; the chips people see are the ones outside it.
  const chips = [...tooltip.querySelectorAll('kbd')]
    .filter((chip) => !chip.closest('[role="tooltip"]'))
    .map((chip) => chip.textContent);
  expect(chips).toEqual(displayKeys(combo));
}

async function renderTeamsWithBob() {
  installComponentSession({ userId: 'user-admin', isAdmin: true });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/admin/users', () => HttpResponse.json([])),
    http.get('*/registry/teams', () => HttpResponse.json([{ team_id: 'team-a', name: 'Music Curators' }])),
    http.get('*/registry/teams/:teamId/members', () => HttpResponse.json([
      { user_id: 'user-admin', name: 'Admin', email: 'admin@example.com', is_owner: true },
      { user_id: 'user-bob', name: 'Bob de Vries', email: 'bob@example.com', is_owner: false },
    ])),
    http.get('*/registry/teams/:teamId/invitations', () => HttpResponse.json([])),
  );
  screen = await render(<ManagementShell initialPanel="teams" initialTeamId="team-a" />);
  await expect.element(screen.getByRole('button', { name: 'Make owner: Bob de Vries' })).toBeVisible();
}

const NINE_OTHERS = ['Alice', 'Bram', 'Chen', 'Dewi', 'Emre', 'Fleur', 'Gijs', 'Hana', 'Ilse']
  .map((name, index) => ({ id: `user-${index}`, name, color: '#F97316' }));

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(() => cleanup());

  Scenario('Pointing at a toolbar button names it after a short delay', ({ Given, When, Then, And }) => {
    Given('the wiki formatting toolbar is open', openToolbar);
    When('I point at the "Bold" toolbar button', () => toolbarButton('Bold').hover());
    Then('no tooltip shows straight away', () => {
      expect(visibleTooltip()).toBeNull();
    });
    And('the tooltip "Bold" with the bold shortcut appears shortly after', async () => {
      await expect.poll(visibleTooltip, { timeout: 2_000 }).not.toBeNull();
      expectTooltip('Bold', SHORTCUTS.bold);
    });
  });

  Scenario('Reaching a button with the keyboard names it at once', ({ Given, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', async () => {
      screen = await render(<MemoryRouter><FloatingButtonBar dispatch={() => {}} /></MemoryRouter>);
      await expect.element(screen.getByTestId('help-button')).toBeVisible();
    });
    When('I press Tab until the help button has focus', async () => {
      document.activeElement?.blur?.();
      const help = screen.getByTestId('help-button').element();
      for (let presses = 0; presses < 5 && document.activeElement !== help; presses += 1) {
        await userEvent.tab();
      }
      expect(document.activeElement).toBe(help);
    });
    Then('the tooltip "Help and manual" with the help shortcut appears at once', async () => {
      await expect.poll(visibleTooltip, { timeout: 250, interval: 10 }).not.toBeNull();
      expectTooltip('Help and manual', SHORTCUTS.help);
    });
  });

  Scenario('Toolbar buttons and avatars carry exactly one tooltip', ({ Given, And, Then }) => {
    Given('the wiki formatting toolbar is open', openToolbar);
    And('the presence bar shows me and one other person', async () => {
      installComponentSession({ userId: 'user-admin' });
      mswWorker.use(http.get('*/registry/knowledgebases/my-access', () => HttpResponse.json([])));
      await render(<IdentityPanel
        kbName="Music" teamName="Curators" currentKbSlug="music" currentTeamId="team-a"
        username="Admin" currentUser={{ name: 'Admin', color: '#14B8A6' }}
        otherUsers={[{ id: 'user-alice', name: 'Alice', color: '#F97316' }]}
        onEnter={() => {}}
      />);
      await expect.element(screen.getByTestId('identity-self')).toBeVisible();
    });
    Then('no toolbar button has a native title tooltip', () => {
      const toolbar = screen.getByTestId('wiki-floating-toolbar').element();
      expect(toolbar.querySelectorAll('button').length).toBeGreaterThan(0);
      expect(toolbar.querySelectorAll('[title]')).toHaveLength(0);
    });
    And('no presence avatar has a native title tooltip', () => {
      const avatars = document.querySelectorAll('[data-testid="presence-avatar"]');
      expect(avatars.length).toBeGreaterThanOrEqual(2);
      for (const avatar of avatars) {
        expect(avatar.closest('[title]')).toBeNull();
        expect(avatar.querySelector('[title]')).toBeNull();
      }
    });
  });

  Scenario('A tooltip appears above the wiki toolbar', ({ Given, When, Then }) => {
    Given('the wiki formatting toolbar is open', openToolbar);
    When('I point at the "Bold" toolbar button', () => toolbarButton('Bold').hover());
    Then('the tooltip is stacked above the toolbar', async () => {
      await expect.poll(visibleTooltip, { timeout: 2_000 }).not.toBeNull();
      const layer = visibleTooltip().closest('[data-radix-popper-content-wrapper]') ?? visibleTooltip();
      const toolbarZ = Number(getComputedStyle(screen.getByTestId('wiki-floating-toolbar').element()).zIndex);
      const tooltipZ = Number(getComputedStyle(layer).zIndex);
      expect(toolbarZ).toBeGreaterThan(0);
      expect(tooltipZ).toBeGreaterThan(toolbarZ);
    });
  });

  Scenario('A read-only domain tag explains why it cannot be changed', ({ Given, When, Then }) => {
    Given('a concept\'s domain tag while my team works in one domain', async () => {
      screen = await render(
        <div className="fixed left-8 top-8">
          <label>Concept title <input defaultValue="Luna Rivers" /></label>
          <SubsetTagControl
            fieldName="domain"
            label="Domain"
            value={['Data Quality']}
            assignedValues={['Data Quality']}
            onChange={() => {}}
          />
        </div>,
      );
      await expect.element(screen.getByText('Data Quality')).toBeVisible();
    });
    When('I reach the tag with the keyboard', async () => {
      // Enter the test frame through a real tab stop without scrolling the tag into view.
      await screen.getByRole('textbox', { name: 'Concept title' }).click();
      await userEvent.tab();
      await expect.element(screen.getByText('Data Quality', { exact: true })).toHaveFocus();
    });
    Then('a tooltip says my team works in one domain and new concepts get it automatically', async () => {
      await expect.poll(() => visibleTooltip()?.textContent ?? '', { timeout: 250, interval: 10 })
        .toContain('Your team uses one value for Domain. New concepts get it once they have a type.');
    });
  });

  Scenario('Make owner explains what it does', ({ Given, When, Then }) => {
    Given('the Teams panel shows a member who is not an owner', async () => {
      installComponentSession({ userId: 'user-admin', isAdmin: true });
      mswWorker.use(
        http.get('*/auth/me', () => HttpResponse.json({
          user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true,
        })),
        http.get('*/admin/users', () => HttpResponse.json([])),
        http.get('*/registry/teams', () => HttpResponse.json([{ team_id: 'team-a', name: 'Music Curators' }])),
        http.get('*/registry/teams/:teamId/members', () => HttpResponse.json([
          { user_id: 'user-admin', name: 'Admin', email: 'admin@example.com', is_owner: true },
          { user_id: 'user-bob', name: 'Bob de Vries', email: 'bob@example.com', is_owner: false },
        ])),
        http.get('*/registry/teams/:teamId/invitations', () => HttpResponse.json([])),
      );
      screen = await render(<ManagementShell initialPanel="teams" initialTeamId="team-a" />);
      await expect.element(screen.getByRole('button', { name: 'Make owner: Bob de Vries' })).toBeVisible();
    });
    When('I point at "Make owner" for that member', () => screen.getByRole('button', { name: 'Make owner: Bob de Vries' }).hover());
    Then('a tooltip says owners can rename and delete the team and manage its members', async () => {
      await expect.poll(() => visibleTooltip()?.textContent ?? '', { timeout: 2_000 })
        .toContain('Owners can rename and delete the team and manage its members');
    });
  });
  Scenario('A consequence is announced without its tooltip', ({ Given, Then, And }) => {
    Given('the Teams panel shows a member who is not an owner', renderTeamsWithBob);
    Then('"Make owner" for that member is described as making them an owner who can rename and delete the team', () => (
      expect.element(screen.getByRole('button', { name: 'Make owner: Bob de Vries' }))
        .toHaveAccessibleDescription('Owners can rename and delete the team and manage its members')
    ));
    And('no tooltip is open', () => {
      expect(visibleTooltip()).toBeNull();
    });
  });

  Scenario('Focus moved by code after a Tab opens no tooltip', ({ Given, When, And, Then }) => {
    Given('the editor\'s floating buttons are on screen', async () => {
      screen = await render(<MemoryRouter><FloatingButtonBar dispatch={() => {}} /></MemoryRouter>);
      await expect.element(screen.getByTestId('help-button')).toBeVisible();
    });
    When('I press Tab until Fit map has focus', async () => {
      document.activeElement?.blur?.();
      const fitMap = screen.getByRole('button', { name: 'Fit map' }).element();
      for (let presses = 0; presses < 5 && document.activeElement !== fitMap; presses += 1) {
        await userEvent.tab();
      }
      expect(document.activeElement).toBe(fitMap);
    });
    And('the help button receives focus from code', async () => {
      screen.getByTestId('help-button').element().focus();
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    });
    Then('no tooltip is open for the help button', () => {
      expect(visibleTooltip()?.textContent ?? '').not.toContain('Help and manual');
    });
  });

  Scenario('The presence bar names everyone, including those behind the count', ({ Given, Then, And }) => {
    Given('the presence bar shows me and nine other people', async () => {
      installComponentSession({ userId: 'user-admin' });
      mswWorker.use(http.get('*/registry/knowledgebases/my-access', () => HttpResponse.json([])));
      screen = await render(<IdentityPanel
        kbName="Music" teamName="Curators" currentKbSlug="music" currentTeamId="team-a"
        username="Admin" currentUser={{ name: 'Admin', color: '#14B8A6' }}
        otherUsers={NINE_OTHERS}
        onEnter={() => {}}
      />);
      await expect.element(screen.getByTestId('presence-overflow')).toBeVisible();
    });
    Then('the group of others is named with all nine people', () => (
      expect.element(screen.getByRole('group', { name: `Also here: ${NINE_OTHERS.map((user) => user.name).join(', ')}` })).toBeVisible()
    ));
    And('the count is named with the two people it hides', () => (
      expect.element(screen.getByTestId('presence-overflow')).toHaveAccessibleName('2 more: Hana, Ilse')
    ));
    And('the other people\'s avatars are not tab stops', () => {
      const others = screen.getByTestId('identity-others').element();
      expect(others.querySelectorAll('[tabindex]:not([tabindex="-1"]), button, a[href]')).toHaveLength(0);
    });
  });

  Scenario('The open to-do list\'s button is not described as opening it', ({ Given, When, Then }) => {
    Given('the editor shows the to-do list button', async () => {
      // The to-do list waits for the schema; "The Neon Collective" has no wiki yet.
      // The drawer also refreshes the session an earlier scenario may have left behind.
      mswWorker.use(
        http.get('*/auth/me', () => HttpResponse.json({
          user_id: 'user-admin', email: 'admin@example.com', name: 'Admin', is_admin: true,
        })),
        http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
          schema_name: 'music',
          graph_subset_field: null,
          graph_subset: { field_name: null, values: [], assigned_values: [] },
          concept_types: [
            { type_name: 'musician', display: { color: '#8B5CF6' } },
            { type_name: 'band', display: { color: '#EC4899' } },
          ],
          arrow_types: [],
          base_attributes: [],
        })),
      );
      screen = await render(
        <GraphWorkspace
          initialWiki=""
          realSharedDrawer
          schemaContext={{ kbSlug: 'component-wiki', teamId: 'component-team' }}
        />,
      );
      await expect.element(screen.getByRole('button', { name: /todos?$/ })).toBeVisible();
    });
    When('I open the to-do list', () => screen.getByRole('button', { name: /todos?$/ }).click());
    Then('its button is named "Hide todo list" without a description of the list', async () => {
      const button = screen.getByRole('button', { name: 'Hide todo list', exact: true });
      await expect.element(button).toBeVisible();
      await expect.element(button).toHaveAccessibleDescription('');
    });
  });
});
