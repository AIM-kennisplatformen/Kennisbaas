import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./wiki-floating-toolbar.feature');
let screen;

function editorElement() {
  const element = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  if (!(element instanceof HTMLElement)) throw new Error('Wiki editor is unavailable');
  return element;
}

function findTextNode(text) {
  const walker = document.createTreeWalker(editorElement(), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent === text) return node;
  }
  throw new Error(`Exact editor text not found: ${text}`);
}

async function typeAndSelect(text) {
  const editor = screen.getByTestId('component-detail-panel').getByRole('textbox');
  await editor.click();
  await userEvent.keyboard(text);
  const node = findTextNode(text);
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorElement().focus();
  document.dispatchEvent(new Event('selectionchange'));
  expect(selection.toString()).toBe(text);
  await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
}

function exactTextParent(text) {
  return findTextNode(text).parentElement;
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('an isolated editable wiki', async () => {
      screen = await render(<GraphWorkspace initialWiki="" />);
      await expect.element(screen.getByTestId('component-detail-panel').getByRole('textbox')).toBeEnabled();
    });
  });

  Scenario('Selecting text shows the floating toolbar', ({ When, Then }) => {
    When('I type and select "phase two toolbar text"', () => typeAndSelect('phase two toolbar text'));
    Then('the wiki floating toolbar is visible', async () => {
      await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
    });
  });

  Scenario('Bold toolbar button formats selected text', ({ When, And, Then }) => {
    When('I type and select "phase two bold toolbar text"', () => typeAndSelect('phase two bold toolbar text'));
    And('I activate the exact "Bold" toolbar action', () => screen.getByRole('button', { name: 'Bold', exact: true }).click());
    Then('exact text "phase two bold toolbar text" is bold', () => {
      expect(exactTextParent('phase two bold toolbar text').closest('strong, b')).not.toBeNull();
    });
  });

  Scenario('Heading dropdown converts selected text to H2', ({ When, And, Then }) => {
    When('I type and select "phase two heading toolbar text"', () => typeAndSelect('phase two heading toolbar text'));
    And('I choose heading level H2', () => screen.getByTestId('wiki-heading-dropdown').selectOptions('h2'));
    Then('exact text "phase two heading toolbar text" is in an H2 element', () => {
      expect(exactTextParent('phase two heading toolbar text').closest('h2')).not.toBeNull();
    });
  });

  Scenario('Code block toolbar button toggles back to paragraph', ({ When, And, Then }) => {
    When('I type and select "phase two code block toolbar text"', () => typeAndSelect('phase two code block toolbar text'));
    And('I activate the exact "Code block" toolbar action twice', async () => {
      const action = screen.getByRole('button', { name: 'Code Block', exact: true });
      await action.click();
      await screen.getByRole('button', { name: 'Code Block', exact: true }).click();
    });
    Then('exact text "phase two code block toolbar text" is in a paragraph and not a code block', () => {
      const parent = exactTextParent('phase two code block toolbar text');
      expect(parent.closest('p')).not.toBeNull();
      expect(parent.closest('pre, code')).toBeNull();
    });
  });

  Scenario('Blockquote toolbar button wraps the selection in a blockquote', ({ When, And, Then }) => {
    When('I type and select "phase two distinctive quote text"', () => typeAndSelect('phase two distinctive quote text'));
    And('I activate the exact "Blockquote" toolbar action', () => screen.getByRole('button', { name: 'Blockquote', exact: true }).click());
    Then('exact text "phase two distinctive quote text" is in a blockquote', () => {
      expect(exactTextParent('phase two distinctive quote text').closest('blockquote')).not.toBeNull();
    });
  });

  Scenario('Collapsing the selection hides the floating toolbar', ({ When, And, Then }) => {
    When('I type and select "phase two hidden toolbar text"', () => typeAndSelect('phase two hidden toolbar text'));
    And('I collapse the selection with a real arrow key', async () => {
      await userEvent.keyboard('{ArrowRight}');
    });
    Then('the wiki floating toolbar is absent', async () => {
      await expect.element(screen.getByTestId('wiki-floating-toolbar')).not.toBeInTheDocument();
    });
  });
});
