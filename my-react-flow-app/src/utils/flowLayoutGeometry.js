export const FLOW_NODE_WIDTH = 160;
export const FLOW_NODE_HEIGHT = 80;
export const PAN_VISIBLE_GRAPH_STRIP_PX = 250;

export const DETAIL_PANEL_LEFT_PX = 24;
export const DETAIL_PANEL_TOP_PX = 32;
export const DETAIL_PANEL_DEFAULT_GAP_PX = 56;

// Issue #99: the graph canvas's default `minZoom` (React Flow's built-in
// default, which `GraphCanvas` keeps). Used as both the ceiling (small
// graphs never get a *tighter* zoom-out limit than this) and the safe
// fallback for empty/degenerate graphs and pre-measurement transitional
// states.
export const DEFAULT_MIN_ZOOM = 0.5;

// At the computed zoom-out limit, the graph's full bounding box should
// occupy this fraction of the available graph viewport (issue #99).
export const MIN_ZOOM_FIT_FRACTION = 0.6;

export function hasCompleteStoredLayout(entities, autoLayoutClaim = null) {
  if (autoLayoutClaim?.status === 'complete') return true;
  if (!Array.isArray(entities) || entities.length === 0) return false;
  const positions = entities.map((entity) => ({
    x: Number(entity?.position_x),
    y: Number(entity?.position_y),
  }));
  if (positions.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return false;
  if (positions.length === 1) return true;
  return new Set(positions.map(({ x, y }) => `${x},${y}`)).size > 1;
}

/**
 * Compute the bounding box (in flow-space units) of a set of graph nodes,
 * using each node's REAL measured footprint (`node.measured.{width,height}`)
 * rather than a fixed assumption. Falls back to
 * `FLOW_NODE_WIDTH`/`FLOW_NODE_HEIGHT` only for nodes that have not been
 * measured yet (e.g. the first render after a graph switch, before the node
 * host's ResizeObserver has reported a `dimensions` change) so the result is
 * always finite rather than collapsing the node to zero size.
 *
 * Works directly off the plain `nodes` array/state already held by the app
 * (no renderer access required), so it updates reactively whenever that
 * state updates (position drags, dimension measurements, node add/remove,
 * graph switches).
 *
 * @param {Array} nodes - Graph nodes (each with a top-left `.position` and
 *   optionally `.measured.{width,height}`).
 * @returns {{x:number,y:number,width:number,height:number}} Bounding box.
 *   `width`/`height` are 0 when there are no visible/measurable nodes.
 */
export function getNodesFlowBounds(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of nodes) {
    if (!node || node.hidden) continue;

    const x = Number(node.position?.x ?? 0);
    const y = Number(node.position?.y ?? 0);
    const width = Number(node.measured?.width ?? node.width ?? FLOW_NODE_WIDTH);
    const height = Number(node.measured?.height ?? node.height ?? FLOW_NODE_HEIGHT);

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
      continue;
    }

    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Expand graph bounds just enough that the canvas's `translateExtent`
 * viewport constraint lets the user pan to a 250px graph overlap, but no
 * farther. `translateExtent` is expressed in flow-space, so the screen-space
 * allowance is divided by zoom.
 */
export function getPanTranslateExtent({
  bounds,
  viewportWidth,
  viewportHeight,
  zoom,
  visibleStripPx = PAN_VISIBLE_GRAPH_STRIP_PX,
}) {
  const x = Number(bounds?.x);
  const y = Number(bounds?.y);
  const width = Number(bounds?.width);
  const height = Number(bounds?.height);
  const paneWidth = Number(viewportWidth);
  const paneHeight = Number(viewportHeight);
  const scale = Number(zoom);

  if (
    !Number.isFinite(x) || !Number.isFinite(y)
    || !Number.isFinite(width) || !Number.isFinite(height)
    || width <= 0 || height <= 0
    || !Number.isFinite(paneWidth) || !Number.isFinite(paneHeight)
    || paneWidth <= 0 || paneHeight <= 0
    || !Number.isFinite(scale) || scale <= 0
  ) {
    return [[-Infinity, -Infinity], [Infinity, Infinity]];
  }

  const visibleWidth = Math.min(visibleStripPx, paneWidth, width * scale);
  const visibleHeight = Math.min(visibleStripPx, paneHeight, height * scale);
  const horizontalAllowance = (paneWidth - visibleWidth) / scale;
  const verticalAllowance = (paneHeight - visibleHeight) / scale;

  return [
    [x - horizontalAllowance, y - verticalAllowance],
    [x + width + horizontalAllowance, y + height + verticalAllowance],
  ];
}

/**
 * Compute the dynamic zoom-out limit (the canvas `minZoom`) for the current
 * graph bounds and available viewport (issue #99).
 *
 * At the returned zoom level, the graph's complete bounding box occupies
 * `MIN_ZOOM_FIT_FRACTION` (60%) of the available viewport along whichever
 * axis is tighter — i.e. `minZoom = 0.6 * min(Vw/Bw, Vh/Bh)`.
 *
 * Judgment call (documented per issue #99): the result is clamped with
 * `Math.min(defaultMinZoom, target)` so it can only ever LOOSEN (lower) the
 * zoom-out limit for large graphs, never tighten it below the app's normal
 * default for small ones. Without this clamp, a small/dense graph would
 * compute a `target` > 1 (its bounds are much smaller than the viewport),
 * which would forbid zooming out at all — clearly not the intent of an
 * acceptance criterion that only asks for large graphs to reach *below* the
 * existing default.
 *
 * Degenerate inputs (no nodes, a single node, zero-size bounds — e.g. right
 * after a graph switch before nodes are measured, or every node collapsed to
 * the same point) fall back to `defaultMinZoom` rather than producing
 * `NaN`/`Infinity`/0.
 *
 * @param {object} params
 * @param {{width:number,height:number}} params.bounds - Graph bounding box
 *   in flow-space units (see `getNodesFlowBounds`).
 * @param {number} params.viewportWidth - Available graph viewport width in
 *   pixels (the full graph canvas; panels/overlays are NOT subtracted).
 * @param {number} params.viewportHeight - Available graph viewport height.
 * @param {number} [params.defaultMinZoom] - Ceiling / fallback value.
 * @returns {number} A finite, safe `minZoom` value.
 */
export function getDynamicMinZoom({
  bounds,
  viewportWidth,
  viewportHeight,
  defaultMinZoom = DEFAULT_MIN_ZOOM,
}) {
  const boundsWidth = Number(bounds?.width ?? 0);
  const boundsHeight = Number(bounds?.height ?? 0);
  const vw = Number(viewportWidth ?? 0);
  const vh = Number(viewportHeight ?? 0);

  if (
    !Number.isFinite(boundsWidth) || !Number.isFinite(boundsHeight)
    || boundsWidth <= 0 || boundsHeight <= 0
    || !Number.isFinite(vw) || !Number.isFinite(vh)
    || vw <= 0 || vh <= 0
  ) {
    return defaultMinZoom;
  }

  const fitZoom = Math.min(vw / boundsWidth, vh / boundsHeight);
  if (!Number.isFinite(fitZoom) || fitZoom <= 0) {
    return defaultMinZoom;
  }

  const target = MIN_ZOOM_FIT_FRACTION * fitZoom;
  return Math.min(defaultMinZoom, target);
}

export function getDefaultDetailPanelWidth(viewportWidth) {
  return viewportWidth / 2 - DETAIL_PANEL_DEFAULT_GAP_PX;
}

export function getDetailPanelFrame({ viewportWidth, viewportHeight, panelWidth = null }) {
  const width = panelWidth ?? getDefaultDetailPanelWidth(viewportWidth);
  const height = Math.max(0, viewportHeight - DETAIL_PANEL_TOP_PX * 2);
  const left = DETAIL_PANEL_LEFT_PX;
  const top = DETAIL_PANEL_TOP_PX;

  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    centerX: left + width / 2,
    centerY: top + height / 2,
  };
}

