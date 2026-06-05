export const FLOW_NODE_WIDTH = 160;
export const FLOW_NODE_HEIGHT = 80;

export const DETAIL_PANEL_LEFT_PX = 24;
export const DETAIL_PANEL_TOP_PX = 32;
export const DETAIL_PANEL_DEFAULT_GAP_PX = 56;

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

// Flow-space offsets for placing a related node in each quadrant of a source
// node. Preferred order: SE → SW → NE → NW (per the Phase 4 placement rule).
export const RELATED_NODE_PLACEMENT_OFFSETS = [
  { quadrant: 'SE', dx: 220, dy: 140 },
  { quadrant: 'SW', dx: -220, dy: 140 },
  { quadrant: 'NE', dx: 220, dy: -140 },
  { quadrant: 'NW', dx: -220, dy: -140 },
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
 *   Projector from flow space to screen space (e.g. ReactFlow.flowToScreenPosition).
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
