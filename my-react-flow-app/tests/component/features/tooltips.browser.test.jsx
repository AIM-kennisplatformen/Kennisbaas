import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { IdentityPanel } from '@/components/IdentityPanel';
import { SHORTCUTS } from '@/help/shortcuts';
import { displayKeys } from '@/utils/platform';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';
// The editor's layer order (wiki toolbar z-index and friends) lives in App.css,
// which App.jsx imports in production.
import '@/App.css';

const feature = await loadFeature('./tooltips.feature');
let screen;

function visibleTooltip() {
  return document.querySelector('[data-slot="tooltip-content"]');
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

  Scenario('Reaching a toolbar button with the keyboard names it at once', ({ Given, When, Then }) => {
    Given('the wiki formatting toolbar is open', openToolbar);
    When('the "Numbered list" toolbar button gets keyboard focus', () => {
      toolbarButton('Numbered list').element().focus();
    });
    Then('the tooltip "Numbered list" with the numbered list shortcut appears at once', async () => {
      await expect.poll(visibleTooltip, { timeout: 250, interval: 10 }).not.toBeNull();
      expectTooltip('Numbered list', SHORTCUTS.numberedList);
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
    When('the "Bold" toolbar button gets keyboard focus', () => {
      toolbarButton('Bold').element().focus();
    });
    Then('the tooltip is stacked above the toolbar', async () => {
      await expect.poll(visibleTooltip, { timeout: 1_000 }).not.toBeNull();
      const layer = visibleTooltip().closest('[data-radix-popper-content-wrapper]') ?? visibleTooltip();
      const toolbarZ = Number(getComputedStyle(screen.getByTestId('wiki-floating-toolbar').element()).zIndex);
      const tooltipZ = Number(getComputedStyle(layer).zIndex);
      expect(toolbarZ).toBeGreaterThan(0);
      expect(tooltipZ).toBeGreaterThan(toolbarZ);
    });
  });
});
