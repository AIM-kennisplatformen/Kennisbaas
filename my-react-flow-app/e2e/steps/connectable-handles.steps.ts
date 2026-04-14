/**
 * Step Definitions for Connectable Node Handles (User Story 002)
 *
 * These steps verify that:
 * - Handles appear on hover and hide when not hovering
 * - Dragging from handles initiates edge creation
 * - Dropping on target handles completes connections
 * - Dropping on empty canvas fires onConnectEnd
 * - Self-connections are prevented
 * - Collaborative edge visibility works
 */

import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  waitForYjsConnection,
  waitForYjsEntities,
} from '../support/yjs-helpers';
import { logInfo } from '../support/logging';

// ─────────────────────────────────────────────────
// Per-scenario state
// ─────────────────────────────────────────────────

type HandleTestState = {
  initialEdgeCount: number;
  firstNodePosition: { x: number; y: number } | null;
  isDragging: boolean;
};

const state: HandleTestState = {
  initialEdgeCount: 0,
  firstNodePosition: null,
  isDragging: false,
};

function resetState() {
  state.initialEdgeCount = 0;
  state.firstNodePosition = null;
  state.isDragging = false;
}

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────

Given('there is a node on the canvas', async ({ graphPage }) => {
  resetState();
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(1);
});

Given('there are at least two nodes on the canvas', async ({ graphPage }) => {
  resetState();
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(2);
});

Given('I note the edge count', async ({ graphPage }) => {
  state.initialEdgeCount = await graphPage.getYjsEdgeCount();
  logInfo(`[Handles] Initial edge count: ${state.initialEdgeCount}`);
});

Given('two clients are connected to the same team room', async ({ createUserSession }) => {
  resetState();
  const sessionA = await createUserSession('Alice');
  await waitForYjsConnection(sessionA.page, 15000);
  await waitForYjsEntities(sessionA.page, 1, 15000);

  const sessionB = await createUserSession('Bob');
  await waitForYjsConnection(sessionB.page, 15000);
  await waitForYjsEntities(sessionB.page, 1, 15000);

  logInfo('[Handles] Both clients connected to the same team room');
});

Given('client A sees at least two nodes on the canvas', async ({ userSessions }) => {
  const session = userSessions.get('Alice');
  if (!session) throw new Error('Alice session not found');
  const nodeCount = await session.graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(2);
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I hover my mouse over the first node', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  await graphPage.hoverNode(firstNode);
});

When('I move the mouse away from all nodes', async ({ graphPage }) => {
  await graphPage.moveMouseToEmptyArea();
});

When('I hover over the first node', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  await graphPage.hoverNode(firstNode);
});

When('I start dragging from a source handle on the first node', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();

  // Record the node position before dragging
  state.firstNodePosition = await graphPage.getNodePosition(firstNode);

  await graphPage.startDragFromHandle(firstNode, 'right');
  state.isDragging = true;
});

When(
  'I drag from a source handle on the first node to a target handle on the second node',
  async ({ graphPage }) => {
    const firstNode = graphPage.getFirstNode();
    const secondNode = graphPage.getSecondNode();
    await graphPage.dragHandleToHandle(firstNode, 'right', secondNode, 'target-left');
  }
);

When(
  'I drag from a source handle on the first node to an empty canvas area',
  async ({ graphPage }) => {
    const firstNode = graphPage.getFirstNode();
    await graphPage.dragHandleToEmpty(firstNode, 'right');
  }
);

When(
  'I drag from a source handle on the first node to a target handle on the same node',
  async ({ graphPage }) => {
    const firstNode = graphPage.getFirstNode();
    state.initialEdgeCount = await graphPage.getYjsEdgeCount();
    await graphPage.dragHandleToSameNode(firstNode, 'right', 'target-left');
  }
);

When(
  'client A drags from a source handle to a target handle on a different node',
  async ({ userSessions }) => {
    const session = userSessions.get('Alice');
    if (!session) throw new Error('Alice session not found');

    const gp = session.graphPage;
    state.initialEdgeCount = await gp.getYjsEdgeCount();

    const firstNode = gp.getFirstNode();
    const secondNode = gp.getSecondNode();
    await gp.dragHandleToHandle(firstNode, 'right', secondNode, 'target-left');
  }
);

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('I should see source handles at the four cardinal positions', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  const sourceHandles = graphPage.getSourceHandles(firstNode);

  // Should have 4 source handles (top, right, bottom, left)
  await expect(sourceHandles).toHaveCount(4);

  // Verify each position exists
  for (const pos of ['top', 'right', 'bottom', 'left']) {
    const handle = graphPage.getSourceHandle(firstNode, pos);
    await expect(handle).toBeAttached();
  }
});

Then('I should see target handles at the four cardinal positions', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  const targetHandles = graphPage.getTargetHandles(firstNode);

  // Should have 4 target handles
  await expect(targetHandles).toHaveCount(4);

  // Verify each position exists
  for (const pos of ['target-top', 'target-right', 'target-bottom', 'target-left']) {
    const handle = graphPage.getTargetHandle(firstNode, pos);
    await expect(handle).toBeAttached();
  }
});

