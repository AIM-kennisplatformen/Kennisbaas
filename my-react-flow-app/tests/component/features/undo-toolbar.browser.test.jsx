import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';

import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { IS_MAC } from '@/utils/platform';
import { createEdgeRecord, readGraphRecord, setGraphField, setGraphPosition } from '@/yjs/graphRecords';
import schema from '../../fixtures/musicSchema.json';
import { ManagementDrawer } from '@/components/management/ManagementDrawer';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./undo-toolbar.feature');

const MOD = IS_MAC ? 'Meta' : 'Control';
const UNDO_SHORTCUT = IS_MAC ? '⌘Z' : 'Ctrl+Z';
const REDO_SHORTCUT = IS_MAC ? '⌘⇧Z' : 'Ctrl+Y';
const SAVED_WIKI_TEXT = 'Saved starting text.';
const FIRST_PLACE = { 'entity-a': { x: 40, y: 60 }, 'entity-b': { x: 320, y: 180 } };
const NEW_PLACE = { x: 200, y: 400 };
const FAR_AWAY = { x: 4000, y: 3000 };
const COVERING_PANEL_WIDTH = 300;
const LONG_NAME = 'abcdefghij'.repeat(4) + 'klmno';

let screen;
let ydoc;
let binding;
let remote;
let workspaceProps;
let startViewport;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const node = (id) => screen.getByTestId(`rf__node-${id}`);
const stored = (id) => readGraphRecord(ydoc.getMap('entities').get(id));
const positionOf = (id) => ({ x: stored(id).position_x, y: stored(id).position_y });
const trigger = (kind) => screen.getByTestId(`${kind}-trigger`);
const BUTTON_NAMES = { undo: /^(Undo|Nothing to undo)/, redo: /^(Redo|Nothing to redo)/ };
const button = (kind) => screen.getByRole('button', { name: BUTTON_NAMES[kind] });
const bubble = () => screen.getByRole('status');
const undoGroup = () => screen.getByRole('group', { name: 'Undo and redo' });
// Disabled buttons keep focus, so they are `aria-disabled` rather than `disabled`.
const expectDisabled = (kind) => expect.element(button(kind)).toHaveAttribute('aria-disabled', 'true');
const expectEnabled = (kind) => expect.element(button(kind)).toHaveAttribute('aria-disabled', 'false');
const COLLABORATORS = new Map([[7, { user: { name: 'Nina Simone', color: '#14B8A6' } }]]);

const captureDocument = (value) => { ydoc = value; };
const captureBinding = (value) => { binding = value; };

async function openWorkspace(overrides = {}) {
  workspaceProps = {
    undoToolbar: true,
    initialWiki: SAVED_WIKI_TEXT,
    onDocumentReady: captureDocument,
    onBindingReady: captureBinding,
    collaborators: COLLABORATORS,
    ...overrides,
  };
  screen = await render(<GraphWorkspace {...workspaceProps} />);
  await expect.element(node('entity-a')).toBeVisible();
  await expect.element(node('entity-b')).toBeVisible();
}

async function rerenderWorkspace(overrides) {
  workspaceProps = { ...workspaceProps, ...overrides };
  await screen.rerender(<GraphWorkspace {...workspaceProps} />);
}

// ---- tooltips and messages -------------------------------------------------------------------

async function tooltipOf(kind) {
  // A click closes the tooltip and the pointer may still rest on the button: leave it before hovering.
  await userEvent.unhover(trigger(kind));
  await trigger(kind).hover();
  const tooltip = screen.getByRole('tooltip');
  await expect.element(tooltip).toBeInTheDocument();
  const text = tooltip.element().textContent;
  await userEvent.unhover(trigger(kind));
  await expect.element(screen.getByRole('tooltip')).not.toBeInTheDocument();
  return text;
}

async function expectTooltip(kind, label, shortcut) {
  const text = await tooltipOf(kind);
  expect(text.startsWith(label)).toBe(true);
  expect(text.slice(label.length).trim()).toBe(shortcut ?? '');
}

async function expectEnabledWithLabel(kind, label, shortcut) {
  await expectEnabled(kind);
  await expect.element(screen.getByRole('button', { name: label, exact: true })).toBeVisible();
  await expectTooltip(kind, label, shortcut);
}

async function bubbleIsEmpty() {
  await wait(100);
  expect(bubble().element().textContent).toBe('');
}

async function expectMessage(text) {
  await expect.poll(() => bubble().element().textContent).toBe(text);
}

// ---- graph actions through the real binding and UI --------------------------------------------

const JAZZ = {
  entity: { concept_uuid: 'entity-jazz', type_name: 'musician', label: 'Jazz', position_x: 300, position_y: 400 },
  edge: {
    arrow_uuid: 'edge-jazz', type_name: 'generic_arrow', source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-jazz',
    label_forward: 'plays', label_backward: 'played by', flipped_direction: false,
  },
};

async function renameOnCanvas(id, currentTitle, nextTitle) {
  await node(id).dblClick();
  const input = screen.getByLabelText(`Rename ${currentTitle}`);
  await expect.element(input).toBeVisible();
  await input.fill(nextTitle);
  await screen.getByLabelText(`Rename ${nextTitle}`).click();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => node(id).getByTestId('node-title').element().textContent).toBe(nextTitle);
}