export function getNodeCenter(nodePosition) {
  return {
    x: Number(nodePosition?.x ?? 0) + FLOW_NODE_WIDTH / 2,
    y: Number(nodePosition?.y ?? 0) + FLOW_NODE_HEIGHT / 2,
  };
}

// Flow-space offsets for placing a wiki-created related node in each quadrant.
// Preferred order: SE → SW → NE → NW, 160px from the source per story 024.
export const RELATED_NODE_PLACEMENT_OFFSETS = [
  { quadrant: 'SE', dx: 160, dy: 160 },
  { quadrant: 'SW', dx: -160, dy: 160 },
  { quadrant: 'NE', dx: 160, dy: -160 },
  { quadrant: 'NW', dx: -160, dy: -160 },
];

/**
 * Choose a flow-space position for a node created near a source node, trying
 * SE → SW → NE → NW and picking the first quadrant whose resulting node would
 * be visible inside `visibleArea` (a screen-space rect). Falls back to the SE
 * offset if none are visible (or no projector/area is provided).
 *
 * @param {{x:number,y:number}} sourcePosition - Source node flow position (top-left).
 * @param {object} [options]
 * @param {(flowPos:{x:number,y:number}) => {x:number,y:number}} [options.flowToScreen]
 *   Projector from flow space to screen space (e.g. the graph api's
 *   `flowToScreenPosition`).
 * @param {{left:number,top:number,right:number,bottom:number}} [options.visibleArea]
 *   Screen-space rectangle the node must fall within to count as "visible".
 * @returns {{x:number,y:number,quadrant:string}}
 */
