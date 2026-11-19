import { useEffect } from 'react';
import { useReactFlow } from '@xyflow/react';
import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { readGraphRecord } from '@/yjs/graphRecords';

const feature = await loadFeature('./graph-layout-tools.feature');
const ENTITIES = [
  { concept_uuid: 'a', type_name: 'musician', label: 'Alpha', position_x: 41, position_y: 61 },
  { concept_uuid: 'b', type_name: 'musician', label: 'Bravo', position_x: 323, position_y: 183 },
  { concept_uuid: 'c', type_name: 'band', label: 'Charlie', position_x: 637, position_y: 73 },
  { concept_uuid: 'd', type_name: 'band', label: 'Delta', position_x: 900, position_y: 420 },
];
const SELECTED = ['a', 'b', 'c'];
const ORIGINAL = Object.fromEntries(ENTITIES.map((entity) => [entity.concept_uuid, { x: entity.position_x, y: entity.position_y }]));
let screen;
let ydoc;
let flow;
let pointer;
let guideTarget;
let guideMovingIds;
let workspaceEntities;
let transactions;
const captureDocument = (value) => { ydoc = value; };
const captureFlow = (value) => { flow = value; };
function Probe() {
  const api = useReactFlow();
  useEffect(() => captureFlow(api), [api]);
  return null;
}
const position = (id) => {
  const record = readGraphRecord(ydoc.getMap('entities').get(id));
  return { x: record.position_x, y: record.position_y };
};
const allPositions = () => Object.fromEntries(workspaceEntities.map(({ concept_uuid: id }) => [id, position(id)]));
const selectedIds = () => [...document.querySelectorAll('.react-flow__node.selected')].map((el) => el.dataset.id).sort();
const card = (id) => document.querySelector(`.react-flow__node[data-id="${id}"] [data-graph-card]`);
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
async function openWorkspace(ids = SELECTED, entities = ENTITIES) {
  workspaceEntities = entities;
  await page.viewport(1280, 900);
  screen = await render(<GraphWorkspace initialEntities={entities} initialEdges={[]} initialSelectedIds={ids}
    undoToolbar onDocumentReady={captureDocument}><Probe /></GraphWorkspace>);
  await expect.element(screen.getByTestId(`rf__node-${entities[0].concept_uuid}`)).toBeVisible();
  await expect.poll(() => flow?.getNodes().every((node) => node.measured?.width > 0)).toBe(true);
  await flow.setViewport({ x: 0, y: 0, zoom: 1 });
  await frames();
  transactions = 0;
  ydoc.getMap('entities').observeDeep(() => { transactions += 1; });
}
const menu = () => screen.getByRole('menuitem', { name: 'Selection layout', exact: true });
async function choose(label) {
  await menu().click();
  if (/columns$/.test(label)) {
    await screen.getByRole('menuitem', { name: 'Make grid', exact: true }).hover();
  }
  await screen.getByRole('menuitem', { name: label, exact: true }).click();
}
async function toggleGrid() { await screen.getByRole('button', { name: 'Snap grid', exact: true }).click(); }
const undo = () => screen.getByRole('button', { name: /^Undo / }).click();
function dispatchMouse(target, type, x, y, buttons = 1) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, buttons, clientX: x, clientY: y }));
}
async function startDrag(id) {
  const rect = card(id).getBoundingClientRect();
  pointer = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  dispatchMouse(card(id), 'mousedown', pointer.x, pointer.y);
  // The first move crosses React Flow's drag threshold and establishes the
  // pointer offset; subsequent moves displace the nodes.
  dispatchMouse(window, 'mousemove', pointer.x + 3, pointer.y);
  pointer.x += 3;
  await frames();
}
async function moveDrag(dx, dy) {
  dispatchMouse(window, 'mousemove', pointer.x + dx, pointer.y + dy);
  await frames();
}
async function stopDrag(dx, dy) {
  dispatchMouse(window, 'mouseup', pointer.x + dx, pointer.y + dy, 0);
  await frames();
}
function movingBounds() {
  const rects = guideMovingIds.map((id) => card(id).getBoundingClientRect());
  return { left: Math.min(...rects.map((rect) => rect.left)), right: Math.max(...rects.map((rect) => rect.right)) };
}
async function guideWorkspace(group = false, hidden = false) {
  const entities = [
    { ...ENTITIES[0], position_x: 60, position_y: 320 },
    { ...ENTITIES[1], position_x: group ? 220 : 241, position_y: group ? 320 : 80 },
    { ...ENTITIES[2], position_x: 241, position_y: hidden ? -500 : 80 },
  ];
  if (hidden) entities[1] = { ...entities[1], position_y: 1000 };
  guideMovingIds = group ? ['a', 'b'] : ['a'];
  await openWorkspace(guideMovingIds, entities);
  guideTarget = card(group || hidden ? 'c' : 'b').getBoundingClientRect().left;
}
const xGuides = () => [...document.querySelectorAll('[data-testid="graph-snap-lines"] line[data-snap-axis="x"]')];
let guideDx;
async function nearBorder(distance) {
  if (!pointer) await startDrag('a');
  if (guideDx == null) guideDx = guideTarget - movingBounds().left;
  await moveDrag(guideDx - distance, 0);
}

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => {
    if (pointer) dispatchMouse(window, 'mouseup', pointer.x, pointer.y, 0);
    await cleanup();
    screen = null; ydoc = null; flow = null; pointer = null; guideDx = null;
  });
  Scenario('Layout choices require enough selected concepts', ({ Given, When, Then }) => {
    Given('the layout workspace has no selected concepts', () => openWorkspace([]));
    When('I open the selection layout menu', () => menu().click());
    Then('every selection layout command is unavailable', async () => {
      await expect.element(screen.getByRole('menuitem', { name: 'Snap to grid', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make row', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make column', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make grid', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Apply layout', exact: true })).toHaveAttribute('data-disabled');
    });
    When('I select one concept', async () => {
      await userEvent.keyboard('{Escape}');
      await userEvent.keyboard('{Shift>}');
      await screen.getByTestId('rf__node-a').click();
      await userEvent.keyboard('{/Shift}');
      await menu().click();
    });
    Then('only Snap to grid is available', async () => {
      await expect.element(screen.getByRole('menuitem', { name: 'Snap to grid', exact: true })).not.toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make row', exact: true })).toHaveAttribute('data-disabled');
    });
  });
  ScenarioOutline('Arranging a selection preserves its members and is one undo step', ({ Given, When, Then, And }, values) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I choose "<arrangement>" from the layout menu', () => choose(values.arrangement));
    Then('the selected concepts form "<shape>" with 24-unit gaps', async () => {
      await expect.poll(() => position('b')).not.toEqual(ORIGINAL.b);
      const byId = new Map(flow.getNodes().map((node) => [node.id, node]));
      const width = (id) => byId.get(id).measured.width;
      const height = (id) => byId.get(id).measured.height;
      if (values.shape === 'row') {
        expect(position('a')).toEqual({ x: 41, y: 61 });
        expect(position('b')).toEqual({ x: 41 + width('a') + 24, y: 61 });
        expect(position('c')).toEqual({ x: 41 + width('a') + width('b') + 48, y: 61 });
      } else if (values.shape === 'column') {
        expect(position('c')).toEqual({ x: 41, y: 61 + height('a') + 24 });
        expect(position('b')).toEqual({ x: 41, y: 61 + height('a') + height('c') + 48 });
      } else {
        expect(position('c')).toEqual({ x: 41 + Math.max(width('a'), width('b')) + 24, y: 61 });
        expect(position('b')).toEqual({ x: 41, y: 61 + Math.max(height('a'), height('c')) + 24 });
      }
      expect(transactions).toBe(1);
    });
    And('the unselected concept stays put and the same three concepts remain selected', () => {
      expect(position('d')).toEqual(ORIGINAL.d);
      expect(selectedIds()).toEqual(SELECTED);
    });
    When('I undo the arrangement', undo);
    Then('all four concepts have their original positions', () => expect.poll(allPositions).toEqual(ORIGINAL));
  });
  Scenario('Snapping a single selected concept works with the grid hidden', ({ Given, When, Then, And }) => {
    Given('one selected concept away from the grid', () => openWorkspace(['a']));
    When('I choose "Snap to grid" from the layout menu', () => choose('Snap to grid'));
    Then('only that concept moves to its nearest 12-unit grid point', () => {
      expect(allPositions()).toEqual({ ...ORIGINAL, a: { x: 36, y: 60 } });
    });
    And('that concept remains selected', () => expect(selectedIds()).toEqual(['a']));
  });
  ScenarioOutline('Every existing layout algorithm works on the selection only', ({ Given, When, Then, And }, values) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I apply the "<algorithm>" layout to the selection', async () => {
      await menu().click();
      await screen.getByRole('menuitem', { name: 'Apply layout', exact: true }).hover();
      await screen.getByRole('menuitem', { name: values.algorithm, exact: true }).click();
    });
    Then('selected concepts have new finite positions', () => {
      for (const id of SELECTED) {
        expect(Number.isFinite(position(id).x) && Number.isFinite(position(id).y)).toBe(true);
      }
      expect(SELECTED.some((id) => JSON.stringify(position(id)) !== JSON.stringify(ORIGINAL[id]))).toBe(true);
      expect(transactions).toBe(1);
    });
    And('the unselected concept stays put and the same three concepts remain selected', () => {
      expect(position('d')).toEqual(ORIGINAL.d);
      expect(selectedIds()).toEqual(SELECTED);
    });
    When('I undo the arrangement', undo);
    Then('all four concepts have their original positions', () => expect.poll(allPositions).toEqual(ORIGINAL));
  });
  Scenario('The grid toggle controls a canvas-anchored 12-unit grid', ({ Given, When, Then }) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I turn on the grid', toggleGrid);
    Then('a 12-unit line grid is visible and no concept has moved', async () => {
      await expect.element(screen.getByRole('button', { name: 'Snap grid', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect.element(screen.getByTestId('snap-grid')).toBeVisible();
      expect(allPositions()).toEqual(ORIGINAL);
    });
    When('I turn off the grid', toggleGrid);
    Then('the line grid is hidden', () => expect.element(screen.getByTestId('snap-grid')).not.toBeInTheDocument());
  });
  Scenario('Normal card dimensions are multiples of twelve', ({ Given, Then }) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    Then('every normal card width and height is a positive multiple of twelve', () => {
      for (const { concept_uuid: id } of ENTITIES) {
        expect(card(id).offsetWidth % 12).toBe(0);
        expect(card(id).offsetHeight % 12).toBe(0);
        expect(card(id).offsetHeight).toBeGreaterThan(0);
      }
    });
  });
  Scenario('Dragging a selection onto the grid keeps its relative spacing', ({ Given, And, When, Then }) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    And('I turn on the grid', toggleGrid);
    When('I drag the selection away from other concepts', async () => {
      await startDrag('a'); await moveDrag(43, 137); await stopDrag(43, 137);
    });
    Then('the selection origin is on the grid and its relative positions are unchanged', () => {
      expect(position('a').x % 12).toBe(0);
      expect(position('a').y % 12).toBe(0);
      expect(position('b').x - position('a').x).toBe(282);
      expect(position('b').y - position('a').y).toBe(122);
      expect(position('c').x - position('a').x).toBe(596);
      expect(position('c').y - position('a').y).toBe(12);
      expect(position('d')).toEqual(ORIGINAL.d);
    });
    And('the final dragged positions are stored as one undoable move', async () => {
      expect(transactions).toBe(1);
      await undo();
      await expect.poll(allPositions).toEqual(ORIGINAL);
    });
  });
  Scenario('A visible border guide attracts a dragged node and releases it', ({ Given, When, Then }) => {
    Given('a dragged concept and a nearby visible alignment target', () => guideWorkspace());
    When('I drag within six screen pixels of the target border', () => nearBorder(5));
    Then('a vertical snap line appears without attracting the concept yet', () => {
      expect(xGuides().length).toBeGreaterThan(0);
      expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeGreaterThan(3);
    });
    When('I drag within three screen pixels of that border', () => nearBorder(2));
    Then('the concept snaps to the target border', () => expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeLessThan(1));
    When('I move the pointer beyond the snapping distance', () => nearBorder(-10));
    Then('the concept leaves the border', () => expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeGreaterThan(3));
  });
  Scenario('Snap lines override the enabled grid', ({ Given, And, When, Then }) => {
    Given('a dragged concept and a nearby visible alignment target', () => guideWorkspace());
    And('I turn on the grid', toggleGrid);
    When('I drag within three screen pixels of that border', () => nearBorder(2));
    Then('the concept snaps to the target border', () => expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeLessThan(1));
  });
  Scenario('Alignment uses the outer bounds of a dragged selection', ({ Given, When, Then }) => {
    Given('a dragged selection and a nearby visible alignment target', () => guideWorkspace(true));
    When('I drag within three screen pixels of that border', () => nearBorder(2));
    Then('the selection bounding box snaps to the border without changing its internal spacing', () => {
      expect(Math.abs(movingBounds().left - guideTarget)).toBeLessThan(1);
      const nodes = new Map(flow.getNodes().map((node) => [node.id, node]));
      expect(nodes.get('b').position.x - nodes.get('a').position.x).toBe(160);
      expect(nodes.get('b').position.y - nodes.get('a').position.y).toBe(0);
    });
  });
  Scenario('Hidden and distant concepts do not provide snap lines', ({ Given, When, Then }) => {
    Given('a dragged concept with only offscreen or distant alignment targets', () => guideWorkspace(false, true));
    When('I drag within three screen pixels of those borders', () => nearBorder(2));
    Then('no snap lines appear and no border attraction occurs', () => {
      expect(xGuides()).toEqual([]);
      expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeGreaterThan(1);
    });
  });
  Scenario('Keyboard movement snaps the selection without getting stuck', ({ Given, And, When, Then }) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    And('I turn on the grid', toggleGrid);
    When('I press the right arrow twice on a selected concept', async () => {
      screen.getByTestId('rf__node-a').element().focus();
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');
      await frames();
    });
    Then('the selection moves right on the grid without changing its relative positions', () => {
      expect(position('a')).toEqual({ x: 60, y: 60 });
      expect(position('b')).toEqual({ x: 342, y: 182 });
      expect(position('c')).toEqual({ x: 656, y: 72 });
      expect(position('d')).toEqual(ORIGINAL.d);
    });
    And('each key press is an undoable move', async () => {
      expect(transactions).toBe(2);
      await undo();
      await expect.poll(() => position('a')).toEqual({ x: 48, y: 60 });
      await undo();
      await expect.poll(allPositions).toEqual(ORIGINAL);
    });
  });
});
