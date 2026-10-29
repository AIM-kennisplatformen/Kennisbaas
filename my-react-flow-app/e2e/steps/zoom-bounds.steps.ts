import { expect, type Page } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  GRAPH_CANVAS,
  GRAPH_NODE,
  getViewport,
  waitForAnimationComplete,
} from '../support/graph-helpers';

/**
 * Step definitions for issue #99 — the dynamic zoom-out limit.
 *
 * At the zoom-out limit, the graph's complete bounding box should occupy
 * ~60% of the available graph viewport (whichever axis is the tighter
 * fit): `minZoom = 0.6 * min(Vw/Bw, Vh/Bh)`, clamped so it never exceeds the
 * app's normal default of 0.5 (small graphs are not force-zoomed-out).
 *
 * Test data helper: rather than relying on the (currently broken — issue
 * #101) auto-seeded fcose layout, these steps write additional entities
 * directly into the Y.js `entities` map at deterministic flow-space
 * positions spread across a multiple of the graph canvas's own pixel
 * dimensions (1 flow unit == 1 CSS px at zoom 1), so the resulting graph
 * bounds are large/predictable regardless of how the pre-existing seeded
 * nodes ended up positioned.
 */

const TOLERANCE = 0.08; // ± 8 percentage points on the 60% occupancy target
const PAN_VISIBLE_STRIP_PX = 250;
const PAN_STRIP_TOLERANCE_PX = 20;
type PanBoundaryMeasurement = {
  axis: 'x' | 'y';
  edge: 'start' | 'end' | 'inside';
  overlap: number;
};

const panBoundaryOverlaps = new WeakMap<Page, PanBoundaryMeasurement[]>();

async function readGraphOverlap(page: Page, axis: 'x' | 'y'): Promise<PanBoundaryMeasurement> {
  return page.evaluate(({ selectedAxis, canvasSelector, nodeSelector }) => {
    const paneRect = document.querySelector(canvasSelector)?.getBoundingClientRect();
    const nodeRects = Array.from(document.querySelectorAll(nodeSelector))
      .map((element) => element.getBoundingClientRect());
    if (!paneRect || nodeRects.length === 0) throw new Error('Graph bounds are unavailable.');
    const graphStart = Math.min(...nodeRects.map((rect) => selectedAxis === 'x' ? rect.left : rect.top));
    const graphEnd = Math.max(...nodeRects.map((rect) => selectedAxis === 'x' ? rect.right : rect.bottom));
    const paneStart = selectedAxis === 'x' ? paneRect.left : paneRect.top;
    const paneEnd = selectedAxis === 'x' ? paneRect.right : paneRect.bottom;
    return {
      axis: selectedAxis,
      edge: graphStart <= paneStart ? 'start' : graphEnd >= paneEnd ? 'end' : 'inside',
      overlap: Math.max(0, Math.min(graphEnd, paneEnd) - Math.max(graphStart, paneStart)),
    };
  }, { selectedAxis: axis, canvasSelector: GRAPH_CANVAS, nodeSelector: GRAPH_NODE });
}