const actions = {
  'create the concept "New concept"': () => binding.createEntity({
    concept_uuid: 'entity-new', type_name: 'unidentified_flying_concept', label: 'New concept', position_x: 200, position_y: 350,
  }),
  'create the concept "Jazz" with an arrow from "Luna Rivers"': () => binding.createEntityAndEdge(JAZZ.entity, JAZZ.edge),
  'delete the concept "Luna Rivers"': () => binding.deleteEntities(['entity-a']),
  'delete the arrow': () => binding.deleteEdge('edge-a-b'),
  'move the concept "Luna Rivers"': () => binding.updateEntityPosition('entity-a', NEW_PLACE),
  'move the concept "The Neon Collective"': () => binding.updateEntityPosition('entity-b', { x: 330, y: 540 }),
  'delete both concepts': () => binding.deleteEntities(['entity-a', 'entity-b']),
  'create an arrow "knows" between the two concepts': () => binding.createEdge({
    arrow_uuid: 'edge-knows', type_name: 'generic_arrow', source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-b',
    label_forward: 'knows', label_backward: 'known by', flipped_direction: false,
  }),
  'describe the concept "Luna Rivers" as "A pianist"': () => binding.updateEntityField('entity-a', 'description', 'A pianist'),
  'move both concepts': () => binding.syncAllPositions([
    { id: 'entity-a', position: NEW_PLACE }, { id: 'entity-b', position: { x: 330, y: 540 } },
  ]),
  'run a layout': () => binding.syncAllPositions([
    { id: 'entity-a', position: { x: 90, y: 90 } }, { id: 'entity-b', position: { x: 300, y: 300 } },
  ], { kind: 'layout' }),
  'rename the concept "Luna Rivers" to "Luna" on the canvas': () => renameOnCanvas('entity-a', 'Luna Rivers', 'Luna'),
  'rename the arrow to "plays with"': () => binding.updateEdgeField('edge-a-b', 'label_forward', 'plays with'),
  'change the type of "Luna Rivers" to "band"': () => binding.updateEntityType('entity-a', 'band'),
  'flip the arrow': () => binding.updateEdgeField('edge-a-b', 'flipped_direction', true),
};

async function perform(action) {
  const run = actions[action];
  if (!run) throw new Error(`Unknown action: ${action}`);
  const done = await run();
  if (done === false) throw new Error(`The action was refused: ${action}`);
}

const moveLuna = () => perform('move the concept "Luna Rivers"');
const moveBoth = () => perform('move both concepts');

// ---- a collaborator on a second document -------------------------------------------------------

function collaborate(edit) {
  if (!remote) {
    remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc));
  }
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc, Y.encodeStateVector(remote)), 'local');
  remote.transact(() => edit(remote.getMap('entities'), remote.getMap('edges')), 'collaborator');
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)), 'remote');
}

const collaboratorRenames = (id, label) => collaborate((entities) => setGraphField(entities.get(id), 'label', label, schema));

// ---- keyboard ----------------------------------------------------------------------------------

const MOD_Z = `{${MOD}>}z{/${MOD}}`;
const MOD_SHIFT_Z = `{${MOD}>}{Shift>}z{/Shift}{/${MOD}}`;
const MOD_Y = `{${MOD}>}y{/${MOD}}`;

// A real canvas target holds focus: a concept of the React Flow canvas.
async function focusCanvas() {
  node('entity-b').element().focus();
  expect(document.activeElement.closest('.react-flow')).not.toBeNull();
}

async function pressOnCanvas(keys) {
  await focusCanvas();
  await press(keys);
}

async function press(keys) {
  await userEvent.keyboard(keys);
  // A shortcut applies synchronously. Give one that wrongly acts time to show before "nothing happened" is asserted.
  await wait(100);
}

// ---- wiki ---------------------------------------------------------------------------------------

function editorElement() {
  const element = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  if (!(element instanceof HTMLElement)) throw new Error('Wiki editor is unavailable');
  return element;
}

async function typeInWiki(text) {
  const element = editorElement();
  element.focus();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  await userEvent.keyboard(text);
  await expect.poll(() => editorElement().textContent).toContain(text);
}

// ---- selection and viewport ---------------------------------------------------------------------

const selectedIds = () => [...document.querySelectorAll('.react-flow__node.selected')].map((element) => element.dataset.id).sort();

// The middle of the drawn arrow, relative to its element: the middle of the element's box is empty for a curve.
function pointOnArrow(id) {
  const edge = document.querySelector(`.react-flow__edge[data-id="${id}"]`);
  const path = edge.querySelector('path.react-flow__edge-interaction');
  const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
  const box = edge.getBoundingClientRect();
  return { x: point.x - box.left, y: point.y - box.top };
}

async function shiftClickLuna() {
  await node('entity-a').click({ modifiers: ['Shift'] });
  await expect.poll(selectedIds).toEqual(['entity-a']);
}

const selectedArrowIds = () => [...document.querySelectorAll('.react-flow__edge.selected')].map((element) => element.dataset.id ?? element.getAttribute('data-id')).sort();

function viewportTransform() {
  const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
  return { x: matrix.e, y: matrix.f, zoom: matrix.a };
}

