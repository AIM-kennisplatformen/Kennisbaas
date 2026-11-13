/**
 * Undo and redo of the graph history.
 *
 * Both act on the per-tab graph history (`ctx.history`), never on the wiki
 * editor's own history. The toolbar buttons and the keyboard shortcuts both
 * dispatch them; the keyboard route only does so for presses on the canvas.
 *
 * @module commands/historyCommands
 */

/** @typedef {import('./types').Command} Command */

export const CMD_EDIT_UNDO = 'edit.undo';
export const CMD_EDIT_REDO = 'edit.redo';

/**
 * Undo my newest graph step; an open context menu closes first, as the step may
 * remove what it was opened on. Nothing happens while editing is blocked or when
 * there is nothing to undo; the history is kept.
 * @type {Command}
 */
export const undoCommand = {
  id: CMD_EDIT_UNDO,
  label: 'Undo',
  category: 'edit',

  canExecute: (ctx) => ctx.history.canUserMutate && ctx.history.canUndo,

  execute: (ctx) => {
    ctx.ui.closeContextMenu();
    ctx.history.undo();
  },
};

/**
 * Redo the step I undid last.
 * @type {Command}
 */
export const redoCommand = {
  id: CMD_EDIT_REDO,
  label: 'Redo',
  category: 'edit',

  canExecute: (ctx) => ctx.history.canUserMutate && ctx.history.canRedo,

  execute: (ctx) => {
    ctx.ui.closeContextMenu();
    ctx.history.redo();
  },
};
