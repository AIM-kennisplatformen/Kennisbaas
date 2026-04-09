import { Page, Locator, expect } from '@playwright/test';

/**
 * Page Object for the React Flow knowledge graph.
 *
 * This class encapsulates all interactions with the graph UI,
 * providing a clean API for step definitions to use.
 *
 * Key features:
 * - Locators for graph elements (canvas, nodes, edges)
 * - Custom drag simulation using `page.mouse` API (required for React Flow)
 * - Y.js state verification helpers
 */
export class GraphPage {
  readonly page: Page;

  // Main containers
  readonly graphCanvas: Locator;
  readonly detailPanel: Locator;

  constructor(page: Page) {
    this.page = page;

    // React Flow renders inside a div with class "react-flow"
    this.graphCanvas = page.locator('.react-flow');

    // Detail panel selector (adjust based on actual component)
    this.detailPanel = page.locator('[data-testid="detail-panel"]');
  }

  /**
   * Navigate to the app and wait for the graph to load.
   */
  async goto(): Promise<void> {
    await this.page.goto('/team/default');
    await this.authenticateIfNeeded('E2E User', 'default');
  }

  async authenticateIfNeeded(displayName: string, teamName: string): Promise<void> {
    const authScreen = this.page.getByTestId('auth-screen');
    await this.page.waitForLoadState('domcontentloaded');

    const authVisible = await authScreen.isVisible().catch(() => false);
    if (!authVisible) {
      return;
    }

    await authScreen.waitFor({ state: 'visible' });
    await this.page.getByTestId('auth-name-input').fill(displayName);
    await this.page.getByTestId('auth-team-input').fill(teamName);
    await this.page.getByTestId('auth-submit-button').click();
  }

  /**
   * Wait for the graph to finish loading.
   * This checks for the presence of nodes in the React Flow canvas.
   */
  async waitForGraphLoaded(): Promise<void> {
    // Wait for React Flow to be mounted
    await this.graphCanvas.waitFor({ state: 'visible' });

    // Wait for at least one node to appear
    await this.page.locator('.react-flow__node').first().waitFor({ state: 'visible' });
  }

  /**
   * Get all visible nodes in the graph.
   */
  getNodes(): Locator {
    return this.page.locator('.react-flow__node');
  }

  /**
   * Get a specific node by its visible label text.
   */
  getNodeByLabel(label: string): Locator {
    // React Flow nodes contain the title text - search within node elements
    return this.page.locator('.react-flow__node').filter({
      hasText: label,
    });
  }

  /**
   * Backward-compatible alias for label-based node lookup.
   */
  getNodeByTitle(title: string): Locator {
    return this.getNodeByLabel(title);
  }

  /**
   * Get a node by its ID (the data-id attribute).
   */
  getNodeById(id: string): Locator {
    return this.page.locator(`.react-flow__node[data-id="${id}"]`);
  }

  /**
   * Get the number of visible nodes.
   */
  async getNodeCount(): Promise<number> {
    return await this.getNodes().count();
  }

  /**
   * Click on a node to select it.
   */
  async clickNode(node: Locator): Promise<void> {
    await node.click();
  }

