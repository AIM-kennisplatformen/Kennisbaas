import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';

import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { LAYOUT_CLAIM_KEY, claimLayout } from '@/utils/layoutClaim';
import { IS_MAC } from '@/utils/platform';
import { applyFcoseLayout } from '@/utils/cytoscapeLayout';
import { readGraphRecord, setGraphField, setGraphPosition } from '@/yjs/graphRecords';
import schema from '../../fixtures/musicSchema.json';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

// The layout algorithm is Cytoscape's; everything after it (the animation, the one shared publication,
// the undo step) is production code. The test decides where the concepts end up.
vi.mock('@/utils/cytoscapeLayout', () => ({
  applyFcoseLayout: vi.fn(),
  applyAvsdfLayout: vi.fn(),
  applyColaLayout: vi.fn(),
}));

const feature = await loadFeature('./layout-undo.feature');

const UNDO_SHORTCUT = IS_MAC ? '⌘Z' : 'Ctrl+Z';
const FIRST_PLACE = { 'entity-a': { x: 40, y: 60 }, 'entity-b': { x: 320, y: 180 } };
const LAID_OUT = { 'entity-a': { x: 600, y: 300 }, 'entity-b': { x: 1000, y: 800 } };
const NEW_PLACE = { x: 200, y: 400 };
const COLLABORATOR_PLACE = { x: 700, y: 500 };
const IDS = ['entity-a', 'entity-b'];

let screen;
let ydoc;
let binding;
let layout;
let remote;
let entityTransactions;
let placeBeforeLayout;
let layoutStartedAt;
let workspaceProps;

const stored = (id) => readGraphRecord(ydoc.getMap('entities').get(id));
const positionOf = (id) => ({ x: stored(id).position_x, y: stored(id).position_y });
const trigger = (kind) => screen.getByTestId(`${kind}-trigger`);
const BUTTON_NAMES = { undo: /^(Undo|Nothing to undo)/, redo: /^(Redo|Nothing to redo)/ };
const button = (kind) => screen.getByRole('button', { name: BUTTON_NAMES[kind] });
const layoutButton = () => screen.getByTestId('cleanup-layout-button');
const fitButton = () => screen.getByRole('button', { name: 'Fit Map', exact: true });
// Disabled buttons keep focus, so they are `aria-disabled` rather than `disabled`.
const expectDisabled = (kind) => expect.element(button(kind)).toHaveAttribute('aria-disabled', 'true');
const expectEnabled = (kind) => expect.element(button(kind)).toHaveAttribute('aria-disabled', 'false');

// Where the canvas draws a concept, read from the element React Flow moves.
function canvasPosition(id) {
  const matrix = new DOMMatrix(getComputedStyle(document.querySelector(`.react-flow__node[data-id="${id}"]`)).transform);
  return { x: matrix.e, y: matrix.f };
}
const canvasPositions = () => Object.fromEntries(IDS.map((id) => [id, canvasPosition(id)]));
const samePlace = (left, right) => left.x === right.x && left.y === right.y;

const captureDocument = (value) => { ydoc = value; };
const captureBinding = (value) => { binding = value; };
const captureLayout = (value) => { layout = value; };

async function openWorkspace(initialSelectedIds = []) {
  // The algorithm puts the concepts in a column that runs down to the right, in the order it is given them.
  applyFcoseLayout.mockImplementation((nodes) => Object.fromEntries(
    nodes.map((node, index) => [node.id, { x: 600 + 400 * index, y: 300 + 500 * index }]),
  ));
  entityTransactions = 0;
  // Stable callbacks: a rerender must not look like a new document to the renderer.
  workspaceProps = { undoToolbar: true, initialSelectedIds, onDocumentReady: captureDocument, onBindingReady: captureBinding, onLayoutReady: captureLayout };
  screen = await render(<GraphWorkspace {...workspaceProps} />);
  await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
  await expect.element(screen.getByTestId('rf__node-entity-b')).toBeVisible();
  // The layout runner is handed over once the canvas toolbar has mounted.
  await expect.poll(() => layout?.handleFcoseLayout).toBeTypeOf('function');
  ydoc.getMap('entities').observeDeep(() => { entityTransactions += 1; });
}

