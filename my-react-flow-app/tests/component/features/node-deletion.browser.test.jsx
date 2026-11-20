import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { readGraphRecord } from '@/yjs/graphRecords';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./node-deletion.feature');

const SAVED_WIKI_TEXT = 'Saved starting text.';
const TYPED_WIKI_TEXT = 'Typed before deleting.';
// The concepts and the arrow are told apart by their UUID; the titles are only what the canvas shows.
const CONCEPTS = { 'Luna Rivers': 'entity-a', 'The Neon Collective': 'entity-b' };
const ARROW = 'edge-a-b';

let screen;
let ydoc;

const node = (id) => screen.getByTestId(`rf__node-${id}`);
const hasEntity = (id) => ydoc.getMap('entities').has(id);
const hasArrow = (id) => ydoc.getMap('edges').has(id);
const renderedArrow = (id) => document.querySelector(`.react-flow__edge[data-id="${id}"]`);
const undoButton = () => screen.getByRole('button', { name: /^(Undo|Nothing to undo)/ });
const editorElement = () => document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');

async function focusConcept(id) {
  await expect.element(node(id)).toBeVisible();
  node(id).element().focus();
  await expect.element(node(id)).toHaveFocus();
}

async function expectGone(titles) {
  for (const title of titles) {
    const id = CONCEPTS[title];
    await expect.element(node(id)).not.toBeInTheDocument();
    expect(hasEntity(id)).toBe(false);
  }
  expect(hasArrow(ARROW)).toBe(false);
  expect(renderedArrow(ARROW)).toBeNull();
}

// Back means the very concepts and arrow that were deleted: the same UUIDs, not look-alikes with the same title.
async function expectBack(titles) {
  for (const title of titles) {
    const id = CONCEPTS[title];
    await expect.element(node(id)).toBeVisible();
    await expect.element(node(id).getByTestId('node-title')).toHaveTextContent(title);
    expect(readGraphRecord(ydoc.getMap('entities').get(id)).concept_uuid).toBe(id);
  }
  expect(readGraphRecord(ydoc.getMap('edges').get(ARROW)).arrow_uuid).toBe(ARROW);
  await expect.poll(() => renderedArrow(ARROW)).not.toBeNull();
}

const noDialogIsOpen = () => expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
const expectUndoDisabled = () => expect.element(undoButton()).toHaveAttribute('aria-disabled', 'true');

describeFeature(feature, ({ AfterEachScenario, Background, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    await cleanup();
    ydoc = null;
  });

  Background(({ Given, And }) => {
    Given('the graph with "Luna Rivers" and "The Neon Collective" is open', async () => {
      screen = await render(
        <GraphWorkspace undoToolbar initialWiki={SAVED_WIKI_TEXT} onDocumentReady={(document) => { ydoc = document; }} />,
      );
      await expect.element(node('entity-a')).toBeVisible();
      await expect.element(node('entity-b')).toBeVisible();
    });
    And('I wrote "Typed before deleting." in the wiki article of "Luna Rivers"', async () => {
      await expect.poll(() => editorElement()?.textContent).toBe(SAVED_WIKI_TEXT);
      const editor = editorElement();
      editor.focus();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      await userEvent.keyboard(TYPED_WIKI_TEXT);
      await expect.poll(() => editorElement().textContent).toBe(SAVED_WIKI_TEXT + TYPED_WIKI_TEXT);
    });
  });

  const wikiReadsWhatWasWritten = async () => {
    // Undo does not reopen the wiki; opening it again shows what the document kept.
    await node('entity-a').click();
    await expect.poll(() => editorElement()?.textContent).toBe(SAVED_WIKI_TEXT + TYPED_WIKI_TEXT);
  };

  ScenarioOutline('Deleting the focused concept with Backspace or Delete', ({ When, Then, And }, variables) => {
    When('I press <key> while "Luna Rivers" is focused', async () => {
      await focusConcept('entity-a');
      await userEvent.keyboard(`{${variables.key}}`);
    });
    Then('no dialog is open', noDialogIsOpen);
    And('"Luna Rivers" and the arrow "member of" are gone', () => expectGone(['Luna Rivers']));
    When('I click the Undo button', () => undoButton().click());
    Then('"Luna Rivers" and the arrow "member of" are back under their own identity', () => expectBack(['Luna Rivers']));
    And('the Undo button is disabled', expectUndoDisabled);
    And('the wiki article of "Luna Rivers" reads its saved text and "Typed before deleting."', wikiReadsWhatWasWritten);
  });

  Scenario('Deleting from the context menu', ({ When, Then, And }) => {
    When('I choose "Delete concept" in the context menu of "Luna Rivers"', async () => {
      await node('entity-a').click({ button: 'right' });
      await screen.getByTestId('context-menu-delete-concept').click();
    });
    Then('no dialog is open', noDialogIsOpen);
    And('"Luna Rivers" and the arrow "member of" are gone', () => expectGone(['Luna Rivers']));
    When('I click the Undo button', () => undoButton().click());
    Then('"Luna Rivers" and the arrow "member of" are back under their own identity', () => expectBack(['Luna Rivers']));
    And('the Undo button is disabled', expectUndoDisabled);
    And('the wiki article of "Luna Rivers" reads its saved text and "Typed before deleting."', wikiReadsWhatWasWritten);
  });

  Scenario('Deleting both selected concepts takes one Undo to bring back', ({ When, Then, And }) => {
    When('I select both concepts and press Backspace', async () => {
      await node('entity-a').click({ modifiers: ['Shift'] });
      await node('entity-b').click({ modifiers: ['Shift'] });
      await expect.poll(() => document.querySelectorAll('.react-flow__node.selected').length).toBe(2);
      await focusConcept('entity-b');
      await userEvent.keyboard('{Backspace}');
    });
    Then('no dialog is open', noDialogIsOpen);
    And('"Luna Rivers", "The Neon Collective" and the arrow "member of" are gone', () => expectGone(['Luna Rivers', 'The Neon Collective']));
    When('I click the Undo button', () => undoButton().click());
    Then('"Luna Rivers", "The Neon Collective" and the arrow "member of" are back under their own identity',
      () => expectBack(['Luna Rivers', 'The Neon Collective']));
    And('the Undo button is disabled', expectUndoDisabled);
    And('the wiki article of "Luna Rivers" reads its saved text and "Typed before deleting."', wikiReadsWhatWasWritten);
  });
});
