/**
 * Edge (relation/arrow) commands.
 *
 * Each command wraps existing Y.js and UI logic from App.jsx with zero
 * duplication.
 *
 * @module commands/edgeCommands
 */

import { readGraphRecord } from '../yjs/graphRecords';

/** @typedef {import('./types').Command} Command */

export const CMD_EDGE_DELETE = 'edge.delete';
export const CMD_EDGE_FLIP_DIRECTION = 'edge.flipDirection';
export const CMD_EDGE_START_EDIT_LABEL = 'edge.startEditLabel';

/**
 * Delete an edge.
 *
 * Requires args.edgeId — always triggered from a context menu or
 * programmatic call targeting a specific edge.
 *
 * Wraps: deleteEdge() from useGraphYjsBinding.
 *
 * @type {Command}
 */
export const deleteEdgeCommand = {
  id: CMD_EDGE_DELETE,
  label: 'Delete Relation',
  category: 'edge',

  canExecute: (_ctx, args) => Boolean(args?.edgeId),

  execute: (ctx, args) => {
    ctx.yjs.deleteEdge(String(args.edgeId));
  },
};

/**
 * Flip the visual direction of an edge.
 *
 * Toggles the flipped_direction boolean. If the newly active label
 * (forward or backward) is empty, opens inline edge label editing.
 *
 * Wraps: updateEdgeField() from useGraphYjsBinding + setEditingEdgeId.
 *
 * @type {Command}
 */
export const flipEdgeDirectionCommand = {
  id: CMD_EDGE_FLIP_DIRECTION,
  label: 'Flip Direction',
  category: 'edge',

  canExecute: (_ctx, args) => Boolean(args?.edgeId),

  execute: (ctx, args) => {
    const edgeId = String(args.edgeId);
    if (!ctx.yjs.edgesMap) return;

    const existing = readGraphRecord(ctx.yjs.edgesMap.get(edgeId));
    if (!existing) return;

    const wasFlipped = existing.flipped_direction === true;
    const newFlipped = !wasFlipped;

    if (ctx.yjs.updateEdgeField(edgeId, 'flipped_direction', newFlipped) === false) return;

    // If the newly active label is empty, open inline edit (AC-3 of story 015)
    const activeLabel = newFlipped
      ? (existing.label_backward ?? '')
      : (existing.label_forward ?? '');
    if (activeLabel.trim() === '') {
      requestAnimationFrame(() => ctx.ui.setEditingEdgeId(edgeId));
    }
  },
};

/**
 * Start inline label editing on an edge.
 *
 * Opens the InlineEdgeLabelInput by setting editingEdgeId state.
 *
 * @type {Command}
 */
export const startEditEdgeLabelCommand = {
  id: CMD_EDGE_START_EDIT_LABEL,
  label: 'Edit Label',
  category: 'edge',

  canExecute: (_ctx, args) => Boolean(args?.edgeId),

  execute: (ctx, args) => {
    ctx.ui.setEditingEdgeId(String(args.edgeId));
    // Opening the editor writes nothing. The input's own writes form one graph undo step, and Escape undoes that step.
  },
};
