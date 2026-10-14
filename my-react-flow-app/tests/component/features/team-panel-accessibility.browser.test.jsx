import '@/index.css';

import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { installComponentSession, ManagementShell } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./team-panel-accessibility.feature');

const ADMIN_ID = 'user-admin';
const TEAM_A = { team_id: 'team-a', name: 'Music Curators' };
const TEAM_B = { team_id: 'team-b', name: 'Culinary Editors' };

const members = [
  { user_id: ADMIN_ID, name: 'Admin', email: 'admin@example.com', is_owner: true },
  { user_id: 'user-bob', name: 'Bob de Vries', email: 'bob@example.com', is_owner: false },
  { user_id: 'user-carol', name: 'Carol Jansen', email: 'carol@example.com', is_owner: false },
];
const invitations = [
  {
    invitation_id: 'inv-1',
    email: 'dana@example.com',
    status: 'pending',
    invited_by_user_id: ADMIN_ID,
  },
];

async function renderTeams() {
  installComponentSession({ userId: ADMIN_ID, isAdmin: true });
  mswWorker.use(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/admin/users', () => HttpResponse.json([])),
    http.get('*/registry/teams', () => HttpResponse.json([TEAM_A, TEAM_B])),
    http.get('*/registry/teams/:teamId/members', () => HttpResponse.json(members)),
    http.get('*/registry/teams/:teamId/invitations', () => HttpResponse.json(invitations)),
  );
  const screen = await render(<ManagementShell initialPanel="teams" />);
  await expect.element(screen.getByTestId('team-detail-name')).toHaveTextContent(TEAM_A.name);
  // Members and invitations load after the team list. Waiting for them keeps
  // those requests inside the test that started them.
  await expect.element(screen.getByTestId('team-revoke-invitation-dana@example.com')).toBeVisible();
  return screen;
}

// Resolve any CSS colour (oklch, color-mix output, rgba) to sRGB through a
// canvas, so the contrast check measures what the browser actually paints.
const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function toRgba(colour) {
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = colour;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}
function composite([r, g, b, a], [br, bg, bb]) {
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}
function paintedBackground(element) {
  const layers = [];
  for (let node = element; node; node = node.parentElement) {
    const colour = toRgba(getComputedStyle(node).backgroundColor);
    if (colour[3] > 0) {
      layers.push(colour);
      if (colour[3] >= 1) break;
    }
  }
  return layers.reduceRight((under, layer) => composite(layer, under), [255, 255, 255]);
}
function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
// The focus indicator is either an outline or a box-shadow ring; take the
// first visible colour of whichever the element paints.
function focusIndicatorColour(element) {
  const style = getComputedStyle(element);
  if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) {
    return toRgba(style.outlineColor);
  }
  const colours = style.boxShadow.match(/(rgba?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}/gi) ?? [];
  return colours.map(toRgba).find((colour) => colour[3] > 0) ?? [0, 0, 0, 0];
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('The open team is announced as the current one', ({ Then }) => {
    Then('only the selected team row is marked as current, and the mark follows a new selection', async () => {
      const screen = await renderTeams();
      const first = screen.getByTestId(`teams-select-${TEAM_A.name}`);
      const second = screen.getByTestId(`teams-select-${TEAM_B.name}`);
      await expect.element(first).toHaveAttribute('aria-current', 'true');
      await expect.element(second).not.toHaveAttribute('aria-current');

      await second.click();
      await expect.element(second).toHaveAttribute('aria-current', 'true');
      await expect.element(first).not.toHaveAttribute('aria-current');
    });
  });

  Scenario('Member actions name the member they act on', ({ Then }) => {
    Then("each member's Make owner and Remove buttons carry that member's name", async () => {
      const screen = await renderTeams();
      for (const name of ['Bob de Vries', 'Carol Jansen']) {
        await expect.element(screen.getByRole('button', { name: `Make owner: ${name}`, exact: true })).toBeVisible();
        await expect.element(screen.getByRole('button', { name: `Remove: ${name}`, exact: true })).toBeVisible();
      }
    });
  });

  Scenario('Revoking an invitation names the invited address', ({ Then }) => {
    Then('the Revoke button of a pending invitation carries its email address', async () => {
      const screen = await renderTeams();
      await expect.element(
        screen.getByRole('button', { name: 'Revoke: dana@example.com', exact: true }),
      ).toBeVisible();
    });
  });

  Scenario('The panel title is not repeated inside the panel', ({ Then }) => {
    Then('the drawer shows exactly one heading named "Teams"', async () => {
      const screen = await renderTeams();
      expect(screen.getByRole('heading', { name: 'Teams', exact: true }).elements()).toHaveLength(1);
    });
  });

  Scenario('Keyboard focus on a team row is visible against the paper', ({ Then }) => {
    Then('a keyboard-focused team row draws a focus ring of at least 3:1 against its background', async () => {
      const screen = await renderTeams();
      const row = screen.getByTestId(`teams-select-${TEAM_B.name}`).element();
      screen.getByTestId(`teams-select-${TEAM_A.name}`).element().focus();
      // Arrowing onto a row also selects it, so this measures the ring on the
      // deepest paper step the list paints.
      await userEvent.keyboard('{ArrowDown}');
      await expect.element(row).toHaveAttribute('aria-current', 'true');
      expect(document.activeElement).toBe(row);
      // Selecting Team B loads its members and invitations; the invitation row
      // disappears until they arrive. Let that finish inside this test.
      await expect.element(screen.getByTestId('team-revoke-invitation-dana@example.com')).toBeVisible();

      const background = paintedBackground(row);
      const ring = composite(focusIndicatorColour(row), background);
      expect(contrast(ring, background)).toBeGreaterThanOrEqual(3);
    });
  });

  Scenario('Dialogs opened from the panel sit on warm paper', ({ Then }) => {
    Then('the create-team dialog surface is warm paper, not white', async () => {
      const screen = await renderTeams();
      await screen.getByTestId('teams-create-button').click();
      const dialog = screen.getByTestId('teams-create-dialog');
      await expect.element(dialog).toBeVisible();
      expect(getComputedStyle(dialog.element()).backgroundColor).toBe('rgb(251, 248, 243)');
    });
  });
});
