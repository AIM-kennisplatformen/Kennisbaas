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
  // IDs of the two interactable (on-screen) nodes chosen for the active
  // scenario, so the When (drag) and Then (assert edge) steps operate on the
  // same pair even when the auto-layout positions arbitrary nodes off-screen.
  firstNodeId: string | null;
  secondNodeId: string | null;
};

const state: HandleTestState = {
  initialEdgeCount: 0,
  firstNodePosition: null,
  isDragging: false,
  firstNodeId: null,
  secondNodeId: null,
};

function resetState() {
  state.initialEdgeCount = 0;
  state.firstNodePosition = null;
  state.isDragging = false;
  state.firstNodeId = null;
  state.secondNodeId = null;
}

// Max allowed positional drift for a node that must "not move" during a handle
// drag. 1px absorbs sub-pixel/float rounding only; anything larger would be a
// real (buggy) node move during edge creation.
const NODRAG_JITTER_PX = 1;

// A handle is considered circular if its border-radius is at least this share
// of its width (50% renders a perfect circle; allow a small margin).
const CIRCLE_MIN_BORDER_RADIUS_RATIO = 0.4;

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
  // The auto-layout positions nodes asynchronously after Y.js sync. Wait until
  // the first nodes occupy distinct positions so position-based handle drags
  // land on the intended node rather than whichever stacked node is on top.
  await graphPage.waitForNodesLaidOut(2);
});

Given('I note the edge count', async ({ graphPage }) => {
  state.initialEdgeCount = await graphPage.getYjsEdgeCount();
  logInfo(`[Handles] Initial edge count: ${state.initialEdgeCount}`);
});

Given('two clients are connected to the same shared knowledgebase', async ({ createUserSession }) => {
  resetState();
  const sessionA = await createUserSession('Alice', 'shared-handles');
  await waitForYjsConnection(sessionA.page, 15000);
  await waitForYjsEntities(sessionA.page, 1, 15000);

  const sessionB = await createUserSession('Bob', 'shared-handles');
  await waitForYjsConnection(sessionB.page, 15000);
  await waitForYjsEntities(sessionB.page, 1, 15000);

  logInfo('[Handles] Both clients connected to the same knowledgebase');
});

Given('client A sees at least two nodes on the canvas', async ({ userSessions }) => {
  const session = userSessions.get('Alice');
  if (!session) throw new Error('Alice session not found');
  const nodeCount = await session.graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(2);
  // Ensure the auto-layout has separated nodes before the handle drag.
  await session.graphPage.waitForNodesLaidOut(2);
});

// ─────────────────────────────────────────────────
// When steps (actions)
// ─────────────────────────────────────────────────

When('I hover over the first node', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  await graphPage.hoverNode(firstNode);
});

When('I move the mouse away from all nodes', async ({ graphPage }) => {
  await graphPage.moveMouseToEmptyArea();
});

When('I start dragging from a source handle on the first node', async ({ graphPage }) => {
  // Deterministically isolate two nodes in clear space; drag from the first.
  const { firstId } = await graphPage.spreadTwoNodesForDrag();
  state.firstNodeId = firstId;
  const firstNode = graphPage.getNodeById(firstId);

  // Record the node position before dragging
  state.firstNodePosition = await graphPage.getNodePosition(firstNode);

  await graphPage.startDragFromHandle(firstNode, 'right');
  state.isDragging = true;
});

When(
  'I drag from a source handle on the first node to a target handle on the second node',
  async ({ graphPage }) => {
    // Isolate two nodes in clear, separated space so both handles are reachable
    // and the drop is unambiguous; remember their IDs for the edge assertion.
    const { firstId, secondId } = await graphPage.spreadTwoNodesForDrag();
    state.firstNodeId = firstId;
    state.secondNodeId = secondId;
    await graphPage.dragHandleToHandle(
      graphPage.getNodeById(firstId),
      'right',
      graphPage.getNodeById(secondId),
      'target-left',
    );
  }
);

When(
  'I drag from a source handle on the first node to an empty canvas area',
  async ({ graphPage }) => {
    const { firstId } = await graphPage.spreadTwoNodesForDrag();
    await graphPage.dragHandleToEmpty(graphPage.getNodeById(firstId), 'right');
  }
);

When(
  'I drag from a source handle on the first node to a target handle on the same node',
  async ({ graphPage }) => {
    const { firstId } = await graphPage.spreadTwoNodesForDrag();
    state.initialEdgeCount = await graphPage.getYjsEdgeCount();
    await graphPage.dragHandleToSameNode(graphPage.getNodeById(firstId), 'right', 'target-left');
  }
);

