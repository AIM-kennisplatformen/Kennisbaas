/**
 * Imperative half of `GraphCanvas` (plans/g6-port-contract.md §3–§7): owns one
 * G6 `Graph`, the DOM gestures over it and the viewport.
 *
 * Why the gestures are DOM listeners and not G6 behaviours:
 * - Node cards are React DOM (html nodes). G6 forwards their pointer events
 *   with `offsetX/offsetY` of the innermost element, and its drag-and-drop
 *   plugin only starts a drag after 10 px *and* 100 ms. React Flow starts after
 *   1 px with no delay, and the e2e drag helper depends on that.
 * - G's synthetic `click` also fires after a drag; React Flow suppresses it.
 * - Selection is controlled from React (`node.selected`) and must round-trip
 *   through `onNodesChange`, so `click-select`/`brush-select` (which own the
 *   state) do not fit.
 * G6 is still used for what it is good at: drawing, hit-testing edges on the
 * canvas and the camera.
 */
import { BaseEdge, Graph, GraphEvent } from '@antv/g6';
import { registerFlowBezierEdge } from './flowBezierEdge';
import { createAppliedState, resolveNodeSize, syncGraphData } from './syncGraphData';
import {
  INFINITE_EXTENT,
  clamp,
  constrainViewport,
  flowRectFromScreenRect,
  getNodeIdsInsideRect,
  getRectsBounds,
  getViewportForBounds,
  interpolateViewport,
  panOnScrollDelta,
  viewportsEqual,
  wheelZoomFactor,
  zoomAroundPoint,
} from './viewportMath';

export const DEFAULT_MIN_ZOOM = 0.5;
export const DEFAULT_MAX_ZOOM = 2;
/** React Flow `nodeDragThreshold`: a press becomes a drag beyond 1 px. */
const NODE_DRAG_THRESHOLD = 1;
/** React Flow's `zoomIn`/`zoomOut` step. */
const ZOOM_STEP = 1.2;
/** Default fit for the `fitView` prop and `api.fitView()` in this app. */
const FIT_VIEW_PADDING = 0.1;
const FIT_VIEW_MAX_ZOOM = 1;

const noop = () => {};
/** React Flow's default viewport transition easing (cubic in-out). */
const defaultEase = (t) => ((t *= 2) <= 1 ? t * t * t : (t -= 2) * t * t + 2) / 2;

function isEditableTarget(target) {
  if (!target || target.nodeType !== 1) return false;
  const tag = target.nodeName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable || target.hasAttribute?.('contenteditable')) return true;
  return Boolean(target.closest?.('.nokey'));
}

function keyTarget(event) {
  return event.composedPath?.()[0] ?? event.target;
}

function swallow(result) {
  if (result && typeof result.catch === 'function') result.catch(noop);
}

/** Mouse buttons that pan when dragging empty canvas (React Flow `panOnDrag`). */
function panButtons(panOnDrag) {
  if (panOnDrag === true) return [0, 1, 2];
  if (Array.isArray(panOnDrag)) return panOnDrag;
  return panOnDrag === false ? [] : [1];
}

