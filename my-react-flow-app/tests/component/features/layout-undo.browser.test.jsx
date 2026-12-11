import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { applyFcoseLayout } from '@/utils/cytoscapeLayout';
import { readGraphRecord } from '@/yjs/graphRecords';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

// The layout algorithm is Cytoscape's; everything after it (the animation, the one shared publication)
// is production code. The test decides where the concepts end up.
vi.mock('@/utils/cytoscapeLayout', () => ({
  applyFcoseLayout: vi.fn(),
  applyAvsdfLayout: vi.fn(),
  applyColaLayout: vi.fn(),
}));

const feature = await loadFeature('./layout-undo.feature');

const LAID_OUT = { 'entity-a': { x: 600, y: 300 }, 'entity-b': { x: 1000, y: 800 } };
const IDS = ['entity-a', 'entity-b'];

let screen;
let ydoc;
let layout;
let layoutStartedAt;

const stored = (id) => readGraphRecord(ydoc.getMap('entities').get(id));
const positionOf = (id) => ({ x: stored(id).position_x, y: stored(id).position_y });
const undoTrigger = () => screen.getByTestId('undo-trigger');
const undoButton = () => screen.getByRole('button', { name: /^(Undo|Nothing to undo)/ });
const fitButton = () => screen.getByRole('button', { name: 'Fit map', exact: true });

// Where the canvas draws a concept, read from the element React Flow moves.
function canvasPosition(id) {
  const matrix = new DOMMatrix(getComputedStyle(document.querySelector(`.react-flow__node[data-id="${id}"]`)).transform);
  return { x: matrix.e, y: matrix.f };
}
const canvasPositions = () => Object.fromEntries(IDS.map((id) => [id, canvasPosition(id)]));

const captureDocument = (value) => { ydoc = value; };
const captureLayout = (value) => { layout = value; };

async function openWorkspace() {
  // The algorithm puts the concepts in a column that runs down to the right, in the order it is given them.
  applyFcoseLayout.mockImplementation((nodes) => Object.fromEntries(
    nodes.map((node, index) => [node.id, { x: 600 + 400 * index, y: 300 + 500 * index }]),
  ));
  screen = await render(<GraphWorkspace undoToolbar onDocumentReady={captureDocument} onLayoutReady={captureLayout} />);
  await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
  await expect.element(screen.getByTestId('rf__node-entity-b')).toBeVisible();
  // The layout runner is handed over once the canvas toolbar has mounted.
  await expect.poll(() => layout?.runAutoSeededLayout).toBeTypeOf('function');
}

// The animation reads the time from Date.now() and draws on the real animation frames. Freezing the date
// when a layout starts lets the scenario hold the animation at any moment, and finish it, without waiting.
function startLayoutClock() {
  vi.useFakeTimers({ toFake: ['Date'] });
  layoutStartedAt = Date.now();
}

// Fit map is unavailable for as long as a layout animates.
const layoutIsInProgress = () => expect.element(fitButton()).toHaveAttribute('aria-disabled', 'true');

// The animation ends when the shared document holds the final places and Fit map is available again.
async function layoutHasFinished() {
  vi.setSystemTime(layoutStartedAt + 2000);
  await expect.poll(() => IDS.map(positionOf), { timeout: 5000 }).toEqual(IDS.map((id) => LAID_OUT[id]));
  await expect.element(fitButton()).toHaveAttribute('aria-disabled', 'false');
}

async function expectNothingToUndo() {
  // Disabled buttons keep focus, so they are `aria-disabled` rather than `disabled`.
  await expect.element(undoButton()).toHaveAttribute('aria-disabled', 'true');
  // The pointer may still rest on the button: leave it before hovering.
  await userEvent.unhover(undoTrigger());
  await undoTrigger().hover();
  await expect.element(screen.getByRole('tooltip')).toHaveTextContent('Nothing to undo');
  await userEvent.unhover(undoTrigger());
  await expect.element(screen.getByRole('tooltip')).not.toBeInTheDocument();
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    ydoc = null;
    layout = null;
    applyFcoseLayout.mockReset();
    vi.useRealTimers();
  });

  Scenario('The automatic layout after seeding is not a step of mine', ({ Given, When, And, Then }) => {
    Given('the graph with "Luna Rivers" and "The Neon Collective" is open', openWorkspace);
    When('an automatic layout runs', () => {
      startLayoutClock();
      expect(layout.runAutoSeededLayout()).toBe(true);
    });
    And('the layout is in progress', layoutIsInProgress);
    Then('the Undo button is disabled and its tooltip reads "Nothing to undo"', () => {
      // Checked at once: once the animation is over the button would read the same.
      expect(fitButton().element().getAttribute('aria-disabled')).toBe('true');
      expect(undoButton().element().getAttribute('aria-disabled')).toBe('true');
      expect(undoButton().element().getAttribute('aria-label')).toBe('Nothing to undo');
    });
    When('the layout has finished', layoutHasFinished);
    Then('both concepts end up at the places the layout calculated', () => expect.poll(canvasPositions).toEqual(LAID_OUT));
    And('the Undo button is disabled and its tooltip reads "Nothing to undo"', expectNothingToUndo);
  });
});
