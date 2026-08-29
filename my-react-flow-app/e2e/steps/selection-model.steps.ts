import { expect } from '@playwright/test';
import { When, Then } from '../fixtures/test';
import {
  expectPositionChangedByTitle,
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

// Pre-move baselines for collaborative batch-move assertions, keyed by label.
const collabSelectionBaselines = new Map<string, { x: number; y: number }>();

// Pre-move baselines (id → position) for the single-client group drag.
let groupDragBaselines: { id: string; x: number; y: number }[] = [];

// ─────────────────────────────────────────────────
// Single-client actions
// ─────────────────────────────────────────────────

When('I shift-click the node titled {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const node = graphPage.getNodeByTitle(title).first();
  await node.waitFor({ state: 'visible' });
  await node.click({ modifiers: ['Shift'] });
});

When('I double-click the node titled {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const node = graphPage.getNodeByTitle(title).first();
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

When('I marquee-select across the canvas', async ({ graphPage }) => {
  // Place two known nodes at separated on-screen points and move the rest off
  // screen, so a single selection box deterministically encloses exactly them.
  await graphPage.spreadTwoNodesForDrag();
  await graphPage.dragSelectionBox(0.15, 0.18, 0.85, 0.72);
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
  async ({ page }, deltaX: number, deltaY: number) => {
    // Snapshot every selected node's Y.js position before the group drag so we
    // can assert the whole selection moved together and persisted.
    const selectedIds = await page.$$eval('.react-flow__node.selected', (els) =>
      els.map((el) => el.getAttribute('data-id')).filter((id): id is string => Boolean(id)),
    );
    groupDragBaselines = [];
    for (const id of selectedIds) {
      const pos = await getYjsEntityPosition(page, id);
      if (pos) groupDragBaselines.push({ id, x: pos.x, y: pos.y });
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
    await page.waitForTimeout(300);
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

Then('at least {int} nodes should be selected', async ({ graphPage }, count: number) => {
  await expect.poll(() => graphPage.getSelectedNodeCount(), POLL).toBeGreaterThanOrEqual(count);
});

Then('the node titled {string} should not be selected', async ({ graphPage }, title: string) => {
  await expect(graphPage.getNodeByTitle(title).first()).not.toHaveClass(/selected/);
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
  await expect(item).toContainText(`${count}`);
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

Then('the selected nodes should have moved together', async ({ page }) => {
  expect(groupDragBaselines.length, 'no pre-drag baselines captured').toBeGreaterThanOrEqual(2);
  await expect
    .poll(async () => {
      const deltas: { dx: number; dy: number }[] = [];
      for (const b of groupDragBaselines) {
        const pos = await getYjsEntityPosition(page, b.id);
        if (!pos) return false;
        deltas.push({ dx: pos.x - b.x, dy: pos.y - b.y });
      }
      // Every selected node moved a non-trivial amount AND by the same delta
      // (i.e. the group translated as one), proving the node-handle group drag
      // both moved the whole selection and persisted it to Y.js. Zoom-agnostic.
      const movedEnough = deltas.every((d) => Math.hypot(d.dx, d.dy) > 20);
      const sameDelta = deltas.every(
        (d) => Math.abs(d.dx - deltas[0].dx) < 5 && Math.abs(d.dy - deltas[0].dy) < 5,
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
  const node = session.graphPage.getNodeByTitle(title).first();
  await node.waitFor({ state: 'visible' });
  await node.click({ modifiers: ['Shift'] });
});

When(
  '{string} batch-drags the selection via node {string} by {int}, {int} pixels',
  async ({ userSessions }, userName: string, title: string, deltaX: number, deltaY: number) => {
    const session = userSessions.get(userName);
    if (!session) throw new Error(`User ${userName} not found`);

    // Record the pre-move position of every selected node so a collaborator can
    // assert they all moved. Positions are identical across clients pre-move.
    const selectedIds = await session.page.$$eval('.react-flow__node.selected', (els) =>
      els.map((el) => el.getAttribute('data-id')).filter((id): id is string => Boolean(id)),
    );
    for (const id of selectedIds) {
      const entity = await getYjsEntity(session.page, id);
      const label = typeof entity?.label === 'string' ? entity.label : null;
      const pos = getEntityPosition(entity);
      if (label && pos) collabSelectionBaselines.set(label, pos);
    }

    await waitForYjsEntityByLabel(session.page, title, 5_000);
    await session.graphPage.dragNodeByTitle(title, deltaX, deltaY);
    await session.page.waitForTimeout(300);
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

Then('{string} should see node {string} has moved', async ({ userSessions }, userName: string, title: string) => {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  const baseline = collabSelectionBaselines.get(title);
  if (!baseline) throw new Error(`No pre-move baseline recorded for node "${title}"`);
  await waitForYjsConnection(session.page, 15_000);
  await expectPositionChangedByTitle(session.page, title, baseline, 5, 15_000);
});