When(
  'client A drags from a source handle to a target handle on a different node',
  async ({ userSessions }) => {
    const session = userSessions.get('Alice');
    if (!session) throw new Error('Alice session not found');

    const gp = session.graphPage;
    state.initialEdgeCount = await gp.getYjsEdgeCount();

    const { firstId, secondId } = await gp.spreadTwoNodesForDrag();
    state.firstNodeId = firstId;
    state.secondNodeId = secondId;
    await gp.dragHandleToHandle(
      gp.getNodeById(firstId),
      'right',
      gp.getNodeById(secondId),
      'target-left',
    );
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
      borderRadiusPx: parseFloat(style.borderRadius),
      width: parseFloat(style.width),
      height: parseFloat(style.height),
    };
  });

  expect(srcStyle.width).toBeGreaterThan(0);
  expect(srcStyle.height).toBeGreaterThan(0);
  // Width and height should be equal (circle)
  expect(srcStyle.width).toBeCloseTo(srcStyle.height, 0);
  // And it must actually be rounded into a circle, not a square. A computed
  // border-radius of "50%" resolves to ~half the width in pixels.
  expect(srcStyle.borderRadiusPx).toBeGreaterThanOrEqual(
    srcStyle.width * CIRCLE_MIN_BORDER_RADIUS_RATIO,
  );

  // Check a target handle for a real (opaque) background colour
  const tgtBg = await graphPage.getTargetHandle(firstNode, 'target-right').evaluate((el) => {
    return window.getComputedStyle(el).backgroundColor;
  });

  // Target handles should have a visible background colour, i.e. not the
  // 'transparent' keyword and not any fully-transparent rgba/rgb value.
  expect(tgtBg).not.toBe('transparent');
  const alphaMatch = tgtBg.match(/rgba?\([^)]*?,\s*([\d.]+)\s*\)/);
  if (alphaMatch) {
    expect(parseFloat(alphaMatch[1])).toBeGreaterThan(0);
  }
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
  // Pure assertion: do NOT release the drag here. The drag is released by the
  // subsequent "first node should not have moved" step (which itself records
  // the final position first), keeping side effects out of the assertion.
  const visible = await graphPage.isConnectionPreviewVisible();
  expect(visible).toBe(true);
});

Then('the first node should not have moved from its original position', async ({ graphPage }) => {
  if (!state.firstNodePosition) {
    throw new Error('No initial position recorded — did "I start dragging" step run?');
  }

  // Re-read the SAME node that was dragged (recorded by "I start dragging"),
  // not an arbitrary DOM-first node — they can differ after auto-layout.
  const firstNode = state.firstNodeId
    ? graphPage.getNodeById(state.firstNodeId)
    : graphPage.getFirstNode();
  const currentPosition = await graphPage.getNodePosition(firstNode);

  // Allow only sub-pixel float jitter; a larger delta means the node really moved.
  expect(Math.abs(currentPosition.x - state.firstNodePosition.x)).toBeLessThanOrEqual(NODRAG_JITTER_PX);
  expect(Math.abs(currentPosition.y - state.firstNodePosition.y)).toBeLessThanOrEqual(NODRAG_JITTER_PX);

  // Clean up: release the drag if still active
  if (state.isDragging) {
    await graphPage.releaseDrag();
    state.isDragging = false;
  }
});

Then(
  'a new edge should exist between the first and second node',
  async ({ graphPage }) => {
    // Prefer the on-screen node pair selected during the drag step; fall back
    // to DOM order if no pair was recorded.
    const firstId = state.firstNodeId ?? (await graphPage.getFirstTwoNodeIds()).firstId;
    const secondId = state.secondNodeId ?? (await graphPage.getFirstTwoNodeIds()).secondId;

    // Intentionally direction-agnostic: this step only asserts that *an* edge
    // connects the two nodes. Edge direction (source/target orientation and
    // flipping) is a separate model concern covered by the edge-direction
    // features, so either orientation satisfies "an edge between the nodes".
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
  'the empty-canvas drop position should be recorded',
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
  const firstNodeId = state.firstNodeId;
  const secondNodeId = state.secondNodeId;
  if (!firstNodeId || !secondNodeId) {
    throw new Error('No source/target node pair was recorded for the collaborative handle drag');
  }

  // Wait for the specific edge created by Alice to appear in Bob's Y.js doc.
  await expect.poll(
    async () => session.page.evaluate(
      ({ firstId, secondId }) => {
        // @ts-expect-error - window.ydoc is exposed by the app
        if (!window.ydoc) return false;
        // @ts-expect-error - accessing Y.js API
        const edgesMap = window.ydoc.getMap('edges');
        for (const [, edge] of edgesMap) {
          const edgeData = typeof edge?.toJSON === 'function' ? edge.toJSON() : edge;
          if (
            (String(edgeData.source_concept_uuid) === firstId && String(edgeData.target_concept_uuid) === secondId) ||
            (String(edgeData.source_concept_uuid) === secondId && String(edgeData.target_concept_uuid) === firstId)
          ) {
            return true;
          }
        }
        return false;
      },
      { firstId: firstNodeId, secondId: secondNodeId },
    ),
    { timeout: 15000, intervals: [250, 500, 1000, 2000] },
  ).toBe(true);

  // Also verify that same edge is rendered on Bob's canvas, not just present in
  // Y.js. This app's React Flow edge elements expose the source/target pair via
  // their accessible label ("Edge from <source> to <target>"), not via
  // data-source/data-target attributes.
  await expect.poll(
    async () => session.page.evaluate(
      ({ firstId, secondId }) => {
        const labels = Array.from(document.querySelectorAll('[aria-label]'))
          .map((el) => el.getAttribute('aria-label'));
        return labels.filter(
          (label) => label === `Edge from ${firstId} to ${secondId}`
            || label === `Edge from ${secondId} to ${firstId}`,
        ).length;
      },
      { firstId: firstNodeId, secondId: secondNodeId },
    ),
    { timeout: 15000, intervals: [250, 500, 1000, 2000] },
  ).toBeGreaterThan(0);

  logInfo(`[Handles] Bob sees the collaborative edge ${firstNodeId}<->${secondNodeId}`);
});