function normalizeExtent(extent) {
  if (!Array.isArray(extent) || extent.length !== 2) return INFINITE_EXTENT;
  return extent;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.root - the GraphCanvas root (focusable, position: relative)
 * @param {HTMLElement} options.surface - empty element G6 renders into
 * @param {HTMLElement} options.selectionLayer - element the marquee box is appended to
 * @param {ReturnType<import('./graphApi').createGraphApi>} options.api
 * @param {() => object} options.getProps - latest GraphCanvas props
 * @param {(id: string) => HTMLElement} options.getHost
 * @param {(id: string) => void} options.releaseHost
 * @param {(ready: boolean) => void} options.onReadyChange
 */
export function createCanvasController({ root, surface, selectionLayer, api, getProps, getHost, releaseHost, onReadyChange }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const isMac = /Mac/.test(win.navigator?.userAgent ?? '');

  let disposed = false;
  let ready = false;
  let latestNodes = [];
  let latestEdges = [];
  let nodesById = new Map();
  let edgesById = new Map();
  let prevNodes = null;
  let prevEdges = null;
  let applied = createAppliedState();
  const sizes = new Map();
  const draggingIds = new Set();
  const selectedEdgeIds = new Set();
  const hostState = new Map();
  const observedHosts = new Map();
  let forceEdges = false;
  let colorCache = new Map();
  let fontFamily = null;
  let transformDepth = 0;
  let lastViewport = null;
  /** The viewport last applied and the camera reading it produced (see readViewport). */
  let appliedViewport = null;
  let viewportAnimation = null;
  let gesture = null;
  let suppressClick = false;
  let spaceDown = false;
  let fitViewPending = Boolean(getProps().fitView);
  /** Positions a drag put on screen that the model has not answered yet. */
  let dragOverlay = null;
  /** For finished drags: the model node seen at drag end, per overlaid id. */
  const overlayBase = new Map();
  let drawing = null;
  let drawAgain = false;
  let selectionBox = null;
  let pane = null;

  // A fresh element per controller: G6 looks its HTML camera up by id inside
  // its container, so two graphs (StrictMode's remount, a pending destroy)
  // must never share one.
  const container = doc.createElement('div');
  container.className = 'graph-canvas__surface';
  surface.appendChild(container);

  registerFlowBezierEdge();
  const initialSize = rootSize();
  const initialProps = getProps();
  const graph = new Graph({
    container,
    width: initialSize.width,
    height: initialSize.height,
    autoResize: false,
    animation: false,
    zoomRange: [initialProps.minZoom ?? DEFAULT_MIN_ZOOM, initialProps.maxZoom ?? DEFAULT_MAX_ZOOM],
    behaviors: [],
    plugins: [],
    edge: {
      state: {
        // Keep the edge's own label and width; mark selection with a halo in
        // the edge colour (the light theme would bump the label to 14 px bold).
        selected: {
          lineWidth: (datum) => Number(datum.style?.lineWidth ?? 1) + 1,
          labelFontSize: (datum) => datum.style?.labelFontSize ?? 10,
          labelFontWeight: (datum) => datum.style?.labelFontWeight ?? 'normal',
          halo: true,
          haloStroke: (datum) => datum.style?.stroke,
          haloLineWidth: 8,
          haloStrokeOpacity: 0.2,
        },
      },
    },
  });

  // ---------------------------------------------------------------------------
  // geometry helpers
  // ---------------------------------------------------------------------------

  function rootSize() {
    return { width: Math.max(1, root.clientWidth || 0), height: Math.max(1, root.clientHeight || 0) };
  }

  function canvasSize() {
    const [width, height] = graph.getSize();
    return { width, height };
  }

  function paneRect() {
    return (pane ?? container).getBoundingClientRect();
  }

  function usable() {
    return ready && !disposed && !graph.destroyed;
  }

  function readCameraViewport() {
    const [x, y] = graph.getViewportByCanvas([0, 0]);
    return { x, y, zoom: graph.getZoom() };
  }

  /**
   * G's camera keeps its position in gl-matrix Float32Arrays, so reading the
   * viewport back from it is off by float32 rounding (~3e-5 px at zoom 0.1).
   * While the camera still holds exactly what the last apply produced, report
   * the requested numbers: exact round-trips, bit-stable repeated reads.
   */
  function readViewport() {
    if (!usable()) return { x: 0, y: 0, zoom: 1 };
    const camera = readCameraViewport();
    if (appliedViewport && viewportsEqual(appliedViewport.camera, camera, 0)) return { ...appliedViewport.viewport };
    return camera;
  }

  function screenToFlowPosition(point) {
    const rect = paneRect();
    const { x, y, zoom } = readViewport();
    return { x: (Number(point.x) - rect.left - x) / zoom, y: (Number(point.y) - rect.top - y) / zoom };
  }

  function flowToScreenPosition(point) {
    const rect = paneRect();
    const { x, y, zoom } = readViewport();
    return { x: Number(point.x) * zoom + x + rect.left, y: Number(point.y) * zoom + y + rect.top };
  }

  function nodeSize(node) {
    return resolveNodeSize(node, sizes.get(String(node.id)));
  }

  function nodeRect(node) {
    const position = dragOverlay?.get(String(node.id)) ?? node.position ?? { x: 0, y: 0 };
    return { id: String(node.id), x: Number(position.x), y: Number(position.y), ...nodeSize(node) };
  }

  // ---------------------------------------------------------------------------
  // colours and fonts (edges are canvas, so CSS custom properties must be
  // resolved before G6 sees them)
  // ---------------------------------------------------------------------------

  function resolveColor(value) {
    if (typeof value !== 'string' || !value.includes('var(')) return value;
    if (colorCache.has(value)) return colorCache.get(value);
    const match = /var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/.exec(value);
    let resolved = value;
    if (match) {
      const fromCss = win.getComputedStyle(root).getPropertyValue(match[1]).trim();
      resolved = fromCss || match[2]?.trim() || value;
    }
    colorCache.set(value, resolved);
    return resolved;
  }

  function currentFontFamily() {
    if (fontFamily == null) fontFamily = win.getComputedStyle(root).fontFamily || 'sans-serif';
    return fontFamily;
  }

  // ---------------------------------------------------------------------------
  // change emitters
  // ---------------------------------------------------------------------------

  function emitNodeChanges(changes) {
    if (changes.length) getProps().onNodesChange?.(changes);
  }

  function emitEdgeChanges(changes) {
    if (changes.length) getProps().onEdgesChange?.(changes);
  }

  function selectedModelNodes() {
    return latestNodes.filter((node) => node.selected);
  }

  function selectedEdgesList() {
    const ids = new Set(selectedEdgeIds);
    for (const edge of latestEdges) if (edge.selected === true) ids.add(String(edge.id));
    return latestEdges.filter((edge) => ids.has(String(edge.id)));
  }

  /** Deselects every selected edge (internal state + `onEdgesChange`). */
  function clearEdgeSelection() {
    if (!selectedEdgeIds.size) return [];
    const changes = [...selectedEdgeIds].map((id) => ({ id: edgesById.get(id)?.id ?? id, type: 'select', selected: false }));
    selectedEdgeIds.clear();
    return changes;
  }

  function deselectAll() {
    emitNodeChanges(selectedModelNodes().map((node) => ({ id: node.id, type: 'select', selected: false })));
    const edgeChanges = clearEdgeSelection();
    emitEdgeChanges(edgeChanges);
    if (edgeChanges.length) resync();
  }

  // ---------------------------------------------------------------------------
  // drawing
  // ---------------------------------------------------------------------------

  function scheduleDraw() {
    if (!usable()) return Promise.resolve();
    if (drawing) {
      drawAgain = true;
      return drawing;
    }
    drawing = (async () => {
      do {
        drawAgain = false;
        try {
          await graph.draw();
        } catch (error) {
          if (!disposed) console.error('[GraphCanvas] draw failed', error);
        }
      } while (drawAgain && usable());
    })().finally(() => {
      drawing = null;
      if (usable()) afterDraw();
    });
    return drawing;
  }

  function syncWrapperZIndex() {
    // G applies a node's zIndex to its html wrapper only when it changes;
    // write it for every card so selected and dragged cards stay on top.
    for (const [id, record] of applied.nodes) {
      const wrapper = observedHosts.get(id)?.parentElement;
      if (!wrapper) continue;
      const value = String(record.zIndex);
      if (wrapper.style.zIndex !== value) wrapper.style.zIndex = value;
    }
  }

  function afterDraw() {
    syncWrapperZIndex();
    measureUnmeasuredHosts();
    if (fitViewPending && latestNodes.length > 0) {
      fitViewPending = false;
      fitViewNow({ padding: FIT_VIEW_PADDING, maxZoom: FIT_VIEW_MAX_ZOOM });
    }
  }

  function setHostAttributes(id, node) {
    const host = getHost(id);
    const selected = node.selected === true;
    const dragging = node.dragging === true || draggingIds.has(id);
    const type = node.type ?? 'default';
    const previous = hostState.get(id);
    if (previous && previous.selected === selected && previous.dragging === dragging && previous.type === type) return;
    host.setAttribute('data-selected', selected ? 'true' : 'false');
    host.setAttribute('data-dragging', dragging ? 'true' : 'false');
    host.setAttribute('data-node-type', type);
    hostState.set(id, { selected, dragging, type });
  }

  function observeHost(id) {
    if (observedHosts.has(id)) return;
    const host = getHost(id);
    observedHosts.set(id, host);
    hostResizeObserver.observe(host);
  }

  function forgetHost(id) {
    const host = observedHosts.get(id);
    if (host) hostResizeObserver.unobserve(host);
    observedHosts.delete(id);
    hostState.delete(id);
    sizes.delete(id);
    selectedEdgeIds.delete(id);
    releaseHost(id);
  }

  function runSync() {
    const result = syncGraphData({
      nodes: latestNodes,
      edges: latestEdges,
      prevNodes,
      prevEdges,
      applied,
      sizes,
      draggingIds,
      positionOverrides: dragOverlay,
      selectedEdgeIds,
      resolveColor,
      fontFamily: currentFontFamily(),
      force: forceEdges,
    });
    forceEdges = false;
    prevNodes = latestNodes;
    prevEdges = latestEdges;
    applied = result.applied;

    const states = result.stateChanges;
    const nodeUpdates = result.updateNodes.map((update) => (
      update.id in states ? { ...update, states: states[update.id] } : update
    ));
    const edgeUpdates = result.updateEdges.map((update) => (
      update.id in states ? { ...update, states: states[update.id] } : update
    ));
    const updatedIds = new Set([...nodeUpdates, ...edgeUpdates].map((update) => update.id));
    for (const [id, nextStates] of Object.entries(states)) {
      if (updatedIds.has(id)) continue;
      if (applied.nodes.has(id)) nodeUpdates.push({ id, states: nextStates });
      else edgeUpdates.push({ id, states: nextStates });
    }

    let changed = false;
    if (result.removeEdgeIds.length) {
      graph.removeEdgeData(result.removeEdgeIds);
      changed = true;
    }
    if (result.removeNodeIds.length) {
      graph.removeNodeData(result.removeNodeIds);
      changed = true;
    }
    if (result.addNodes.length) {
      graph.addNodeData(result.addNodes.map((datum) => ({
        ...datum,
        style: { ...datum.style, innerHTML: getHost(datum.id) },
      })));
      changed = true;
    }
    if (nodeUpdates.length) {
      graph.updateNodeData(nodeUpdates);
      changed = true;
    }
    if (result.addEdges.length) {
      graph.addEdgeData(result.addEdges);
      changed = true;
    }
    if (edgeUpdates.length) {
      graph.updateEdgeData(edgeUpdates);
      changed = true;
    }
    for (const id of result.removeNodeIds) forgetHost(id);
    for (const datum of result.addNodes) observeHost(datum.id);
    for (const node of latestNodes) setHostAttributes(String(node.id), node);
    if (changed) scheduleDraw();
  }

  /** Re-run the diff against the current props (sizes, drag or edge selection changed). */
  function resync() {
    if (!usable()) return;
    runSync();
  }

  function setModel(nodes, edges) {
    latestNodes = Array.isArray(nodes) ? nodes : [];
    latestEdges = Array.isArray(edges) ? edges : [];
    nodesById = new Map(latestNodes.map((node) => [String(node.id), node]));
    edgesById = new Map(latestEdges.map((edge) => [String(edge.id), edge]));
    if (dragOverlay) {
      // After a drag the overlay keeps the dropped positions on screen until
      // the model answers for each node (accepted or restored by App).
      for (const [id, base] of [...overlayBase]) {
        if (nodesById.get(id) !== base) {
          dragOverlay.delete(id);
          overlayBase.delete(id);
        }
      }
      if (!dragOverlay.size) dragOverlay = null;
    }
    for (const id of [...selectedEdgeIds]) if (!edgesById.has(id)) selectedEdgeIds.delete(id);
    if (!usable()) return;
    runSync();
  }

  // ---------------------------------------------------------------------------
  // measurement (contract §4: `dimensions` changes from the host)
  // ---------------------------------------------------------------------------

  function measureHosts(ids) {
    const changed = [];
    for (const id of ids) {
      const host = observedHosts.get(id);
      if (!host || !host.isConnected) continue;
      const width = host.offsetWidth;
      const height = host.offsetHeight;
      if (!width || !height) continue;
      const previous = sizes.get(id);
      if (previous && previous.width === width && previous.height === height) continue;
      sizes.set(id, { width, height });
      changed.push({ id, width, height });
    }
    if (!changed.length) return;
    resync();
    emitNodeChanges(changed.map(({ id, width, height }) => ({
      id: nodesById.get(id)?.id ?? id,
      type: 'dimensions',
      dimensions: { width, height },
    })));
  }

  function measureUnmeasuredHosts() {
    const ids = [];
    for (const id of observedHosts.keys()) if (!sizes.has(id)) ids.push(id);
    if (ids.length) measureHosts(ids);
  }

  const hostResizeObserver = new ResizeObserver((entries) => {
    if (!usable()) return;
    measureHosts(entries.map((entry) => entry.target.getAttribute('data-id')).filter(Boolean));
  });

  const rootResizeObserver = new ResizeObserver(() => {
    if (!usable()) return;
    const { width, height } = rootSize();
    const current = canvasSize();
    if (current.width === width && current.height === height) return;
    // React Flow keeps the transform (top-left anchored) when the pane resizes;
    // G6 keeps the centre. Re-apply the viewport to keep React Flow semantics.
    const viewport = readViewport();
    graph.setSize(width, height);
    applyViewportNow(viewport);
  });

  // ---------------------------------------------------------------------------
  // viewport
  // ---------------------------------------------------------------------------

  function trimLandmarks() {
    // G's camera keeps every landmark G6 creates for a transform; per-frame
    // programmatic viewports would grow that list without bound.
    for (const layer of Object.values(graph.getCanvas()?.getLayers?.() ?? {})) {
      const camera = layer.getCamera?.();
      if (Array.isArray(camera?.landmarks) && camera.landmarks.length > 8) camera.landmarks.length = 0;
    }
  }

  function notifyViewport(sourceEvent = null) {
    const viewport = readViewport();
    if (lastViewport && viewportsEqual(lastViewport, viewport, 0)) return;
    lastViewport = viewport;
    getProps().onMove?.(sourceEvent, viewport);
    api._emitViewportChange(viewport);
  }

  /** Synchronously show `viewport` (no clamping: programmatic calls are not constrained). */
  function applyViewportNow(viewport, sourceEvent = null) {
    if (!usable()) return;
    const target = {
      x: Number.isFinite(viewport?.x) ? viewport.x : readViewport().x,
      y: Number.isFinite(viewport?.y) ? viewport.y : readViewport().y,
      zoom: Number.isFinite(viewport?.zoom) && viewport.zoom > 0 ? viewport.zoom : readViewport().zoom,
    };
    if (appliedViewport && viewportsEqual(appliedViewport.viewport, target, 0)
      && viewportsEqual(appliedViewport.camera, readCameraViewport(), 0)) {
      notifyViewport(sourceEvent);
      return;
    }
    transformDepth += 1;
    try {
      const range = graph.getZoomRange() ?? [DEFAULT_MIN_ZOOM, DEFAULT_MAX_ZOOM];
      const widen = target.zoom < range[0] || target.zoom > range[1];
      if (widen) graph.setZoomRange([Math.min(range[0], target.zoom), Math.max(range[1], target.zoom)]);
      if (graph.getZoom() !== target.zoom) swallow(graph.zoomTo(target.zoom, false));
      const [originX, originY] = graph.getViewportByCanvas([0, 0]);
      const dx = target.x - originX;
      const dy = target.y - originY;
      if (dx !== 0 || dy !== 0) swallow(graph.translateBy([dx, dy], false));
      if (widen) graph.setZoomRange(range);
      trimLandmarks();
      appliedViewport = { viewport: target, camera: readCameraViewport() };
    } finally {
      transformDepth -= 1;
    }
    notifyViewport(sourceEvent);
  }

  function cancelViewportAnimation() {
    if (!viewportAnimation) return;
    const { frame, resolve } = viewportAnimation;
    viewportAnimation = null;
    win.cancelAnimationFrame(frame);
    resolve();
  }

  function animateViewport(target, { duration = 0, easing, ease } = {}) {
    if (!usable()) return Promise.resolve();
    cancelViewportAnimation();
    const current = readViewport();
    const goal = {
      x: Number.isFinite(target?.x) ? target.x : current.x,
      y: Number.isFinite(target?.y) ? target.y : current.y,
      zoom: Number.isFinite(target?.zoom) && target.zoom > 0 ? target.zoom : current.zoom,
    };
    if (!(Number(duration) > 0)) {
      applyViewportNow(goal);
      return Promise.resolve();
    }
    const easeFn = typeof easing === 'function' ? easing : typeof ease === 'function' ? ease : defaultEase;
    const from = current;
    const size = canvasSize();
    return new Promise((resolve) => {
      let start = null;
      const step = (timestamp) => {
        if (!viewportAnimation || viewportAnimation.step !== step) return;
        if (!usable()) {
          viewportAnimation = null;
          resolve();
          return;
        }
        if (start === null) start = timestamp;
        const t = Math.min(1, (timestamp - start) / duration);
        if (t >= 1) {
          viewportAnimation = null;
          applyViewportNow(goal);
          resolve();
          return;
        }
        applyViewportNow(interpolateViewport(from, goal, easeFn(t), size));
        viewportAnimation.frame = win.requestAnimationFrame(step);
      };
      viewportAnimation = { step, resolve, frame: win.requestAnimationFrame(step) };
    });
  }

  function zoomRangeProps() {
    const props = getProps();
    return [props.minZoom ?? DEFAULT_MIN_ZOOM, props.maxZoom ?? DEFAULT_MAX_ZOOM];
  }

  /** A user gesture's viewport: clamped to the zoom range and the translate extent (d3-zoom). */
  function applyGestureViewport(viewport, sourceEvent) {
    const [minZoom, maxZoom] = zoomRangeProps();
    const zoom = clamp(viewport.zoom, minZoom, maxZoom);
    const next = zoom === viewport.zoom ? viewport : { ...viewport, zoom };
    applyViewportNow(constrainViewport(next, canvasSize(), normalizeExtent(getProps().translateExtent)), sourceEvent);
  }

  function fitViewNow(options = {}) {
    if (!usable()) return Promise.resolve();
    const ids = Array.isArray(options.nodes) ? new Set(options.nodes.map((node) => String(node?.id ?? node))) : null;
    const nodes = latestNodes.filter((node) => !node.hidden && (!ids || ids.has(String(node.id))));
    if (!nodes.length) return Promise.resolve();
    const { width, height } = canvasSize();
    const [defaultMinZoom] = zoomRangeProps();
    const viewport = getViewportForBounds(
      getRectsBounds(nodes.map(nodeRect)),
      width,
      height,
      options.minZoom ?? defaultMinZoom,
      options.maxZoom ?? FIT_VIEW_MAX_ZOOM,
      options.padding ?? FIT_VIEW_PADDING,
    );
    return animateViewport(viewport, options);
  }

  /** React Flow `zoomTo`/`zoomIn`/`zoomOut`: d3 `scaleTo` around the centre, clamped and constrained. */
  function zoomToNow(zoom, options = {}) {
    if (!usable()) return Promise.resolve();
    const [minZoom, maxZoom] = zoomRangeProps();
    const { width, height } = canvasSize();
    const next = zoomAroundPoint(readViewport(), clamp(Number(zoom), minZoom, maxZoom), { x: width / 2, y: height / 2 });
    const constrained = constrainViewport(next, { width, height }, normalizeExtent(getProps().translateExtent));
    return animateViewport(constrained, options);
  }

  function zoomBy(factor, options) {
    return zoomToNow(readViewport().zoom * factor, options);
  }

  // ---------------------------------------------------------------------------
  // edge picking (edges have no DOM)
  // ---------------------------------------------------------------------------

  function pickEdgeAt(clientX, clientY) {
    if (!usable()) return null;
    try {
      const [x, y] = graph.getCanvasByClient([clientX, clientY]);
      const shapes = graph.getCanvas().getLayer('main').document.elementsFromPointSync(x, y);
      for (const shape of shapes) {
        for (let element = shape; element; element = element.parentElement) {
          if (element instanceof BaseEdge) return String(element.id);
        }
      }
    } catch {
      // Picking during teardown or before the first draw: treat as empty canvas.
    }
    return null;
  }

  function getEdgeLabelScreenPosition(edgeId) {
    if (!usable()) return null;
    try {
      const element = graph.context?.element?.getElement?.(String(edgeId));
      if (!element) return null;
      const label = element.getShape?.('label');
      const bounds = label && !label.destroyed ? label.getRenderBounds() : graph.getElementRenderBounds(String(edgeId));
      const [x, y] = graph.getClientByCanvas([bounds.center[0], bounds.center[1]]);
      return { x, y };
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // gestures
  // ---------------------------------------------------------------------------

  function hostOf(target) {
    const host = target?.closest?.('[data-graph-node]');
    return host && root.contains(host) ? host : null;
  }

  function setGestureAttribute(value) {
    if (value) root.setAttribute('data-gesture', value);
    else root.removeAttribute('data-gesture');
  }

  function suppressNextClick() {
    suppressClick = true;
    win.setTimeout(() => {
      suppressClick = false;
    }, 0);
  }

  function listenToPointer() {
    win.addEventListener('pointermove', onWindowPointerMove, true);
    win.addEventListener('pointerup', onWindowPointerUp, true);
    win.addEventListener('pointercancel', onWindowPointerCancel, true);
  }

  function stopListeningToPointer() {
    win.removeEventListener('pointermove', onWindowPointerMove, true);
    win.removeEventListener('pointerup', onWindowPointerUp, true);
    win.removeEventListener('pointercancel', onWindowPointerCancel, true);
  }

  function onRootPointerDown(event) {
    if (!usable() || event.isPrimary === false) return;
    if (gesture) {
      // A gesture whose release never arrived (window lost the pointerup):
      // end it before starting the next one, never block the canvas.
      if (gesture.pointerId === event.pointerId) onWindowPointerCancel(event);
      else return;
    }
    const target = event.target;
    if (target?.closest?.('[data-graph-ui]')) return;
    const host = hostOf(target);
    const onPane = target === pane;
    if (!host && !onPane) return;

    const panWith = panButtons(getProps().panOnDrag);
    if (event.button === 1) {
      // Middle-button pan (React Flow `panOnDrag={[1]}`); not over a draggable card.
      if (host || !panWith.includes(1)) return;
      event.preventDefault();
      startPan(event);
      return;
    }
    if (event.button !== 0) return;

    if (host) {
      if (isEditableTarget(target) || target.closest?.('.nodrag')) return;
      const pressed = nodesById.get(host.getAttribute('data-id'));
      const draggable = getProps().nodesDraggable !== false && pressed?.draggable !== false;
      if (!draggable && panWith.includes(0)) {
        // React Flow marks only draggable nodes `nopan`; dragging a fixed card pans.
        startPan(event);
        return;
      }
      gesture = {
        kind: 'node',
        pointerId: event.pointerId,
        id: host.getAttribute('data-id'),
        start: { x: event.clientX, y: event.clientY },
        startViewport: readViewport(),
        startFlow: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
        moved: false,
        dragStarted: false,
      };
      listenToPointer();
      return;
    }

    if (spaceDown || panWith.includes(0)) {
      startPan(event);
      return;
    }
    if (pickEdgeAt(event.clientX, event.clientY)) return; // an edge press is a click, never a marquee
    gesture = {
      kind: 'pane',
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      shift: event.shiftKey,
      moved: false,
      selecting: false,
      inBox: new Set(),
    };
    listenToPointer();
  }

  function startPan(event) {
    cancelViewportAnimation();
    gesture = {
      kind: 'pan',
      pointerId: event.pointerId,
      leftButton: event.button === 0,
      last: { x: event.clientX, y: event.clientY },
      moved: false,
    };
    setGestureAttribute('panning');
    listenToPointer();
  }

  function onWindowPointerMove(event) {
    if (!gesture || event.pointerId !== gesture.pointerId || !usable()) return;
    if (gesture.kind === 'pan') movePan(event);
    else if (gesture.kind === 'node') moveNode(event);
    else if (gesture.kind === 'pane') movePane(event);
  }

  function onWindowPointerUp(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    // The release ends the gesture where the last move left it (React Flow
    // does not apply the pointerup coordinates either).
    const current = gesture;
    gesture = null;
    stopListeningToPointer();
    setGestureAttribute(null);
    if (!usable()) return;
    if (current.kind === 'pan') {
      if (current.moved) suppressNextClick();
      // A left press that never moved is a click, as on React Flow's pane.
      else if (current.leftButton) paneClick(event);
    } else if (current.kind === 'node') {
      if (current.dragStarted) endNodeDrag(current, event);
      if (current.moved) suppressNextClick();
    } else if (current.kind === 'pane') {
      endPanePress(current, event);
    }
  }

  function onWindowPointerCancel(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const current = gesture;
    gesture = null;
    stopListeningToPointer();
    setGestureAttribute(null);
    if (!usable()) return;
    if (current.kind === 'node' && current.dragStarted) endNodeDrag(current, event);
    if (current.kind === 'pane' && current.selecting) finishMarquee(event);
  }

  function movePan(event) {
    const dx = event.clientX - gesture.last.x;
    const dy = event.clientY - gesture.last.y;
    if (!dx && !dy) return;
    gesture.last = { x: event.clientX, y: event.clientY };
    gesture.moved = true;
    const viewport = readViewport();
    applyGestureViewport({ x: viewport.x + dx, y: viewport.y + dy, zoom: viewport.zoom }, event);
  }

  // --- node drag ---------------------------------------------------------------

  function moveNode(event) {
    const dx = event.clientX - gesture.start.x;
    const dy = event.clientY - gesture.start.y;
    if (dx || dy) gesture.moved = true;
    if (!gesture.dragStarted) {
      if (Math.hypot(dx, dy) <= NODE_DRAG_THRESHOLD) return;
      if (!startNodeDrag(event)) return;
    }
    updateNodeDrag(event);
  }

  function startNodeDrag(event) {
    const props = getProps();
    if (props.nodesDraggable === false) return false;
    const pressed = nodesById.get(gesture.id);
    if (!pressed || pressed.draggable === false) return false;
    // React Flow moves the whole selection only when the pressed node is part of it.
    const moving = pressed.selected
      ? latestNodes.filter((node) => node.selected && node.draggable !== false)
      : [pressed];
    gesture.dragStarted = true;
    gesture.items = moving.map((node) => ({
      id: String(node.id),
      modelId: node.id,
      start: { x: Number(node.position?.x ?? 0), y: Number(node.position?.y ?? 0) },
      position: { x: Number(node.position?.x ?? 0), y: Number(node.position?.y ?? 0) },
    }));
    for (const item of gesture.items) draggingIds.add(item.id);
    dragOverlay ??= new Map();
    for (const item of gesture.items) {
      dragOverlay.set(item.id, item.position);
      overlayBase.delete(item.id);
    }
    props.onNodeDragStart?.(event, { ...pressed, dragging: true });
    resync();
    return true;
  }

  /** Pointer travel since the press, in flow units (follows a pan/zoom mid-drag). */
  function dragDelta(event) {
    const viewport = readViewport();
    const start = gesture.startViewport;
    if (viewport.zoom === start.zoom) {
      // Exact for whole-pixel moves: no detour through absolute flow coordinates.
      return {
        x: (event.clientX - gesture.start.x - (viewport.x - start.x)) / viewport.zoom,
        y: (event.clientY - gesture.start.y - (viewport.y - start.y)) / viewport.zoom,
      };
    }
    const pointer = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    return { x: pointer.x - gesture.startFlow.x, y: pointer.y - gesture.startFlow.y };
  }

  function updateNodeDrag(event) {
    const { x: dx, y: dy } = dragDelta(event);
    let changed = false;
    const updates = [];
    for (const item of gesture.items) {
      const next = { x: item.start.x + dx, y: item.start.y + dy };
      if (next.x === item.position.x && next.y === item.position.y) continue;
      item.position = next;
      changed = true;
      const record = applied.nodes.get(item.id);
      if (record) {
        const centred = { x: next.x + record.width / 2, y: next.y + record.height / 2 };
        applied.nodes.set(item.id, { ...record, ...centred });
        updates.push({ id: item.id, style: centred });
      }
      dragOverlay?.set(item.id, next);
    }
    if (!changed) return;
    if (updates.length) {
      // G6 owns the position while dragging; write it directly so the card
      // follows the pointer before React re-renders.
      graph.updateNodeData(updates);
      scheduleDraw();
    }
    emitNodeChanges(gesture.items.map((item) => ({
      id: item.modelId,
      type: 'position',
      position: { ...item.position },
      dragging: true,
    })));
    const pressed = gesture.items.find((item) => item.id === gesture.id);
    const model = nodesById.get(gesture.id);
    if (pressed && model) getProps().onNodeDrag?.(event, { ...model, position: { ...pressed.position }, dragging: true });
  }

  function endNodeDrag(finished, event) {
    emitNodeChanges(finished.items.map((item) => ({
      id: item.modelId,
      type: 'position',
      position: { ...item.position },
      dragging: false,
    })));
    for (const item of finished.items) draggingIds.delete(item.id);
    for (const item of finished.items) overlayBase.set(item.id, nodesById.get(item.id));
    const pressed = finished.items.find((item) => item.id === finished.id) ?? finished.items[0];
    const model = nodesById.get(pressed.id);
    resync();
    getProps().onNodeDragStop?.(event, { ...model, position: { ...pressed.position }, dragging: false });
  }

  // --- pane press: click or marquee -----------------------------------------------

  function movePane(event) {
    const dx = event.clientX - gesture.start.x;
    const dy = event.clientY - gesture.start.y;
    if (!dx && !dy && !gesture.moved) return;
    gesture.moved = true;
    // Shift + drag on empty canvas does nothing (contract §3 interaction matrix).
    if (gesture.shift || getProps().elementsSelectable === false) return;
    if (!gesture.selecting) {
      gesture.selecting = true;
      setGestureAttribute('selecting');
      cancelViewportAnimation();
      getProps().onSelectionStart?.(event);
      emitEdgeChanges(clearEdgeSelection());
      resync();
    }
    updateMarquee(event);
  }

  function updateMarquee(event) {
    const rect = paneRect();
    const x0 = gesture.start.x - rect.left;
    const y0 = gesture.start.y - rect.top;
    const x1 = event.clientX - rect.left;
    const y1 = event.clientY - rect.top;
    const box = { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
    showSelectionBox(box);
    const flowBox = flowRectFromScreenRect(box, readViewport());
    const selectable = latestNodes.filter((node) => node.selectable !== false && !node.hidden);
    const inside = new Set(getNodeIdsInsideRect(selectable.map(nodeRect), flowBox, true));
    const changes = [];
    if (!gesture.started) {
      // First box: React Flow's getSelectionChanges against the model.
      gesture.started = true;
      for (const node of latestNodes) {
        const want = inside.has(String(node.id));
        if (Boolean(node.selected) !== want) changes.push({ id: node.id, type: 'select', selected: want });
      }
    } else {
      for (const id of inside) {
        if (!gesture.inBox.has(id)) changes.push({ id: nodesById.get(id)?.id ?? id, type: 'select', selected: true });
      }
      for (const id of gesture.inBox) {
        if (!inside.has(id)) changes.push({ id: nodesById.get(id)?.id ?? id, type: 'select', selected: false });
      }
    }
    gesture.inBox = inside;
    emitNodeChanges(changes);
  }

  function showSelectionBox(box) {
    if (!selectionBox) {
      selectionBox = doc.createElement('div');
      selectionBox.className = 'graph-selection-box';
      selectionBox.setAttribute('data-testid', 'selection-box');
      selectionLayer.appendChild(selectionBox);
    }
    selectionBox.style.transform = `translate(${box.x}px, ${box.y}px)`;
    selectionBox.style.width = `${box.width}px`;
    selectionBox.style.height = `${box.height}px`;
  }

  function finishMarquee(event) {
    selectionBox?.remove();
    selectionBox = null;
    getProps().onSelectionEnd?.(event);
  }

  function endPanePress(finished, event) {
    if (finished.selecting) {
      finishMarquee(event);
      suppressNextClick();
      return;
    }
    if (finished.moved) {
      suppressNextClick();
      return;
    }
    paneClick(event);
  }

  /** React Flow fires the pane click from pointerup, only when the release is
   *  on the pane too. Selection is cleared first, then `onPaneClick`. */
  function paneClick(event) {
    if (event.target !== pane) return;
    if (getProps().elementsSelectable !== false) deselectAll();
    getProps().onPaneClick?.(event);
  }

  // --- clicks ------------------------------------------------------------------------

  function onRootClick(event) {
    if (!usable()) return;
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const host = hostOf(event.target);
    if (host) {
      handleNodeClick(event, host.getAttribute('data-id'));
      return;
    }
    if (event.target === pane) {
      const edgeId = pickEdgeAt(event.clientX, event.clientY);
      if (edgeId) handleEdgeClick(event, edgeId);
    }
  }

  /** React Flow `handleNodeClick` with `selectNodesOnDrag={false}`. */
  function handleNodeClick(event, id) {
    const node = nodesById.get(id);
    if (!node) return;
    const props = getProps();
    if (props.elementsSelectable !== false && node.selectable !== false) {
      const multi = event.shiftKey;
      if (!node.selected) {
        if (multi) {
          emitNodeChanges([{ id: node.id, type: 'select', selected: true }]);
        } else {
          const changes = [{ id: node.id, type: 'select', selected: true }];
          for (const other of latestNodes) {
            if (other !== node && other.selected) changes.push({ id: other.id, type: 'select', selected: false });
          }
          emitNodeChanges(changes);
          const edgeChanges = clearEdgeSelection();
          emitEdgeChanges(edgeChanges);
          if (edgeChanges.length) resync();
        }
      } else if (multi) {
        emitNodeChanges([{ id: node.id, type: 'select', selected: false }]);
      }
    }
    props.onNodeClick?.(event, node);
  }

  /** React Flow `EdgeWrapper.onEdgeClick`. */
  function handleEdgeClick(event, id) {
    const edge = edgesById.get(id);
    if (!edge) return;
    const props = getProps();
    if (props.elementsSelectable !== false && edge.selectable !== false) {
      const multi = event.shiftKey;
      const isSelected = selectedEdgeIds.has(id);
      if (isSelected && multi) {
        selectedEdgeIds.delete(id);
        emitEdgeChanges([{ id: edge.id, type: 'select', selected: false }]);
      } else if (multi) {
        selectedEdgeIds.add(id);
        emitEdgeChanges([{ id: edge.id, type: 'select', selected: true }]);
      } else {
        const edgeChanges = [...selectedEdgeIds]
          .filter((other) => other !== id)
          .map((other) => ({ id: edgesById.get(other)?.id ?? other, type: 'select', selected: false }));
        if (!isSelected) edgeChanges.push({ id: edge.id, type: 'select', selected: true });
        selectedEdgeIds.clear();
        selectedEdgeIds.add(id);
        emitEdgeChanges(edgeChanges);
        emitNodeChanges(selectedModelNodes().map((node) => ({ id: node.id, type: 'select', selected: false })));
      }
      resync();
    }
    props.onEdgeClick?.(event, edge);
  }

  function onRootDoubleClick(event) {
    if (!usable()) return;
    const props = getProps();
    const host = hostOf(event.target);
    if (host) {
      const node = nodesById.get(host.getAttribute('data-id'));
      if (node) props.onNodeDoubleClick?.(event, node);
      return;
    }
    if (event.target !== pane) return;
    const edgeId = pickEdgeAt(event.clientX, event.clientY);
    if (edgeId) {
      const edge = edgesById.get(edgeId);
      if (edge) props.onEdgeDoubleClick?.(event, edge);
      return;
    }
    // The editor never zooms on a double click (React Flow zoomOnDoubleClick={false});
    // `zoomOnDoubleClick` restores d3-zoom's ×2 (Shift: ×0.5) around the pointer.
    if (props.zoomOnDoubleClick) {
      const rect = paneRect();
      const viewport = readViewport();
      const [minZoom, maxZoom] = zoomRangeProps();
      const zoom = clamp(viewport.zoom * (event.shiftKey ? 0.5 : 2), minZoom, maxZoom);
      const next = zoomAroundPoint(viewport, zoom, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      swallow(animateViewport(constrainViewport(next, canvasSize(), normalizeExtent(props.translateExtent)), { duration: 250 }));
    }
    props.onDoubleClick?.(event);
  }

  function onRootContextMenu(event) {
    if (!usable()) return;
    const props = getProps();
    const host = hostOf(event.target);
    if (host) {
      const node = nodesById.get(host.getAttribute('data-id'));
      if (node) props.onNodeContextMenu?.(event, node);
      return;
    }
    if (event.target !== pane) return;
    const edgeId = pickEdgeAt(event.clientX, event.clientY);
    if (edgeId) {
      const edge = edgesById.get(edgeId);
      if (edge) props.onEdgeContextMenu?.(event, edge);
      return;
    }
    props.onPaneContextMenu?.(event);
  }

  // --- wheel -----------------------------------------------------------------------------

  function onRootWheel(event) {
    if (!usable()) return;
    if (event.target?.closest?.('.nowheel') || event.target?.closest?.('[data-graph-ui]')) return;
    event.preventDefault();
    if (gesture?.kind === 'pane' && gesture.selecting) return;
    cancelViewportAnimation();
    const viewport = readViewport();
    if (event.ctrlKey || event.metaKey || getProps().zoomOnScroll) {
      // Pinch arrives as ctrl+wheel in Chromium; Cmd/Ctrl + wheel is React
      // Flow's zoom activation key. `zoomOnScroll` zooms on a plain wheel.
      const rect = paneRect();
      const [minZoom, maxZoom] = zoomRangeProps();
      const zoom = clamp(viewport.zoom * wheelZoomFactor(event, { isMac }), minZoom, maxZoom);
      applyGestureViewport(zoomAroundPoint(viewport, zoom, { x: event.clientX - rect.left, y: event.clientY - rect.top }), event);
      return;
    }
    const delta = panOnScrollDelta(event, { isMac });
    applyGestureViewport({ x: viewport.x + delta.x, y: viewport.y + delta.y, zoom: viewport.zoom }, event);
  }

  // --- keyboard --------------------------------------------------------------------------

  function onDocumentKeyDown(event) {
    if (!usable()) return;
    if (event.key === ' ' || event.code === 'Space') {
      if (!isEditableTarget(keyTarget(event))) {
        spaceDown = true;
        root.setAttribute('data-space-pan', 'true');
      }
      return;
    }
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    if (isEditableTarget(keyTarget(event))) return;
    // React Flow's delete key listens on the document, like this one.
    event.preventDefault();
    if (event.repeat) return;
    const nodes = selectedModelNodes().filter((node) => node.deletable !== false);
    const edges = selectedEdgesList();
    if (!nodes.length && !edges.length) return;
    swallow(deleteElements(nodes, edges));
  }

  function onWindowKeyUp(event) {
    if (event.key === ' ' || event.code === 'Space') {
      spaceDown = false;
      root.removeAttribute('data-space-pan');
    }
  }

  function onWindowBlur() {
    spaceDown = false;
    root.removeAttribute('data-space-pan');
  }

  /** React Flow `deleteElements` + `getElementsToRemove`. */
  async function deleteElements(nodesToRemove, edgesToRemove) {
    const props = getProps();
    const nodeIds = new Set(nodesToRemove.map((node) => String(node.id)));
    const deletableEdges = latestEdges.filter((edge) => edge.deletable !== false);
    const matchingEdges = deletableEdges.filter((edge) => nodeIds.has(String(edge.source)) || nodeIds.has(String(edge.target)));
    const known = new Set(matchingEdges.map((edge) => String(edge.id)));
    for (const edge of edgesToRemove) {
      if (edge.deletable !== false && !known.has(String(edge.id))) {
        matchingEdges.push(edge);
        known.add(String(edge.id));
      }
    }
    let nodes = nodesToRemove;
    let edges = matchingEdges;
    if (props.onBeforeDelete) {
      const verdict = await props.onBeforeDelete({ nodes, edges });
      if (verdict === false) return;
      if (verdict && typeof verdict === 'object') {
        nodes = Array.isArray(verdict.nodes) ? verdict.nodes : [];
        edges = Array.isArray(verdict.edges) ? verdict.edges : [];
      }
    }
    if (disposed) return;
    const latest = getProps();
    if (edges.length) {
      latest.onEdgesDelete?.(edges);
      for (const edge of edges) selectedEdgeIds.delete(String(edge.id));
      emitEdgeChanges(edges.map((edge) => ({ id: edge.id, type: 'remove' })));
    }
    if (nodes.length) {
      latest.onNodesDelete?.(nodes);
      emitNodeChanges(nodes.map((node) => ({ id: node.id, type: 'remove' })));
    }
    if (nodes.length || edges.length) latest.onDelete?.({ nodes, edges });
  }

  // ---------------------------------------------------------------------------
  // theme
  // ---------------------------------------------------------------------------

  const themeObserver = new MutationObserver(() => {
    colorCache = new Map();
    fontFamily = null;
    forceEdges = true;
    resync();
  });

  // ---------------------------------------------------------------------------
  // lifecycle
  // ---------------------------------------------------------------------------

  root.addEventListener('pointerdown', onRootPointerDown);
  root.addEventListener('click', onRootClick);
  root.addEventListener('dblclick', onRootDoubleClick);
  root.addEventListener('contextmenu', onRootContextMenu);
  root.addEventListener('wheel', onRootWheel, { passive: false });
  doc.addEventListener('keydown', onDocumentKeyDown);
  win.addEventListener('keyup', onWindowKeyUp);
  win.addEventListener('blur', onWindowBlur);
  rootResizeObserver.observe(root);
  themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });

  const onAfterTransform = () => {
    if (transformDepth === 0) notifyViewport(null);
  };

  const attachment = {
    graph,
    getViewport: readViewport,
    setViewport: animateViewport,
    fitView: fitViewNow,
    zoomTo: zoomToNow,
    screenToFlowPosition,
    flowToScreenPosition,
    getNodes,
    getEdges: () => latestEdges,
    updateNodeInternals: (ids) => {
      if (usable()) measureHosts(ids.map(String).filter((id) => observedHosts.has(id)));
    },
    getEdgeLabelScreenPosition,
    deselectEdges: () => {
      if (!usable()) return;
      const changes = clearEdgeSelection();
      emitEdgeChanges(changes);
      if (changes.length) resync();
    },
  };

  function getNodes() {
    if (!dragOverlay) return latestNodes;
    return latestNodes.map((node) => {
      const position = dragOverlay.get(String(node.id));
      return position && (position.x !== node.position?.x || position.y !== node.position?.y)
        ? { ...node, position: { ...position } }
        : node;
    });
  }

  const renderPromise = graph.render().then(() => {
    if (disposed) return undefined;
    pane = graph.getCanvas().getLayer('main').getContextService().getDomElement();
    pane.setAttribute('data-testid', 'graph-pane');
    pane.classList.add('graph-pane');
    for (const layer of Object.values(graph.getCanvas().getLayers())) {
      // G6 gives every layer canvas tabIndex 1, which would put the canvas
      // first in the page's tab order. Keep them click-focusable only.
      const element = layer.getContextService().getDomElement();
      if (element) element.tabIndex = -1;
    }
    graph.on(GraphEvent.AFTER_TRANSFORM, onAfterTransform);
    ready = true;
    lastViewport = readViewport();
    api._attach(attachment);
    if (typeof window !== 'undefined') {
      window.__graph = graph;
      window.__graphApi = api;
    }
    runSync();
    return scheduleDraw().then(() => {
      if (!usable()) return;
      onReadyChange(true);
    });
  }).catch((error) => {
    if (!disposed) console.error('[GraphCanvas] G6 render failed', error);
  });

  return {
    graph,
    setModel,
    zoomIn: () => swallow(zoomBy(ZOOM_STEP)),
    zoomOut: () => swallow(zoomBy(1 / ZOOM_STEP)),
    fitView: (options) => swallow(fitViewNow(options)),
    setZoomRange(minZoom = DEFAULT_MIN_ZOOM, maxZoom = DEFAULT_MAX_ZOOM) {
      if (!disposed && !graph.destroyed) graph.setZoomRange([minZoom, maxZoom]);
    },
    whenDrawn: () => drawing ?? Promise.resolve(),
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelViewportAnimation();
      stopListeningToPointer();
      gesture = null;
      root.removeEventListener('pointerdown', onRootPointerDown);
      root.removeEventListener('click', onRootClick);
      root.removeEventListener('dblclick', onRootDoubleClick);
      root.removeEventListener('contextmenu', onRootContextMenu);
      root.removeEventListener('wheel', onRootWheel);
      doc.removeEventListener('keydown', onDocumentKeyDown);
      win.removeEventListener('keyup', onWindowKeyUp);
      win.removeEventListener('blur', onWindowBlur);
      rootResizeObserver.disconnect();
      hostResizeObserver.disconnect();
      themeObserver.disconnect();
      selectionBox?.remove();
      root.removeAttribute('data-gesture');
      root.removeAttribute('data-space-pan');
      api._detach(attachment);
      if (typeof window !== 'undefined' && window.__graph === graph) {
        delete window.__graph;
        if (window.__graphApi === api) delete window.__graphApi;
      }
      onReadyChange(false);
      container.remove();
      // Destroying while G6 is still initialising its canvas leaves a promise
      // running against a torn-down context; wait for the first render.
      renderPromise.finally(() => {
        try {
          graph.off(GraphEvent.AFTER_TRANSFORM, onAfterTransform);
          if (!graph.destroyed) graph.destroy();
        } catch {
          // Already torn down by the page.
        }
      });
    },
  };
}
