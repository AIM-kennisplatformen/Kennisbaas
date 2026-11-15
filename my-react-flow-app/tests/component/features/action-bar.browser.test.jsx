import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { FloatingButtonBar } from '@/components/FloatingButtonBar';

const feature = await loadFeature('./action-bar.feature');
const initialViewport = { width: innerWidth, height: innerHeight };
const actions = ['cut', 'copy', 'paste', 'undo', 'redo', 'fit'];
let screen;
let commands;
let activeControl;
let restingFill;

const control = (name) => name === 'fit'
  ? screen.getByRole('button', { name: 'Fit Map', exact: true })
  : screen.getByTestId(name === 'help' ? 'help-button' : ['undo', 'redo'].includes(name) ? `${name}-button` : `clipboard-${name}-button`);

async function renderBar(unavailable = false) {
  commands = { dispatch: vi.fn(), copy: vi.fn(), cut: vi.fn(), paste: vi.fn() };
  screen = await render(<>
    <button type="button" data-testid="tab-start">Before the bar</button>
    <FloatingButtonBar dispatch={commands.dispatch} isAnimating={unavailable}
      clipboard={{ canCopy: !unavailable, canCut: !unavailable, canPaste: !unavailable, copy: commands.copy, cut: commands.cut, paste: commands.paste }}
      history={{ canUserMutate: true, canUndo: !unavailable, canRedo: !unavailable, undoLabel: 'move of Jazz', redoLabel: 'rename of Jazz' }} />
  </>);
}

function colorOnWhite(color, opacity = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, 1, 1);
  context.globalAlpha = opacity;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}

function fillOf(element) {
  return colorOnWhite(getComputedStyle(element).backgroundColor);
}

function focusIndicator(element) {
  const style = getComputedStyle(element);
  return { outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
    shadow: style.boxShadow !== 'none' && style.boxShadow.includes('inset') };
}

async function tabTo(target) {
  await screen.getByTestId('tab-start').click();
  for (let step = 0; step < 14 && document.activeElement !== target.element(); step += 1) await userEvent.tab();
  await expect.element(target).toHaveFocus();
}

describeFeature(feature, ({ AfterEachScenario, ScenarioOutline, Scenario }) => {
  AfterEachScenario(async () => { await cleanup(); await page.viewport(initialViewport.width, initialViewport.height); });

  ScenarioOutline('Every enabled action has visible hover and keyboard focus', ({ Given, When, Then }, { action }) => {
    Given('all editor actions are available', () => renderBar());
    When('I hover the "<action>" control', async () => {
      activeControl = control(action);
      restingFill = fillOf(activeControl.element());
      await activeControl.hover();
    });
    Then('its hover fill is visibly different from the resting bar', async () => {
      await expect.poll(() => fillOf(activeControl.element()).reduce((difference, channel, index) => difference + Math.abs(channel - restingFill[index]), 0)).toBeGreaterThan(30);
    });
    When('I reach that control with Tab', () => tabTo(activeControl));
    Then('its focus indicator is visible without being clipped', async () => {
      await expect.poll(() => {
        const indicator = focusIndicator(activeControl.element());
        return indicator.outline || indicator.shadow;
      }).toBe(true);
      const bounds = activeControl.element().getBoundingClientRect();
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(innerWidth);
    });
  });

  Scenario('Disabled actions are clearly inactive but remain keyboard accessible', ({ Given, Then, When }) => {
    Given('the editor actions are unavailable during an animation', () => renderBar(true));
    Then('the unavailable icons are clearly faded', () => {
      for (const name of actions) {
        const button = control(name).element();
        expect(button.getAttribute('aria-disabled')).toBe('true');
        const icon = button.querySelector('svg');
        const ink = colorOnWhite(getComputedStyle(icon).color,
          Number(getComputedStyle(button).opacity) * Number(getComputedStyle(icon).opacity));
        expect(Math.min(...ink)).toBeGreaterThan(185);
      }
    });
    When('I Tab through and activate the unavailable actions', async () => {
      for (const name of actions) {
        const button = control(name);
        await tabTo(button);
        await userEvent.keyboard('{Enter}');
        await expect.element(button).toHaveFocus();
        const indicator = focusIndicator(button.element());
        expect(indicator.outline || indicator.shadow).toBe(true);
      }
    });
    Then('every unavailable action keeps focus without running a command', () => {
      expect(commands.dispatch).not.toHaveBeenCalled();
      expect(commands.copy).not.toHaveBeenCalled();
      expect(commands.cut).not.toHaveBeenCalled();
      expect(commands.paste).not.toHaveBeenCalled();
    });
  });

  Scenario('Clipboard history and view actions share one bar', ({ Given, Then, And }) => {
    Given('all editor actions are available', () => renderBar());
    Then('clipboard history and view controls share one background with group dividers', () => {
      const bar = screen.getByTestId('floating-action-toolbar').element();
      expect(parseFloat(getComputedStyle(bar).borderTopWidth)).toBeGreaterThanOrEqual(1);
      expect(getComputedStyle(bar).boxShadow).not.toBe('none');
      const groups = [...bar.querySelectorAll('[data-action-section]')];
      expect(groups).toHaveLength(3);
      expect(groups.every(group => getComputedStyle(group).boxShadow === 'none')).toBe(true);
      expect(groups.slice(1).every(group => parseFloat(getComputedStyle(group).borderLeftWidth) >= 1)).toBe(true);
    });
    And('the help circle extends above and below that bar', () => {
      const bar = screen.getByTestId('floating-action-toolbar').element().getBoundingClientRect();
      const help = control('help').element().getBoundingClientRect();
      expect(Math.abs(help.width - help.height)).toBeLessThan(1);
      expect(help.top).toBeLessThan(bar.top - 2);
      expect(help.bottom).toBeGreaterThan(bar.bottom + 2);
    });
  });

  Scenario('The protruding help control remains clickable on a narrow screen', ({ Given, Then, When }) => {
    Given('all editor actions are available on a narrow screen', async () => { await page.viewport(390, 844); await renderBar(); });
    Then('the full bar and all its controls fit on screen', () => {
      const bar = screen.getByTestId('floating-action-toolbar').element().getBoundingClientRect();
      expect(bar.left).toBeGreaterThanOrEqual(0);
      expect(bar.right).toBeLessThanOrEqual(innerWidth);
      for (const name of [...actions, 'help']) {
        const bounds = control(name).element().getBoundingClientRect();
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(innerWidth);
      }
    });
    When('I click the part of the help circle above the bar', async () => {
      const help = control('help').element().getBoundingClientRect();
      await control('help').click({ position: { x: help.width / 2, y: 1 } });
    });
    Then('the help manual opens', async () => { await expect.element(screen.getByRole('dialog', { name: 'How Kennisbaas works' })).toBeVisible(); });
  });
});
