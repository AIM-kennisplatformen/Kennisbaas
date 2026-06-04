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
