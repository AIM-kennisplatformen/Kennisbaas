/**
 * Which concepts a node command acts on.
 *
 * - Explicit ids (`args.nodeIds`, from the context menu), or one `args.nodeId`.
 * - Otherwise the multi-selection, else the focused concept (CCN).
 *
 * @param {import('./types').CommandContext} ctx
 * @param {{nodeIds?: string[], nodeId?: string}} [args]
 * @returns {string[]}
 */
export function resolveTargetNodeIds(ctx, args) {
  if (Array.isArray(args?.nodeIds) && args.nodeIds.length > 0) return args.nodeIds.map(String);
  if (args?.nodeId != null) return [String(args.nodeId)];
  if (ctx.selectedNodeIds?.length > 0) return ctx.selectedNodeIds.map(String);
  if (ctx.selectedNode) return [String(ctx.selectedNode.id)];
  return [];
}

/**
 * A node context menu acts on the whole selection when the right-clicked
 * concept is part of it, otherwise on that concept alone (as Figma and Miro do).
 *
 * @param {string} nodeId the right-clicked concept
 * @param {string[]} selectedNodeIds
 */
export function contextMenuTargetIds(nodeId, selectedNodeIds) {
  const id = String(nodeId);
  const selected = selectedNodeIds.map(String);
  return selected.includes(id) ? selected : [id];
}
