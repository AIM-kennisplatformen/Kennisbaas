import { expect, type Locator, type Page } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import type { GraphPage } from '../fixtures/graph-page';
import { waitForAnimationComplete } from '../support/react-flow-helpers';
import {
  expectPositionChangedByLabel,
  getEntityPosition,
  getYjsEntity,
  getYjsEntityPosition,
  waitForYjsConnection,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';

/**
 * Step definitions for the Selection Model (Kennisbaas #17) with Miro-style
 * interaction.
 *
 * Selection lives in React Flow's local `node.selected` state (the `.selected`
 * class on `.react-flow__node`). The CCN (focused wiki) is a separate concept
 * asserted via the detail panel — see back-navigation.steps.ts. Generic
 * click/drag/delete/position steps are reused from graph.steps.ts,
 * node-deletion.steps.ts and back-navigation.steps.ts; only selection-specific
 * steps are defined here.
 */

const POLL = { timeout: 15_000 } as const;

type SelectionModelState = {
  collaborationBaselines: Map<string, { x: number; y: number }>;
  groupDragBaselines: { id: string; x: number; y: number }[];
  marqueeIds?: string[];
  marqueeRetraction?: { keptId: string; x: number; y: number };
};

const selectionModelStates = new WeakMap<object, SelectionModelState>();

function getSelectionModelState(scenarioKey: object): SelectionModelState {
  let state = selectionModelStates.get(scenarioKey);
  if (!state) {
    state = { collaborationBaselines: new Map(), groupDragBaselines: [] };
    selectionModelStates.set(scenarioKey, state);
  }
  return state;
}

async function reachablePointerPosition(node: Locator): Promise<{ x: number; y: number } | null> {
  return await node.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const inset = 8;
    const points = [
      [rect.width / 2, rect.height / 2],
      [inset, inset],
      [rect.width - inset, inset],
      [inset, rect.height - inset],
      [rect.width - inset, rect.height - inset],
    ];
    for (const [relativeX, relativeY] of points) {
      const x = rect.left + relativeX;
      const y = rect.top + relativeY;
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      if (hit !== null && (hit === element || element.contains(hit))) {
        return { x: relativeX, y: relativeY };
      }
    }
    return null;
  });
}

async function waitForNodePositionStable(node: Locator): Promise<void> {
  let previous: { x: number; y: number; width: number; height: number } | null = null;
  let stableReads = 0;
  await expect
    .poll(async () => {
      const current = await node.boundingBox();
      if (!current) {
        previous = null;
        stableReads = 0;
        return stableReads;
      }
      const unchanged = previous !== null
        && Math.abs(current.x - previous.x) < 0.5
        && Math.abs(current.y - previous.y) < 0.5
        && Math.abs(current.width - previous.width) < 0.5
        && Math.abs(current.height - previous.height) < 0.5;
      stableReads = unchanged ? stableReads + 1 : 0;
      previous = current;
      return stableReads;
    }, {
      timeout: 3_000,
      message: 'Selection target did not reach a stable rendered position',
    })
    .toBeGreaterThanOrEqual(2);
}

async function revealStableSelectionTarget(
  graphPage: GraphPage,
  page: Page,
  node: Locator,
): Promise<void> {
  await graphPage.waitForAutoLayoutSettled();
  await waitForAnimationComplete(page);
  await waitForNodePositionStable(node);
  if (await reachablePointerPosition(node)) return;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [canvasBox, nodeBox, panelBox] = await Promise.all([
      graphPage.graphCanvas.boundingBox(),
      node.boundingBox(),
      graphPage.detailPanel.boundingBox(),
    ]);
    if (!canvasBox || !nodeBox) throw new Error('Selection target has no rendered canvas position');

    const panelRight = panelBox ? panelBox.x + panelBox.width : canvasBox.x;
    const safeLeft = Math.max(
      canvasBox.x + nodeBox.width / 2 + 32,
      panelRight + nodeBox.width / 2 + 32,
    );
    const safeRight = canvasBox.x + canvasBox.width - nodeBox.width / 2 - 32;
    const currentCenterX = nodeBox.x + nodeBox.width / 2;
    const desiredCenterX = Math.min(safeRight, Math.max(safeLeft, currentCenterX));
    const maxPan = canvasBox.width / 3;
    const deltaX = Math.min(maxPan, Math.max(-maxPan, desiredCenterX - currentCenterX));
    if (Math.abs(deltaX) < 1) break;

    const startX = deltaX > 0
      ? canvasBox.x + canvasBox.width - deltaX - 32
      : canvasBox.x + canvasBox.width - 32;
    const endX = startX + deltaX;
    const y = canvasBox.y + canvasBox.height - 64;
    await page.mouse.move(startX, y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(endX, y, { steps: 8 });
    await page.mouse.up({ button: 'middle' });
    await waitForAnimationComplete(page);
    await waitForNodePositionStable(node);
    if (await reachablePointerPosition(node)) return;
  }

  throw new Error('Selection target remained covered after panning the stabilized graph');
}