// The animation reads the time from Date.now() and draws on the real animation frames. Freezing the date
// when a layout starts lets a scenario hold the animation at any moment, and finish it, without waiting.
function startLayoutClock() {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ['Date'] });
  layoutStartedAt = Date.now();
  placeBeforeLayout = canvasPosition('entity-a');
}
const setLayoutClock = (millisecondsIntoLayout) => vi.setSystemTime(layoutStartedAt + millisecondsIntoLayout);
const nextFrames = (count) => new Promise((resolve) => {
  let left = count;
  const tick = () => { left -= 1; if (left === 0) resolve(); else requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});

async function clickLayoutButton() {
  startLayoutClock();
  await layoutButton().click();
}

// A frame of the animation, a little less than half way: the first concept is neither where it started nor where it will end.
async function conceptsAreOnTheirWay() {
  setLayoutClock(400);
  await expect.poll(() => {
    const place = canvasPosition('entity-a');
    return !samePlace(place, placeBeforeLayout) && !samePlace(place, LAID_OUT['entity-a']);
  }).toBe(true);
}

// The animation ends when the shared document holds the final places and the button is free again.
async function layoutHasFinished() {
  setLayoutClock(2000);
  await expect.poll(() => IDS.map(positionOf), { timeout: 5000 }).toEqual(IDS.map((id) => LAID_OUT[id]));
  await expect.element(layoutButton()).toHaveTextContent('Clean-up layout');
}

// A second client of the same document: it starts from what this client holds.
function remoteClient() {
  if (!remote) {
    remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc));
  }
  return remote;
}

// What the second client did arrives at this client the way a provider delivers it.
function receiveFromRemote() {
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)), 'remote');
}

function collaborate(edit) {
  remoteClient();
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc, Y.encodeStateVector(remote)), 'local');
  remote.transact(() => edit(remote.getMap('entities')), 'collaborator');
  receiveFromRemote();
}

// The clock is frozen, so the claim is exactly `seconds` old when the button is pressed.
const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);
function otherClientStartedLayout(secondsAgo) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  expect(claimLayout(remoteClient(), NOW - secondsAgo * 1000)).not.toBeNull();
  receiveFromRemote();
}

const claimOf = () => ydoc.getMap('layoutMeta').get(LAYOUT_CLAIM_KEY);
const BUSY_MESSAGE = 'Another layout is running. Try again in a moment.';

// Reopens the canvas with a concept selected; "Luna Rivers" (the first concept) is the open one.
async function reopenWithNeonSelected() {
  await cleanup();
  remote?.destroy();
  remote = null;
  await openWorkspace(['entity-b']);
}
const selectedConceptIds = () => [...document.querySelectorAll('.react-flow__node.selected')].map((node) => node.getAttribute('data-id'));
const openConceptId = () => screen.getByTestId('component-detail-panel').element().getAttribute('data-node-id');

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

async function expectTooltip(kind, text) {
  expect(await tooltipOf(kind)).toBe(text);
}

async function expectEnabledWithLabel(kind, label, shortcut) {
  await expectEnabled(kind);
  await expect.element(screen.getByRole('button', { name: label, exact: true })).toBeVisible();
  const text = await tooltipOf(kind);
  expect(text.startsWith(label)).toBe(true);
  expect(text.slice(label.length).trim()).toBe(shortcut);
}

async function expectNothingToUndo() {
  await expectDisabled('undo');
  expect(await tooltipOf('undo')).toBe('Nothing to undo');
}

const bubble = () => screen.getByRole('status');
const expectMessage = (text) => expect.poll(() => bubble().element().textContent).toBe(text);

