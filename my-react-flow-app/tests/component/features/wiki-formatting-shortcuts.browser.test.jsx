import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { IS_MAC } from '@/utils/platform';

const feature = await loadFeature('./wiki-formatting-shortcuts.feature');
let screen;

function editorElement() {
  const element = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  if (!(element instanceof HTMLElement)) throw new Error('Wiki editor is unavailable');
  return element;
}

function exactTextNode(text) {
  const walker = document.createTreeWalker(editorElement(), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent === text) return node;
  }
  throw new Error(`Exact text node not found: ${text}`);
}

async function newLine() {
  const editor = editorElement();
  await userEvent.click(editor);
  await userEvent.keyboard(IS_MAC ? '{Meta>}{ArrowDown}{/Meta}{Enter}' : '{Control>}{End}{/Control}{Enter}');
}

async function typePlain(text) {
  await newLine();
  await userEvent.keyboard(text);
}

function selectExact(text) {
  const node = exactTextNode(text);
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorElement().focus();
  document.dispatchEvent(new Event('selectionchange'));
  expect(selection.isCollapsed).toBe(false);
  expect(selection.toString()).toBe(text);
}

async function typeAndSelect(text) {
  await typePlain(text);
  selectExact(text);
}

async function modifierKey(key) {
  await userEvent.keyboard(IS_MAC ? `{Meta>}${key}{/Meta}` : `{Control>}${key}{/Control}`);
}

async function modifierShift(key) {
  await userEvent.keyboard(IS_MAC
    ? `{Meta>}{Shift>}${key}{/Shift}{/Meta}`
    : `{Control>}{Shift>}${key}{/Shift}{/Control}`);
}

async function typeListItem(kind, text) {
  await newLine();
  await userEvent.keyboard(kind === 'bullet' ? '- ' : '1. ');
  await userEvent.keyboard(text);
}

function closestForText(text, selector) {
  return exactTextNode(text).parentElement?.closest(selector) ?? null;
}

async function typeTwoItemList(kind, first, second) {
  await typeListItem(kind, first);
  await userEvent.keyboard(`{Enter}${second}`);
  const firstNode = exactTextNode(first);
  const secondNode = exactTextNode(second);
  const range = document.createRange();
  range.setStart(firstNode, 0);
  range.setEnd(secondNode, second.length);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorElement().focus();
  document.dispatchEvent(new Event('selectionchange'));
  expect(selection.toString()).toContain(first);
  expect(selection.toString()).toContain(second);
}

async function typeAndExitEmptyItem(kind, text) {
  await typeListItem(kind, text);
  await userEvent.keyboard('{Enter}{Enter}');
}

