import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { GraphStepState } from '../fixtures/test';
import {
  expectPositionChanged,
  getEntityPosition,
  getYjsEntityByLabel,
  getYjsEntityPosition,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';
import { getViewport } from '../support/graph-helpers';

/**
 * Graph-specific Step Definitions
 *
 * These steps handle interactions with the graph canvas:
 * - Viewing the canvas and nodes
 * - Clicking on nodes
 * - Dragging nodes
 * - Verifying Y.js position synchronization
 */

function getGraphStepState(graphPage: unknown): GraphStepState {
  return (graphPage as { graphStepState: GraphStepState }).graphStepState;
}

// Position-delta tolerance: drag/sync introduces some slop, but the tolerance
// must never be so large that it swallows the expected movement itself. Use a
// small fixed floor and otherwise cap at a fraction of the expected magnitude.
function positionDeltaTolerance(expectedDeltaX: number, expectedDeltaY: number): number {
  const expectedMagnitude = Math.max(Math.abs(expectedDeltaX), Math.abs(expectedDeltaY));
  const MIN_TOLERANCE_PX = 20;
  const MAX_TOLERANCE_PX = 120;
  // Half the expected movement, clamped — so a "moved 50px" check can't pass on
  // a node that didn't move (delta 50 vs 0 would exceed a 25px tolerance).
  const scaled = expectedMagnitude > 0 ? expectedMagnitude * 0.5 : MIN_TOLERANCE_PX;
  return Math.min(MAX_TOLERANCE_PX, Math.max(MIN_TOLERANCE_PX, scaled));
}

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────

Given('there is a node titled {string}', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByLabel(title);
  await expect(node).toBeVisible();
});

Given('I note the position of node titled {string}', async ({ graphPage, page }, title: string) => {
  await waitForYjsEntityByLabel(page, title, 5000);

  const entity = await getYjsEntityByLabel(page, title);
  const position = getEntityPosition(entity);
  if (!entity?.concept_uuid || !position) {
    throw new Error(`Entity with label "${title}" not found or has no position`);
  }

  getGraphStepState(graphPage).startPositionsByLabel.set(title, position);
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I click on the node titled {string}', async ({ graphPage }, title: string) => {
  const uuid = await graphPage.resolveNodeUuidByTitle(title);
  getGraphStepState(graphPage).lastActedEntityId = uuid;
  await graphPage.clickNodeByLabel(title);
});

When(
  'I drag the node titled {string} by {int}, {int} pixels',
  async ({ graphPage }, title: string, deltaX: number, deltaY: number) => {
    const graphStepState = getGraphStepState(graphPage);

    await waitForYjsEntityByLabel(graphPage.page, title, 5000);

    const entity = await getYjsEntityByLabel(graphPage.page, title);
    const initialPosition = getEntityPosition(entity);
    if (!entity?.concept_uuid || !initialPosition) {
      throw new Error(`Entity with label "${title}" not found or has no position in Y.js`);
    }

    graphStepState.entityIdByLabel.set(title, entity.concept_uuid);
    graphStepState.initialPositionsByLabel.set(title, initialPosition);
    graphStepState.initialPositionsById.set(entity.concept_uuid, initialPosition);
    await graphPage.dragNodeByLabel(title, deltaX, deltaY);
  }
);

When(
  'I drag the node with ID {string} by {int}, {int} pixels',
  async ({ graphPage }, id: string, deltaX: number, deltaY: number) => {
    const graphStepState = getGraphStepState(graphPage);

    await graphPage.page.waitForFunction(
      (entityId) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(String(entityId));
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        return typeof entityData?.position_x === 'number'
          && typeof entityData?.position_y === 'number';
      },
      id,
      { timeout: 5000 }
    );
    const initialPosition = await graphPage.getYjsEntityPosition(id);
    if (!initialPosition) {
      throw new Error(`Entity ${id} has no position in Y.js`);
    }
    graphStepState.initialPositionsById.set(id, { x: initialPosition.x, y: initialPosition.y });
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
  const intersectingCount = await graphPage.getNodes().evaluateAll((nodes) => nodes.filter((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0
      && rect.right > 0 && rect.bottom > 0
      && rect.left < window.innerWidth && rect.top < window.innerHeight;
  }).length);
  expect(intersectingCount).toBeGreaterThanOrEqual(count);
});

Then('I should see exactly {int} nodes', async ({ graphPage }, count: number) => {
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBe(count);
});

Then('I should see a node titled {string}', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByLabel(title);
  await expect(node).toBeVisible();
});

Then('the node titled {string} should be selected', async ({ graphPage }, title: string) => {
  const node = graphPage.getNodeByLabel(title);
  // GraphCanvas marks selected node hosts with data-selected="true".
  await expect(node).toHaveAttribute('data-selected', 'true');
});

Then('the detail panel should be visible', async ({ graphPage }) => {
  await graphPage.waitForDetailPanel();
  await expect(graphPage.detailPanel).toBeVisible();
});

