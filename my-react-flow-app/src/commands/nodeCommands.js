/**
 * Node (entity/concept) commands.
 *
 * Each command wraps existing Y.js and UI logic from App.jsx with zero
 * duplication. The execute() body is the same logic that previously lived
 * in context menu callback handlers, extracted into a portable function.
 *
 * @module commands/nodeCommands
 */

import { resolveTargetNodeIds } from './targeting';

/** @typedef {import('./types').Command} Command */

export const CMD_NODE_DELETE = 'node.delete';
export const CMD_NODE_START_RENAME = 'node.startRename';

/**
 * Delete one or more nodes with cascade-deleted edges.
 *
 * Targeting (see `resolveTargetNodeIds`):
 * - args.nodeIds / args.nodeId from the context menu,
 * - otherwise the current multi-selection set,
 * - otherwise the CCN.
 *
 * Wraps: deleteEntities() from useGraphYjsBinding, which handles cascade
 * deletion of connected edges inside a single Y.js transaction.
 *
 * NOTE: This command does NOT cancel the pending CCN selection timer
 * (pendingSelectionTimerRef). The context menu handler in App.jsx clears
 * that timer before dispatching. Any future trigger (e.g. keyboard shortcut)
 * must do the same, or the timer could select a just-deleted node as CCN.
 *
 * @type {Command}
 */
export const deleteNodeCommand = {
  id: CMD_NODE_DELETE,
  label: 'Delete Concept',
  category: 'node',
  skipWhenEditing: true,

  canExecute: (ctx, args) => resolveTargetNodeIds(ctx, args).length > 0,

  execute: (ctx, args) => {
    // Explicit ids (context menu: selection or the clicked node), else the
    // selection, else the CCN.
    const nodeIds = resolveTargetNodeIds(ctx, args);

    if (nodeIds.length === 0) return;

    const nodeIdSet = new Set(nodeIds.map(String));

    // Clear CCN if it's being deleted
    if (ctx.selectedNode && nodeIdSet.has(String(ctx.selectedNode.id))) {
      ctx.ui.clearCcn();
    }

    // Delegate to existing batched deleteEntities (single Y.js transaction)
    ctx.yjs.deleteEntities(nodeIds);
  },
};

/**
 * Start inline title editing on a node.
 *
 * Delegates to the existing CustomEvent('graph:rename-node') mechanism
 * that CustomNode.jsx listens for.
 *
 * @type {Command}
 */
export const startRenameNodeCommand = {
  id: CMD_NODE_START_RENAME,
  label: 'Rename Concept',
  category: 'node',
  skipWhenEditing: true,

  canExecute: (ctx, args) => {
    return Boolean(args?.nodeId || ctx.selectedNode);
  },

  execute: (ctx, args) => {
    const nodeId = args?.nodeId ?? ctx.selectedNode?.id;
    if (!nodeId) return;
    ctx.ui.dispatchRenameNode(nodeId);
    // Not undoable — the editing session has its own revert (Escape)
  },
};