  /**
   * Click on a node by its title.
   */
  async clickNodeByTitle(title: string): Promise<void> {
    const node = this.getNodeByTitle(title).first();
    await node.waitFor({ state: 'attached' });

    try {
      await node.click({ timeout: 5000 });
    } catch (error) {
      // Nodes can be mounted outside the current viewport while still being present
      // in the React Flow canvas. Fall back to dispatching a DOM click directly so
      // the selection handler still runs and the test remains deterministic.
      const dispatched = await node.evaluate((el) => {
        const target = el instanceof HTMLElement ? el : el.closest('.react-flow__node');
        if (!target) {
          return false;
        }

        target.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            composed: true,
            button: 0,
          }),
        );

        return true;
      });

      if (!dispatched) {
        throw error;
      }
    }
  }

  /**
   * Drag a node by a specified offset.
   *
   * CRITICAL: Playwright's built-in `dragTo()` does NOT work with React Flow
   * because it doesn't properly trigger the drag events that React Flow listens for.
   *
   * This method uses the low-level `page.mouse` API to:
   * 1. Move to the drag handle area (left side of node, NOT the .nodrag content area)
   * 2. Press mouse down
   * 3. Move incrementally (with steps) to trigger drag events
   * 4. Release mouse
   *
   * The `steps` parameter is crucial - React Flow needs intermediate move events
   * to properly track the drag.
   *
   * Strategy: Target the left edge of the node where the drag handle is located
   * (24px wide strip). This is more reliable than finding the nested handle element
   * which may have bounding box issues due to CSS transforms.
   *
   * @param node - The Locator for the node to drag
   * @param deltaX - Horizontal pixels to drag (positive = right)
   * @param deltaY - Vertical pixels to drag (positive = down)
   */
  async dragNode(node: Locator, deltaX: number, deltaY: number): Promise<void> {
    // Ensure the node is visible and stable
    await node.waitFor({ state: 'visible' });

    const handle = node.locator('[data-testid="node-drag-handle"]');
    await handle.waitFor({ state: 'visible' });

    const handleMetrics = await handle.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const viewport = document.querySelector('.react-flow__viewport');
      let zoom = 1;
      let x = 0;
      let y = 0;

      if (viewport) {
        const transform = window.getComputedStyle(viewport).transform;
        const match = transform.match(/matrix\(([^)]+)\)/);
        if (match) {
          const values = match[1].split(',').map((v) => parseFloat(v.trim()));
          zoom = values[0] || 1;
          x = values[4] || 0;
          y = values[5] || 0;
        }
      }

      return {
        rect: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        },
        viewport: { x, y, zoom },
      };
    });
    if (!handleMetrics || handleMetrics.rect.width === 0 || handleMetrics.rect.height === 0) {
      throw new Error('Could not get drag handle bounding box for drag operation');
    }

    const startX = handleMetrics.rect.x + handleMetrics.rect.width / 2;
    const startY = handleMetrics.rect.y + handleMetrics.rect.height / 2;
    const startFlowX = (startX - handleMetrics.viewport.x) / handleMetrics.viewport.zoom;
    const startFlowY = (startY - handleMetrics.viewport.y) / handleMetrics.viewport.zoom;
    const endFlowX = startFlowX + deltaX;
    const endFlowY = startFlowY + deltaY;
    const endX = endFlowX * handleMetrics.viewport.zoom + handleMetrics.viewport.x;
    const endY = endFlowY * handleMetrics.viewport.zoom + handleMetrics.viewport.y;

    // Hover first to trigger any hover effects and ensure events reach the element
    await this.page.mouse.move(startX, startY);
    await this.page.waitForTimeout(50); // Small delay for event processing
    
    // Press mouse down
    await this.page.mouse.down();
    await this.page.waitForTimeout(50); // Small delay for drag start recognition
    
    // Move to target position with steps (CRITICAL for React Flow)
    // The steps parameter generates intermediate mousemove events
    await this.page.mouse.move(endX, endY, { steps: 20 });
    
    // Small delay before release to ensure React Flow processes the drag
    await this.page.waitForTimeout(50);
    
    // Release mouse
    await this.page.mouse.up();
    
    // Wait for React Flow to process the drag stop event and sync to Y.js
    await this.page.waitForTimeout(100);
  }

  /**
   * Drag a node by title.
   */
  async dragNodeByTitle(title: string, deltaX: number, deltaY: number): Promise<void> {
    const node = this.getNodeByTitle(title);
    await this.dragNode(node, deltaX, deltaY);
  }

  /**
   * Drag a node by ID.
   */
  async dragNodeById(id: string, deltaX: number, deltaY: number): Promise<void> {
    const node = this.getNodeById(id);
    await this.dragNode(node, deltaX, deltaY);
  }

  /**
   * Check if the detail panel is visible.
   */
  async isDetailPanelVisible(): Promise<boolean> {
    return await this.detailPanel.isVisible();
  }

  /**
   * Wait for the detail panel to appear.
   */
  async waitForDetailPanel(): Promise<void> {
    await this.detailPanel.waitFor({ state: 'visible' });
  }

  /**
   * Get entity data from Y.js by entity ID.
   *
   * This accesses the `window.ydoc` that's exposed by `src/yjs/ydoc.js`.
   */
  async getYjsEntity(entityId: string): Promise<unknown> {
    return await this.page.evaluate((id) => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) {
        throw new Error('Y.js document not available on window.ydoc');
      }
      // @ts-expect-error - window.ydoc is exposed by the app
      const entity = window.ydoc.getMap('entities').get(String(id));
      // Convert Y.js Map to plain object if needed
      return entity && typeof entity.toJSON === 'function' ? entity.toJSON() : entity;
    }, entityId);
  }

  /**
   * Get position from Y.js entity.
   */
  async getYjsEntityPosition(entityId: string): Promise<{ x: number; y: number } | null> {
    const entity = await this.getYjsEntity(entityId) as {
      position_x?: number;
      position_y?: number;
      position?: { x?: number; y?: number };
    } | null;

    if (typeof entity?.position_x === 'number' && typeof entity?.position_y === 'number') {
      return { x: entity.position_x, y: entity.position_y };
    }

    if (typeof entity?.position?.x === 'number' && typeof entity?.position?.y === 'number') {
      return { x: entity.position.x, y: entity.position.y };
    }

    return null;
  }

  /**
   * Check if Y.js is initialized.
   */
  async isYjsInitialized(): Promise<boolean> {
    return await this.page.evaluate(() => {
      // @ts-expect-error - window.ydoc is exposed by the app
      return typeof window.ydoc !== 'undefined';
    });
  }

  /**
   * Get the current node position from the DOM (transform style).
   */
  async getNodePosition(node: Locator): Promise<{ x: number; y: number }> {
    const transform = await node.evaluate((el) => {
      return window.getComputedStyle(el).transform;
    });

    // Parse transform matrix: matrix(a, b, c, d, tx, ty)
    // We want tx and ty (translation values)
    const match = transform.match(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,\s*([^,]+),\s*([^)]+)\)/);
    if (match) {
      return {
        x: parseFloat(match[1]),
        y: parseFloat(match[2]),
      };
    }

    // Fallback: try to get from bounding box
    const box = await node.boundingBox();
    return {
      x: box?.x ?? 0,
      y: box?.y ?? 0,
    };
  }
}
