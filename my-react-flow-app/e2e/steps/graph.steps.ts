import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { getYjsEntityPosition, expectPositionChanged } from '../support/yjs-helpers';

/**
 * Graph-specific Step Definitions
 *
 * These steps handle interactions with the React Flow graph:
 * - Viewing the canvas and nodes
 * - Clicking on nodes
 * - Dragging nodes
 * - Verifying Y.js position synchronization
 */

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────

Given('there is a node titled {string}', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByTitle(title);
  await expect(node).toBeVisible();
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I click on the node titled {string}', async ({ graphPage }, title: string) => {
  await graphPage.clickNodeByTitle(title);
});

When(
  'I drag the node titled {string} by {int}, {int} pixels',
  async ({ graphPage }, title: string, deltaX: number, deltaY: number) => {
    await graphPage.dragNodeByTitle(title, deltaX, deltaY);
  }
);

When(
  'I drag the node with ID {string} by {int}, {int} pixels',
  async ({ graphPage }, id: string, deltaX: number, deltaY: number) => {
    await graphPage.dragNodeById(id, deltaX, deltaY);
  }
);

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('I should see the graph canvas', async ({ graphPage }) => {
  await expect(graphPage.graphCanvas).toBeVisible();
});

Then('I should see at least {int} nodes', async ({ graphPage }, count: number) => {
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(count);
});

Then('I should see exactly {int} nodes', async ({ graphPage }, count: number) => {
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBe(count);
});

Then('I should see a node titled {string}', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByTitle(title);
  await expect(node).toBeVisible();
});

Then('the node titled {string} should be selected', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByTitle(title);
  // React Flow adds 'selected' class to selected nodes
  await expect(node).toHaveClass(/selected/);
});

Then('the detail panel should be visible', async ({ graphPage }) => {
  await graphPage.waitForDetailPanel();
  await expect(graphPage.detailPanel).toBeVisible();
});

Then('the detail panel should not be visible', async ({ graphPage }) => {
  await expect(graphPage.detailPanel).not.toBeVisible();
});

Then('Y.js entity {string} should have position updated', async ({ graphPage, page }, entityId: string) => {
  // Wait a bit for the drag event to propagate to Y.js
  await page.waitForTimeout(500);

  // The position should now exist in Y.js after the drag operation
  // Note: React Flow's onNodeDragStop handler calls updateEntityPosition
  const position = await graphPage.getYjsEntityPosition(entityId);

  // If position is null, the drag may not have completed properly
  // or the Y.js sync hasn't happened yet
  if (position === null) {
    // Check if entity exists at all
    const entity = await graphPage.getYjsEntity(entityId);
    console.log(`Entity ${entityId} data:`, JSON.stringify(entity));
  }

  expect(position).not.toBeNull();
  expect(position).toHaveProperty('x');
  expect(position).toHaveProperty('y');
});

Then(
  'Y.js entity {string} should have position around {int}, {int}',
  async ({ page }, entityId: string, expectedX: number, expectedY: number) => {
    const position = await getYjsEntityPosition(page, entityId);
    expect(position).not.toBeNull();

    // Allow some tolerance for floating point differences
    const tolerance = 50;
    expect(position!.x).toBeGreaterThan(expectedX - tolerance);
    expect(position!.x).toBeLessThan(expectedX + tolerance);
    expect(position!.y).toBeGreaterThan(expectedY - tolerance);
    expect(position!.y).toBeLessThan(expectedY + tolerance);
  }
);

Then('the node titled {string} should be visible', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByTitle(title);
  await expect(node).toBeVisible();
});
