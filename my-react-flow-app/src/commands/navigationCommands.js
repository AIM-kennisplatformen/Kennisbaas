/**
 * Navigation and view commands.
 *
 * These commands control UI panels, selection state, and viewport.
 * None writes graph data, so none is a step of the graph undo history; they change ephemeral UI state only.
 *
 * @module commands/navigationCommands
 */

import { getZoomTo100Viewport } from '../utils/flowLayoutGeometry';

/** @typedef {import('./types').Command} Command */

export const CMD_NAV_CLOSE_DETAIL_PANEL = 'navigation.closeDetailPanel';
export const CMD_NAV_CLOSE_CONTEXT_MENU = 'navigation.closeContextMenu';
export const CMD_NAV_CLOSE_TYPE_SELECTOR = 'navigation.closeTypeSelector';
export const CMD_NAV_DESELECT_ALL = 'navigation.deselectAll';
export const CMD_VIEW_FIT_MAP = 'view.fitMap';
export const CMD_VIEW_ZOOM_TO_100 = 'view.zoomTo100';

/**
 * Close the detail panel (clear CCN).
 * @type {Command}
 */
export const closeDetailPanelCommand = {
  id: CMD_NAV_CLOSE_DETAIL_PANEL,
  label: 'Close detail panel',
  category: 'navigation',

  canExecute: (ctx) => ctx.detailPanelOpen,

  execute: (ctx) => {
    ctx.ui.clearCcn();
  },
};

/**
 * Close the context menu (syncs both React state and contextMenuOpenRef).
 * @type {Command}
 */
export const closeContextMenuCommand = {
  id: CMD_NAV_CLOSE_CONTEXT_MENU,
  label: 'Close context menu',
  category: 'navigation',

  canExecute: (ctx) => ctx.contextMenuOpen,

  execute: (ctx) => {
    ctx.ui.closeContextMenu();
  },
};

/**
 * Close the type selector menu.
 * @type {Command}
 */
export const closeTypeSelectorCommand = {
  id: CMD_NAV_CLOSE_TYPE_SELECTOR,
  label: 'Close type selector',
  category: 'navigation',

  canExecute: (ctx) => ctx.tsmOpen,

  execute: (ctx) => {
    ctx.ui.setTsmOpen(false);
  },
};

/**
 * Deselect all nodes (clear the multi-selection set).
 * Does NOT clear the CCN per UX spec — Escape-deselect preserves CCN.
 * @type {Command}
 */
export const deselectAllCommand = {
  id: CMD_NAV_DESELECT_ALL,
  label: 'Deselect all',
  category: 'navigation',
  skipWhenEditing: true,

  canExecute: (ctx) => ctx.selectedNodeIds.length > 0,

  execute: (ctx) => {
    ctx.flow.setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
  },
};

/**
 * Fit the entire graph into the viewport.
 * Deselects all nodes, closes detail panel, then fits view.
 * @type {Command}
 */
export const fitMapCommand = {
  id: CMD_VIEW_FIT_MAP,
  label: 'Fit map',
  category: 'view',

  execute: (ctx) => {
    ctx.flow.setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
    ctx.ui.clearCcn({ clearNodeSelection: false });
    // Issue #99: Fit Map has its own fit ratio (10% padding ≈ 90% of the
    // viewport) which is a tighter fit than the dynamic zoom-out floor's 60%
    // target, so it will not normally need to go below the app's `minZoom`
    // prop. Pass an explicit `minZoom: 0` anyway so Fit Map is NEVER clamped
    // by that floor for very large graphs (or any transient staleness in the
    // memoized value) — `fitView()`'s own bounds/zoom calculation always uses
    // the live node measurements, independent of the app-level minZoom prop.
    ctx.flow.fitView({ padding: 0.1, duration: 500, minZoom: 0 });
  },
};

/**
 * Zoom the viewport to 100%.
 * Centres on CCN if present, otherwise centres on the current viewport centre.
 * @type {Command}
 */
export const zoomTo100Command = {
  id: CMD_VIEW_ZOOM_TO_100,
  label: 'Zoom to 100%',
  category: 'view',

  execute: (ctx) => {
    const viewport = getZoomTo100Viewport({
      selectedNode: ctx.selectedNode,
      currentViewport: ctx.flow.getViewport(),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      detailPanelOpen: ctx.detailPanelOpen,
      detailPanelWidth: ctx.detailPanelWidth,
    });

    ctx.flow.setViewport(viewport, { duration: 500 });
  },
};