async function settledViewport() {
  let previous = null;
  await expect.poll(() => {
    const current = JSON.stringify(viewportTransform());
    const settled = current === previous;
    previous = current;
    return settled;
  }, { interval: 150 }).toBe(true);
  return viewportTransform();
}

function isOnScreen(id) {
  const pane = document.querySelector('.react-flow').getBoundingClientRect();
  const rect = document.querySelector(`.react-flow__node[data-id="${id}"]`).getBoundingClientRect();
  return rect.left >= pane.left && rect.right <= pane.right && rect.top >= pane.top && rect.bottom <= pane.bottom;
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    await cleanup();
    remote?.destroy();
    remote = null;
    ydoc = null;
    binding = null;
    startViewport = null;
  });

  Background(({ Given }) => {
    Given('the graph with "Luna Rivers" and "The Neon Collective" is open', () => openWorkspace());
  });

  Scenario('The undo buttons sit at the bottom right, directly left of Fit map', ({ Then, And }) => {
    Then('the Undo and Redo buttons form one group directly left of the Fit map button', () => {
      const group = undoGroup().element().getBoundingClientRect();
      const fit = screen.getByRole('button', { name: 'Fit map', exact: true }).element().getBoundingClientRect();
      expect(group.right).toBeLessThanOrEqual(fit.left);
      expect(fit.left - group.right).toBeLessThanOrEqual(16);
      expect(Math.abs((group.top + group.bottom) / 2 - (fit.top + fit.bottom) / 2)).toBeLessThanOrEqual(4);
      const undo = button('undo').element().getBoundingClientRect();
      const redo = button('redo').element().getBoundingClientRect();
      expect(undo.right).toBeLessThanOrEqual(redo.left);
      expect(undo.left).toBeGreaterThanOrEqual(group.left);
      expect(redo.right).toBeLessThanOrEqual(group.right);
    });
    And('that group is at the bottom right of the graph, apart from the identity panel', () => {
      const workspace = screen.getByTestId('graph-workspace').element().getBoundingClientRect();
      // Clean-up layout sits directly right of Fit map; the help button ends the bar, in the outer corner.
      const fit = screen.getByRole('button', { name: 'Fit map', exact: true }).element().getBoundingClientRect();
      const layout = screen.getByTestId('cleanup-layout-button').element().getBoundingClientRect();
      expect(layout.left).toBeGreaterThanOrEqual(fit.right);
      expect(layout.left - fit.right).toBeLessThanOrEqual(16);
      const lastButton = screen.getByTestId('help-button').element().getBoundingClientRect();
      expect(lastButton.left).toBeGreaterThanOrEqual(layout.right);
      expect(workspace.right - lastButton.right).toBeLessThanOrEqual(32);
      expect(workspace.bottom - lastButton.bottom).toBeLessThanOrEqual(32);
      const group = undoGroup().element();
      expect(workspace.bottom - group.getBoundingClientRect().bottom).toBeLessThanOrEqual(32);
      const identity = screen.getByTestId('team-badge').element();
      expect(identity.contains(group)).toBe(false);
      expect(group.getBoundingClientRect().top).toBeGreaterThan(identity.getBoundingClientRect().bottom);
    });
  });

  Scenario('With nothing to undo or redo both buttons are disabled and say so', ({ Then, And }) => {
    Then('the Undo button is disabled and its tooltip reads "Nothing to undo"', async () => {
      await expectDisabled('undo');
      await expect.element(screen.getByRole('button', { name: 'Nothing to undo', exact: true })).toBeVisible();
      await expectTooltip('undo', 'Nothing to undo', null);
    });
    And('the Redo button is disabled and its tooltip reads "Nothing to redo"', async () => {
      await expectDisabled('redo');
      await expect.element(screen.getByRole('button', { name: 'Nothing to redo', exact: true })).toBeVisible();
      await expectTooltip('redo', 'Nothing to redo', null);
    });
  });

  ScenarioOutline('The Undo tooltip names the step it would revert', ({ When, Then }, variables) => {
    When('I <action>', () => perform(variables.action));
    Then('the Undo button is enabled, named "<tooltip>", and its tooltip reads "<tooltip>" with the undo shortcut',
      () => expectEnabledWithLabel('undo', variables.tooltip, UNDO_SHORTCUT));
  });

  Scenario('The Undo tooltip cuts a long name after 40 characters', ({ When, Then }) => {
    When('I rename the concept "Luna Rivers" to a name of 45 letters on the canvas', () => renameOnCanvas('entity-a', 'Luna Rivers', LONG_NAME));
    Then('the Undo tooltip reads the name cut after 40 letters with an ellipsis',
      () => expectEnabledWithLabel('undo', `Undo rename of “${LONG_NAME.slice(0, 40)}…”`, UNDO_SHORTCUT));
  });

  Scenario('The buttons undo and redo one step each', ({ When, And, Then }) => {
    When('I rename the concept "Luna Rivers" to "Luna" on the canvas', () => perform('rename the concept "Luna Rivers" to "Luna" on the canvas'));
    And('I click the Undo button', () => button('undo').click());
    Then('the renamed concept is titled "Luna Rivers"', async () => {
      await expect.poll(() => node('entity-a').getByTestId('node-title').element().textContent).toBe('Luna Rivers');
    });
    And('the Undo button is disabled', () => expectDisabled('undo'));
    And('the Redo button is enabled, named "Redo rename of “Luna”", and its tooltip reads "Redo rename of “Luna”" with the redo shortcut',
      () => expectEnabledWithLabel('redo', 'Redo rename of “Luna”', REDO_SHORTCUT));
    When('I click the Redo button', () => button('redo').click());
    Then('the renamed concept is titled "Luna"', async () => {
      await expect.poll(() => node('entity-a').getByTestId('node-title').element().textContent).toBe('Luna');
    });
    And('the Redo button is disabled', () => expectDisabled('redo'));
  });

  Scenario('Mod+Z, Mod+Shift+Z and Mod+Y on the canvas undo and redo a graph step', ({ When, And, Then }) => {
    When('I move the concept "Luna Rivers"', moveLuna);
    And('I press Mod+Z on the canvas', () => pressOnCanvas(MOD_Z));
    Then('"Luna Rivers" is back at its first place', () => expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']));
    When('I press Mod+Shift+Z on the canvas', () => pressOnCanvas(MOD_SHIFT_Z));
    Then('"Luna Rivers" is at its new place', () => expect.poll(() => positionOf('entity-a')).toEqual(NEW_PLACE));
    When('I press Mod+Z on the canvas again', () => pressOnCanvas(MOD_Z));
    Then('"Luna Rivers" is back at its first place once more', () => expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']));
    When('I press Mod+Y on the canvas', () => pressOnCanvas(MOD_Y));
    Then('"Luna Rivers" is again at its new place', () => expect.poll(() => positionOf('entity-a')).toEqual(NEW_PLACE));
  });

  const stillReads = (kind, label) => async () => {
    await expectEnabled(kind);
    await expect.element(screen.getByRole('button', { name: label, exact: true })).toBeVisible();
  };
  const offersToUndoRename = async () => {
    await expectEnabled('undo');
    await expect.element(screen.getByRole('button', { name: /^Undo rename of / })).toBeVisible();
  };
  const nothingUndone = async () => {
    await expectDisabled('redo');
    expect(positionOf('entity-a')).toEqual(NEW_PLACE);
  };

  Scenario('Mod+Z inside a concept label input leaves the graph history alone', ({ Given, When, And, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    When('I start renaming "Luna Rivers" on the canvas and type "Luna"', async () => {
      await node('entity-a').dblClick();
      await screen.getByLabelText('Rename Luna Rivers').fill('Luna');
    });
    And('I press Mod+Z inside the rename input', async () => {
      expect(document.activeElement.getAttribute('aria-label')).toBe('Rename Luna');
      await press(MOD_Z);
    });
    Then('the rename input is back to "Luna Rivers" through the browser\'s own text undo',
      () => expect.poll(() => document.querySelector('input[aria-label^="Rename "]').value).toBe('Luna Rivers'));
    And('nothing was undone in the graph', nothingUndone);
    And('the Undo button still offers to undo the rename', offersToUndoRename);
  });

  Scenario('Mod+Z inside a detail panel field leaves the graph history alone', ({ Given, And, When, Then }) => {
    Given('the graph is open with its detail panel', async () => {
      await cleanup();
      await openWorkspace({ realDetailPanel: true });
    });
    And('I moved the concept "Luna Rivers"', moveLuna);
    When('I start editing the concept title in the detail panel and type " Jr"', async () => {
      await node('entity-a').click();
      await expect.element(screen.getByTestId('detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
      await userEvent.click(document.querySelector('[data-testid="detail-panel"] h1'));
      await screen.getByLabelText('Edit concept title').click();
      await userEvent.keyboard('{End} Jr');
      expect(screen.getByLabelText('Edit concept title').element().value).toBe('Luna Rivers Jr');
    });
    And('I press Mod+Z inside the detail panel title input', async () => {
      expect(document.activeElement.getAttribute('aria-label')).toBe('Edit concept title');
      await press(MOD_Z);
    });
    Then('the browser\'s own text undo has taken back part of what I typed in the title input',
      async () => {
        const input = screen.getByLabelText('Edit concept title').element();
        await expect.poll(() => input.value.length).toBeLessThan('Luna Rivers Jr'.length);
        expect(input.value).toMatch(/^Luna Rivers/);
      });
    And('nothing was undone in the graph', nothingUndone);
    And('the Undo button still offers to undo the rename', offersToUndoRename);
  });

  Scenario('Mod+Z inside the wiki editor undoes wiki text, never the graph', ({ Given, When, And, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    When('I type " More words." at the end of the wiki article', () => typeInWiki(' More words.'));
    And('I press Mod+Z inside the wiki article', async () => {
      expect(editorElement().contains(document.activeElement)).toBe(true);
      await press(MOD_Z);
    });
    Then('the wiki article reads its saved text again', () => expect.poll(() => editorElement().textContent).toBe(SAVED_WIKI_TEXT));
    And('nothing was undone in the graph', nothingUndone);
    And('the Undo button still reads "Undo move of “Luna Rivers”"', stillReads('undo', 'Undo move of “Luna Rivers”'));
  });

  Scenario('The Undo button undoes the graph step and leaves the wiki text alone while the wiki editor has focus', ({ Given, When, And, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    When('I type " More words." at the end of the wiki article', () => typeInWiki(' More words.'));
    And('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is back at its first place', () => expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']));
    And('the wiki article still ends with " More words."', () => {
      expect(editorElement().textContent).toBe(`${SAVED_WIKI_TEXT} More words.`);
    });
  });

  Scenario('Buttons and shortcuts do nothing while editing is blocked, and the history is kept', ({ Given, When, Then, And }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    And('I moved the concept "The Neon Collective"', () => perform('move the concept "The Neon Collective"'));
    And('I undid the move of "The Neon Collective" with the Undo button', async () => {
      await button('undo').click();
      await expect.poll(() => positionOf('entity-b')).toEqual(FIRST_PLACE['entity-b']);
    });
    When('editing becomes blocked', () => rerenderWorkspace({ editingState: CollaborationEditing.BLOCKED }));
    Then('both toolbar buttons are disabled', async () => {
      await expectDisabled('undo');
      await expectDisabled('redo');
    });
    And('the Undo tooltip reads "Undo is unavailable while editing is paused"', () => expectTooltip('undo', 'Undo is unavailable while editing is paused', null));
    And('the Redo tooltip reads "Redo is unavailable while editing is paused"', () => expectTooltip('redo', 'Redo is unavailable while editing is paused', null));
    When('I press Mod+Z on the canvas', () => pressOnCanvas(MOD_Z));
    Then('"Luna Rivers" is at its new place', () => expect.poll(() => positionOf('entity-a')).toEqual(NEW_PLACE));
    And('the feedback bubble is empty', bubbleIsEmpty);
    When('I press Mod+Shift+Z on the canvas', () => pressOnCanvas(MOD_SHIFT_Z));
    And('I press Mod+Y on the canvas', () => pressOnCanvas(MOD_Y));
    Then('"The Neon Collective" is at its first place', () => expect(positionOf('entity-b')).toEqual(FIRST_PLACE['entity-b']));
    And('the feedback bubble is still empty', bubbleIsEmpty);
    When('editing is possible again', () => rerenderWorkspace({ editingState: CollaborationEditing.ENABLED }));
    Then('the Undo button is enabled and named "Undo move of “Luna Rivers”"', stillReads('undo', 'Undo move of “Luna Rivers”'));
    And('the Redo button is enabled and named "Redo move of “The Neon Collective”"', stillReads('redo', 'Redo move of “The Neon Collective”'));
  });

  Scenario('A fully applied undo shows no message', ({ When, And, Then }) => {
    When('I rename the concept "Luna Rivers" to "Luna" on the canvas', () => perform('rename the concept "Luna Rivers" to "Luna" on the canvas'));
    And('I click the Undo button', () => button('undo').click());
    Then('the feedback bubble is empty', async () => {
      await expect.poll(() => node('entity-a').getByTestId('node-title').element().textContent).toBe('Luna Rivers');
      await bubbleIsEmpty();
    });
  });

  const messageIsAnnounced = () => {
    expect(bubble().element().getAttribute('aria-live')).toBe('polite');
    expect(bubble().element().textContent).not.toMatch(/Nina|Simone|collaborator|someone/);
    const above = bubble().element().getBoundingClientRect();
    const group = undoGroup().element().getBoundingClientRect();
    expect(above.bottom).toBeLessThanOrEqual(group.top + 1);
    expect(above.right).toBeGreaterThan(group.left);
    expect(above.left).toBeLessThan(group.right);
  };

  Scenario('A collaborator moved one of the concepts afterwards', ({ Given, And, When, Then }) => {
    Given('I moved both concepts', moveBoth);
    And('a collaborator moved "The Neon Collective" afterwards', () => collaborate((entities) => setGraphPosition(entities.get('entity-b'), { x: 700, y: 500 })));
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is back at its first place', () => expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']));
    And('"The Neon Collective" stays where the collaborator put it', () => expect(positionOf('entity-b')).toEqual({ x: 700, y: 500 }));
    And('the message reads "Undid move of 2 concepts; 1 change kept because it was edited later."',
      () => expectMessage('Undid move of 2 concepts; 1 change kept because it was edited later.'));
    And('the message is a polite announcement anchored above the undo buttons that names nobody', messageIsAnnounced);
  });

  Scenario('A collaborator deleted a concept that my deleted concept was connected to', ({ Given, And, When, Then }) => {
    Given('I deleted the concept "Luna Rivers"', () => perform('delete the concept "Luna Rivers"'));
    And('a collaborator deleted "The Neon Collective" afterwards', () => collaborate((entities) => entities.delete('entity-b')));
    When('I click the Undo button', () => button('undo').click());
    Then('the concept "Luna Rivers" is back without its arrow', async () => {
      await expect.element(node('entity-a')).toBeVisible();
      expect(ydoc.getMap('edges').has('edge-a-b')).toBe(false);
    });
    And('the message reads "Undid delete of “Luna Rivers” and 1 arrow; 1 arrow not restored because a connected concept no longer exists."',
      () => expectMessage('Undid delete of “Luna Rivers” and 1 arrow; 1 arrow not restored because a connected concept no longer exists.'));
  });

  Scenario('A collaborator renamed the concept after my rename', ({ Given, And, When, Then }) => {
    Given('I renamed the concept "Luna Rivers" to "Luna" on the canvas', () => perform('rename the concept "Luna Rivers" to "Luna" on the canvas'));
    And('a collaborator renamed that concept to "Luna R." afterwards', () => collaboratorRenames('entity-a', 'Luna R.'));
    When('I click the Undo button', () => button('undo').click());
    Then('the renamed concept is titled "Luna R."', async () => {
      await expect.poll(() => node('entity-a').getByTestId('node-title').element().textContent).toBe('Luna R.');
    });
    And('the message reads "Not undone: “Luna” was changed by a later edit."',
      () => expectMessage('Not undone: “Luna” was changed by a later edit.'));
    And('the Undo button is disabled', () => expectDisabled('undo'));
  });

  Scenario('A collaborator connected an arrow to the concept I created', ({ Given, And, When, Then }) => {
    Given('I created the concept "Jazz" with an arrow from "Luna Rivers"', () => perform('create the concept "Jazz" with an arrow from "Luna Rivers"'));
    And('a collaborator connected an arrow from "The Neon Collective" to "Jazz"', () => collaborate((entities, edges) => edges.set('edge-theirs', createEdgeRecord({
      arrow_uuid: 'edge-theirs', type_name: 'generic_arrow', source_concept_uuid: 'entity-b', target_concept_uuid: 'entity-jazz',
      label_forward: 'inspired', label_backward: 'inspired by', flipped_direction: false,
    }, schema))));
    When('I click the Undo button', () => button('undo').click());
    Then('the concept "Jazz" still exists', () => {
      expect(ydoc.getMap('entities').has('entity-jazz')).toBe(true);
    });
    And('the message reads "Not undone: another arrow now connects to “Jazz”."',
      () => expectMessage('Not undone: another arrow now connects to “Jazz”.'));
  });

  Scenario('A redo that a later edit overtook says it was not redone', ({ Given, And, When, Then }) => {
    Given('I renamed the concept "Luna Rivers" to "Luna" on the canvas', () => perform('rename the concept "Luna Rivers" to "Luna" on the canvas'));
    And('I clicked the Undo button', () => button('undo').click());
    And('a collaborator renamed that concept to "Luna R." afterwards', () => collaboratorRenames('entity-a', 'Luna R.'));
    When('I click the Redo button', () => button('redo').click());
    Then('the renamed concept is titled "Luna R."', async () => {
      await expect.poll(() => node('entity-a').getByTestId('node-title').element().textContent).toBe('Luna R.');
    });
    And('the message reads "Not redone: “Luna” was changed by a later edit."',
      () => expectMessage('Not redone: “Luna” was changed by a later edit.'));
  });

  // The exact 4 s is pinned with fake timers in graph-history-feedback.browser.test.jsx; this only proves it happens.
  Scenario('The message disappears by itself', ({ Given, And, When, Then }) => {
    Given('I renamed the concept "Luna Rivers" to "Luna" on the canvas', () => perform('rename the concept "Luna Rivers" to "Luna" on the canvas'));
    And('a collaborator renamed that concept to "Luna R." afterwards', () => collaboratorRenames('entity-a', 'Luna R.'));
    When('I click the Undo button', () => button('undo').click());
    Then('the message reads "Not undone: “Luna” was changed by a later edit."',
      () => expectMessage('Not undone: “Luna” was changed by a later edit.'));
    And('the message disappears by itself', async () => {
      await expect.poll(() => bubble().element().textContent, { timeout: 15000 }).toBe('');
      await expect.element(bubble()).not.toBeVisible();
    });
  });

  Scenario('Undo selects the concepts the step changed and nothing else', ({ Given, And, When, Then }) => {
    Given('I moved both concepts', moveBoth);
    And('I renamed the concept "The Neon Collective" to "Neon" on the canvas', () => renameOnCanvas('entity-b', 'The Neon Collective', 'Neon'));
    And('I selected "Luna Rivers" by shift-clicking it', shiftClickLuna);
    When('I click the Undo button', () => button('undo').click());
    Then('only "The Neon Collective" is selected', () => expect.poll(selectedIds).toEqual(['entity-b']));
    When('I click the Undo button again', () => button('undo').click());
    Then('"Luna Rivers" and "The Neon Collective" are selected', () => expect.poll(selectedIds).toEqual(['entity-a', 'entity-b']));
  });

  Scenario('Undo replaces a selected arrow with the concepts the step changed', ({ Given, And, When, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    And('I selected the arrow "member of" by clicking it', async () => {
      await screen.getByTestId('rf__edge-edge-a-b').click({ position: pointOnArrow('edge-a-b') });
      await expect.poll(selectedArrowIds).toEqual(['edge-a-b']);
    });
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is selected and the arrow "member of" is not', async () => {
      await expect.poll(selectedIds).toEqual(['entity-a']);
      expect(selectedArrowIds()).toEqual([]);
    });
  });

  Scenario('Undoing a delete selects the concept that came back', ({ Given, When, Then }) => {
    Given('I deleted the concept "Luna Rivers"', () => perform('delete the concept "Luna Rivers"'));
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is back on the canvas and is the only selected concept', async () => {
      await expect.element(node('entity-a')).toBeVisible();
      await expect.poll(selectedIds).toEqual(['entity-a']);
    });
  });

  Scenario('The viewport stays put when the concept is on screen and moves when it is off screen', ({ Given, When, Then }) => {
    Given('I moved the concept "Luna Rivers" far outside the visible canvas', async () => {
      startViewport = await settledViewport();
      expect(await binding.updateEntityPosition('entity-a', FAR_AWAY)).toBe(true);
      await expect.poll(() => isOnScreen('entity-a')).toBe(false);
    });
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is selected and the viewport has not moved', async () => {
      await expect.poll(selectedIds).toEqual(['entity-a']);
      await wait(100);
      expect(isOnScreen('entity-a')).toBe(true);
      expect(viewportTransform()).toEqual(startViewport);
    });
    When('I click the Redo button', () => button('redo').click());
    Then('"Luna Rivers" is selected and the viewport moved so that it is on screen at once', async () => {
      await expect.poll(() => positionOf('entity-a')).toEqual(FAR_AWAY);
      await expect.poll(() => isOnScreen('entity-a'), { interval: 20, timeout: 400 }).toBe(true);
      // A jump is over at once: nothing keeps moving afterwards.
      const arrived = viewportTransform();
      expect(arrived).not.toEqual(startViewport);
      await wait(300);
      expect(viewportTransform()).toEqual(arrived);
      expect(isOnScreen('entity-a')).toBe(true);
    });
  });

  Scenario('A concept behind a panel that covers the canvas counts as off screen', ({ Given, And, When, Then }) => {
    Given('the graph is open with a panel covering the left of the canvas', async () => {
      await cleanup();
      await openWorkspace({ coveringPanelWidth: COVERING_PANEL_WIDTH });
      startViewport = await settledViewport();
    });
    And('"Luna Rivers" sits entirely behind that panel', () => {
      const panel = screen.getByTestId('covering-panel').element().getBoundingClientRect();
      expect(node('entity-a').element().getBoundingClientRect().right).toBeLessThanOrEqual(panel.right);
    });
    And('I moved the concept "Luna Rivers" far outside the visible canvas', async () => {
      expect(await binding.updateEntityPosition('entity-a', FAR_AWAY)).toBe(true);
      await expect.poll(() => isOnScreen('entity-a')).toBe(false);
    });
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is selected and the view moved so that it is fully visible beside the panel', async () => {
      await expect.poll(selectedIds).toEqual(['entity-a']);
      await expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']);
      await expect.poll(() => viewportTransform()).not.toEqual(startViewport);
      const panel = screen.getByTestId('covering-panel').element().getBoundingClientRect();
      const luna = node('entity-a').element().getBoundingClientRect();
      const pane = document.querySelector('.react-flow').getBoundingClientRect();
      expect(luna.left).toBeGreaterThanOrEqual(panel.right - 1);
      expect(luna.right).toBeLessThanOrEqual(pane.right + 1);
    });
  });
  Scenario('Mod+Z inside the open management drawer leaves the graph alone', ({ Given, And, When, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    And('the management drawer is open over the graph', async () => {
      // The real drawer: a modal dialog that takes focus, as the account and team panels do.
      await render(
        <ManagementDrawer
          title="Account"
          tabs={[{ id: 'account', label: 'Account' }]}
          activeTab="account"
          onSelectTab={() => {}}
          onClose={() => {}}
        >
          <p>Account settings</p>
        </ManagementDrawer>,
      );
      await expect.element(page.getByTestId('management-drawer')).toBeVisible();
      await expect.poll(() => document.activeElement?.closest('[data-testid="management-drawer"]')).not.toBeNull();
    });
    When('I press Mod+Z inside the drawer', () => press(MOD_Z));
    Then('"Luna Rivers" is at its new place', () => expect(positionOf('entity-a')).toEqual(NEW_PLACE));
    And('after closing the drawer the Undo button still offers to undo the move', async () => {
      await page.getByTestId('management-drawer-close').click();
      await expect.poll(() => document.querySelector('[data-testid="management-drawer"]')).toBeNull();
      await stillReads('undo', 'Undo move of “Luna Rivers”')();
      await expectDisabled('redo');
    });
  });

  Scenario('Mod+Z on the wiki formatting toolbar leaves the graph alone', ({ Given, When, And, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    When('I select wiki text so that the formatting toolbar appears', async () => {
      await typeInWiki('toolbar text');
      const walker = document.createTreeWalker(editorElement(), NodeFilter.SHOW_TEXT);
      let text = walker.nextNode();
      while (text && !text.textContent.includes('toolbar text')) text = walker.nextNode();
      const range = document.createRange();
      range.selectNodeContents(text);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      await expect.element(screen.getByTestId('wiki-floating-toolbar')).toBeVisible();
    });
    And('I press Mod+Z on the toolbar\'s heading dropdown', async () => {
      screen.getByTestId('wiki-heading-dropdown').element().focus();
      expect(document.activeElement.closest('.wiki-floating-toolbar')).not.toBeNull();
      await press(MOD_Z);
    });
    Then('"Luna Rivers" is at its new place', () => expect(positionOf('entity-a')).toEqual(NEW_PLACE));
    And('the Undo button still offers to undo the move', stillReads('undo', 'Undo move of “Luna Rivers”'));
  });

  Scenario('Undo closes an open context menu', ({ Given, And, When, Then }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    And('the context menu of "The Neon Collective" is open', async () => {
      await node('entity-b').click({ button: 'right' });
      await expect.element(screen.getByTestId('graph-context-menu')).toBeVisible();
    });
    When('I press Mod+Z on the canvas', () => pressOnCanvas(MOD_Z));
    Then('"Luna Rivers" is back at its first place', () => expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']));
    And('the context menu is closed', () => expect.element(screen.getByTestId('graph-context-menu')).not.toBeInTheDocument());
  });

  Scenario('The Undo button keeps focus after the last undo and its tooltip stays reachable', ({ Given, When, Then, And }) => {
    Given('I moved the concept "Luna Rivers"', moveLuna);
    When('I click the Undo button', () => button('undo').click());
    Then('the Undo button still has focus and is unavailable to assistive technology', async () => {
      await expectDisabled('undo');
      expect(document.activeElement).toBe(button('undo').element());
    });
    When('I move focus to the canvas and back to the Undo button', async () => {
      await focusCanvas();
      // Come back with the keyboard: a tooltip opens on keyboard focus, never on focus that code puts back.
      button('undo').element().focus();
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).toBe(button('undo').element());
    });
    Then('the Undo tooltip reads "Nothing to undo"', async () => {
      await expect.element(screen.getByRole('tooltip')).toHaveTextContent('Nothing to undo');
    });
    And('pressing Enter on the Undo button changes nothing', async () => {
      await userEvent.keyboard('{Enter}');
      await wait(100);
      expect(positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']);
      expect(document.activeElement).toBe(button('undo').element());
    });
  });

  Scenario('Undoing an arrow step selects the arrow, as a click on the arrow does', ({ Given, And, When, Then }) => {
    Given('I renamed the arrow to "plays with"', () => perform('rename the arrow to "plays with"'));
    And('I selected "Luna Rivers" by shift-clicking it', shiftClickLuna);
    When('I click the Undo button', () => button('undo').click());
    Then('the arrow "member of" is selected and no concept is', async () => {
      await expect.poll(selectedArrowIds).toEqual(['edge-a-b']);
      expect(selectedIds()).toEqual([]);
    });
  });

  Scenario('Undoing the creation of an arrow selects the two concepts it connected', ({ Given, When, Then }) => {
    Given('I created an arrow "knows" between the two concepts', () => perform('create an arrow "knows" between the two concepts'));
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" and "The Neon Collective" are selected and no arrow is', async () => {
      await expect.poll(selectedIds).toEqual(['entity-a', 'entity-b']);
      expect(ydoc.getMap('edges').has('edge-knows')).toBe(false);
      expect(selectedArrowIds()).toEqual([]);
    });
  });

  Scenario('The view shows both concepts of the arrow that is selected', ({ Given, And, When, Then }) => {
    Given('I moved both concepts far outside the visible canvas', async () => {
      startViewport = await settledViewport();
      expect(await binding.syncAllPositions([
        { id: 'entity-a', position: FAR_AWAY }, { id: 'entity-b', position: { x: FAR_AWAY.x + 300, y: FAR_AWAY.y + 150 } },
      ])).toBe(true);
      await expect.poll(() => isOnScreen('entity-a') || isOnScreen('entity-b')).toBe(false);
    });
    And('I renamed the arrow to "plays with"', () => perform('rename the arrow to "plays with"'));
    When('I click the Undo button', () => button('undo').click());
    Then('the arrow "member of" is selected and the view moved so that both of its concepts are visible', async () => {
      await expect.poll(selectedArrowIds).toEqual(['edge-a-b']);
      await expect.poll(() => isOnScreen('entity-a') && isOnScreen('entity-b'), { timeout: 400 }).toBe(true);
      expect(viewportTransform()).not.toEqual(startViewport);
    });
  });

  Scenario('A concept behind the open Changes drawer is revealed beside it', ({ Given, And, When, Then }) => {
    Given('the graph is open with the Changes drawer shown over the left of the canvas', async () => {
      await cleanup();
      await openWorkspace({ realSharedDrawer: true });
      await screen.getByRole('button', { name: 'Changes', exact: true }).click();
      await expect.element(screen.getByRole('complementary')).toBeVisible();
      startViewport = await settledViewport();
    });
    And('"Luna Rivers" sits entirely behind the drawer', () => {
      const drawer = screen.getByRole('complementary').element().getBoundingClientRect();
      expect(node('entity-a').element().getBoundingClientRect().right).toBeLessThanOrEqual(drawer.right);
    });
    And('I moved the concept "Luna Rivers" far outside the visible canvas', async () => {
      expect(await binding.updateEntityPosition('entity-a', FAR_AWAY)).toBe(true);
      await expect.poll(() => isOnScreen('entity-a')).toBe(false);
    });
    When('I press Mod+Z on the canvas', () => pressOnCanvas(MOD_Z));
    Then('"Luna Rivers" is selected and the view moved so that it is fully visible beside the drawer', async () => {
      await expect.poll(selectedIds).toEqual(['entity-a']);
      await expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']);
      await expect.poll(() => viewportTransform()).not.toEqual(startViewport);
      const drawer = screen.getByRole('complementary').element().getBoundingClientRect();
      const luna = node('entity-a').element().getBoundingClientRect();
      expect(luna.left).toBeGreaterThanOrEqual(drawer.right - 1);
      expect(isOnScreen('entity-a')).toBe(true);
    });
  });

});
