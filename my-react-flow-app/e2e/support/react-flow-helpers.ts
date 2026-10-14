import { Page, Locator, expect } from '@playwright/test';

/**
 * React Flow-specific Helper Utilities
 *
 * These helpers work around React Flow's specific DOM structure
 * and event handling requirements.
 */

/**
 * React Flow viewport state
 */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export function parseViewportTransform(transform: string): Viewport {
  if (transform === 'none') return { x: 0, y: 0, zoom: 1 };
  const matrix2d = transform.match(/^matrix\(([^)]+)\)$/);
  if (matrix2d) {
    const values = matrix2d[1].split(',').map((value) => Number.parseFloat(value.trim()));
    if (values.length === 6 && values.every(Number.isFinite)) {
      return { zoom: values[0], x: values[4], y: values[5] };
    }
  }
  const matrix3d = transform.match(/^matrix3d\(([^)]+)\)$/);
  if (matrix3d) {
    const values = matrix3d[1].split(',').map((value) => Number.parseFloat(value.trim()));
    if (values.length === 16 && values.every(Number.isFinite)) {
      return { zoom: values[0], x: values[12], y: values[13] };
    }
  }
  throw new Error(`Unsupported React Flow viewport transform: ${transform}`);
}

/**
 * Get the current React Flow viewport state.
 */
export async function getViewport(page: Page): Promise<Viewport> {
  const transform = await page.locator('.react-flow__viewport').evaluate(
    (viewport) => window.getComputedStyle(viewport).transform,
  );
  return parseViewportTransform(transform);
}

/**
 * Wait for React Flow to finish animating.
 *
 * React Flow animations (like fitView, setViewport with duration)
 * can cause flaky tests if we don't wait for them to complete.
 */
export async function waitForAnimationComplete(page: Page, timeout = 2000): Promise<void> {
  // Poll the viewport transform until it stops changing rather than sleeping a
  // fixed duration. This returns as soon as the animation settles and fails
  // when the provided timeout expires before the viewport becomes stable.
  const pollIntervalMs = 100;
  const requiredStableReads = 3;
  const start = Date.now();

  let previous = await getViewport(page);
  let stableReads = 0;

  while (Date.now() - start < timeout) {
    await page.waitForTimeout(pollIntervalMs);
    const current = await getViewport(page);

    const unchanged =
      Math.abs(current.x - previous.x) < 0.5 &&
      Math.abs(current.y - previous.y) < 0.5 &&
      Math.abs(current.zoom - previous.zoom) < 0.001;

    if (unchanged) {
      stableReads += 1;
      if (stableReads >= requiredStableReads) {
        return;
      }
    } else {
      stableReads = 0;
    }

    previous = current;
  }

  throw new Error(`React Flow animation did not complete within ${timeout}ms`);
}

/**
 * Zoom the viewport using mouse wheel.
 */
export async function zoomViewport(
  page: Page,
  deltaY: number,
  centerX?: number,
  centerY?: number
): Promise<void> {
  const canvas = page.locator('.react-flow');
  const box = await canvas.boundingBox();

  if (!box) {
    throw new Error('Could not find React Flow canvas');
  }

  const x = centerX ?? box.x + box.width / 2;
  const y = centerY ?? box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.wheel(0, deltaY);
}

/**
 * Pan the viewport by dragging on empty space.
 */
export async function panViewport(page: Page, deltaX: number, deltaY: number): Promise<void> {
  const canvas = page.locator('.react-flow');
  const box = await canvas.boundingBox();

  if (!box) {
    throw new Error('Could not find React Flow canvas');
  }

  // Find a spot without nodes (corners are usually safe)
  const startX = box.x + 50;
  const startY = box.y + 50;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY + deltaY, { steps: 5 });
  await page.mouse.up();
}

/**
 * Get a node's position in the canvas coordinate system.
 *
 * React Flow nodes have their position set via CSS transform,
 * relative to the viewport transform.
 */
export async function getNodeCanvasPosition(
  node: Locator
): Promise<{ x: number; y: number } | null> {
  const transform = await node.evaluate((el) => {
    return el.style.transform || window.getComputedStyle(el).transform;
  });

  // React Flow sets node position as transform: translate(x, y)
  const translateMatch = transform.match(/translate\(([^,]+)px,\s*([^)]+)px\)/);
  if (translateMatch) {
    return {
      x: parseFloat(translateMatch[1]),
      y: parseFloat(translateMatch[2]),
    };
  }

  // Fallback: parse matrix transform
  const matrixMatch = transform.match(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,\s*([^,]+),\s*([^)]+)\)/);
  if (matrixMatch) {
    return {
      x: parseFloat(matrixMatch[1]),
      y: parseFloat(matrixMatch[2]),
    };
  }

  return null;
}

/**
 * Assert that a node is visible in the current viewport.
 */
export async function expectNodeInViewport(page: Page, node: Locator): Promise<void> {
  const box = await node.boundingBox();
  expect(box).not.toBeNull();

  const viewport = await page.viewportSize();
  expect(viewport).not.toBeNull();

  // Check if any part of the node is within the viewport
  const isVisible =
    box!.x + box!.width > 0 &&
    box!.y + box!.height > 0 &&
    box!.x < viewport!.width &&
    box!.y < viewport!.height;

  expect(isVisible).toBe(true);
}

/**
 * Get all visible edges.
 */
export function getEdges(page: Page): Locator {
  return page.locator('.react-flow__edge');
}

/**
 * Get edge by source and target node IDs.
 */
export function getEdge(page: Page, sourceId: string, targetId: string): Locator {
  return page.locator(`.react-flow__edge[data-source="${sourceId}"][data-target="${targetId}"]`);
}

/**
 * Check if an edge exists between two nodes.
 */
export async function edgeExists(page: Page, sourceId: string, targetId: string): Promise<boolean> {
  const edge = getEdge(page, sourceId, targetId);
  return (await edge.count()) > 0;
}
