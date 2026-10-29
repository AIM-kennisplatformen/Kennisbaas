import { Page, Locator, expect } from '@playwright/test';
import type { WorkspaceEntry } from '../support/test-workspace';
import { redactCredentials, redactDiagnosticUrl } from '../support/logging';
import {
  CONNECTION_PREVIEW,
  EXACT_VIEWPORT,
  GRAPH_CANVAS,
  GRAPH_CANVAS_READY,
  GRAPH_NODE,
  GRAPH_PANE,
  SELECTED_GRAPH_NODE,
  SELECTION_BOX,
  SOURCE_HANDLE,
  TARGET_HANDLE,
  findEmptyCanvasPoint,
  fractionGridPoints,
  getRenderedEdgeCount,
  getViewport,
  graphNodeSelector,
  isPaneAt,
  sourceHandleSelector,
  targetHandleSelector,
  waitForStableViewport,
  type ScreenPoint,
} from '../support/graph-helpers';

/**
 * Page Object for the knowledge graph canvas (`GraphCanvas`, AntV G6).
 *
 * This class encapsulates all interactions with the graph UI,
 * providing a clean API for step definitions to use.
 *
 * Key features:
 * - Locators for graph elements (canvas root, node hosts, handles); edges have
 *   no DOM and are read from `window.__graph` (see support/graph-helpers.ts)
 * - Pointer simulation through the `page.mouse` API with intermediate moves
 * - Empty-canvas hit testing that also avoids edges drawn on the canvas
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

    // The GraphCanvas root (plans/g6-port-contract.md §6).
    this.graphCanvas = page.locator(GRAPH_CANVAS);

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
    if (!this.kbSlug) {
      throw new Error('GraphPage has no provisioned knowledgebase workspace. Call setWorkspace() first.');
    }
    await this.page.goto(`/kb/${encodeURIComponent(this.kbSlug)}`);
  }

  setWorkspace(entry: WorkspaceEntry): void {
    this.kbSlug = entry.knowledgebase.slug;
    this.kbId = entry.knowledgebase.kbId;
    this.kbName = entry.knowledgebase.name;
    this.teamId = entry.team?.teamId || '';
    this.teamName = entry.team?.name || 'Administrator access';
    this.userToken = entry.userToken;
    this.kbToken = entry.kbToken;
  }

  /**
   * Wait for the graph to finish loading: Y.js synced with entities, the
   * GraphCanvas root reports its first completed draw, and a node card exists.
   */
  async waitForGraphLoaded(timeoutMs = 30_000): Promise<void> {
    try {
      await this.page.waitForFunction(({ readySelector, nodeSelector }) => {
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
          && document.querySelector(readySelector) !== null
          && document.querySelector(nodeSelector) !== null;
      }, { readySelector: GRAPH_CANVAS_READY, nodeSelector: GRAPH_NODE }, { timeout: timeoutMs });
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
      const browserState = await this.page.evaluate(({ kbSlug, canvasSelector, nodeSelector }) => {
        // @ts-expect-error - provider is intentionally exposed for E2E diagnostics.
        const provider = window.yjsProvider ?? null;
        // @ts-expect-error - startup state is intentionally exposed for E2E diagnostics.
        const startup = window.yjsStartup ?? null;
        // @ts-expect-error - Y.Doc is intentionally exposed for E2E diagnostics.
        const ydoc = window.ydoc ?? null;
        let entityIdsCount = 0;
        let entitiesMapSize = 0;
        if (ydoc) {
          entityIdsCount = ydoc.getArray('entityIds').length;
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
            graph: Boolean(document.querySelector(canvasSelector)),
            graphReady: document.querySelector(canvasSelector)?.getAttribute('data-graph-ready') === 'true',
            graphApiAttached: window.__graphApi?.isAttached() === true,
            renderedNodes: document.querySelectorAll(nodeSelector).length,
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
            entityIdsCount,
            entitiesMapSize,
          },
        };
      }, { kbSlug: this.kbSlug, canvasSelector: GRAPH_CANVAS, nodeSelector: GRAPH_NODE });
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
   * while nodes overlap, because the topmost card in z-order — not the DOM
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
          this.page.evaluate(({ min, nodeSelector }) => {
            const nodes = Array.from(
              document.querySelectorAll(nodeSelector),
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
          }, { min: minDistinct, nodeSelector: GRAPH_NODE }),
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
    return this.page.locator(GRAPH_NODE);
  }

  /**
   * Get a specific node by its visible label text.
   */
  getNodeByLabel(label: string): Locator {
    const exactTitle = this.page.getByTestId('node-title').getByText(label, { exact: true });
    return this.page.locator(GRAPH_NODE).filter({ has: exactTitle });
  }

  async resolveNodeUuidByTitle(label: string): Promise<string> {
    const matches = await this.page.evaluate((expectedLabel) => {
      const entities = window.ydoc?.getMap('entities');
      if (!entities) return [];
      return [...entities.entries()].flatMap(([uuid, value]) => {
        const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
        return entity?.label === expectedLabel ? [String(uuid)] : [];
      });
    }, label);
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one graph concept titled "${label}", found ${matches.length}`);
    }
    return matches[0];
  }

  /**
   * Get a node host by its ID (the data-id attribute).
   */
  getNodeById(id: string): Locator {
    return this.page.locator(graphNodeSelector(id));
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
   * Drag a node by a specified offset in screen pixels.
   *
   * CRITICAL: do not use Playwright's `dragTo()` for graph nodes. G6's
   * `drag-element` behaviour is driven by the pointer events the card
   * forwards; `dragTo()` sends a single move to the target element's centre
   * instead of a stepped drag by an offset.
   *
   * This method uses the low-level `page.mouse` API to:
   * 1. Move to the centre of the card body (`node-drag-handle`)
   * 2. Press mouse down
   * 3. Move incrementally (with steps) so every move fires a drag event
   * 4. Release mouse
   *
   * Screen deltas divide by the viewport zoom to give flow deltas; the zoom is
   * read from `window.__graphApi` before the drag.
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
    if (!Number.isFinite(zoom) || zoom <= 0) throw new Error(`Invalid graph zoom ${zoom}`);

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
   * Wait for the graph viewport to stop changing, so a focus animation does
   * not drift a node under a point between measuring and clicking. Reads
   * `window.__graphApi.getViewport()`; throws when it does not settle in time.
   */
  async waitForViewportStable(timeout = 3000): Promise<void> {
    await waitForStableViewport(this.page, {
      timeout,
      intervalMs: 120,
      requiredStableReads: 1,
      tolerance: EXACT_VIEWPORT,
      description: 'Graph viewport',
    });
  }

  /** The scan used for blank-canvas clicks: the area right of the detail panel. */
  private async blankCanvasScanPoints(): Promise<ScreenPoint[]> {
    const box = await this.graphCanvas.boundingBox();
    if (!box) throw new Error('Cannot get graph canvas bounding box');
    return fractionGridPoints(box, { from: 0.45, to: 0.9, step: 0.04 }, { from: 0.3, to: 0.85, step: 0.04 });
  }

  /**
   * Click an empty area of the canvas so the click lands on the bare canvas
   * (not a node card, an edge or its label, the detail panel, or a floating
   * control). Waits for the viewport to settle, then picks a point whose
   * neighbourhood is all pane (margin guard) and has nothing drawn around it,
   * so an animation/sub-pixel drift cannot put a node or edge under it.
   * (story 031 — clearing the CCN)
   */
  async clickEmptyCanvas(): Promise<void> {
    await this.waitForViewportStable();
    const point = await findEmptyCanvasPoint(this.page, await this.blankCanvasScanPoints(), { margin: 16 });
    if (!point) throw new Error('Could not find an empty pane region to click');
    await this.page.mouse.click(point.x, point.y);
  }

  async doubleClickCanvasAt(xRatio = 0.7, yRatio = 0.7): Promise<void> {
    await this.waitForViewportStable();
    const rect = await this.page.locator(GRAPH_PANE).boundingBox();
    if (!rect) throw new Error('Cannot get graph pane bounding box');
    const candidates: ScreenPoint[] = [{
      x: rect.x + rect.width * xRatio,
      y: rect.y + rect.height * yRatio,
    }];
    for (let y = rect.y + 80; y < rect.y + rect.height - 80; y += 60) {
      for (let x = rect.x + rect.width * 0.45; x < rect.x + rect.width - 80; x += 60) {
        candidates.push({ x, y });
      }
    }
    const point = await findEmptyCanvasPoint(this.page, candidates);
    if (!point) throw new Error('Could not find an empty pane region to double-click');
    await this.page.mouse.dblclick(point.x, point.y);
  }

  /**
   * Right-click an empty area of the canvas so the context menu opens on the
   * bare canvas (mirrors clickEmptyCanvas but with the secondary button).
   */
  async contextClickEmptyCanvas({ control = false } = {}): Promise<void> {
    await this.waitForViewportStable();
    const point = await findEmptyCanvasPoint(this.page, await this.blankCanvasScanPoints(), { margin: 16 });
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
   * Draw a rubber-band selection box on the canvas between two fractional
   * points of the canvas (Miro-style marquee). A plain left-drag on empty
   * canvas selects instead of panning (interaction matrix, contract §3). The
   * start point must be on empty canvas; callers typically place known nodes
   * first (spreadTwoNodesForDrag). The DOM marquee must be visible mid-drag,
   * which proves the gesture was a selection and not a pan or a node drag.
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
    const requested = { x: box.x + box.width * fromXFrac, y: box.y + box.height * fromYFrac };
    const tx = box.x + box.width * toXFrac;
    const ty = box.y + box.height * toYFrac;

    // Guard: the marquee must START on empty canvas (a left-drag that begins on
    // a node would drag the node, one on an edge would not start a marquee). If
    // the requested start is covered, scan outward for a nearby empty point.
    const candidates: ScreenPoint[] = [requested];
    for (let r = 12; r <= 160; r += 12) {
      for (const [dx, dy] of [[0, -r], [r, 0], [0, r], [-r, 0], [r, r], [-r, r], [r, -r], [-r, -r]]) {
        candidates.push({ x: requested.x + dx, y: requested.y + dy });
      }
    }
    const start = await findEmptyCanvasPoint(this.page, candidates);
    if (!start) throw new Error('Could not find an empty pane point to start the marquee');

    await this.page.mouse.move(start.x, start.y);
    await this.page.mouse.down();
    try {
      // Intermediate moves so the canvas registers a selection drag, not a click.
      await this.page.mouse.move(start.x + (tx - start.x) / 2, start.y + (ty - start.y) / 2, { steps: 10 });
      await expect(
        this.page.locator(SELECTION_BOX),
        'A plain left-drag on empty canvas must draw the selection marquee',
      ).toBeVisible();
      await this.page.mouse.move(tx, ty, { steps: 10 });
    } finally {
      await this.page.mouse.up();
    }
  }

  /**
   * Click empty canvas *inside* the selection's bounds (the union of the
   * selected nodes' rectangles) but NOT on any node, edge or edge label.
   * Miro-style this must clear the selection just like clicking bare canvas
   * (#17). React Flow drew a NodesSelection rectangle over that area; the G6
   * canvas has none (contract §6), so the gap is plain canvas and the click is
   * a canvas click at a point between the selected cards.
   */
  async clickSelectionOverlayGap(): Promise<void> {
    const rects = await this.page.locator(SELECTED_GRAPH_NODE).evaluateAll((nodes) => nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    }));
    if (rects.length === 0) throw new Error('No selected nodes: there is no selection to click inside');
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const width = Math.max(...rects.map((r) => r.right)) - left;
    const height = Math.max(...rects.map((r) => r.bottom)) - top;
    // Scan the selection bounds (centre row first) for an empty canvas point.
    const candidates: ScreenPoint[] = [];
    for (const fy of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      for (let fx = 0.1; fx <= 0.9; fx += 0.05) {
        candidates.push({ x: left + width * fx, y: top + height * fy });
      }
    }
    const point = await findEmptyCanvasPoint(this.page, candidates);
    if (!point) throw new Error('No empty pane point found inside the selection bounds');
    await this.page.mouse.click(point.x, point.y);
  }

  /**
   * Count node hosts currently marked selected (`data-selected="true"`).
   */
  async getSelectedNodeCount(): Promise<number> {
    return this.page.locator(SELECTED_GRAPH_NODE).count();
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
   * Get the node's rendered position in flow coordinates: the host's on-screen
   * top-left corner converted with `window.__graphApi.screenToFlowPosition`.
   * This observes what G6 actually draws, so it also catches a renderer-only
   * move that never reached the model.
   */
  async getNodePosition(node: Locator): Promise<{ x: number; y: number }> {
    await node.waitFor({ state: 'attached' });
    return node.evaluate((element) => {
      const api = window.__graphApi;
      if (!api?.isAttached()) {
        throw new Error('window.__graphApi is not attached; cannot convert the node position to flow coordinates');
      }
      const rect = element.getBoundingClientRect();
      return api.screenToFlowPosition({ x: rect.left, y: rect.top });
    });
  }

  // ─────────────────────────────────────────────────
  // Handle interaction helpers (for connectable-node-handles)
  // ─────────────────────────────────────────────────

  /**
   * Get source handles on a node (`[data-handle][data-handle-type="source"]`).
   */
  getSourceHandles(node: Locator): Locator {
    return node.locator(SOURCE_HANDLE);
  }

  /**
   * Get target handles on a node (`[data-handle][data-handle-type="target"]`).
   */
  getTargetHandles(node: Locator): Locator {
    return node.locator(TARGET_HANDLE);
  }

  /**
   * Get a specific source handle by position ID (top, right, bottom, left).
   */
  getSourceHandle(node: Locator, position: string): Locator {
    return node.locator(sourceHandleSelector(position));
  }

  /**
   * Get a specific target handle by position ID (target-top, target-right, etc.).
   */
  getTargetHandle(node: Locator, position: string): Locator {
    return node.locator(targetHandleSelector(position));
  }

  /**
   * Get the first node on the canvas.
   */
  getFirstNode(): Locator {
    return this.page.locator(GRAPH_NODE).first();
  }

  /**
   * Get the second node on the canvas.
   */
  getSecondNode(): Locator {
    return this.page.locator(GRAPH_NODE).nth(1);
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
    return this.page.evaluate((nodeSelector) =>
      Array.from(document.querySelectorAll(nodeSelector))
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
    GRAPH_NODE);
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
          this.page.evaluate((nodeSelector) => {
            // @ts-expect-error - exposed by App.jsx
            const m = window.__layoutMetrics;
            if (!m) return false;
            if (m.isAnimating) return false;
            const completed =
              m.lastLayoutCompletedSource === 'auto-seeded' || Boolean(m.autoFcoseCompletedAt);
            if (completed) return true;
            // Fallback: layout effectively done if nodes already distinct.
            const nodes = Array.from(document.querySelectorAll(nodeSelector));
            if (nodes.length < 2) return false;
            const positions = new Set(
              nodes.map((n) => {
                const r = n.getBoundingClientRect();
                return `${Math.round(r.x)},${Math.round(r.y)}`;
              }),
            );
            return positions.size >= 2;
          }, GRAPH_NODE),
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

    const allIds = await this.page.evaluate((nodeSelector) =>
      Array.from(document.querySelectorAll(nodeSelector))
        .map((el) => el.getAttribute('data-id'))
        .filter((id): id is string => Boolean(id)),
    GRAPH_NODE);
    if (allIds.length < 2) throw new Error('Need at least two nodes to place for drag');
    const [firstId, secondId] = allIds;

    // Two well-separated on-screen points (left third, right third).
    const leftScreen = { x: canvasBox.x + canvasBox.width * 0.3, y: canvasBox.y + canvasBox.height * 0.45 };
    const rightScreen = { x: canvasBox.x + canvasBox.width * 0.7, y: canvasBox.y + canvasBox.height * 0.45 };

    await this.page.evaluate(
      ({ firstNodeId, secondNodeId, left, right, canvas }) => {
        // @ts-expect-error - window.ydoc exposed by the app
        const ydoc = window.ydoc;
        if (!ydoc) throw new Error('ydoc not available');
        const entitiesMap = ydoc.getMap('entities');

        // Client coordinates -> flow coordinates through the live G6 viewport.
        const api = window.__graphApi;
        if (!api?.isAttached()) throw new Error('window.__graphApi is not attached; cannot place nodes on screen');
        const toFlow = (screen: { x: number; y: number }) => api.screenToFlowPosition(screen);

        const setPos = (id: string, x: number, y: number) => {
          const existing = entitiesMap.get(id);
          if (!existing) return;
          entitiesMap.set(id, { ...existing, position_x: x, position_y: y });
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
   * Drag from a source handle on one node to a target handle on another node.
   *
   * Uses a combination of hover (to trigger group-hover CSS) and the
   * low-level mouse API, so the ConnectionLayer receives pointerdown on the
   * handle, a stream of pointermoves and a pointerup over the target card.
   */
  async dragHandleToHandle(
    sourceNode: Locator,
    sourceHandleId: string,
    targetNode: Locator,
    targetHandleId: string
  ): Promise<void> {
    // Step 1: Hover source node to make handles visible (group-hover CSS)
    await this.hoverNode(sourceNode);

    // Step 2: Get source handle center via evaluate (reliable for tiny elements)
    const srcHandle = this.getSourceHandle(sourceNode, sourceHandleId);
    await srcHandle.waitFor({ state: 'attached' });
    const srcCenter = await this.getHandleCenter(srcHandle);

    // Step 3: Move to handle, press, and start dragging
    await this.page.mouse.move(srcCenter.x, srcCenter.y);
    ;
    await this.page.mouse.down();
    ;

    // Step 4: Drag towards target node center (intermediate movement)
    const tgtNodeBox = await targetNode.boundingBox();
    if (!tgtNodeBox) throw new Error('Target node has no bounding box');
    const tgtNodeCenterX = tgtNodeBox.x + tgtNodeBox.width / 2;
    const tgtNodeCenterY = tgtNodeBox.y + tgtNodeBox.height / 2;
    await this.page.mouse.move(tgtNodeCenterX, tgtNodeCenterY, { steps: 15 });
    ;

    // Step 5: Get target handle center and move precisely to it
    const tgtHandle = this.getTargetHandle(targetNode, targetHandleId);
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

    // Choose a hit-tested empty canvas point rather than assuming a corner is empty.
    const paneBox = await this.page.locator(GRAPH_PANE).boundingBox();
    if (!paneBox) throw new Error('Cannot get graph pane bounding box');
    const candidates: ScreenPoint[] = [];
    for (let row = 1; row < 10; row += 1) {
      for (let column = 1; column < 10; column += 1) {
        candidates.push({
          x: Math.round(paneBox.x + paneBox.width * column / 10),
          y: Math.round(paneBox.y + paneBox.height * row / 10),
        });
      }
    }
    const drop = await findEmptyCanvasPoint(this.page, candidates);
    if (!drop) throw new Error('No empty graph canvas point is available for the handle drop');
    await this.page.mouse.move(drop.x, drop.y, { steps: 15 });
    const targetIsPane = await isPaneAt(this.page, drop);
    if (!targetIsPane) throw new Error('The handle drop target is no longer the empty graph canvas');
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
   * Get the current number of edges G6 renders. Edges have no DOM; this reads
   * `window.__graph.getEdgeData()` and throws when no graph is mounted.
   */
  async getRenderedEdgeCount(): Promise<number> {
    return getRenderedEdgeCount(this.page);
  }

  /**
   * Check if an edge connection preview line is visible. The ConnectionLayer
   * draws it in `<svg data-testid="connection-preview">` during a handle drag.
   */
  async isConnectionPreviewVisible(): Promise<boolean> {
    const lines = this.page.locator(CONNECTION_PREVIEW).locator('path, line, polyline');
    return lines.evaluateAll((paths) => paths.some((path) => {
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
}