function expectPlainParagraph(text) {
  const parent = exactTextNode(text).parentElement;
  expect(parent?.closest('p')).not.toBeNull();
  expect(parent?.closest('ul, ol')).toBeNull();
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('an isolated wiki containing the seeded H2 "Early Career"', async () => {
      screen = await render(<GraphWorkspace initialWiki="## Early Career" />);
      await expect.element(screen.getByRole('heading', { name: 'Early Career', level: 2 })).toBeVisible();
    });
  });

  Scenario('Toggle bold with the platform modifier shortcut', ({ When, And, Then }) => {
    When('I type and select "phase one bold text"', () => typeAndSelect('phase one bold text'));
    And('I press the platform modifier B shortcut', () => modifierKey('b'));
    Then('exact text "phase one bold text" is bold', () => {
      expect(closestForText('phase one bold text', 'strong, b')).not.toBeNull();
    });
  });

  Scenario('Seeded markdown headings render as headings', ({ Then }) => {
    Then('"Early Career" is an H2 without a visible markdown marker', async () => {
      await expect.element(screen.getByRole('heading', { name: 'Early Career', level: 2 })).toBeVisible();
      expect(editorElement().textContent).not.toContain('## Early Career');
    });
  });

  Scenario('Convert a typed markdown marker into a bullet list', ({ When, Then }) => {
    When('I type a new bullet item "typed bullet item"', () => typeListItem('bullet', 'typed bullet item'));
    Then('"typed bullet item" is inside a bullet list', () => {
      expect(closestForText('typed bullet item', 'ul')).not.toBeNull();
    });
  });

  Scenario('Convert a typed markdown marker into a numbered list', ({ When, Then }) => {
    When('I type a new numbered item "typed numbered item"', () => typeListItem('number', 'typed numbered item'));
    Then('"typed numbered item" is inside a numbered list', () => {
      expect(closestForText('typed numbered item', 'ol')).not.toBeNull();
    });
  });

  Scenario('Toggle numbered list with the platform modifier shift 7 shortcut', ({ When, And, Then }) => {
    When('I type a plain line "shortcut numbered item"', () => typePlain('shortcut numbered item'));
    And('I press platform modifier shift 7', () => modifierShift('7'));
    Then('"shortcut numbered item" is inside a numbered list', () => {
      expect(closestForText('shortcut numbered item', 'ol')).not.toBeNull();
    });
  });

  Scenario('Toggle bullet list with the platform modifier shift 8 shortcut', ({ When, And, Then }) => {
    When('I type a plain line "shortcut bullet item"', () => typePlain('shortcut bullet item'));
    And('I press platform modifier shift 8', () => modifierShift('8'));
    Then('"shortcut bullet item" is inside a bullet list', () => {
      expect(closestForText('shortcut bullet item', 'ul')).not.toBeNull();
    });
  });

  Scenario('Platform modifier shift 9 is not a formatting shortcut', ({ When, And, Then }) => {
    When('I type a plain line "not a quote shortcut"', () => typePlain('not a quote shortcut'));
    And('I press platform modifier shift 9', () => modifierShift('9'));
    Then('exact text "not a quote shortcut" remains in a plain paragraph', () => expectPlainParagraph('not a quote shortcut'));
  });

  Scenario('Toggle numbered list off with the platform modifier shift 7 shortcut', ({ Given, When, Then }) => {
    Given('a numbered list item "numbered off item" exists', async () => {
      await typeListItem('number', 'numbered off item');
      expect(closestForText('numbered off item', 'ol')).not.toBeNull();
    });
    When('I press platform modifier shift 7', () => modifierShift('7'));
    Then('exact text "numbered off item" remains in a plain paragraph', () => expectPlainParagraph('numbered off item'));
  });

  Scenario('Toggle bullet list off with the platform modifier shift 8 shortcut', ({ Given, When, Then }) => {
    Given('a bullet list item "bullet off item" exists', async () => {
      await typeListItem('bullet', 'bullet off item');
      expect(closestForText('bullet off item', 'ul')).not.toBeNull();
    });
    When('I press platform modifier shift 8', () => modifierShift('8'));
    Then('exact text "bullet off item" remains in a plain paragraph', () => expectPlainParagraph('bullet off item'));
  });

  Scenario('Toggling a numbered list off preserves a multi-paragraph selection', ({ Given, When, Then }) => {
    Given('a selected two-item numbered list containing "numbered first" and "numbered second"', () => (
      typeTwoItemList('number', 'numbered first', 'numbered second')
    ));
    When('I press platform modifier shift 7', () => modifierShift('7'));
    Then('both exact texts remain as separate paragraphs outside a list', () => {
      expectPlainParagraph('numbered first');
      expectPlainParagraph('numbered second');
      expect(exactTextNode('numbered first').parentElement).not.toBe(exactTextNode('numbered second').parentElement);
    });
  });

  Scenario('Toggling a bullet list off preserves a multi-paragraph selection', ({ Given, When, Then }) => {
    Given('a selected two-item bullet list containing "bullet first" and "bullet second"', () => (
      typeTwoItemList('bullet', 'bullet first', 'bullet second')
    ));
    When('I press platform modifier shift 8', () => modifierShift('8'));
    Then('both exact texts remain as separate paragraphs outside a list', () => {
      expectPlainParagraph('bullet first');
      expectPlainParagraph('bullet second');
      expect(exactTextNode('bullet first').parentElement).not.toBe(exactTextNode('bullet second').parentElement);
    });
  });

  Scenario('Press Enter on an empty bullet list item exits the list', ({ When, Then }) => {
    When('I type a bullet item "bullet before exit" and exit its empty successor with Enter', () => (
      typeAndExitEmptyItem('bullet', 'bullet before exit')
    ));
    Then('the caret is in a paragraph outside the bullet list', () => {
      const anchor = window.getSelection()?.anchorNode;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement;
      expect(element?.closest('p')).not.toBeNull();
      expect(element?.closest('ul')).toBeNull();
    });
  });

  Scenario('Press Enter on an empty numbered list item exits the list', ({ When, Then }) => {
    When('I type a numbered item "number before exit" and exit its empty successor with Enter', () => (
      typeAndExitEmptyItem('number', 'number before exit')
    ));
    Then('the caret is in a paragraph outside the numbered list', () => {
      const anchor = window.getSelection()?.anchorNode;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement;
      expect(element?.closest('p')).not.toBeNull();
      expect(element?.closest('ol')).toBeNull();
    });
  });

  Scenario('Exiting an empty bullet item keeps existing bullet items styled', ({ When, Then }) => {
    When('I type a bullet item "preserved bullet" and exit its empty successor with Enter', () => (
      typeAndExitEmptyItem('bullet', 'preserved bullet')
    ));
    Then('"preserved bullet" remains inside a bullet list', () => {
      expect(closestForText('preserved bullet', 'ul')).not.toBeNull();
    });
  });

  Scenario('Exiting an empty numbered item keeps existing numbered items styled', ({ When, Then }) => {
    When('I type a numbered item "preserved number" and exit its empty successor with Enter', () => (
      typeAndExitEmptyItem('number', 'preserved number')
    ));
    Then('"preserved number" remains inside a numbered list', () => {
      expect(closestForText('preserved number', 'ol')).not.toBeNull();
    });
  });

  Scenario('Underline shortcut is intentionally ignored', ({ When, And, Then }) => {
    When('I type and select "phase one plain text"', () => typeAndSelect('phase one plain text'));
    And('I press the platform modifier U shortcut', () => modifierKey('u'));
    Then('exact text "phase one plain text" remains present and not underlined', () => {
      const textNode = exactTextNode('phase one plain text');
      expect(textNode.parentElement.closest('u')).toBeNull();
      for (let element = textNode.parentElement; element; element = element.parentElement) {
        expect(getComputedStyle(element).textDecorationLine.split(' ')).not.toContain('underline');
        if (element === editorElement()) break;
      }
    });
  });
});
