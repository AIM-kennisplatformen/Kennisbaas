/**
 * Search commands. Focusing the search box writes no graph data, so it is no step of the graph undo history.
 *
 * @module commands/searchCommands
 */

/** @typedef {import('./types').Command} Command */

export const CMD_SEARCH_FOCUS = 'search.focus';

/**
 * Put the cursor in the search box (the `/` key).
 * @type {Command}
 */
export const focusSearchCommand = {
  id: CMD_SEARCH_FOCUS,
  label: 'Search or filter',
  category: 'navigation',

  execute: (ctx) => {
    ctx.ui.focusSearch();
  },
};
