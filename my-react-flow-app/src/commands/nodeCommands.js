/**
 * Node (entity/concept) commands.
 *
 * Each command wraps existing Y.js and UI logic from App.jsx with zero
 * duplication. The execute() body is the same logic that previously lived
 * in context menu callback handlers, extracted into a portable function.
 *
 * @module commands/nodeCommands
 */

/** @typedef {import('./types').Command} Command */

export const CMD_NODE_DELETE = 'node.delete';
export const CMD_NODE_START_RENAME = 'node.startRename';

/**
 * Delete one or more nodes with cascade-deleted edges.
 *
 * Targeting:
 * - If args.nodeId is provided (from context menu), deletes that single node.
 * - Otherwise, deletes the current multi-selection set.
 * - If neither exists but a CCN is set, deletes the CCN.
 *
 * Wraps: deleteEntities() from useGraphYjsBinding, which handles cascade
 * deletion of connected edges inside a single Y.js transaction.
 *
 * NOTE: This command does NOT cancel the pending CCN selection timer
 * (pendingSelectionTimerRef). Its triggers in `useConceptDeletion` (the context
 * menu and the Delete/Backspace key) clear that timer before dispatching. Any
 * other trigger must do the same, or the timer could select a just-deleted node
 * as CCN.
 *
 * @type {Command}
 */
export const deleteNodeCommand = {
  id: CMD_NODE_DELETE,
  label: 'Delete Concept',
  category: 'node',
  skipWhenEditing: true,

  canExecute: (ctx, args) => {
    if (args?.nodeId) return true;
    return ctx.selectedNodeIds.length > 0 || ctx.selectedNode !== null;
  },

  execute: (ctx, args) => {
    // Determine target: explicit nodeId (context menu) or selection/CCN
    const nodeIds = args?.nodeId
      ? [String(args.nodeId)]
      : ctx.selectedNodeIds.length > 0
        ? [...ctx.selectedNodeIds]
        : ctx.selectedNode
          ? [ctx.selectedNode.id]
          : [];

    if (nodeIds.length === 0) return;

    const nodeIdSet = new Set(nodeIds.map(String));

    // Delegate to existing batched deleteEntities (single Y.js transaction)
    const deleted = ctx.yjs.deleteEntities(nodeIds);

    // Clear CCN if it was deleted. A refused deletion (editing is blocked) keeps the concept, so its wiki stays open.
    if (deleted && ctx.selectedNode && nodeIdSet.has(String(ctx.selectedNode.id))) {
      ctx.ui.clearCcn();
    }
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
    // Opening the editor writes nothing. The input's own writes form one graph undo step, and Escape undoes that step.
  },
};