// ─────────────────────────────────────────────────
// Single-client actions
// ─────────────────────────────────────────────────

When('I shift-click the node titled {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const node = graphPage.getNodeByLabel(title).first();
  await node.waitFor({ state: 'visible' });
  await revealStableSelectionTarget(graphPage, page, node);
  const position = await reachablePointerPosition(node);
  if (!position) throw new Error(`Node ${title} has no reachable pointer position`);
  const wasSelected = await node.evaluate((element) => element.classList.contains('selected'));
  await node.click({ modifiers: ['Shift'], position });
  if (wasSelected) {
    await expect(node).not.toHaveClass(/selected/);
  } else {
    await expect(node).toHaveClass(/selected/);
  }
});

When('I double-click the node titled {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const node = graphPage.getNodeByLabel(title).first();
  await node.waitFor({ state: 'visible' });
  await node.dblclick();
});

When('I rename the focused node to {string}', async ({ page }, newName: string) => {
  const input = page.locator('input[aria-label^="Rename"]').first();
  await expect(input).toBeVisible();
  await input.fill(newName);
  await input.press('Enter');
  await waitForYjsEntityByLabel(page, newName, 15_000);
});

When('I marquee-select across the canvas', async ({ graphPage, scenarioKey }) => {
  // Place two known nodes at separated on-screen points and move the rest off
  // screen, so a single selection box deterministically encloses exactly them.
  const { firstId, secondId } = await graphPage.spreadTwoNodesForDrag();
  getSelectionModelState(scenarioKey).marqueeIds = [firstId, secondId].sort();
  await graphPage.dragSelectionBox(0.15, 0.18, 0.85, 0.72);
});

When('I draw a selection box around one card and a nearby group', async ({ graphPage, page, scenarioKey }) => {
  await graphPage.waitForViewportStable();
  const { ids, start, end, retracted } = await graphPage.graphCanvas.evaluate((canvas) => {
    // @ts-expect-error - window.ydoc is exposed by the app
    const entities = window.ydoc.getMap('entities');
    const ids: string[] = Array.from(entities.keys());
    if (ids.length < 12) throw new Error('Need 12 cards to exercise a large marquee update');
    const selectedIds = ids.slice(0, 12);
    const { x, y, width, height } = canvas.getBoundingClientRect();
    const viewport = canvas.querySelector('.react-flow__viewport');
    if (!viewport) throw new Error('Missing graph viewport');
    const matrix = new DOMMatrix(getComputedStyle(viewport).transform).inverse();
    entities.doc.transact(() => {
      for (const [index, id] of ids.entries()) {
        const inside = index < selectedIds.length;
        const localX = width * (index === 0 ? 0.28 : inside ? 0.68 : -1);
        const localY = height * (inside ? 0.35 + index * 0.022 : 0.8);
        const position = matrix.transformPoint({ x: localX, y: localY });
        if (!window.graphRecords.setGraphPosition(entities.get(id), { x: position.x, y: position.y })) {
          throw new Error(`Could not position graph entity ${id}`);
        }
      }
    });
    return {
      ids: selectedIds,
      start: { x: x + width * 0.15, y: y + height * 0.17 },
      end: { x: x + width * 0.88, y: y + height * 0.73 },
      retracted: { x: x + width * 0.52, y: y + height * 0.73 },
    };
  });
  await expect.poll(() => page.locator('.react-flow__node').evaluateAll((nodes, { ids, start, end, retracted }) => {
    const covered = nodes.filter((node) => {
      const box = node.getBoundingClientRect();
      return box.left < end.x && box.right > start.x && box.top < end.y && box.bottom > start.y;
    });
    return covered.length === ids.length && covered.every((node) => ids.includes(node.getAttribute('data-id') ?? ''))
      && covered.filter((node) => node.getBoundingClientRect().left < retracted.x)
        .map((node) => node.getAttribute('data-id')).join('') === ids[0];
  }, { ids, start, end, retracted }), POLL).toBe(true);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(ids.length);
  getSelectionModelState(scenarioKey).marqueeRetraction = { keptId: ids[0], ...retracted };
});

When('I shrink the box to leave only the first card inside', async ({ page, scenarioKey }) => {
  const retraction = getSelectionModelState(scenarioKey).marqueeRetraction;
  if (!retraction) throw new Error('The selection box has not been drawn');
  // A single pointer move takes the whole group out of the box.
  await page.mouse.move(retraction.x, retraction.y);
});

