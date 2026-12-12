import { useEffect } from 'react';
import { useReactFlow } from '@xyflow/react';
import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { readGraphRecord, setGraphPosition } from '@/yjs/graphRecords';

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
    undoToolbar minZoom={0.1} onDocumentReady={captureDocument}><Probe /></GraphWorkspace>);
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
  if (/^\d+ columns?$/.test(label)) {
    await screen.getByRole('menuitem', { name: 'Make columns', exact: true }).hover();
  }
  await screen.getByRole('menuitem', { name: label, exact: true }).click();
}
const snapMenu = () => screen.getByRole('menuitem', { name: 'Snap grid', exact: true });
const snapOption = (name) => screen.getByRole('menuitemcheckbox', { name, exact: true });
async function toggleGrid() {
  await snapMenu().click();
  await snapOption('Show Grid').click();
}
const grid = () => screen.getByTestId('snap-grid');
const gridPulse = () => grid().element().getAnimations()[0];

function dotDarkness() {
  const layer = grid().element();
  const paint = new OffscreenCanvas(1, 1).getContext('2d');
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, 1, 1);
  paint.globalAlpha = Number(getComputedStyle(layer).opacity);
  paint.fillStyle = getComputedStyle(layer.querySelector('pattern circle')).fill;
  paint.fillRect(0, 0, 1, 1);
  return Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) => 255 - channel);
}
const undo = () => screen.getByRole('button', { name: /^Undo / }).click();
const expectLayoutInProgress = () => expect.element(screen.getByRole('button', { name: /^Fit map$/i })).toHaveAttribute('aria-disabled', 'true');
function canvasPosition(id) {
  const matrix = new DOMMatrix(getComputedStyle(document.querySelector(`.react-flow__node[data-id="${id}"]`)).transform);
  return { x: matrix.e, y: matrix.f };
}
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
  pointer = null;
  guideDx = null;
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
    vi.restoreAllMocks();
    vi.useRealTimers();
    screen = null; ydoc = null; flow = null; pointer = null; guideDx = null;
  });
  Scenario('Layout choices require enough selected concepts', ({ Given, When, Then }) => {
    Given('the layout workspace has no selected concepts', () => openWorkspace([]));
    When('I open the selection layout menu', () => menu().click());
    Then('every selection layout command is unavailable', async () => {
      const labels = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((item) => item.textContent.trim());
      expect(labels).toContain('Make circle');
      expect(labels).toContain('Make network');
      expect(labels).not.toContain('Apply layout');
      expect(labels).toContain('Make columns');
      expect(labels).not.toContain('Make grid');
      expect(labels).not.toContain('Make column');
      expect(document.querySelectorAll('[role="menu"] [role="separator"]')).toHaveLength(1);
      await expect.element(screen.getByRole('menuitem', { name: 'Snap to grid', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make row', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make columns', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make circle', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make network', exact: true })).toHaveAttribute('data-disabled');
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
      await expect.element(screen.getByRole('menuitem', { name: 'Make columns', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make circle', exact: true })).toHaveAttribute('data-disabled');
      await expect.element(screen.getByRole('menuitem', { name: 'Make network', exact: true })).toHaveAttribute('data-disabled');
    });
  });
  ScenarioOutline('Arranging a selection preserves its members and is one undo step', ({ Given, When, Then, And }, values) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I choose "<arrangement>" from the layout menu', () => choose(values.arrangement));
    Then('the selected concepts form "<shape>" with 36-unit gaps', async () => {
      await expect.poll(() => position('b')).not.toEqual(ORIGINAL.b);
      const byId = new Map(flow.getNodes().map((node) => [node.id, node]));
      const width = (id) => byId.get(id).measured.width;
      const height = (id) => byId.get(id).measured.height;
      if (values.shape === 'row') {
        expect(position('a')).toEqual({ x: 41, y: 61 });
        expect(position('b')).toEqual({ x: 41 + width('a') + 36, y: 61 });
        expect(position('c')).toEqual({ x: 41 + width('a') + width('b') + 72, y: 61 });
      } else if (values.shape === 'column') {
        expect(position('c')).toEqual({ x: 41, y: 61 + height('a') + 36 });
        expect(position('b')).toEqual({ x: 41, y: 61 + height('a') + height('c') + 72 });
      } else {
        expect(position('c')).toEqual({ x: 41 + Math.max(width('a'), width('b')) + 36, y: 61 });
        expect(position('b')).toEqual({ x: 41, y: 61 + Math.max(height('a'), height('c')) + 36 });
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
    let pulse;
    Given('one selected concept away from the grid', () => openWorkspace(['a']));
    When('I choose "Snap to grid" from the layout menu', async () => {
      await choose('Snap to grid');
      pulse = gridPulse();
      pulse.pause();
      pulse.currentTime = 0;
    });
    Then('the grid pulses for 500 ms and only that concept snaps at its peak', async () => {
      expect(pulse.effect.getTiming().duration).toBe(500);
      expect(getComputedStyle(grid().element()).opacity).toBe('0');
      pulse.currentTime = 249;
      await frames();
      expect(allPositions()).toEqual(ORIGINAL);
      pulse.currentTime = 250;
      await expect.poll(() => position('a')).toEqual({ x: 36, y: 60 });
      expect(getComputedStyle(grid().element()).opacity).toBe('1');
      expect(transactions).toBe(1);
      pulse.currentTime = 375;
      expect(Number(getComputedStyle(grid().element()).opacity)).toBeCloseTo(0.5);
    });
    And('only that concept moves to its nearest 12-unit grid point', () => {
      expect(allPositions()).toEqual({ ...ORIGINAL, a: { x: 36, y: 60 } });
    });
    And('that concept remains selected', () => expect(selectedIds()).toEqual(['a']));
    And('the temporary grid disappears', async () => {
      pulse.finish();
      await expect.element(grid()).not.toBeInTheDocument();
    });
  });
  Scenario('Snapping with the grid already visible does not pulse', ({ Given, When, Then }) => {
    let tone;
    Given('one selected concept away from the grid and the grid already visible', async () => {
      await openWorkspace(['a']);
      await toggleGrid();
      gridPulse()?.finish();
      await expect.poll(gridPulse).toBeUndefined();
      tone = dotDarkness();
    });
    When('I choose "Snap to grid" from the layout menu', () => choose('Snap to grid'));
    Then('the selected concept snaps immediately without changing the visible grid', () => {
      expect(position('a')).toEqual({ x: 36, y: 60 });
      expect(gridPulse()).toBeUndefined();
      expect(dotDarkness()).toEqual(tone);
    });
  });
  Scenario('Reduced motion skips the grid feedback', ({ Given, When, Then }) => {
    Given('one selected concept away from the grid and reduced motion enabled', async () => {
      const matchMedia = window.matchMedia.bind(window);
      vi.spyOn(window, 'matchMedia').mockImplementation((query) => query === '(prefers-reduced-motion: reduce)'
        ? { matches: true } : matchMedia(query));
      await openWorkspace(['a']);
    });
    When('I choose "Snap to grid" from the layout menu', () => choose('Snap to grid'));
    Then('the selected concept snaps immediately without revealing the grid', async () => {
      expect(position('a')).toEqual({ x: 36, y: 60 });
      await expect.element(grid()).not.toBeInTheDocument();
    });
    When('I turn on the grid', toggleGrid);
    Then('the grid is visible without pulsing', async () => {
      await expect.element(grid()).toBeVisible();
      expect(gridPulse()).toBeUndefined();
    });
  });
  Scenario('Undo cancels a snap before the pulse peaks', ({ Given, When, And, Then }) => {
    Given('one selected concept away from the grid', () => openWorkspace(['a']));
    When('I start snapping the selection but the grid has not peaked', async () => {
      await choose('Snap to grid');
      const pulse = gridPulse();
      pulse.pause();
      pulse.currentTime = 100;
    });
    And('I undo the unfinished arrangement', undo);
    Then('the temporary grid disappears without moving the concept', async () => {
      await expect.element(grid()).not.toBeInTheDocument();
      expect(allPositions()).toEqual(ORIGINAL);
      expect(transactions).toBe(0);
    });
  });
  ScenarioOutline('Circle and network commands work on the selection only', ({ Given, When, Then, And }, values) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I choose "<arrangement>" from the layout menu', () => choose(values.arrangement));
    Then('selected concepts form the requested arrangement', async () => {
      await expect.poll(() => transactions).toBe(1);
      for (const id of SELECTED) {
        expect(Number.isFinite(position(id).x) && Number.isFinite(position(id).y)).toBe(true);
      }
      if (values.arrangement === 'Make circle') {
        const byId = new Map(flow.getNodes().map((node) => [node.id, node]));
        const centers = SELECTED.map((id) => ({
          x: position(id).x + byId.get(id).measured.width / 2,
          y: position(id).y + byId.get(id).measured.height / 2,
        }));
        const ab = Math.hypot(centers[0].x - centers[1].x, centers[0].y - centers[1].y);
        const bc = Math.hypot(centers[1].x - centers[2].x, centers[1].y - centers[2].y);
        const ca = Math.hypot(centers[2].x - centers[0].x, centers[2].y - centers[0].y);
        expect(bc).toBeCloseTo(ab, 2);
        expect(ca).toBeCloseTo(ab, 2);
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
  Scenario('Show Grid controls a canvas-anchored 12-unit grid', ({ Given, When, Then, And }) => {
    let pulse;
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I turn on the grid', async () => {
      await toggleGrid();
      pulse = gridPulse();
      pulse?.pause();
    });
    Then('a 12-unit dotted grid is visible and no concept has moved', async () => {
      await snapMenu().click();
      await expect.element(snapOption('Show Grid')).toHaveAttribute('aria-checked', 'true');
      await userEvent.keyboard('{Escape}');
      await expect.element(screen.getByTestId('snap-grid')).toBeVisible();
      const pattern = () => screen.getByTestId('snap-grid').element().querySelector('pattern');
      expect(pattern().querySelector('circle')).not.toBeNull();
      expect(pattern().querySelector('path')).toBeNull();
      expect([pattern().getAttribute('width'), pattern().getAttribute('height')]).toEqual(['12', '12']);
      expect([pattern().getAttribute('x'), pattern().getAttribute('y')]).toEqual(['0', '0']);
      // The grid is anchored to the canvas: it pans and zooms with the viewport.
      await flow.setViewport({ x: 5, y: 7, zoom: 1 });
      await expect.poll(() => [pattern().getAttribute('x'), pattern().getAttribute('y')]).toEqual(['5', '7']);
      await flow.setViewport({ x: 30, y: 7, zoom: 2 });
      await expect.poll(() => [pattern().getAttribute('width'), pattern().getAttribute('height')]).toEqual(['24', '24']);
      expect([pattern().getAttribute('x'), pattern().getAttribute('y')]).toEqual(['6', '7']);
      expect(allPositions()).toEqual(ORIGINAL);
    });
    And('the dots pulse for 500 ms to twice their usual darkness and settle', async () => {
      expect(pulse.effect.getTiming().duration).toBe(500);
      pulse.currentTime = 250;
      const peak = dotDarkness();
      pulse.finish();
      await expect.poll(gridPulse).toBeUndefined();
      const normal = dotDarkness();
      expect(normal.every((channel) => channel > 0)).toBe(true);
      normal.forEach((channel, index) => expect(Math.abs(peak[index] - 2 * channel)).toBeLessThanOrEqual(2));
    });
    When('I turn off the grid', toggleGrid);
    Then('the dotted grid is hidden', () => expect.element(screen.getByTestId('snap-grid')).not.toBeInTheDocument());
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
    Then('a vertical snap line appears and the concept snaps to it immediately', () => {
      expect(xGuides().length).toBeGreaterThan(0);
      expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeLessThan(1);
    });
    When('I move the pointer beyond the snapping distance', () => nearBorder(-10));
    Then('the concept leaves the border', () => expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeGreaterThan(3));
  });
  Scenario('Smart Guides can be turned off independently of the grid', ({ Given, When, And, Then }) => {
    Given('a dragged concept and a nearby visible alignment target', () => guideWorkspace());
    When('I turn off Smart Guides', async () => {
      await expect.element(snapMenu()).toBeVisible();
      await snapMenu().click();
      await expect.element(snapOption('Smart Guides')).toHaveAttribute('aria-checked', 'true');
      await snapOption('Smart Guides').click();
    });
    And('I drag within six screen pixels of the target border', () => nearBorder(5));
    Then('the concept follows the pointer without showing guides', async () => {
      expect(document.querySelector('[data-testid="graph-snap-lines"]')).toBeNull();
      const distance = guideTarget - card('a').getBoundingClientRect().left;
      expect(distance).toBeGreaterThan(3);
      expect(distance).toBeLessThan(7);
      const dragged = canvasPosition('a');
      await stopDrag(guideDx - 5, 0);
      expect(position('a')).toEqual(dragged);
    });
    When('I turn on the grid', toggleGrid);
    And('I drag near the same border with the grid on', () => nearBorder(2));
    Then('the concept snaps to the grid without showing guides', async () => {
      await expect.element(screen.getByTestId('snap-grid')).toBeVisible();
      expect(document.querySelector('[data-testid="graph-snap-lines"]')).toBeNull();
      expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeGreaterThan(1);
      await stopDrag(guideDx - 2, 0);
      expect(position('a').x % 12).toBe(0);
    });
    When('I turn Smart Guides back on', async () => {
      await snapMenu().click();
      await expect.element(snapOption('Smart Guides')).toHaveAttribute('aria-checked', 'false');
      await snapOption('Smart Guides').click();
    });
    And('I drag near the same border with both options on', () => nearBorder(-5));
    Then('a vertical guide appears and takes precedence over the grid', () => {
      expect(xGuides().length).toBeGreaterThan(0);
      expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeLessThan(1);
    });
  });
  Scenario('Snap lines override the enabled grid', ({ Given, And, When, Then }) => {
    Given('a dragged concept and a nearby visible alignment target', () => guideWorkspace());
    And('I turn on the grid', toggleGrid);
    When('I drag within six screen pixels of that border', () => nearBorder(5));
    Then('the concept snaps to the target border', () => expect(Math.abs(card('a').getBoundingClientRect().left - guideTarget)).toBeLessThan(1));
  });
  Scenario('Alignment uses the outer bounds of a dragged selection', ({ Given, When, Then }) => {
    Given('a dragged selection and a nearby visible alignment target', () => guideWorkspace(true));
    When('I drag within six screen pixels of that border', () => nearBorder(5));
    Then('the selection bounding box snaps to the border without changing its internal spacing', () => {
      expect(Math.abs(movingBounds().left - guideTarget)).toBeLessThan(1);
      const nodes = new Map(flow.getNodes().map((node) => [node.id, node]));
      expect(nodes.get('b').position.x - nodes.get('a').position.x).toBe(160);
      expect(nodes.get('b').position.y - nodes.get('a').position.y).toBe(0);
    });
  });
  Scenario('Hidden and distant concepts do not provide snap lines', ({ Given, When, Then }) => {
    Given('a dragged concept with only offscreen or distant alignment targets', () => guideWorkspace(false, true));
    When('I drag within six screen pixels of those borders', () => nearBorder(5));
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
  ScenarioOutline('Snap lines align concept centers on either axis', ({ Given, When, Then }, values) => {
    Given('a dragged concept and a nearby visible alignment target', () => guideWorkspace());
    When('I drag close to the "<axis>" center alignment', async () => {
      await startDrag('a');
      const source = card('b').getBoundingClientRect();
      const moving = card('a').getBoundingClientRect();
      if (values.axis === 'vertical') await moveDrag(source.left + source.width / 2 - moving.left - moving.width / 2 - 2, 0);
      else await moveDrag(0, source.top + source.height / 2 - moving.top - moving.height / 2 - 2);
    });
    Then('the concept centers share the "<axis>" coordinate', () => {
      const source = card('b').getBoundingClientRect();
      const moving = card('a').getBoundingClientRect();
      const difference = values.axis === 'vertical'
        ? source.left + source.width / 2 - moving.left - moving.width / 2
        : source.top + source.height / 2 - moving.top - moving.height / 2;
      expect(Math.abs(difference)).toBeLessThan(1);
    });
  });
  Scenario('Dashed snap lines use the grid-dot color', ({ Given, And, When, Then }) => {
    Given('a dragged concept and a nearby visible alignment target', () => guideWorkspace());
    And('I turn on the grid', toggleGrid);
    When('I drag within six screen pixels of that border', () => nearBorder(5));
    Then('the visible guide has six-pixel dashes and three-pixel gaps in the grid-dot color', async () => {
      await expect.poll(gridPulse).toBeUndefined();
      const guide = xGuides()[0];
      expect(guide).toBeDefined();
      const dot = screen.getByTestId('snap-grid').element().querySelector('pattern circle');
      expect(dot).not.toBeNull();
      expect(getComputedStyle(guide).stroke).toBe(getComputedStyle(dot).fill);
      expect(getComputedStyle(guide).strokeDasharray.replace(/\s/g, '')).toBe('6px,3px');
    });
  });
  Scenario('Dense grid dots hide without turning off snapping', ({ Given, And, When, Then }) => {
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    And('I turn on the grid', toggleGrid);
    When('I zoom out until grid dots are less than three screen pixels apart', async () => {
      await flow.setViewport({ x: 0, y: 0, zoom: 0.24 });
    });
    Then('the dots are hidden but the grid toggle stays on', async () => {
      await expect.element(screen.getByTestId('snap-grid')).not.toBeInTheDocument();
      await snapMenu().click();
      await expect.element(snapOption('Show Grid')).toHaveAttribute('aria-checked', 'true');
      await userEvent.keyboard('{Escape}');
    });
    When('I zoom in until grid dots are three screen pixels apart', async () => {
      await flow.setViewport({ x: 0, y: 0, zoom: 0.25 });
    });
    Then('the dotted grid is visible again', () => expect.element(screen.getByTestId('snap-grid')).toBeVisible());
  });
  Scenario('Undo cancels an unfinished arrangement without consuming an earlier step', ({ Given, And, When, Then }) => {
    let before;
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    And('I snapped the selection to the grid', async () => {
      await choose('Snap to grid');
      await expect.poll(() => transactions).toBe(1);
      before = allPositions();
    });
    When('I start a row arrangement', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      await choose('Make row');
      await expectLayoutInProgress();
    });
    And('I undo the unfinished arrangement', undo);
    Then('the canvas and shared positions return to the state before the animation', async () => {
      await expect.poll(() => canvasPosition('b')).toEqual(before.b);
      expect(allPositions()).toEqual(before);
      expect(transactions).toBe(1);
      expect(selectedIds()).toEqual(SELECTED);
    });
    When('I undo once more', undo);
    Then('the earlier snap is undone', () => expect.poll(allPositions).toEqual(ORIGINAL));
  });
  Scenario('An unselected collaborator move does not cancel my arrangement', ({ Given, When, And, Then }) => {
    let clock;
    Given('three selected concepts and one unselected concept', () => openWorkspace());
    When('I start a row arrangement', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      clock = Date.now();
      await choose('Make row');
      await expectLayoutInProgress();
    });
    And('a collaborator moves the unselected concept', async () => {
      ydoc.transact(() => setGraphPosition(ydoc.getMap('entities').get('d'), { x: 912, y: 432 }), 'collaborator');
      await frames();
    });
    Then('the arrangement is still pending and has not been shared', async () => {
      await expectLayoutInProgress();
      expect(position('b')).toEqual(ORIGINAL.b);
      expect(transactions).toBe(1);
    });
    When('my arrangement finishes', async () => {
      vi.setSystemTime(clock + 2000);
      await expect.poll(() => transactions, { timeout: 2000 }).toBe(2);
    });
    Then('the selection forms a row and the collaborator position is kept', () => {
      expect(position('b').y).toBe(61);
      expect(position('c').y).toBe(61);
      expect(position('d')).toEqual({ x: 912, y: 432 });
      expect(selectedIds()).toEqual(SELECTED);
    });
  });
});