export function getRelatedNodePlacement(sourcePosition, options = {}) {
  const { flowToScreen, visibleArea } = options;
  const baseX = Number(sourcePosition?.x ?? 0);
  const baseY = Number(sourcePosition?.y ?? 0);

  const isVisible = (flowPos) => {
    if (typeof flowToScreen !== 'function' || !visibleArea) {
      return false;
    }

    const topLeft = flowToScreen(flowPos);
    const bottomRight = flowToScreen({
      x: flowPos.x + FLOW_NODE_WIDTH,
      y: flowPos.y + FLOW_NODE_HEIGHT,
    });

    return (
      topLeft.x >= visibleArea.left
      && topLeft.y >= visibleArea.top
      && bottomRight.x <= visibleArea.right
      && bottomRight.y <= visibleArea.bottom
    );
  };

  for (const offset of RELATED_NODE_PLACEMENT_OFFSETS) {
    const candidate = { x: baseX + offset.dx, y: baseY + offset.dy };
    if (isVisible(candidate)) {
      return { ...candidate, quadrant: offset.quadrant };
    }
  }

  const fallback = RELATED_NODE_PLACEMENT_OFFSETS[0];
  return { x: baseX + fallback.dx, y: baseY + fallback.dy, quadrant: fallback.quadrant };
}

export function worldToScreenPosition(worldPosition, viewport) {
  const zoom = Number(viewport?.zoom ?? 1) || 1;

  return {
    x: Number(worldPosition?.x ?? 0) * zoom + Number(viewport?.x ?? 0),
    y: Number(worldPosition?.y ?? 0) * zoom + Number(viewport?.y ?? 0),
  };
}

export function getNodeCenterScreenPosition(nodePosition, viewport) {
  return worldToScreenPosition(getNodeCenter(nodePosition), viewport);
}

export function getZoomTo100Viewport({
  selectedNode,
  currentViewport,
  viewportWidth,
  viewportHeight,
  detailPanelOpen = false,
  detailPanelWidth = null,
}) {
  if (selectedNode) {
    const nodeCenter = getNodeCenter(selectedNode.position);
    const graphLeft = detailPanelOpen
      ? getDetailPanelFrame({
          viewportWidth,
          viewportHeight,
          panelWidth: detailPanelWidth,
        }).right
      : 0;

    return {
      x: (graphLeft + viewportWidth) / 2 - nodeCenter.x,
      y: viewportHeight / 2 - nodeCenter.y,
      zoom: 1,
    };
  }

  const safeZoom = Number(currentViewport?.zoom ?? 1) || 1;
  const viewportCenterX = (viewportWidth / 2 - Number(currentViewport?.x ?? 0)) / safeZoom;
  const viewportCenterY = (viewportHeight / 2 - Number(currentViewport?.y ?? 0)) / safeZoom;

  return {
    x: viewportWidth / 2 - viewportCenterX,
    y: viewportHeight / 2 - viewportCenterY,
    zoom: 1,
  };
}