Then('the detail panel should show {string}', async ({ graphPage }, expectedTitle: string) => {
  await graphPage.waitForDetailPanel();
  const expectedUuid = getGraphStepState(graphPage).lastActedEntityId
    ?? await graphPage.resolveNodeUuidByTitle(expectedTitle);
  await expect(graphPage.detailPanel).toHaveAttribute('data-node-id', expectedUuid);
  await expect(graphPage.detailPanel.locator('h1').first()).toHaveText(expectedTitle);
});

Then('the detail panel should not be visible', async ({ graphPage }) => {
  await expect(graphPage.detailPanel).not.toBeVisible();
});

Then('Y.js entity {string} should have position updated', async ({ graphPage, page }, entityId: string) => {
  const graphStepState = getGraphStepState(graphPage);
  const initialPosition = graphStepState.initialPositionsById.get(entityId);
  expect(initialPosition).toBeDefined();

  await expectPositionChanged(page, entityId, initialPosition, 1, 15000);

  const resolvedPosition = await graphPage.getYjsEntityPosition(entityId);
  expect(resolvedPosition).not.toBeNull();
  expect(resolvedPosition).toHaveProperty('x');
  expect(resolvedPosition).toHaveProperty('y');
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
  const node = graphPage.getNodeByLabel(title);
  await expect(node).toBeVisible();
});

Then('Y.js node titled {string} should have position updated', async ({ graphPage, page }, title: string) => {
  const graphStepState = getGraphStepState(graphPage);
  const initialPosition = graphStepState.initialPositionsByLabel.get(title);
  expect(initialPosition).toBeDefined();

  const entityId = graphStepState.entityIdByLabel.get(title);
  if (!entityId) {
    throw new Error(`Entity UUID for label "${title}" not cached`);
  }

  await expectPositionChanged(page, entityId, initialPosition, 1, 15000);

  const currentPosition = await graphPage.getYjsEntityPosition(entityId);
  expect(currentPosition).not.toBeNull();
  expect(currentPosition).toHaveProperty('x');
  expect(currentPosition).toHaveProperty('y');
});

Then(
  'Y.js node titled {string} should have moved by approximately {int}, {int} pixels',
  async ({ graphPage, page }, title: string, expectedDeltaX: number, expectedDeltaY: number) => {
    const graphStepState = getGraphStepState(graphPage);
    // The per-drag delta is measured from the last asserted position (defaulting
    // to the true origin). The origin (`startPositionsByLabel`) is left intact
    // for the cumulative "...from start" variant.
    const baseline =
      graphStepState.lastAssertedPositionsByLabel.get(title) ??
      graphStepState.startPositionsByLabel.get(title);
    if (!baseline) {
      throw new Error(`No start position recorded for "${title}". Use "I note the position" first.`);
    }

    const entity = await getYjsEntityByLabel(page, title);
    const currentPos = getEntityPosition(entity);
    if (!currentPos) {
      throw new Error(`Entity with label "${title}" not found or has no position`);
    }

    const actualDeltaX = currentPos.x - baseline.x;
    const actualDeltaY = currentPos.y - baseline.y;
    const { zoom } = await getViewport(page);
    const expectedFlowDeltaX = expectedDeltaX / zoom;
    const expectedFlowDeltaY = expectedDeltaY / zoom;
    const tolerance = positionDeltaTolerance(expectedFlowDeltaX, expectedFlowDeltaY);

    expect(Math.abs(actualDeltaX - expectedFlowDeltaX)).toBeLessThan(tolerance);
    expect(Math.abs(actualDeltaY - expectedFlowDeltaY)).toBeLessThan(tolerance);

    // Advance only the per-drag baseline so the next incremental delta is
    // measured from here; do NOT touch the origin baseline.
    graphStepState.lastAssertedPositionsByLabel.set(title, currentPos);
  }
);

Then(
  'Y.js node titled {string} should have moved by approximately {int}, {int} pixels from start',
  async ({ graphPage, page }, title: string, expectedDeltaX: number, expectedDeltaY: number) => {
    const graphStepState = getGraphStepState(graphPage);
    const startPos = graphStepState.startPositionsByLabel.get(title);
    if (!startPos) {
      throw new Error(`No start position recorded for "${title}". Use "I note the position" first.`);
    }

    const entity = await getYjsEntityByLabel(page, title);
    const currentPos = getEntityPosition(entity);
    if (!currentPos) {
      throw new Error(`Entity with label "${title}" not found or has no position`);
    }

    const actualDeltaX = currentPos.x - startPos.x;
    const actualDeltaY = currentPos.y - startPos.y;
    const { zoom } = await getViewport(page);
    const expectedFlowDeltaX = expectedDeltaX / zoom;
    const expectedFlowDeltaY = expectedDeltaY / zoom;
    const tolerance = positionDeltaTolerance(expectedFlowDeltaX, expectedFlowDeltaY);

    expect(Math.abs(actualDeltaX - expectedFlowDeltaX)).toBeLessThan(tolerance);
    expect(Math.abs(actualDeltaY - expectedFlowDeltaY)).toBeLessThan(tolerance);
  }
);