// Every place the canvas draws a concept at, one entry per animation frame, until `stop` is called.
function recordCanvasPlaces() {
  const samples = [];
  let running = true;
  const sample = () => {
    if (!running || !document.querySelector('.react-flow__node')) return;
    samples.push(canvasPositions());
    requestAnimationFrame(sample);
  };
  sample();
  return { samples, stop: () => { running = false; } };
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    await cleanup();
    remote?.destroy();
    remote = null;
    ydoc = null;
    binding = null;
    layout = null;
    applyFcoseLayout.mockReset();
    vi.useRealTimers();
  });

  Background(({ Given }) => {
    Given('the graph with "Luna Rivers" and "The Neon Collective" is open', () => openWorkspace());
  });

  Scenario('The Clean-up layout button is visible next to Fit Map and runs the layout', ({ Given, Then, When, And }) => {
    Given('"The Neon Collective" is selected and "Luna Rivers" is the open concept', async () => {
      await reopenWithNeonSelected();
      expect(selectedConceptIds()).toEqual(['entity-b']);
      expect(openConceptId()).toBe('entity-a');
    });
    Then('the Clean-up layout button is visible and enabled, directly right of the Fit Map button', async () => {
      await expect.element(layoutButton()).toBeVisible();
      await expect.element(layoutButton()).toBeEnabled();
      const fit = fitButton().element().getBoundingClientRect();
      const layoutBox = layoutButton().element().getBoundingClientRect();
      expect(layoutBox.left).toBeGreaterThanOrEqual(fit.right);
      expect(layoutBox.left - fit.right).toBeLessThanOrEqual(16);
      expect(Math.abs((layoutBox.top + layoutBox.bottom) / 2 - (fit.top + fit.bottom) / 2)).toBeLessThanOrEqual(4);
    });
    When('I click the Clean-up layout button', clickLayoutButton);
    Then('both concepts end up at the places the layout calculated', async () => {
      await layoutHasFinished();
      await expect.poll(canvasPositions).toEqual(LAID_OUT);
    });
    And('the shared document holds those places', () => {
      expect(IDS.map(positionOf)).toEqual(IDS.map((id) => LAID_OUT[id]));
    });
    And('no concept is selected and no concept is open', async () => {
      await expect.poll(selectedConceptIds).toEqual([]);
      await expect.poll(openConceptId).toBeNull();
    });
  });

  Scenario('One layout is one undo step however many frames the animation has', ({ When, And, Then }) => {
    When('I click the Clean-up layout button', clickLayoutButton);
    And('the layout has finished', layoutHasFinished);
    Then('the shared document changed once during the layout', () => {
      expect(entityTransactions).toBe(1);
    });
    And('the Undo button is enabled, named "Undo layout", and its tooltip reads "Undo layout" with the undo shortcut',
      () => expectEnabledWithLabel('undo', 'Undo layout', UNDO_SHORTCUT));
    When('I click the Undo button', () => button('undo').click());
    Then('both concepts are back at their first places', () => expect.poll(() => IDS.map(positionOf)).toEqual(IDS.map((id) => FIRST_PLACE[id])));
    And('the Undo button is disabled', () => expectDisabled('undo'));
  });

  Scenario('Undo jumps back without animation', ({ Given, When, Then, And }) => {
    let recording;
    let clickedAtFrame;
    Given('I clicked the Clean-up layout button and the layout has finished', async () => {
      await clickLayoutButton();
      await layoutHasFinished();
      await expect.poll(canvasPositions).toEqual(LAID_OUT);
    });
    When('I click the Undo button', async () => {
      recording = recordCanvasPlaces();
      // The click as the page sees it, before any handler of the app: how many frames were drawn by then.
      document.addEventListener('click', () => { clickedAtFrame = recording.samples.length; }, { capture: true, once: true });
      await button('undo').click();
      await nextFrames(12);
      recording.stop();
    });
    Then('both concepts are back at their first places on the canvas at once', () => {
      expect(recording.samples.at(-1)).toEqual(FIRST_PLACE);
      // Within two frames of the click, not after a second of animation.
      const firstFrameAtFirstPlace = recording.samples.findIndex((frames) => IDS.every((id) => samePlace(frames[id], FIRST_PLACE[id])));
      expect(firstFrameAtFirstPlace).toBeGreaterThanOrEqual(clickedAtFrame);
      expect(firstFrameAtFirstPlace - clickedAtFrame).toBeLessThanOrEqual(2);
    });
    And('they never showed a place between the laid-out and the first places', () => {
      for (const frames of recording.samples) {
        for (const id of IDS) {
          expect([FIRST_PLACE[id], LAID_OUT[id]].some((place) => samePlace(frames[id], place)), `${id} at ${JSON.stringify(frames[id])}`).toBe(true);
        }
      }
    });
  });

  Scenario('A concept that someone moved after the layout keeps its place', ({ Given, And, When, Then }) => {
    Given('I clicked the Clean-up layout button and the layout has finished', async () => {
      await clickLayoutButton();
      await layoutHasFinished();
    });
    And('a collaborator moved "The Neon Collective" afterwards',
      () => collaborate((entities) => setGraphPosition(entities.get('entity-b'), COLLABORATOR_PLACE)));
    When('I click the Undo button', () => button('undo').click());
    Then('"Luna Rivers" is back at its first place', () => expect.poll(() => positionOf('entity-a')).toEqual(FIRST_PLACE['entity-a']));
    And('"The Neon Collective" stays where the collaborator put it', async () => {
      expect(positionOf('entity-b')).toEqual(COLLABORATOR_PLACE);
      await expect.poll(() => canvasPosition('entity-b')).toEqual(COLLABORATOR_PLACE);
    });
    And('the message reads "Undid layout; 1 change kept because it was edited later."',
      () => expectMessage('Undid layout; 1 change kept because it was edited later.'));
  });

  Scenario('A collaborator renaming a concept during the layout does not stop it', ({ When, And, Then }) => {
    When('I click the Clean-up layout button', clickLayoutButton);
    And('the concepts are on their way', conceptsAreOnTheirWay);
    And('a collaborator renames "Luna Rivers" to "Luna" meanwhile',
      () => collaborate((entities) => setGraphField(entities.get('entity-a'), 'label', 'Luna', schema)));
    Then('the layout keeps moving the concepts and "Luna Rivers" is titled "Luna"', async () => {
      await expect.poll(() => screen.getByTestId('rf__node-entity-a').getByTestId('node-title').element().textContent).toBe('Luna');
      await nextFrames(3);
      expect(layoutButton().element().textContent).toContain('Animating');
      const place = canvasPosition('entity-a');
      expect(samePlace(place, placeBeforeLayout) || samePlace(place, LAID_OUT['entity-a'])).toBe(false);
    });
    When('the layout has finished', layoutHasFinished);
    Then('both concepts end up at the places the layout calculated', () => expect.poll(canvasPositions).toEqual(LAID_OUT));
    And('the Undo button is enabled, named "Undo layout", and its tooltip reads "Undo layout" with the undo shortcut',
      () => expectEnabledWithLabel('undo', 'Undo layout', UNDO_SHORTCUT));
  });

  Scenario('Redo lays the concepts out again in one step', ({ Given, And, When, Then }) => {
    Given('I clicked the Clean-up layout button and the layout has finished', async () => {
      await clickLayoutButton();
      await layoutHasFinished();
    });
    And('I clicked the Undo button', async () => {
      await button('undo').click();
      await expect.poll(() => IDS.map(positionOf)).toEqual(IDS.map((id) => FIRST_PLACE[id]));
    });
    When('I click the Redo button', () => button('redo').click());
    Then('both concepts end up at the places the layout calculated', () => expect.poll(() => IDS.map(positionOf)).toEqual(IDS.map((id) => LAID_OUT[id])));
    And('the Redo button is disabled', () => expectDisabled('redo'));
  });

  Scenario('Undo while the layout is moving the concepts stops the layout', ({ Given, When, And, Then }) => {
    Given('I moved the concept "Luna Rivers"', async () => {
      expect(binding.updateEntityPosition('entity-a', NEW_PLACE)).toBe(true);
      await expect.poll(() => canvasPosition('entity-a')).toEqual(NEW_PLACE);
      entityTransactions = 0;
    });
    When('I click the Clean-up layout button', clickLayoutButton);
    And('the concepts are on their way', conceptsAreOnTheirWay);
    Then('the Undo button reads "Undo layout" and the Redo button is disabled', () => {
      // Checked at once: the animation is a second long, and a finished layout would read the same.
      expect(layoutButton().element().textContent).toContain('Animating');
      expect(button('undo').element().getAttribute('aria-label')).toBe('Undo layout');
      expect(button('undo').element().getAttribute('aria-disabled')).toBe('false');
      expect(button('redo').element().getAttribute('aria-disabled')).toBe('true');
    });
    When('I click the Undo button', () => button('undo').click());
    Then('both concepts are back at the places they had before the layout, on the canvas and in the shared document', async () => {
      const before = { 'entity-a': NEW_PLACE, 'entity-b': FIRST_PLACE['entity-b'] };
      await expect.poll(canvasPositions).toEqual(before);
      // The stopped layout must stay stopped: let the clock run past the end of the animation and draw a few frames.
      setLayoutClock(5000);
      await nextFrames(3);
      expect(canvasPositions()).toEqual(before);
      expect(IDS.map(positionOf)).toEqual(IDS.map((id) => before[id]));
      expect(entityTransactions).toBe(0);
    });
    And('the Clean-up layout button is enabled again', async () => {
      await expect.element(layoutButton()).toBeEnabled();
      await expect.element(layoutButton()).toHaveTextContent('Clean-up layout');
    });
    And('the Undo button still offers to undo the move of "Luna Rivers"', () => expectEnabledWithLabel('undo', 'Undo move of “Luna Rivers”', UNDO_SHORTCUT));
  });

  Scenario('The automatic layout after seeding is not a step of mine', ({ When, And, Then }) => {
    When('an automatic layout runs', () => {
      startLayoutClock();
      expect(layout.handleFcoseLayout({ source: 'auto-seeded', randomize: true })).toBe(true);
    });
    And('the concepts are on their way', conceptsAreOnTheirWay);
    Then('the Undo button is disabled and its tooltip reads "Nothing to undo"', () => {
      // Checked at once: once the animation is over the button would read the same.
      expect(layoutButton().element().textContent).toContain('Animating');
      expect(button('undo').element().getAttribute('aria-disabled')).toBe('true');
      expect(button('undo').element().getAttribute('aria-label')).toBe('Nothing to undo');
    });
    When('the layout has finished', layoutHasFinished);
    Then('both concepts end up at the places the layout calculated', () => expect.poll(canvasPositions).toEqual(LAID_OUT));
    And('the Undo button is disabled and its tooltip reads "Nothing to undo"', expectNothingToUndo);
  });

  Scenario('While editing is paused the Clean-up layout button is unavailable', ({ When, Then, And }) => {
    When('editing becomes blocked', async () => {
      workspaceProps = { ...workspaceProps, editingState: CollaborationEditing.BLOCKED };
      await screen.rerender(<GraphWorkspace {...workspaceProps} />);
    });
    Then('the Clean-up layout button is unavailable and says why', async () => {
      await expect.element(layoutButton()).toHaveAttribute('aria-disabled', 'true');
      await expectTooltip('layout', 'Layout is unavailable while editing is paused');
    });
    When('I activate the Clean-up layout button anyway', async () => {
      // The DOM click bypasses `pointer-events: none`, as a keyboard activation does.
      layoutButton().element().click();
      await nextFrames(3);
    });
    Then('nothing was laid out and no layout claim was written', async () => {
      expect(layoutButton().element().textContent).not.toContain('Animating');
      expect(canvasPositions()).toEqual(FIRST_PLACE);
      expect(IDS.map(positionOf)).toEqual(IDS.map((id) => FIRST_PLACE[id]));
      expect(ydoc.getMap('layoutMeta').has(LAYOUT_CLAIM_KEY)).toBe(false);
      await expectDisabled('undo');
    });
    And('a layout I ask for is refused but an automatic layout still starts', () => {
      expect(layout.handleFcoseLayout({ source: 'cleanup-button' })).toBe(false);
      expect(ydoc.getMap('layoutMeta').has(LAYOUT_CLAIM_KEY)).toBe(false);
      startLayoutClock();
      expect(layout.handleFcoseLayout({ source: 'auto-seeded', randomize: true })).toBe(true);
    });
  });

  ScenarioOutline('Another client\'s layout blocks mine only while its claim is younger than 15 seconds', ({ Given, When, Then, And }, variables) => {
    Given('another client started a layout <age> seconds ago', () => otherClientStartedLayout(Number(variables.age)));
    When('I click the Clean-up layout button', () => layoutButton().click());
    Then('the message reads "<message>" in the polite live region', async () => {
      await nextFrames(3);
      if (variables.message) await expectMessage(variables.message);
      expect(bubble().element().textContent).toBe(variables.message);
      expect(bubble().element().getAttribute('aria-live')).toBe('polite');
    });
    And('<holder> holds the layout claim', () => {
      const holder = variables.holder === 'the other client' ? remote.clientID : ydoc.clientID;
      expect(claimOf()).toMatchObject({ status: 'running', clientId: holder });
    });
    And('<outcome>', async () => {
      if (variables.outcome === 'no concept moves and nothing is added to my undo history') {
        expect(layoutButton().element().textContent).not.toContain('Animating');
        expect(canvasPositions()).toEqual(FIRST_PLACE);
        expect(IDS.map(positionOf)).toEqual(IDS.map((id) => FIRST_PLACE[id]));
        expect(entityTransactions).toBe(0);
        await expectDisabled('undo');
      } else {
        await layoutHasFinished();
        await expect.poll(canvasPositions).toEqual(LAID_OUT);
        await expectEnabledWithLabel('undo', 'Undo layout', UNDO_SHORTCUT);
      }
    });
  });

  Scenario('A refused layout keeps my selection and the open concept', ({ Given, And, When, Then }) => {
    Given('"The Neon Collective" is selected and "Luna Rivers" is the open concept', async () => {
      await reopenWithNeonSelected();
      expect(selectedConceptIds()).toEqual(['entity-b']);
      expect(openConceptId()).toBe('entity-a');
    });
    And('another client started a layout 14 seconds ago', () => otherClientStartedLayout(14));
    When('I click the Clean-up layout button', () => layoutButton().click());
    Then('the message reads "Another layout is running. Try again in a moment."', () => expectMessage(BUSY_MESSAGE));
    And('"The Neon Collective" is still selected and the wiki of "Luna Rivers" is still open', () => {
      expect(selectedConceptIds()).toEqual(['entity-b']);
      expect(openConceptId()).toBe('entity-a');
    });
  });
});