async function panToBoundary(
  page: Page,
  deltaX: number,
  deltaY: number,
): Promise<void> {
  const pane = page.locator(GRAPH_CANVAS);
  const box = await pane.boundingBox();
  if (!box) throw new Error('Could not find the graph canvas.');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // A plain wheel pans the graph (interaction matrix, contract §3).
  for (let tick = 0; tick < 12; tick += 1) {
    await page.mouse.wheel(deltaX, deltaY);
  }
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

async function addSpreadNodes(
  page: Page,
  { count, spanMultiplier }: { count: number; spanMultiplier: number },
): Promise<void> {
  const batchLabel = `Zoom Test ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await page.evaluate(
    ({ count: nodeCount, spanMultiplier: multiplier, batchLabel: labelPrefix, canvasSelector }) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      const ydoc = window.ydoc;
      if (!ydoc) throw new Error('window.ydoc is not available');

      const paneEl = document.querySelector(canvasSelector);
      if (!paneEl) throw new Error(`${canvasSelector} not found`);
      const rect = paneEl.getBoundingClientRect();

      const entitiesMap = ydoc.getMap('entities');
      const entityIds = ydoc.getArray('entityIds');

      const boundsWidth = rect.width * multiplier;
      const boundsHeight = rect.height * multiplier;
      const cols = Math.max(1, Math.ceil(Math.sqrt(nodeCount)));
      const rows = Math.max(1, Math.ceil(nodeCount / cols));

      ydoc.transact(() => {
        for (let i = 0; i < nodeCount; i += 1) {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = cols > 1 ? (col / (cols - 1)) * boundsWidth : 0;
          const y = rows > 1 ? (row / (rows - 1)) * boundsHeight : 0;
          const id = `zoom-test-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`;
          entitiesMap.set(id, {
            concept_uuid: id,
            label: `${labelPrefix} ${i}`,
            type_name: 'unidentified_flying_concept',
            position_x: x,
            position_y: y,
            has_wiki: false,
            is_unplaced: false,
          });
          entityIds.push([id]);
        }
      });
    },
    { count, spanMultiplier, batchLabel, canvasSelector: GRAPH_CANVAS },
  );

  await expect.poll(() => page.evaluate(({ labelPrefix, nodeSelector }) => {
    const addedNodes = Array.from(document.querySelectorAll(nodeSelector))
      .filter((node) => node.textContent?.includes(labelPrefix));
    return addedNodes.filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }).length;
  }, { labelPrefix: batchLabel, nodeSelector: GRAPH_NODE }), { timeout: 5_000, message: 'Spread nodes never mounted with measured bounds' })
    .toBe(count);
}

async function zoomOutToLimit(page: Page): Promise<void> {
  const canvas = page.locator(GRAPH_CANVAS);

  // New nodes are added directly into Y.js (bypassing the "Fit Map"/initial
  // `fitView` that only ran once, at mount, for the original seeded graph),
  // so the current viewport can be stale — centered on a smaller/older graph
  // — and might not even show the newly-added nodes. Center on the CURRENT
  // full graph bounds first so zooming out around the pane's center keeps the
  // whole graph centered (zooming around a screen point keeps that point's
  // world coordinate fixed, so centering first is what makes
  // "zoom out around pane-center" converge on "whole graph fits without
  // clipping" rather than drifting off to one side).
  await page.getByRole('button', { name: /fit map/i }).click();
  await waitForAnimationComplete(page, 3000);

  const box = await canvas.boundingBox();
  if (!box) throw new Error('Could not find the graph canvas');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // Hold Control so wheel events zoom around the pointer instead of panning:
  // a plain wheel pans, Ctrl/Cmd + wheel zooms (interaction matrix, contract
  // §3). Control works on every host OS because the Playwright Desktop Chrome
  // profile reports a non-Mac user agent.
  await page.keyboard.down('Control');
  try {
    let previousZoom = Number.POSITIVE_INFINITY;
    let stableReads = 0;
    const maxTicks = 200;

    for (let tick = 0; tick < maxTicks; tick += 1) {
      // Positive deltaY == scroll/pinch "out" == zoom out.
      await page.mouse.wheel(0, 140);
      // eslint-disable-next-line no-await-in-loop
      const viewport = await getViewport(page);

      if (Math.abs(viewport.zoom - previousZoom) < 0.0005) {
        stableReads += 1;
        if (stableReads >= 4) break;
      } else {
        stableReads = 0;
      }
      previousZoom = viewport.zoom;
    }
  } finally {
    await page.keyboard.up('Control');
  }
}

async function getGraphBoundsOccupancy(page: Page): Promise<{
  widthFraction: number;
  heightFraction: number;
  nodeCount: number;
  clipped: boolean;
}> {
  return page.evaluate(({ canvasSelector, nodeSelector }) => {
    const paneEl = document.querySelector(canvasSelector);
    const paneRect = paneEl?.getBoundingClientRect();
    const nodeRects = Array.from(document.querySelectorAll(nodeSelector))
      .map((el) => el.getBoundingClientRect());

    if (!paneRect || nodeRects.length === 0) {
      return { widthFraction: 0, heightFraction: 0, nodeCount: 0, clipped: false };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const rect of nodeRects) {
      minX = Math.min(minX, rect.left);
      minY = Math.min(minY, rect.top);
      maxX = Math.max(maxX, rect.right);
      maxY = Math.max(maxY, rect.bottom);
    }

    const boundsWidth = maxX - minX;
    const boundsHeight = maxY - minY;

    // A small tolerance for browser rounding/antialiasing on the clip check.
    const clipTolerance = 2;
    const clipped = (
      minX < paneRect.left - clipTolerance
      || minY < paneRect.top - clipTolerance
      || maxX > paneRect.right + clipTolerance
      || maxY > paneRect.bottom + clipTolerance
    );

    return {
      widthFraction: boundsWidth / paneRect.width,
      heightFraction: boundsHeight / paneRect.height,
      nodeCount: nodeRects.length,
      clipped,
    };
  }, { canvasSelector: GRAPH_CANVAS, nodeSelector: GRAPH_NODE });
}

// ─────────────────────────────────────────────────
// Given steps
// ─────────────────────────────────────────────────

Given('the graph has been expanded with widely spread nodes', async ({ page }) => {
  await addSpreadNodes(page, { count: 8, spanMultiplier: 3 });
});

Given('the graph has been expanded with many widely spread nodes', async ({ page }) => {
  await addSpreadNodes(page, { count: 40, spanMultiplier: 8 });
});

// ─────────────────────────────────────────────────
// When steps
// ─────────────────────────────────────────────────

When('I zoom out repeatedly with the mouse wheel', async ({ page }) => {
  await zoomOutToLimit(page);
});

When('I pan the graph to each horizontal and vertical limit', async ({ page }) => {
  const overlaps: PanBoundaryMeasurement[] = [];
  await panToBoundary(page, 2000, 0);
  overlaps.push(await readGraphOverlap(page, 'x'));
  await panToBoundary(page, -2000, 0);
  overlaps.push(await readGraphOverlap(page, 'x'));
  await panToBoundary(page, 0, 2000);
  overlaps.push(await readGraphOverlap(page, 'y'));
  await panToBoundary(page, 0, -2000);
  overlaps.push(await readGraphOverlap(page, 'y'));
  panBoundaryOverlaps.set(page, overlaps);
});

When('the browser viewport is resized to {int} by {int}', async ({ page }, width: number, height: number) => {
  await page.setViewportSize({ width, height });
});

// ─────────────────────────────────────────────────
// Then steps
// ─────────────────────────────────────────────────

Then('the graph bounding box should occupy approximately 60% of the available viewport', async ({ page }) => {
  const { widthFraction, heightFraction, nodeCount } = await getGraphBoundsOccupancy(page);
  expect(nodeCount, 'Expected at least one rendered node').toBeGreaterThan(0);

  // The tighter axis is the one the 0.6 * min(Vw/Bw, Vh/Bh) formula targets
  // exactly; the other axis is allowed to be at or below that fraction.
  const tighterFraction = Math.max(widthFraction, heightFraction);
  expect(
    tighterFraction,
    `Expected the graph bounds to occupy ~60% of the viewport on its tighter axis, `
    + `got widthFraction=${widthFraction.toFixed(3)}, heightFraction=${heightFraction.toFixed(3)}`,
  ).toBeGreaterThanOrEqual(0.6 - TOLERANCE);
  expect(tighterFraction).toBeLessThanOrEqual(0.6 + TOLERANCE);
});

Then('no node should be clipped by the viewport', async ({ page }) => {
  // Guard against reading bounds mid-animation (e.g. right after "I fit the
  // map from the toolbar", whose `fitView({ duration: 500 })` is still
  // interpolating the viewport when the very next step runs).
  await waitForAnimationComplete(page, 3000);
  const { clipped } = await getGraphBoundsOccupancy(page);
  expect(clipped, 'Expected the full graph bounding box to fit within the viewport without clipping').toBe(false);
});

Then('the reached zoom level should be below 0.5', async ({ page }) => {
  const viewport = await getViewport(page);
  expect(viewport.zoom).toBeLessThan(0.5);
});

Then('every pan limit should retain approximately 250 pixels of visible graph', async ({ page }) => {
  const overlaps = panBoundaryOverlaps.get(page);
  expect(overlaps, 'Pan boundary measurements were not recorded.').toHaveLength(4);
  for (const measurement of overlaps!) {
    expect(measurement.overlap).toBeGreaterThanOrEqual(PAN_VISIBLE_STRIP_PX - PAN_STRIP_TOLERANCE_PX);
    expect(measurement.overlap).toBeLessThanOrEqual(PAN_VISIBLE_STRIP_PX + PAN_STRIP_TOLERANCE_PX);
  }
  for (const axis of ['x', 'y'] as const) {
    expect(overlaps!.filter((item) => item.axis === axis).map((item) => item.edge).sort()).toEqual(['end', 'start']);
  }
});
