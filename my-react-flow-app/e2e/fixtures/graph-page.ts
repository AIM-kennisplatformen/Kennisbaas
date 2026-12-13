import { Page, Locator, expect } from '@playwright/test';
import type { WorkspaceEntry } from '../support/test-workspace';
import { redactCredentials, redactDiagnosticUrl } from '../support/logging';
import { getViewport } from '../support/react-flow-helpers';
import { editorPath, readPublicSlug } from '../support/published-site';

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

  kbSlug = '';
  kbId = '';
  kbName = '';
  teamId = '';
  teamName = '';
  userToken = '';
  kbToken = '';
  readonly consoleErrors: string[] = [];
  readonly pageErrors: string[] = [];
  readonly unexpectedDialogs: string[] = [];

  constructor(page: Page) {
    this.page = page;

    // React Flow renders inside a div with class "react-flow"
    this.graphCanvas = page.locator('.react-flow');

    // Detail panel selector (adjust based on actual component)
    this.detailPanel = page.locator('[data-testid="detail-panel"]');
    page.on('dialog', (dialog) => {
      this.unexpectedDialogs.push(`${dialog.type()}: ${dialog.message()}`);
      void dialog.dismiss();
    });
  }

  /**
   * Navigate to the app and wait for the graph to load.
   */
  async goto(): Promise<void> {
    await this.page.goto(await this.editorPath());
  }

  /**
   * The editor path of this workspace's knowledgebase, `/<public-slug>/editor`, or
   * `/<public-slug>/editor/concepts/<uuid>` for a concept. The public slug comes from the API.
   */
  async editorPath(conceptUuid?: string): Promise<string> {
    if (!this.kbId) {
      throw new Error('GraphPage has no provisioned knowledgebase workspace. Call setWorkspace() first.');
    }
    return editorPath(await readPublicSlug(this.kbId, this.userToken), conceptUuid);
  }

  setWorkspace(entry: WorkspaceEntry): void {
    this.kbSlug = entry.knowledgebase.slug;
    this.kbId = entry.kbId;
    this.kbName = entry.knowledgebase.name;
    this.teamId = entry.team?.teamId || '';
    this.teamName = entry.team?.name || 'Administrator access';
    this.userToken = entry.userToken;
    this.kbToken = entry.kbToken;
  }

  /**
   * Wait for the graph to finish loading.
   * This checks for the presence of nodes in the React Flow canvas.
   */
  async waitForGraphLoaded(timeoutMs = 30_000): Promise<void> {
    try {
      await this.page.waitForFunction(() => {
        // @ts-expect-error test diagnostics are intentionally exposed by the app.
        const startup = window.yjsStartup;
        // @ts-expect-error provider is intentionally exposed by the app.
        const provider = window.yjsProvider;
        // @ts-expect-error document is intentionally exposed by the app.
        const ydoc = window.ydoc;
        const startupReady = startup?.startupState === 'ready'
          || startup?.startupState === 'missing-doc-and-seeded';
        return startupReady
          && provider?.configuration?.websocketProvider?.status === 'connected'
          && provider?.synced === true
          && ydoc?.getMap('entities').size > 0
          && document.querySelector('.react-flow__node') !== null;
      }, undefined, { timeout: timeoutMs });
    } catch (error) {
      const diagnostics = await this.entryDiagnostics();
      throw new Error(
        `Knowledgebase graph did not become ready. ${JSON.stringify(diagnostics)}`,
        { cause: error },
      );
    }
  }

  async entryDiagnostics(): Promise<Record<string, unknown>> {
    const errors = {
      console: this.consoleErrors.map(redactCredentials),
      page: this.pageErrors.map(redactCredentials),
    };
    if (this.page.isClosed()) {
      return {
        url: redactDiagnosticUrl(this.page.url()),
        kbSlug: this.kbSlug,
        pageClosed: true,
        errors,
      };
    }

    try {
      const browserState = await this.page.evaluate((kbSlug) => {
        // @ts-expect-error - provider is intentionally exposed for E2E diagnostics.
        const provider = window.yjsProvider ?? null;
        // @ts-expect-error - startup state is intentionally exposed for E2E diagnostics.
        const startup = window.yjsStartup ?? null;
        // @ts-expect-error - Y.Doc is intentionally exposed for E2E diagnostics.
        const ydoc = window.ydoc ?? null;
        let entitiesMapSize = 0;
        if (ydoc) {
          entitiesMapSize = ydoc.getMap('entities').size;
        }
        return {
          url: window.location.href,
          kbSlug,
          tokens: {
            userPresent: Boolean(window.localStorage.getItem('kg.auth.userToken')),
            knowledgebasePresent: Boolean(window.sessionStorage.getItem('kg.auth.token')),
          },
          shell: {
            login: Boolean(document.querySelector('[data-testid="login-screen"]')),
            chooser: Boolean(document.querySelector('[data-testid="kb-team-chooser"]')),
            loading: Boolean(document.querySelector('[data-testid="collaboration-loading"]')),
            error: document.querySelector('[data-testid="collaboration-error"]')?.textContent || '',
            graph: Boolean(document.querySelector('.react-flow')),
          },
          startup: {
            state: startup?.startupState ?? null,
            loadState: startup?.loadState ?? null,
            errorKind: startup?.errorKind ?? null,
          },
          provider: {
            present: provider !== null,
            room: provider?.configuration?.name ?? provider?.documentName ?? null,
            status: typeof provider?.configuration?.websocketProvider?.status === 'string'
              ? provider.configuration.websocketProvider.status
              : null,
            synced: provider?.synced === true,
          },
          document: {
            present: ydoc !== null,
            entitiesMapSize,
          },
        };
      }, this.kbSlug);
      return {
        ...browserState,
        url: redactDiagnosticUrl(browserState.url),
        errors,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        url: redactDiagnosticUrl(this.page.url()),
        kbSlug: this.kbSlug,
        diagnosticsError: redactCredentials(message),
        errors,
      };
    }
  }

  /**
   * Wait until the graph layout has positioned nodes at distinct coordinates.
   *
   * On a freshly-seeded room the auto-layout (fcose) positions nodes
   * asynchronously after Y.js sync. Until it completes, every node sits at
   * the same default position (0,0) and therefore renders stacked on top of
   * one another. Any interaction that targets a *specific* node by screen
   * position (e.g. dragging a handle from node A onto node B) is unreliable
   * while nodes overlap, because the topmost node in z-order — not the DOM
   * `.nth(n)` node — receives the drop.
   *
   * This helper polls the rendered node bounding boxes and resolves once the
   * first `minDistinct` nodes occupy distinct positions, guaranteeing that
   * position-based drags hit the intended node.
   */
  async waitForNodesLaidOut(minDistinct = 2, timeout = 15000): Promise<void> {
    await expect
      .poll(
        async () =>
          this.page.evaluate((min) => {
            const nodes = Array.from(
              document.querySelectorAll('.react-flow__node'),
            ).slice(0, Math.max(min, 5));
            if (nodes.length < min) return 0;
            const positions = new Set(
              nodes.map((n) => {
                const r = n.getBoundingClientRect();
                // Round to whole pixels so sub-pixel jitter doesn't count as distinct.
                return `${Math.round(r.x)},${Math.round(r.y)}`;
              }),
            );
            return positions.size;
          }, minDistinct),
        {
          timeout,
          message: `Graph nodes did not reach ${minDistinct} distinct positions (layout never settled)`,
        },
      )
      .toBeGreaterThanOrEqual(minDistinct);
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
    const exactTitle = this.page.getByTestId('node-title').getByText(label, { exact: true });
    return this.page.locator('.react-flow__node').filter({ has: exactTitle });
  }

  async resolveNodeUuidByTitle(label: string): Promise<string> {
    const matches = await this.page.evaluate((expectedLabel) => {
      const entities = window.ydoc?.getMap('entities');
      if (!entities) return [];
      return [...entities.entries()].flatMap(([uuid, value]) => {
        const entity = window.graphRecords.readGraphRecord(value);
        return entity?.label === expectedLabel ? [String(uuid)] : [];
      });
    }, label);
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one graph concept titled "${label}", found ${matches.length}`);
    }
    return matches[0];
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
   * Click on a node by its visible label.
   */
  async clickNodeByLabel(label: string): Promise<void> {
    const uuid = await this.resolveNodeUuidByTitle(label);
    const node = this.getNodeById(uuid);
    await expect(node).toHaveCount(1);
    await expect(node.getByTestId('node-title')).toHaveText(label);
    await node.scrollIntoViewIfNeeded();
    await node.click();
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
  async dragNode(
    node: Locator,
    deltaX: number,
    deltaY: number,
  ): Promise<{ zoom: number; flowDeltaX: number; flowDeltaY: number }> {
    await node.waitFor({ state: 'visible' });
    const handle = node.locator('[data-testid="node-drag-handle"]');
    await handle.waitFor({ state: 'visible' });
    const rect = await handle.boundingBox();
    if (!rect || rect.width === 0 || rect.height === 0) {
      throw new Error('Could not get drag handle bounding box for drag operation');
    }
    const { zoom } = await getViewport(this.page);
    if (!Number.isFinite(zoom) || zoom <= 0) throw new Error(`Invalid React Flow zoom ${zoom}`);

    const startX = rect.x + rect.width / 2;
    const startY = rect.y + rect.height / 2;
    await this.page.mouse.move(startX, startY);
    await this.page.mouse.down();
    await this.page.mouse.move(startX + deltaX, startY + deltaY, { steps: 20 });
    await this.page.mouse.up();
    return {
      zoom,
      flowDeltaX: deltaX / zoom,
      flowDeltaY: deltaY / zoom,
    };
  }

  /**
   * Drag a node by its visible label.
   */
  async dragNodeByLabel(label: string, deltaX: number, deltaY: number): Promise<void> {
    const node = this.getNodeByLabel(label);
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
   * Return the concept UUID of the current central node (CCN), read from the
   * detail panel's `data-node-id`. Returns null when no node is focused.
   * (story 031 — back-navigation)
   */
  async getCcnNodeId(): Promise<string | null> {
    const visible = await this.detailPanel.isVisible().catch(() => false);
    if (!visible) return null;
    return this.detailPanel.getAttribute('data-node-id');
  }

  /**
   * Wait for the React Flow viewport transform to stop changing, so a focus
   * animation does not drift a node under a point between measuring and clicking.
   */
  async waitForViewportStable(timeout = 3000): Promise<void> {
    const viewport = this.page.locator('.react-flow__viewport');
    const start = Date.now();
    let last: string | null = null;
    while (Date.now() - start < timeout) {
      const current = await viewport
        .evaluate((el) => (el as HTMLElement).style.transform)
        .catch(() => null);
      if (current !== null && current === last) return;
      last = current;
      await this.page.waitForTimeout(120);
    }

    throw new Error(`React Flow viewport did not stabilize within ${timeout}ms`);
  }

  /**
   * Click an empty area of the canvas so the click lands on the React Flow pane
   * (not a node, edge, the detail panel, or a floating control). Waits for the
   * viewport to settle, then picks a point whose neighbourhood is all pane
   * (margin guard) so an animation/sub-pixel drift cannot put a node under it.
   * (story 031 — clearing the CCN)
   */
  async clickEmptyCanvas(): Promise<void> {
    await this.waitForViewportStable();
    const point = await this.page.evaluate(() => {
      const canvas = document.querySelector('.react-flow');
      if (!canvas) return null;
      const cb = canvas.getBoundingClientRect();
      const isPane = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y);
        return !!el && el.classList?.contains('react-flow__pane');
      };
      const m = 16;
      const clear = (x: number, y: number) =>
        isPane(x, y) && isPane(x - m, y) && isPane(x + m, y) && isPane(x, y - m) && isPane(x, y + m);
      // Scan the area to the right of the detail panel; pane shows through where
      // no node/edge overlaps.
      for (let fy = 0.3; fy <= 0.85; fy += 0.04) {
        for (let fx = 0.45; fx <= 0.9; fx += 0.04) {
          const x = cb.left + cb.width * fx;
          const y = cb.top + cb.height * fy;
          if (clear(x, y)) return { x, y };
        }
      }
      return null;
    });
    if (!point) throw new Error('Could not find an empty pane region to click');
    await this.page.mouse.click(point.x, point.y);
  }

  async doubleClickCanvasAt(xRatio = 0.7, yRatio = 0.7): Promise<void> {
    await this.waitForViewportStable();
    const point = await this.page.evaluate(({ xRatio, yRatio }) => {
      const pane = document.querySelector('.react-flow__pane');
      if (!pane) return null;
      const rect = pane.getBoundingClientRect();
      const preferred = {
        x: rect.left + rect.width * xRatio,
        y: rect.top + rect.height * yRatio,
      };
      if (document.elementFromPoint(preferred.x, preferred.y)?.classList.contains('react-flow__pane')) {
        return preferred;
      }
      for (let y = rect.top + 80; y < rect.bottom - 80; y += 60) {
        for (let x = rect.left + rect.width * 0.45; x < rect.right - 80; x += 60) {
          if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) {
            return { x, y };
          }
        }
      }
      return null;
    }, { xRatio, yRatio });
    if (!point) throw new Error('Could not find an empty pane region to double-click');
    await this.page.mouse.dblclick(point.x, point.y);
  }

  /**
   * Right-click an empty area of the canvas so the context menu opens on the
   * React Flow pane (mirrors clickEmptyCanvas but with the secondary button).
   */
  async contextClickEmptyCanvas({ control = false } = {}): Promise<void> {
    await this.waitForViewportStable();
    const point = await this.page.evaluate(() => {
      const canvas = document.querySelector('.react-flow');
      if (!canvas) return null;
      const cb = canvas.getBoundingClientRect();
      const isPane = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y);
        return !!el && el.classList?.contains('react-flow__pane');
      };
      const m = 16;
      const clear = (x: number, y: number) =>
        isPane(x, y) && isPane(x - m, y) && isPane(x + m, y) && isPane(x, y - m) && isPane(x, y + m);
      for (let fy = 0.3; fy <= 0.85; fy += 0.04) {
        for (let fx = 0.45; fx <= 0.9; fx += 0.04) {
          const x = cb.left + cb.width * fx;
          const y = cb.top + cb.height * fy;
          if (clear(x, y)) return { x, y };
        }
      }
      return null;
    });
    if (!point) throw new Error('Could not find an empty pane region to right-click');
    if (control) await this.page.keyboard.down('Control');
    try {
      await this.page.mouse.click(point.x, point.y, { button: 'right' });
    } finally {
      if (control) await this.page.keyboard.up('Control');
    }
    if (!control) {
      await expect(this.page.getByTestId('graph-context-menu')).toBeVisible();
    }
  }

  /**
   * Zoom to 100% from the pane's context menu. The view centres on the current
   * central node when there is one, otherwise on its own centre.
   */
  async zoomTo100(): Promise<void> {
    await this.contextClickEmptyCanvas();
    await this.page.getByTestId('graph-context-menu').getByText('Zoom to 100%', { exact: true }).click();
    await this.waitForViewportStable();
  }

  /**
   * Draw a rubber-band selection box on the pane between two fractional points
   * of the canvas (Miro-style marquee). Relies on `selectionOnDrag` so a plain
   * left-drag on the pane selects instead of panning. The start point must be on
   * empty pane; callers typically place known nodes first (spreadTwoNodesForDrag).
   */
  async dragSelectionBox(
    fromXFrac: number,
    fromYFrac: number,
    toXFrac: number,
    toYFrac: number,
  ): Promise<void> {
    await this.waitForViewportStable();
    const box = await this.graphCanvas.boundingBox();
    if (!box) throw new Error('Cannot get canvas bounding box');
    let fx = box.x + box.width * fromXFrac;
    let fy = box.y + box.height * fromYFrac;
    const tx = box.x + box.width * toXFrac;
    const ty = box.y + box.height * toYFrac;

    // Guard: the marquee must START on empty pane (a left-drag that begins on a
    // node would drag the node instead). If the requested start sits on a node or
    // control, scan outward for a nearby point that is the bare pane.
    const startPoint = await this.page.evaluate(
      ({ x, y }) => {
        const isPane = (px: number, py: number) => {
          const el = document.elementFromPoint(px, py);
          return !!el && el.classList?.contains('react-flow__pane');
        };
        if (isPane(x, y)) return { x, y };
        for (let r = 12; r <= 160; r += 12) {
          for (const [dx, dy] of [[0, -r], [r, 0], [0, r], [-r, 0], [r, r], [-r, r], [r, -r], [-r, -r]]) {
            if (isPane(x + dx, y + dy)) return { x: x + dx, y: y + dy };
          }
        }
        return null;
      },
      { x: fx, y: fy },
    );
    if (!startPoint) throw new Error('Could not find an empty pane point to start the marquee');
    fx = startPoint.x;
    fy = startPoint.y;

    await this.page.mouse.move(fx, fy);
    await this.page.mouse.down();
    // Intermediate moves so React Flow registers a selection drag, not a click.
    await this.page.mouse.move(fx + (tx - fx) / 2, fy + (ty - fy) / 2, { steps: 10 });
    await this.page.mouse.move(tx, ty, { steps: 10 });
    ;
    await this.page.mouse.up();
    ;
  }

  /**
   * Click empty space *inside* the selection's bounds (the union of the selected
   * nodes' rectangles) but NOT on any node. Miro-style this must clear the
   * selection just like clicking bare canvas (#17) — the NodesSelection overlay
   * is hidden after a marquee, so the click lands on the pane directly. Scans
   * the selection bounds for a point that is bare pane before clicking it.
   */
  async clickSelectionOverlayGap(): Promise<void> {
    const point = await this.page.evaluate(() => {
      const selected = Array.from(document.querySelectorAll('.react-flow__node.selected'));
      if (selected.length === 0) return null;
      const rects = selected.map((n) => n.getBoundingClientRect());
      const rb = {
        left: Math.min(...rects.map((r) => r.left)),
        top: Math.min(...rects.map((r) => r.top)),
        right: Math.max(...rects.map((r) => r.right)),
        bottom: Math.max(...rects.map((r) => r.bottom)),
      };
      const width = rb.right - rb.left;
      const height = rb.bottom - rb.top;
      const isPane = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y);
        return !!el && el.classList?.contains('react-flow__pane');
      };
      // Scan the selection bounds (centre row first) for a bare-pane point.
      for (const fy of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        for (let fx = 0.1; fx <= 0.9; fx += 0.05) {
          const x = rb.left + width * fx;
          const y = rb.top + height * fy;
          if (isPane(x, y)) return { x, y };
        }
      }
      return null;
    });
    if (!point) throw new Error('No empty pane point found inside the selection bounds');
    await this.page.mouse.click(point.x, point.y);
    ;
  }

  /**
   * Count nodes currently marked selected by React Flow (`.selected` class).
   */
  async getSelectedNodeCount(): Promise<number> {
    return this.page.locator('.react-flow__node.selected').count();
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
      return window.graphRecords.readGraphRecord(entity);
    }, entityId);
  }

  /**
   * Get position from Y.js entity.
   */
  async getYjsEntityPosition(entityId: string): Promise<{ x: number; y: number } | null> {
    const entity = await this.getYjsEntity(entityId) as {
      position_x?: number;
      position_y?: number;
    } | null;

    if (typeof entity?.position_x === 'number' && typeof entity?.position_y === 'number') {
      return { x: entity.position_x, y: entity.position_y };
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

  // ─────────────────────────────────────────────────
  // Handle interaction helpers (for connectable-node-handles)
  // ─────────────────────────────────────────────────

  /**
   * Get source handles on a node (type="source").
   * React Flow renders handles as elements with class `.react-flow__handle-source`.
   */
  getSourceHandles(node: Locator): Locator {
    return node.locator('.react-flow__handle.source');
  }

  /**
   * Get target handles on a node (type="target").
   */
  getTargetHandles(node: Locator): Locator {
    return node.locator('.react-flow__handle.target');
  }

  /**
   * Get a specific source handle by position ID (top, right, bottom, left).
   */
  getSourceHandle(node: Locator, position: string): Locator {
    return node.locator(`.react-flow__handle.source[data-handleid="${position}"]`);
  }

  /**
   * Get a specific target handle by position ID (target-top, target-right, etc.).
   */
  getTargetHandle(node: Locator, position: string): Locator {
    return node.locator(`.react-flow__handle.target[data-handleid="${position}"]`);
  }

  /**
   * Get the first node on the canvas.
   */
  getFirstNode(): Locator {
    return this.page.locator('.react-flow__node').first();
  }

  /**
   * Get the second node on the canvas.
   */
  getSecondNode(): Locator {
    return this.page.locator('.react-flow__node').nth(1);
  }

  /**
   * Hover over a node's center to trigger handle visibility.
   */
  async hoverNode(node: Locator): Promise<void> {
    await node.waitFor({ state: 'visible' });
    const box = await node.boundingBox();
    if (!box) throw new Error('Cannot get node bounding box for hover');
    await this.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Give time for CSS hover transition to start
    ;
  }

  /**
   * Move mouse to an empty area of the canvas (away from all nodes).
   */
  async moveMouseToEmptyArea(): Promise<void> {
    const canvasBox = await this.graphCanvas.boundingBox();
    if (!canvasBox) throw new Error('Cannot get canvas bounding box');
    // Move to top-left corner of canvas, which should be empty
    await this.page.mouse.move(canvasBox.x + 10, canvasBox.y + 10);
    ;
  }

  /**
   * Check if handle opacity is effectively 0 (hidden).
   */
  async isHandleHidden(handle: Locator): Promise<boolean> {
    return handle.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return parseFloat(style.opacity) < 0.01;
    });
  }

  /**
   * Check if handle opacity is > 0 (visible).
   */
  async isHandleVisible(handle: Locator): Promise<boolean> {
    return handle.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return parseFloat(style.opacity) > 0.01;
    });
  }

  /**
   * Get the viewport-relative center of a handle element using evaluate.
   * More reliable than boundingBox() for tiny elements with CSS transforms.
   */
  private async getHandleCenter(handle: Locator): Promise<{ x: number; y: number }> {
    return handle.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
  }

  /**
   * Collect rendered node geometry (id + viewport rect) for every node.
   */
  private async getNodeRects(): Promise<
    Array<{ id: string; x: number; y: number; w: number; h: number }>
  > {
    return this.page.evaluate(() =>
      Array.from(document.querySelectorAll('.react-flow__node'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.getAttribute('data-id') ?? '',
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
          };
        })
        .filter((n) => n.id),
    );
  }

  /**
   * Return the data-ids of "isolated" nodes: nodes whose centre lies inside a
   * margin-inset safe rectangle of the viewport AND whose bounding box does
   * not overlap any other node.
   *
   * After the auto-layout runs, fcose tends to cluster many nodes into a dense
   * overlapping pile while pushing a few outliers to the edges. A handle drag
   * that targets an overlapping node is ambiguous — whichever node is topmost
   * in z-order (not the one we addressed) receives the drop — so edge-creation
   * tests connect the wrong pair. Restricting selection to non-overlapping,
   * on-screen nodes makes position-based drags land on the intended node.
   */
  async getIsolatedInViewportNodeIds(margin = 90): Promise<string[]> {
    const canvasBox = await this.graphCanvas.boundingBox();
    if (!canvasBox) throw new Error('Cannot get canvas bounding box');
    const rects = await this.getNodeRects();

    const safe = {
      left: canvasBox.x + margin,
      right: canvasBox.x + canvasBox.width - margin,
      top: canvasBox.y + margin,
      bottom: canvasBox.y + canvasBox.height - margin,
    };

    const overlaps = (
      a: { x: number; y: number; w: number; h: number },
      b: { x: number; y: number; w: number; h: number },
    ): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    return rects
      .filter((n) => {
        const cx = n.x + n.w / 2;
        const cy = n.y + n.h / 2;
        const inView = cx >= safe.left && cx <= safe.right && cy >= safe.top && cy <= safe.bottom;
        if (!inView) return false;
        // Reject if any *other* node overlaps this one.
        return !rects.some((other) => other.id !== n.id && overlaps(n, other));
      })
      .map((n) => n.id);
  }

  /**
   * Resolve two isolated, on-screen nodes whose handles are unambiguously
   * reachable. Falls back to DOM order if fewer than two qualify.
   */
  async getTwoInteractableNodes(): Promise<{ first: Locator; second: Locator; firstId: string; secondId: string }> {
    const ids = await this.getIsolatedInViewportNodeIds();
    if (ids.length >= 2) {
      return {
        first: this.getNodeById(ids[0]),
        second: this.getNodeById(ids[1]),
        firstId: ids[0],
        secondId: ids[1],
      };
    }
    // Fallback: DOM order (pre-layout / degenerate cases).
    const firstId = (await this.getFirstNode().getAttribute('data-id')) ?? '';
    const secondId = (await this.getSecondNode().getAttribute('data-id')) ?? '';
    return {
      first: this.getFirstNode(),
      second: this.getSecondNode(),
      firstId,
      secondId,
    };
  }

  /**
   * Resolve a single isolated, on-screen node whose handle is reachable.
   * Falls back to DOM order if none qualifies.
   */
  async getInteractableNode(): Promise<{ node: Locator; id: string }> {
    const ids = await this.getIsolatedInViewportNodeIds();
    if (ids.length >= 1) {
      return { node: this.getNodeById(ids[0]), id: ids[0] };
    }
    const id = (await this.getFirstNode().getAttribute('data-id')) ?? '';
    return { node: this.getFirstNode(), id };
  }

  /**
   * Wait until the auto-seeded fcose layout has finished. It runs async via
   * requestAnimationFrame after Y.js sync and would OVERWRITE any positions we
   * write before it completes, so deterministic placement must gate on it.
   */
  async waitForAutoLayoutSettled(timeout = 15000): Promise<void> {
    await expect
      .poll(
        async () =>
          this.page.evaluate(() => {
            // @ts-expect-error - exposed by App.jsx
            const m = window.__layoutMetrics;
            if (!m) return false;
            if (m.isAnimating) return false;
            const completed =
              m.lastLayoutCompletedSource === 'auto-seeded' || Boolean(m.autoFcoseCompletedAt);
            if (completed) return true;
            // Fallback: layout effectively done if nodes already distinct.
            const nodes = Array.from(document.querySelectorAll('.react-flow__node'));
            if (nodes.length < 2) return false;
            const positions = new Set(
              nodes.map((n) => {
                const r = n.getBoundingClientRect();
                return `${Math.round(r.x)},${Math.round(r.y)}`;
              }),
            );
            return positions.size >= 2;
          }),
        { timeout, message: 'Auto-seeded layout did not complete in time' },
      )
      .toBe(true);
  }

  /**
   * Deterministically isolate two nodes for a handle drag: place the two chosen
   * nodes at two well-separated on-screen points and move every OTHER node out
   * of the visible canvas so it cannot overlap the test nodes or intercept the
   * drag. Positions are written into the Y.js `entities` map (entities are
   * plain objects, the shape the app's binding writes).
   *
   * This makes position-based handle drags fully deterministic regardless of
   * the (non-deterministic) auto-layout. Other nodes are moved just off the
   * left edge — far enough to clear the viewport, close enough that their
   * connecting edges don't streak across the drop zone.
   *
   * @returns the IDs of the two isolated nodes (source, target)
   */
  async spreadTwoNodesForDrag(): Promise<{ firstId: string; secondId: string }> {
    const canvasBox = await this.graphCanvas.boundingBox();
    if (!canvasBox) throw new Error('Cannot get canvas bounding box');

    // Gate on the auto-layout so it cannot clobber the positions we write.
    await this.waitForAutoLayoutSettled();

    const allIds = await this.page.evaluate(() =>
      Array.from(document.querySelectorAll('.react-flow__node'))
        .map((el) => el.getAttribute('data-id'))
        .filter((id): id is string => Boolean(id)),
    );
    if (allIds.length < 2) throw new Error('Need at least two nodes to place for drag');
    const [firstId, secondId] = allIds;

    // Two well-separated on-screen points (left third, right third).
    const leftScreen = { x: canvasBox.x + canvasBox.width * 0.3, y: canvasBox.y + canvasBox.height * 0.45 };
    const rightScreen = { x: canvasBox.x + canvasBox.width * 0.7, y: canvasBox.y + canvasBox.height * 0.45 };

    await this.page.evaluate(
      ({ firstNodeId, secondNodeId, left, right, canvas, canvasW, canvasH }) => {
        // @ts-expect-error - window.ydoc exposed by the app
        const ydoc = window.ydoc;
        if (!ydoc) throw new Error('ydoc not available');
        const entitiesMap = ydoc.getMap('entities');

        const viewportEl = document.querySelector('.react-flow__viewport');
        const transform = viewportEl ? window.getComputedStyle(viewportEl).transform : 'none';
        let zoom = 1;
        let tx = 0;
        let ty = 0;
        const mm = transform.match(/matrix\(([^)]+)\)/);
        if (mm) {
          const parts = mm[1].split(',').map((s) => parseFloat(s.trim()));
          zoom = parts[0] || 1;
          tx = parts[4] || 0;
          ty = parts[5] || 0;
        }
        const toFlow = (screen: { x: number; y: number }) => ({
          x: (screen.x - canvas.x - tx) / zoom,
          y: (screen.y - canvas.y - ty) / zoom,
        });

        const setPos = (id: string, x: number, y: number) => {
          const existing = entitiesMap.get(id);
          if (!existing || !window.graphRecords.setGraphPosition(existing, { x, y })) {
            throw new Error(`Could not position graph entity ${id}`);
          }
        };

        // Stash other nodes just past the LEFT edge of the viewport, stacked in
        // a vertical column. Off-screen (so they can't intercept the drop) but
        // close enough that their edges don't streak across the drop zone.
        const offX = toFlow({ x: canvas.x - 600, y: canvas.y }).x;
        let row = 0;
        for (const [key] of entitiesMap) {
          if (key === firstNodeId || key === secondNodeId) continue;
          const offY = toFlow({ x: canvas.x, y: canvas.y + 40 + row * 30 }).y;
          setPos(key, offX, offY);
          row += 1;
        }

        const lf = toFlow(left);
        const rf = toFlow(right);
        setPos(firstNodeId, lf.x, lf.y);
        setPos(secondNodeId, rf.x, rf.y);
      },
      {
        firstNodeId: firstId,
        secondNodeId: secondId,
        left: leftScreen,
        right: rightScreen,
        canvas: { x: canvasBox.x, y: canvasBox.y },
        canvasW: canvasBox.width,
        canvasH: canvasBox.height,
      },
    );

    // Wait until the two nodes render near their targets, separated, unobstructed.
    await expect
      .poll(
        async () => {
          const rects = await this.getNodeRects();
          const a = rects.find((r) => r.id === firstId);
          const b = rects.find((r) => r.id === secondId);
          if (!a || !b) return false;
          const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
          const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
          const near = (c: { x: number; y: number }, t: { x: number; y: number }) =>
            Math.abs(c.x - t.x) < 90 && Math.abs(c.y - t.y) < 90;
          const overlaps = (
            p: { x: number; y: number; w: number; h: number },
            q: { x: number; y: number; w: number; h: number },
          ) => p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.h && p.y + p.h > q.y;
          const aClear = !rects.some((r) => r.id !== firstId && overlaps(a, r));
          const bClear = !rects.some((r) => r.id !== secondId && overlaps(b, r));
          return near(ac, leftScreen) && near(bc, rightScreen) && aClear && bClear;
        },
        { timeout: 8000, message: 'Test nodes did not settle into clear, separated positions' },
      )
      .toBe(true);

    return { firstId, secondId };
  }

  /**
   * Press at the centre of source handle `fromHandleId` of `fromNode`, drag, and release at the centre of target
   * handle `toHandleId` of `toNode`. A card paints each target handle over the source handle of the same side, so
   * the press grabs the target handle there (see CustomNode.jsx); the arrow's direction follows from that.
   *
   * Uses a combination of hover (to trigger group-hover CSS) and
   * low-level mouse API to simulate the drag sequence React Flow expects.
   */
  async dragHandleToHandle(
    fromNode: Locator,
    fromHandleId: string,
    toNode: Locator,
    toHandleId: string
  ): Promise<void> {
    // Step 1: Hover source node to make handles visible (group-hover CSS)
    await this.hoverNode(fromNode);

    // Step 2: Get source handle center via evaluate (reliable for tiny elements)
    const srcHandle = this.getSourceHandle(fromNode, fromHandleId);
    await srcHandle.waitFor({ state: 'attached' });
    const srcCenter = await this.getHandleCenter(srcHandle);

    // Step 3: Move to handle, press, and start dragging
    await this.page.mouse.move(srcCenter.x, srcCenter.y);
    ;
    await this.page.mouse.down();
    ;

    // Step 4: Drag towards target node center (intermediate movement)
    const tgtNodeBox = await toNode.boundingBox();
    if (!tgtNodeBox) throw new Error('Target node has no bounding box');
    const tgtNodeCenterX = tgtNodeBox.x + tgtNodeBox.width / 2;
    const tgtNodeCenterY = tgtNodeBox.y + tgtNodeBox.height / 2;
    await this.page.mouse.move(tgtNodeCenterX, tgtNodeCenterY, { steps: 15 });
    ;

    // Step 5: Get target handle center and move precisely to it
    const tgtHandle = this.getTargetHandle(toNode, toHandleId);
    const tgtCenter = await this.getHandleCenter(tgtHandle);
    await this.page.mouse.move(tgtCenter.x, tgtCenter.y, { steps: 5 });
    ;

    // Step 6: Release on the target handle
    await this.page.mouse.up();
    ;
  }

  /**
   * Drag from a source handle to the same node's target handle (self-connection attempt).
   */
  async dragHandleToSameNode(
    node: Locator,
    sourceHandleId: string,
    targetHandleId: string
  ): Promise<void> {
    await this.hoverNode(node);

    const srcHandle = this.getSourceHandle(node, sourceHandleId);
    await srcHandle.waitFor({ state: 'attached' });
    const srcCenter = await this.getHandleCenter(srcHandle);

    await this.page.mouse.move(srcCenter.x, srcCenter.y);
    ;
    await this.page.mouse.down();
    ;

    const tgtHandle = this.getTargetHandle(node, targetHandleId);
    const tgtCenter = await this.getHandleCenter(tgtHandle);

    await this.page.mouse.move(tgtCenter.x, tgtCenter.y, { steps: 10 });
    ;
    await this.page.mouse.up();
    ;
  }

  /**
   * Start dragging from a source handle but don't release (for preview line tests).
   * Returns the starting coordinates so tests can verify node didn't move.
   */
  async startDragFromHandle(
    node: Locator,
    handleId: string
  ): Promise<{ startX: number; startY: number }> {
    await this.hoverNode(node);

    const handle = this.getSourceHandle(node, handleId);
    await handle.waitFor({ state: 'attached' });
    const center = await this.getHandleCenter(handle);

    await this.page.mouse.move(center.x, center.y);
    ;
    await this.page.mouse.down();
    ;

    // Drag away from handle to initiate the connection line
    await this.page.mouse.move(center.x + 60, center.y + 60, { steps: 10 });
    ;

    return { startX: center.x, startY: center.y };
  }

  /**
   * Release the mouse at the current position (end a drag).
   */
  async releaseDrag(): Promise<void> {
    await this.page.mouse.up();
    ;
  }

  /**
   * Drag from a source handle to an empty area of the canvas.
   */
  async dragHandleToEmpty(
    node: Locator,
    sourceHandleId: string
  ): Promise<{ x: number; y: number; startedAt: number; targetIsPane: boolean }> {
    await this.hoverNode(node);

    const srcHandle = this.getSourceHandle(node, sourceHandleId);
    await srcHandle.waitFor({ state: 'attached' });
    const srcCenter = await this.getHandleCenter(srcHandle);
    const startedAt = await this.page.evaluate(() => {
      // @ts-expect-error - App.jsx exposes the last connection-end event.
      delete window.__lastConnectEnd;
      return Date.now();
    });

    await this.page.mouse.move(srcCenter.x, srcCenter.y);
    ;
    await this.page.mouse.down();
    ;

    // Choose a hit-tested pane point rather than assuming a canvas corner is empty.
    const pane = this.graphCanvas.locator('.react-flow__pane');
    const drop = await pane.evaluate((el) => {
      const box = el.getBoundingClientRect();
      for (let row = 1; row < 10; row += 1) {
        for (let column = 1; column < 10; column += 1) {
          const x = Math.round(box.left + box.width * column / 10);
          const y = Math.round(box.top + box.height * row / 10);
          if (document.elementFromPoint(x, y) === el) return { x, y };
        }
      }
      throw new Error('No empty React Flow pane point is available for the handle drop');
    });
    await this.page.mouse.move(drop.x, drop.y, { steps: 15 });
    const targetIsPane = await pane.evaluate((el, point) => (
      document.elementFromPoint(point.x, point.y) === el
    ), drop);
    if (!targetIsPane) throw new Error('The handle drop target is no longer the empty React Flow pane');
    await this.page.mouse.up();
    return { ...drop, startedAt, targetIsPane };
  }

  /**
   * Get the current number of edges in Y.js.
   */
  async getYjsEdgeCount(): Promise<number> {
    return this.page.evaluate(() => {
      // @ts-expect-error - window.ydoc is exposed by the app
      if (!window.ydoc) return 0;
      // @ts-expect-error - accessing Y.js API
      return window.ydoc.getMap('edges').size;
    });
  }

  /**
   * Get the current number of edges rendered in the DOM.
   */
  async getRenderedEdgeCount(): Promise<number> {
    return this.page.locator('.react-flow__edge').count();
  }

  async contextClickEdgeById(id: string): Promise<void> {
    await this.waitForViewportStable();
    const point = await this.page.getByTestId(`rf__edge-${id}`).evaluate((edge) => {
      const path = edge.querySelector<SVGPathElement>('.react-flow__edge-interaction');
      const matrix = path?.getScreenCTM();
      if (!path || !matrix) return null;
      for (const fraction of [0.2, 0.35, 0.5, 0.65, 0.8]) {
        const position = path.getPointAtLength(path.getTotalLength() * fraction);
        const screen = new DOMPoint(position.x, position.y).matrixTransform(matrix);
        if (screen.x < 0 || screen.y < 0 || screen.x >= innerWidth || screen.y >= innerHeight) continue;
        if (document.elementFromPoint(screen.x, screen.y)?.closest('.react-flow__edge') === edge) {
          return { x: screen.x, y: screen.y };
        }
      }
      return null;
    });
    if (!point) throw new Error(`No exposed path point for arrow ${id}`);
    await this.page.mouse.click(point.x, point.y, { button: 'right' });
  }

  /**
   * Check if an edge connection preview line is visible.
   * React Flow renders a `.react-flow__connection` element during handle drag.
   */
  async isConnectionPreviewVisible(): Promise<boolean> {
    return this.page.locator('.react-flow__connection path').evaluateAll((paths) => paths.some((path) => {
      if (!(path instanceof SVGGeometryElement) || path.getTotalLength() <= 0) return false;
      const box = path.getBoundingClientRect();
      if ((box.width <= 0 && box.height <= 0) || box.right <= 0 || box.bottom <= 0
        || box.left >= window.innerWidth || box.top >= window.innerHeight) return false;
      for (let element: Element | null = path; element; element = element.parentElement) {
        const style = window.getComputedStyle(element);
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) <= 0) return false;
      }
      const style = window.getComputedStyle(path);
      const stroke = style.stroke;
      const alpha = stroke.includes('/')
        ? stroke.match(/\/\s*([\d.]+)%?\s*\)$/)
        : stroke.startsWith('rgba(') ? stroke.match(/,\s*([\d.]+)\s*\)$/) : null;
      return stroke !== 'none' && stroke !== 'transparent'
        && (!alpha || Number(alpha[1]) > 0)
        && parseFloat(style.strokeWidth) > 0 && Number(style.strokeOpacity) > 0;
    }));
  }

  /**
   * Get the node IDs of the first and second nodes.
   */
  async getFirstTwoNodeIds(): Promise<{ firstId: string; secondId: string }> {
    const firstId = await this.getFirstNode().getAttribute('data-id');
    const secondId = await this.getSecondNode().getAttribute('data-id');
    if (!firstId || !secondId) throw new Error('Could not get node IDs');
    return { firstId, secondId };
  }

  // ── Search box and filter ──────────────────────────────────────────────

  get searchHandle(): Locator {
    return this.page.getByTestId('search-handle');
  }

  async openSearchPanel(): Promise<void> {
    if (await this.searchHandle.getAttribute('aria-expanded') !== 'true') await this.searchHandle.click();
    await expect(this.searchInput).toBeVisible();
  }

  /** The query box inside Search. */
  get searchBox(): Locator {
    return this.page.getByTestId('search-box');
  }

  get searchInput(): Locator {
    return this.searchBox.getByRole('combobox', { name: 'Search or filter the map' });
  }

  get filterRow(): Locator {
    return this.page.getByTestId('filter-row');
  }

  get filterChips(): Locator {
    return this.page.getByTestId('filter-chip');
  }

  /** "N of M shown", optionally followed by the held count. */
  get filterCount(): Locator {
    return this.page.getByTestId('filter-count');
  }

  /** A search result that opens a concept, found by its title. */
  getConceptSuggestion(title: string): Locator {
    return this.page.getByRole('list', { name: /^(Matches|Similar titles)$/ })
      .getByRole('button').filter({ has: this.page.getByText(title, { exact: true }) });
  }

  /**
   * Type a query into the search box and press Shift+Enter, which adds the
   * query's terms to the filter and empties the draft.
   */
  async showOnly(query: string): Promise<void> {
    await this.openSearchPanel();
    await this.searchInput.fill(query);
    await this.searchInput.press('Shift+Enter');
    await expect(this.filterRow).toBeVisible();
    // The terms leave the draft once they are part of the filter.
    await expect(this.searchInput).toHaveValue('');
    await expect(this.page.getByTestId('draft-chip')).toHaveCount(0);
  }

  /** The "Clear" action of the filter row. */
  async clearFilter(): Promise<void> {
    await this.openSearchPanel();
    if (await this.searchInput.getAttribute('aria-expanded') === 'true') await this.searchInput.press('Escape');
    await this.filterRow.getByRole('button', { name: 'Clear', exact: true }).click();
  }

  /** The message in the middle of the map when the filter leaves nothing to draw. */
  get filterEmptyNotice(): Locator {
    return this.page.getByTestId('filter-empty');
  }

  /** The titles of the concepts the canvas draws, sorted. */
  async getRenderedConceptTitles(): Promise<string[]> {
    return await this.page.evaluate(() => Array.from(
      document.querySelectorAll('.react-flow__node [data-testid="node-title"]'),
    ).map((title) => (title.textContent ?? '').trim()).sort());
  }

  /** The `filter` query parameter of the current address, or null when it has none. */
  getFilterParam(): string | null {
    return new URL(this.page.url()).searchParams.get('filter');
  }
}
