/**
 * Command layer entry point.
 *
 * Registers all built-in commands at import time and re-exports
 * the registry and dispatch hook for use by the rest of the app.
 *
 * @module commands
 */

import { commandRegistry } from './registry';
import { deleteNodeCommand, startRenameNodeCommand } from './nodeCommands';
import {
  copyNodesCommand,
  cutNodesCommand,
  duplicateNodesCommand,
  pasteNodesCommand,
  selectAllNodesCommand,
} from './clipboardCommands';
import {
  deleteEdgeCommand,
  flipEdgeDirectionCommand,
  startEditEdgeLabelCommand,
} from './edgeCommands';
import {
  closeDetailPanelCommand,
  closeContextMenuCommand,
  closeTypeSelectorCommand,
  deselectAllCommand,
  fitMapCommand,
  zoomTo100Command,
} from './navigationCommands';
import { redoCommand, undoCommand } from './historyCommands';
import { focusSearchCommand } from './searchCommands';

// Re-export command ID constants for type-safe dispatch calls
export { CMD_EDIT_REDO, CMD_EDIT_UNDO } from './historyCommands';
export { CMD_SEARCH_FOCUS } from './searchCommands';
export { CMD_NODE_DELETE, CMD_NODE_START_RENAME } from './nodeCommands';
export {
  CMD_NODE_COPY,
  CMD_NODE_CUT,
  CMD_NODE_DUPLICATE,
  CMD_NODE_PASTE,
  CMD_NAV_SELECT_ALL,
} from './clipboardCommands';
export { contextMenuTargetIds, resolveTargetNodeIds } from './targeting';
export { CMD_EDGE_DELETE, CMD_EDGE_FLIP_DIRECTION, CMD_EDGE_START_EDIT_LABEL } from './edgeCommands';
export {
  CMD_NAV_CLOSE_DETAIL_PANEL,
  CMD_NAV_CLOSE_CONTEXT_MENU,
  CMD_NAV_CLOSE_TYPE_SELECTOR,
  CMD_NAV_DESELECT_ALL,
  CMD_VIEW_FIT_MAP,
  CMD_VIEW_ZOOM_TO_100,
} from './navigationCommands';

const builtinCommands = [
  deleteNodeCommand,
  startRenameNodeCommand,
  copyNodesCommand,
  cutNodesCommand,
  duplicateNodesCommand,
  pasteNodesCommand,
  selectAllNodesCommand,
  deleteEdgeCommand,
  flipEdgeDirectionCommand,
  startEditEdgeLabelCommand,
  closeDetailPanelCommand,
  closeContextMenuCommand,
  closeTypeSelectorCommand,
  deselectAllCommand,
  fitMapCommand,
  zoomTo100Command,
  undoCommand,
  redoCommand,
  focusSearchCommand,
];

function assertUniqueBuiltinIds(commands) {
  const seen = new Set();

  for (const command of commands) {
    if (seen.has(command.id)) {
      throw new Error(`Duplicate built-in command ID: "${command.id}"`);
    }

    seen.add(command.id);
  }
}

export function registerBuiltinCommands() {
  assertUniqueBuiltinIds(builtinCommands);
  commandRegistry.replaceAll(builtinCommands);
}

export { commandRegistry };
export { useCommandDispatch } from './useCommandDispatch';
