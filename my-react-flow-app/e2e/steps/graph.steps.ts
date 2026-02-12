import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { getYjsEntityPosition, getYjsEntityByTitle, expectPositionChanged } from '../support/yjs-helpers';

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

Given('I note the position of node titled {string}', async ({ graphPage, page }, title: string) => {
  await graphPage.page.waitForFunction(
    (nodeTitle) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) return false;
      // @ts-expect-error - accessing Y.js API
      const entitiesMap = window.ydoc.getMap('entities');
      for (const [, entity] of entitiesMap.entries()) {
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        if (entityData?.title === nodeTitle) {
          const pos = entityData?.position;
          return pos && typeof pos.x === 'number' && typeof pos.y === 'number';
        }
      }
      return false;
    },
    title,
    { timeout: 5000 }
  );

  const entity = await getYjsEntityByTitle(page, title);
  if (!entity?.position) {
    throw new Error(`Entity with title "${title}" not found or has no position`);
  }

  const graphStepState = (graphPage as unknown as { graphStepState: { startPositionsByTitle: Map<string, { x: number; y: number }> } })
    .graphStepState;
  graphStepState.startPositionsByTitle.set(title, { x: entity.position.x, y: entity.position.y });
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
    const graphStepState = (graphPage as unknown as {
      graphStepState: {
        initialPositionsByTitle: Map<string, { x: number; y: number }>;
        initialPositionsById: Map<string, { x: number; y: number }>;
        entityIdByTitle: Map<string, string>;
      };
    }).graphStepState;

    await graphPage.page.waitForFunction(
      (nodeTitle) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entitiesMap = window.ydoc.getMap('entities');
        for (const [, entity] of entitiesMap.entries()) {
          const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
          if (entityData?.title === nodeTitle) {
            const pos = entityData?.position;
            return pos && typeof pos.x === 'number' && typeof pos.y === 'number';
          }
        }
        return false;
      },
      title,
      { timeout: 5000 }
    );
    const entity = await getYjsEntityByTitle(graphPage.page, title);
    if (!entity?.id || !entity?.position) {
      throw new Error(`Entity with title "${title}" not found or has no position in Y.js`);
    }
    graphStepState.entityIdByTitle.set(title, String(entity.id));
    graphStepState.initialPositionsByTitle.set(title, { x: entity.position.x, y: entity.position.y });
    graphStepState.initialPositionsById.set(String(entity.id), { x: entity.position.x, y: entity.position.y });
    await graphPage.dragNodeByTitle(title, deltaX, deltaY);
  }
);

When(
  'I drag the node with ID {string} by {int}, {int} pixels',
  async ({ graphPage }, id: string, deltaX: number, deltaY: number) => {
    const graphStepState = (graphPage as unknown as {
      graphStepState: { initialPositionsById: Map<string, { x: number; y: number }> };
    }).graphStepState;

    await graphPage.page.waitForFunction(
      (entityId) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const entity = window.ydoc.getMap('entities').get(String(entityId));
        const entityData = typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
        const pos = entityData?.position;
        return pos && typeof pos.x === 'number' && typeof pos.y === 'number';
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

Then('the detail panel should show {string}', async ({ graphPage }, expectedTitle: string) => {
  await graphPage.waitForDetailPanel();
  const titleLocator = graphPage.detailPanel.locator('h1, h2, [data-testid="entity-title"]').first();
  await expect(titleLocator).toContainText(expectedTitle);
});

Then('the detail panel should not be visible', async ({ graphPage }) => {
  await expect(graphPage.detailPanel).not.toBeVisible();
});

Then('Y.js entity {string} should have position updated', async ({ graphPage, page }, entityId: string) => {
  const graphStepState = (graphPage as unknown as {
    graphStepState: { initialPositionsById: Map<string, { x: number; y: number }> };
  }).graphStepState;
  const initialPosition = graphStepState.initialPositionsById.get(entityId);
  expect(initialPosition).toBeDefined();

  await expectPositionChanged(page, entityId, initialPosition, 1, 5000);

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
  const node = graphPage.getNodeByTitle(title);
  await expect(node).toBeVisible();
});

Then('Y.js node titled {string} should have position updated', async ({ graphPage, page }, title: string) => {
  const graphStepState = (graphPage as unknown as {
    graphStepState: {
      initialPositionsByTitle: Map<string, { x: number; y: number }>;
      entityIdByTitle: Map<string, string>;
    };
  }).graphStepState;
  const initialPosition = graphStepState.initialPositionsByTitle.get(title);
  expect(initialPosition).toBeDefined();

  const entityId = graphStepState.entityIdByTitle.get(title);
  if (!entityId) {
    throw new Error(`Entity ID for title "${title}" not cached`);
  }

  await expectPositionChanged(page, entityId, initialPosition, 1, 5000);

  const currentPosition = await graphPage.getYjsEntityPosition(entityId);
  expect(currentPosition).not.toBeNull();
  expect(currentPosition).toHaveProperty('x');
  expect(currentPosition).toHaveProperty('y');
});

Then(
  'Y.js node titled {string} should have moved by approximately {int}, {int} pixels',
  async ({ graphPage, page }, title: string, expectedDeltaX: number, expectedDeltaY: number) => {
  const graphStepState = (graphPage as unknown as {
    graphStepState: { startPositionsByTitle: Map<string, { x: number; y: number }> };
  }).graphStepState;
  const startPos = graphStepState.startPositionsByTitle.get(title);
  if (!startPos) {
    throw new Error(`No start position recorded for "${title}". Use "I note the position" first.`);
  }

  const entity = await getYjsEntityByTitle(page, title);
  expect(entity?.position).toBeDefined();

  const currentPos = { x: entity!.position!.x, y: entity!.position!.y };
  graphStepState.startPositionsByTitle.set(title, currentPos);

  const actualDeltaX = entity!.position!.x - startPos.x;
  const actualDeltaY = entity!.position!.y - startPos.y;
    const tolerance = 120;

    expect(Math.abs(actualDeltaX - expectedDeltaX)).toBeLessThan(tolerance);
    expect(Math.abs(actualDeltaY - expectedDeltaY)).toBeLessThan(tolerance);
  }
);

Then(
  'Y.js node titled {string} should have moved by approximately {int}, {int} pixels from start',
  async ({ graphPage, page }, title: string, expectedDeltaX: number, expectedDeltaY: number) => {
    const graphStepState = (graphPage as unknown as {
      graphStepState: { startPositionsByTitle: Map<string, { x: number; y: number }> };
    }).graphStepState;
    const startPos = graphStepState.startPositionsByTitle.get(title);
    if (!startPos) {
      throw new Error(`No start position recorded for "${title}". Use "I note the position" first.`);
    }

    const entity = await getYjsEntityByTitle(page, title);
    expect(entity?.position).toBeDefined();

    const actualDeltaX = entity!.position!.x - startPos.x;
    const actualDeltaY = entity!.position!.y - startPos.y;
    const tolerance = 120;

    expect(Math.abs(actualDeltaX - expectedDeltaX)).toBeLessThan(tolerance);
    expect(Math.abs(actualDeltaY - expectedDeltaY)).toBeLessThan(tolerance);
  }
);
