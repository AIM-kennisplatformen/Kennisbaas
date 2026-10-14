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

import { expect, type Locator } from '@playwright/test';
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
  initialEdgeCount: number | null;
  firstNodePosition: { x: number; y: number } | null;
  isDragging: boolean;
  firstNodeId: string | null;
  secondNodeId: string | null;
  emptyDrop: { x: number; y: number; startedAt: number; targetIsPane: boolean } | null;
};

const handleTestStates = new WeakMap<object, HandleTestState>();

function resetState(scenarioKey: object): HandleTestState {
  const state: HandleTestState = {
    initialEdgeCount: null,
    firstNodePosition: null,
    isDragging: false,
    firstNodeId: null,
    secondNodeId: null,
    emptyDrop: null,
  };
  handleTestStates.set(scenarioKey, state);
  return state;
}

function getState(scenarioKey: object): HandleTestState {
  const state = handleTestStates.get(scenarioKey);
  if (!state) {
    throw new Error('Handle scenario state was not initialized by a handle precondition');
  }
  return state;
}

function requireInitialEdgeCount(state: HandleTestState): number {
  if (state.initialEdgeCount === null) {
    throw new Error('No edge-count baseline was recorded for this scenario');
  }
  return state.initialEdgeCount;
}

// Max allowed positional drift for a node that must "not move" during a handle
// drag. 1px absorbs sub-pixel/float rounding only; anything larger would be a
// real (buggy) node move during edge creation.
const NODRAG_JITTER_PX = 1;

// A handle is considered circular if its border-radius is at least this share
// of its width (50% renders a perfect circle; allow a small margin).
const CIRCLE_MIN_BORDER_RADIUS_RATIO = 0.4;
const HANDLE_EDGE_TOLERANCE_PX = 2;

async function expectHandleVisible(handle: Locator): Promise<void> {
  await expect(handle).toBeVisible();
  await expect(handle).toHaveCSS('visibility', 'visible');
  await expect.poll(() => handle.evaluate((el) => {
    let opacity = 1;
    for (let element: Element | null = el; element; element = element.parentElement) {
      opacity *= Number(window.getComputedStyle(element).opacity);
    }
    return opacity;
  })).toBeGreaterThan(0);
}

async function expectHandleOnBoundary(
  node: Locator,
  handle: Locator,
  position: 'top' | 'right' | 'bottom' | 'left',
): Promise<void> {
  const nodeBox = await node.boundingBox();
  const handleBox = await handle.boundingBox();
  if (!nodeBox || !handleBox) throw new Error(`Cannot measure ${position} handle geometry`);

  const handleCenterX = handleBox.x + handleBox.width / 2;
  const handleCenterY = handleBox.y + handleBox.height / 2;
  const nodeCenterX = nodeBox.x + nodeBox.width / 2;
  const nodeCenterY = nodeBox.y + nodeBox.height / 2;
  const expectedX = position === 'left' ? nodeBox.x : position === 'right' ? nodeBox.x + nodeBox.width : nodeCenterX;
  const expectedY = position === 'top' ? nodeBox.y : position === 'bottom' ? nodeBox.y + nodeBox.height : nodeCenterY;

  expect(Math.abs(handleCenterX - expectedX), `${position} handle x center`).toBeLessThanOrEqual(HANDLE_EDGE_TOLERANCE_PX);
  expect(Math.abs(handleCenterY - expectedY), `${position} handle y center`).toBeLessThanOrEqual(HANDLE_EDGE_TOLERANCE_PX);
}
// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────

Given('there is a node on the canvas', async ({ graphPage, scenarioKey }) => {
  resetState(scenarioKey);
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(1);
});

Given('there are at least two nodes on the canvas', async ({ graphPage, scenarioKey }) => {
  resetState(scenarioKey);
  const nodeCount = await graphPage.getNodeCount();
  expect(nodeCount).toBeGreaterThanOrEqual(2);
  await graphPage.waitForNodesLaidOut(2);
});

Given('I note the edge count', async ({ graphPage, scenarioKey }) => {
  const state = getState(scenarioKey);
  state.initialEdgeCount = await graphPage.getYjsEdgeCount();
  logInfo(`[Handles] Initial edge count: ${state.initialEdgeCount}`);
});