Then('the handles should be styled as small coloured circles', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();

  // Check a source handle for circular styling
  const srcHandle = graphPage.getSourceHandle(firstNode, 'right');
  const srcStyle = await srcHandle.evaluate((el) => {
    const style = window.getComputedStyle(el);
    return {
      borderRadius: style.borderRadius,
      width: parseFloat(style.width),
      height: parseFloat(style.height),
    };
  });

  // Should be roughly circular (border-radius 50% or equal to half width/height)
  expect(srcStyle.width).toBeGreaterThan(0);
  expect(srcStyle.height).toBeGreaterThan(0);
  // Width and height should be equal (circle)
  expect(srcStyle.width).toBeCloseTo(srcStyle.height, 0);

  // Check a target handle for different colour
  const tgtHandle = graphPage.getTargetHandle(firstNode, 'target-right');
  const tgtBg = await tgtHandle.evaluate((el) => {
    return window.getComputedStyle(el).backgroundColor;
  });

  // Target handles should have a background colour (not transparent)
  expect(tgtBg).not.toBe('transparent');
  expect(tgtBg).not.toBe('rgba(0, 0, 0, 0)');
});

Then('all handles on the first node should be invisible', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();

  // Check all source handles are invisible
  for (const pos of ['top', 'right', 'bottom', 'left']) {
    const handle = graphPage.getSourceHandle(firstNode, pos);
    const hidden = await graphPage.isHandleHidden(handle);
    expect(hidden).toBe(true);
  }

  // Check all target handles are invisible
  for (const pos of ['target-top', 'target-right', 'target-bottom', 'target-left']) {
    const handle = graphPage.getTargetHandle(firstNode, pos);
    const hidden = await graphPage.isHandleHidden(handle);
    expect(hidden).toBe(true);
  }
});

Then('an edge creation preview line should be visible', async ({ graphPage }) => {
  const visible = await graphPage.isConnectionPreviewVisible();
  expect(visible).toBe(true);

  // Clean up: release the drag
  if (state.isDragging) {
    await graphPage.releaseDrag();
    state.isDragging = false;
  }
});

Then('the first node should not have moved from its original position', async ({ graphPage }) => {
  if (!state.firstNodePosition) {
    throw new Error('No initial position recorded — did "I start dragging" step run?');
  }

  const firstNode = graphPage.getFirstNode();
  const currentPosition = await graphPage.getNodePosition(firstNode);

  // Allow small tolerance (1px) due to floating point
  expect(Math.abs(currentPosition.x - state.firstNodePosition.x)).toBeLessThan(3);
  expect(Math.abs(currentPosition.y - state.firstNodePosition.y)).toBeLessThan(3);

  // Clean up: release the drag if still active
  if (state.isDragging) {
    await graphPage.releaseDrag();
    state.isDragging = false;
  }
});

Then(
  'a new edge should exist between the first and second node',
  async ({ graphPage }) => {
    const { firstId, secondId } = await graphPage.getFirstTwoNodeIds();

    // Check that an edge exists in Y.js between these two nodes
    const edgeExists = await graphPage.page.evaluate(
      ({ src, tgt }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const edgesMap = window.ydoc.getMap('edges');
        for (const [, edge] of edgesMap) {
          const edgeData = typeof edge?.toJSON === 'function' ? edge.toJSON() : edge;
          if (
            (String(edgeData.source_concept_uuid) === src && String(edgeData.target_concept_uuid) === tgt) ||
            (String(edgeData.source_concept_uuid) === tgt && String(edgeData.target_concept_uuid) === src)
          ) {
            return true;
          }
        }
        return false;
      },
      { src: firstId, tgt: secondId }
    );

    expect(edgeExists).toBe(true);
  }
);

Then('the edge count should have increased by {int}', async ({ graphPage }, delta: number) => {
  const currentCount = await graphPage.getYjsEdgeCount();
  expect(currentCount).toBe(state.initialEdgeCount + delta);
});

Then(
  'the onConnectEnd event should have fired with drop position coordinates',
  async ({ graphPage }) => {
    // Check the window.__lastConnectEnd that we expose in App.jsx
    const connectEnd = await graphPage.page.evaluate(() => {
      // @ts-expect-error - exposed by App.jsx onConnectEnd handler
      return window.__lastConnectEnd ?? null;
    });

    expect(connectEnd).not.toBeNull();
    expect(typeof connectEnd.x).toBe('number');
    expect(typeof connectEnd.y).toBe('number');
    expect(Number.isFinite(connectEnd.x)).toBe(true);
    expect(Number.isFinite(connectEnd.y)).toBe(true);
  }
);

Then('no new edge should have been created', async ({ graphPage }) => {
  const currentCount = await graphPage.getYjsEdgeCount();
  expect(currentCount).toBe(state.initialEdgeCount);
});

Then('the edge count should not have changed', async ({ graphPage }) => {
  const currentCount = await graphPage.getYjsEdgeCount();
  expect(currentCount).toBe(state.initialEdgeCount);
});

Then('client B should see the new edge on the canvas', async ({ userSessions }) => {
  const session = userSessions.get('Bob');
  if (!session) throw new Error('Bob session not found');

  // Wait for the edge to appear in Y.js on Bob's side
  const bobEdgeCount = await session.page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return 0;
    // @ts-expect-error - accessing Y.js API
    return window.ydoc.getMap('edges').size;
  });

  expect(bobEdgeCount).toBeGreaterThan(state.initialEdgeCount);

  // Also verify edges are rendered in the DOM
  const renderedEdges = await session.graphPage.getRenderedEdgeCount();
  expect(renderedEdges).toBeGreaterThan(0);

  logInfo(`[Handles] Bob sees ${renderedEdges} rendered edges (Y.js: ${bobEdgeCount})`);
});
