/**
 * Key combinations as people see them in tooltips and in the manual.
 *
 * This is the single place a displayed shortcut is written down. The handlers
 * that act on the keys live with their features (App.jsx, the Lexical plugins,
 * React Flow props); when one of those changes, change the combination here and
 * the manual row that explains it, in the same commit.
 *
 * Key names: see KEY_NAMES in src/utils/platform.js. `Mod` is ⌘ on a Mac and
 * Ctrl elsewhere.
 */
export const SHORTCUTS = {
  help: ['?'],
  close: ['Esc'],
  bold: ['Mod', 'B'],
  italic: ['Mod', 'I'],
  bulletList: ['Mod', 'Shift', '8'],
  numberedList: ['Mod', 'Shift', '7'],
  // Both open the same link suggestions (concepts, plus Link to URL…).
  linkConcept: ['Mod', 'Shift', 'K'],
  linkConceptShort: ['Mod', 'K'],
  // The canvas clipboard (useGraphClipboard); the context menu shows these too.
  copy: ['Mod', 'C'],
  cut: ['Mod', 'X'],
  paste: ['Mod', 'V'],
  duplicate: ['Mod', 'D'],
  selectAll: ['Mod', 'A'],
  // The search box (useSearchShortcut in useMapSearch; SearchBox handles Shift+Enter).
  search: ['/'],
  showOnly: ['Shift', 'Enter'],
};