Given('two clients are connected to the same shared knowledgebase', async ({ createUserSession, scenarioKey }) => {
  resetState(scenarioKey);
  const sessionA = await createUserSession('Alice', { kbKey: 'shared-handles' });
  await waitForYjsConnection(sessionA.page, 15000);
  await waitForYjsEntities(sessionA.page, 1, 15000);

  const sessionB = await createUserSession('Bob', { kbKey: 'shared-handles' });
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

When('I start dragging from a source handle on the first node', async ({ graphPage, scenarioKey }) => {
  const state = getState(scenarioKey);
  const { firstId } = await graphPage.spreadTwoNodesForDrag();
  state.firstNodeId = firstId;
  const firstNode = graphPage.getNodeById(firstId);
  state.firstNodePosition = await graphPage.getNodePosition(firstNode);
  await graphPage.startDragFromHandle(firstNode, 'right');
  state.isDragging = true;
});

When(
  'I drag from a source handle on the first node to a target handle on the second node',
  async ({ graphPage, scenarioKey }) => {
    const state = getState(scenarioKey);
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
  async ({ graphPage, scenarioKey }) => {
    const state = getState(scenarioKey);
    const { firstId } = await graphPage.spreadTwoNodesForDrag();
    state.initialEdgeCount = await graphPage.getYjsEdgeCount();
    state.emptyDrop = await graphPage.dragHandleToEmpty(graphPage.getNodeById(firstId), 'right');
  }
);

When(
  'I drag from a source handle on the first node to a target handle on the same node',
  async ({ graphPage, scenarioKey }) => {
    const state = getState(scenarioKey);
    const { firstId } = await graphPage.spreadTwoNodesForDrag();
    state.initialEdgeCount = await graphPage.getYjsEdgeCount();
    await graphPage.dragHandleToSameNode(graphPage.getNodeById(firstId), 'right', 'target-left');
  }
);

When(
  'client A drags from a source handle to a target handle on a different node',
  async ({ userSessions, scenarioKey }) => {
    const session = userSessions.get('Alice');
    if (!session) throw new Error('Alice session not found');

    const state = getState(scenarioKey);
    const graphPage = session.graphPage;
    state.initialEdgeCount = await graphPage.getYjsEdgeCount();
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

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('I should see source handles at the four cardinal positions', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  await expect(graphPage.getSourceHandles(firstNode)).toHaveCount(4);
  for (const position of ['top', 'right', 'bottom', 'left'] as const) {
    const handle = graphPage.getSourceHandle(firstNode, position);
    await expectHandleVisible(handle);
    await expectHandleOnBoundary(firstNode, handle, position);
  }
});

Then('I should see target handles at the four cardinal positions', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  await expect(graphPage.getTargetHandles(firstNode)).toHaveCount(4);
  for (const position of ['top', 'right', 'bottom', 'left'] as const) {
    const handle = graphPage.getTargetHandle(firstNode, `target-${position}`);
    await expectHandleVisible(handle);
    await expectHandleOnBoundary(firstNode, handle, position);
  }
});

Then('the handles should be styled as small coloured circles', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();

  // Allow small sizing variation around CustomNode's 0.625rem design size.
  // Hue and hover alpha are not part of the "coloured circles" contract.
  for (const kind of ['source', 'target'] as const) {
    for (const position of ['top', 'right', 'bottom', 'left'] as const) {
      const handle = kind === 'source'
        ? graphPage.getSourceHandle(firstNode, position)
        : graphPage.getTargetHandle(firstNode, `target-${position}`);
      const style = await handle.evaluate((el, edgeTolerance) => {
        const computed = window.getComputedStyle(el);
        const width = parseFloat(computed.width);
        return {
          width,
          height: parseFloat(computed.height),
          maximumSize: parseFloat(window.getComputedStyle(document.documentElement).fontSize) * 0.625 + edgeTolerance,
          borderRadiusPx: computed.borderRadius.endsWith('%')
            ? parseFloat(computed.borderRadius) / 100 * width
            : parseFloat(computed.borderRadius),
          backgroundColor: computed.backgroundColor,
          backgroundAlpha: computed.backgroundColor === 'transparent' ? 0 : Number(
            (computed.backgroundColor.includes('/')
              ? computed.backgroundColor.match(/\/\s*([\d.]+)%?\s*\)$/)
              : computed.backgroundColor.startsWith('rgba(')
                ? computed.backgroundColor.match(/,\s*([\d.]+)\s*\)$/) : null)?.[1] ?? 1,
          ),
        };
      }, HANDLE_EDGE_TOLERANCE_PX);
      expect(style.width).toBeGreaterThan(0);
      expect(style.height).toBeGreaterThan(0);
      expect(style.width, `${kind} ${position} handle width`).toBeLessThanOrEqual(style.maximumSize);
      expect(style.height, `${kind} ${position} handle height`).toBeLessThanOrEqual(style.maximumSize);
      expect(style.width).toBeCloseTo(style.height, 0);
      expect(style.borderRadiusPx).toBeGreaterThanOrEqual(style.width * CIRCLE_MIN_BORDER_RADIUS_RATIO);
      expect(style.backgroundColor).not.toBe('transparent');
      expect(style.backgroundAlpha, `${kind} ${position} handle background alpha`).toBeGreaterThan(0);
    }
  }
});

