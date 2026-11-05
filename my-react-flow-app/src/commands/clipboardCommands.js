/**
 * Copy, cut, duplicate, paste and select-all commands.
 *
 * Commands resolve their targets; the clipboard operations themselves live
 * in `useGraphClipboard` and reach commands as `ctx.clipboard`.
 *
 * @module commands/clipboardCommands
 */

import { resolveTargetNodeIds } from './targeting';

/** @typedef {import('./types').Command} Command */

export const CMD_NODE_COPY = 'node.copy';
export const CMD_NODE_CUT = 'node.cut';
export const CMD_NODE_DUPLICATE = 'node.duplicate';
export const CMD_NODE_PASTE = 'node.paste';
export const CMD_NAV_SELECT_ALL = 'navigation.selectAll';

/**
 * Copy is read-only, so it stays available while editing is paused.
 * @type {Command}
 */
export const copyNodesCommand = {
  id: CMD_NODE_COPY,
  label: 'Copy',
  category: 'node',
  skipWhenEditing: true,
  canExecute: (ctx, args) => Boolean(ctx.clipboard) && resolveTargetNodeIds(ctx, args).length > 0,
  execute: (ctx, args) => {
    ctx.clipboard.copy(resolveTargetNodeIds(ctx, args), { via: args?.via ?? 'menu' });
  },
};

/** @type {Command} */
export const cutNodesCommand = {
  id: CMD_NODE_CUT,
  label: 'Cut',
  category: 'node',
  skipWhenEditing: true,
  canExecute: (ctx, args) => Boolean(ctx.clipboard) && ctx.canMutate === true
    && resolveTargetNodeIds(ctx, args).length > 0,
  execute: (ctx, args) => {
    ctx.clipboard.cut(resolveTargetNodeIds(ctx, args), { via: args?.via ?? 'menu' });
  },
};

/** @type {Command} */
export const duplicateNodesCommand = {
  id: CMD_NODE_DUPLICATE,
  label: 'Duplicate',
  category: 'node',
  skipWhenEditing: true,
  canExecute: (ctx, args) => Boolean(ctx.clipboard) && ctx.canMutate === true
    && resolveTargetNodeIds(ctx, args).length > 0,
  execute: (ctx, args) => {
    ctx.clipboard.duplicate(resolveTargetNodeIds(ctx, args));
  },
};

/**
 * Paste the in-memory clipboard (the context menu's "Paste Here"). Keyboard
 * paste reads the system clipboard through the native paste event instead.
 * @type {Command}
 */
export const pasteNodesCommand = {
  id: CMD_NODE_PASTE,
  label: 'Paste Here',
  category: 'node',
  skipWhenEditing: true,
  canExecute: (ctx) => Boolean(ctx.clipboard) && ctx.canMutate === true && ctx.clipboard.canPaste(),
  execute: (ctx, args) => {
    ctx.clipboard.pasteFromMemory(args?.flowPosition ?? null);
  },
};

/**
 * Select every rendered (subset-visible) concept. The CCN is untouched.
 * @type {Command}
 */
export const selectAllNodesCommand = {
  id: CMD_NAV_SELECT_ALL,
  label: 'Select All',
  category: 'navigation',
  skipWhenEditing: true,
  canExecute: (ctx) => ctx.nodes.length > 0,
  execute: (ctx) => {
    ctx.flow.setNodes((nodes) => (nodes.every((node) => node.selected)
      ? nodes
      : nodes.map((node) => (node.selected ? node : { ...node, selected: true }))));
  },
};