Then('only the card still inside the box is selected, before and after releasing the mouse', async ({ page, scenarioKey }) => {
  const retraction = getSelectionModelState(scenarioKey).marqueeRetraction;
  if (!retraction) throw new Error('The selection box has not been drawn');
  const selectedIds = () => page.locator('.react-flow__node.selected').evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute('data-id')),
  );
  try {
    await expect(page.locator('.react-flow__selection')).toBeVisible();
    await expect.poll(selectedIds).toEqual([retraction.keptId]);
  } finally {
    await page.mouse.up();
  }
  await expect.poll(selectedIds).toEqual([retraction.keptId]);
});

When('I double-click the first selected node', async ({ page }) => {
  // Whichever node the marquee selected first. The NodesSelection overlay is
  // hidden after a marquee, so the double-click reaches the node directly.
  const node = page.locator('.react-flow__node.selected').first();
  await node.waitFor({ state: 'visible' });
  await node.dblclick();
});

When('I click an empty area of the canvas', async ({ graphPage }) => {
  await graphPage.clickEmptyCanvas();
});

When('I click empty space inside the selection box', async ({ graphPage }) => {
  await graphPage.clickSelectionOverlayGap();
});

When(
  'I drag the first selected node by {int}, {int} pixels',
  async ({ page, scenarioKey }, deltaX: number, deltaY: number) => {
    const state = getSelectionModelState(scenarioKey);
    const selectedIds = await page.$$eval('.react-flow__node.selected', (els) =>
      els.map((el) => el.getAttribute('data-id')).filter((id): id is string => Boolean(id)),
    );
    state.groupDragBaselines = [];
    for (const id of selectedIds) {
      const pos = await getYjsEntityPosition(page, id);
      if (pos) state.groupDragBaselines.push({ id, x: pos.x, y: pos.y });
    }

    const node = page.locator('.react-flow__node.selected').first();
    await node.waitFor({ state: 'visible' });
    const box = await node.boundingBox();
    if (!box) throw new Error('Selected node has no bounding box');
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + deltaX / 2, startY + deltaY / 2, { steps: 8 });
    await page.mouse.move(startX + deltaX, startY + deltaY, { steps: 8 });
    await page.mouse.up();
  },
);

When('I press the Escape key', async ({ page }) => {
  await page.keyboard.press('Escape');
});

When('I open the canvas context menu', async ({ graphPage }) => {
  await graphPage.contextClickEmptyCanvas();
  await expect(graphPage.page.getByTestId('graph-context-menu')).toBeVisible();
});

When('I Ctrl-right-click an empty area of the canvas', async ({ graphPage, page }) => {
  await page.evaluate(() => {
    (window as typeof window & { contextMenuDefaultPrevented?: boolean }).contextMenuDefaultPrevented = true;
    document.addEventListener(
      'contextmenu',
      (event) => {
        (window as typeof window & { contextMenuDefaultPrevented?: boolean }).contextMenuDefaultPrevented = event.defaultPrevented;
      },
      { once: true },
    );
  });
  await graphPage.contextClickEmptyCanvas({ control: true });
});

When('I deselect all from the context menu', async ({ page }) => {
  await page.getByTestId('context-menu-deselect-all').click();
});

// ─────────────────────────────────────────────────
// Single-client assertions
// ─────────────────────────────────────────────────

Then('{int} nodes should be selected', async ({ graphPage }, count: number) => {
  await expect.poll(() => graphPage.getSelectedNodeCount(), POLL).toBe(count);
});

Then('no nodes should be selected', async ({ graphPage }) => {
  await expect.poll(() => graphPage.getSelectedNodeCount(), POLL).toBe(0);
});

Then('at least {int} nodes should be selected', async ({ page, scenarioKey }, count: number) => {
  const expectedIds = getSelectionModelState(scenarioKey).marqueeIds;
  if (!expectedIds) throw new Error('No enclosed marquee node identities were recorded');
  expect(expectedIds.length).toBeGreaterThanOrEqual(count);
  await expect.poll(() => page.locator('.react-flow__node.selected').evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute('data-id')).sort(),
  ), POLL).toEqual(expectedIds);
});

Then('the node titled {string} should not be selected', async ({ graphPage }, title: string) => {
  await expect(graphPage.getNodeByLabel(title).first()).not.toHaveClass(/selected/);
});

Then('the node titled {string} should be in rename mode', async ({ page }, title: string) => {
  await expect(page.locator(`input[aria-label="Rename ${title}"]`)).toBeVisible();
});

Then('a node should be in rename mode', async ({ page }) => {
  await expect(page.locator('input[aria-label^="Rename "]').first()).toBeVisible();
});