Then('all handles on the first node should be invisible', async ({ graphPage }) => {
  const firstNode = graphPage.getFirstNode();
  await expect.poll(async () => {
    const hidden = await Promise.all([
      ...(['top', 'right', 'bottom', 'left'] as const).map((position) =>
        graphPage.isHandleHidden(graphPage.getSourceHandle(firstNode, position))),
      ...(['top', 'right', 'bottom', 'left'] as const).map((position) =>
        graphPage.isHandleHidden(graphPage.getTargetHandle(firstNode, `target-${position}`))),
    ]);
    return hidden.every(Boolean);
  }, { timeout: 5_000, intervals: [50, 100, 250] }).toBe(true);
});

Then('an edge creation preview line should be visible', async ({ graphPage }) => {
  // Pure assertion: do NOT release the drag here. The drag is released by the
  // subsequent "first node should not have moved" step (which itself records
  // the final position first), keeping side effects out of the assertion.
  const visible = await graphPage.isConnectionPreviewVisible();
  expect(visible).toBe(true);
});

Then('the first node should not have moved from its original position', async ({ graphPage, scenarioKey }) => {
  const state = getState(scenarioKey);
  if (!state.firstNodePosition || !state.firstNodeId) {
    throw new Error('No initial node position was recorded by the handle drag step');
  }

  const firstNode = graphPage.getNodeById(state.firstNodeId);
  const currentPosition = await graphPage.getNodePosition(firstNode);
  expect(Math.abs(currentPosition.x - state.firstNodePosition.x)).toBeLessThanOrEqual(NODRAG_JITTER_PX);
  expect(Math.abs(currentPosition.y - state.firstNodePosition.y)).toBeLessThanOrEqual(NODRAG_JITTER_PX);

  if (state.isDragging) {
    await graphPage.releaseDrag();
    state.isDragging = false;
  }
});

Then(
  'a new edge should exist between the first and second node',
  async ({ graphPage, scenarioKey }) => {
    const state = getState(scenarioKey);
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

Then('the handle edge count should have increased by {int}', async ({ graphPage, scenarioKey }, delta: number) => {
  const baseline = requireInitialEdgeCount(getState(scenarioKey));
  const currentCount = await graphPage.getYjsEdgeCount();
  expect(currentCount).toBe(baseline + delta);
});

Then(
  'the empty-canvas drop position should be recorded',
  async ({ graphPage, scenarioKey }) => {
    const expectedDrop = getState(scenarioKey).emptyDrop;
    if (!expectedDrop) throw new Error('No empty-pane drag action was recorded for this scenario');
    expect(expectedDrop.targetIsPane, 'The drag must actually target the empty React Flow pane').toBe(true);
    const connectEnd = await graphPage.page.evaluate(() => {
      // @ts-expect-error - exposed by App.jsx onConnectEnd handler
      return window.__lastConnectEnd ?? null;
    });

    expect(connectEnd).not.toBeNull();
    expect(connectEnd.x).toBe(expectedDrop.x);
    expect(connectEnd.y).toBe(expectedDrop.y);
    expect(connectEnd.at).toBeGreaterThanOrEqual(expectedDrop.startedAt);
  }
);

Then('no new edge should have been created', async ({ graphPage, scenarioKey }) => {
  const baseline = requireInitialEdgeCount(getState(scenarioKey));
  const currentCount = await graphPage.getYjsEdgeCount();
  expect(currentCount).toBe(baseline);
});

Then('the edge count should not have changed', async ({ graphPage, scenarioKey }) => {
  const baseline = requireInitialEdgeCount(getState(scenarioKey));
  const currentCount = await graphPage.getYjsEdgeCount();
  expect(currentCount).toBe(baseline);
});

Then('client B should see the new edge on the canvas', async ({ userSessions, scenarioKey }) => {
  const session = userSessions.get('Bob');
  if (!session) throw new Error('Bob session not found');
  const state = getState(scenarioKey);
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