Then('the context menu offers to deselect {int} concepts', async ({ page }, count: number) => {
  const item = page.getByTestId('context-menu-deselect-all');
  await expect(item).toBeVisible();
  await expect(item).toHaveText(`Deselect ${count} ${count === 1 ? 'concept' : 'concepts'}`);
});

Then('the context menu does not offer to deselect', async ({ page }) => {
  await expect(page.getByTestId('graph-context-menu')).toBeVisible();
  await expect(page.getByTestId('context-menu-deselect-all')).toHaveCount(0);
});

Then('the app context menu should not appear', async ({ page }) => {
  await expect(page.getByTestId('graph-context-menu')).toHaveCount(0);
});

Then('the browser context menu event should not be prevented', async ({ page }) => {
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as typeof window & { contextMenuDefaultPrevented?: boolean }).contextMenuDefaultPrevented,
      ),
    )
    .toBe(false);
});

Then('no selection bounding box should be visible', async ({ page }) => {
  // The NodesSelection overlay may exist in the DOM (React Flow renders it for
  // a multi-selection) but must not be visible to the user (#17 follow-up:
  // Miro-style, only the per-node highlight marks a made selection).
  await expect(page.locator('.react-flow__nodesselection-rect')).toBeHidden();
});

Then('the selected nodes should have moved together', async ({ page, scenarioKey }) => {
  const baselines = getSelectionModelState(scenarioKey).groupDragBaselines;
  expect(baselines.length, 'no pre-drag baselines captured').toBeGreaterThanOrEqual(2);
  await expect
    .poll(async () => {
      const deltas: { dx: number; dy: number }[] = [];
      for (const baseline of baselines) {
        const pos = await getYjsEntityPosition(page, baseline.id);
        if (!pos) return false;
        deltas.push({ dx: pos.x - baseline.x, dy: pos.y - baseline.y });
      }
      const movedEnough = deltas.every((delta) => Math.hypot(delta.dx, delta.dy) > 20);
      const sameDelta = deltas.every(
        (delta) => Math.abs(delta.dx - deltas[0].dx) < 5 && Math.abs(delta.dy - deltas[0].dy) < 5,
      );
      return movedEnough && sameDelta;
    }, POLL)
    .toBe(true);
});

// ─────────────────────────────────────────────────
// Multi-client (collaboration) steps
// ─────────────────────────────────────────────────

When('{string} shift-selects the node titled {string}', async ({ userSessions }, userName: string, title: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  await waitForYjsEntityByLabel(session.page, title, 15_000);
  const node = session.graphPage.getNodeByLabel(title).first();
  await node.waitFor({ state: 'visible' });
  await revealStableSelectionTarget(session.graphPage, session.page, node);
  await node.click({ modifiers: ['Shift'] });
});

When(
  '{string} batch-drags the selection via node {string} by {int}, {int} pixels',
  async ({ userSessions, scenarioKey }, userName: string, title: string, deltaX: number, deltaY: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    const baselines = getSelectionModelState(scenarioKey).collaborationBaselines;
    const selectedIds = await session.page.$$eval('.react-flow__node.selected', (els) =>
      els.map((el) => el.getAttribute('data-id')).filter((id): id is string => Boolean(id)),
    );
    for (const id of selectedIds) {
      const entity = await getYjsEntity(session.page, id);
      const label = typeof entity?.label === 'string' ? entity.label : null;
      const pos = getEntityPosition(entity);
      if (label && pos) baselines.set(label, pos);
    }

    await waitForYjsEntityByLabel(session.page, title, 5_000);
    await session.graphPage.dragNodeByLabel(title, deltaX, deltaY);
  },
);

Then('{string} should see {int} selected nodes', async ({ userSessions }, userName: string, count: number) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  await expect.poll(() => session.graphPage.getSelectedNodeCount(), POLL).toBe(count);
});

Then('{string} should see no selected nodes', async ({ userSessions }, userName: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  // Selection is local-only: a collaborator must never see a `.selected` node.
  // Assert it holds steadily, not just at one instant.
  await expect.poll(() => session.graphPage.getSelectedNodeCount(), POLL).toBe(0);
  await session.page.waitForTimeout(500);
  expect(await session.graphPage.getSelectedNodeCount()).toBe(0);
});

Then('{string} should see node {string} has moved', async ({ userSessions, scenarioKey }, userName: string, title: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  const baseline = getSelectionModelState(scenarioKey).collaborationBaselines.get(title);
  if (!baseline) throw new Error(`No pre-move baseline recorded for node "${title}"`);
  await waitForYjsConnection(session.page, 15_000);
  await expectPositionChangedByLabel(session.page, title, baseline, 5, 15_000);
});
